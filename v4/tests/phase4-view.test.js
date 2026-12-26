/*
 * Phase 4 view helper tests: section-workspace.js (workspace members, pinned
 * projections, intersections, internal relations vs external ports, hidden
 * filtering, structure edges, neighborhood, fit transform).
 */
const assert = require('assert');
const M = require('../web/model.js');
const G = require('../web/section-geometry.js');
const SW = require('../web/section-workspace.js');

let checks = 0;
function ok(cond, msg) { assert.ok(cond, msg); checks += 1; }
function eq(a, b, msg) { assert.deepStrictEqual(a, b, msg); checks += 1; }
function near(a, b, msg) { assert.ok(Math.abs(a - b) < 1e-6, (msg || '') + ' got ' + a + ' expected ' + b); checks += 1; }

const P_XY = { origin: [0, 0, 0], normal: [0, 0, 1], basisU: [1, 0, 0], basisV: [0, 1, 0], thickness: 0.2, extent: { u: 6, v: 4 } };
const P_XZ = { origin: [0, 0, 0], normal: [0, 1, 0], basisU: [1, 0, 0], basisV: [0, 0, -1], thickness: 0.2, extent: { u: 6, v: 4 } };
const P_YZ = { origin: [0, 0, 0], normal: [1, 0, 0], basisU: [0, 1, 0], basisV: [0, 0, 1], thickness: 0.2, extent: { u: 6, v: 4 } };

let doc = M.createEmptyKnowledge(1000);
function add(id, title, pos) {
  doc = M.addNode(doc, { id: id, title: title, type: 'note' }, 1001).doc;
  if (pos) doc = M.setSpatialPosition(doc, id, { x: pos[0], y: pos[1], z: pos[2] }, { mode: 'auto' }, 1002).doc;
}
add('n1', '几何甲', [0, 0, 0]);       // geometric A, B, C -> geometric intersection
add('n2', '几何乙', [1, 0, 0.05]);    // geometric A, B, C too? z=0.05<=0.1, y=0, x=1>0.1 -> A & B only -> geometric intersection A,B
add('n3', '几何丙', [0.5, 0.5, 0.05]); // geometric A only; pinned B -> associated intersection A,B
add('n4', '关联丁', [1, 1, 1]);        // pinned A, B -> associated intersection A,B
add('n5', '关联戊', [2, 2, 2]);        // pinned A only -> associated member
add('n6', '外部己', [3, 3, 3]);        // outside A
add('n7', '未放置关联', null);         // pinned A, unplaced
add('n8', '隐藏成员', [0.2, 0.2, 0.01]); // geometric A; set hidden in 2D
add('n9', '外部未放置', null);         // outside, unplaced

doc.layouts[0].hiddenNodeIds = ['n8', 'n6'];
// structure: n1 parent of n2; n2 parent of n6 (outside)
doc = M.changeParent(doc, 'n2', 'n1', 1100).doc;
doc = M.changeParent(doc, 'n6', 'n2', 1101).doc;
// relations
doc = M.addRelation(doc, { id: 'r1', from: 'n1', to: 'n2', type: 'supports', label: '内部' }, 1200).doc;
doc = M.addRelation(doc, { id: 'r2', from: 'n2', to: 'n5', type: 'causes', label: '关联端点内部' }, 1201).doc;
doc = M.addRelation(doc, { id: 'r3', from: 'n1', to: 'n6', type: 'depends_on', label: '向外' }, 1202).doc;
doc = M.addRelation(doc, { id: 'r4', from: 'n6', to: 'n3', type: 'references', label: '向内' }, 1203).doc;
doc = M.addRelation(doc, { id: 'r5', from: 'n4', to: 'n6', type: 'contradicts', label: '关联成员向外' }, 1204).doc;
doc = M.addRelation(doc, { id: 'r6', from: 'n1', to: 'n7', type: 'analogous_to', label: '目标未放置' }, 1205).doc;
doc = M.addRelation(doc, { id: 'r7', from: 'n6', to: 'n9', type: 'custom', label: '外部-外部' }, 1206).doc;
doc = M.addRelation(doc, { id: 'r8', from: 'n1', to: 'n6', type: 'transforms', label: '向外2' }, 1207).doc;
doc = M.addResearchSection(doc, { id: 'A', name: 'XY 截面', plane: P_XY, membership: { mode: 'hybrid', pinnedNodeIds: ['n3', 'n4', 'n5', 'n7'] } }, 1300).doc;
doc = M.addResearchSection(doc, { id: 'B', name: 'XZ 截面', plane: P_XZ, membership: { mode: 'hybrid', pinnedNodeIds: ['n3', 'n4'] } }, 1301).doc;
doc = M.addResearchSection(doc, { id: 'C', name: 'YZ 截面', plane: P_YZ, membership: { mode: 'hybrid', pinnedNodeIds: [] } }, 1302).doc;
ok(M.validateKnowledge(doc).ok, 'doc valid: ' + JSON.stringify(M.validateKnowledge(doc).errors));

/* ---------- missing section ---------- */
const missing = SW.buildWorkspace(doc, 'nope', {});
ok(!missing.ok && /section-not-found/.test(missing.error), 'missing section returns ok:false');

/* ---------- build A ---------- */
const ws = SW.buildWorkspace(doc, 'A', { selectedId: 'n1', neighborDepth: 1 });
ok(ws.ok);
eq(ws.stats.geometricCount, 4, 'geometric A: n1,n2,n3,n8'); // n1 [0,0,0], n2 z=.05, n3 z=.05, n8 z=.01
eq(ws.stats.associatedCount, 2, 'projected pinned non-geometric: n4,n5 (n7 unplaced, not projected)');
eq(ws.stats.unplacedPinnedCount, 1, 'n7 unplaced pinned');
eq(ws.stats.memberCount, 6, 'workspace members = geometric 4 + projected 2; unplaced pinned not workspace member');
eq(ws.members.length, 6, 'workspace members count');
const ids = ws.members.map(function (m) { return m.nodeId; });
eq(ids, ['n1', 'n2', 'n3', 'n4', 'n5', 'n8'], 'workspace member ids sorted');
const m1 = ws.members.find(function (m) { return m.nodeId === 'n1'; });
ok(m1.geometric && !m1.associated && m1.intersectionKind === 'geometric', 'n1 geometric intersection');
near(m1.uv.u, 0); near(m1.uv.v, 0);
const m3 = ws.members.find(function (m) { return m.nodeId === 'n3'; });
ok(m3.geometric && m3.pinned && m3.intersectionKind === 'associated', 'n3 geometric in A + pinned B -> associated intersection');
const m4 = ws.members.find(function (m) { return m.nodeId === 'n4'; });
ok(!m4.geometric && m4.associated && m4.projected && m4.intersectionKind === 'associated', 'n4 pinned projection associated intersection');
eq(m4.uv, { u: 1, v: 1 }, 'pinned n4 projected to plane XY foot (1,1)');
near(m4.distance, 1, 'n4 signed distance 1');
const m5 = ws.members.find(function (m) { return m.nodeId === 'n5'; });
ok(m5.associated && !m5.intersectionKind, 'n5 associated member not intersection');
const m8 = ws.members.find(function (m) { return m.nodeId === 'n8'; });
ok(m8.geometric && m8.isHidden, 'n8 hidden but still member (default shows all)');
eq(ws.unplacedPinned.map(function (u) { return u.nodeId; }), ['n7'], 'unplaced pinned listed');
eq(ws.visibleMemberIds.length, 6, 'default shows all members including hidden');
eq(ws.stats.hiddenMemberCount, 1, 'hidden member count: n8 only (n6 is not a member)');
eq(ws.membership.hiddenMemberIds, ['n8'], 'hidden member ids only n8');

eq(ws.stats.internalRelationCount, 2, 'internal r1,r2');
eq(ws.internalRelations.map(function (r) { return r.relationId; }), ['r1', 'r2']);
const ir2 = ws.internalRelations.find(function (r) { return r.relationId === 'r2'; });
ok(ir2.associated && ir2.associatedIds.indexOf('n5') >= 0, 'internal relation touching pinned marked associated');
ok(ws.internalRelations.every(function (r) { return r.fromUV && r.toUV && r.style && r.style.color; }), 'internal relations carry UV + style');

eq(ws.stats.externalRelationCount, 5, 'external r3,r4,r5,r6,r8 (r7 outside-outside excluded)');
const extIds = ws.externalPorts.reduce(function (acc, p) { return acc.concat(p.items.map(function (it) { return it.relationId; })); }, []);
eq(extIds.slice().sort(), ['r3', 'r4', 'r5', 'r6', 'r8'], 'external relation ids');
eq(ws.externalPorts.map(function (p) { return p.nodeId; }), ['n1', 'n3', 'n4'], 'port nodes sorted');
const portN1 = ws.portsByNode.n1;
eq(portN1.count, 3, 'n1 ports r3,r6,r8');
eq(portN1.outCount, 3);
const r3item = portN1.items.find(function (it) { return it.relationId === 'r3'; });
eq(r3item.direction, 'out');
eq(r3item.targetId, 'n6');
eq(r3item.targetTitle, '外部己');
ok(r3item.targetPlaced);
ok(r3item.targetHidden, 'target hidden flag from 2D');
eq(r3item.targetSections, [], 'outside target belongs to no section');
const r6item = portN1.items.find(function (it) { return it.relationId === 'r6'; });
ok(!r6item.targetPlaced, 'unplaced target flagged');
const portN3 = ws.portsByNode.n3;
eq(portN3.count, 1);
eq(portN3.items[0].relationId, 'r4');
eq(portN3.items[0].direction, 'in');
eq(portN3.items[0].insideId, 'n3');
eq(portN3.items[0].outsideId, 'n6');
const portN4 = ws.portsByNode.n4;
eq(portN4.count, 1);
eq(portN4.items[0].relationId, 'r5');
eq(portN4.items[0].direction, 'out');
ok(!ws.portsByNode.n5, 'no ports for n5');
ok(ws.portsByNode.n2 === undefined, 'r2 internal not port');

eq(ws.intersections.geometricIds, ['n1', 'n2'], 'geometric intersection ids in workspace');
eq(ws.intersections.associatedIds, ['n3', 'n4'], 'associated intersection ids in workspace');
eq(ws.stats.intersectionCount, 4);
eq(ws.stats.geometricIntersectionCount, 2);
eq(ws.stats.associatedIntersectionCount, 2);
ok(/全量节点/.test(ws.visibilityRule) && /隐藏/.test(ws.visibilityRule), 'visibility rule documented');
ok(/2D 隐藏成员/.test(ws.visibilityRule), 'hidden rule mentions 2D hidden');

/* ---------- hidden filter is view-only ---------- */
const wsHide = SW.buildWorkspace(doc, 'A', { hideHiddenMembers: true, selectedId: 'n1', neighborDepth: 1 });
eq(wsHide.stats.geometricCount, 4, 'hideHidden does not change geometric count');
eq(wsHide.stats.memberCount, 6, 'hideHidden does not change membership');
eq(wsHide.stats.hiddenMemberCount, 1, 'hidden count same');
ok(wsHide.visibleMemberIds.indexOf('n8') < 0, 'hidden member filtered from visible');
ok(wsHide.visibleMemberIds.indexOf('n1') >= 0);
eq(wsHide.visibleMembers.length, 5, 'visible members excludes hidden n8');
// n8 has no relations so internal/ports unchanged except if inside hidden node had ports; test with n1 hidden? set hidden n1 later
const docHideN1 = JSON.parse(JSON.stringify(doc));
docHideN1.layouts[0].hiddenNodeIds = ['n1', 'n6'];
const wsHideN1 = SW.buildWorkspace(docHideN1, 'A', { hideHiddenMembers: true });
ok(wsHideN1.visibleMemberIds.indexOf('n1') < 0, 'n1 hidden filtered');
eq(wsHideN1.stats.geometricCount, 4, 'membership unaffected by hiding n1');
eq(wsHideN1.stats.internalRelationCount, 1, 'internal relation r1 hidden because endpoint n1 hidden');
eq(wsHideN1.internalRelations.map(function (r) { return r.relationId; }), ['r2']);
eq(wsHideN1.externalPorts.map(function (p) { return p.nodeId; }), ['n3', 'n4'], 'ports of hidden n1 not drawn');
// without filter, same doc shows all
const wsShowN1 = SW.buildWorkspace(docHideN1, 'A', { hideHiddenMembers: false });
eq(wsShowN1.stats.internalRelationCount, 2);
eq(wsShowN1.externalPorts.map(function (p) { return p.nodeId; }), ['n1', 'n3', 'n4']);
// stats consistency with G
const memA = G.sectionMembership(M.findResearchSection(doc, 'A'), doc);
eq(memA.geometric.length, 4);
eq(memA.projected.length, 2);
eq(memA.unplacedPinned, ['n7']);

/* ---------- structure edges optional ---------- */
const wsStruct = SW.buildWorkspace(doc, 'A', { includeStructure: true, selectedId: 'n1', neighborDepth: 2 });
ok(wsStruct.structureEdges.length >= 1, 'structure edges included when requested');
const se = wsStruct.structureEdges.find(function (e) { return e.parentId === 'n1' && e.childId === 'n2'; });
ok(se && se.parentUV && se.childUV, 'structure edge n1->n2 between members');
ok(!wsStruct.structureEdges.some(function (e) { return e.childId === 'n6'; }), 'structure edge to outside node excluded');
eq(ws.stats.structureEdgeCount, 0, 'default no structure edges');
const wsNoStruct = SW.buildWorkspace(doc, 'A', {});
eq(wsNoStruct.structureEdges.length, 0);

/* ---------- neighborhood depth ---------- */
const nb1 = SW.buildWorkspace(doc, 'A', { selectedId: 'n1', neighborDepth: 1 });
ok(nb1.neighborhood.nodeIds.indexOf('n1') >= 0 && nb1.neighborhood.nodeIds.indexOf('n2') >= 0, 'depth 1 includes n1,n2');
ok(nb1.neighborhood.nodeIds.indexOf('n3') < 0, 'depth 1 excludes n3 (two hops via n6)');
// Compute actual neighborhood via SS for consistency
const SS = require('../web/spatial-scene.js');
const ssNb1 = SS.neighborhood(doc, 'n1', 1, { includeStructure: false });
eq(nb1.neighborhood.nodeIds, ssNb1.nodeIds, 'workspace neighborhood matches spatial-scene depth 1');
const nb2 = SW.buildWorkspace(doc, 'A', { selectedId: 'n1', neighborDepth: 2 });
eq(nb2.neighborhood.nodeIds, SS.neighborhood(doc, 'n1', 2, { includeStructure: false }).nodeIds, 'depth 2 matches');
const nbAll = SW.buildWorkspace(doc, 'A', { selectedId: 'n1', neighborDepth: 'all' });
eq(nbAll.neighborhood.nodeIds, SS.neighborhood(doc, 'n1', 'all', { includeStructure: false }).nodeIds, 'depth all matches');
const nbStruct = SW.buildWorkspace(doc, 'A', { selectedId: 'n1', neighborDepth: 1, includeStructure: true });
eq(nbStruct.neighborhood.nodeIds, SS.neighborhood(doc, 'n1', 1, { includeStructure: true }).nodeIds, 'neighborhood with structure matches');

/* ---------- section B / C / showExternalPorts ---------- */
const wsB = SW.buildWorkspace(doc, 'B', {});
ok(wsB.ok);
eq(wsB.stats.geometricCount, 2, 'B geometric n1,n2');
eq(wsB.stats.associatedCount, 2, 'B projected n3,n4');
eq(wsB.intersections.geometricIds, ['n1', 'n2']);
eq(wsB.intersections.associatedIds, ['n3', 'n4']);
const wsC = SW.buildWorkspace(doc, 'C', {});
eq(wsC.stats.geometricCount, 1, 'C geometric n1 only');
eq(wsC.intersections.geometricIds, ['n1']);
eq(wsC.intersections.associatedIds, []);

// showExternalPorts false (section option) -> app passes showExternalPorts; buildWorkspace option false hides ports
const wsNoPorts = SW.buildWorkspace(doc, 'A', { showExternalPorts: false });
eq(wsNoPorts.externalPorts.length, 0, 'showExternalPorts false hides ports');
eq(wsNoPorts.stats.internalRelationCount, 2, 'internal relations unaffected');

/* ---------- empty section ---------- */
let emptyDoc = M.createEmptyKnowledge(2000);
emptyDoc = M.addNode(emptyDoc, { id: 'e1', title: '远处节点', type: 'note' }, 2001).doc;
emptyDoc = M.setSpatialPosition(emptyDoc, 'e1', { x: 10, y: 10, z: 10 }, { mode: 'auto' }, 2002).doc;
emptyDoc = M.addResearchSection(emptyDoc, { id: 'empty', name: '空截面', plane: P_XY }, 2003).doc;
const wsEmpty = SW.buildWorkspace(emptyDoc, 'empty', {});
ok(wsEmpty.ok);
eq(wsEmpty.members.length, 0);
eq(wsEmpty.stats.memberCount, 0);
eq(wsEmpty.bounds.empty, true, 'empty bounds from extent');
eq(wsEmpty.bounds.minU, -6); eq(wsEmpty.bounds.maxU, 6);
eq(wsEmpty.bounds.minV, -4); eq(wsEmpty.bounds.maxV, 4);
eq(wsEmpty.internalRelations.length, 0);
eq(wsEmpty.externalPorts.length, 0);

/* ---------- fit transform / world<->screen ---------- */
const fit = SW.computeFitView({ minU: -6, maxU: 6, minV: -4, maxV: 4 }, 800, 600, 50);
const sMin = SW.worldToScreen(-6, -4, fit);
const sMax = SW.worldToScreen(6, 4, fit);
ok(sMin.x >= 50 - 1e-6 && sMax.x <= 750 + 1e-6, 'fit within horizontal padding');
ok(sMax.y >= 50 - 1e-6 && sMin.y <= 550 + 1e-6, 'fit within vertical padding (v up)');
ok(sMax.y < sMin.y, 'v points up (maxV has smaller screen y)');
near((sMin.x + sMax.x) / 2, 400, 'centered x');
near((sMin.y + sMax.y) / 2, 300, 'centered y');
const backW = SW.screenToWorld(sMin.x, sMin.y, fit);
near(backW.u, -6); near(backW.v, -4);
const emptyFit = SW.computeFitView(null, 800, 600, 50);
eq(emptyFit, { scale: 1, offsetX: 400, offsetY: 300 }, 'fallback fit');
eq(SW.directionLabel('out'), '截面内 → 截面外');
eq(SW.directionLabel('in'), '截面外 → 截面内');

console.log('v4 phase4 view helper tests OK (' + checks + ' checks)');
