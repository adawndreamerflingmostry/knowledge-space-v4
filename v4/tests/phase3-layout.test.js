#!/usr/bin/env node
'use strict';
/*
 * v4 Phase 3 — SpatialMap layout engine tests.
 * Covers: options validation, deterministic initialize (unplaced only),
 * local ego neighborhood (logical + structure edges, outside byte-identical),
 * global preview/confirm/apply, locked & manual protection, includeManual,
 * tamper detection + rollback, determinism, undo/redo, 2D/other data isolation,
 * 30/100-node scale + performance, timeout/error paths.
 */
const assert = require('assert');
const M = require('../web/model.js');
const L = require('../web/spatial-layout.js');
const NOW = 1766707200000;

function mkNode(i, parentId) {
  const id = 'n-' + String(i).padStart(3, '0');
  return {
    id, type: 'concept', title: '节点 ' + i, content: '内容 ' + i, contentFormat: 'markdown',
    mapParentId: parentId || null, mapOrder: i,
    metadata: { tags: [], custom: {}, nodeColor: null, emphasis: false },
    createdAt: NOW + i, updatedAt: NOW + i
  };
}
function mkRel(i, from, to, type) {
  return { id: 'rel-' + String(i).padStart(3, '0'), from, to, type: type || 'supports', layer: 'logic', label: '', note: '', evidence: [], style: {}, spaceIds: [], createdAt: NOW, updatedAt: NOW };
}
function buildDoc(n, opts) {
  const o = opts || {};
  const d = M.createEmptyKnowledge(NOW);
  for (let i = 1; i <= n; i += 1) {
    const parent = (i > 1 && i % 3 !== 0) ? 'n-' + String(i - 1).padStart(3, '0') : null;
    d.nodes.push(mkNode(i, parent));
    d.layouts[0].nodes['n-' + String(i).padStart(3, '0')] = { x: i * 13, y: i * 7 };
  }
  const rels = o.relations || [];
  rels.forEach((r, idx) => d.relations.push(mkRel(idx + 1, r[0], r[1], r[2])));
  return d;
}
function place(d, id, x, y, z, mode) {
  const r = M.setSpatialPosition(d, id, { x, y, z }, mode === 'manual' ? null : { mode: 'auto' }, NOW);
  assert.strictEqual(r.ok, true, r.error);
  return r.doc;
}
function lock(d, id, on) {
  const r = M.setSpatialLocked(d, id, on !== false, NOW);
  assert.strictEqual(r.ok, true, r.error);
  return r.doc;
}
function posOf(d, id) {
  return d.spatialMaps[0].nodePositions[id];
}
function deepEqualExceptSpatialPositions(before, after, label) {
  const keys = Object.keys(before).filter((k) => k !== 'spatialMaps');
  keys.forEach((k) => assert.deepStrictEqual(after[k], before[k], label + ': top-level ' + k + ' must not change'));
  Object.keys(after).forEach((k) => { if (keys.indexOf(k) < 0 && k !== 'spatialMaps') assert.fail(label + ': unexpected new top-level key ' + k); });
  assert.strictEqual(after.spatialMaps.length, before.spatialMaps.length, label + ': spatialMaps length');
  before.spatialMaps.forEach((m, idx) => {
    const a = after.spatialMaps[idx];
    ['id', 'name', 'coordinateSystem', 'sections', 'camera'].forEach((k) => assert.deepStrictEqual(a[k], m[k], label + ': spatialMap.' + k));
    Object.keys(m).forEach((k) => { if (['id', 'name', 'coordinateSystem', 'sections', 'camera', 'nodePositions'].indexOf(k) < 0) assert.deepStrictEqual(a[k], m[k], label + ': spatialMap extra ' + k); });
  });
}

/* ================= options validation ================= */
const def = L.normalizeOptions({});
assert.strictEqual(def.seed, 42);
assert.deepStrictEqual(def.weights, { relation: 1, collision: 3, hierarchy: 0.5, distribution: 0.3, stability: 0.35 });
assert.strictEqual(def.includeManual, false);
assert.ok(L.ALGORITHM_VERSION && typeof L.ALGORITHM_VERSION === 'string');
assert.throws(() => L.normalizeOptions('x'), /options/);
assert.throws(() => L.normalizeOptions({ iterations: 0 }), /iterations/);
assert.throws(() => L.normalizeOptions({ iterations: 1001 }), /iterations/);
assert.throws(() => L.normalizeOptions({ localIterations: 0 }), /localIterations/);
assert.throws(() => L.normalizeOptions({ stepSize: 0 }), /stepSize/);
assert.throws(() => L.normalizeOptions({ stepSize: 2 }), /stepSize/);
assert.throws(() => L.normalizeOptions({ maxStep: -1 }), /maxStep/);
assert.throws(() => L.normalizeOptions({ idealRelationLength: 0 }), /idealRelationLength/);
assert.throws(() => L.normalizeOptions({ collisionRadius: 0 }), /collisionRadius/);
assert.throws(() => L.normalizeOptions({ distributionRadius: -2 }), /distributionRadius/);
assert.throws(() => L.normalizeOptions({ timeoutMs: 0 }), /timeoutMs/);
assert.throws(() => L.normalizeOptions({ maxNodes: 0 }), /maxNodes/);
assert.throws(() => L.normalizeOptions({ includeManual: 'yes' }), /includeManual/);
assert.throws(() => L.normalizeOptions({ weights: { relation: -1 } }), /weight relation/);
assert.throws(() => L.normalizeOptions({ weights: { collision: 101 } }), /weight collision/);
assert.throws(() => L.normalizeOptions({ weights: { bogus: 1 } }), /unknown weight/);
assert.throws(() => L.normalizeOptions({ weights: { relation: NaN } }), /weight relation/);
const custom = L.normalizeOptions({ seed: 7.9, includeManual: true, weights: { relation: 2 } });
assert.strictEqual(custom.seed, 7);
assert.strictEqual(custom.includeManual, true);
assert.strictEqual(custom.weights.relation, 2);
assert.strictEqual(custom.weights.collision, 3);

/* ================= initialize ================= */
let doc = buildDoc(6, { relations: [['n-001', 'n-002'], ['n-002', 'n-003'], ['n-004', 'n-005']] });
doc = place(doc, 'n-001', 3, 4, 5, 'auto');
doc = place(doc, 'n-002', -2, 1, 0, 'manual');
doc = place(doc, 'n-003', 0, 0, 0, 'auto');
doc = lock(doc, 'n-003', true);
doc = M.hideNodes(doc, ['n-004']).doc;
const beforeInit = M.clone(doc);
const init1 = L.initializeLayout(doc, { seed: 42 });
assert.strictEqual(init1.ok, true, init1.error);
assert.strictEqual(init1.op, 'initialize');
assert.strictEqual(init1.algorithmVersion, L.ALGORITHM_VERSION);
assert.strictEqual(init1.seed, 42);
assert.deepStrictEqual(init1.changedIds, ['n-004', 'n-005', 'n-006'], 'only unplaced nodes initialized (hidden n-004 included)');
assert.deepStrictEqual(init1.changes.map((c) => c.nodeId), init1.changedIds);
init1.changes.forEach((c) => { assert.strictEqual(c.before, null); assert.ok(c.after && Number.isFinite(c.after.x) && Number.isFinite(c.after.y) && Number.isFinite(c.after.z)); });
['n-001', 'n-002', 'n-003'].forEach((id) => {
  assert.deepStrictEqual(posOf(init1.doc, id), posOf(beforeInit, id), 'existing valid position untouched: ' + id);
});
assert.deepStrictEqual(init1.before.spatialMap.nodePositions, beforeInit.spatialMaps[0].nodePositions, 'before snapshot');
assert.deepStrictEqual(init1.sectionImpact, []);
assert.strictEqual(M.validateKnowledge(init1.doc).ok, true, 'initialized doc validates');
assert.strictEqual(doc.spatialMaps[0].nodePositions['n-004'], undefined, 'input doc not mutated');
deepEqualExceptSpatialPositions(beforeInit, init1.doc, 'initialize');
assert.deepStrictEqual(init1.doc.layouts, beforeInit.layouts, '2D layout untouched by initialize');
assert.deepStrictEqual(init1.doc.nodes, beforeInit.nodes, 'nodes untouched by initialize');
assert.deepStrictEqual(init1.doc.relations, beforeInit.relations, 'relations untouched by initialize');
assert.strictEqual(init1.metricsBefore.nodeCount, 3);
assert.strictEqual(init1.metricsAfter.nodeCount, 6);

/* deterministic + idempotent */
const init2 = L.initializeLayout(doc, { seed: 42 });
assert.deepStrictEqual(init2.doc, init1.doc, 'same seed -> identical init result');
assert.deepStrictEqual(init2.changes, init1.changes);
const init3 = L.initializeLayout(doc, { seed: 99 });
assert.notDeepStrictEqual(init3.changes, init1.changes, 'different seed -> different placement');
const initAgain = L.initializeLayout(init1.doc, { seed: 42 });
assert.strictEqual(initAgain.ok, true);
assert.deepStrictEqual(initAgain.changedIds, [], 'initialization is idempotent');
assert.deepStrictEqual(initAgain.doc, init1.doc, 'second init does not move anything');

/* old Phase 1/2 doc without spatialMaps */
const oldDoc = buildDoc(3);
delete oldDoc.spatialMaps;
const initOld = L.initializeLayout(oldDoc, { seed: 5 });
assert.strictEqual(initOld.ok, true, initOld.error);
assert.strictEqual(initOld.changedIds.length, 3);
assert.strictEqual(initOld.doc.spatialMaps.length, 1);
assert.strictEqual(M.validateKnowledge(initOld.doc).ok, true);
assert.strictEqual(oldDoc.spatialMaps, undefined, 'old doc input not mutated');

/* {status:'unplaced'} entry is treated as unplaced */
let unplacedEntryDoc = buildDoc(2);
unplacedEntryDoc.spatialMaps[0].nodePositions['n-001'] = { status: 'unplaced' };
const initUnplaced = L.initializeLayout(unplacedEntryDoc, { seed: 1 });
assert.strictEqual(initUnplaced.ok, true);
assert.deepStrictEqual(initUnplaced.changedIds, ['n-001', 'n-002']);

/* ================= neighborhood ================= */
doc = buildDoc(6, { relations: [['n-001', 'n-002'], ['n-002', 'n-003'], ['n-005', 'n-006']] });
// structure: n-001 -> n-002? buildDoc sets parents: i>1 && i%3!==0 -> parent i-1; so n-002 parent n-001; n-003 root; n-004 parent n-003; n-005 parent n-004; n-006 root
assert.deepStrictEqual(L.neighborhoodIds(['n-001'], doc, 1), ['n-001', 'n-002'], 'hops 1 logical+structure');
assert.deepStrictEqual(L.neighborhoodIds(['n-001'], doc, 2), ['n-001', 'n-002', 'n-003'], 'hops 2');
assert.deepStrictEqual(L.neighborhoodIds(['n-001'], doc, 'all'), ['n-001', 'n-002', 'n-003', 'n-004', 'n-005', 'n-006'], 'all over logical+structure');
assert.deepStrictEqual(L.neighborhoodIds(['missing'], doc, 1), []);
assert.deepStrictEqual(L.neighborhoodIds(['n-001'], doc, 1).slice().sort(), L.neighborhoodIds(['n-001'], doc, 1), 'sorted');

/* local preview: only neighborhood nodes may move; outside byte-identical */
doc = buildDoc(6, { relations: [['n-001', 'n-002'], ['n-002', 'n-003'], ['n-005', 'n-006']] });
doc = place(doc, 'n-001', 0, 0, 0, 'auto');
doc = place(doc, 'n-002', 6, 0, 0, 'auto');
doc = place(doc, 'n-003', 0, 7, 0, 'auto');
doc = place(doc, 'n-004', 0, 0, 8, 'auto');
doc = place(doc, 'n-005', 9, 9, 9, 'auto');
doc = place(doc, 'n-006', -9, -9, -9, 'auto');
const beforeLocal = M.clone(doc);
const lp = L.previewLocalOptimize(doc, { seedNodeIds: ['n-001'], hops: 1, seed: 42 });
assert.strictEqual(lp.ok, true, lp.error);
assert.strictEqual(lp.preview, true);
assert.strictEqual(lp.applied, false);
assert.strictEqual(lp.op, 'local-optimize');
assert.deepStrictEqual(lp.scopeAllNodeIds, ['n-001', 'n-002']);
assert.deepStrictEqual(lp.seedNodeIds, ['n-001']);
assert.strictEqual(lp.hops, 1);
assert.deepStrictEqual(lp.sectionImpact, []);
assert.ok(lp.changes.length > 0, 'local optimize should move something');
lp.changes.forEach((c) => assert.ok(['n-001', 'n-002'].indexOf(c.nodeId) >= 0, 'change only inside neighborhood: ' + c.nodeId));
['n-003', 'n-004', 'n-005', 'n-006'].forEach((id) => {
  assert.deepStrictEqual(lp.after.spatialMap.nodePositions[id], beforeLocal.spatialMaps[0].nodePositions[id], 'outside neighborhood byte-identical in preview after: ' + id);
});
assert.deepStrictEqual(doc, beforeLocal, 'previewLocalOptimize does not mutate input doc');
const la = L.applyPreview(doc, lp, true);
assert.strictEqual(la.ok, true, la.error);
assert.strictEqual(la.applied, true);
assert.strictEqual(la.preview, false);
['n-003', 'n-004', 'n-005', 'n-006'].forEach((id) => {
  assert.deepStrictEqual(posOf(la.doc, id), beforeLocal.spatialMaps[0].nodePositions[id], 'outside neighborhood byte-identical after apply: ' + id);
});
assert.strictEqual(M.validateKnowledge(la.doc).ok, true);
deepEqualExceptSpatialPositions(beforeLocal, la.doc, 'local apply');
assert.deepStrictEqual(la.after.spatialMap, la.doc.spatialMaps[0], 'apply after snapshot equals doc spatialMap');
// hops 2 includes n-003 as well
const lp2 = L.previewLocalOptimize(doc, { seedNodeIds: ['n-001'], hops: 2, seed: 42 });
assert.strictEqual(lp2.ok, true, lp2.error);
assert.deepStrictEqual(lp2.scopeAllNodeIds, ['n-001', 'n-002', 'n-003']);
lp2.changes.forEach((c) => assert.ok(['n-001', 'n-002', 'n-003'].indexOf(c.nodeId) >= 0));
['n-004', 'n-005', 'n-006'].forEach((id) => {
  assert.deepStrictEqual(lp2.after.spatialMap.nodePositions[id], beforeLocal.spatialMaps[0].nodePositions[id], 'hops2 outside unchanged: ' + id);
});
// local validation errors
assert.strictEqual(L.previewLocalOptimize(doc, {}).ok, false, 'local requires seeds');
assert.strictEqual(L.previewLocalOptimize(doc, { seedNodeIds: ['missing'], hops: 1 }).ok, false, 'unknown seed');
assert.strictEqual(L.previewLocalOptimize(doc, { seedNodeIds: ['n-001'], hops: 0 }).ok, false, 'hops 0 rejected');
assert.strictEqual(L.previewLocalOptimize(doc, { seedNodeIds: ['n-001'], hops: 1.5 }).ok, false, 'fractional hops rejected');
assert.strictEqual(L.previewLocalOptimize(doc, { seedNodeIds: ['n-001'], hops: 'x' }).ok, false, 'bad hops rejected');

/* local locked + manual protection */
let lm = buildDoc(3, { relations: [['n-001', 'n-002'], ['n-002', 'n-003']] });
lm = place(lm, 'n-001', 0, 0, 0, 'auto');
lm = place(lm, 'n-002', 8, 0, 0, 'auto');
lm = place(lm, 'n-003', 0, 8, 0, 'auto');
lm = lock(lm, 'n-002', true);
lm = M.setSpatialPosition(lm, 'n-003', { x: 0, y: 8, z: 0 }, null, NOW).doc; // manual
const lpLocked = L.previewLocalOptimize(lm, { seedNodeIds: ['n-001'], hops: 2, seed: 3 });
assert.strictEqual(lpLocked.ok, true, lpLocked.error);
assert.ok(lpLocked.protectedIds.indexOf('n-002') >= 0, 'locked protected');
assert.ok(lpLocked.protectedIds.indexOf('n-003') >= 0, 'manual protected by default');
lpLocked.changes.forEach((c) => assert.ok(['n-002', 'n-003'].indexOf(c.nodeId) < 0, 'protected not moved: ' + c.nodeId));
assert.deepStrictEqual(lpLocked.after.spatialMap.nodePositions['n-002'], lm.spatialMaps[0].nodePositions['n-002']);
assert.deepStrictEqual(lpLocked.after.spatialMap.nodePositions['n-003'], lm.spatialMaps[0].nodePositions['n-003']);
const lpLockedApply = L.applyPreview(lm, lpLocked, true);
assert.strictEqual(lpLockedApply.ok, true, lpLockedApply.error);
assert.deepStrictEqual(posOf(lpLockedApply.doc, 'n-002'), lm.spatialMaps[0].nodePositions['n-002'], 'locked never moved');
assert.deepStrictEqual(posOf(lpLockedApply.doc, 'n-003'), lm.spatialMaps[0].nodePositions['n-003'], 'manual never moved');

/* manual two-node: default protected; includeManual moves manual but never locked */
let mm = buildDoc(2, { relations: [['n-001', 'n-002']] });
mm = place(mm, 'n-001', 10, 0, 0, 'manual');
mm = place(mm, 'n-002', 0, 0, 0, 'auto');
const mmDefault = L.previewLocalOptimize(mm, { seedNodeIds: ['n-002'], hops: 1, seed: 42 });
assert.strictEqual(mmDefault.ok, true, mmDefault.error);
assert.ok(mmDefault.protectedIds.indexOf('n-001') >= 0);
assert.ok(mmDefault.changes.every((c) => c.nodeId !== 'n-001'), 'manual not moved by default');
const mmInclude = L.previewLocalOptimize(mm, { seedNodeIds: ['n-002'], hops: 1, seed: 42, includeManual: true });
assert.strictEqual(mmInclude.ok, true, mmInclude.error);
assert.strictEqual(mmInclude.options.includeManual, true);
assert.strictEqual(mmInclude.protectedIds.indexOf('n-001'), -1, 'manual not protected when includeManual true');
assert.ok(mmInclude.changes.some((c) => c.nodeId === 'n-001'), 'manual moves with explicit includeManual');
const mmIncludeApply = L.applyPreview(mm, mmInclude, true);
assert.strictEqual(mmIncludeApply.ok, true, mmIncludeApply.error);
assert.notDeepStrictEqual(posOf(mmIncludeApply.doc, 'n-001'), mm.spatialMaps[0].nodePositions['n-001'], 'manual moved');
assert.strictEqual(posOf(mmIncludeApply.doc, 'n-001').mode, 'auto', 'auto layout output sets mode auto');
let mmLocked = lock(mm, 'n-001', true);
const mmLockedInclude = L.previewLocalOptimize(mmLocked, { seedNodeIds: ['n-002'], hops: 1, seed: 42, includeManual: true });
assert.strictEqual(mmLockedInclude.ok, true, mmLockedInclude.error);
assert.ok(mmLockedInclude.protectedIds.indexOf('n-001') >= 0, 'locked still protected with includeManual');
assert.ok(mmLockedInclude.changes.every((c) => c.nodeId !== 'n-001'), 'locked never moves even with includeManual');
assert.ok(mmLockedInclude.protectedDetails.some((p) => p.nodeId === 'n-001' && p.reason === 'locked'));

/* ================= global preview / confirm / apply ================= */
let g = buildDoc(6, { relations: [['n-001', 'n-002'], ['n-002', 'n-003'], ['n-003', 'n-004'], ['n-004', 'n-005'], ['n-005', 'n-006']] });
g = place(g, 'n-001', 0, 0, 0, 'auto');
g = place(g, 'n-002', 12, 0, 0, 'auto');
g = place(g, 'n-003', 0, 12, 0, 'auto');
g = place(g, 'n-004', 0, 0, 12, 'manual');
g = place(g, 'n-005', 12, 12, 12, 'auto');
g = place(g, 'n-006', -12, -12, -12, 'auto');
g = lock(g, 'n-001', true);
const beforeGlobal = M.clone(g);
const gp = L.previewGlobalOptimize(g, { seed: 42 });
assert.strictEqual(gp.ok, true, gp.error);
assert.strictEqual(gp.preview, true);
assert.strictEqual(gp.applied, false);
assert.strictEqual(gp.op, 'global-optimize');
assert.ok(typeof gp.transactionId === 'string' && gp.transactionId.indexOf('tx-global-optimize') === 0);
assert.strictEqual(gp.algorithmVersion, L.ALGORITHM_VERSION);
assert.strictEqual(gp.seed, 42);
assert.strictEqual(gp.options.seed, 42);
assert.deepStrictEqual(gp.options.weights, { relation: 1, collision: 3, hierarchy: 0.5, distribution: 0.3, stability: 0.35 });
assert.ok(Array.isArray(gp.changes) && gp.changes.length > 0);
gp.changes.forEach((c) => {
  assert.ok(typeof c.nodeId === 'string');
  assert.ok(c.before && Number.isFinite(c.before.x) && Number.isFinite(c.before.y) && Number.isFinite(c.before.z));
  assert.ok(c.after && Number.isFinite(c.after.x) && Number.isFinite(c.after.y) && Number.isFinite(c.after.z));
});
assert.deepStrictEqual(gp.changedIds, gp.changes.map((c) => c.nodeId));
assert.ok(gp.protectedIds.indexOf('n-001') >= 0, 'locked in protectedIds');
assert.ok(gp.protectedIds.indexOf('n-004') >= 0, 'manual in protectedIds');
gp.changes.forEach((c) => {
  assert.ok(['n-001', 'n-004'].indexOf(c.nodeId) < 0, 'global does not move locked/manual: ' + c.nodeId);
});
assert.deepStrictEqual(gp.sectionImpact, [], 'sectionImpact placeholder empty');
assert.ok(gp.metricsBefore && gp.metricsAfter);
assert.strictEqual(gp.metricsBefore.nodeCount, 6);
assert.strictEqual(gp.metricsAfter.nodeCount, 6);
assert.ok(gp.before && gp.before.spatialMap && gp.after && gp.after.spatialMap);
assert.deepStrictEqual(gp.before.spatialMap.nodePositions, beforeGlobal.spatialMaps[0].nodePositions, 'preview before snapshot = current positions');
assert.deepStrictEqual(gp.proposedNodePositions, gp.after.spatialMap.nodePositions);
assert.strictEqual(L.validatePreview(g, gp).ok, true, 'fresh preview validates');
assert.deepStrictEqual(g, beforeGlobal, 'previewGlobalOptimize does not mutate input doc');

/* apply requires explicit confirmation */
const noConfirm = L.applyPreview(g, gp, false);
assert.strictEqual(noConfirm.ok, false);
assert.strictEqual(noConfirm.error, 'confirmation-required');
assert.strictEqual(noConfirm.rolledBack, true);
assert.deepStrictEqual(noConfirm.doc, beforeGlobal, 'unconfirmed apply returns unchanged doc');
const noConfirm2 = L.applyPreview(g, gp, { confirm: false });
assert.strictEqual(noConfirm2.ok, false);
assert.strictEqual(noConfirm2.applied, false);
assert.deepStrictEqual(noConfirm2.doc, beforeGlobal);

const ga = L.applyPreview(g, gp, true);
assert.strictEqual(ga.ok, true, ga.error);
assert.strictEqual(ga.applied, true);
assert.strictEqual(ga.preview, false);
assert.strictEqual(ga.op, 'global-optimize');
assert.strictEqual(ga.transactionId, gp.transactionId);
assert.strictEqual(ga.algorithmVersion, L.ALGORITHM_VERSION);
assert.strictEqual(ga.seed, 42);
assert.deepStrictEqual(ga.changes.map((c) => c.nodeId), gp.changedIds);
assert.strictEqual(M.validateKnowledge(ga.doc).ok, true, 'applied doc validates');
assert.deepStrictEqual(g, beforeGlobal, 'input doc not mutated by apply');
deepEqualExceptSpatialPositions(beforeGlobal, ga.doc, 'global apply');
assert.deepStrictEqual(ga.doc.layouts, beforeGlobal.layouts, '2D layout unchanged');
assert.deepStrictEqual(ga.doc.nodes, beforeGlobal.nodes, 'nodes unchanged');
assert.deepStrictEqual(ga.doc.relations, beforeGlobal.relations, 'relations unchanged');
assert.deepStrictEqual(ga.doc.researchSections, beforeGlobal.researchSections, 'researchSections unchanged');
assert.deepStrictEqual(ga.doc.settings, beforeGlobal.settings, 'settings unchanged');
assert.deepStrictEqual(posOf(ga.doc, 'n-001'), beforeGlobal.spatialMaps[0].nodePositions['n-001'], 'locked node byte-identical after global apply');
assert.deepStrictEqual(posOf(ga.doc, 'n-004'), beforeGlobal.spatialMaps[0].nodePositions['n-004'], 'manual node byte-identical after global apply');
assert.deepStrictEqual(ga.after.spatialMap, ga.doc.spatialMaps[0], 'apply after snapshot = doc spatialMap');
assert.deepStrictEqual(ga.before.spatialMap, beforeGlobal.spatialMaps[0], 'apply before snapshot = old spatialMap');
assert.deepStrictEqual(ga.sectionImpact, []);
assert.ok(ga.metricsAfter && ga.metricsAfter.stability.maxDisplacement >= 0);
ga.changes.forEach((c) => {
  assert.ok(c.displacement > 0);
  assert.deepStrictEqual(posOf(ga.doc, c.nodeId).x, c.after.x);
  assert.strictEqual(posOf(ga.doc, c.nodeId).mode, 'auto');
  assert.strictEqual(posOf(ga.doc, c.nodeId).locked, false);
  assert.strictEqual(posOf(ga.doc, c.nodeId).status, 'placed');
});

/* includeManual global: manual may move, locked still stays */
const gpManual = L.previewGlobalOptimize(g, { seed: 42, includeManual: true });
assert.strictEqual(gpManual.ok, true, gpManual.error);
assert.ok(gpManual.protectedIds.indexOf('n-001') >= 0, 'locked protected');
assert.strictEqual(gpManual.protectedIds.indexOf('n-004'), -1, 'manual not protected with includeManual');
assert.ok(gpManual.changes.some((c) => c.nodeId === 'n-004'), 'manual node moves with includeManual');
assert.ok(gpManual.changes.every((c) => c.nodeId !== 'n-001'), 'locked still excluded');
const gaManual = L.applyPreview(g, gpManual, true);
assert.strictEqual(gaManual.ok, true, gaManual.error);
assert.notDeepStrictEqual(posOf(gaManual.doc, 'n-004'), beforeGlobal.spatialMaps[0].nodePositions['n-004']);
assert.strictEqual(posOf(gaManual.doc, 'n-004').mode, 'auto');
assert.deepStrictEqual(posOf(gaManual.doc, 'n-001'), beforeGlobal.spatialMaps[0].nodePositions['n-001'], 'locked still untouched');

/* hidden nodes are still processed by the engine (hidden is view-only) */
let hiddenDoc = M.hideNodes(g, ['n-002']).doc;
const gpHidden = L.previewGlobalOptimize(hiddenDoc, { seed: 42 });
assert.strictEqual(gpHidden.ok, true, gpHidden.error);
assert.ok(gpHidden.scopeNodeIds.indexOf('n-002') >= 0, 'hidden node included in global layout scope');
assert.strictEqual(gpHidden.doc, undefined);
assert.ok(gpHidden.changes.some((c) => c.nodeId === 'n-002'), 'hidden node can move');

/* ================= determinism ================= */
const d1 = L.previewGlobalOptimize(g, { seed: 123 });
const d2 = L.previewGlobalOptimize(g, { seed: 123 });
assert.deepStrictEqual(d1, d2, 'same input + seed + version -> identical preview');
const d3 = L.previewGlobalOptimize(g, { seed: 124 });
assert.strictEqual(d3.seed, 124);
assert.notStrictEqual(d3.transactionId, d1.transactionId, 'seed is recorded in transactionId/options');
assert.strictEqual(d3.options.seed, 124);
// initialize uses the seed for placement (different seeds differ); the optimizer
// converges to the same local optimum for the same scene and records the seed.
const d1b = L.previewGlobalOptimize(M.clone(g), { seed: 123 });
assert.deepStrictEqual(d1b.changes, d1.changes, 'stable id ordering / input clone independent');
const run1 = L.runGlobalOptimize(g, { seed: 7 }, true);
const run2 = L.runGlobalOptimize(g, { seed: 7 }, true);
assert.strictEqual(run1.ok, true, run1.error);
assert.deepStrictEqual(run1.doc, run2.doc, 'runGlobalOptimize deterministic');
const customWeight = L.previewGlobalOptimize(g, { seed: 123, weights: { relation: 2, collision: 1 } });
assert.strictEqual(customWeight.ok, true, customWeight.error);
assert.strictEqual(customWeight.options.weights.relation, 2);
assert.strictEqual(customWeight.options.weights.collision, 1);
assert.notStrictEqual(customWeight.metricsAfter.energy, d1.metricsAfter.energy, 'weights affect energy');
assert.strictEqual(customWeight.algorithmVersion, d1.algorithmVersion);
assert.strictEqual(customWeight.options.algorithmVersion, undefined, 'algorithmVersion is a top-level field, not an option');

/* ================= undo / redo / rollback ================= */
const undone = L.undoTransaction(ga.doc, ga);
assert.strictEqual(undone.ok, true);
assert.deepStrictEqual(undone.doc.spatialMaps, beforeGlobal.spatialMaps, 'undoTransaction restores before snapshot');
const redone = L.redoTransaction(undone.doc, ga);
assert.strictEqual(redone.ok, true);
assert.deepStrictEqual(redone.doc.spatialMaps, ga.doc.spatialMaps, 'redoTransaction restores after snapshot');
assert.deepStrictEqual(L.rollbackTransaction(ga), beforeGlobal.spatialMaps[0], 'rollbackTransaction returns before snapshot');
assert.strictEqual(L.undoTransaction(ga.doc, null).ok, false);

/* ================= tamper detection + full rollback ================= */
function tamper(mutator, label, expectPattern) {
  const p = M.clone(gp);
  mutator(p);
  const orig = M.clone(g);
  const res = L.applyPreview(g, p, true);
  assert.strictEqual(res.ok, false, 'tampered preview rejected: ' + label);
  assert.strictEqual(res.applied, false, label + ': applied false');
  assert.strictEqual(res.rolledBack, true, label + ': rolledBack true');
  assert.deepStrictEqual(res.doc, orig, label + ': full rollback (doc unchanged)');
  assert.deepStrictEqual(g, orig, label + ': input doc unchanged');
  if (expectPattern) assert.ok(expectPattern.test(res.error || ''), label + ': error should match ' + expectPattern + ', got: ' + res.error);
}
tamper((p) => { p.algorithmVersion = 'ks-layout-old'; }, 'algorithmVersion', /algorithmVersion/);
tamper((p) => { p.seed = 99; }, 'seed mismatch', /seed/);
tamper((p) => { p.options.seed = 99; }, 'options seed mismatch', /seed/);
tamper((p) => { delete p.options; }, 'options missing', /options/);
tamper((p) => { p.op = 'initialize'; }, 'op invalid', /op/);
tamper((p) => { p.applied = true; }, 'flags invalid', /flags/);
tamper((p) => { p.sectionImpact = 'x'; }, 'sectionImpact type', /sectionImpact/);
tamper((p) => { p.changedIds = p.changedIds.concat(['n-002']); }, 'changedIds mismatch', /changedIds/);
tamper((p) => { p.changes[0].before.x += 1; }, 'before mismatch', /before/);
tamper((p) => { p.changes[0].after.x = NaN; }, 'non-finite after', /after invalid/);
tamper((p) => { p.changes[0].after.y = 1e9; p.after.spatialMap.nodePositions[p.changes[0].nodeId].y = 1e9; }, 'out of range', /out of range/);
tamper((p) => { p.changes[0].after.z += 2; }, 'after snapshot mismatch', /after snapshot/);
tamper((p) => { p.after.spatialMap.nodePositions[p.changes[0].nodeId].x += 0.5; }, 'after snapshot altered', /after snapshot/);
tamper((p) => { p.after.spatialMap.nodePositions['n-999'] = { x: 1, y: 2, z: 3, mode: 'auto', locked: false, status: 'placed' }; }, 'unknown node in after snapshot', /unknown node/);
tamper((p) => { p.before.spatialMap.nodePositions['n-999'] = { x: 1, y: 2, z: 3, mode: 'auto', locked: false, status: 'placed' }; }, 'unknown node in before snapshot', /unknown node/);
tamper((p) => {
  const id = p.changes[0].nodeId;
  p.changes[0].nodeId = 'n-999';
  p.changedIds[0] = 'n-999';
  p.after.spatialMap.nodePositions['n-999'] = p.after.spatialMap.nodePositions[id];
  delete p.after.spatialMap.nodePositions[id];
}, 'unknown node in changes', /unknown node/);
tamper((p) => {
  // after snapshot changes an unlisted (protected) node
  p.after.spatialMap.nodePositions['n-001'] = { x: 5, y: 5, z: 5, mode: 'auto', locked: false, status: 'placed' };
}, 'unlisted node changed in after snapshot', /unlisted/);
tamper((p) => {
  // add locked node n-001 as a change
  const cur = p.before.spatialMap.nodePositions['n-001'];
  const after = { x: cur.x + 1, y: cur.y, z: cur.z };
  p.changes.push({ nodeId: 'n-001', before: { x: cur.x, y: cur.y, z: cur.z }, after, displacement: 1, modeBefore: 'auto', modeAfter: 'auto' });
  p.changedIds.push('n-001');
  p.after.spatialMap.nodePositions['n-001'] = { x: after.x, y: after.y, z: after.z, mode: 'auto', locked: false, status: 'placed' };
}, 'locked node change', /locked/);
tamper((p) => {
  // add manual node n-004 as a change without includeManual
  const cur = p.before.spatialMap.nodePositions['n-004'];
  const after = { x: cur.x + 1, y: cur.y, z: cur.z };
  p.changes.push({ nodeId: 'n-004', before: { x: cur.x, y: cur.y, z: cur.z }, after, displacement: 1, modeBefore: 'manual', modeAfter: 'auto' });
  p.changedIds.push('n-004');
  p.after.spatialMap.nodePositions['n-004'] = { x: after.x, y: after.y, z: after.z, mode: 'auto', locked: false, status: 'placed' };
}, 'manual node change protected', /manual/);
tamper((p) => {
  // flip includeManual and add manual node, but stale protectedIds still lists it
  p.options.includeManual = true;
  const cur = p.before.spatialMap.nodePositions['n-004'];
  const after = { x: cur.x + 1, y: cur.y, z: cur.z };
  p.changes.push({ nodeId: 'n-004', before: { x: cur.x, y: cur.y, z: cur.z }, after, displacement: 1, modeBefore: 'manual', modeAfter: 'auto' });
  p.changedIds.push('n-004');
  p.after.spatialMap.nodePositions['n-004'] = { x: after.x, y: after.y, z: after.z, mode: 'auto', locked: false, status: 'placed' };
}, 'includeManual flip with stale protectedIds', /protected/);
// duplicate change entries
tamper((p) => {
  const c = M.clone(p.changes[0]);
  p.changes.push(c);
  p.changedIds.push(c.nodeId);
}, 'duplicate change', /duplicate/);
// unplaced node in changes
let unplacedDoc = buildDoc(3, { relations: [['n-001', 'n-002']] });
unplacedDoc = place(unplacedDoc, 'n-001', 0, 0, 0, 'auto');
unplacedDoc = place(unplacedDoc, 'n-002', 5, 0, 0, 'auto');
const upPreview = L.previewGlobalOptimize(unplacedDoc, { seed: 1 });
assert.strictEqual(upPreview.ok, true);
const upTampered = M.clone(upPreview);
const n3cur = upTampered.before.spatialMap.nodePositions['n-003'];
assert.strictEqual(n3cur, undefined);
upTampered.changes.push({ nodeId: 'n-003', before: { x: 0, y: 0, z: 0 }, after: { x: 1, y: 1, z: 1 }, displacement: 1, modeBefore: 'auto', modeAfter: 'auto' });
upTampered.changedIds.push('n-003');
upTampered.after.spatialMap.nodePositions['n-003'] = { x: 1, y: 1, z: 1, mode: 'auto', locked: false, status: 'placed' };
const upRes = L.applyPreview(unplacedDoc, upTampered, true);
assert.strictEqual(upRes.ok, false, 'unplaced node change rejected');
assert.deepStrictEqual(upRes.doc, unplacedDoc, 'rollback on unplaced change');

/* ================= metrics ================= */
const m = L.computeMetrics(g, null, null, {});
assert.strictEqual(m.nodeCount, 6);
assert.strictEqual(m.relationCount, 5);
assert.strictEqual(m.hierarchy.count, 3, 'buildDoc parents: n2<-n1, n4<-n3, n5<-n4');
assert.ok(Number.isFinite(m.energy));
assert.ok(typeof m.energyNote === 'string' && m.energyNote.indexOf('comparable') >= 0);
assert.ok(m.distribution.rmsRadius > 0);
assert.ok(Array.isArray(m.collisionPairs));

/* ================= scale 30 / 100 + guard ================= */
function buildLarge(n) {
  const d = M.createEmptyKnowledge(NOW);
  for (let i = 1; i <= n; i += 1) {
    const id = 'n-' + String(i).padStart(3, '0');
    const parent = i > 1 && i % 7 !== 0 ? 'n-' + String(i - 1).padStart(3, '0') : null;
    d.nodes.push(mkNode(i, parent));
    d.layouts[0].nodes[id] = { x: i * 9, y: (i % 13) * 11 };
    d.spatialMaps[0].nodePositions[id] = {
      x: ((i * 37) % 101 - 50) / 10,
      y: ((i * 53) % 97 - 48) / 10,
      z: ((i * 29) % 89 - 44) / 10,
      mode: 'auto', locked: false, status: 'placed'
    };
  }
  for (let i = 1; i <= n; i += 1) {
    const from = 'n-' + String(i).padStart(3, '0');
    const to = 'n-' + String(i % n + 1).padStart(3, '0');
    d.relations.push(mkRel(i, from, to, ['supports', 'causes', 'depends_on', 'analogous_to'][i % 4]));
  }
  return d;
}
const timings = {};
[30, 100].forEach((n) => {
  const big = buildLarge(n);
  assert.strictEqual(M.validateKnowledge(big).ok, true, 'large doc validates n=' + n);
  const t0 = Date.now();
  const p = L.previewGlobalOptimize(big, { seed: 42 });
  const t1 = Date.now();
  assert.strictEqual(p.ok, true, 'preview n=' + n + ': ' + p.error);
  assert.strictEqual(p.metricsBefore.nodeCount, n);
  assert.ok(p.changes.length > 0);
  const a = L.applyPreview(big, p, true);
  const t2 = Date.now();
  assert.strictEqual(a.ok, true, 'apply n=' + n + ': ' + a.error);
  assert.strictEqual(M.validateKnowledge(a.doc).ok, true);
  assert.strictEqual(a.doc.layouts[0].nodes['n-001'].x, big.layouts[0].nodes['n-001'].x, '2D untouched n=' + n);
  p.changes.forEach((c) => {
    assert.ok(Number.isFinite(posOf(a.doc, c.nodeId).x) && Math.abs(posOf(a.doc, c.nodeId).x) <= L.MAX_COORD);
  });
  timings[n] = { previewMs: t1 - t0, applyMs: t2 - t1, changes: p.changes.length };
  assert.ok(t1 - t0 < 5000, '100-node preview should finish well under 5s');
});
console.log('phase3 layout scale timings:', JSON.stringify(timings));

/* maxNodes guard */
const big30 = buildLarge(30);
const guard = L.previewGlobalOptimize(big30, { seed: 1, maxNodes: 10 });
assert.strictEqual(guard.ok, false, 'maxNodes guard');
assert.ok(/too-many-nodes/.test(guard.error));
assert.deepStrictEqual(guard.doc, big30, 'guard failure returns unchanged doc');

/* timeout guard */
const big100 = buildLarge(100);
const timeoutRes = L.previewGlobalOptimize(big100, { seed: 1, iterations: 1000, timeoutMs: 1 });
assert.strictEqual(timeoutRes.ok, false, 'timeout should abort long run');
assert.ok(/layout-timeout/.test(timeoutRes.error), 'timeout error: ' + timeoutRes.error);
assert.deepStrictEqual(timeoutRes.doc, big100, 'timeout returns unchanged doc');

/* ================= invalid input ================= */
assert.strictEqual(L.previewGlobalOptimize(null, {}).ok, false);
assert.strictEqual(L.previewGlobalOptimize({ nodes: 'x', relations: [] }, {}).ok, false);
assert.strictEqual(L.previewGlobalOptimize({ nodes: [], relations: [], spatialMaps: 'x' }, {}).ok, false);
assert.strictEqual(L.initializeLayout(null, {}).ok, false);
assert.strictEqual(L.initializeLayout({ nodes: [], relations: [] }, { seed: 'x' }).ok, false);
assert.strictEqual(L.applyPreview(null, null, true).ok, false);
assert.strictEqual(L.previewGlobalOptimize(g, { weights: { relation: -1 } }).ok, false);
assert.strictEqual(L.initializeLayout(g, { includeManual: 'x' }).ok, false);

/* ================= app-style snapshot undo/redo integration ================= */
const appBefore = M.clone(g);
const appApply = L.applyPreview(g, gp, true);
assert.strictEqual(appApply.ok, true);
const history = [appBefore];
let cur = appApply.doc;
assert.strictEqual(history.length, 1);
// undo
const future = [M.clone(cur)];
cur = history.pop();
assert.deepStrictEqual(cur, appBefore, 'undo restores whole doc incl. SpatialMap');
// redo
history.push(M.clone(cur));
cur = future.pop();
assert.deepStrictEqual(cur, appApply.doc, 'redo restores applied doc');

/* ================= applyPreview on old doc without spatialMaps ================= */
let oldG = buildDoc(3, { relations: [['n-001', 'n-002']] });
delete oldG.spatialMaps;
// global preview on old doc: all unplaced -> no changes
const oldPreview = L.previewGlobalOptimize(oldG, { seed: 1 });
assert.strictEqual(oldPreview.ok, true, oldPreview.error);
assert.deepStrictEqual(oldPreview.changes, []);
assert.strictEqual(oldPreview.metricsBefore.nodeCount, 0);
const oldApply = L.applyPreview(oldG, oldPreview, true);
assert.strictEqual(oldApply.ok, true, oldApply.error);
assert.strictEqual(oldApply.doc.spatialMaps.length, 1, 'apply adds default spatial map on old doc');
assert.strictEqual(oldG.spatialMaps, undefined, 'old doc input not mutated');
assert.strictEqual(M.validateKnowledge(oldApply.doc).ok, true);

console.log('v4 phase3 layout engine tests OK');
