#!/usr/bin/env node
'use strict';
/* v4 Phase 3 — SpatialMap model: defaults, validation, positions, lock/mode, delete cleanup, 2D independence, backward compatibility. */
const assert = require('assert');
const M = require('../web/model.js');
const NOW = 1766707200000;

function makeDoc() {
  let d = M.createEmptyKnowledge(NOW);
  d = M.addNode(d, { id: 'n-001', title: '根', type: 'concept' }, NOW + 1).doc;
  d = M.addNode(d, { id: 'n-002', title: '子', type: 'theory', mapParentId: 'n-001' }, NOW + 2).doc;
  d = M.addNode(d, { id: 'n-003', title: '孤立', type: 'note' }, NOW + 3).doc;
  d = M.addRelation(d, { id: 'rel-001', from: 'n-001', to: 'n-003', type: 'supports' }, NOW + 4).doc;
  return d;
}

/* ---- default SpatialMap on new empty doc ---- */
const empty = M.createEmptyKnowledge(NOW);
assert.strictEqual(Array.isArray(empty.spatialMaps), true);
assert.strictEqual(empty.spatialMaps.length, 1);
assert.deepStrictEqual(empty.spatialMaps[0], {
  id: 'map-main', name: 'Knowledge Universe', coordinateSystem: 'cartesian3',
  nodePositions: {}, sections: [], camera: {}
});
assert.strictEqual(M.validateKnowledge(empty).ok, true, 'empty doc with default spatial map validates');
assert.strictEqual(M.DEFAULT_SPATIAL_MAP_ID, 'map-main');
assert.strictEqual(M.SPATIAL_COORDINATE_SYSTEM, 'cartesian3');

/* ---- old Phase 1/2 docs: no spatialMaps or [] remain valid and untouched ---- */
const oldNo = M.clone(makeDoc());
delete oldNo.spatialMaps;
assert.strictEqual(M.validateKnowledge(oldNo).ok, true, 'old doc without spatialMaps validates');
assert.strictEqual(M.spatialMapOf(oldNo), null);
const ensured = M.ensureSpatialMap(oldNo);
assert.strictEqual(ensured.spatialMaps.length, 1);
assert.strictEqual(ensured.spatialMaps[0].id, 'map-main');
assert.strictEqual(oldNo.spatialMaps, undefined, 'ensureSpatialMap does not mutate input');
assert.strictEqual(M.validateKnowledge(ensured).ok, true);

const oldEmpty = M.clone(oldNo);
oldEmpty.spatialMaps = [];
assert.strictEqual(M.validateKnowledge(oldEmpty).ok, true, 'old doc with empty spatialMaps validates');
assert.strictEqual(M.ensureSpatialMap(oldEmpty).spatialMaps.length, 1);

/* ---- validation rejects malformed spatialMaps ---- */
function bad(mutator, label) {
  const d = makeDoc();
  mutator(d);
  const v = M.validateKnowledge(d);
  assert.strictEqual(v.ok, false, 'should reject: ' + label);
  return v;
}
bad((d) => { d.spatialMaps = 'x'; }, 'spatialMaps non-array');
bad((d) => { d.spatialMaps.push(M.createDefaultSpatialMap()); }, 'duplicate map id');
bad((d) => { d.spatialMaps[0].coordinateSystem = 'polar'; }, 'bad coordinateSystem');
bad((d) => { d.spatialMaps[0].nodePositions = []; }, 'nodePositions array');
bad((d) => { d.spatialMaps[0].sections = {}; }, 'sections non-array');
bad((d) => { d.spatialMaps[0].camera = []; }, 'camera non-object');
bad((d) => { d.spatialMaps[0].nodePositions['n-999'] = { x: 1, y: 2, z: 3, mode: 'auto', locked: false, status: 'placed' }; }, 'orphan position');
bad((d) => { d.spatialMaps[0].nodePositions['n-001'] = { x: 1, y: 2, z: 3, mode: 'auto', locked: false, status: 'bogus' }; }, 'unknown status');
bad((d) => { d.spatialMaps[0].nodePositions['n-001'] = { x: 1, y: 2, z: 3, mode: 'robot', locked: false, status: 'placed' }; }, 'unknown mode');
bad((d) => { d.spatialMaps[0].nodePositions['n-001'] = { x: 1, y: 2, z: 3, mode: 'auto', locked: 'no', status: 'placed' }; }, 'locked wrong type');
bad((d) => { d.spatialMaps[0].nodePositions['n-001'] = { x: 1, y: 2, z: Infinity, mode: 'auto', locked: false, status: 'placed' }; }, 'non-finite coord');
bad((d) => { d.spatialMaps[0].nodePositions['n-001'] = { x: 1, y: 2, mode: 'auto', locked: false, status: 'placed' }; }, 'missing z');
bad((d) => { d.spatialMaps[0].nodePositions['n-001'] = { x: 1, y: 2, z: 3, locked: false, status: 'placed' }; }, 'missing mode on placed');
bad((d) => { d.spatialMaps[0].nodePositions['n-001'] = { x: 1, y: 2, z: 3, mode: 'auto', status: 'placed' }; }, 'missing locked on placed');
bad((d) => { d.spatialMaps[0].nodePositions['n-001'] = { x: 1, y: 2, z: 3, mode: 'auto', locked: true, status: 'placed' }; }, 'locked true but status placed');
bad((d) => { d.spatialMaps[0].nodePositions['n-001'] = { x: 1, y: 2, z: 3, mode: 'auto', locked: false, status: 'locked' }; }, 'status locked but locked false');
bad((d) => { d.spatialMaps[0].nodePositions['n-001'] = { mode: 'auto', locked: true, status: 'unplaced' }; }, 'locked unplaced');
bad((d) => { d.spatialMaps[0].nodePositions['n-001'] = { x: 1, status: 'unplaced' }; }, 'partial coords on unplaced');

/* unplaced entry with no coords is valid */
const unplacedDoc = makeDoc();
unplacedDoc.spatialMaps[0].nodePositions['n-001'] = { status: 'unplaced' };
assert.strictEqual(M.validateKnowledge(unplacedDoc).ok, true, '{status:"unplaced"} valid');
assert.strictEqual(M.getSpatialPosition(unplacedDoc, 'n-001'), null, 'unplaced returns null');
assert.strictEqual(M.spatialPositionStatus(unplacedDoc, 'n-001'), 'unplaced');

/* ---- position set / mode / lock ---- */
let doc = makeDoc();
assert.strictEqual(M.getSpatialPosition(doc, 'n-001'), null);
assert.strictEqual(M.spatialPositionStatus(doc, 'n-001'), 'unplaced');
const before2d = M.clone(doc.layouts);
const beforeNodes = M.clone(doc.nodes);
const beforeRels = M.clone(doc.relations);

let r = M.setSpatialPosition(doc, 'n-001', { x: 1.5, y: -2, z: 3 }, null, NOW + 10);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
assert.deepStrictEqual(M.getSpatialPosition(doc, 'n-001'), { x: 1.5, y: -2, z: 3, mode: 'manual', locked: false, status: 'placed' });
assert.strictEqual(M.validateKnowledge(doc).ok, true);
assert.deepStrictEqual(doc.layouts, before2d, '3D position does not change 2D layouts');
assert.deepStrictEqual(doc.nodes, beforeNodes, '3D position does not change nodes');
assert.deepStrictEqual(doc.relations, beforeRels, '3D position does not change relations');

assert.strictEqual(M.setSpatialPosition(doc, 'n-001', { x: NaN, y: 0, z: 0 }).ok, false, 'non-finite rejected');
assert.strictEqual(M.setSpatialPosition(doc, 'n-001', { x: 0, y: 0 }).ok, false, 'missing coord rejected');
assert.strictEqual(M.setSpatialPosition(doc, 'missing', { x: 0, y: 0, z: 0 }).ok, false, 'missing node rejected');

/* locking keeps mode, prevents edit, unlock restores */
r = M.setSpatialLocked(doc, 'n-001', true, NOW + 11);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
assert.deepStrictEqual(M.getSpatialPosition(doc, 'n-001'), { x: 1.5, y: -2, z: 3, mode: 'manual', locked: true, status: 'locked' });
assert.strictEqual(M.setSpatialPosition(doc, 'n-001', { x: 9, y: 9, z: 9 }).ok, false, 'locked node cannot be edited');
assert.strictEqual(M.setSpatialLocked(doc, 'n-001', 'yes').ok, false, 'locked must be boolean');
r = M.setSpatialLocked(doc, 'n-001', false, NOW + 12);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
assert.deepStrictEqual(M.getSpatialPosition(doc, 'n-001'), { x: 1.5, y: -2, z: 3, mode: 'manual', locked: false, status: 'placed' }, 'unlock preserves mode and coords');
r = M.setSpatialPosition(doc, 'n-001', { x: 4, y: 5, z: 6 }, null, NOW + 13);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
assert.strictEqual(M.getSpatialPosition(doc, 'n-001').x, 4);

/* mode change without moving */
r = M.setSpatialMode(doc, 'n-001', 'auto', NOW + 14);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
assert.deepStrictEqual(M.getSpatialPosition(doc, 'n-001'), { x: 4, y: 5, z: 6, mode: 'auto', locked: false, status: 'placed' });
assert.strictEqual(M.setSpatialMode(doc, 'n-001', 'robot').ok, false);
assert.strictEqual(M.setSpatialMode(doc, 'n-002', 'auto').ok, false, 'unplaced mode change rejected');

/* unplaced node cannot be locked */
assert.strictEqual(M.setSpatialLocked(doc, 'n-002', true).ok, false, 'cannot lock unplaced node');

/* lock auto-mode node keeps auto */
r = M.setSpatialLocked(doc, 'n-001', true, NOW + 15);
doc = r.doc;
assert.strictEqual(M.getSpatialPosition(doc, 'n-001').mode, 'auto');
assert.strictEqual(M.getSpatialPosition(doc, 'n-001').status, 'locked');

/* ---- 2D changes do not change SpatialMap ---- */
const beforeSpatial = M.clone(doc.spatialMaps);
let d2 = M.setNodePosition(doc, 'n-002', 500, 600).doc;
assert.deepStrictEqual(d2.spatialMaps, beforeSpatial, '2D position change leaves 3D untouched');
d2 = M.hideNodes(doc, ['n-002']).doc;
assert.deepStrictEqual(d2.spatialMaps, beforeSpatial, '2D hide leaves 3D untouched');
d2 = M.showNodes(d2, ['n-002']).doc;

/* ---- delete node cleans SpatialMap positions; snapshot restores (undo) ---- */
const beforeDelete = M.clone(doc);
r = M.deleteNode(doc, 'n-001', NOW + 20);
assert.strictEqual(r.ok, true, r.error);
const afterDelete = r.doc;
assert.strictEqual(Object.prototype.hasOwnProperty.call(afterDelete.spatialMaps[0].nodePositions, 'n-001'), false, 'deleted node position removed');
assert.strictEqual(M.validateKnowledge(afterDelete).ok, true, 'doc validates after deleting node with 3D position');
assert.strictEqual(M.getSpatialPosition(beforeDelete, 'n-001').x, 4, 'pre-delete snapshot still restores position (undo)');

/* deleting a node without a 3D position keeps others */
r = M.deleteNode(doc, 'n-002', NOW + 21);
assert.strictEqual(r.ok, true, r.error);
assert.ok(M.getSpatialPosition(r.doc, 'n-001'), 'other positions preserved');

/* old doc can receive a 3D position: default map added on write */
let oldDoc = makeDoc();
delete oldDoc.spatialMaps;
r = M.setSpatialPosition(oldDoc, 'n-001', { x: 1, y: 2, z: 3 }, null, NOW + 30);
assert.strictEqual(r.ok, true, r.error);
assert.strictEqual(oldDoc.spatialMaps, undefined, 'input old doc not mutated');
assert.strictEqual(r.doc.spatialMaps.length, 1);
assert.strictEqual(M.validateKnowledge(r.doc).ok, true);

/* setSpatialPosition accepts (doc,id,coords,opts,now) with mode auto for engine/test helpers */
r = M.setSpatialPosition(makeDoc(), 'n-003', { x: -1, y: 0, z: 2 }, { mode: 'auto' }, NOW + 31);
assert.strictEqual(r.ok, true, r.error);
assert.strictEqual(M.getSpatialPosition(r.doc, 'n-003').mode, 'auto');

console.log('v4 phase3 model tests OK');
