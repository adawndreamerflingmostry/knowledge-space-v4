/*
 * Phase 4 tests: section-geometry.js (plane validation, signed distance,
 * geometric/associated membership, projections, plane intersection,
 * intersections, section relations vs external ports, computeSectionImpact).
 */
const assert = require('assert');
const G = require('../web/section-geometry.js');

const S = Math.SQRT1_2;
function plane(over) {
  return Object.assign({
    origin: [0, 0, 0],
    normal: [0, 0, 1],
    basisU: [1, 0, 0],
    basisV: [0, 1, 0],
    thickness: 0.1,
    extent: { u: 6, v: 4.4 }
  }, over || {});
}
function sec(id, planeOver, pinned, extra) {
  return Object.assign({
    id: id,
    name: id,
    mapId: 'map-main',
    plane: plane(planeOver),
    membership: { mode: 'hybrid', pinnedNodeIds: pinned || [] },
    color: '#5b8cff',
    visible: true,
    showExternalPorts: true,
    showGhostNodes: true,
    createdAt: 1,
    updatedAt: 1
  }, extra || {});
}
function docWith(nodes, positions, sections, relations, extra) {
  return Object.assign({
    format: 'knowledge-space',
    version: 4,
    nodes: nodes.map(function (id) { return { id: id, title: id, type: 'note' }; }),
    relations: relations || [],
    layouts: [{ id: 'layout-main', name: '默认 2D 导图', type: 'mindmap-2d', nodes: {}, hiddenNodeIds: [] }],
    spatialMaps: [{ id: 'map-main', name: 'Knowledge Universe', coordinateSystem: 'cartesian3', nodePositions: positions || {}, sections: [], camera: {} }],
    researchSections: sections || []
  }, extra || {});
}
function pos(x, y, z) { return { x: x, y: y, z: z, mode: 'auto', locked: false, status: 'placed' }; }

let checks = 0;
function ok(cond, msg) { assert.ok(cond, msg); checks += 1; }
function eq(a, b, msg) { assert.deepStrictEqual(a, b, msg); checks += 1; }
function near(a, b, msg, eps) { assert.ok(Math.abs(a - b) <= (eps || 1e-6), (msg || '') + ' expected ' + b + ' got ' + a); checks += 1; }

/* ---------- validatePlane ---------- */
ok(G.validatePlane(plane()).ok, 'valid XY plane');
ok(G.validatePlane(plane({ normal: [S, 0, S], basisU: [0, 1, 0], basisV: [-S, 0, S] })).ok, 'valid diagonal plane');
ok(G.validatePlane(plane({ normal: [0.7071, 0, 0.7071], basisU: [0, 1, 0], basisV: [-0.7071, 0, 0.7071] })).ok, 'rounded tolerance accepted');
ok(!G.validatePlane(plane({ normal: [0, 0, 2] })).ok, 'non-unit normal rejected');
ok(!G.validatePlane(plane({ basisU: [1, 1, 0] })).ok, 'non-unit basisU rejected');
ok(!G.validatePlane(plane({ normal: [0, 0, 1], basisU: [1, 0, 0], basisV: [1, 0, 0] })).ok, 'non-orthogonal V rejected');
ok(!G.validatePlane(plane({ normal: [0, 0, 1], basisU: [1, 0, 0], basisV: [0.1, Math.sqrt(1 - 0.01), 0] })).ok, 'non-orthogonal U/V rejected');
ok(!G.validatePlane(plane({ normal: [0, 0, 1], basisU: [0, 1, 0], basisV: [1, 0, 0] })).ok, 'left-handed rejected');
ok(!G.validatePlane(plane({ thickness: 0 })).ok, 'thickness 0 rejected');
ok(!G.validatePlane(plane({ thickness: -0.5 })).ok, 'negative thickness rejected');
ok(!G.validatePlane(plane({ thickness: NaN })).ok, 'NaN thickness rejected');
ok(!G.validatePlane(plane({ origin: [0, 0, Infinity] })).ok, 'non-finite origin rejected');
ok(!G.validatePlane(plane({ normal: [0, 0, NaN] })).ok, 'non-finite normal rejected');
ok(!G.validatePlane(plane({ extent: { u: 0, v: 4 } })).ok, 'extent.u 0 rejected');
ok(!G.validatePlane(plane({ extent: { u: 4, v: -1 } })).ok, 'extent.v negative rejected');
ok(!G.validatePlane(plane({ extent: 'x' })).ok, 'extent non-object rejected');
const noExtent = plane(); delete noExtent.extent;
ok(G.validatePlane(noExtent).ok, 'extent optional');
ok(!G.validatePlane(null).ok, 'null plane rejected');

/* ---------- validateSection ---------- */
ok(G.validateSection(sec('section-1'), { nodeIds: ['n1'], mapIds: ['map-main'] }).ok, 'valid section');
ok(!G.validateSection(sec('section-1', null, ['n1', 'n1']), { nodeIds: ['n1'] }).ok, 'duplicate pinned rejected');
ok(!G.validateSection(sec('section-1', null, ['missing']), { nodeIds: ['n1'] }).ok, 'missing pinned node rejected');
ok(!G.validateSection(sec('section-1', null, ['n1']), { nodeIds: ['n1'], mapIds: ['other'] }).ok, 'missing mapId rejected');
ok(!G.validateSection(sec('', null, []), {}).ok, 'empty id rejected');
ok(!G.validateSection(sec('section-1', null, [], { name: '   ' }), {}).ok, 'blank name rejected');
ok(!G.validateSection(sec('section-1', null, [], { color: 'blue' }), {}).ok, 'bad color rejected');
ok(!G.validateSection(sec('section-1', null, [], { visible: 'yes' }), {}).ok, 'visible non-bool rejected');
ok(!G.validateSection(sec('section-1', null, [], { membership: { mode: 'manual', pinnedNodeIds: [] } }), {}).ok, 'non-hybrid rejected');
ok(!G.validateSection(sec('section-1', null, [], { createdAt: 'x' }), {}).ok, 'createdAt non-number rejected');

/* ---------- signedDistance / membership / projection ---------- */
const xy = sec('xy');
near(G.signedDistance([1, 2, 3], xy), 3, 'signed distance XY');
near(G.signedDistance({ x: 1, y: 2, z: -4 }, xy), -4, 'signed distance object');
near(G.signedDistance([1, 2, 3], sec('shift', { origin: [0, 0, 2] })), 1, 'signed distance offset origin');
ok(G.isGeometricMember([0, 0, 0.05], sec('t', { thickness: 0.1 })), 'boundary |d| = thickness/2 inclusive');
ok(G.isGeometricMember([0, 0, -0.05], sec('t', { thickness: 0.1 })), 'negative boundary inclusive');
ok(!G.isGeometricMember([0, 0, 0.050001], sec('t', { thickness: 0.1 })), 'just outside not geometric');
ok(G.isGeometricMember([0, 0, 0.1], sec('t', { thickness: 0.2 })), 'thickness 0.2 half 0.1 inclusive');
ok(!G.isGeometricMember([NaN, 0, 0], xy), 'non-finite point not member');
assert.throws(function () { G.signedDistance([Infinity, 0, 0], xy); }, 'non-finite point throws');
checks += 1;

const proj = G.projectPointToPlane([3, 4, 5], xy);
near(proj.u, 3); near(proj.v, 4); near(proj.d, 5); near(proj.point.x, 3); near(proj.point.y, 4); near(proj.point.z, 0);
const back = G.sectionToWorld(3, 4, 5, xy);
near(back.x, 3); near(back.y, 4); near(back.z, 5);
eq(G.planeToWorld(1, 2, 0, xy), { x: 1, y: 2, z: 0 }, 'planeToWorld alias');
const diag = sec('diag', { normal: [S, 0, S], basisU: [0, 1, 0], basisV: [-S, 0, S] });
const dp = G.projectPointToPlane([1, 2, 1], diag);
near(dp.d, Math.SQRT2); near(dp.u, 2); near(dp.v, 0);
const dback = G.sectionToWorld(dp.u, dp.v, dp.d, diag);
near(dback.x, 1); near(dback.y, 2); near(dback.z, 1);
// extent never affects membership
const tinyExtent = sec('tiny', { thickness: 0.1, extent: { u: 0.01, v: 0.01 } });
ok(G.isGeometricMember([100, 100, 0], tinyExtent), 'extent does not affect membership');
ok(!G.isGeometricMember([0, 0, 0], sec('notPlacedCheck', { thickness: 0.1, origin: [0, 0, 10] })), 'far plane not member');

/* ---------- planeIntersection ---------- */
const xz = sec('xz', { normal: [0, 1, 0], basisU: [1, 0, 0], basisV: [0, 0, -1] });
const inter = G.planeIntersection(xy, xz);
eq(inter.kind, 'intersecting');
near(inter.angleDeg, 90, 'angle', 1e-4);
near(Math.abs(inter.direction[0]), 1, 'line along X');
near(inter.point.z, 0); near(inter.point.y, 0);
const par = G.planeIntersection(xy, sec('z1', { origin: [0, 0, 1] }));
eq(par.kind, 'parallel'); near(par.separation, 1);
eq(G.planeIntersection(xy, sec('z0', { origin: [0, 0, 0] })).kind, 'coincident');
eq(G.planeIntersection(xy, sec('sameRotated', { normal: [0, 0, 1], basisU: [0, 1, 0], basisV: [-1, 0, 0] })).kind, 'coincident');
const yz = sec('yz', { normal: [1, 0, 0], basisU: [0, 1, 0], basisV: [0, 0, 1] });
const inter2 = G.planeIntersection(xy, yz);
eq(inter2.kind, 'intersecting');
near(Math.abs(inter2.direction[1]), 1, 'XY∩YZ line along Y');
near(G.distanceToIntersectionLine([5, 7, 0], xy, xz), 7, 'distance to intersection line');
eq(G.distanceToIntersectionLine([0, 0, 0], xy, sec('z1b', { origin: [0, 0, 1] })), null, 'no line for parallel');

const moved = G.translateSection(xy, [0, 0, 2]);
eq(moved.plane.origin, [0, 0, 2]);
eq(xy.plane.origin, [0, 0, 0], 'translate does not mutate');

/* ---------- membership / hidden / unplaced ---------- */
const A = sec('A', { thickness: 0.1 }, ['n3', 'n4', 'n5', 'n2']);
const mdoc = docWith(
  ['n1', 'n2', 'n3', 'n4', 'n5', 'n6'],
  { n1: pos(0, 0, 0.02), n2: pos(1, 0, 0.05), n3: pos(2, 0, 0.050001), n5: pos(3, 0, 0.5), n6: pos(4, 0, 1) },
  [A]
);
mdoc.layouts[0].hiddenNodeIds = ['n1', 'n3'];
const mem = G.sectionMembership(A, mdoc);
eq(mem.geometric, ['n1', 'n2'], 'geometric members inclusive boundary; pinned not geometric');
eq(mem.pinned, ['n2', 'n3', 'n4', 'n5'], 'pinned sorted');
eq(mem.associated, ['n3', 'n4', 'n5'], 'pinned non-geometric associated; n2 pinned+geometric not associated');
eq(mem.projected, ['n3', 'n5'], 'projected = placed associated');
eq(mem.unplacedPinned, ['n4'], 'unplaced pinned listed separately');
eq(mem.members, ['n1', 'n2', 'n3', 'n4', 'n5'], 'members = geometric ∪ pinned');
eq(mem.workspaceMembers, ['n1', 'n2', 'n3', 'n5'], 'workspace members = placed geometric ∪ projected');
ok(mem.records.n4.unplacedPinned && !mem.records.n4.placed, 'n4 unplaced pinned');
ok(!mem.records.n4.geometric && !mem.records.n4.projected, 'unplaced pinned not geometric/projected');
ok(mem.hiddenMemberIds.indexOf('n1') >= 0 && mem.hiddenMemberIds.indexOf('n3') >= 0, 'hidden member ids view-only');
eq(mem.counts.geometric, 2); eq(mem.counts.associated, 3); eq(mem.counts.unplacedPinned, 1); eq(mem.counts.workspaceMembers, 4);
// hidden ids never change membership
const mdocNoHidden = docWith(['n1', 'n2', 'n3', 'n4', 'n5', 'n6'],
  { n1: pos(0, 0, 0.02), n2: pos(1, 0, 0.05), n3: pos(2, 0, 0.050001), n5: pos(3, 0, 0.5), n6: pos(4, 0, 1) }, [A]);
const mem2 = G.sectionMembership(A, mdocNoHidden);
eq(mem2.geometric, mem.geometric, 'hidden does not change geometric');
eq(mem2.members, mem.members, 'hidden does not change members');
// visible false also does not change membership
const Ahidden = JSON.parse(JSON.stringify(A)); Ahidden.visible = false;
eq(G.sectionMembership(Ahidden, mdocNoHidden).geometric, mem.geometric, 'section.visible does not change membership');

// sectionsOfNode classification
const cls3 = G.classifyNode('n3', mdoc);
ok(cls3.sections.length === 1 && cls3.sections[0].associated && cls3.sections[0].projected, 'sectionsOfNode associated');
eq(G.sectionsOfNode('n1', mdoc).length, 1);

/* ---------- intersections ---------- */
const IA = sec('IA', { thickness: 0.2 }); // z=0 half 0.1
const IB = sec('IB', { normal: [0, 1, 0], basisU: [1, 0, 0], basisV: [0, 0, -1], thickness: 0.2 }, ['n3', 'n4']);
const IC = sec('IC', { normal: [1, 0, 0], basisU: [0, 1, 0], basisV: [0, 0, 1], thickness: 0.2 }, ['n4', 'n5']);
const idoc = docWith(
  ['n1', 'n2', 'n3', 'n4', 'n5', 'n6'],
  {
    n1: pos(0, 0, 0),           // geometric in IA, IB, IC -> geometric intersection
    n2: pos(0, 0, 0.05),        // boundary -> geometric in all three too
    n3: pos(0.5, 0.5, 0.05),    // geometric IA only, pinned IB -> associated intersection
    n4: pos(1, 1, 1),           // not geometric, pinned IB + IC -> associated intersection
    n5: pos(2, 2, 2),           // not geometric, pinned IC only -> not intersection
    n6: pos(0.05, 0.05, 0.05)   // boundary geometric in all three -> geometric intersection
  },
  [IA, IB, IC]
);
const interRes = G.analyzeIntersections(idoc);
const geoIds = interRes.geometric.map(function (e) { return e.nodeId; });
const assocIds = interRes.associated.map(function (e) { return e.nodeId; });
eq(geoIds, ['n1', 'n2', 'n6'], 'geometric intersections');
eq(assocIds, ['n3', 'n4'], 'associated intersections');
eq(interRes.byNode.n1.kind, 'geometric');
eq(interRes.byNode.n1.sectionIds, ['IA', 'IB', 'IC']);
eq(interRes.byNode.n3.kind, 'associated');
eq(interRes.byNode.n3.geometricSectionIds, ['IA']);
eq(interRes.byNode.n3.pinnedSectionIds, ['IB']);
eq(interRes.byNode.n4.sectionIds, ['IB', 'IC']);
ok(!interRes.byNode.n5, 'single pinned membership is not an intersection');
eq(interRes.counts, { geometric: 3, associated: 2 });

/* ---------- sectionRelations / external ports ---------- */
const RA = sec('RA', { thickness: 0.2 }, ['n4', 'n5', 'n8']);
const relDoc = docWith(
  ['n1', 'n2', 'n3', 'n4', 'n5', 'n7', 'n8'],
  {
    n1: pos(0, 0, 0),     // geometric
    n2: pos(0.5, 0, 0.05), // geometric
    n3: pos(1, 0, 0.05),   // geometric
    n4: pos(0, 5, 5),      // pinned projected (associated)
    n5: pos(0, 6, 6),      // pinned projected
    n7: pos(9, 9, 9),      // outside placed
    // n8 unplaced pinned
  },
  [RA],
  [
    { id: 'r1', from: 'n1', to: 'n3', type: 'supports', label: 'in' },
    { id: 'r2', from: 'n2', to: 'n4', type: 'causes', label: 'assoc in' },
    { id: 'r3', from: 'n1', to: 'n7', type: 'depends_on', label: 'out' },
    { id: 'r4', from: 'n7', to: 'n2', type: 'references', label: 'in' },
    { id: 'r5', from: 'n3', to: 'n7', type: 'contradicts', label: 'out' },
    { id: 'r6', from: 'n7', to: 'n5', type: 'analogous_to', label: 'in' },
    { id: 'r7', from: 'n7', to: 'n5', type: 'transforms', label: 'in2' },
    { id: 'r8', from: 'n1', to: 'n8', type: 'supports', label: 'to unplaced pinned' },
    { id: 'r9', from: 'n8', to: 'n1', type: 'contains', label: 'from unplaced pinned' },
    { id: 'r10', from: 'n7', to: 'n7', type: 'custom', label: 'both outside' }
  ]
);
const rr = G.sectionRelations(RA, relDoc);
eq(rr.internal.map(function (r) { return r.relationId; }), ['r1', 'r2'], 'internal relations both workspace members');
ok(rr.internal[1].associated && rr.internal[1].associatedIds.indexOf('n4') >= 0, 'internal relation touching pinned marked associated');
ok(!rr.internal.some(function (r) { return r.relationId === 'r3'; }), 'external never internal');
eq(rr.external.map(function (r) { return r.relationId; }), ['r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9'], 'external relations');
const byRel = {};
rr.external.forEach(function (e) { byRel[e.relationId] = e; });
eq(byRel.r3.direction, 'out'); eq(byRel.r3.insideId, 'n1'); eq(byRel.r3.outsideId, 'n7'); eq(byRel.r3.targetId, 'n7');
eq(byRel.r3.targetTitle, 'n7'); ok(byRel.r3.targetPlaced);
eq(byRel.r4.direction, 'in'); eq(byRel.r4.insideId, 'n2'); eq(byRel.r4.outsideId, 'n7');
eq(byRel.r5.direction, 'out'); eq(byRel.r5.insideId, 'n3');
eq(byRel.r8.direction, 'out'); ok(!byRel.r8.targetPlaced, 'unplaced pinned target not placed');
eq(byRel.r9.direction, 'in'); eq(byRel.r9.insideId, 'n1'); ok(!byRel.r9.targetPlaced);
ok(rr.portsByNode.n1, 'ports aggregated n1');
eq(rr.portsByNode.n1.count, 3);
eq(rr.portsByNode.n1.outCount, 2);
eq(rr.portsByNode.n1.inCount, 1);
eq(rr.portsByNode.n2.count, 1);
eq(rr.portsByNode.n5.count, 2);
eq(rr.ports.map(function (p) { return p.nodeId; }), ['n1', 'n2', 'n3', 'n5'], 'port nodes sorted');
eq(rr.counts.internal, 2); eq(rr.counts.external, 7);
const filtered = G.sectionRelations(RA, relDoc, { relationTypes: ['supports'] });
eq(filtered.internal.map(function (r) { return r.relationId; }), ['r1']);
eq(filtered.external.map(function (r) { return r.relationId; }), ['r8']);
const disabled = G.sectionRelations(RA, relDoc, { enabled: false });
eq(disabled.internal.length, 0); eq(disabled.external.length, 0);

/* ---------- computeSectionImpact ---------- */
const SA = sec('SA', { thickness: 0.2 }); // z=0 half 0.1
const SB = sec('SB', { normal: [0, 1, 0], basisU: [1, 0, 0], basisV: [0, 0, -1], thickness: 0.2 }, ['n4']);
const SC = sec('SC', { normal: [1, 0, 0], basisU: [0, 1, 0], basisV: [0, 0, 1], thickness: 0.2 }); // x=0
const before = docWith(
  ['n1', 'n2', 'n3', 'n4', 'n5'],
  {
    n1: pos(0, 0, 0),     // geometric SA & SB & SC -> geometric intersection
    n2: pos(0, 0, 1),     // none (SA no, SB yes? y=0 -> geometric SB! choose [0,1,1]) 
    n3: pos(0, 1, 0),     // geometric SA (z=0) only (SB y=1 no, SC x=0 yes!) 
    n4: pos(0, 0, 3),     // pinned SB, not geometric SB (y=0 yes! geometric SB) 
    n5: pos(5, 5, 5)      // none
  },
  [SA, SB, SC]
);
// Explicit safe positions:
before.spatialMaps[0].nodePositions = {
  n1: pos(0, 0, 0),   // geometric SA, SB, SC
  n2: pos(1, 1, 1),   // none
  n3: pos(0, 1, 0),   // geometric SA and SC (x=0,z=0)
  n4: pos(1, 1, 3),   // pinned SB only -> associated (not intersection)
  n5: pos(5, 5, 5)    // none
};
const after = JSON.parse(JSON.stringify(before));
after.spatialMaps[0].nodePositions = {
  n1: pos(1, 1, 1),   // leaves SA, SB, SC; intersection disappears
  n2: pos(0, 0, 0),   // enters SA, SB, SC -> new geometric intersection
  n3: pos(0, 1, 0),   // unchanged (SA+SC geometric intersection unchanged)
  n4: pos(1, 1, 3),   // pinned unchanged
  n5: pos(0, 0, 0)    // enters SA, SB, SC -> new geometric intersection
};
const impact = G.computeSectionImpact(before, after);
eq(impact.map(function (e) { return e.sectionId; }), ['SA', 'SB', 'SC'], 'changed sections sorted');
const iSA = impact.find(function (e) { return e.sectionId === 'SA'; });
eq(iSA.addedGeometricIds, ['n2', 'n5'], 'SA added geometric sorted');
eq(iSA.removedGeometricIds, ['n1'], 'SA removed geometric');
ok(iSA.pinnedUnchanged, 'pinned unchanged');
eq(iSA.addedAssociatedIds, [], 'no associated change SA');
const interChangesSA = iSA.intersectionChanges.map(function (c) { return c.nodeId + ':' + c.change; });
eq(interChangesSA, ['n1:removed', 'n2:added', 'n5:added'], 'SA intersection changes');
const cN1 = iSA.intersectionChanges[0];
eq(cN1.before.kind, 'geometric'); eq(cN1.after, null);
const iSB = impact.find(function (e) { return e.sectionId === 'SB'; });
eq(iSB.addedGeometricIds, ['n2', 'n5']);
eq(iSB.removedGeometricIds, ['n1']);
eq(iSB.pinnedUnchanged, true);
eq(iSB.before.pinnedIds, ['n4']);
eq(iSB.after.pinnedIds, ['n4']);
const iSC = impact.find(function (e) { return e.sectionId === 'SC'; });
eq(iSC.addedGeometricIds, ['n2', 'n5']);
eq(iSC.removedGeometricIds, ['n1']);
// n3 geometric SA & SC before and after; intersection sectionIds unchanged -> not in changes
ok(!iSC.intersectionChanges.some(function (c) { return c.nodeId === 'n3'; }), 'unchanged intersection omitted');
const sum = G.summarizeSectionImpact(impact);
eq(sum.changedSectionCount, 3);
eq(sum.addedGeometricCount, 6); // 2 per section
eq(sum.removedGeometricCount, 3); // 1 per section
eq(sum.changedGeometricMemberCount, 9);
eq(sum.addedIntersectionCount, 6); // n2,n5 per section
eq(sum.removedIntersectionCount, 3); // n1 per section
eq(sum.intersectionChangeCount, 9);
eq(sum.hasChanges, true);

// deterministic + pure
const impact2 = G.computeSectionImpact(before, after);
eq(JSON.stringify(impact2), JSON.stringify(impact), 'deterministic');
eq(before.spatialMaps[0].nodePositions.n1, pos(0, 0, 0), 'before not mutated');
// same before/after -> []
eq(G.computeSectionImpact(before, JSON.parse(JSON.stringify(before))), [], 'no change -> []');
// no sections -> []
const noSec = docWith(['n1'], { n1: pos(0, 0, 0) }, []);
eq(G.computeSectionImpact(noSec, noSec), [], 'no sections -> []');
// hidden ids do not change impact
const beforeHidden = JSON.parse(JSON.stringify(before));
beforeHidden.layouts[0].hiddenNodeIds = ['n1', 'n2', 'n5'];
const afterHidden = JSON.parse(JSON.stringify(after));
afterHidden.layouts[0].hiddenNodeIds = ['n3', 'n4'];
eq(JSON.stringify(G.computeSectionImpact(beforeHidden, afterHidden)), JSON.stringify(impact), 'hidden does not change sectionImpact');

// type change: geometric intersection -> associated intersection
const TB = sec('TB', { normal: [0, 1, 0], basisU: [1, 0, 0], basisV: [0, 0, -1], thickness: 0.2 }, ['n1']);
const TA = sec('TA', { thickness: 0.2 });
const tBefore = docWith(['n1'], { n1: pos(0, 0, 0) }, [TA, TB]);
const tAfter = docWith(['n1'], { n1: pos(0, 0.5, 0.05) }, [TA, TB]);
eq(G.analyzeIntersections(tBefore).byNode.n1.kind, 'geometric');
eq(G.analyzeIntersections(tAfter).byNode.n1.kind, 'associated');
const tImpact = G.computeSectionImpact(tBefore, tAfter);
const tA = tImpact.find(function (e) { return e.sectionId === 'TA'; });
const tB = tImpact.find(function (e) { return e.sectionId === 'TB'; });
ok(tA && tB, 'type change impacts both sections');
const tc = tA.intersectionChanges.find(function (c) { return c.nodeId === 'n1'; });
eq(tc.change, 'type-changed');
eq(tc.before.kind, 'geometric'); eq(tc.after.kind, 'associated');
eq(tA.addedGeometricIds, []); eq(tA.removedGeometricIds, []);
eq(tB.removedGeometricIds, ['n1'], 'TB loses geometric member');
eq(tB.addedAssociatedIds, ['n1'], 'TB gains associated projection');
ok(tB.pinnedUnchanged, 'pinned stays');

// validateSectionImpact structure
ok(G.validateSectionImpact(impact).ok, 'valid impact structure');
ok(!G.validateSectionImpact({}).ok, 'non-array rejected');
const bad = JSON.parse(JSON.stringify(impact));
bad[0].addedGeometricIds = 'x';
ok(!G.validateSectionImpact(bad).ok, 'bad array field rejected');
const bad2 = JSON.parse(JSON.stringify(impact));
bad2[0].intersectionChanges[0].change = 'weird';
ok(!G.validateSectionImpact(bad2).ok, 'bad change type rejected');

// performance: 100 nodes, 3 sections
const pNodes = [];
const pPos = {};
for (let i = 0; i < 100; i += 1) {
  pNodes.push('p' + i);
  pPos['p' + i] = pos((i % 10) - 5, Math.floor(i / 10) - 5, (i % 3) * 0.04);
}
const pBefore = docWith(pNodes, pPos, [SA, SB, SC]);
const pAfter = JSON.parse(JSON.stringify(pBefore));
pNodes.forEach(function (id, i) { pAfter.spatialMaps[0].nodePositions[id] = pos((i % 10) - 5 + 0.5, Math.floor(i / 10) - 5, 0.5); });
const t0 = Date.now();
const pImpact = G.computeSectionImpact(pBefore, pAfter);
const pMs = Date.now() - t0;
ok(Array.isArray(pImpact), 'impact computed for 100 nodes');
ok(pMs < 2500, 'sectionImpact performance reasonable (' + pMs + 'ms)');

console.log('v4 phase4 section-geometry tests OK (' + checks + ' checks, perf ' + pMs + 'ms)');
