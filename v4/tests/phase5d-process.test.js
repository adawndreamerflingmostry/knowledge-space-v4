/*
 * v4 Phase 5D — Processes (first-class objects) model + pure helper tests.
 * Pure Node, synthetic data only. Never touches real data/v4 or old v3.
 */
'use strict';
const assert = require('assert');
const M = require('../web/model.js');
const PX = require('../web/process-utils.js');
const SS = require('../web/spatial-scene.js');

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed += 1; console.log('ok - ' + name); }
  catch (e) { failed += 1; console.error('FAIL - ' + name + '\n  ' + (e && e.stack || e)); }
}
const T = 1766707200000;

function baseDoc() {
  let doc = M.createEmptyKnowledge(T);
  let r = M.addNode(doc, { id: 'n-a', title: '前提 A', type: 'concept', content: 'A' }, T + 1); assert.strictEqual(r.ok, true); doc = r.doc;
  r = M.addNode(doc, { id: 'n-b', title: '前提 B', type: 'note', content: 'B', mapParentId: 'n-a' }, T + 1); assert.strictEqual(r.ok, true); doc = r.doc;
  r = M.addNode(doc, { id: 'n-c', title: '结论 C', type: 'theory', content: 'C', mapParentId: 'n-b' }, T + 1); assert.strictEqual(r.ok, true); doc = r.doc;
  r = M.addNode(doc, { id: 'n-d', title: '旁支 D', type: 'question', content: 'D' }, T + 1); assert.strictEqual(r.ok, true); doc = r.doc;
  r = M.addRelation(doc, { id: 'rel-001', from: 'n-a', to: 'n-b', type: 'supports', label: '支撑' }, T + 2); assert.strictEqual(r.ok, true); doc = r.doc;
  r = M.setNodePosition(doc, 'n-a', 100, 100); doc = r.doc;
  r = M.setNodePosition(doc, 'n-b', 300, 100); doc = r.doc;
  r = M.setNodePosition(doc, 'n-c', 500, 300); doc = r.doc;
  r = M.setNodePosition(doc, 'n-d', 700, 100); doc = r.doc;
  return doc;
}

function addProc(doc, extra) {
  const r = M.addProcess(doc, Object.assign({
    name: '推导：A+B → C', type: 'deduction', status: 'active',
    inputs: [{ nodeId: 'n-a', role: '前提' }, { nodeId: 'n-b' }],
    outputs: [{ nodeId: 'n-c', role: '结论' }]
  }, extra || {}), T + 10);
  assert.strictEqual(r.ok, true, r.error || '');
  return r.doc;
}

/* ---------------- model: defaults / legacy / validation ---------------- */
check('empty doc has processes [] and validates', () => {
  const d = M.createEmptyKnowledge(T);
  assert.deepStrictEqual(d.processes, []);
  assert.strictEqual(M.validateKnowledge(d).ok, true);
});

check('legacy {id,name} process remains valid; normalizeProcess fills defaults', () => {
  const d = M.createEmptyKnowledge(T);
  d.processes = [{ id: 'p-old', name: '旧保留过程' }];
  assert.strictEqual(M.validateKnowledge(d).ok, true);
  const norm = M.normalizeProcess(d.processes[0]);
  assert.strictEqual(norm.type, 'other');
  assert.strictEqual(norm.status, 'draft');
  assert.deepStrictEqual(norm.inputs, []);
  assert.deepStrictEqual(norm.outputs, []);
  assert.strictEqual(norm.note, '');
  assert.deepStrictEqual(norm.evidence, []);
  d.processes = [norm];
  assert.strictEqual(M.validateKnowledge(d).ok, true, 'normalized legacy doc valid');
});

check('addProcess creates full object with defaults and timestamps', () => {
  let d = baseDoc();
  const r = M.addProcess(d, { name: '实验 1', inputs: [{ nodeId: 'n-a', role: '样本' }] }, T + 5);
  assert.strictEqual(r.ok, true, r.error);
  const p = r.doc.processes[0];
  assert.strictEqual(p.id, 'proc-001');
  assert.strictEqual(p.name, '实验 1');
  assert.strictEqual(p.type, 'other');
  assert.strictEqual(p.status, 'draft');
  assert.strictEqual(p.note, '');
  assert.deepStrictEqual(p.evidence, []);
  assert.deepStrictEqual(p.inputs, [{ nodeId: 'n-a', role: '样本' }]);
  assert.deepStrictEqual(p.outputs, []);
  assert.strictEqual(p.createdAt, T + 5);
  assert.strictEqual(p.updatedAt, T + 5);
  assert.strictEqual(M.validateKnowledge(r.doc).ok, true, JSON.stringify(M.validateKnowledge(r.doc).errors));
  assert.strictEqual(d.processes.length, 0, 'input doc not mutated');
});

check('addProcess requires name and at least one port; rejects bad enums/types/roles', () => {
  let d = baseDoc();
  assert.ok(M.addProcess(d, { name: '', inputs: [{ nodeId: 'n-a' }] }).error.includes('name'));
  assert.ok(M.addProcess(d, { name: 'x', inputs: [], outputs: [] }).error.includes('at least one'));
  assert.ok(M.addProcess(d, { name: 'x', type: 'bogus', inputs: [{ nodeId: 'n-a' }] }).error.includes('type'));
  assert.ok(M.addProcess(d, { name: 'x', status: 'bogus', inputs: [{ nodeId: 'n-a' }] }).error.includes('status'));
  assert.ok(M.addProcess(d, { name: 'x', inputs: [{ nodeId: 'missing' }] }).error.includes('missing node'));
  assert.ok(M.addProcess(d, { name: 'x', inputs: [{ nodeId: 'n-a', role: 5 }] }).error.includes('role'));
  assert.ok(M.addProcess(d, { name: 'x', inputs: [{ nodeId: 'n-a' }], note: 3 }).error.includes('note'));
  assert.ok(M.addProcess(d, { name: 'x', inputs: [{ nodeId: 'n-a' }], evidence: 'bad' }).error.includes('evidence'));
  assert.ok(M.addProcess(d, { name: 'x', inputs: [{ nodeId: 'n-a' }], evidence: [5] }).error.includes('evidence[0]'));
});

check('same-side duplicate nodeId rejected; same node allowed across sides', () => {
  let d = baseDoc();
  const bad = M.addProcess(d, { name: 'dup', inputs: [{ nodeId: 'n-a' }, { nodeId: 'n-a' }] });
  assert.strictEqual(bad.ok, false);
  assert.ok(bad.error.includes('duplicate nodeId: n-a'), bad.error);
  const ok = M.addProcess(d, { name: 'transform', inputs: [{ nodeId: 'n-a', role: '前' }], outputs: [{ nodeId: 'n-a', role: '后' }] }, T + 6);
  assert.strictEqual(ok.ok, true, ok.error);
  assert.strictEqual(M.validateKnowledge(ok.doc).ok, true);
});

check('process id uniqueness + conflict with node/relation id rejected; custom id works', () => {
  let d = addProc(baseDoc(), { id: 'proc-custom' });
  assert.ok(M.addProcess(d, { id: 'proc-custom', name: 'x', inputs: [{ nodeId: 'n-a' }] }).error.includes('already exists'));
  assert.ok(M.addProcess(d, { id: 'n-a', name: 'x', inputs: [{ nodeId: 'n-a' }] }).error.includes('conflicts'));
  assert.ok(M.addProcess(d, { id: 'rel-001', name: 'x', inputs: [{ nodeId: 'n-a' }] }).error.includes('conflicts'));
  assert.ok(d.processes.some((p) => p.id === 'proc-custom'));
});

check('validateKnowledge rejects malformed processes and layout.processes', () => {
  const mk = () => { const d = baseDoc(); return addProc(d); };
  let d = mk(); d.processes[0].type = 'nope'; assert.ok(M.validateKnowledge(d).errors.some((e) => e.includes('type')));
  d = mk(); d.processes[0].status = 'nope'; assert.ok(M.validateKnowledge(d).errors.some((e) => e.includes('status')));
  d = mk(); d.processes[0].inputs = 'bad'; assert.ok(M.validateKnowledge(d).errors.some((e) => e.includes('inputs')));
  d = mk(); d.processes[0].inputs = [{ nodeId: 'ghost' }]; assert.ok(M.validateKnowledge(d).errors.some((e) => e.includes('missing node')));
  d = mk(); d.processes[0].inputs = [{ nodeId: 'n-a' }, { nodeId: 'n-a' }]; assert.ok(M.validateKnowledge(d).errors.some((e) => e.includes('duplicate nodeId')));
  d = mk(); d.processes[0].inputs = [{ nodeId: 'n-a', role: 9 }]; assert.ok(M.validateKnowledge(d).errors.some((e) => e.includes('role')));
  d = mk(); d.processes[0].evidence = [false]; assert.ok(M.validateKnowledge(d).errors.some((e) => e.includes('evidence')));
  d = mk(); d.processes[0].createdAt = 'x'; assert.ok(M.validateKnowledge(d).errors.some((e) => e.includes('createdAt')));
  d = mk(); d.layouts[0].processes = { 'proc-missing': { x: 1, y: 2 } }; assert.ok(M.validateKnowledge(d).errors.some((e) => e.includes('missing process')));
  d = mk(); d.layouts[0].processes = { 'proc-001': { x: 'a', y: 2 } }; assert.ok(M.validateKnowledge(d).errors.some((e) => e.includes('finite numbers')));
  d = mk(); d.layouts[0].processes = []; assert.ok(M.validateKnowledge(d).errors.some((e) => e.includes('must be an object')));
});

/* ---------------- CRUD / isolation ---------------- */
check('add/update/delete process never creates or mutates nodes/relations/resources/sections/spatialMaps', () => {
  let d = baseDoc();
  const snapshot = {
    nodes: JSON.stringify(d.nodes), relations: JSON.stringify(d.relations),
    links: JSON.stringify(d.nodeResourceLinks), maps: JSON.stringify(d.spatialMaps),
    sections: JSON.stringify(d.researchSections), layoutNodes: JSON.stringify(d.layouts[0].nodes),
    hidden: JSON.stringify(d.layouts[0].hiddenNodeIds)
  };
  d = addProc(d);
  let r = M.updateProcess(d, 'proc-001', { name: '更新', type: 'synthesis', status: 'supported', note: '备注', evidence: ['证据1', { ref: 'x' }], outputs: [{ nodeId: 'n-c', role: '结论' }, { nodeId: 'n-d' }] }, T + 20);
  assert.strictEqual(r.ok, true, r.error); d = r.doc;
  assert.strictEqual(d.processes[0].name, '更新');
  assert.strictEqual(d.processes[0].type, 'synthesis');
  assert.strictEqual(d.processes[0].status, 'supported');
  assert.strictEqual(d.processes[0].note, '备注');
  assert.deepStrictEqual(d.processes[0].evidence, ['证据1', { ref: 'x' }]);
  assert.strictEqual(d.processes[0].outputs.length, 2);
  assert.strictEqual(d.processes[0].updatedAt, T + 20);
  assert.strictEqual(d.relations.length, 1, 'no relations auto-generated');
  assert.deepStrictEqual(d.nodes.map((n) => n.mapParentId), [null, 'n-a', 'n-b', null], 'mapParentId untouched');
  assert.strictEqual(JSON.stringify(d.nodes), snapshot.nodes);
  assert.strictEqual(JSON.stringify(d.relations), snapshot.relations);
  assert.strictEqual(JSON.stringify(d.nodeResourceLinks), snapshot.links);
  assert.strictEqual(JSON.stringify(d.spatialMaps), snapshot.maps);
  assert.strictEqual(JSON.stringify(d.researchSections), snapshot.sections);
  assert.strictEqual(JSON.stringify(d.layouts[0].nodes), snapshot.layoutNodes);
  assert.strictEqual(JSON.stringify(d.layouts[0].hiddenNodeIds), snapshot.hidden);
  r = M.deleteProcess(d, 'proc-001', T + 30);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.doc.processes.length, 0);
  assert.strictEqual(r.doc.relations.length, 1);
  assert.strictEqual(r.doc.nodes.length, 4);
  assert.ok(M.deleteProcess(r.doc, 'proc-001').error.includes('not found'));
});

check('updateProcess validates patches; id cannot change; 0 ports allowed for legacy/cleanup', () => {
  let d = addProc(baseDoc());
  assert.ok(M.updateProcess(d, 'proc-001', { id: 'proc-002' }).error.includes('cannot be changed'));
  assert.ok(M.updateProcess(d, 'proc-001', { name: '  ' }).error.includes('name'));
  assert.ok(M.updateProcess(d, 'proc-001', { type: 'bad' }).error.includes('type'));
  assert.ok(M.updateProcess(d, 'proc-001', { inputs: [{ nodeId: 'nope' }] }).error.includes('missing node'));
  assert.ok(M.updateProcess(d, 'proc-001', { outputs: [{ nodeId: 'n-c' }, { nodeId: 'n-c' }] }).error.includes('duplicate'));
  assert.ok(M.updateProcess(d, 'missing', { name: 'x' }).error.includes('not found'));
  const r = M.updateProcess(d, 'proc-001', { inputs: [], outputs: [] }, T + 22);
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(M.validateKnowledge(r.doc).ok, true, '0-port process stays valid');
  // legacy rename works without ports
  const legacy = M.createEmptyKnowledge(T); legacy.processes = [{ id: 'p-old', name: 'old' }];
  const r2 = M.updateProcess(legacy, 'p-old', { name: 'renamed' }, T + 23);
  assert.strictEqual(r2.ok, true, r2.error);
  assert.strictEqual(r2.doc.processes[0].name, 'renamed');
});

check('deleteNode removes its ports from all processes, keeps empty processes, undo snapshot restores', () => {
  let d = baseDoc();
  d = addProc(d);
  const r2 = M.addProcess(d, { name: '仅用 A', inputs: [{ nodeId: 'n-a' }] }, T + 11);
  assert.strictEqual(r2.ok, true); d = r2.doc;
  const before = M.clone(d);
  const del = M.deleteNode(d, 'n-a', T + 40);
  assert.strictEqual(del.ok, true, del.error);
  const p1 = del.doc.processes.find((p) => p.id === 'proc-001');
  assert.deepStrictEqual(p1.inputs, [{ nodeId: 'n-b' }], 'n-a removed from inputs, n-b kept');
  assert.deepStrictEqual(p1.outputs, [{ nodeId: 'n-c', role: '结论' }], 'outputs untouched');
  assert.strictEqual(p1.updatedAt, T + 40);
  const p2 = del.doc.processes.find((p) => p.id === 'proc-002');
  assert.strictEqual(p2.inputs.length, 0, 'process emptied by node deletion stays');
  assert.strictEqual(del.doc.processes.length, 2, 'empty process not auto-deleted');
  assert.strictEqual(M.validateKnowledge(del.doc).ok, true, JSON.stringify(M.validateKnowledge(del.doc).errors));
  assert.strictEqual(del.doc.relations.length, 0, 'relation touching n-a removed as before');
  // pure model: original doc still has the port (undo restores snapshot)
  assert.deepStrictEqual(d.processes.find((p) => p.id === 'proc-001').inputs, before.processes.find((p) => p.id === 'proc-001').inputs);
});

check('2D process position: layouts[0].processes CRUD, delete cleanup, validate', () => {
  let d = addProc(baseDoc());
  let r = M.setProcessPosition(d, 'proc-001', 250, 310);
  assert.strictEqual(r.ok, true, r.error); d = r.doc;
  assert.deepStrictEqual(d.layouts[0].processes['proc-001'], { x: 250, y: 310 });
  assert.strictEqual(M.validateKnowledge(d).ok, true);
  assert.ok(M.setProcessPosition(d, 'nope', 1, 2).error.includes('not found'));
  assert.ok(M.setProcessPosition(d, 'proc-001', NaN, 2).error.includes('finite'));
  r = M.clearProcessPosition(d, 'proc-001');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(d.layouts[0].processes['proc-001'] !== undefined, true, 'pure clear does not mutate old doc');
  assert.strictEqual(r.doc.layouts[0].processes['proc-001'], undefined);
  r = M.setProcessPosition(d, 'proc-001', 20, 30); d = r.doc;
  r = M.deleteProcess(d, 'proc-001');
  assert.strictEqual(r.doc.layouts[0].processes['proc-001'], undefined, 'deleteProcess cleans 2D position');
  assert.strictEqual(r.ok, true);
});

/* ---------------- process-utils pure helpers ---------------- */
check('process-utils ports/counts/links (derived, not relations; sides/roles/missing/visible)', () => {
  const d = addProc(baseDoc());
  const p = d.processes[0];
  assert.deepStrictEqual(PX.processPortCounts(p), { inputs: 2, outputs: 1, total: 3 });
  assert.deepStrictEqual(PX.processPortNodeIds(p), ['n-a', 'n-b', 'n-c']);
  const links = PX.processLinks(d, p);
  assert.strictEqual(links.length, 3);
  assert.deepStrictEqual(links.map((l) => l.side + ':' + l.nodeId), ['inputs:n-a', 'inputs:n-b', 'outputs:n-c']);
  assert.strictEqual(links[0].role, '前提');
  assert.strictEqual(links[0].dashed, true);
  assert.strictEqual(links[2].dashed, false);
  assert.strictEqual(links[0].nodeTitle, '前提 A');
  assert.strictEqual(d.relations.length, 1, 'links are derived only, not stored');
  const vis = PX.processLinks(d, p, { visibleIds: new Set(['n-a', 'n-c']) });
  assert.deepStrictEqual(vis.map((l) => l.nodeId), ['n-a', 'n-c']);
  const p2 = Object.assign({}, p, { inputs: [{ nodeId: 'ghost' }], outputs: [] });
  assert.strictEqual(PX.processLinks(d, p2).length, 0);
  assert.strictEqual(PX.processLinks(d, p2, { includeMissing: true })[0].missing, true);
});

check('2D auto position = centroid of port nodes; manual overrides; unanchored fallback', () => {
  const d = addProc(baseDoc());
  const p = d.processes[0];
  const auto = PX.processAutoPosition2D(d, p);
  assert.strictEqual(auto.anchored, true);
  assert.strictEqual(auto.count, 3);
  assert.strictEqual(auto.x, Math.round(((100 + 300 + 500) / 3) * 10) / 10);
  assert.strictEqual(auto.y, Math.round(((100 + 100 + 300) / 3) * 10) / 10);
  const pos = PX.processPosition2D(d, p);
  assert.strictEqual(pos.manual, false);
  assert.strictEqual(pos.x, auto.x);
  let d2 = M.setProcessPosition(d, p.id, 42, 84).doc;
  const pos2 = PX.processPosition2D(d2, d2.processes[0]);
  assert.strictEqual(pos2.manual, true);
  assert.strictEqual(pos2.x, 42);
  assert.strictEqual(pos2.y, 84);
  const emptyProc = { id: 'proc-empty', name: 'e', inputs: [], outputs: [] };
  const pos3 = PX.processPosition2D(d, emptyProc);
  assert.strictEqual(pos3.anchored, false);
  assert.strictEqual(pos3.x, 0);
  assert.strictEqual(pos3.y, 0);
});

check('3D anchor = centroid of placed visible port nodes; no writes; unplaced/hidden/missing reported', () => {
  let d = addProc(baseDoc());
  let r = M.setSpatialPosition(d, 'n-a', { x: 0, y: 0, z: 0 }, {}, T + 50); d = r.doc;
  r = M.setSpatialPosition(d, 'n-b', { x: 6, y: 0, z: 0 }, {}, T + 50); d = r.doc;
  r = M.setSpatialPosition(d, 'n-c', { x: 3, y: 0, z: 3 }, {}, T + 50); d = r.doc;
  const p = d.processes[0];
  const before = JSON.stringify(d.spatialMaps);
  const a = PX.processAnchor3D(d, p);
  assert.strictEqual(a.anchored, true);
  assert.strictEqual(a.placedCount, 3);
  assert.strictEqual(a.x, 3);
  assert.strictEqual(a.y, 0);
  assert.strictEqual(a.z, 1);
  assert.strictEqual(JSON.stringify(d.spatialMaps), before, 'anchor computation never writes positions');
  // hide n-c from 3D visibility -> centroid of n-a,n-b only
  const a2 = PX.processAnchor3D(d, p, { visibleIds: new Set(['n-a', 'n-b']) });
  assert.strictEqual(a2.placedCount, 2);
  assert.strictEqual(a2.x, 3);
  assert.strictEqual(a2.z, 0);
  assert.deepStrictEqual(a2.excludedNodeIds, ['n-c']);
  // only unplaced ports -> no anchor
  const d2 = M.clone(d);
  d2.spatialMaps[0].nodePositions = {};
  const a3 = PX.processAnchor3D(d2, d2.processes[0]);
  assert.strictEqual(a3.anchored, false);
  assert.strictEqual(a3.placedCount, 0);
  assert.deepStrictEqual(a3.unplacedNodeIds, ['n-a', 'n-b', 'n-c']);
  const issues = PX.processIssues(d2, d2.processes[0], { include3d: true });
  assert.ok(issues.some((i) => i.code === 'no-3d-anchor'), JSON.stringify(issues));
  // empty process issues
  assert.ok(PX.processIssues(d, { id: 'x', inputs: [], outputs: [] }).some((i) => i.code === 'no-ports'));
  // missing node issue (constructed invalid in-memory object only)
  assert.ok(PX.processIssues(d, { id: 'x', inputs: [{ nodeId: 'ghost' }] }).some((i) => i.code === 'missing-node'));
});

check('processes do not affect spatial-scene filters / neighborhood / stats', () => {
  const d0 = baseDoc();
  let d1 = addProc(d0);
  d1 = M.setProcessPosition(d1, 'proc-001', 500, 500).doc;
  const a = SS.stats(d0), b = SS.stats(d1);
  assert.deepStrictEqual(a, b, 'stats identical with/without processes');
  const vis = new Set(['n-a', 'n-b', 'n-c', 'n-d']);
  assert.deepStrictEqual(SS.filterRelations(d0, { visibleIds: vis }), SS.filterRelations(d1, { visibleIds: vis }));
  const nb0 = SS.neighborhood(d0, 'n-a', 1, { includeStructure: true });
  const nb1 = SS.neighborhood(d1, 'n-a', 1, { includeStructure: true });
  assert.deepStrictEqual(nb0.nodeIds.slice().sort(), nb1.nodeIds.slice().sort());
  assert.deepStrictEqual(nb0.relationIds.slice().sort(), nb1.relationIds.slice().sort());
  assert.deepStrictEqual(SS.structureEdges(d0), SS.structureEdges(d1));
  // view graph identical
  const g0 = SS.buildViewGraph(d0, { showHidden: true });
  const g1 = SS.buildViewGraph(d1, { showHidden: true });
  assert.deepStrictEqual(g0.visibleIds, g1.visibleIds);
  assert.strictEqual(g0.relations.length, g1.relations.length);
  assert.strictEqual(g0.structureEdges.length, g1.structureEdges.length);
});

check('perfModeFor thresholds and manual override', () => {
  const small = M.createEmptyKnowledge(T);
  assert.strictEqual(PX.perfModeFor(small, 'auto').effective, 'full');
  const big = M.createEmptyKnowledge(T);
  big.nodes = Array.from({ length: 301 }, (_, i) => ({ id: 'n-' + i }));
  const info = PX.perfModeFor(big, 'auto');
  assert.strictEqual(info.effective, 'compact');
  assert.strictEqual(info.autoCompact, true);
  assert.ok(info.reasons.some((r) => r.includes('节点')));
  assert.strictEqual(PX.perfModeFor(big, 'full').effective, 'full');
  assert.strictEqual(PX.perfModeFor(small, 'compact').effective, 'compact');
  const relBig = M.createEmptyKnowledge(T);
  relBig.relations = Array.from({ length: 601 }, () => ({}));
  assert.strictEqual(PX.perfModeFor(relBig, 'auto').effective, 'compact');
  const procBig = M.createEmptyKnowledge(T);
  procBig.processes = Array.from({ length: 101 }, () => ({}));
  assert.strictEqual(PX.perfModeFor(procBig, 'auto').effective, 'compact');
});

check('type/status meta covers all enums', () => {
  M.PROCESS_TYPES.forEach((t) => { assert.ok(PX.typeMeta(t).label); assert.ok(PX.typeMeta(t).color); });
  M.PROCESS_STATUSES.forEach((s) => { assert.ok(PX.statusMeta(s).label); assert.ok(PX.statusMeta(s).color); });
  assert.strictEqual(PX.typeMeta('unknown').label, '其他');
  assert.strictEqual(PX.statusMeta('unknown').label, '草稿');
});

console.log('\nPhase 5D process tests: ' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
