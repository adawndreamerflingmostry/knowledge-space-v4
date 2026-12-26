#!/usr/bin/env node
'use strict';
/*
 * v4 Phase 5A — pure 3D direct-edit helper tests (spatial-edit.js) plus
 * integration with model.js / section-geometry.js. No DOM / Three.js needed.
 */
const assert = require('assert');
const E = require('../web/spatial-edit.js');
const M = require('../web/model.js');
const G = require('../web/section-geometry.js');

let checks = 0;
function ok(cond, msg) { checks += 1; assert.ok(cond, msg); }
function eq(a, b, msg) { checks += 1; assert.strictEqual(a, b, msg); }
function near(a, b, tol, msg) {
  checks += 1;
  assert.ok(Math.abs(a - b) <= (tol === undefined ? 1e-6 : tol), (msg || 'near') + ': ' + a + ' vs ' + b);
}
function vecNear(a, b, tol, msg) {
  checks += 1;
  for (let i = 0; i < 3; i += 1) {
    assert.ok(Math.abs(a[i] - b[i]) <= (tol === undefined ? 1e-6 : tol), (msg || 'vecNear') + '[' + i + ']: ' + a[i] + ' vs ' + b[i]);
  }
}
function isUnit(v) { return Math.abs(E.vec.len(v) - 1) < 1e-9; }
function isRightHanded(p) {
  return isUnit(p.normal) && isUnit(p.basisU) && isUnit(p.basisV)
    && Math.abs(E.vec.dot(p.normal, p.basisU)) < 1e-9
    && Math.abs(E.vec.dot(p.normal, p.basisV)) < 1e-9
    && Math.abs(E.vec.dot(p.basisU, p.basisV)) < 1e-9
    && Math.abs(E.vec.dot(E.vec.cross(p.basisU, p.basisV), p.normal) - 1) < 1e-9;
}
function planeOf(sec) { return JSON.parse(JSON.stringify(sec.plane)); }

function basePlane(extra) {
  return Object.assign({
    origin: [0, 0, 0], normal: [0, 0, 1], basisU: [1, 0, 0], basisV: [0, 1, 0],
    thickness: 0.2, extent: { u: 6, v: 4.4 }
  }, extra || {});
}

/* ---------------- 1) snapping ---------------- */
eq(E.snapValue(0.37, 0.25), 0.25, 'snap 0.37 -> 0.25');
eq(E.snapValue(0.38, 0.25), 0.5, 'snap 0.38 -> 0.5');
eq(E.snapValue(-0.37, 0.25), -0.25, 'snap negative');
eq(E.snapValue(-0.38, 0.25), -0.5, 'snap negative 2');
eq(E.snapValue(1.26, 0.5), 1.5, 'snap 0.5');
eq(E.snapValue(1.26, 1), 1, 'snap 1');
eq(E.snapValue(1.23456, 0), 1.23456, 'snap off returns value');
eq(E.snapValue(-0, 0.25), 0, 'no negative zero');
eq(Object.is(E.snapValue(-0.01, 0.25), -0), false, 'snapValue avoids -0');
ok(Number.isNaN(E.snapValue(NaN, 0.25)), 'NaN stays NaN');
near(E.snapValue(0.3, 0.1), 0.3, 1e-9, 'float tidy');
eq(E.snapValue(100000, 0.25), 100000, 'large boundary');
eq(E.snapValue(0, 0.25), 0, 'zero');
assert.deepStrictEqual(E.snapVec([0.37, -0.38, 1.26], 0.25), [0.25, -0.5, 1.25]);
eq(E.snapAngleDeg(44, 15), 45, 'angle snap 15');
eq(E.snapAngleDeg(22, 15), 15, 'angle snap 15 low');
eq(E.snapAngleDeg(22, 45), 0, 'angle snap 45');
eq(E.snapAngleDeg(67, 45), 45, 'angle snap 45 low');
eq(E.snapAngleDeg(70, 45), 90, 'angle snap 45 high');
eq(E.snapAngleDeg(33.3, 0), 33.3, 'angle snap off');
near(E.snapAngleRad(Math.PI / 2 + 0.05, 15), Math.PI / 2, 1e-9, 'snapAngleRad 90');
near(E.normalizeAngle(Math.PI * 1.5), -Math.PI / 2, 1e-9, 'normalizeAngle wrap');

/* ---------------- 2) ray / plane intersection ---------------- */
let hit = E.rayPlaneIntersect([0, 0, 5], [0, 0, -1], [0, 0, 1], [0, 0, 1]);
vecNear(hit, [0, 0, 1], 1e-9, 'ray hits z=1 plane');
hit = E.rayPlaneIntersect([1, 2, 3], [1, 0, 0], [4, 0, 0], [1, 0, 0]);
vecNear(hit, [4, 2, 3], 1e-9, 'ray hits x=4 plane');
eq(E.rayPlaneIntersect([0, 0, 5], [1, 0, 0], [0, 0, 1], [0, 0, 1]), null, 'parallel ray -> null');
eq(E.rayPlaneIntersect([0, 0, 5], [0, 0, 1], [0, 0, 1], [0, 0, 1]), null, 'plane behind ray -> null');
eq(E.rayPlaneIntersect([NaN, 0, 0], [0, 0, -1], [0, 0, 0], [0, 0, 1]), null, 'non-finite -> null');
eq(E.rayPlaneIntersect([0, 0, 0], [0, 0, 0], [0, 0, 1], [0, 0, 1]), null, 'zero dir -> null');

/* ---------------- 3) constraint planes ---------------- */
let cp = E.constraintPlane([1, 2, 3], 'xy');
assert.deepStrictEqual(cp.normal, [0, 0, 1]);
assert.deepStrictEqual(cp.origin, [1, 2, 3]);
assert.deepStrictEqual(E.constraintPlane([0, 0, 0], 'xz').normal, [0, 1, 0]);
assert.deepStrictEqual(E.constraintPlane([0, 0, 0], 'yz').normal, [1, 0, 0]);
cp = E.constraintPlane([0, 0, 0], 'view', [0, -2, -2]);
near(cp.normal[1], -Math.SQRT1_2, 1e-9, 'view plane normal normalized y');
near(cp.normal[2], -Math.SQRT1_2, 1e-9, 'view plane normal normalized z');
assert.deepStrictEqual(E.constraintPlane([0, 0, 0], 'view', null).normal, [0, 0, 1], 'view fallback normal');
eq(E.constraintPlane([0, 0, 0], 'bogus'), null, 'unknown constraint -> null');

/* ---------------- 4) plane drag: node XY + snap, keeps Z ---------------- */
let bpd = E.beginPlaneDrag([1, 1, 0.3], 'xy', [0, 0, -1], [1, 1, 5], [0, 0, -1]);
ok(bpd.ok, 'begin plane drag ok');
let upd = E.updatePlaneDrag({
  startAnchor: [1, 1, 0.3], constraint: 'xy', snap: 0.25,
  plane: bpd.plane, startHit: bpd.startHit,
  rayOrigin: [2.37, 3.62, 5], rayDir: [0, 0, -1]
});
ok(upd.ok, 'update plane drag ok');
vecNear(upd.point, [2.25, 3.5, 0.3], 1e-9, 'XY drag snaps x/y and keeps z');
near(upd.delta[2], 0, 1e-9, 'delta z = 0');
upd = E.updatePlaneDrag({
  startAnchor: [1, 1, 0.3], constraint: 'xy', snap: 0,
  plane: bpd.plane, startHit: bpd.startHit,
  rayOrigin: [2.37, 3.62, 5], rayDir: [0, 0, -1]
});
vecNear(upd.point, [2.37, 3.62, 0.3], 1e-9, 'snap off moves freely, z kept');
upd = E.updatePlaneDrag({
  startAnchor: [1, 1, 0.3], constraint: 'xy', snap: 0.5,
  plane: bpd.plane, startHit: bpd.startHit,
  rayOrigin: [-1.26, -1.26, 5], rayDir: [0, 0, -1]
});
vecNear(upd.point, [-1.5, -1.5, 0.3], 1e-9, 'negative snapping on XY');
eq(E.updatePlaneDrag({
  startAnchor: [1, 1, 0.3], constraint: 'xy', snap: 0.25,
  plane: bpd.plane, startHit: bpd.startHit,
  rayOrigin: [0, 0, 5], rayDir: [1, 0, 0]
}).ok, false, 'ray parallel to constraint plane -> rejected');

/* view plane drag: all coordinates snap */
let viewDrag = E.beginPlaneDrag([0, 0, 0], 'view', [0, 0, -1], [0, 0, 5], [0, 0, -1]);
ok(viewDrag.ok, 'view begin ok');
let vupd = E.updatePlaneDrag({
  startAnchor: [0, 0, 0], constraint: 'view', snap: 0.25,
  plane: viewDrag.plane, startHit: viewDrag.startHit,
  rayOrigin: [1.1, -0.6, 5], rayDir: [0, 0, -1]
});
vecNear(vupd.point, [1, -0.5, 0], 1e-9, 'view drag snaps all axes');

/* xz / yz keep their axis */
let xzDrag = E.beginPlaneDrag([0, 0.4, 0], 'xz', [0, 0, -1], [0, 2, 0], [0, -1, 0]);
ok(xzDrag.ok, 'xz begin');
let xzUpd = E.updatePlaneDrag({
  startAnchor: [0, 0.4, 0], constraint: 'xz', snap: 0.25,
  plane: xzDrag.plane, startHit: xzDrag.startHit,
  rayOrigin: [1.13, 2, 1.62], rayDir: [0, -1, 0]
});
vecNear(xzUpd.point, [1.25, 0.4, 1.5], 1e-9, 'xz keeps y and snaps x/z');

/* ---------------- 5) axis drag: node Shift+Z absolute, section normal offset ---------------- */
let bad = E.beginAxisDrag([0, 0, 0], [0, 0, 1], [0, 0, 5], [0, 0, -1]);
eq(bad.ok, false, 'ray parallel to axis rejected');
let baz = E.beginAxisDrag([1.2, -2.1, 0.3], [0, 0, 1], [1.2, -2.1, 5], [0.5, 0, -1]);
ok(baz.ok, 'begin Z axis drag ok');
near(baz.startS, 4.7, 1e-9, 'axis startS (offset from anchor)');
let az = E.updateAxisDrag({
  startAnchor: [1.2, -2.1, 0.3], axisDir: [0, 0, 1], startS: baz.startS,
  rayOrigin: [1.2, -2.1, 2.0], rayDir: [0.5, 0, -1], snap: 0.25, snapMode: 'absolute'
});
ok(az.ok, 'node Z drag ok');
// delta = 2.0 - 5.0 = -3.0 => 0.3 - 3.0 = -2.7 => snap 0.25 -> -2.75
near(az.point[2], -2.75, 1e-6, 'node Z snapped absolute -2.75');
near(az.point[0], 1.2, 1e-9, 'node Z keeps x');
near(az.point[1], -2.1, 1e-9, 'node Z keeps y');
let azOff = E.updateAxisDrag({
  startAnchor: [1.2, -2.1, 0.3], axisDir: [0, 0, 1], startS: baz.startS,
  rayOrigin: [1.2, -2.1, 2.0], rayDir: [0.5, 0, -1], snap: 0, snapMode: 'absolute'
});
near(azOff.point[2], -2.7, 1e-6, 'node Z snap off exact -2.7');

/* section normal offset: snap the offset, origin moves along normal */
let bn = E.beginAxisDrag([1, 2, 3], [0, 0, 1], [1, 2, 5], [0.5, 0, -1]);
ok(bn.ok, 'section normal begin');
let sn = E.updateAxisDrag({
  startAnchor: [1, 2, 3], axisDir: [0, 0, 1], startS: bn.startS,
  rayOrigin: [1, 2, 5], rayDir: [0.5, 0, -1], snap: 0.25, snapMode: 'offset'
});
ok(sn.ok, 'section normal update');
// ray at z=5 moving to origin z=3: delta = -2? closest point along axis line to ray through (1,2,5) dir -z: s = 2 -> delta 0? axisParam returns s along axis: anchor (1,2,3), point (1,2,5) => s=2. startS=2. delta 0
near(sn.offset, 0, 1e-6, 'normal drag no move -> offset 0');
let sn2 = E.updateAxisDrag({
  startAnchor: [1, 2, 3], axisDir: [0, 0, 1], startS: bn.startS,
  rayOrigin: [1, 2, 4.8], rayDir: [0.5, 0, -1], snap: 0.25, snapMode: 'offset'
});
near(sn2.offset, -0.25, 1e-6, 'normal drag offset -0.25');
vecNear(sn2.point, [1, 2, 2.75], 1e-6, 'normal drag point moves along normal');
let sn3 = E.updateAxisDrag({
  startAnchor: [1, 2, 3], axisDir: [0, 0, 1], startS: bn.startS,
  rayOrigin: [1, 2, 6.0], rayDir: [0.5, 0, -1], snap: 0.5, snapMode: 'offset'
});
near(sn3.offset, 1.0, 1e-6, 'normal drag offset +1.0 snap 0.5');
vecNear(sn3.point, [1, 2, 4], 1e-6, 'normal drag point +1');

/* ---------------- 6) guards ---------------- */
eq(E.canEdit({ readonly: true }).ok, false, 'readonly guard');
eq(E.canEdit({ readonly: false }).ok, true, 'editable guard');
let gd = E.canDragNode({ readonly: false, available: true, tool: 'move-node', position: { x: 0, y: 0, z: 0, locked: false }, hasNode: true });
eq(gd.ok, true, 'node draggable');
gd = E.canDragNode({ readonly: false, available: true, tool: 'move-node', position: { x: 0, y: 0, z: 0, locked: true }, hasNode: true });
eq(gd.ok, false, 'locked node blocked');
eq(gd.error, 'locked');
ok(/已锁定/.test(gd.message), 'locked message');
eq(E.canDragNode({ readonly: true, available: true, tool: 'move-node', position: { x: 0, y: 0, z: 0 }, hasNode: true }).error, 'readonly');
eq(E.canDragNode({ readonly: false, available: false, tool: 'move-node', position: { x: 0, y: 0, z: 0 }, hasNode: true }).error, 'unavailable');
eq(E.canDragNode({ readonly: false, available: true, tool: 'browse', position: { x: 0, y: 0, z: 0 }, hasNode: true }).error, 'wrong-tool');
eq(E.canDragNode({ readonly: false, available: true, tool: 'move-node', position: null, hasNode: true }).error, 'unplaced');
let secObj = { id: 'section-001', plane: basePlane() };
eq(E.canDragSection({ readonly: false, available: true, tool: 'move-section', section: secObj }).ok, true);
eq(E.canDragSection({ readonly: false, available: true, tool: 'rotate-section', section: secObj }).ok, true);
eq(E.canDragSection({ readonly: false, available: true, tool: 'move-node', section: secObj }).error, 'wrong-tool');
eq(E.canDragSection({ readonly: false, available: true, tool: 'move-section', section: null }).error, 'section-not-found');
eq(E.canDragSection({ readonly: true, available: true, tool: 'move-section', section: secObj }).error, 'readonly');
eq(E.canDragSection({ readonly: false, available: true, tool: 'move-section', section: { id: 'x', plane: { origin: [0, 0, 0] } } }).error, 'invalid-plane');

/* ---------------- 7) section plane move ---------------- */
let pl = basePlane();
let mv = E.moveSectionOrigin(pl, [1.25, -2.5, 0.75]);
ok(mv.ok, 'moveSectionOrigin ok');
assert.deepStrictEqual(mv.plane.origin, [1.25, -2.5, 0.75]);
assert.deepStrictEqual(mv.plane.normal, pl.normal, 'normal unchanged');
assert.deepStrictEqual(mv.plane.basisU, pl.basisU, 'basisU unchanged');
assert.deepStrictEqual(mv.plane.basisV, pl.basisV, 'basisV unchanged');
eq(mv.plane.thickness, 0.2, 'thickness unchanged');
assert.deepStrictEqual(mv.plane.extent, { u: 6, v: 4.4 }, 'extent unchanged');
assert.deepStrictEqual(pl.origin, [0, 0, 0], 'original plane not mutated');
eq(E.moveSectionOrigin(pl, [NaN, 0, 0]).ok, false, 'non-finite origin rejected');
eq(E.moveSectionOrigin({}, [0, 0, 0]).ok, false, 'invalid plane rejected');
let tr = E.translateSectionPlane(pl, [0, 0, 1.5]);
assert.deepStrictEqual(tr.plane.origin, [0, 0, 1.5]);
ok(isRightHanded(tr.plane), 'translated plane keeps right-handed basis');

/* ---------------- 8) section plane rotation ---------------- */
// roll around normal (Z) by 90°: U -> V, V -> -U, N stays Z
let roll = E.rotateSectionPlane(pl, 'normal', Math.PI / 2);
ok(roll.ok, 'roll ok');
ok(isRightHanded(roll.plane), 'roll right-handed');
vecNear(roll.plane.normal, [0, 0, 1], 1e-9, 'roll keeps normal');
vecNear(roll.plane.basisU, [0, 1, 0], 1e-9, 'roll rotates U to Y');
vecNear(roll.plane.basisV, [-1, 0, 0], 1e-9, 'roll rotates V to -X');
assert.deepStrictEqual(roll.plane.origin, [0, 0, 0], 'roll keeps origin');
eq(roll.plane.thickness, 0.2, 'roll keeps thickness');
assert.deepStrictEqual(roll.plane.extent, { u: 6, v: 4.4 }, 'roll keeps extent');
assert.deepStrictEqual(pl.basisU, [1, 0, 0], 'original plane not mutated by rotate');

// tilt around U (X) by 45°: U stays X; N tilts toward -Y? Rodrigues: rotate (0,0,1) around x by +45 => (0,-sin,cos)
let tiltU = E.rotateSectionPlane(pl, 'u', Math.PI / 4);
ok(tiltU.ok, 'tilt around U ok');
ok(isRightHanded(tiltU.plane), 'tilt U right-handed');
vecNear(tiltU.plane.basisU, [1, 0, 0], 1e-9, 'tilt U keeps U axis');
near(tiltU.plane.normal[0], 0, 1e-9, 'tilt U normal x=0');
near(tiltU.plane.normal[1], -Math.SQRT1_2, 1e-9, 'tilt U normal y');
near(tiltU.plane.normal[2], Math.SQRT1_2, 1e-9, 'tilt U normal z');
assert.deepStrictEqual(tiltU.plane.origin, [0, 0, 0]);

// tilt around V (Y) by 90°: V stays Y; N -> X
let tiltV = E.rotateSectionPlane(pl, 'v', Math.PI / 2);
ok(tiltV.ok, 'tilt around V ok');
ok(isRightHanded(tiltV.plane), 'tilt V right-handed');
vecNear(tiltV.plane.basisV, [0, 1, 0], 1e-9, 'tilt V keeps V axis');
vecNear(tiltV.plane.normal, [1, 0, 0], 1e-9, 'tilt V normal to X');
vecNear(tiltV.plane.basisU, [0, 0, -1], 1e-9, 'tilt V rotates U to -Z');

// compose rotations: still right-handed/unit
let comp = E.rotateSectionPlane(tiltU.plane, 'v', Math.PI / 3);
ok(comp.ok && isRightHanded(comp.plane), 'composed rotation stays right-handed');
let comp2 = E.rotateSectionPlane(comp.plane, 'normal', -Math.PI / 5);
ok(comp2.ok && isRightHanded(comp2.plane), 'roll after tilt stays right-handed');

// 0 angle is identity-ish
let zero = E.rotateSectionPlane(pl, 'normal', 0);
ok(zero.ok, 'zero rotation ok');
vecNear(zero.plane.normal, pl.normal, 1e-9);
vecNear(zero.plane.basisU, pl.basisU, 1e-9);
vecNear(zero.plane.basisV, pl.basisV, 1e-9);

// rejection: bad axis name / non-finite / out of range / degenerate plane
eq(E.rotateSectionPlane(pl, 'x', 1).ok, false, 'bad axisName rejected');
eq(E.rotateSectionPlane(pl, 'normal', NaN).ok, false, 'NaN angle rejected');
eq(E.rotateSectionPlane(pl, 'normal', Infinity).ok, false, 'Infinity angle rejected');
eq(E.rotateSectionPlane(pl, 'normal', Math.PI * 3).ok, false, 'angle > 2π rejected');
eq(E.rotateSectionPlane({ origin: [0, 0, 0], normal: [0, 0, 0], basisU: [1, 0, 0], basisV: [0, 1, 0] }, 'normal', 1).ok, false, 'zero normal rejected');
eq(E.rotateSectionPlane({ origin: [0, 0, 0], normal: [0, 0, 1], basisU: [0, 0, 0], basisV: [0, 1, 0] }, 'normal', 1).ok, false, 'zero basisU rejected');
ok(E.orthonormalizeBasis([0, 0, 0], [1, 0, 0]) === null, 'orthonormalize zero normal -> null');
let ortho = E.orthonormalizeBasis([1, 1, 0], [1, 0, 0]);
ok(ortho && isUnit(ortho.normal) && isUnit(ortho.basisU) && isUnit(ortho.basisV), 'orthonormalize produces unit basis');
ok(Math.abs(E.vec.dot(E.vec.cross(ortho.basisU, ortho.basisV), ortho.normal) - 1) < 1e-9, 'orthonormalize right-handed');

/* ---------------- 9) ring angle from ray ---------------- */
let ang = E.ringAngleFromRay([0, 0, 0], [0, 0, 1], [1, 0, 0], [0, 0, 5], [0, 0, -1]);
near(ang, 0, 1e-9, 'ring angle at +X = 0');
ang = E.ringAngleFromRay([0, 0, 0], [0, 0, 1], [1, 0, 0], [0, 1, 5], [0, 0, -1]);
near(ang, Math.PI / 2, 1e-9, 'ring angle at +Y = 90deg');
ang = E.ringAngleFromRay([0, 0, 0], [0, 0, 1], [1, 0, 0], [-1, 0, 5], [0, 0, -1]);
near(Math.abs(ang), Math.PI, 1e-9, 'ring angle at -X = ±180');
eq(E.ringAngleFromRay([0, 0, 0], [0, 0, 1], [1, 0, 0], [0, 0, 5], [1, 0, 0]), null, 'ray parallel to ring plane -> null');
eq(E.ringAngleFromRay([0, 0, 0], [0, 0, 1], [0, 0, 1], [0, 1, 5], [0, 0, -1]), null, 'ref parallel to axis -> null');
// consistency with rotateSectionPlane: angle 45° from U toward V
let ang45 = E.ringAngleFromRay([0, 0, 0], [0, 0, 1], [1, 0, 0], [Math.SQRT1_2, Math.SQRT1_2, 5], [0, 0, -1]);
near(ang45, Math.PI / 4, 1e-9, 'ring angle 45deg');

/* ---------------- 10) handles ---------------- */
let hs = E.sectionHandles({ id: 's', plane: pl }, { radius: 1.5, arrowLen: 1.8 });
eq(hs.length, 5, '5 section handles');
let byId = {};
hs.forEach(function (h) { byId[h.id] = h; });
vecNear(byId['section-move-center'].position, [0, 0, 0], 1e-9);
vecNear(byId['section-move-normal'].position, [0, 0, 1.8], 1e-9, 'normal arrow tip');
vecNear(byId['section-rotate-normal'].position, [1.5, 0, 0], 1e-9, 'roll handle pick point on ring');
vecNear(byId['section-rotate-u'].position, [0, 1.5, 0], 1e-9, 'tilt U handle pick point');
vecNear(byId['section-rotate-v'].position, [0, 0, 1.5], 1e-9, 'tilt V handle pick point');
hs.forEach(function (h) {
  if (h.kind !== 'rotate') return;
  // pick point must be at ring radius from center and orthogonal to rotation axis
  near(E.vec.len(E.vec.sub(h.position, h.center)), 1.5, 1e-9, 'ring pick point radius');
  near(E.vec.dot(E.vec.sub(h.position, h.center), h.axis), 0, 1e-9, 'ring pick point perpendicular to axis');
});
assert.deepStrictEqual(E.sectionHandles({}, {}), [], 'invalid section -> no handles');
// handles follow rotated plane
let hs2 = E.sectionHandles({ plane: roll.plane }, { radius: 1.5, arrowLen: 1.8 });
vecNear(hs2.find(function (h) { return h.id === 'section-rotate-normal'; }).position, [0, 1.5, 0], 1e-9, 'roll handle follows rotated U');

/* ---------------- 11) drag transaction ---------------- */
function txDoc() {
  const T = 1766707200000;
  let d = M.createEmptyKnowledge(T);
  ['n1', 'n2', 'n3', 'n4'].forEach(function (id, i) {
    d.nodes.push({
      id, type: 'note', title: '节点' + id, content: 'c', contentFormat: 'markdown',
      mapParentId: i === 0 ? null : 'n1', mapOrder: i,
      metadata: { tags: [], custom: {}, nodeColor: null, emphasis: false },
      createdAt: T + i, updatedAt: T + i
    });
    d.layouts[0].nodes[id] = { x: 100 * i, y: 50 * i };
  });
  d.relations.push({ id: 'r1', from: 'n1', to: 'n2', type: 'supports', layer: 'logic', label: '', note: '', evidence: [], style: {}, spaceIds: [], createdAt: T, updatedAt: T });
  let cur = d;
  [['n1', 0, 0, 0.05], ['n2', 2, 0, 0.05], ['n3', 5, 5, 3], ['n4', -3, 1, 2]].forEach(function (p, i) {
    cur = M.setSpatialPosition(cur, p[0], { x: p[1], y: p[2], z: p[3] }, { mode: 'auto' }, T + 10 + i).doc;
  });
  cur = M.addResearchSection(cur, {
    name: 'XY 截面', color: '#5b8cff',
    plane: basePlane({ origin: [0, 0, 0], thickness: 0.2 }),
    membership: { mode: 'hybrid', pinnedNodeIds: ['n3'] }
  }, T + 50).doc;
  cur = M.addResearchSection(cur, {
    name: 'XZ 截面', color: '#4cc9f0',
    plane: basePlane({ origin: [0, 0, 0], normal: [0, 1, 0], basisU: [1, 0, 0], basisV: [0, 0, -1], thickness: 0.2 }),
    membership: { mode: 'hybrid', pinnedNodeIds: [] }
  }, T + 60).doc;
  return cur;
}
let doc0 = txDoc();
ok(M.validateKnowledge(doc0).ok, 'txDoc validates: ' + JSON.stringify(M.validateKnowledge(doc0).errors));
let secA = doc0.researchSections[0];
let secB = doc0.researchSections[1];
let posBefore = JSON.stringify(doc0.spatialMaps[0].nodePositions);
let layoutBefore = JSON.stringify(doc0.layouts);
let relBefore = JSON.stringify(doc0.relations);
let nodesBefore = JSON.stringify(doc0.nodes);
let pinnedBefore = JSON.stringify(doc0.researchSections.map(function (s) { return s.membership.pinnedNodeIds; }));

// node drag transaction: previews, single history entry on commit
let history = [];
let tx = E.createDragTransaction({
  beforeDoc: doc0,
  compute: function (val) {
    let r = M.setSpatialPosition(doc0, 'n2', { x: val.x, y: val.y, z: val.z }, null, 1000);
    return r.ok ? { ok: true, doc: r.doc } : { ok: false, error: r.error };
  }
});
let pr = tx.preview({ x: 2.5, y: -1.25, z: 0.05 });
ok(pr.ok, 'node preview ok');
let pr2 = tx.preview({ x: 3, y: -1.5, z: 0.05 });
ok(pr2.ok, 'second preview ok');
ok(history.length === 0, 'no history during preview');
let cm = tx.commit();
ok(cm.ok && cm.changed, 'node commit changed');
if (cm.entry) history.push(cm.entry);
eq(history.length, 1, 'one drag -> one history entry');
eq(history[0], doc0, 'history entry is beforeDoc snapshot');
let pos2 = M.getSpatialPosition(cm.doc, 'n2');
assert.deepStrictEqual(pos2, { x: 3, y: -1.5, z: 0.05, mode: 'manual', locked: false, status: 'placed' });
eq(M.validateKnowledge(cm.doc).ok, true, 'committed doc valid');
eq(JSON.stringify(cm.doc.layouts), layoutBefore, '2D layout byte-identical after node drag');
eq(JSON.stringify(cm.doc.relations), relBefore, 'relations unchanged after node drag');
eq(JSON.stringify(cm.doc.nodes), nodesBefore, 'node content/parent unchanged after node drag');
eq(JSON.stringify(cm.doc.researchSections), JSON.stringify(doc0.researchSections), 'sections/pinned unchanged after node drag');
// only spatialMaps[0].nodePositions.n2 + updatedAt changed
let posMapAfter = JSON.parse(JSON.stringify(cm.doc.spatialMaps[0].nodePositions));
let posMapBefore = JSON.parse(posBefore);
Object.keys(posMapBefore).forEach(function (id) {
  if (id === 'n2') return;
  assert.deepStrictEqual(posMapAfter[id], posMapBefore[id], 'other node positions unchanged: ' + id);
});
eq(cm.doc.spatialMaps[0].sections.length, 0, 'spatialMaps[0].sections stays []');

// cancel after preview restores beforeDoc and adds no history
let tx2 = E.createDragTransaction({
  beforeDoc: doc0,
  compute: function (val) { return { ok: true, doc: M.setSpatialPosition(doc0, 'n2', { x: val.x, y: val.y, z: val.z }, null, 1001).doc }; }
});
ok(tx2.preview({ x: 99, y: 99, z: 99 }).ok, 'cancel preview ok');
let cc = tx2.cancel();
ok(cc.ok && cc.cancelled && cc.doc === doc0, 'cancel returns beforeDoc');
eq(cc.entry, null, 'cancel yields no history entry');
eq(history.length, 1, 'history unchanged by cancel');

// failed compute does not write and commit is unchanged
let tx3 = E.createDragTransaction({
  beforeDoc: doc0,
  compute: function () { return { ok: false, error: 'invalid plane' }; }
});
let f1 = tx3.preview({ plane: { origin: [0, 0, 0] } });
eq(f1.ok, false, 'failed preview reports error');
eq(f1.doc, doc0, 'failed preview keeps beforeDoc');
let cm3 = tx3.commit();
ok(cm3.ok && !cm3.changed && cm3.doc === doc0 && cm3.entry === null, 'failed drag commit writes nothing');

// compute throwing is caught
let tx4 = E.createDragTransaction({
  beforeDoc: doc0,
  compute: function () { throw new Error('boom'); }
});
eq(tx4.preview({}).ok, false, 'throwing compute caught');
eq(tx4.commit().changed, false, 'throwing compute never writes');

// no preview -> commit unchanged
let tx5 = E.createDragTransaction({ beforeDoc: doc0, compute: function () { return { ok: true, doc: doc0 }; } });
let cm5 = tx5.commit();
ok(cm5.ok && !cm5.changed && cm5.entry === null, 'commit without preview -> no entry');
// after commit, further preview inactive
eq(tx5.preview({}).ok, false, 'transaction inactive after commit');

// ---------------- 12) section move via transaction: geometry recompute, nodes/pinned unchanged ----------------
let secMembersBefore = G.sectionMembership(secA, doc0);
let interBefore = G.analyzeIntersections(doc0);
let txS = E.createDragTransaction({
  beforeDoc: doc0,
  compute: function (val) {
    let r = M.updateResearchSection(doc0, secA.id, { plane: val.plane }, 2000);
    return r.ok ? { ok: true, doc: r.doc } : { ok: false, error: r.error };
  }
});
// move section A origin z from 0 to 2 (snapped via helpers)
let planeMove = E.moveSectionOrigin(secA.plane, [0, 0, 2]);
ok(planeMove.ok, 'moveSectionOrigin for section A');
let prS = txS.preview({ plane: planeMove.plane });
ok(prS.ok, 'section move preview ok');
let cmS = txS.commit();
ok(cmS.ok && cmS.changed, 'section move commit changed');
eq(M.validateKnowledge(cmS.doc).ok, true, 'section move doc valid');
let newSecA = cmS.doc.researchSections[0];
assert.deepStrictEqual(newSecA.plane.origin, [0, 0, 2], 'section A origin moved');
assert.deepStrictEqual(newSecA.plane.normal, secA.plane.normal, 'normal kept');
assert.deepStrictEqual(newSecA.plane.basisU, secA.plane.basisU, 'basisU kept');
assert.deepStrictEqual(newSecA.plane.basisV, secA.plane.basisV, 'basisV kept');
eq(JSON.stringify(cmS.doc.spatialMaps[0].nodePositions), posBefore, 'section move: node 3D positions byte-identical');
eq(JSON.stringify(cmS.doc.layouts), layoutBefore, 'section move: 2D layout unchanged');
eq(JSON.stringify(cmS.doc.nodes), nodesBefore, 'section move: nodes unchanged');
eq(JSON.stringify(cmS.doc.relations), relBefore, 'section move: relations unchanged');
eq(JSON.stringify(cmS.doc.researchSections.map(function (s) { return s.membership.pinnedNodeIds; })), pinnedBefore, 'section move: pinned unchanged');
eq(cmS.doc.spatialMaps[0].sections.length, 0, 'section move: spatialMaps[0].sections []');
let newMem = G.sectionMembership(newSecA, cmS.doc);
eq(JSON.stringify(newMem.geometric), JSON.stringify(['n4']), 'moved plane z=2: n4 becomes geometric member');
eq(JSON.stringify(newMem.projected), JSON.stringify(['n3']), 'pinned n3 still projected (not promoted)');
let newInter = G.analyzeIntersections(cmS.doc);
ok(JSON.stringify(newInter.counts) !== JSON.stringify(interBefore.counts), 'intersections recomputed after section move');
eq(newInter.counts.geometric, 0, 'no geometric intersections at z=2');

// section move with invalid plane rejected by model (no broken write)
let txBad = E.createDragTransaction({
  beforeDoc: doc0,
  compute: function (val) {
    let r = M.updateResearchSection(doc0, secA.id, { plane: val.plane }, 2001);
    return r.ok ? { ok: true, doc: r.doc } : { ok: false, error: r.error };
  }
});
let badPrev = txBad.preview({ plane: { origin: [0, 0, 0], normal: [1, 0, 0], basisU: [1, 0, 0], basisV: [0, 1, 0], thickness: 0.2 } });
eq(badPrev.ok, false, 'invalid plane rejected (normal not orthogonal to basisU)');
eq(badPrev.doc, doc0, 'invalid plane leaves doc untouched');
eq(txBad.commit().changed, false, 'invalid plane commit writes nothing');

// ---------------- 13) section rotate via transaction: geometry recompute, nodes/pinned unchanged ----------------
let txR = E.createDragTransaction({
  beforeDoc: doc0,
  compute: function (val) {
    let r = M.updateResearchSection(doc0, secA.id, { plane: val.plane }, 3000);
    return r.ok ? { ok: true, doc: r.doc } : { ok: false, error: r.error };
  }
});
let rotPlane = E.rotateSectionPlane(secA.plane, 'u', Math.PI / 4);
ok(rotPlane.ok, 'rotate plane ok');
let prR = txR.preview({ plane: rotPlane.plane });
ok(prR.ok, 'rotate preview ok');
let cmR = txR.commit();
ok(cmR.ok && cmR.changed, 'rotate commit changed');
eq(M.validateKnowledge(cmR.doc).ok, true, 'rotate doc valid');
let rotSecA = cmR.doc.researchSections[0];
ok(G.validatePlane(rotSecA.plane).ok, 'rotated plane passes section-geometry validatePlane');
ok(isRightHanded(rotSecA.plane), 'rotated plane right-handed');
assert.deepStrictEqual(rotSecA.plane.origin, secA.plane.origin, 'rotate keeps origin');
eq(JSON.stringify(cmR.doc.spatialMaps[0].nodePositions), posBefore, 'rotate: node 3D positions byte-identical');
eq(JSON.stringify(cmR.doc.layouts), layoutBefore, 'rotate: 2D layout unchanged');
eq(JSON.stringify(cmR.doc.nodes), nodesBefore, 'rotate: nodes unchanged');
eq(JSON.stringify(cmR.doc.researchSections.map(function (s) { return s.membership.pinnedNodeIds; })), pinnedBefore, 'rotate: pinned unchanged');
let rotMem = G.sectionMembership(rotSecA, cmR.doc);
ok(rotMem.counts.geometric <= 4, 'rotated membership recomputed');
eq(JSON.stringify(rotMem.projected), JSON.stringify(['n3']), 'rotated plane still projects pinned n3');
let rotInter = G.analyzeIntersections(cmR.doc);
ok(rotInter && typeof rotInter.counts.geometric === 'number', 'rotated intersections computed');
// angle snap: 15° and 45° and off
let deg15 = E.snapAngleRad(17 * Math.PI / 180, 15) * 180 / Math.PI;
near(deg15, 15, 1e-9, 'snap 17deg -> 15deg');
let deg45 = E.snapAngleRad(17 * Math.PI / 180, 45) * 180 / Math.PI;
near(deg45, 0, 1e-9, 'snap 17deg -> 0 with 45 step');
let degOff = E.snapAngleRad(17 * Math.PI / 180, 0) * 180 / Math.PI;
near(degOff, 17, 1e-9, 'angle snap off keeps 17deg');
let snappedPlane = E.rotateSectionPlane(secA.plane, 'normal', E.snapAngleRad(43 * Math.PI / 180, 45));
ok(snappedPlane.ok && isRightHanded(snappedPlane.plane), 'snapped 45deg roll valid');
vecNear(snappedPlane.plane.basisU, [Math.SQRT1_2, Math.SQRT1_2, 0], 1e-9, '45deg roll basisU');
// rotating around normal keeps geometric membership of XY plane unchanged (plane itself unchanged)
let roll90 = E.rotateSectionPlane(secA.plane, 'normal', Math.PI / 2);
let rollSec = { id: 'tmp', plane: roll90.plane, membership: { mode: 'hybrid', pinnedNodeIds: ['n3'] }, visible: true, color: '#5b8cff', name: 'tmp' };
let rollDoc = JSON.parse(JSON.stringify(doc0));
rollDoc.researchSections[0] = rollSec;
let rollMem = G.sectionMembership(rollSec, rollDoc);
eq(JSON.stringify(rollMem.geometric), JSON.stringify(secMembersBefore.geometric), 'roll around normal keeps XY geometric membership');

// ---------------- 14) locked node: setSpatialPosition refuses; guard agrees ----------------
let lockedDoc = M.setSpatialLocked(doc0, 'n2', true, 4000).doc;
let lockedPos = M.getSpatialPosition(lockedDoc, 'n2');
ok(lockedPos.locked === true && lockedPos.status === 'locked', 'n2 locked');
let gLocked = E.canDragNode({ readonly: false, available: true, tool: 'move-node', position: lockedPos, hasNode: true });
eq(gLocked.ok, false);
eq(gLocked.error, 'locked');
let rLocked = M.setSpatialPosition(lockedDoc, 'n2', { x: 9, y: 9, z: 9 }, null, 4001);
eq(rLocked.ok, false, 'model refuses to move locked node');
eq(M.getSpatialPosition(lockedDoc, 'n2').x, lockedPos.x, 'locked position unchanged');

// ---------------- 15) tool / shortcut metadata ----------------
assert.deepStrictEqual(E.TOOLS, ['browse', 'move-node', 'move-section', 'rotate-section']);
eq(E.TOOL_SHORTCUTS.v, 'browse');
eq(E.TOOL_SHORTCUTS.m, 'move-node');
eq(E.TOOL_SHORTCUTS.s, 'move-section');
eq(E.TOOL_SHORTCUTS.e, 'rotate-section');
assert.deepStrictEqual(E.SNAP_STEPS, [0, 0.25, 0.5, 1]);
assert.deepStrictEqual(E.ANGLE_SNAPS, [0, 15, 45]);

console.log('v4 phase5a edit tests OK (' + checks + ' checks)');
