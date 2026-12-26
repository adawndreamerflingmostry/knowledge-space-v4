/*
 * Phase 4 layout tests: sectionImpact computed in previews (initialize/local/
 * global), preview structure, apply anti-tamper validation, only nodePositions
 * written, sections byte-identical, undo restores, locked/manual protection,
 * no-section compatibility, determinism.
 */
const assert = require('assert');
const M = require('../web/model.js');
const SL = require('../web/spatial-layout.js');
const G = require('../web/section-geometry.js');

let checks = 0;
function ok(cond, msg) { assert.ok(cond, msg); checks += 1; }
function eq(a, b, msg) { assert.deepStrictEqual(a, b, msg); checks += 1; }
function clone(v) { return JSON.parse(JSON.stringify(v)); }

const P_XY = { origin: [0, 0, 0], normal: [0, 0, 1], basisU: [1, 0, 0], basisV: [0, 1, 0], thickness: 0.2, extent: { u: 8, v: 6 } };
const P_XZ = { origin: [0, 0, 0], normal: [0, 1, 0], basisU: [1, 0, 0], basisV: [0, 0, -1], thickness: 0.2, extent: { u: 8, v: 6 } };

function buildDoc() {
  let d = M.createEmptyKnowledge(1000);
  const specs = [
    ['n1', '节点一', 0, 0, 0.0],
    ['n2', '节点二', 1.6, 0, 0.4],
    ['n3', '节点三', -1.4, 1.2, -0.5],
    ['n4', '节点四', 0.5, -1.8, 1.2],
    ['n5', '节点五', -2.2, -1.0, 0.9],
    ['n6', '节点六', 2.5, 1.7, -1.1]
  ];
  specs.forEach(function (s, i) {
    d = M.addNode(d, { id: s[0], title: s[1], type: 'note' }, 1001 + i).doc;
    d = M.setSpatialPosition(d, s[0], { x: s[2], y: s[3], z: s[4] }, { mode: 'auto' }, 1100 + i).doc;
  });
  d = M.addRelation(d, { id: 'r1', from: 'n1', to: 'n2', type: 'supports' }, 1201).doc;
  d = M.addRelation(d, { id: 'r2', from: 'n2', to: 'n3', type: 'causes' }, 1202).doc;
  d = M.addRelation(d, { id: 'r3', from: 'n3', to: 'n4', type: 'depends_on' }, 1203).doc;
  d = M.addRelation(d, { id: 'r4', from: 'n4', to: 'n5', type: 'analogous_to' }, 1204).doc;
  d = M.addRelation(d, { id: 'r5', from: 'n5', to: 'n6', type: 'references' }, 1205).doc;
  d = M.addResearchSection(d, { id: 'section-a', name: 'XY 截面', plane: P_XY, membership: { mode: 'hybrid', pinnedNodeIds: ['n3'] } }, 1300).doc;
  d = M.addResearchSection(d, { id: 'section-b', name: 'XZ 截面', plane: P_XZ, membership: { mode: 'hybrid', pinnedNodeIds: ['n4'] } }, 1301).doc;
  d = M.addResearchSection(d, { id: 'section-far', name: '远处截面', plane: Object.assign({}, P_XY, { origin: [0, 0, 100], thickness: 0.1 }) }, 1302).doc;
  return d;
}

function afterDocOf(doc, preview) {
  const d = clone(doc);
  d.spatialMaps[0] = clone(preview.after.spatialMap);
  return d;
}
function expectImpact(doc, preview) {
  return G.computeSectionImpact(doc, afterDocOf(doc, preview));
}

const doc = buildDoc();
ok(M.validateKnowledge(doc).ok, 'doc valid: ' + JSON.stringify(M.validateKnowledge(doc).errors));
const docSectionsSnapshot = JSON.stringify(doc.researchSections);

/* ---------- global preview ---------- */
const pGlobal = SL.previewGlobalOptimize(doc, { seed: 42, iterations: 30 });
ok(pGlobal.ok, 'global preview ok: ' + pGlobal.error);
ok(pGlobal.changes.length > 0, 'global preview changes nodes');
ok(Array.isArray(pGlobal.sectionImpact), 'preview.sectionImpact is array');
const expectedGlobal = expectImpact(doc, pGlobal);
eq(pGlobal.sectionImpact, expectedGlobal, 'preview.sectionImpact matches pure computeSectionImpact');
eq(JSON.stringify(doc.researchSections), docSectionsSnapshot, 'preview never mutates sections');
// far section unchanged -> omitted
ok(!pGlobal.sectionImpact.some(function (e) { return e.sectionId === 'section-far'; }), 'unchanged section omitted from impact');
// force at least one changed section by checking geometry of preview after; if none, build a targeted doc below
let impactForTamper = pGlobal;
let baseForTamper = doc;
if (!pGlobal.sectionImpact.length) {
  // thicken section-a so any movement changes membership? Instead create doc with huge thickness
  const d2 = clone(doc);
  d2.researchSections[0].plane.thickness = 1000;
  const p2 = SL.previewGlobalOptimize(d2, { seed: 42, iterations: 30 });
  ok(p2.ok, 'global preview (thick section) ok');
  ok(p2.sectionImpact.length > 0, 'thick section yields impact changes');
  impactForTamper = p2;
  baseForTamper = d2;
}
const impactDoc = baseForTamper;
const impactPreview = impactForTamper;
ok(impactPreview.sectionImpact.length > 0, 'impact non-empty for tamper tests');

// validatePreview ok
ok(SL.validatePreview(impactDoc, impactPreview).ok, 'validatePreview ok with sectionImpact');
// summary
const sum = G.summarizeSectionImpact(impactPreview.sectionImpact);
ok(sum.changedSectionCount >= 1, 'summary changed sections');

/* ---------- tamper tests ---------- */
function expectRejected(preview, pattern, label) {
  const v = SL.validatePreview(impactDoc, preview);
  ok(!v.ok, label + ' rejected by validatePreview');
  ok(v.errors.some(function (e) { return pattern.test(e); }), label + ' error matches ' + pattern + ' got ' + JSON.stringify(v.errors));
  const ap = SL.applyPreview(impactDoc, preview, true);
  ok(!ap.ok && ap.rolledBack === true, label + ' apply rejected & rolledBack');
  eq(JSON.stringify(ap.doc), JSON.stringify(impactDoc), label + ' doc unchanged on rejection');
}
expectRejected(Object.assign(clone(impactPreview), { sectionImpact: 'x' }), /sectionImpact/, 'non-array sectionImpact');
{
  const p = clone(impactPreview);
  p.sectionImpact[0].addedGeometricIds.push('fake-node');
  expectRejected(p, /sectionImpact does not match/, 'forged addedGeometricIds');
}
{
  const p = clone(impactPreview);
  p.sectionImpact = [];
  expectRejected(p, /sectionImpact does not match/, 'removed impact entries');
}
{
  const p = clone(impactPreview);
  p.sectionImpact[0].intersectionChanges.push({ nodeId: 'n1', change: 'added', before: null, after: { kind: 'geometric', sectionIds: ['section-a', 'section-b'], geometricSectionIds: ['section-a', 'section-b'], pinnedSectionIds: [] } });
  expectRejected(p, /sectionImpact does not match/, 'forged intersection change');
}
{
  const p = clone(impactPreview);
  p.sectionImpact[0].pinnedUnchanged = false;
  expectRejected(p, /sectionImpact does not match/, 'tampered pinnedUnchanged');
}
{
  const p = clone(impactPreview);
  p.sectionImpact[0].addedGeometricIds = 'bad';
  expectRejected(p, /sectionImpact/, 'bad field type');
}
{
  const p = clone(impactPreview);
  p.sectionImpact[0].intersectionChanges[0] = { nodeId: 'n1', change: 'bogus' };
  expectRejected(p, /sectionImpact/, 'bad change type');
}

/* ---------- apply global: only nodePositions, sections untouched ---------- */
const beforeApply = clone(impactDoc);
const applied = SL.applyPreview(impactDoc, impactPreview, true);
ok(applied.ok, 'applyPreview ok: ' + applied.error);
ok(applied.applied === true);
eq(applied.sectionImpact, impactPreview.sectionImpact, 'apply returns validated sectionImpact');
eq(applied.doc.researchSections, beforeApply.researchSections, 'sections byte-identical after apply');
eq(applied.doc.spatialMaps[0].sections, [], 'spatialMaps.sections stays []');
eq(applied.doc.nodes, beforeApply.nodes, 'nodes untouched');
eq(applied.doc.relations, beforeApply.relations, 'relations untouched');
eq(applied.doc.layouts, beforeApply.layouts, '2D layouts untouched');
eq(applied.doc.settings, beforeApply.settings, 'settings untouched');
eq(applied.doc.spatialMaps[0].camera, beforeApply.spatialMaps[0].camera, 'camera untouched');
// only nodePositions changed
const aCopy = clone(applied.doc);
const bCopy = clone(beforeApply);
aCopy.spatialMaps[0].nodePositions = {};
bCopy.spatialMaps[0].nodePositions = {};
eq(JSON.stringify(aCopy), JSON.stringify(bCopy), 'only spatialMaps[0].nodePositions changed');
// recompute impact from before/after docs equals applied.sectionImpact
const recomputed = G.computeSectionImpact(beforeApply, applied.doc);
eq(recomputed, applied.sectionImpact, 'impact recomputed from before/after docs matches');
// membership after apply matches preview.after
applied.sectionImpact.forEach(function (entry) {
  const sec = M.findResearchSection(applied.doc, entry.sectionId);
  const memAfter = G.sectionMembership(sec, applied.doc);
  eq(memAfter.geometric, entry.after.geometricIds, 'after geometric matches applied doc for ' + entry.sectionId);
  eq(memAfter.associated, entry.after.associatedIds, 'after associated matches applied doc');
  eq(memAfter.pinned, entry.before.pinnedIds, 'pinned unchanged in applied doc');
  ok(entry.pinnedUnchanged, 'pinnedUnchanged true');
});
// apply without confirm rejected
const noConfirm = SL.applyPreview(impactDoc, impactPreview, false);
ok(!noConfirm.ok && noConfirm.error === 'confirmation-required', 'apply requires confirm');

/* ---------- undo restores positions and section membership ---------- */
const undone = SL.undoTransaction(applied.doc, applied);
ok(undone.ok, 'undo ok');
eq(undone.doc.spatialMaps[0].nodePositions, impactDoc.spatialMaps[0].nodePositions, 'undo restores before positions');
eq(undone.doc.researchSections, impactDoc.researchSections, 'undo keeps sections');
eq(G.computeSectionImpact(undone.doc, applied.doc), impactPreview.sectionImpact, 'before->after impact still reproducible after undo');
const redone = SL.redoTransaction(undone.doc, applied);
ok(redone.ok);
eq(redone.doc.spatialMaps[0].nodePositions, applied.doc.spatialMaps[0].nodePositions, 'redo restores after positions');

/* ---------- deterministic ---------- */
const pA = SL.previewGlobalOptimize(doc, { seed: 42, iterations: 30 });
const pB = SL.previewGlobalOptimize(doc, { seed: 42, iterations: 30 });
eq(JSON.stringify(pA.sectionImpact), JSON.stringify(pB.sectionImpact), 'sectionImpact deterministic');
eq(pA.transactionId, pB.transactionId, 'transactionId deterministic');

/* ---------- local preview ---------- */
const pLocal = SL.previewLocalOptimize(doc, { seedNodeIds: ['n1'], hops: 1, seed: 42, localIterations: 20 });
ok(pLocal.ok, 'local preview ok: ' + pLocal.error);
eq(pLocal.sectionImpact, expectImpact(doc, pLocal), 'local sectionImpact matches');
ok(SL.validatePreview(doc, pLocal).ok, 'local validatePreview ok');
const localApplied = SL.applyPreview(doc, pLocal, true);
ok(localApplied.ok, 'local apply ok');
eq(localApplied.doc.researchSections, doc.researchSections, 'local apply keeps sections');
const pLocalTamper = clone(pLocal);
if (pLocalTamper.sectionImpact.length) pLocalTamper.sectionImpact[0].name = 'HACKED';
else pLocalTamper.sectionImpact.push({ sectionId: 'section-a', name: 'HACKED', mapId: 'map-main', before: {}, after: {}, addedGeometricIds: [], removedGeometricIds: [], addedAssociatedIds: [], removedAssociatedIds: [], addedMemberIds: [], removedMemberIds: [], pinnedUnchanged: true, intersectionsBefore: [], intersectionsAfter: [], intersectionChanges: [] });
ok(!SL.validatePreview(doc, pLocalTamper).ok, 'local impact tamper rejected');

/* ---------- initialize: sectionImpact returned ---------- */
let initDoc = M.createEmptyKnowledge(2000);
initDoc = M.addNode(initDoc, { id: 'u1', title: '已放置', type: 'note' }, 2001).doc;
initDoc = M.addNode(initDoc, { id: 'u2', title: '未放置', type: 'note' }, 2002).doc;
initDoc = M.addNode(initDoc, { id: 'u3', title: '未放置2', type: 'note' }, 2003).doc;
initDoc = M.setSpatialPosition(initDoc, 'u1', { x: 0, y: 0, z: 0 }, {}, 2004).doc;
initDoc = M.addResearchSection(initDoc, {
  id: 'section-big', name: '大厚度截面',
  plane: { origin: [0, 0, 0], normal: [0, 0, 1], basisU: [1, 0, 0], basisV: [0, 1, 0], thickness: 1000 },
  membership: { mode: 'hybrid', pinnedNodeIds: [] }
}, 2005).doc;
const init = SL.initializeLayout(initDoc, { seed: 42 });
ok(init.ok && init.applied, 'initialize ok: ' + init.error);
ok(Array.isArray(init.sectionImpact), 'initialize returns sectionImpact array');
const expectedInit = G.computeSectionImpact(initDoc, init.doc);
eq(init.sectionImpact, expectedInit, 'initialize sectionImpact matches before/after');
const initImpact = init.sectionImpact.find(function (e) { return e.sectionId === 'section-big'; });
ok(initImpact, 'initialize impact includes section-big');
eq(initImpact.addedGeometricIds, ['u2', 'u3'], 'unplaced nodes added as geometric after initialize');
eq(initImpact.removedGeometricIds, []);
eq(init.doc.researchSections, initDoc.researchSections, 'initialize keeps sections byte-identical');
eq(init.doc.spatialMaps[0].nodePositions.u1, initDoc.spatialMaps[0].nodePositions.u1, 'initialize does not move existing placed node');
// initialize with no sections -> []
const initNoSec = SL.initializeLayout({ ...initDoc, researchSections: [] }, { seed: 42 });
ok(initNoSec.ok);
eq(initNoSec.sectionImpact, [], 'initialize no sections -> []');

/* ---------- locked / manual protection ---------- */
let lockDoc = buildDoc();
lockDoc = M.setSpatialLocked(lockDoc, 'n1', true, 3000).doc;
lockDoc = M.setSpatialPosition(lockDoc, 'n2', { x: 1.6, y: 0, z: 0.4 }, { mode: 'manual' }, 3001).doc;
const pLock = SL.previewGlobalOptimize(lockDoc, { seed: 42, iterations: 30 });
ok(pLock.ok);
ok(pLock.changedIds.indexOf('n1') < 0, 'locked node not in changes');
ok(pLock.changedIds.indexOf('n2') < 0, 'manual node not in changes by default');
ok(pLock.protectedIds.indexOf('n1') >= 0 && pLock.protectedIds.indexOf('n2') >= 0, 'protected listed');
eq(pLock.sectionImpact, expectImpact(lockDoc, pLock), 'locked/manual impact consistent');
ok(SL.validatePreview(lockDoc, pLock).ok, 'locked/manual preview validates');
const lockApplied = SL.applyPreview(lockDoc, pLock, true);
ok(lockApplied.ok);
eq(lockApplied.doc.spatialMaps[0].nodePositions.n1, lockDoc.spatialMaps[0].nodePositions.n1, 'locked position unchanged after apply');
eq(lockApplied.doc.spatialMaps[0].nodePositions.n2, lockDoc.spatialMaps[0].nodePositions.n2, 'manual position unchanged after apply');
eq(lockApplied.doc.researchSections, lockDoc.researchSections, 'sections unchanged with protected nodes');
// includeManual allows manual move but locked still protected
const pLock2 = SL.previewGlobalOptimize(lockDoc, { seed: 42, iterations: 30, includeManual: true });
ok(pLock2.ok);
ok(pLock2.changedIds.indexOf('n1') < 0, 'locked still protected with includeManual');
ok(SL.validatePreview(lockDoc, pLock2).ok, 'includeManual preview validates');

/* ---------- no-section compatibility ---------- */
const noSecDoc = clone(doc);
noSecDoc.researchSections = [];
const pNoSec = SL.previewGlobalOptimize(noSecDoc, { seed: 42, iterations: 30 });
ok(pNoSec.ok);
eq(pNoSec.sectionImpact, [], 'no sections -> sectionImpact []');
ok(SL.validatePreview(noSecDoc, pNoSec).ok, 'no-section preview validates');
const appliedNoSec = SL.applyPreview(noSecDoc, pNoSec, true);
ok(appliedNoSec.ok);
eq(appliedNoSec.sectionImpact, []);
const noSecTamper = clone(pNoSec);
noSecTamper.sectionImpact = [{ sectionId: 'ghost' }];
ok(!SL.validatePreview(noSecDoc, noSecTamper).ok, 'fake impact without sections rejected');

/* ---------- summary / pinned remains unchanged in entries ---------- */
impactPreview.sectionImpact.forEach(function (entry) {
  eq(entry.before.pinnedIds, entry.after.pinnedIds, 'pinned ids unchanged in impact entry');
  ok(entry.pinnedUnchanged === true, 'pinnedUnchanged true');
});

console.log('v4 phase4 layout tests OK (' + checks + ' checks)');
