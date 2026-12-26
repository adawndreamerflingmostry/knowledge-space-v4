/*
 * v4 Phase 5D — large-graph synthetic generator + Node-side performance benchmarks.
 * Synthetic data only (in memory; never written to data/v4 or old v3).
 * Covers 500 nodes (~1000 relations + structure + processes + 2 sections) and
 * a 1000-node stress document.
 */
'use strict';
const assert = require('assert');
const { performance } = require('perf_hooks');
const M = require('../web/model.js');
const SS = require('../web/spatial-scene.js');
const SL = require('../web/spatial-layout.js');
const PU = require('../web/path-utils.js');
const PX = require('../web/process-utils.js');

const { makeSyntheticDoc } = require('./phase5d-fixture.js');

function time(fn, runs) {
  const count = runs || 1;
  let best = Infinity;
  for (let i = 0; i < count; i += 1) {
    const t0 = performance.now();
    fn();
    const dt = performance.now() - t0;
    if (dt < best) best = dt;
  }
  return Math.round(best * 100) / 100;
}

const results = {};
let checks = 0;
function ok(cond, msg) { assert.ok(cond, msg); checks += 1; }

/* ---------- 500-node document ---------- */
const doc500 = makeSyntheticDoc({ nodes: 500, relations: 1000, processes: 8, sections: 2 });
ok(doc500.nodes.length === 500, '500 nodes');
ok(doc500.relations.length === 1000, '1000 relations');
ok(doc500.processes.length === 9, '9 processes (8 + no-anchor)');
ok(doc500.researchSections.length === 2, '2 sections');
const v500 = M.validateKnowledge(doc500);
ok(v500.ok, '500-node synthetic doc valid: ' + v500.errors.slice(0, 5).join('; '));
const perf500 = PX.perfModeFor(doc500, 'auto');
ok(perf500.effective === 'compact', '500 nodes auto => compact perf mode');

results.doc500 = {
  nodes: doc500.nodes.length, relations: doc500.relations.length, processes: doc500.processes.length,
  sections: doc500.researchSections.length, perfMode: perf500.effective
};
results.node = {};
results.node.validate500Ms = time(() => { const r = M.validateKnowledge(doc500); assert.strictEqual(r.ok, true); }, 3);
results.node.visibleModel500Ms = time(() => { M.visibleNodeModel(doc500, new Set()); }, 3);
results.node.viewGraph500Ms = time(() => { SS.buildViewGraph(doc500, { showHidden: false, showRelations: true, showStructure: true }); }, 3);
results.node.filterRelations500Ms = time(() => { SS.filterRelations(doc500, { visibleIds: doc500.nodes.map((n) => n.id), relationTypes: Object.assign({}, ...SS.RELATION_TYPES.map((t) => ({ [t]: t !== 'references' }))) }); }, 5);
results.node.neighborhood500Ms = time(() => { SS.neighborhood(doc500, 'n-0001', 2, { includeStructure: true }); }, 5);
results.node.pathSearch500Ms = time(() => { PU.findPaths({ nodes: doc500.nodes, relations: doc500.relations, start: 'n-0001', end: 'n-0020', directed: true, maxHops: 6, includeStructure: true }); }, 3);
results.node.labelLayout500Ms = time(() => {
  const items = doc500.nodes.map((n, i) => ({ id: n.id, x: (i % 25) * 55, y: Math.floor(i / 25) * 32, title: n.title, selected: i === 0, emphasis: false }));
  SS.computeLabelLayout(items, { width: 1440, height: 900, enabled: true, maxLabels: 36 });
}, 3);
results.node.processAnchor3D500Ms = time(() => {
  const visible = new Set(doc500.nodes.map((n) => n.id));
  doc500.processes.forEach((p) => PX.processAnchor3D(doc500, p, { visibleIds: visible }));
}, 5);
results.node.processPosition2D500Ms = time(() => { doc500.processes.forEach((p) => PX.processPosition2D(doc500, p)); }, 5);
results.node.initializeLayout500Ms = time(() => {
  const unplacedDoc = M.clone(doc500);
  unplacedDoc.spatialMaps[0].nodePositions = {};
  const res = SL.initializeLayout(unplacedDoc, { seed: 42 });
  assert.strictEqual(res.ok, true, 'initializeLayout ok: ' + (res.error || ''));
}, 1);
results.node.localPreview500Ms = time(() => {
  const res = SL.previewLocalOptimize(doc500, { seedNodeIds: ['n-0001'], hops: 1, options: { seed: 42 } });
  assert.strictEqual(res.ok, true, 'previewLocalOptimize ok: ' + (res.error || ''));
}, 1);

ok(results.node.validate500Ms < 3000, 'validate 500 < 3000ms: ' + results.node.validate500Ms);
ok(results.node.viewGraph500Ms < 2500, 'view graph 500 < 2500ms: ' + results.node.viewGraph500Ms);
ok(results.node.filterRelations500Ms < 1000, 'filter 500 < 1000ms: ' + results.node.filterRelations500Ms);
ok(results.node.pathSearch500Ms < 3000, 'path search 500 < 3000ms: ' + results.node.pathSearch500Ms);
ok(results.node.labelLayout500Ms < 1500, 'label layout 500 < 1500ms: ' + results.node.labelLayout500Ms);
ok(results.node.initializeLayout500Ms < 15000, 'initialize layout 500 < 15000ms: ' + results.node.initializeLayout500Ms);

/* ---------- 1000-node stress document ---------- */
const doc1000 = makeSyntheticDoc({ nodes: 1000, relations: 2000, processes: 12, sections: 2 });
ok(doc1000.nodes.length === 1000, '1000 nodes');
const v1000 = M.validateKnowledge(doc1000);
ok(v1000.ok, '1000-node synthetic doc valid: ' + v1000.errors.slice(0, 5).join('; '));
const perf1000 = PX.perfModeFor(doc1000, 'auto');
ok(perf1000.effective === 'compact', '1000 nodes auto => compact perf mode');
results.doc1000 = { nodes: doc1000.nodes.length, relations: doc1000.relations.length, processes: doc1000.processes.length, perfMode: perf1000.effective };
results.node.validate1000Ms = time(() => { const r = M.validateKnowledge(doc1000); assert.strictEqual(r.ok, true); }, 2);
results.node.viewGraph1000Ms = time(() => { SS.buildViewGraph(doc1000, { showHidden: false, showRelations: true, showStructure: true }); }, 2);
results.node.labelLayout1000Ms = time(() => {
  const items = doc1000.nodes.map((n, i) => ({ id: n.id, x: (i % 40) * 36, y: Math.floor(i / 40) * 28, title: n.title }));
  SS.computeLabelLayout(items, { width: 1440, height: 900, enabled: true, maxLabels: 36 });
}, 2);
ok(results.node.validate1000Ms < 8000, 'validate 1000 < 8000ms: ' + results.node.validate1000Ms);
ok(results.node.viewGraph1000Ms < 5000, 'view graph 1000 < 5000ms: ' + results.node.viewGraph1000Ms);

/* ---------- helper isolation on big graph ---------- */
ok(PU.findPaths({ nodes: doc500.nodes, relations: doc500.relations, start: 'n-0001', end: 'n-0001' }).ok === false, 'same-node path rejected');
ok(SS.filterRelations(doc500, { visibleIds: [] }).length === 0, 'empty visible set => no edges');

console.log(JSON.stringify(results, null, 2));
console.log('Phase 5D perf tests: ' + checks + ' checks passed');
