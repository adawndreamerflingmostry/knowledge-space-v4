#!/usr/bin/env node
'use strict';
/* v4 Phase 3 — pure 3D view helpers: filters, structure layer, neighborhood, labels/LOD, axes/grid, camera fit, stats. */
const assert = require('assert');
const M = require('../web/model.js');
const S = require('../web/spatial-scene.js');
const NOW = 1766707200000;

function buildDoc() {
  let d = M.createEmptyKnowledge(NOW);
  d = M.addNode(d, { id: 'n-001', title: '根节点', type: 'concept' }, NOW + 1).doc;
  d = M.addNode(d, { id: 'n-002', title: '子节点A', type: 'theory', mapParentId: 'n-001' }, NOW + 2).doc;
  d = M.addNode(d, { id: 'n-003', title: '子节点B', type: 'note', mapParentId: 'n-002' }, NOW + 3).doc;
  d = M.addNode(d, { id: 'n-004', title: '独立节点', type: 'question' }, NOW + 4).doc;
  d = M.addNode(d, { id: 'n-005', title: '隐藏节点', type: 'task', mapParentId: 'n-001' }, NOW + 5).doc;
  d = M.addNode(d, { id: 'n-006', title: '未放置节点', type: 'source' }, NOW + 6).doc;
  d = M.addRelation(d, { id: 'rel-001', from: 'n-001', to: 'n-004', type: 'supports', label: '支持A' }, NOW + 7).doc;
  d = M.addRelation(d, { id: 'rel-002', from: 'n-002', to: 'n-004', type: 'contradicts' }, NOW + 8).doc;
  d = M.addRelation(d, { id: 'rel-003', from: 'n-003', to: 'n-005', type: 'depends_on' }, NOW + 9).doc;
  d = M.addRelation(d, { id: 'rel-004', from: 'n-001', to: 'n-006', type: 'references' }, NOW + 10).doc;
  d = M.addRelation(d, { id: 'rel-005', from: 'n-004', to: 'n-005', type: 'analogous_to' }, NOW + 11).doc;
  d = M.setSpatialPosition(d, 'n-001', { x: 0, y: 0, z: 0 }, { mode: 'auto' }, NOW).doc;
  d = M.setSpatialPosition(d, 'n-002', { x: 1, y: 0, z: 0 }, { mode: 'auto' }, NOW).doc;
  d = M.setSpatialPosition(d, 'n-003', { x: 2, y: 0, z: 0 }, null, NOW).doc; // manual
  d = M.setSpatialPosition(d, 'n-004', { x: 0, y: 1, z: 0 }, { mode: 'auto' }, NOW).doc;
  d = M.setSpatialPosition(d, 'n-005', { x: 1, y: 1, z: 0 }, { mode: 'auto' }, NOW).doc;
  d = M.setSpatialLocked(d, 'n-002', true, NOW).doc;
  d = M.hideNodes(d, ['n-005']).doc;
  return d;
}
const doc = buildDoc();

/* ---- styles ---- */
assert.strictEqual(S.RELATION_TYPES.length, 9);
S.RELATION_TYPES.forEach((t) => {
  const st = S.relationStyle(t);
  assert.ok(st && /^#[0-9a-f]{6}$/i.test(st.color), 'style color ' + t);
  assert.ok(typeof st.dashed === 'boolean');
  assert.ok(['none', 'end', 'both'].indexOf(st.arrow) >= 0);
  assert.ok(st.width > 0);
  assert.ok(st.label);
});
assert.strictEqual(S.relationStyle('bogus').label, '自定义');
assert.strictEqual(S.typeColor('concept'), '#5b8cff');
assert.strictEqual(S.typeColor('unknown'), S.TYPE_COLORS.other);
assert.strictEqual(S.nodeColor({ type: 'concept', metadata: {} }), '#5b8cff');
assert.strictEqual(S.nodeColor({ type: 'concept', metadata: { nodeColor: '#ff6b6b' } }), '#ff6b6b');

/* ---- position / hidden / visibility ---- */
assert.deepStrictEqual(S.hiddenIds(doc), ['n-005']);
assert.strictEqual(S.isHidden(doc, 'n-005'), true);
assert.strictEqual(S.isHidden(doc, 'n-001'), false);
assert.strictEqual(S.positionOf(doc, 'n-001').x, 0);
assert.strictEqual(S.positionOf(doc, 'n-006'), null, 'unplaced missing position');
assert.strictEqual(S.positionOf(doc, 'missing'), null);
assert.deepStrictEqual(S.visibleNodeIds(doc), ['n-001', 'n-002', 'n-003', 'n-004', 'n-006'], 'hidden excluded by default');
assert.deepStrictEqual(S.visibleNodeIds(doc, { showHidden: true }), ['n-001', 'n-002', 'n-003', 'n-004', 'n-005', 'n-006']);
assert.deepStrictEqual(S.placedNodeIds(doc), ['n-001', 'n-002', 'n-003', 'n-004'], 'placed + visible only');
assert.deepStrictEqual(S.placedNodeIds(doc, { showHidden: true }), ['n-001', 'n-002', 'n-003', 'n-004', 'n-005']);
assert.deepStrictEqual(S.unplacedNodeIds(doc), ['n-006']);

/* ---- relation filtering ---- */
assert.deepStrictEqual(S.filterRelations(doc, {}).map((r) => r.id), ['rel-001', 'rel-002', 'rel-003', 'rel-004', 'rel-005']);
assert.deepStrictEqual(S.filterRelations(doc, { enabled: false }), []);
assert.deepStrictEqual(S.filterRelations(doc, { relationTypes: { supports: false, contradicts: false, depends_on: false, references: false, analogous_to: false } }), []);
assert.deepStrictEqual(S.filterRelations(doc, { relationTypes: { supports: true } }).map((r) => r.id), ['rel-001']);
assert.deepStrictEqual(S.filterRelations(doc, { relationTypes: ['contradicts', 'references'] }).map((r) => r.id), ['rel-002', 'rel-004']);
assert.deepStrictEqual(S.filterRelations(doc, { relationTypes: new Set(['analogous_to']) }).map((r) => r.id), ['rel-005']);
const visSet = new Set(S.visibleNodeIds(doc));
assert.deepStrictEqual(S.filterRelations(doc, { visibleIds: visSet }).map((r) => r.id), ['rel-001', 'rel-002', 'rel-004'], 'edges touching hidden n-005 are excluded');

/* ---- structure layer (mapParentId) ---- */
assert.deepStrictEqual(S.structureEdges(doc), [
  { id: 'struct:n-002', parentId: 'n-001', childId: 'n-002' },
  { id: 'struct:n-003', parentId: 'n-002', childId: 'n-003' },
  { id: 'struct:n-005', parentId: 'n-001', childId: 'n-005' }
]);
assert.deepStrictEqual(S.structureEdges(doc, visSet), [
  { id: 'struct:n-002', parentId: 'n-001', childId: 'n-002' },
  { id: 'struct:n-003', parentId: 'n-002', childId: 'n-003' }
], 'structure edges with hidden endpoint are hidden');
// structure edges are distinct from logical relations
assert.ok(S.structureEdges(doc).every((e) => e.id.indexOf('struct:') === 0));
assert.ok(S.STRUCTURE_STYLE.dashed === true);
assert.notStrictEqual(S.STRUCTURE_STYLE.color, S.RELATION_STYLES.supports.color);

/* ---- neighborhood ---- */
const nb1 = S.neighborhood(doc, 'n-001', 1);
assert.deepStrictEqual(nb1.nodeIds, ['n-001', 'n-002', 'n-004', 'n-005', 'n-006'], 'logical + structure neighbors at depth 1');
assert.deepStrictEqual(nb1.relationIds, ['rel-001', 'rel-002', 'rel-004', 'rel-005'], 'relations inside visited set');
assert.deepStrictEqual(nb1.structureEdgeIds, ['struct:n-002', 'struct:n-005']);
assert.strictEqual(nb1.depth, 1);
const nb2 = S.neighborhood(doc, 'n-001', 2);
assert.deepStrictEqual(nb2.nodeIds, ['n-001', 'n-002', 'n-003', 'n-004', 'n-005', 'n-006']);
assert.ok(nb2.relationIds.indexOf('rel-002') >= 0 && nb2.relationIds.indexOf('rel-003') >= 0);
const nbAll = S.neighborhood(doc, 'n-003', 'all');
assert.deepStrictEqual(nbAll.nodeIds, ['n-001', 'n-002', 'n-003', 'n-004', 'n-005', 'n-006']);
const nbNoStruct = S.neighborhood(doc, 'n-001', 1, { includeStructure: false });
assert.deepStrictEqual(nbNoStruct.nodeIds, ['n-001', 'n-004', 'n-006'], 'structure edges excluded when includeStructure=false');
assert.deepStrictEqual(nbNoStruct.structureEdgeIds, []);
assert.deepStrictEqual(S.neighborhood(doc, 'missing', 1).nodeIds, []);
assert.deepStrictEqual(S.neighborhood(doc, null, 1).nodeIds, []);
assert.strictEqual(S.neighborhood(doc, 'n-001', 0).depth, 1, 'depth clamps to >=1');
assert.strictEqual(S.neighborhood(doc, 'n-001', 'all').depth, 'all');

/* ---- view graph ---- */
const vgDefault = S.buildViewGraph(doc, {});
assert.deepStrictEqual(vgDefault.placedVisibleIds, ['n-001', 'n-002', 'n-003', 'n-004']);
assert.deepStrictEqual(vgDefault.relations.map((r) => r.id), ['rel-001', 'rel-002', 'rel-004']);
assert.deepStrictEqual(vgDefault.structureEdges.map((e) => e.id), ['struct:n-002', 'struct:n-003']);
assert.deepStrictEqual(vgDefault.hiddenIds, ['n-005']);
const vgShowHidden = S.buildViewGraph(doc, { showHidden: true });
assert.deepStrictEqual(vgShowHidden.placedVisibleIds, ['n-001', 'n-002', 'n-003', 'n-004', 'n-005']);
assert.ok(vgShowHidden.relations.some((r) => r.id === 'rel-003'));
assert.ok(vgShowHidden.structureEdges.some((e) => e.id === 'struct:n-005'));
const vgNoStruct = S.buildViewGraph(doc, { showStructure: false });
assert.deepStrictEqual(vgNoStruct.structureEdges, []);
assert.ok(vgNoStruct.relations.length === 3);
const vgNoRel = S.buildViewGraph(doc, { showRelations: false });
assert.deepStrictEqual(vgNoRel.relations, []);
assert.ok(vgNoRel.structureEdges.length === 2);
const vgFiltered = S.buildViewGraph(doc, { relationTypes: { supports: true, contradicts: false, depends_on: false, references: false, analogous_to: false } });
assert.deepStrictEqual(vgFiltered.relations.map((r) => r.id), ['rel-001']);
// view graph never mutates doc
assert.deepStrictEqual(S.buildViewGraph(doc, { showHidden: true, showStructure: false, showRelations: false }).placedVisibleIds.length, 5);
assert.deepStrictEqual(doc.layouts[0].hiddenNodeIds, ['n-005'], 'filters do not modify hidden ids');

/* ---- label layout / LOD ---- */
assert.ok(S.estimateLabelWidth('概念') >= 42);
assert.ok(S.estimateLabelWidth('a very long title that should be clamped to the maximum width allowed for labels') <= 220);
const items = [
  { id: 'n-001', x: 100, y: 100, title: '普通节点', priority: 100 },
  { id: 'n-002', x: 100, y: 100, title: '选中节点', selected: true },
  { id: 'n-003', x: 104, y: 102, title: '邻居节点', neighbor: true },
  { id: 'n-004', x: 500, y: 400, title: '远处节点' },
  { id: 'n-005', x: 9000, y: 9000, title: '屏幕外节点' },
  { id: 'edge:rel-001', x: 100, y: 100, title: '关系标签', priority: 60 }
];
const lay = S.computeLabelLayout(items, { width: 800, height: 600, enabled: true, maxLabels: 10 });
const byId = {};
lay.labels.forEach((l) => { byId[l.id] = l; });
assert.strictEqual(byId['n-002'].show, true, 'selected always wins overlap');
assert.strictEqual(byId['n-003'].show, false, 'overlapping neighbor dropped');
assert.strictEqual(byId['n-003'].reason, 'overlap');
assert.strictEqual(byId['n-001'].show, false, 'overlapping normal dropped');
assert.strictEqual(byId['n-004'].show, true, 'non-overlapping shown');
assert.strictEqual(byId['n-005'].show, false, 'offscreen hidden');
assert.strictEqual(byId['n-005'].reason, 'offscreen');
assert.strictEqual(byId['edge:rel-001'].show, false, 'edge label lower priority than node labels');
assert.strictEqual(lay.shownCount, 2);
assert.strictEqual(lay.total, 6);
// priority order: selected first, then neighbor, emphasis, normal, edge
assert.strictEqual(lay.labels[0].id, 'n-002');
// no overlap when spread out
const spread = S.computeLabelLayout([
  { id: 'a', x: 100, y: 100, title: 'A' },
  { id: 'b', x: 400, y: 100, title: 'B' },
  { id: 'c', x: 700, y: 100, title: 'C' }
], { width: 800, height: 600, enabled: true, maxLabels: 10 });
assert.strictEqual(spread.shownCount, 3);
// maxLabels limit
const limited = S.computeLabelLayout([
  { id: 'a', x: 100, y: 100, title: 'A' },
  { id: 'b', x: 400, y: 100, title: 'B' },
  { id: 'c', x: 700, y: 100, title: 'C' }
], { width: 800, height: 600, enabled: true, maxLabels: 2 });
assert.strictEqual(limited.shownCount, 2);
assert.strictEqual(limited.labels.filter((l) => l.reason === 'limit').length, 1);
// disabled
const disabled = S.computeLabelLayout(items, { width: 800, height: 600, enabled: false });
assert.strictEqual(disabled.shownCount, 0);
assert.ok(disabled.labels.every((l) => l.show === false && l.reason === 'disabled'));
// selected always shown even if maxLabels is 0
const selOverLimit = S.computeLabelLayout([
  { id: 'a', x: 100, y: 100, title: 'A' },
  { id: 's', x: 400, y: 100, title: 'S', selected: true }
], { width: 800, height: 600, enabled: true, maxLabels: 0 });
assert.strictEqual(selOverLimit.shownCount, 1);
assert.strictEqual(selOverLimit.labels.find((l) => l.id === 's').show, true);
assert.strictEqual(selOverLimit.labels.find((l) => l.id === 'a').reason, 'limit');

/* ---- grid / axes geometry ---- */
const geo = S.buildGridGeometry({ extent: 4, step: 1, z: 0 });
assert.strictEqual(geo.coordinateSystem, 'cartesian3');
assert.strictEqual(geo.upAxis, 'z');
assert.strictEqual(geo.grid.length, (4 * 2 + 1) * 2, '9 lines each direction');
geo.grid.forEach((seg) => { assert.strictEqual(seg.length, 6); assert.ok(seg.every(Number.isFinite)); });
assert.strictEqual(geo.axes.length, 3);
assert.deepStrictEqual(geo.axes.map((a) => a.axis), ['x', 'y', 'z']);
assert.deepStrictEqual(geo.axes[0].to, [4, 0, 0], 'X horizontal');
assert.deepStrictEqual(geo.axes[1].to, [0, 4, 0], 'Y depth');
assert.deepStrictEqual(geo.axes[2].to, [0, 0, 3], 'Z vertical (0.75 * extent)');
assert.throws(() => S.buildGridGeometry({ extent: 0, step: 1 }), /extent/);
assert.throws(() => S.buildGridGeometry({ extent: 4, step: 0 }), /step/);

/* ---- camera fit ---- */
const fitEmpty = S.cameraFit([]);
assert.deepStrictEqual(fitEmpty, { target: { x: 0, y: 0, z: 0 }, radius: 12 });
const fitPts = S.cameraFit([{ x: 0, y: 0, z: 0 }, { x: 4, y: 0, z: 0 }]);
assert.strictEqual(fitPts.target.x, 2);
assert.ok(fitPts.radius > 4 && fitPts.radius <= 60);
const fitClamped = S.cameraFit([{ x: 0, y: 0, z: 0 }, { x: 1000, y: 0, z: 0 }], { maxRadius: 30 });
assert.strictEqual(fitClamped.radius, 30);

/* ---- stats ---- */
const st = S.stats(doc);
assert.deepStrictEqual(st, { total: 6, placed: 5, unplaced: 1, locked: 1, manual: 1, auto: 4, hidden: 1 });
assert.strictEqual(st.placed + st.unplaced, st.total);
assert.strictEqual(st.manual + st.auto, st.placed);
const emptyStats = S.stats(M.createEmptyKnowledge(NOW));
assert.deepStrictEqual(emptyStats, { total: 0, placed: 0, unplaced: 0, locked: 0, manual: 0, auto: 0, hidden: 0 });

/* ---- old doc without spatialMaps ---- */
let old = M.createEmptyKnowledge(NOW);
delete old.spatialMaps;
old = M.addNode(old, { id: 'n-001', title: '旧节点' }, NOW).doc;
assert.deepStrictEqual(S.unplacedNodeIds(old), ['n-001']);
assert.strictEqual(S.stats(old).unplaced, 1);
assert.deepStrictEqual(S.placedNodeIds(old), []);
assert.deepStrictEqual(S.buildViewGraph(old, {}).placedVisibleIds, []);

console.log('v4 phase3 view helper tests OK');
