/*
 * v4 Phase 5E — Multi SpatialMap / Views model + pure helper tests.
 * Pure Node, synthetic data only. Never touches real data/v4 or old v3.
 */
'use strict';
const assert = require('assert');
const M = require('../web/model.js');
const SS = require('../web/spatial-scene.js');
const SL = require('../web/spatial-layout.js');
const G = require('../web/section-geometry.js');
const SW = require('../web/section-workspace.js');
const PX = require('../web/process-utils.js');

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed += 1; console.log('ok - ' + name); }
  catch (e) { failed += 1; console.error('FAIL - ' + name + '\n  ' + (e && e.stack || e)); }
}
function eq(a, b, msg) { assert.deepStrictEqual(a, b, msg); }
const T = 1766800000000;

const P_XY = { origin: [0, 0, 0], normal: [0, 0, 1], basisU: [1, 0, 0], basisV: [0, 1, 0], thickness: 0.2, extent: { u: 8, v: 6 } };
const P_XY_2 = { origin: [0, 0, 0], normal: [0, 0, 1], basisU: [1, 0, 0], basisV: [0, 1, 0], thickness: 0.4, extent: { u: 9, v: 7 } };

function baseDoc() {
  let d = M.createEmptyKnowledge(T);
  ['n-a', 'n-b', 'n-c', 'n-d'].forEach(function (id, i) {
    const r = M.addNode(d, { id: id, title: '节点 ' + id, type: 'note' }, T + 1 + i);
    assert.strictEqual(r.ok, true, r.error);
    d = r.doc;
  });
  d = M.addRelation(d, { id: 'rel-001', from: 'n-a', to: 'n-b', type: 'supports' }, T + 10).doc;
  d = M.addRelation(d, { id: 'rel-002', from: 'n-b', to: 'n-c', type: 'causes' }, T + 11).doc;
  d = M.setSpatialPosition(d, 'n-a', { x: 0, y: 0, z: 0 }, { mode: 'auto' }, T + 20).doc;
  d = M.setSpatialPosition(d, 'n-b', { x: 1.5, y: 0, z: 0 }, { mode: 'auto' }, T + 21).doc;
  d = M.setSpatialPosition(d, 'n-c', { x: 0, y: 1.5, z: 0 }, { mode: 'auto' }, T + 22).doc;
  d = M.addResearchSection(d, { id: 'sec-main', name: '主空间截面', mapId: 'map-main', plane: P_XY, membership: { mode: 'hybrid', pinnedNodeIds: [] } }, T + 30).doc;
  return d;
}

/* ---------------- model: create / rename / duplicate / delete ---------------- */
check('empty doc has default map-main; resolveActiveMapId prefers existing else first', () => {
  const d = M.createEmptyKnowledge(T);
  assert.ok(Array.isArray(d.spatialMaps) && d.spatialMaps.length === 1);
  assert.strictEqual(d.spatialMaps[0].id, 'map-main');
  eq(M.resolveActiveMapId(d, null), 'map-main');
  eq(M.resolveActiveMapId(d, 'missing'), 'map-main');
  eq(M.resolveActiveMapId(d, 'map-main'), 'map-main');
  eq(M.resolveActiveMapId({}, 'x'), null);
});

check('legacy doc without spatialMaps remains valid; layout initialize still creates map-main', () => {
  let d = baseDoc();
  d.spatialMaps = [];
  d.researchSections = [];
  assert.strictEqual(M.validateKnowledge(d).ok, true);
  assert.strictEqual(M.spatialMapOf(d), null);
  const res = SL.initializeLayout(d, { seed: 3 });
  assert.strictEqual(res.ok, true, res.error);
  assert.strictEqual(res.mapId, 'map-main');
  assert.ok(res.doc.spatialMaps.length === 1 && res.doc.spatialMaps[0].id === 'map-main');
  assert.strictEqual(M.validateKnowledge(res.doc).ok, true, JSON.stringify(M.validateKnowledge(res.doc).errors));
});

check('createSpatialMap adds blank map with independent positions/camera/sections; global data untouched', () => {
  const d = baseDoc();
  const before = JSON.stringify(d);
  const r = M.createSpatialMap(d, { name: '第二空间' }, T + 100);
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.mapId, 'map-001');
  assert.strictEqual(JSON.stringify(d), before, 'input doc not mutated');
  const m = M.spatialMapOf(r.doc, 'map-001');
  assert.ok(m);
  assert.strictEqual(m.name, '第二空间');
  assert.strictEqual(m.coordinateSystem, 'cartesian3');
  eq(m.nodePositions, {});
  eq(m.sections, []);
  eq(m.camera, {});
  assert.strictEqual(r.doc.nodes.length, d.nodes.length);
  assert.strictEqual(r.doc.relations.length, d.relations.length);
  assert.strictEqual(r.doc.researchSections.length, d.researchSections.length);
  assert.strictEqual(JSON.stringify(r.doc.layouts), JSON.stringify(d.layouts));
  assert.strictEqual(M.validateKnowledge(r.doc).ok, true, JSON.stringify(M.validateKnowledge(r.doc).errors));
  assert.ok(M.createSpatialMap(r.doc, { name: '' }).error.includes('name'));
  assert.ok(M.createSpatialMap(r.doc, { id: 'map-main', name: 'x' }).error.includes('already exists'));
  const r2 = M.createSpatialMap(r.doc, {}, T + 101);
  assert.strictEqual(r2.ok, true, r2.error);
  assert.strictEqual(r2.mapId, 'map-002');
  assert.ok(r2.doc.spatialMaps.find(function (x) { return x.id === 'map-002'; }).name.length > 0);
});

check('renameSpatialMap validates name and only changes that map name', () => {
  let d = baseDoc();
  d = M.createSpatialMap(d, { name: '第二空间' }, T + 100).doc;
  const before = JSON.parse(JSON.stringify(d));
  const r = M.renameSpatialMap(d, 'map-001', '  改名空间  ', T + 110);
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(M.spatialMapOf(r.doc, 'map-001').name, '改名空间');
  assert.strictEqual(M.spatialMapOf(r.doc, 'map-main').name, M.spatialMapOf(before, 'map-main').name);
  eq(M.spatialMapOf(r.doc, 'map-001').nodePositions, M.spatialMapOf(before, 'map-001').nodePositions);
  eq(M.spatialMapOf(r.doc, 'map-001').sections, []);
  eq(r.doc.researchSections, before.researchSections);
  assert.strictEqual(r.doc.updatedAt, T + 110);
  assert.ok(M.renameSpatialMap(d, 'map-001', '  ').error.includes('name'));
  assert.ok(M.renameSpatialMap(d, 'missing', 'x').error.includes('not found'));
});

check('duplicateSpatialMap clones positions/camera and creates independent sections with new ids + mapId', () => {
  let d = baseDoc();
  d = M.setSpatialPosition(d, 'n-a', { x: 9, y: 8, z: 7 }, { mode: 'manual' }, T + 40).doc;
  d = M.addResearchSection(d, { id: 'sec-main-2', name: '主空间第二截面', mapId: 'map-main', plane: P_XY_2, membership: { mode: 'hybrid', pinnedNodeIds: ['n-d'] } }, T + 41).doc;
  // set a valid camera object on source map (validation allows optional camera)
  d = JSON.parse(JSON.stringify(d));
  d.spatialMaps[0].camera = { target: { x: 1, y: 2, z: 3 }, radius: 14, yaw: 0.5, pitch: 0.3 };
  const before = JSON.parse(JSON.stringify(d));
  const r = M.duplicateSpatialMap(d, 'map-main', { name: '副本空间' }, T + 200);
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.mapId, 'map-001');
  assert.strictEqual(r.sectionIds.length, 2);
  assert.strictEqual(new Set(r.sectionIds).size, 2);
  assert.ok(r.sectionIds.indexOf('sec-main') < 0 && r.sectionIds.indexOf('sec-main-2') < 0);
  const dup = M.spatialMapOf(r.doc, 'map-001');
  eq(dup.nodePositions, M.spatialMapOf(before, 'map-main').nodePositions);
  eq(dup.camera, { target: { x: 1, y: 2, z: 3 }, radius: 14, yaw: 0.5, pitch: 0.3 });
  eq(dup.sections, []);
  // original map and sections unchanged
  eq(M.spatialMapOf(r.doc, 'map-main'), M.spatialMapOf(before, 'map-main'));
  const origSections = r.doc.researchSections.filter(function (s) { return s.mapId === 'map-main'; });
  eq(origSections, before.researchSections);
  const dupSections = r.doc.researchSections.filter(function (s) { return s.mapId === 'map-001'; });
  assert.strictEqual(dupSections.length, 2);
  dupSections.forEach(function (s) {
    assert.strictEqual(s.mapId, 'map-001');
    assert.strictEqual(s.createdAt, T + 200);
    assert.strictEqual(s.updatedAt, T + 200);
    const src = before.researchSections.find(function (x) { return x.name === s.name; });
    assert.ok(src);
    eq(s.plane, src.plane);
    eq(s.membership, src.membership);
    assert.notStrictEqual(s.id, src.id);
  });
  // deep independence: mutate duplicate positions via model, source stays
  const moved = M.setSpatialPosition(r.doc, 'n-a', { x: -5, y: -6, z: -7 }, { mode: 'manual', mapId: 'map-001' }, T + 210);
  assert.strictEqual(moved.ok, true, moved.error);
  eq(M.spatialMapOf(moved.doc, 'map-001').nodePositions['n-a'].x, -5);
  eq(M.spatialMapOf(moved.doc, 'map-main').nodePositions['n-a'].x, 9);
  assert.strictEqual(M.validateKnowledge(r.doc).ok, true, JSON.stringify(M.validateKnowledge(r.doc).errors));
  assert.ok(M.duplicateSpatialMap(d, 'missing', {}).error.includes('not found'));
  assert.ok(M.duplicateSpatialMap(d, 'map-main', { name: '' }).error.includes('name'));
});

check('deleteSpatialMap deletes only target map + its bound sections; rejects last map; other data untouched', () => {
  let d = baseDoc();
  d = M.addResearchSection(d, { id: 'sec-extra', name: '主空间第二截面', mapId: 'map-main', plane: P_XY_2, membership: { mode: 'hybrid', pinnedNodeIds: [] } }, T + 31).doc;
  const dup = M.duplicateSpatialMap(d, 'map-main', { name: '副本' }, T + 200);
  assert.strictEqual(dup.ok, true, dup.error);
  d = dup.doc;
  const nodesBefore = JSON.stringify(d.nodes);
  const relsBefore = JSON.stringify(d.relations);
  const layoutBefore = JSON.stringify(d.layouts);
  const processesBefore = JSON.stringify(d.processes);
  const mainBefore = JSON.stringify(M.spatialMapOf(d, 'map-main'));

  const r = M.deleteSpatialMap(d, 'map-main', T + 300);
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.mapId, 'map-main');
  assert.strictEqual(r.deletedSectionIds.length, 2);
  assert.strictEqual(r.doc.spatialMaps.length, 1);
  assert.strictEqual(r.doc.spatialMaps[0].id, 'map-001');
  assert.strictEqual(r.doc.researchSections.length, 2);
  assert.ok(r.doc.researchSections.every(function (s) { return s.mapId === 'map-001'; }));
  assert.strictEqual(JSON.stringify(r.doc.nodes), nodesBefore);
  assert.strictEqual(JSON.stringify(r.doc.relations), relsBefore);
  assert.strictEqual(JSON.stringify(r.doc.layouts), layoutBefore);
  assert.strictEqual(JSON.stringify(r.doc.processes), processesBefore);
  assert.strictEqual(M.validateKnowledge(r.doc).ok, true, JSON.stringify(M.validateKnowledge(r.doc).errors));
  eq(M.resolveActiveMapId(r.doc, 'map-main'), 'map-001');
  const last = M.deleteSpatialMap(r.doc, 'map-001', T + 301);
  assert.strictEqual(last.ok, false);
  assert.ok(last.error.includes('last'));
  // original doc not mutated
  assert.strictEqual(M.spatialMapOf(d, 'map-main').nodePositions['n-a'].x, 0);
  assert.strictEqual(JSON.parse(mainBefore).nodePositions['n-a'].x, 0);
});

check('validation rejects duplicate map id and section mapId referencing missing map', () => {
  let d = baseDoc();
  d = M.createSpatialMap(d, { id: 'map-001', name: 'x' }, T + 100).doc;
  const bad1 = JSON.parse(JSON.stringify(d));
  bad1.spatialMaps.push(JSON.parse(JSON.stringify(bad1.spatialMaps[1])));
  assert.strictEqual(M.validateKnowledge(bad1).ok, false);
  const bad2 = JSON.parse(JSON.stringify(d));
  bad2.researchSections[0].mapId = 'missing-map';
  assert.strictEqual(M.validateKnowledge(bad2).ok, false);
  const bad3 = JSON.parse(JSON.stringify(d));
  bad3.spatialMaps[1].nodePositions['n-a'] = { x: 'oops', y: 0, z: 0, status: 'placed' };
  assert.strictEqual(M.validateKnowledge(bad3).ok, false);
});

/* ---------------- spatial-scene / process-utils map scoping ---------------- */
check('spatial-scene stats/unplaced/buildViewGraph are scoped by mapId', () => {
  let d = baseDoc();
  d = M.createSpatialMap(d, { name: '第二空间' }, T + 100).doc;
  d = M.setSpatialPosition(d, 'n-a', { x: 4, y: 0, z: 0 }, { mode: 'auto', mapId: 'map-001' }, T + 101).doc;
  const stMain = SS.stats(d, { mapId: 'map-main' });
  const st2 = SS.stats(d, { mapId: 'map-001' });
  assert.strictEqual(stMain.placed, 3);
  assert.strictEqual(stMain.unplaced, 1);
  assert.strictEqual(st2.placed, 1);
  assert.strictEqual(st2.unplaced, 3);
  eq(SS.unplacedNodeIds(d, { mapId: 'map-001' }).sort(), ['n-b', 'n-c', 'n-d']);
  const g = SS.buildViewGraph(d, { mapId: 'map-001', showRelations: true, showStructure: true });
  assert.strictEqual(g.mapId, 'map-001');
  eq(g.placedVisibleIds, ['n-a'], 'placedVisibleIds uses active map positions');
  // relations/structureEdges are visibility-filtered here; 3D further drops edges whose endpoints are unplaced in the active map
  assert.ok(Array.isArray(g.relations) && g.relations.length >= 0);
  assert.ok(SS.positionOf(d, 'n-a', 'map-001').x === 4);
  assert.ok(SS.positionOf(d, 'n-a', 'map-main').x === 0);
  // default (no mapId) keeps first map behavior
  assert.strictEqual(SS.stats(d).placed, 3);
});

check('processAnchor3D/processIssues respect mapId (placed port nodes in active map only)', () => {
  let d = baseDoc();
  d = M.addProcess(d, { name: '推导 A+B', type: 'deduction', status: 'active', inputs: [{ nodeId: 'n-a' }], outputs: [{ nodeId: 'n-b' }] }, T + 50).doc;
  d = M.createSpatialMap(d, { name: '第二空间' }, T + 100).doc;
  d = M.setSpatialPosition(d, 'n-a', { x: 4, y: 2, z: 1 }, { mode: 'auto', mapId: 'map-001' }, T + 101).doc;
  const proc = d.processes[0];
  const aMain = PX.processAnchor3D(d, proc, { mapId: 'map-main' });
  assert.strictEqual(aMain.anchored, true);
  assert.strictEqual(aMain.x, 0.75);
  assert.strictEqual(aMain.y, 0);
  const a2 = PX.processAnchor3D(d, proc, { mapId: 'map-001' });
  assert.strictEqual(a2.anchored, true);
  assert.strictEqual(a2.x, 4);
  assert.strictEqual(a2.y, 2);
  assert.strictEqual(a2.z, 1);
  assert.strictEqual(a2.placedCount, 1);
  assert.strictEqual(a2.portCount, 2);
  const issuesMain = PX.processIssues(d, proc, { include3d: true, mapId: 'map-main' });
  assert.strictEqual(issuesMain.some(function (x) { return x.code === 'no-3d-anchor'; }), false);
  const empty = M.createSpatialMap(d, { name: '空空间' }, T + 110);
  const issuesEmpty = PX.processIssues(empty.doc, proc, { include3d: true, mapId: empty.mapId });
  assert.ok(issuesEmpty.some(function (x) { return x.code === 'no-3d-anchor'; }));
  // default legacy call still first map
  assert.strictEqual(PX.processAnchor3D(d, proc).x, 0.75);
});

/* ---------------- section geometry / workspace map scoping ---------------- */
check('section-geometry positionsOf/sectionsOf/membership/classify are map-scoped; no cross-map intersections', () => {
  let d = baseDoc();
  d = M.addNode(d, { id: 'n-x', title: '交点节点', type: 'note' }, T + 2).doc;
  d = M.setSpatialPosition(d, 'n-x', { x: 0.2, y: 0.2, z: 0 }, { mode: 'auto' }, T + 23).doc;
  d = M.createSpatialMap(d, { name: '第二空间' }, T + 100).doc;
  d = M.setSpatialPosition(d, 'n-x', { x: 0.2, y: 0.2, z: 0 }, { mode: 'auto', mapId: 'map-001' }, T + 101).doc;
  // section in second map with the same plane; plus a second section in main map -> main intersection only
  d = M.addResearchSection(d, { id: 'sec-map2', name: '二空间截面', mapId: 'map-001', plane: P_XY_2, membership: { mode: 'hybrid', pinnedNodeIds: [] } }, T + 102).doc;
  d = M.addResearchSection(d, { id: 'sec-main-b', name: '主空间第二截面', mapId: 'map-main', plane: P_XY_2, membership: { mode: 'hybrid', pinnedNodeIds: [] } }, T + 103).doc;

  eq(Object.keys(G.positionsOf(d, 'map-001')).sort(), ['n-x']);
  eq(G.sectionsOf(d, 'map-001').map(function (s) { return s.id; }), ['sec-map2']);
  eq(G.sectionsOf(d, 'map-main').map(function (s) { return s.id; }).sort(), ['sec-main', 'sec-main-b']);
  assert.strictEqual(G.sectionsOf(d).length, 3, 'no mapId -> all sections (legacy)');

  // node n-x is geometric member of sec-map2 (map2 pos) and sec-main/sec-main-b (main pos)
  const clsAll = G.classifyNode('n-x', d);
  assert.ok(clsAll.sections.some(function (s) { return s.sectionId === 'sec-map2' && s.mapId === 'map-001'; }));
  assert.ok(clsAll.sections.some(function (s) { return s.sectionId === 'sec-main'; }));
  // intersection must be main-only (same map); never mixes sec-map2 with main sections
  assert.ok(clsAll.intersection);
  assert.strictEqual(clsAll.intersection.mapId, 'map-main');
  eq(clsAll.intersection.sectionIds, ['sec-main', 'sec-main-b']);
  assert.ok(clsAll.intersection.sectionIds.indexOf('sec-map2') < 0);

  const clsMain = G.classifyNode('n-x', d, { mapId: 'map-main' });
  assert.ok(clsMain.intersection && clsMain.intersection.kind === 'geometric');
  assert.ok(clsMain.sections.every(function (s) { return s.mapId === 'map-main'; }));
  const cls2 = G.classifyNode('n-x', d, { mapId: 'map-001' });
  assert.strictEqual(cls2.intersection, null, 'single section in map2 -> no intersection');
  assert.strictEqual(cls2.sections.length, 1);
  assert.strictEqual(cls2.sections[0].sectionId, 'sec-map2');

  const interMain = G.analyzeIntersections(d, { mapId: 'map-main' });
  assert.ok(interMain.counts.geometric >= 1);
  assert.ok(interMain.byNode['n-x']);
  eq(interMain.byNode['n-x'].sectionIds, ['sec-main', 'sec-main-b']);
  assert.ok(Object.keys(interMain.byNode).every(function (id) {
    return interMain.byNode[id].mapId === 'map-main' && interMain.byNode[id].sectionIds.indexOf('sec-map2') < 0;
  }));
  const inter2 = G.analyzeIntersections(d, { mapId: 'map-001' });
  assert.strictEqual(inter2.counts.geometric, 0);
  assert.strictEqual(inter2.counts.associated, 0);
  // membership uses section's own map: n-a at (0,0,0) main is in sec-main; map2 has no n-a -> not in sec-map2
  assert.strictEqual(G.nodeSectionMembership('n-a', M.findResearchSection(d, 'sec-main'), d).geometric, true);
  assert.strictEqual(G.nodeSectionMembership('n-a', M.findResearchSection(d, 'sec-map2'), d).geometric, false);
});

check('sectionRelations only targets sections in the same map', () => {
  let d = baseDoc();
  d = M.addNode(d, { id: 'n-y', title: '外部 Y', type: 'note' }, T + 2).doc;
  d = M.addRelation(d, { id: 'rel-003', from: 'n-a', to: 'n-y', type: 'references' }, T + 12).doc;
  d = M.createSpatialMap(d, { name: '第二空间' }, T + 100).doc;
  d = M.setSpatialPosition(d, 'n-a', { x: 0, y: 0, z: 0 }, { mode: 'auto', mapId: 'map-001' }, T + 101).doc;
  d = M.setSpatialPosition(d, 'n-y', { x: 3, y: 0, z: 0 }, { mode: 'auto', mapId: 'map-001' }, T + 102).doc;
  d = M.setSpatialPosition(d, 'n-b', { x: 2, y: 0, z: 0 }, { mode: 'auto', mapId: 'map-001' }, T + 102).doc;
  // pin n-y in map2 section and n-c in main section so cross-map leakage would show up in targetSections
  d = M.addResearchSection(d, { id: 'sec-map2', name: '二空间截面', mapId: 'map-001', plane: P_XY, membership: { mode: 'hybrid', pinnedNodeIds: ['n-y'] } }, T + 103).doc;
  d = M.pinNodeToSection(d, 'sec-main', 'n-c', T + 104).doc;
  const relMain = G.sectionRelations(M.findResearchSection(d, 'sec-main'), d);
  const rel2 = G.sectionRelations(M.findResearchSection(d, 'sec-map2'), d);
  const mainExtY = relMain.external.filter(function (it) { return it.outsideId === 'n-y'; });
  assert.ok(mainExtY.length >= 1, 'n-a -> n-y is an external relation of sec-main');
  mainExtY.forEach(function (it) {
    assert.ok(it.targetSections.every(function (s) { return s.sectionId !== 'sec-map2'; }), 'main section relation must not target map2 sections');
  });
  const map2ExtC = rel2.external.filter(function (it) { return it.outsideId === 'n-c'; });
  assert.ok(map2ExtC.length >= 1, 'n-b -> n-c is an external relation of sec-map2');
  map2ExtC.forEach(function (it) {
    assert.ok(it.targetSections.every(function (s) { return s.sectionId !== 'sec-main' && s.sectionId !== 'sec-main-b'; }), 'map2 relation must not target main sections');
  });
});

check('workspace buildWorkspace uses section map positions and same-map sections only', () => {
  let d = baseDoc();
  d = M.addNode(d, { id: 'n-y', title: '外部 Y', type: 'note' }, T + 2).doc;
  d = M.addRelation(d, { id: 'rel-003', from: 'n-a', to: 'n-y', type: 'references' }, T + 12).doc;
  d = M.createSpatialMap(d, { name: '第二空间' }, T + 100).doc;
  d = M.setSpatialPosition(d, 'n-a', { x: 0, y: 0, z: 0 }, { mode: 'auto', mapId: 'map-001' }, T + 101).doc;
  d = M.setSpatialPosition(d, 'n-b', { x: 2, y: 0, z: 0 }, { mode: 'auto', mapId: 'map-001' }, T + 102).doc;
  d = M.setSpatialPosition(d, 'n-y', { x: 3, y: 0, z: 0 }, { mode: 'auto', mapId: 'map-001' }, T + 103).doc;
  d = M.addResearchSection(d, { id: 'sec-map2', name: '二空间截面', mapId: 'map-001', plane: P_XY, membership: { mode: 'hybrid', pinnedNodeIds: ['n-c'] } }, T + 104).doc;
  const ws = SW.buildWorkspace(d, 'sec-map2', { hideHiddenMembers: false, includeStructure: false, includeRelations: true, relationTypes: {}, neighborDepth: 1 });
  assert.strictEqual(ws.ok, true, ws.error);
  const ids = ws.members.map(function (m) { return m.nodeId; }).sort();
  eq(ids, ['n-a', 'n-b', 'n-y']);
  assert.ok(ws.unplacedPinned.some(function (u) { return u.nodeId === 'n-c'; }), 'n-c unplaced in map-001 -> unplaced pinned');
  // main workspace still sees main map positions and main sections only
  const wsMain = SW.buildWorkspace(d, 'sec-main', { hideHiddenMembers: false, includeStructure: false, includeRelations: true, relationTypes: {}, neighborDepth: 1 });
  assert.strictEqual(wsMain.ok, true, wsMain.error);
  eq(wsMain.members.map(function (m) { return m.nodeId; }).sort(), ['n-a', 'n-b', 'n-c']);
  assert.strictEqual(wsMain.stats.unplacedPinnedCount, 0);
});

/* ---------------- spatial-layout multi-map ---------------- */
check('initializeLayout(mapId) writes only target map; other map + global data unchanged; impact scoped to target map sections', () => {
  let d = baseDoc();
  d = M.createSpatialMap(d, { name: '第二空间' }, T + 100).doc;
  d = M.addResearchSection(d, { id: 'sec-map2', name: '二空间截面', mapId: 'map-001', plane: P_XY, membership: { mode: 'hybrid', pinnedNodeIds: [] } }, T + 102).doc;
  const mainBefore = JSON.stringify(M.spatialMapOf(d, 'map-main'));
  const nodesBefore = JSON.stringify(d.nodes);
  const relsBefore = JSON.stringify(d.relations);
  const res = SL.initializeLayout(d, { seed: 5, mapId: 'map-001' });
  assert.strictEqual(res.ok, true, res.error);
  assert.strictEqual(res.mapId, 'map-001');
  assert.ok(res.changedIds.length >= 4);
  assert.strictEqual(JSON.stringify(M.spatialMapOf(res.doc, 'map-main')), mainBefore, 'main map untouched');
  assert.strictEqual(JSON.stringify(res.doc.nodes), nodesBefore);
  assert.strictEqual(JSON.stringify(res.doc.relations), relsBefore);
  const m2 = M.spatialMapOf(res.doc, 'map-001');
  assert.strictEqual(Object.keys(m2.nodePositions).length, 4);
  assert.ok(res.sectionImpact.every(function (e) { return e.sectionId === 'sec-map2'; }), 'impact only map2 sections');
  assert.strictEqual(M.validateKnowledge(res.doc).ok, true, JSON.stringify(M.validateKnowledge(res.doc).errors));
  // unknown mapId -> explicit error
  const bad = SL.initializeLayout(d, { seed: 5, mapId: 'nope' });
  assert.strictEqual(bad.ok, false);
  assert.ok(String(bad.error).includes('spatialMap not found'));
});

check('previewGlobalOptimize/previewLocalOptimize mapId, apply/validate/undo/redo stay on target map', () => {
  let d = baseDoc();
  d = M.createSpatialMap(d, { name: '第二空间' }, T + 100).doc;
  d = M.setSpatialPosition(d, 'n-a', { x: 0, y: 0, z: 0 }, { mode: 'auto', mapId: 'map-001' }, T + 101).doc;
  d = M.setSpatialPosition(d, 'n-b', { x: 1.5, y: 0, z: 0 }, { mode: 'auto', mapId: 'map-001' }, T + 102).doc;
  d = M.setSpatialPosition(d, 'n-c', { x: 0, y: 1.5, z: 0 }, { mode: 'auto', mapId: 'map-001' }, T + 103).doc;
  d = M.setSpatialPosition(d, 'n-d', { x: 3, y: 3, z: 0 }, { mode: 'auto', mapId: 'map-001' }, T + 104).doc;
  d = M.addResearchSection(d, { id: 'sec-map2', name: '二空间截面', mapId: 'map-001', plane: P_XY, membership: { mode: 'hybrid', pinnedNodeIds: [] } }, T + 105).doc;
  const mainBefore = JSON.stringify(M.spatialMapOf(d, 'map-main'));
  const pv = SL.previewGlobalOptimize(d, { seed: 7, iterations: 2, mapId: 'map-001' });
  assert.strictEqual(pv.ok, true, pv.error);
  assert.strictEqual(pv.mapId, 'map-001');
  assert.ok(pv.changes.length > 0);
  assert.ok(pv.sectionImpact.every(function (e) { return e.sectionId === 'sec-map2'; }));
  eq(pv.before.spatialMap.id, 'map-001');
  const v = SL.validatePreview(d, pv);
  assert.strictEqual(v.ok, true, JSON.stringify(v.errors));
  // tampered mapId rejected
  const tampered = JSON.parse(JSON.stringify(pv));
  tampered.mapId = 'missing-map';
  const vt = SL.validatePreview(d, tampered);
  assert.strictEqual(vt.ok, false);
  assert.ok(JSON.stringify(vt.errors).includes('missing spatialMap'));
  // apply writes target map only
  const ap = SL.applyPreview(d, pv, true);
  assert.strictEqual(ap.ok, true, ap.error);
  assert.strictEqual(ap.mapId, 'map-001');
  assert.strictEqual(JSON.stringify(M.spatialMapOf(ap.doc, 'map-main')), mainBefore);
  assert.strictEqual(ap.doc.researchSections.length, d.researchSections.length);
  assert.ok(JSON.stringify(M.spatialMapOf(ap.doc, 'map-001').nodePositions) !== JSON.stringify(M.spatialMapOf(d, 'map-001').nodePositions));
  assert.strictEqual(M.validateKnowledge(ap.doc).ok, true, JSON.stringify(M.validateKnowledge(ap.doc).errors));
  // undo/redo target map only
  const un = SL.undoTransaction(ap.doc, ap);
  assert.strictEqual(un.ok, true, un.error);
  eq(M.spatialMapOf(un.doc, 'map-001').nodePositions, M.spatialMapOf(d, 'map-001').nodePositions);
  assert.strictEqual(JSON.stringify(M.spatialMapOf(un.doc, 'map-main')), mainBefore);
  const re = SL.redoTransaction(un.doc, ap);
  assert.strictEqual(re.ok, true, re.error);
  eq(M.spatialMapOf(re.doc, 'map-001').nodePositions, M.spatialMapOf(ap.doc, 'map-001').nodePositions);
  assert.strictEqual(JSON.stringify(M.spatialMapOf(re.doc, 'map-main')), mainBefore);
  // local preview mapId
  const lp = SL.previewLocalOptimize(d, { seedNodeIds: ['n-a'], hops: 1, iterations: 2, mapId: 'map-001' });
  assert.strictEqual(lp.ok, true, lp.error);
  assert.strictEqual(lp.mapId, 'map-001');
  const lv = SL.validatePreview(d, lp);
  assert.strictEqual(lv.ok, true, JSON.stringify(lv.errors));
  const lpBad = SL.previewLocalOptimize(d, { seedNodeIds: ['n-a'], hops: 1, mapId: 'nope' });
  assert.strictEqual(lpBad.ok, false);
  assert.ok(String(lpBad.error).includes('spatialMap not found'));
});

check('legacy preview without mapId still validates against first map (backward compatibility)', () => {
  let d = baseDoc();
  const pv = SL.previewGlobalOptimize(d, { seed: 9, iterations: 2 });
  assert.strictEqual(pv.ok, true, pv.error);
  assert.strictEqual(pv.mapId, 'map-main');
  const legacy = JSON.parse(JSON.stringify(pv));
  delete legacy.mapId;
  const v = SL.validatePreview(d, legacy);
  assert.strictEqual(v.ok, true, JSON.stringify(v.errors));
  const ap = SL.applyPreview(d, legacy, true);
  assert.strictEqual(ap.ok, true, ap.error);
  assert.strictEqual(ap.mapId, 'map-main');
  assert.strictEqual(M.validateKnowledge(ap.doc).ok, true);
});

check('section mapId can be changed by updateResearchSection and validates', () => {
  let d = baseDoc();
  d = M.createSpatialMap(d, { name: '第二空间' }, T + 100).doc;
  const r = M.updateResearchSection(d, 'sec-main', { mapId: 'map-001' }, T + 110);
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(M.findResearchSection(r.doc, 'sec-main').mapId, 'map-001');
  assert.strictEqual(M.validateKnowledge(r.doc).ok, true, JSON.stringify(M.validateKnowledge(r.doc).errors));
  assert.ok(M.updateResearchSection(d, 'sec-main', { mapId: 'missing' }).error.includes('not found'));
});

console.log('\nPhase 5E multimap: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
