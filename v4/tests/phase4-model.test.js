/*
 * Phase 4 model tests: researchSections validation, CRUD, pinned references,
 * delete cleanup, node position independence, old-doc compatibility, single
 * source of truth (spatialMaps[0].sections stays []).
 */
const assert = require('assert');
const M = require('../web/model.js');
const G = require('../web/section-geometry.js');

let checks = 0;
function ok(cond, msg) { assert.ok(cond, msg); checks += 1; }
function eq(a, b, msg) { assert.deepStrictEqual(a, b, msg); checks += 1; }
function clone(v) { return JSON.parse(JSON.stringify(v)); }

const basePlane = { origin: [0, 0, 0], normal: [0, 0, 1], basisU: [1, 0, 0], basisV: [0, 1, 0], thickness: 0.2, extent: { u: 6, v: 4.4 } };

let doc = M.createEmptyKnowledge(1000);
doc = M.addNode(doc, { id: 'n1', title: '甲', type: 'note' }, 1001).doc;
doc = M.addNode(doc, { id: 'n2', title: '乙', type: 'concept' }, 1002).doc;
doc = M.addNode(doc, { id: 'n3', title: '丙', type: 'theory' }, 1003).doc;
doc = M.setSpatialPosition(doc, 'n1', { x: 0, y: 0, z: 0 }, {}, 1004).doc;
doc = M.setSpatialPosition(doc, 'n2', { x: 1, y: 0, z: 0.5 }, {}, 1005).doc;
doc = M.setSpatialPosition(doc, 'n3', { x: 2, y: 0, z: 0 }, {}, 1006).doc;
ok(M.validateKnowledge(doc).ok, 'base doc valid');

/* ---------- add / validation ---------- */
const addRes = M.addResearchSection(doc, {
  name: '认识论截面',
  plane: basePlane,
  membership: { mode: 'hybrid', pinnedNodeIds: ['n2'] },
  color: '#5b8cff'
}, 2000);
ok(addRes.ok, 'add section ok: ' + addRes.error);
let d1 = addRes.doc;
const s1 = d1.researchSections[0];
ok(s1.id === 'section-001', 'next id section-001 got ' + s1.id);
eq(s1.mapId, 'map-main');
eq(s1.visible, true);
eq(s1.showExternalPorts, true);
eq(s1.showGhostNodes, true);
eq(s1.createdAt, 2000); eq(s1.updatedAt, 2000);
eq(s1.membership, { mode: 'hybrid', pinnedNodeIds: ['n2'] });
eq(s1.plane.origin, [0, 0, 0]);
eq(s1.plane.extent, { u: 6, v: 4.4 });
eq(d1.spatialMaps[0].sections, [], 'spatialMaps[0].sections stays []');
ok(M.validateKnowledge(d1).ok, 'doc with section valid: ' + JSON.stringify(M.validateKnowledge(d1).errors));
// original untouched (pure)
eq(doc.researchSections, [], 'original doc not mutated');

// default fields
const addMin = M.addResearchSection(doc, { name: '最小截面' }, 2001);
ok(addMin.ok, 'add minimal section ok');
const smin = addMin.doc.researchSections[0];
eq(smin.color, '#5b8cff');
eq(smin.plane.normal, [0, 0, 1]);
eq(smin.plane.thickness, 0.1);
eq(smin.membership.pinnedNodeIds, []);
ok(M.validateKnowledge(addMin.doc).ok, 'minimal section valid');

// validation failures
ok(!M.addResearchSection(doc, { name: '' }, 1).ok, 'empty name rejected');
ok(!M.addResearchSection(doc, { name: 'x', plane: Object.assign({}, basePlane, { normal: [0, 0, 2] }) }, 1).ok, 'non-unit normal rejected');
ok(!M.addResearchSection(doc, { name: 'x', plane: Object.assign({}, basePlane, { thickness: 0 }) }, 1).ok, 'thickness 0 rejected');
ok(!M.addResearchSection(doc, { name: 'x', plane: Object.assign({}, basePlane, { basisU: [0, 1, 0], basisV: [1, 0, 0] }) }, 1).ok, 'left-handed rejected');
ok(!M.addResearchSection(doc, { name: 'x', membership: { mode: 'manual', pinnedNodeIds: [] } }, 1).ok, 'non-hybrid rejected');
ok(!M.addResearchSection(doc, { name: 'x', membership: { mode: 'hybrid', pinnedNodeIds: ['missing'] } }, 1).ok, 'missing pinned node rejected');
ok(!M.addResearchSection(doc, { name: 'x', membership: { mode: 'hybrid', pinnedNodeIds: ['n1', 'n1'] } }, 1).ok, 'duplicate pinned rejected');
ok(!M.addResearchSection(doc, { name: 'x', color: 'red' }, 1).ok, 'bad color rejected');
ok(!M.addResearchSection(doc, { name: 'x', mapId: 'map-x' }, 1).ok, 'missing mapId rejected');
ok(!M.addResearchSection(d1, { id: 'section-001', name: 'dup' }, 1).ok, 'duplicate id rejected');
ok(!M.addResearchSection(doc, { name: 'x', visible: 'yes' }, 1).ok, 'visible non-bool rejected');

/* ---------- update plane: no node moves, pinned not promoted ---------- */
const positionsBefore = clone(d1.spatialMaps[0].nodePositions);
const layoutBefore = clone(d1.layouts);
const nodesBefore = clone(d1.nodes);
const relationsBefore = clone(d1.relations);
const pinBefore = clone(s1.membership.pinnedNodeIds);
const updPlane = M.updateResearchSection(d1, s1.id, { plane: { origin: [0, 0, 10] }, name: '改名的截面', color: '#4cc9f0' }, 3000);
ok(updPlane.ok, 'update section ok: ' + updPlane.error);
const d2 = updPlane.doc;
const s2 = d2.researchSections[0];
eq(s2.plane.origin, [0, 0, 10]);
eq(s2.plane.normal, [0, 0, 1], 'partial plane merge keeps normal');
eq(s2.name, '改名的截面');
eq(s2.color, '#4cc9f0');
eq(s2.createdAt, 2000, 'createdAt kept');
eq(s2.updatedAt, 3000);
eq(d2.spatialMaps[0].nodePositions, positionsBefore, 'section plane edit never moves node 3D positions');
eq(d2.layouts, layoutBefore, 'section edit never changes 2D layout');
eq(d2.nodes, nodesBefore, 'section edit never changes nodes');
eq(d2.relations, relationsBefore, 'section edit never changes relations');
eq(s2.membership.pinnedNodeIds, pinBefore, 'pinned not changed');
eq(d2.spatialMaps[0].sections, [], 'sections stays []');
ok(M.validateKnowledge(d2).ok, 'updated doc valid');
// pinned node n2 is now far from plane but stays pinned; not geometric, not moved
ok(!G.isGeometricMember({ x: 1, y: 0, z: 0.5 }, s2), 'n2 not geometric after plane move');
ok(G.sectionMembership(s2, d2).pinned.indexOf('n2') >= 0, 'n2 still pinned');
eq(d2.spatialMaps[0].nodePositions.n2.z, 0.5, 'pinned node position unchanged');
// invalid updates rejected
ok(!M.updateResearchSection(d1, s1.id, { plane: { thickness: -1 } }, 1).ok, 'invalid thickness update rejected');
ok(!M.updateResearchSection(d1, s1.id, { pinnedNodeIds: ['missing'] }, 1).ok, 'invalid pinned update rejected');
ok(!M.updateResearchSection(d1, 'section-999', { name: 'x' }, 1).ok, 'missing section update rejected');

/* ---------- pinned operations ---------- */
const pinRes = M.pinNodeToSection(d1, s1.id, 'n3', 4000);
ok(pinRes.ok, 'pin node ok');
eq(pinRes.doc.researchSections[0].membership.pinnedNodeIds, ['n2', 'n3']);
eq(pinRes.doc.spatialMaps[0].nodePositions, positionsBefore, 'pin never moves nodes');
const pinAgain = M.pinNodeToSection(pinRes.doc, s1.id, 'n3', 4001);
ok(pinAgain.ok);
eq(pinAgain.doc.researchSections[0].membership.pinnedNodeIds, ['n2', 'n3'], 'pin idempotent no duplicate');
const unpin = M.unpinNodeFromSection(pinRes.doc, s1.id, 'n2', 4002);
ok(unpin.ok);
eq(unpin.doc.researchSections[0].membership.pinnedNodeIds, ['n3']);
ok(M.unpinNodeFromSection(unpin.doc, s1.id, 'n2', 4003).ok, 'unpin absent is ok');
ok(!M.pinNodeToSection(d1, s1.id, 'missing', 1).ok, 'pin missing node rejected');
const setPinned = M.setSectionPinned(d1, s1.id, ['n1', 'n2', 'n3'], 4004);
ok(setPinned.ok);
eq(setPinned.doc.researchSections[0].membership.pinnedNodeIds, ['n1', 'n2', 'n3']);
ok(!M.setSectionPinned(d1, s1.id, ['n1', 'n1'], 1).ok, 'set pinned duplicates rejected');

/* ---------- visibility ---------- */
const hiddenRes = M.setSectionVisible(d1, s1.id, false, 5000);
ok(hiddenRes.ok);
eq(hiddenRes.doc.researchSections[0].visible, false);
ok(M.validateKnowledge(hiddenRes.doc).ok);
eq(hiddenRes.doc.spatialMaps[0].nodePositions, positionsBefore, 'visibility never moves nodes');

/* ---------- node delete cleans pinned; snapshot restores ---------- */
const beforeDelete = setPinned.doc; // n1,n2,n3 pinned
const delNode = M.deleteNode(beforeDelete, 'n2', 6000);
ok(delNode.ok, 'delete node ok');
eq(delNode.doc.researchSections[0].membership.pinnedNodeIds, ['n1', 'n3'], 'deleted node cleaned from pinned');
eq(delNode.doc.spatialMaps[0].nodePositions.n2, undefined, 'deleted node position removed');
ok(M.validateKnowledge(delNode.doc).ok, 'doc valid after node delete');
// undo restores via old snapshot (history stores whole doc)
eq(beforeDelete.researchSections[0].membership.pinnedNodeIds, ['n1', 'n2', 'n3'], 'snapshot still has pinned for undo');
eq(beforeDelete.nodes.length, 3, 'snapshot still has node');

/* ---------- delete section: nodes/positions/relations untouched ---------- */
const dWithRel = M.addRelation(d1, { from: 'n1', to: 'n2', type: 'supports', label: 'r' }, 7000).doc;
const delSec = M.deleteResearchSection(dWithRel, s1.id, 7001);
ok(delSec.ok, 'delete section ok');
eq(delSec.doc.researchSections, []);
eq(delSec.doc.nodes, dWithRel.nodes, 'section delete keeps nodes');
eq(delSec.doc.spatialMaps[0].nodePositions, dWithRel.spatialMaps[0].nodePositions, 'section delete keeps 3D positions');
eq(delSec.doc.relations, dWithRel.relations, 'section delete keeps relations');
eq(delSec.doc.layouts, dWithRel.layouts, 'section delete keeps 2D layout');
eq(delSec.doc.spatialMaps[0].sections, []);
ok(M.validateKnowledge(delSec.doc).ok);
ok(!M.deleteResearchSection(d1, 'section-999', 1).ok, 'delete missing section rejected');

/* ---------- validation rejects duplicate / bad refs / dual source ---------- */
const dup = clone(d1);
dup.researchSections.push(clone(dup.researchSections[0]));
ok(!M.validateKnowledge(dup).ok, 'duplicate section id rejected');
const badPin = clone(d1);
badPin.researchSections[0].membership.pinnedNodeIds = ['missing'];
ok(!M.validateKnowledge(badPin).ok, 'pinned missing node rejected in validation');
const dupPin = clone(d1);
dupPin.researchSections[0].membership.pinnedNodeIds = ['n1', 'n1'];
ok(!M.validateKnowledge(dupPin).ok, 'pinned duplicate rejected in validation');
const badMap = clone(d1);
badMap.researchSections[0].mapId = 'map-x';
ok(!M.validateKnowledge(badMap).ok, 'mapId missing rejected in validation');
const dual = clone(d1);
dual.spatialMaps[0].sections = [clone(dual.researchSections[0])];
ok(!M.validateKnowledge(dual).ok, 'non-empty spatialMaps[0].sections rejected (single source)');
const badPlane = clone(d1);
badPlane.researchSections[0].plane.normal = [0, 0, 2];
ok(!M.validateKnowledge(badPlane).ok, 'bad plane rejected in validation');
const badColor = clone(d1);
badColor.researchSections[0].color = 'blue';
ok(!M.validateKnowledge(badColor).ok, 'bad color rejected in validation');

/* ---------- old docs compatibility ---------- */
const oldDoc = clone(doc);
delete oldDoc.researchSections;
delete oldDoc.spatialMaps;
ok(M.validateKnowledge(oldDoc).ok, 'old Phase 1/2 doc without researchSections/spatialMaps valid');
const oldRes = M.addResearchSection(oldDoc, { name: '旧文档截面' }, 8000);
ok(oldRes.ok, 'add section on old doc ensures default spatialMap');
eq(oldRes.doc.spatialMaps[0].id, 'map-main');
eq(oldRes.doc.researchSections.length, 1);
ok(M.validateKnowledge(oldRes.doc).ok, 'old doc + section valid');
const phase3Doc = clone(doc);
phase3Doc.researchSections = [];
ok(M.validateKnowledge(phase3Doc).ok, 'Phase 3 doc with empty researchSections valid');

/* ---------- mapParentId etc untouched ---------- */
const parentDoc = M.addNode(doc, { id: 'n4', title: '子', mapParentId: 'n1' }, 9000).doc;
const withSec = M.addResearchSection(parentDoc, { name: 's', plane: basePlane }, 9001).doc;
const upd = M.updateResearchSection(withSec, withSec.researchSections[0].id, { plane: { origin: [1, 2, 3] } }, 9002).doc;
eq(upd.nodes.find(function (n) { return n.id === 'n4'; }).mapParentId, 'n1', 'mapParentId untouched');
eq(upd.layouts, withSec.layouts, '2D layout untouched');
eq(upd.spatialMaps[0].nodePositions, withSec.spatialMaps[0].nodePositions, '3D positions untouched');

console.log('v4 phase4 model tests OK (' + checks + ' checks)');
