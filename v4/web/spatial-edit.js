/*
 * Knowledge Space v4 · Phase 5A — pure 3D direct-edit helpers (UMD).
 * No Three.js / DOM dependency. Covers: vector math, ray/plane intersection,
 * constraint planes, axis drags, snapping, section plane move/rotate with
 * right-handed orthonormalization, ring handles, drag transactions and guards.
 * None of these functions mutate a document; they only compute values.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.V4SpatialEdit = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var VERSION = '5a.1';
  var TOOLS = ['browse', 'move-node', 'move-section', 'rotate-section'];
  var TOOL_LABELS = {
    browse: '浏览',
    'move-node': '移动节点',
    'move-section': '移动截面',
    'rotate-section': '旋转截面'
  };
  var TOOL_SHORTCUTS = { v: 'browse', m: 'move-node', s: 'move-section', e: 'rotate-section' };
  var CONSTRAINTS = ['xy', 'view', 'xz', 'yz', 'normal'];
  var CONSTRAINT_LABELS = {
    xy: 'XY 地面（保持 Z）',
    view: '视图/屏幕平面（相机朝向）',
    xz: 'XZ 垂直平面（保持 Y）',
    yz: 'YZ 垂直平面（保持 X）',
    normal: '沿截面法向（仅移动截面）'
  };
  var SNAP_STEPS = [0, 0.25, 0.5, 1];
  var ANGLE_SNAPS = [0, 15, 45];

  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function isVec3(v) { return Array.isArray(v) && v.length === 3 && isNum(v[0]) && isNum(v[1]) && isNum(v[2]); }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function cleanZero(v) { return v === 0 ? 0 : v; }
  function tidy(v) { return Number(v.toFixed(12)); }

  /* ---------------- vectors ---------------- */
  function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) {
    return [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0]
    ];
  }
  function len(a) { return Math.sqrt(dot(a, a)); }
  function normalize(a) {
    var l = len(a);
    if (!isNum(l) || l < 1e-12) return null;
    return [a[0] / l, a[1] / l, a[2] / l];
  }
  function dist(a, b) { return len(sub(a, b)); }
  function isFiniteVec(a) { return isVec3(a); }

  /* ---------------- snapping ---------------- */
  function snapValue(v, step) {
    if (!isNum(v)) return NaN;
    if (!isNum(step) || step <= 0) return cleanZero(v);
    var r = Math.round(v / step) * step;
    if (!isNum(r)) return v;
    r = Number(r.toFixed(6));
    return cleanZero(r);
  }
  function snapVec(vec, step) {
    if (!isVec3(vec)) return null;
    return vec.map(function (c) { return snapValue(c, step); });
  }
  function normalizeAngle(a) {
    if (!isNum(a)) return NaN;
    var twoPi = Math.PI * 2;
    var r = a % twoPi;
    if (r > Math.PI) r -= twoPi;
    if (r <= -Math.PI) r += twoPi;
    return r;
  }
  /* Snap an angle delta (radians) to a multiple of stepDeg; stepDeg <= 0 disables. */
  function snapAngleRad(rad, stepDeg) {
    if (!isNum(rad)) return NaN;
    if (!isNum(stepDeg) || stepDeg <= 0) return normalizeAngle(rad);
    var step = stepDeg * Math.PI / 180;
    var snapped = Math.round(rad / step) * step;
    return normalizeAngle(snapped);
  }
  function snapAngleDeg(deg, stepDeg) {
    if (!isNum(deg)) return NaN;
    if (!isNum(stepDeg) || stepDeg <= 0) return deg;
    return Number((Math.round(deg / stepDeg) * stepDeg).toFixed(9));
  }

  /* ---------------- constraint planes / ray intersection ---------------- */
  function constraintPlane(anchor, kind, cameraDir) {
    if (!isVec3(anchor)) return null;
    if (kind === 'xy') return { origin: anchor.slice(), normal: [0, 0, 1], kind: 'xy' };
    if (kind === 'xz') return { origin: anchor.slice(), normal: [0, 1, 0], kind: 'xz' };
    if (kind === 'yz') return { origin: anchor.slice(), normal: [1, 0, 0], kind: 'yz' };
    if (kind === 'view') {
      var n = cameraDir && isVec3(cameraDir) ? normalize(cameraDir) : null;
      if (!n) n = [0, 0, 1];
      return { origin: anchor.slice(), normal: n, kind: 'view' };
    }
    return null;
  }

  /*
   * Intersect ray (origin + t*dir) with plane (point p0, normal n).
   * Returns the 3D hit point or null when parallel / behind the ray / non-finite.
   */
  function rayPlaneIntersect(rayOrigin, rayDir, planeOrigin, planeNormal) {
    if (!isVec3(rayOrigin) || !isVec3(rayDir) || !isVec3(planeOrigin) || !isVec3(planeNormal)) return null;
    var denom = dot(rayDir, planeNormal);
    if (!isNum(denom) || Math.abs(denom) < 1e-9) return null;
    var t = dot(sub(planeOrigin, rayOrigin), planeNormal) / denom;
    if (!isNum(t) || t < 1e-6) return null;
    var p = add(rayOrigin, scale(rayDir, t));
    return isFiniteVec(p) ? p : null;
  }

  /*
   * Closest point on the infinite line (anchor + s*axis) to the ray (ro + t*rd).
   * Returns {ok, s, point, t} or {ok:false,error}.
   */
  function axisParam(anchor, axisDir, rayOrigin, rayDir) {
    if (!isVec3(anchor) || !isVec3(axisDir) || !isVec3(rayOrigin) || !isVec3(rayDir)) {
      return { ok: false, error: 'invalid-input' };
    }
    var a = normalize(axisDir);
    if (!a) return { ok: false, error: 'degenerate-axis' };
    var d = rayDir;
    var c = dot(d, d);
    if (!isNum(c) || c < 1e-12) return { ok: false, error: 'degenerate-ray' };
    var b = dot(a, d);
    var w0 = sub(anchor, rayOrigin);
    var d0 = dot(a, w0);
    var e = dot(d, w0);
    var denom = c - b * b;
    if (!isNum(denom) || Math.abs(denom) < 1e-9) return { ok: false, error: 'ray-parallel-axis' };
    var t = (e - d0 * b) / denom;
    var s = t * b - d0;
    if (!isNum(s) || !isNum(t) || t < 0) return { ok: false, error: 'behind-ray' };
    var p = add(anchor, scale(a, s));
    if (!isFiniteVec(p)) return { ok: false, error: 'non-finite' };
    return { ok: true, s: s, t: t, point: p };
  }

  function dominantAxis(axis) {
    var ax = Math.abs(axis[0]), ay = Math.abs(axis[1]), az = Math.abs(axis[2]);
    var k = ax >= ay && ax >= az ? 0 : (ay >= az ? 1 : 2);
    var max = Math.max(ax, ay, az);
    if (max < 1e-9) return -1;
    for (var i = 0; i < 3; i += 1) {
      if (i !== k && Math.abs(axis[i]) > 1e-6) return -1;
    }
    return k;
  }

  /*
   * Apply a plane constraint to a candidate point relative to anchor and snap.
   * xy keeps anchor.z; xz keeps anchor.y; yz keeps anchor.x; view snaps all.
   */
  function snapConstrainedPoint(anchor, point, constraint, snap) {
    if (!isVec3(anchor) || !isVec3(point)) return null;
    var p = point.slice();
    var keep = constraint === 'xy' ? 2 : (constraint === 'xz' ? 1 : (constraint === 'yz' ? 0 : -1));
    if (keep >= 0) p[keep] = anchor[keep];
    for (var i = 0; i < 3; i += 1) {
      if (i === keep) continue;
      p[i] = snapValue(p[i], snap);
    }
    if (!isFiniteVec(p)) return null;
    return p;
  }

  /* Start a drag constrained to a plane through anchor. */
  function beginPlaneDrag(anchor, constraint, cameraDir, rayOrigin, rayDir) {
    var plane = constraintPlane(anchor, constraint, cameraDir);
    if (!plane) return { ok: false, error: 'invalid-constraint' };
    var hit = rayPlaneIntersect(rayOrigin, rayDir, plane.origin, plane.normal);
    if (!hit) return { ok: false, error: 'no-plane-hit' };
    return { ok: true, plane: plane, startHit: hit };
  }

  /*
   * Update a plane drag: the anchor moves by (currentHit - startHit), then the
   * constraint axis is kept fixed and free axes are snapped.
   */
  function updatePlaneDrag(o) {
    var opts = o || {};
    if (!opts.plane || !isVec3(opts.startAnchor) || !isVec3(opts.startHit)) {
      return { ok: false, error: 'invalid-drag-state' };
    }
    var hit = rayPlaneIntersect(opts.rayOrigin, opts.rayDir, opts.plane.origin, opts.plane.normal);
    if (!hit) return { ok: false, error: 'no-plane-hit' };
    var raw = add(opts.startAnchor, sub(hit, opts.startHit));
    var point = snapConstrainedPoint(opts.startAnchor, raw, opts.constraint, opts.snap);
    if (!point) return { ok: false, error: 'non-finite' };
    return { ok: true, point: point, delta: sub(point, opts.startAnchor), hit: hit };
  }

  /* Start a drag along an axis line through anchor. */
  function beginAxisDrag(anchor, axisDir, rayOrigin, rayDir) {
    var r = axisParam(anchor, axisDir, rayOrigin, rayDir);
    if (!r.ok) return { ok: false, error: r.error };
    return { ok: true, startS: r.s, axis: normalize(axisDir) };
  }

  /*
   * Update an axis drag. snapMode:
   *  - 'absolute': snap the final coordinate along an axis-aligned axis (node Z);
   *  - 'offset'  : snap the scalar offset along the axis (section normal).
   */
  function updateAxisDrag(o) {
    var opts = o || {};
    if (!isVec3(opts.startAnchor) || !isVec3(opts.axisDir) || !isNum(opts.startS)) {
      return { ok: false, error: 'invalid-drag-state' };
    }
    var r = axisParam(opts.startAnchor, opts.axisDir, opts.rayOrigin, opts.rayDir);
    if (!r.ok) return { ok: false, error: r.error };
    var delta = r.s - opts.startS;
    var axis = normalize(opts.axisDir);
    var k = dominantAxis(axis);
    if (opts.snapMode === 'absolute' && k >= 0) {
      var p = opts.startAnchor.slice();
      p[k] = snapValue(p[k] + delta, opts.snap);
      if (!isFiniteVec(p)) return { ok: false, error: 'non-finite' };
      return { ok: true, point: p, delta: sub(p, opts.startAnchor), offset: p[k] - opts.startAnchor[k] };
    }
    var off = snapValue(delta, opts.snap);
    var pt = add(opts.startAnchor, scale(axis, off));
    if (!isFiniteVec(pt)) return { ok: false, error: 'non-finite' };
    return { ok: true, point: pt, delta: sub(pt, opts.startAnchor), offset: off };
  }

  /* ---------------- section plane move / rotate ---------------- */
  function planeFrom(sectionOrPlane) {
    if (!sectionOrPlane || !isObj(sectionOrPlane)) return null;
    var p = sectionOrPlane.plane && isObj(sectionOrPlane.plane) ? sectionOrPlane.plane : sectionOrPlane;
    if (!isVec3(p.origin) || !isVec3(p.normal) || !isVec3(p.basisU) || !isVec3(p.basisV)) return null;
    return p;
  }

  /* Move only origin; normal/basisU/basisV/thickness/extent stay identical. */
  function moveSectionOrigin(sectionOrPlane, newOrigin) {
    var p = planeFrom(sectionOrPlane);
    if (!p) return { ok: false, error: 'invalid-plane' };
    if (!isVec3(newOrigin)) return { ok: false, error: 'origin must be finite [x,y,z]' };
    var out = clone(p);
    out.origin = [tidy(newOrigin[0]), tidy(newOrigin[1]), tidy(newOrigin[2])];
    if (!isFiniteVec(out.origin)) return { ok: false, error: 'non-finite origin' };
    return { ok: true, plane: out };
  }

  /* Move origin by a world-space delta. */
  function translateSectionPlane(sectionOrPlane, delta) {
    var p = planeFrom(sectionOrPlane);
    if (!p) return { ok: false, error: 'invalid-plane' };
    if (!isVec3(delta)) return { ok: false, error: 'delta must be finite [dx,dy,dz]' };
    return moveSectionOrigin(p, add(p.origin, delta));
  }

  /* Rodrigues rotation of v around unit axis k by angle (radians). */
  function rotateVector(v, axis, angle) {
    if (!isVec3(v) || !isVec3(axis) || !isNum(angle)) return null;
    var k = normalize(axis);
    if (!k) return null;
    var c = Math.cos(angle), s = Math.sin(angle);
    var kv = dot(k, v);
    var kxv = cross(k, v);
    var out = add(add(scale(v, c), scale(kxv, s)), scale(k, kv * (1 - c)));
    return isFiniteVec(out) ? out : null;
  }

  /*
   * Re-orthonormalize (normal, basisU, basisV) keeping U × V = N (right-handed).
   * Returns null when the normal (or projected U) degenerates.
   */
  function orthonormalizeBasis(normal, basisU) {
    if (!isVec3(normal) || !isVec3(basisU)) return null;
    var n = normalize(normal);
    if (!n) return null;
    var uRaw = sub(basisU, scale(n, dot(basisU, n)));
    var u = normalize(uRaw);
    if (!u) {
      var fallback = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      u = normalize(sub(fallback, scale(n, dot(fallback, n))));
    }
    if (!u) return null;
    var v = cross(n, u); // U × V = U × (N × U) = N
    if (!isFiniteVec(v)) return null;
    return { normal: n, basisU: u, basisV: v };
  }

  /*
   * Rotate a section plane around its own origin around one of its basis axes:
   * axisName: 'normal' (roll), 'u' (tilt normal around U), 'v' (tilt normal around V).
   * Orientation is re-orthonormalized to a unit right-handed basis; origin,
   * thickness and extent are unchanged. Degenerate input is rejected.
   */
  function rotateSectionPlane(sectionOrPlane, axisName, angleRad) {
    var p = planeFrom(sectionOrPlane);
    if (!p) return { ok: false, error: 'invalid-plane' };
    if (len(p.normal) < 1e-8 || len(p.basisU) < 1e-8 || len(p.basisV) < 1e-8) {
      return { ok: false, error: 'degenerate input plane basis' };
    }
    if (!isNum(angleRad) || Math.abs(angleRad) > Math.PI * 2 + 1e-9) {
      return { ok: false, error: 'angle must be a finite number within ±2π' };
    }
    var axis;
    if (axisName === 'normal') axis = p.normal;
    else if (axisName === 'u') axis = p.basisU;
    else if (axisName === 'v') axis = p.basisV;
    else return { ok: false, error: 'axisName must be normal, u or v' };
    if (!isVec3(axis) || len(axis) < 1e-8) return { ok: false, error: 'degenerate rotation axis' };
    var rn = rotateVector(p.normal, axis, angleRad);
    var ru = rotateVector(p.basisU, axis, angleRad);
    if (!rn || !ru || len(rn) < 1e-8) return { ok: false, error: 'degenerate plane normal after rotation' };
    var basis = orthonormalizeBasis(rn, ru);
    if (!basis) return { ok: false, error: 'degenerate basis after rotation' };
    var out = clone(p);
    out.normal = basis.normal.map(tidy);
    out.basisU = basis.basisU.map(tidy);
    out.basisV = basis.basisV.map(tidy);
    return { ok: true, plane: out };
  }

  /*
   * Angle (radians) of the ray-plane hit around `axis` through `origin`,
   * measured from refVec toward (axis × refVec). Returns null on failure.
   */
  function ringAngleFromRay(origin, axis, refVec, rayOrigin, rayDir) {
    if (!isVec3(origin) || !isVec3(axis) || !isVec3(refVec)) return null;
    var n = normalize(axis);
    if (!n) return null;
    var hit = rayPlaneIntersect(rayOrigin, rayDir, origin, n);
    if (!hit) return null;
    var w = sub(hit, origin);
    var refA = sub(refVec, scale(n, dot(refVec, n)));
    refA = normalize(refA);
    if (!refA) return null;
    var refB = cross(n, refA);
    var a = dot(w, refA);
    var b = dot(w, refB);
    if (!isNum(a) || !isNum(b)) return null;
    return Math.atan2(b, a);
  }

  /*
   * World-space handle descriptors for a section.
   * Each descriptor has a `position` point (for rotate handles this is a point
   * on the ring centerline, usable for picking and drag start).
   */
  function sectionHandles(sectionOrPlane, opts) {
    var p = planeFrom(sectionOrPlane);
    if (!p) return [];
    var o = opts || {};
    var radius = isNum(o.radius) && o.radius > 0 ? o.radius : 1.5;
    var arrowLen = isNum(o.arrowLen) && o.arrowLen > 0 ? o.arrowLen : 1.8;
    var origin = p.origin.slice();
    var N = normalize(p.normal);
    var U = normalize(p.basisU);
    if (!N || !U) return [];
    U = normalize(sub(U, scale(N, dot(U, N))));
    var V = cross(N, U);
    var out = [];
    out.push({ id: 'section-move-center', kind: 'move-center', position: origin.slice(), center: origin.slice(), radius: 0.16 });
    out.push({
      id: 'section-move-normal', kind: 'move-normal',
      position: add(origin, scale(N, arrowLen)), center: origin.slice(), axis: N, length: arrowLen
    });
    out.push({
      id: 'section-rotate-normal', kind: 'rotate', axisName: 'normal', axis: N,
      position: add(origin, scale(U, radius)), center: origin.slice(), radius: radius
    });
    out.push({
      id: 'section-rotate-u', kind: 'rotate', axisName: 'u', axis: U,
      position: add(origin, scale(V, radius)), center: origin.slice(), radius: radius
    });
    out.push({
      id: 'section-rotate-v', kind: 'rotate', axisName: 'v', axis: V,
      position: add(origin, scale(N, radius)), center: origin.slice(), radius: radius
    });
    return out;
  }

  /* ---------------- guards ---------------- */
  function canEdit(o) {
    var opts = o || {};
    if (opts.readonly) return { ok: false, error: 'readonly', message: '只读模式：仅可浏览' };
    return { ok: true };
  }
  function canDragNode(o) {
    var opts = o || {};
    if (opts.readonly) return { ok: false, error: 'readonly', message: '只读模式：不能拖动节点' };
    if (opts.available === false) return { ok: false, error: 'unavailable', message: '3D 视图不可用' };
    if (opts.tool !== 'move-node') return { ok: false, error: 'wrong-tool', message: '请先切换到「移动节点」工具' };
    if (opts.hasNode === false) return { ok: false, error: 'node-not-found', message: '节点不存在' };
    if (!opts.position) return { ok: false, error: 'unplaced', message: '未放置节点：请先初始化布局或输入坐标' };
    if (opts.position.locked === true || opts.position.status === 'locked') {
      return { ok: false, error: 'locked', message: '已锁定，先解锁' };
    }
    return { ok: true };
  }
  function canDragSection(o) {
    var opts = o || {};
    if (opts.readonly) return { ok: false, error: 'readonly', message: '只读模式：不能编辑截面' };
    if (opts.available === false) return { ok: false, error: 'unavailable', message: '3D 视图不可用' };
    if (opts.tool !== 'move-section' && opts.tool !== 'rotate-section') {
      return { ok: false, error: 'wrong-tool', message: '请先切换到截面编辑工具' };
    }
    if (!opts.section) return { ok: false, error: 'section-not-found', message: '未选中截面：请先点击平面或列表选择截面' };
    if (!planeFrom(opts.section)) return { ok: false, error: 'invalid-plane', message: '截面平面数据非法' };
    return { ok: true };
  }

  /* ---------------- drag transaction (single history entry) ---------------- */
  /*
   * A drag session computes preview documents from the immutable beforeDoc.
   * - preview(value) computes a new doc via compute(value) -> {ok, doc}; failures
   *   keep the last valid preview (never write broken state).
   * - commit() returns exactly one undo entry (beforeDoc) when the doc changed,
   *   or entry:null when nothing changed / nothing previewed.
   * - cancel() / fail() discard all previews and return the original doc.
   */
  function createDragTransaction(opts) {
    var o = opts || {};
    var beforeDoc = o.beforeDoc;
    var compute = typeof o.compute === 'function' ? o.compute : function () { return { ok: false, error: 'no-compute' }; };
    var active = true;
    var currentDoc = beforeDoc;
    var lastValue = null;
    var hasPreview = false;
    var lastError = null;

    function preview(value) {
      if (!active) return { ok: false, error: 'inactive', doc: currentDoc };
      var res;
      try { res = compute(value, beforeDoc); } catch (e) { res = { ok: false, error: e && e.message ? e.message : String(e) }; }
      if (!res || !res.ok) {
        lastError = (res && res.error) || 'preview failed';
        return { ok: false, error: lastError, doc: currentDoc };
      }
      currentDoc = res.doc;
      lastValue = value;
      hasPreview = true;
      lastError = null;
      return { ok: true, doc: currentDoc };
    }

    function commit() {
      if (!active) return { ok: false, error: 'inactive', changed: false, doc: beforeDoc, entry: null };
      active = false;
      if (!hasPreview || !currentDoc) {
        return { ok: true, changed: false, doc: beforeDoc, entry: null, value: lastValue };
      }
      var changed = JSON.stringify(beforeDoc) !== JSON.stringify(currentDoc);
      return {
        ok: true,
        changed: changed,
        doc: changed ? currentDoc : beforeDoc,
        beforeDoc: beforeDoc,
        entry: changed ? beforeDoc : null,
        value: lastValue
      };
    }

    function cancel() {
      active = false;
      return { ok: true, cancelled: true, changed: false, doc: beforeDoc, entry: null };
    }

    function fail(error) {
      active = false;
      return { ok: false, error: error || lastError || 'drag failed', changed: false, doc: beforeDoc, entry: null };
    }

    function state() {
      return {
        active: active, hasPreview: hasPreview, lastError: lastError,
        value: lastValue, doc: currentDoc
      };
    }

    return { preview: preview, commit: commit, cancel: cancel, fail: fail, state: state };
  }

  return {
    VERSION: VERSION,
    TOOLS: TOOLS,
    TOOL_LABELS: TOOL_LABELS,
    TOOL_SHORTCUTS: TOOL_SHORTCUTS,
    CONSTRAINTS: CONSTRAINTS,
    CONSTRAINT_LABELS: CONSTRAINT_LABELS,
    SNAP_STEPS: SNAP_STEPS,
    ANGLE_SNAPS: ANGLE_SNAPS,
    vec: {
      add: add, sub: sub, scale: scale, dot: dot, cross: cross,
      len: len, normalize: normalize, dist: dist, isFiniteVec: isFiniteVec
    },
    isNum: isNum,
    isVec3: isVec3,
    snapValue: snapValue,
    snapVec: snapVec,
    normalizeAngle: normalizeAngle,
    snapAngleRad: snapAngleRad,
    snapAngleDeg: snapAngleDeg,
    constraintPlane: constraintPlane,
    rayPlaneIntersect: rayPlaneIntersect,
    axisParam: axisParam,
    snapConstrainedPoint: snapConstrainedPoint,
    beginPlaneDrag: beginPlaneDrag,
    updatePlaneDrag: updatePlaneDrag,
    beginAxisDrag: beginAxisDrag,
    updateAxisDrag: updateAxisDrag,
    moveSectionOrigin: moveSectionOrigin,
    translateSectionPlane: translateSectionPlane,
    rotateVector: rotateVector,
    orthonormalizeBasis: orthonormalizeBasis,
    rotateSectionPlane: rotateSectionPlane,
    ringAngleFromRay: ringAngleFromRay,
    sectionHandles: sectionHandles,
    canEdit: canEdit,
    canDragNode: canDragNode,
    canDragSection: canDragSection,
    createDragTransaction: createDragTransaction
  };
});
