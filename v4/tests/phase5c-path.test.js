'use strict';
/*
 * v4 Phase 5C — Node tests: path-utils pure module
 * (BFS shortest + bounded DFS alternatives, directed/undirected, cycles, self,
 *  no path, type/layer filter, structure edges, hop/path limits, large graph,
 *  determinism, immutability, invalid inputs). No server / no real data.
 */
const assert = require('assert');
const PU = require('../web/path-utils.js');

let passed = 0;
const failures = [];
function check(name, fn) {
  try { fn(); passed += 1; } catch (e) { failures.push({ name, error: e }); console.error('FAIL ' + name + ': ' + (e && e.message)); }
}
function clone(v) { return JSON.parse(JSON.stringify(v)); }

const NODES = [
  { id: 'A', title: 'A', mapParentId: null },
  { id: 'B', title: 'B', mapParentId: 'A' },
  { id: 'C', title: 'C', mapParentId: 'B' },
  { id: 'D', title: 'D', mapParentId: null },
  { id: 'E', title: 'E', mapParentId: 'D' }
];
const RELS = [
  { id: 'r1', from: 'A', to: 'B', type: 'supports', label: 'ab', layer: 'logic' },
  { id: 'r2', from: 'B', to: 'C', type: 'causes', label: 'bc', layer: 'logic' },
  { id: 'r3', from: 'A', to: 'C', type: 'references', label: 'ac', layer: 'custom' },
  { id: 'r4', from: 'D', to: 'E', type: 'analogous_to', label: 'de', layer: 'logic' },
  { id: 'r5', from: 'C', to: 'A', type: 'contradicts', label: 'ca', layer: 'logic' }
];

check('shortest directed path A->C prefers 1 hop', function () {
  const res = PU.findPaths({ nodes: NODES, relations: RELS, start: 'A', end: 'C' });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.paths.length, 2);
  assert.strictEqual(res.paths[0].hops, 1);
  assert.deepStrictEqual(res.paths[0].nodeIds, ['A', 'C']);
  assert.deepStrictEqual(res.paths[0].edgeIds, ['relation:r3']);
  assert.strictEqual(res.paths[0].edges[0].relationId, 'r3');
  assert.strictEqual(res.paths[0].edges[0].type, 'references');
  assert.strictEqual(res.paths[0].edges[0].label, 'ac');
  assert.strictEqual(res.paths[0].edges[0].from, 'A');
  assert.strictEqual(res.paths[0].edges[0].to, 'C');
  assert.strictEqual(res.paths[0].edges[0].kind, 'relation');
  assert.strictEqual(res.paths[0].edges[0].direction, 'forward');
  assert.strictEqual(res.paths[1].hops, 2);
  assert.deepStrictEqual(res.paths[1].nodeIds, ['A', 'B', 'C']);
  assert.deepStrictEqual(res.paths[1].types, ['supports', 'causes']);
});

check('maxPaths caps results; results sorted by hops asc', function () {
  const res = PU.findPaths({ nodes: NODES, relations: RELS, start: 'A', end: 'C', maxPaths: 1 });
  assert.strictEqual(res.paths.length, 1);
  assert.strictEqual(res.paths[0].hops, 1);
  assert.strictEqual(res.paths[0].index, 0);
});

check('directed default: reverse edge r1 not used; B->A goes B->C->A', function () {
  const res = PU.findPaths({ nodes: NODES, relations: RELS, start: 'B', end: 'A' });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.paths.length, 1);
  assert.deepStrictEqual(res.paths[0].nodeIds, ['B', 'C', 'A']);
  assert.deepStrictEqual(res.paths[0].edgeIds, ['relation:r2', 'relation:r5']);
});

check('undirected: B->A path via reverse r1; reverse edge marked', function () {
  const res = PU.findPaths({ nodes: NODES, relations: RELS, start: 'B', end: 'A', directed: false });
  assert.strictEqual(res.ok, true);
  assert.ok(res.paths.length >= 1);
  assert.deepStrictEqual(res.paths[0].nodeIds, ['B', 'A']);
  assert.strictEqual(res.paths[0].edges[0].relationId, 'r1');
  assert.strictEqual(res.paths[0].edges[0].direction, 'reverse');
  assert.strictEqual(res.paths[0].edges[0].from, 'B');
  assert.strictEqual(res.paths[0].edges[0].to, 'A');
  assert.strictEqual(res.paths[0].edges[0].sourceFrom, 'A');
  assert.strictEqual(res.paths[0].edges[0].sourceTo, 'B');
});

check('cycles are not repeated (simple paths only)', function () {
  const nodes = [{ id: 'A' }, { id: 'B' }, { id: 'C' }];
  const rels = [
    { id: 'r1', from: 'A', to: 'B', type: 'supports' },
    { id: 'r2', from: 'B', to: 'A', type: 'supports' },
    { id: 'r3', from: 'B', to: 'C', type: 'supports' },
    { id: 'r4', from: 'C', to: 'A', type: 'supports' }
  ];
  const res = PU.findPaths({ nodes: nodes, relations: rels, start: 'A', end: 'C', maxPaths: 10 });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.paths.length, 1);
  assert.deepStrictEqual(res.paths[0].nodeIds, ['A', 'B', 'C']);
  res.paths.forEach(function (p) {
    assert.strictEqual(new Set(p.nodeIds).size, p.nodeIds.length, 'no repeated nodes');
  });
});

check('self node / missing / unknown endpoints return reasons', function () {
  let r = PU.findPaths({ nodes: NODES, relations: RELS, start: 'A', end: 'A' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'same-node');
  assert.deepStrictEqual(r.paths, []);
  r = PU.findPaths({ nodes: NODES, relations: RELS, start: '', end: 'C' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'missing-start');
  r = PU.findPaths({ nodes: NODES, relations: RELS, start: 'A', end: '' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'missing-end');
  r = PU.findPaths({ nodes: NODES, relations: RELS, start: 'ZZ', end: 'C' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'unknown-start');
  r = PU.findPaths({ nodes: NODES, relations: RELS, start: 'A', end: 'ZZ' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'unknown-end');
  r = PU.findPaths({ relations: RELS, start: 'A', end: 'C' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'invalid-nodes');
});

check('self-loop relations are ignored', function () {
  const rels = RELS.concat([{ id: 'loop', from: 'A', to: 'A', type: 'supports' }]);
  const res = PU.findPaths({ nodes: NODES, relations: rels, start: 'A', end: 'C' });
  assert.strictEqual(res.ok, true);
  res.paths.forEach(function (p) { p.edges.forEach(function (e) { assert.notStrictEqual(e.relationId, 'loop'); }); });
});

check('no path between disconnected components', function () {
  const res = PU.findPaths({ nodes: NODES, relations: RELS, start: 'A', end: 'E' });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.paths.length, 0);
  assert.strictEqual(res.reason, 'no-path');
});

check('relation type filter excludes relations (respects filter)', function () {
  const res = PU.findPaths({
    nodes: NODES, relations: RELS, start: 'A', end: 'C',
    relationTypes: { contains: true, supports: true, contradicts: true, causes: true, depends_on: true, analogous_to: true, references: false, transforms: true, custom: true }
  });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.paths.length, 1);
  assert.deepStrictEqual(res.paths[0].nodeIds, ['A', 'B', 'C']);
  assert.strictEqual(res.paths[0].hops, 2);
  assert.strictEqual(res.stats.filteredRelations, 1);
});

check('relation type filter can eliminate all paths', function () {
  const res = PU.findPaths({
    nodes: NODES, relations: RELS, start: 'A', end: 'C',
    relationTypes: { supports: false, causes: false, references: false, contradicts: false, analogous_to: false }
  });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.paths.length, 0);
  assert.strictEqual(res.reason, 'no-path');
  assert.ok(res.stats.filteredRelations >= 3);
});

check('ignoreFilter bypasses relationTypes / relationLayers', function () {
  const res = PU.findPaths({
    nodes: NODES, relations: RELS, start: 'A', end: 'C',
    relationTypes: { supports: false, causes: false, references: false, contradicts: false, analogous_to: false },
    ignoreFilter: true
  });
  assert.strictEqual(res.paths.length, 2);
  assert.strictEqual(res.paths[0].hops, 1);
});

check('layer filter (logic / custom) respected', function () {
  const res = PU.findPaths({
    nodes: NODES, relations: RELS, start: 'A', end: 'C',
    relationLayers: { logic: true, custom: false }
  });
  assert.strictEqual(res.paths.length, 1);
  assert.deepStrictEqual(res.paths[0].nodeIds, ['A', 'B', 'C']);
});

check('includeStructure adds parent-child edges (struct:<childId>)', function () {
  const res = PU.findPaths({ nodes: NODES, relations: RELS, start: 'A', end: 'E', includeStructure: true, maxHops: 8 });
  assert.strictEqual(res.ok, true);
  assert.ok(res.stats.structureEdges >= 3);
  assert.strictEqual(res.paths.length, 0, 'A/B/C component is disconnected from D/E even with structure edges');
  const res2 = PU.findPaths({ nodes: NODES, relations: RELS, start: 'A', end: 'C', includeStructure: true, directed: true, maxPaths: 10 });
  // structure path A->B->C (2 hops) + relation A->C (1 hop) + A->B relation->C
  assert.ok(res2.paths.length >= 2);
  const structPath = res2.paths.find(function (p) { return p.hops === 2 && p.edges.every(function (e) { return e.kind === 'structure'; }); });
  assert.ok(structPath, 'structure-only path exists');
  assert.deepStrictEqual(structPath.nodeIds, ['A', 'B', 'C']);
  assert.deepStrictEqual(structPath.edgeIds, ['structure:struct:B', 'structure:struct:C']);
  assert.deepStrictEqual(structPath.types, ['structure', 'structure']);
  assert.strictEqual(structPath.edges[0].relationId, 'struct:B');
  assert.strictEqual(structPath.edges[0].from, 'A');
  assert.strictEqual(structPath.edges[0].to, 'B');
});

check('structure edges default excluded', function () {
  const nodes = [{ id: 'P', mapParentId: null }, { id: 'Q', mapParentId: 'P' }];
  const res = PU.findPaths({ nodes: nodes, relations: [], start: 'P', end: 'Q' });
  assert.strictEqual(res.paths.length, 0);
  const res2 = PU.findPaths({ nodes: nodes, relations: [], start: 'P', end: 'Q', includeStructure: true });
  assert.strictEqual(res2.paths.length, 1);
  assert.strictEqual(res2.paths[0].edges[0].kind, 'structure');
  // undirected structure allows child -> parent
  const res3 = PU.findPaths({ nodes: nodes, relations: [], start: 'Q', end: 'P', includeStructure: true, directed: false });
  assert.strictEqual(res3.paths.length, 1);
  assert.strictEqual(res3.paths[0].edges[0].direction, 'reverse');
});

check('maxHops limits path length', function () {
  const res = PU.findPaths({ nodes: NODES, relations: RELS, start: 'A', end: 'C', maxHops: 1 });
  assert.strictEqual(res.paths.length, 1);
  assert.strictEqual(res.paths[0].hops, 1);
  const res2 = PU.findPaths({ nodes: NODES, relations: RELS, start: 'A', end: 'C', maxHops: 1, relationTypes: { references: false, supports: true, causes: true } });
  assert.strictEqual(res2.paths.length, 0);
});

check('input objects are not mutated', function () {
  const nodes = clone(NODES);
  const rels = clone(RELS);
  const beforeN = JSON.stringify(nodes);
  const beforeR = JSON.stringify(rels);
  const opts = { nodes: nodes, relations: rels, start: 'A', end: 'C', includeStructure: true, maxPaths: 5 };
  const res = PU.findPaths(opts);
  assert.strictEqual(JSON.stringify(nodes), beforeN);
  assert.strictEqual(JSON.stringify(rels), beforeR);
  assert.strictEqual(res.paths[0].nodeIds !== nodes, true);
});

check('deterministic output for same input', function () {
  const a = PU.findPaths({ nodes: NODES, relations: RELS, start: 'A', end: 'C', maxPaths: 5, directed: false });
  const b = PU.findPaths({ nodes: NODES, relations: RELS, start: 'A', end: 'C', maxPaths: 5, directed: false });
  assert.deepStrictEqual(a, b);
});

check('large graph (120-node ring) stays bounded and deterministic', function () {
  const nodes = [];
  const rels = [];
  for (let i = 0; i < 120; i += 1) {
    nodes.push({ id: 'n' + i, title: 'N' + i });
    rels.push({ id: 'r' + i, from: 'n' + i, to: 'n' + ((i + 1) % 120), type: 'supports' });
    rels.push({ id: 's' + i, from: 'n' + i, to: 'n' + ((i + 2) % 120), type: 'depends_on' });
  }
  const t0 = Date.now();
  const res = PU.findPaths({ nodes: nodes, relations: rels, start: 'n0', end: 'n10', maxHops: 8, maxPaths: 5 });
  const elapsed = Date.now() - t0;
  assert.strictEqual(res.ok, true);
  assert.ok(res.paths.length >= 1 && res.paths.length <= 5);
  assert.ok(res.paths[0].hops <= 5);
  assert.ok(elapsed < 2000, 'fast enough: ' + elapsed + 'ms');
  assert.ok(res.stats.expansions <= PU.MAX_EXPANSIONS);
  res.paths.forEach(function (p) { assert.strictEqual(new Set(p.nodeIds).size, p.nodeIds.length); });
});

check('pathToHighlight builds id sets', function () {
  const res = PU.findPaths({ nodes: NODES, relations: RELS, start: 'A', end: 'C', maxPaths: 2, includeStructure: true });
  const hl = PU.pathToHighlight(res.paths[0]);
  assert.deepStrictEqual(hl.nodeIds.slice().sort(), ['A', 'C']);
  assert.deepStrictEqual(hl.relationIds, ['r3']);
  assert.deepStrictEqual(hl.structureEdgeIds, []);
  const hl2 = PU.pathToHighlight({ nodeIds: ['A', 'B', 'C'], edges: [{ kind: 'structure', relationId: 'struct:B' }, { kind: 'relation', relationId: 'r2' }] });
  assert.deepStrictEqual(hl2.nodeIds, ['A', 'B', 'C']);
  assert.deepStrictEqual(hl2.relationIds, ['r2']);
  assert.deepStrictEqual(hl2.structureEdgeIds, ['struct:B']);
  assert.deepStrictEqual(PU.pathToHighlight(null), { nodeIds: [], relationIds: [], structureEdgeIds: [] });
});

check('relationAllowed helper', function () {
  assert.strictEqual(PU.relationAllowed({ type: 'supports', layer: 'logic' }, { supports: true }, {}), true);
  assert.strictEqual(PU.relationAllowed({ type: 'supports', layer: 'logic' }, { supports: false }, {}), false);
  assert.strictEqual(PU.relationAllowed({ type: 'supports', layer: 'causality' }, { supports: true }, { causality: false }), false);
  assert.strictEqual(PU.relationAllowed({ type: 'supports' }, ['supports'], null), true);
  assert.strictEqual(PU.relationAllowed({ type: 'supports' }, new Set(['causes']), null), false);
});

if (failures.length) {
  console.error('\n' + failures.length + ' failed, ' + passed + ' passed');
  process.exit(1);
}
console.log('v4 phase5c path-utils OK (' + passed + ' checks)');
