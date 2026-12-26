/*
 * Knowledge Space v4 · Phase 4 — Research Section geometry (pure UMD module).
 *
 * Implements spec §4 (plane definition, geometric membership, pinned/associated
 * members, intersection classification), §5.1/§5.2 (section relations vs external
 * ports), §6.4 coordinate independence and the layout sectionImpact assessment.
 *
 * Rules (documented in README / docs/V4-PHASE4-NOTES.md):
 *   - Plane: origin + unit normal N + unit basisU U + unit basisV V, pairwise
 *     orthogonal, right-handed U × V = N; thickness > 0; extent optional positive
 *     display range (half extents), never used for membership.
 *   - Geometric member: node has a placed 3D position and |(P-O)·N| <= thickness/2.
 *     Boundary is inclusive (small epsilon 1e-9 for floating point equality).
 *     Unplaced nodes are never geometric members. Pinned is not geometric.
 *   - Associated member: pinnedNodeIds contains the node but it is not a geometric
 *     member. Pinned never changes 3D positions and is never auto-promoted.
 *   - Section Workspace member = placed geometric member OR placed pinned member
 *     (the pinned node is projected onto the plane for display only). Pinned nodes
 *     without a 3D position are listed as "unplaced" and cannot be projected.
 *   - Geometric intersection: node is a geometric member of >= 2 sections.
 *   - Associated intersection: not a geometric intersection, member of >= 2
 *     sections and pinned to at least one section where it is not geometric
 *     (covers pinned>=2, or geometric in one + pinned in another).
 *   - 2D hiddenNodeIds / section.visible never change membership or intersections.
 *   - computeSectionImpact(beforeDoc, afterDoc) compares memberships and
 *     intersections from before/after positions using the same section definitions;
 *     it returns only sections that actually changed ([] when no sections/changes).
 *   - All functions are pure: inputs are never mutated; nothing is written back to
 *     SpatialMap.nodePositions, Mind Map 2D coordinates or knowledge data.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.V4SectionGeometry = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var UNIT_TOL = 1e-4;
  var ORTHO_TOL = 1e-4;
  var HANDED_TOL = 1e-4;
  var MEMBER_EPS = 1e-9;
  var PARALLEL_EPS = 1e-7;
  var COINCIDENT_EPS = 1e-6;
  var MAX_IMPACT_SECTIONS = 500;
  var MAX_IMPACT_NODES = 5000;

  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function isStr(v) { return typeof v === 'string'; }

  /* ---------------- vector helpers ---------------- */
  function compNum(v) {
    if (typeof v === 'number') return v;
    if (typeof v === 'string' && v.trim() !== '') return Number(v);
    return NaN;
  }
  function toVec(p) {
    if (Array.isArray(p)) {
      if (p.length < 3) throw new Error('3D vector requires 3 components');
      return [compNum(p[0]), compNum(p[1]), compNum(p[2])];
    }
    if (isObj(p)) return [compNum(p.x), compNum(p.y), compNum(p.z)];
    throw new Error('invalid 3D point/vector');
  }
  function isFiniteVec(p) {
    try { return toVec(p).every(isNum); } catch (e) { return false; }
  }
  function toPoint(v) { return { x: v[0], y: v[1], z: v[2] }; }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }
  function len(a) { return Math.sqrt(dot(a, a)); }
  function normalize(a) {
    var l = len(a);
    if (!isNum(l) || l < 1e-12) throw new Error('cannot normalize zero/non-finite vector');
    return scale(a, 1 / l);
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function sortUnique(ids) { return Array.from(new Set(ids)).sort(); }
  function diffIds(a, b) { var bs = new Set(b); return a.filter(function (x) { return !bs.has(x); }).sort(); }
  function unionIds(a, b) { return sortUnique(a.concat(b)); }
  function sameIdArray(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (var i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
    return true;
  }

  /* ---------------- plane validation ---------------- */
  function validatePlane(plane) {
    var errors = [];
    if (!isObj(plane)) return { ok: false, errors: ['plane must be an object'] };
    ['origin', 'normal', 'basisU', 'basisV'].forEach(function (field) {
      if (!isFiniteVec(plane[field])) errors.push(field + ' must be a finite 3D vector');
    });
    if (!isNum(plane.thickness) || plane.thickness <= 0) {
      errors.push('thickness must be a finite number > 0');
    }
    if (plane.extent !== undefined) {
      if (!isObj(plane.extent)) errors.push('extent must be an object {u,v} when present');
      else {
        if (!isNum(plane.extent.u) || plane.extent.u <= 0) errors.push('extent.u must be a finite number > 0');
        if (!isNum(plane.extent.v) || plane.extent.v <= 0) errors.push('extent.v must be a finite number > 0');
      }
    }
    if (errors.length) return { ok: false, errors: errors };
    var n = toVec(plane.normal);
    var u = toVec(plane.basisU);
    var v = toVec(plane.basisV);
    var ln = len(n), lu = len(u), lv = len(v);
    if (!isNum(ln) || Math.abs(ln - 1) > UNIT_TOL) errors.push('normal must be a unit vector (length=' + ln + ')');
    if (!isNum(lu) || Math.abs(lu - 1) > UNIT_TOL) errors.push('basisU must be a unit vector (length=' + lu + ')');
    if (!isNum(lv) || Math.abs(lv - 1) > UNIT_TOL) errors.push('basisV must be a unit vector (length=' + lv + ')');
    if (Math.abs(dot(u, n)) > ORTHO_TOL) errors.push('basisU must be orthogonal to normal');
    if (Math.abs(dot(v, n)) > ORTHO_TOL) errors.push('basisV must be orthogonal to normal');
    if (Math.abs(dot(u, v)) > ORTHO_TOL) errors.push('basisU must be orthogonal to basisV');
    var handed = dot(cross(u, v), n);
    if (!isNum(handed) || Math.abs(handed - 1) > HANDED_TOL) {
      errors.push('basisU, basisV, normal must form a right-handed orthonormal basis with U × V = N (det=' + handed + ')');
    }
    return { ok: errors.length === 0, errors: errors };
  }

  function validateSection(section, opts) {
    var errors = [];
    var o = opts || {};
    if (!isObj(section)) return { ok: false, errors: ['section must be an object'] };
    if (!isStr(section.id) || !section.id.trim()) errors.push('id must be a non-empty string');
    if (!isStr(section.name) || !section.name.trim()) errors.push('name must be a non-empty string');
    if (section.mapId !== undefined && (!isStr(section.mapId) || !section.mapId.trim())) {
      errors.push('mapId must be a non-empty string when present');
    }
    if (Array.isArray(o.mapIds) && section.mapId !== undefined && o.mapIds.indexOf(section.mapId) < 0) {
      errors.push('mapId references missing spatialMap: ' + section.mapId);
    }
    var pv = validatePlane(section.plane);
    if (!pv.ok) pv.errors.forEach(function (e) { errors.push('plane: ' + e); });
    if (!isObj(section.membership)) errors.push('membership must be an object');
    else {
      if (section.membership.mode !== 'hybrid') errors.push("membership.mode must be 'hybrid'");
      if (!Array.isArray(section.membership.pinnedNodeIds)) errors.push('membership.pinnedNodeIds must be an array');
      else {
        var seen = new Set();
        section.membership.pinnedNodeIds.forEach(function (id, i) {
          if (!isStr(id) || !id) errors.push('membership.pinnedNodeIds[' + i + '] must be a non-empty string');
          else if (seen.has(id)) errors.push('membership.pinnedNodeIds duplicate: ' + id);
          else seen.add(id);
          if (Array.isArray(o.nodeIds) && (!isStr(id) || o.nodeIds.indexOf(id) < 0)) {
            errors.push('membership.pinnedNodeIds references missing node: ' + id);
          }
        });
      }
    }
    if (!isStr(section.color) || !/^#[0-9a-fA-F]{6}$/.test(section.color)) {
      errors.push('color must be a #rrggbb hex color');
    }
    if (typeof section.visible !== 'boolean') errors.push('visible must be a boolean');
    if (section.showExternalPorts !== undefined && typeof section.showExternalPorts !== 'boolean') {
      errors.push('showExternalPorts must be a boolean');
    }
    if (section.showGhostNodes !== undefined && typeof section.showGhostNodes !== 'boolean') {
      errors.push('showGhostNodes must be a boolean');
    }
    if (section.createdAt !== undefined && !isNum(section.createdAt)) errors.push('createdAt must be a finite number');
    if (section.updatedAt !== undefined && !isNum(section.updatedAt)) errors.push('updatedAt must be a finite number');
    return { ok: errors.length === 0, errors: errors };
  }

  /* ---------------- geometry ---------------- */
  function planeOf(section) {
    if (!section || !isObj(section.plane)) throw new Error('section.plane missing');
    var plane = section.plane;
    var out = {
      origin: toVec(plane.origin),
      normal: toVec(plane.normal),
      basisU: toVec(plane.basisU),
      basisV: toVec(plane.basisV)
    };
    if (!out.origin.every(isNum) || !out.normal.every(isNum) || !out.basisU.every(isNum) || !out.basisV.every(isNum)) {
      throw new Error('section.plane contains non-finite values');
    }
    return out;
  }

  function thicknessOf(section) {
    var t = section && section.plane ? Number(section.plane.thickness) : NaN;
    return isNum(t) && t > 0 ? t : 0;
  }

  /* Signed distance d = (P - O) · N. Throws on non-finite input/result. */
  function signedDistance(point, section) {
    var p = toVec(point);
    if (!p.every(isNum)) throw new Error('point must be finite');
    var plane = planeOf(section);
    var d = dot(sub(p, plane.origin), plane.normal);
    if (!isNum(d)) throw new Error('non-finite signed distance');
    return d;
  }

  /* Geometric member: placed point with |d| <= thickness / 2 (inclusive). */
  function isGeometricMember(point, section, tol) {
    if (!isFiniteVec(point)) return false;
    if (!section || !section.plane || !isNum(section.plane.thickness) || section.plane.thickness <= 0) return false;
    try {
      var limit = section.plane.thickness / 2 + (isNum(tol) ? tol : 0) + MEMBER_EPS;
      return Math.abs(signedDistance(point, section)) <= limit;
    } catch (e) {
      return false;
    }
  }

  /* Project a 3D point onto the section plane: returns u,v,d and the foot point. */
  function projectPointToPlane(point, section) {
    var p = toVec(point);
    if (!p.every(isNum)) throw new Error('point must be finite');
    var plane = planeOf(section);
    var d = dot(sub(p, plane.origin), plane.normal);
    var foot = sub(p, scale(plane.normal, d));
    var rel = sub(foot, plane.origin);
    var u = dot(rel, plane.basisU);
    var v = dot(rel, plane.basisV);
    if (!isNum(u) || !isNum(v) || !isNum(d)) throw new Error('non-finite projection');
    return { u: u, v: v, d: d, point: toPoint(foot) };
  }

  /* Section-local (u,v) projection only. */
  function sectionProjection(point, section) {
    var r = projectPointToPlane(point, section);
    return { u: r.u, v: r.v, d: r.d };
  }

  /* World position for section-local (u,v,d). */
  function sectionToWorld(u, v, d, section) {
    if (!isNum(u) || !isNum(v) || !isNum(d === undefined ? 0 : d)) throw new Error('u, v, d must be finite numbers');
    var plane = planeOf(section);
    var world = add(plane.origin, add(scale(plane.basisU, u), add(scale(plane.basisV, v), scale(plane.normal, d || 0))));
    if (!world.every(isNum)) throw new Error('non-finite world point');
    return toPoint(world);
  }
  function planeToWorld(u, v, d, section) { return sectionToWorld(u, v, d, section); }

  /* Intersection of two planes: parallel / coincident / intersecting (line). */
  function planeIntersection(sectionA, sectionB) {
    var a = planeOf(sectionA);
    var b = planeOf(sectionB);
    var cr = cross(a.normal, b.normal);
    var crLen = len(cr);
    var n1n2 = clamp(dot(a.normal, b.normal), -1, 1);
    if (!isNum(crLen)) throw new Error('non-finite plane intersection');
    if (crLen < PARALLEL_EPS) {
      var offset = dot(sub(b.origin, a.origin), a.normal);
      if (Math.abs(offset) <= COINCIDENT_EPS) {
        return { kind: 'coincident', direction: null, point: null, angleDeg: 0, separation: 0 };
      }
      return { kind: 'parallel', direction: null, point: null, angleDeg: 0, separation: Math.abs(offset) };
    }
    var d1 = dot(a.normal, a.origin);
    var d2 = dot(b.normal, b.origin);
    var denom = 1 - n1n2 * n1n2;
    if (denom < 1e-12) return { kind: 'parallel', direction: null, point: null, angleDeg: 0, separation: Math.abs(dot(sub(b.origin, a.origin), a.normal)) };
    var point = scale(add(scale(a.normal, d1 - d2 * n1n2), scale(b.normal, d2 - d1 * n1n2)), 1 / denom);
    if (!point.every(isNum)) throw new Error('non-finite plane intersection point');
    return {
      kind: 'intersecting',
      point: toPoint(point),
      direction: normalize(cr),
      angleDeg: Math.acos(clamp(n1n2, -1, 1)) * 180 / Math.PI,
      separation: 0
    };
  }

  function distanceToIntersectionLine(point, sectionA, sectionB) {
    var inter = planeIntersection(sectionA, sectionB);
    if (inter.kind !== 'intersecting') return null;
    var p = toVec(point);
    var v = sub(p, toVec(inter.point));
    var proj = scale(inter.direction, dot(v, inter.direction));
    return len(sub(v, proj));
  }

  /* Pure translation of a section (never accepts/returns node positions). */
  function translateSection(section, delta) {
    var d = toVec(delta);
    if (!d.every(isNum)) throw new Error('delta must be finite');
    var copy = clone(section);
    var o = toVec(copy.plane.origin);
    copy.plane.origin = add(o, d);
    return copy;
  }

  /* ---------------- document helpers ---------------- */
  /* Phase 5E: map-aware positions. mapId omitted -> first map (legacy single-map behavior). */
  function positionsOf(doc, mapId) {
    var out = {};
    var maps = doc && Array.isArray(doc.spatialMaps) ? doc.spatialMaps : [];
    var map = mapId ? maps.find(function (m) { return m && m.id === mapId; }) : maps[0];
    var positions = map && isObj(map.nodePositions) ? map.nodePositions : {};
    Object.keys(positions).forEach(function (id) {
      var p = positions[id];
      if (!isObj(p) || p.status === 'unplaced') return;
      if (!isNum(p.x) || !isNum(p.y) || !isNum(p.z)) return;
      out[id] = { x: p.x, y: p.y, z: p.z };
    });
    return out;
  }

  function sectionMapKey(section) {
    return section && isStr(section.mapId) && section.mapId ? section.mapId : 'map-main';
  }

  /* mapId omitted -> all sections (legacy); mapId given -> only sections bound to that map. */
  function sectionsOf(doc, mapId) {
    var list = doc && Array.isArray(doc.researchSections) ? doc.researchSections.filter(isObj) : [];
    if (!mapId) return list;
    return list.filter(function (s) { return sectionMapKey(s) === mapId; });
  }

  function hiddenIdSet(doc) {
    var layout = doc && Array.isArray(doc.layouts)
      ? (doc.layouts.find(function (l) { return l && l.id === 'layout-main'; }) || doc.layouts[0])
      : null;
    return new Set(layout && Array.isArray(layout.hiddenNodeIds) ? layout.hiddenNodeIds : []);
  }

  function allNodeIdsOf(doc, section) {
    var ids = [];
    (doc && Array.isArray(doc.nodes) ? doc.nodes : []).forEach(function (n) { if (n && isStr(n.id) && n.id) ids.push(n.id); });
    Object.keys(positionsOf(doc, section ? sectionMapKey(section) : null)).forEach(function (id) { ids.push(id); });
    if (section && section.membership && Array.isArray(section.membership.pinnedNodeIds)) {
      section.membership.pinnedNodeIds.forEach(function (id) { if (isStr(id) && id) ids.push(id); });
    }
    return sortUnique(ids);
  }

  function pinnedSetOf(section) {
    var list = section && section.membership && Array.isArray(section.membership.pinnedNodeIds)
      ? section.membership.pinnedNodeIds : [];
    return new Set(list.filter(function (id) { return isStr(id) && id; }));
  }

  /* Membership of one node in one section (positions from the section's own map). */
  function nodeSectionMembership(nodeId, section, doc) {
    var positions = positionsOf(doc, sectionMapKey(section));
    var pos = positions[nodeId] || null;
    var pinned = pinnedSetOf(section).has(nodeId);
    var placed = !!pos;
    var geometric = false;
    var proj = null;
    var distance = null;
    if (placed) {
      try {
        proj = projectPointToPlane(pos, section);
        distance = proj.d;
        geometric = isGeometricMember(pos, section);
      } catch (e) {
        placed = false;
        proj = null;
        distance = null;
        geometric = false;
      }
    }
    var associated = pinned && !geometric;
    var projected = associated && placed;
    return {
      sectionId: section && section.id,
      nodeId: nodeId,
      placed: placed,
      geometric: geometric,
      pinned: pinned,
      associated: associated,
      projected: projected,
      unplacedPinned: pinned && !placed,
      hidden: hiddenIdSet(doc).has(nodeId),
      uv: proj ? { u: proj.u, v: proj.v } : null,
      distance: distance
    };
  }

  /* All members of one section, computed from ALL document nodes (hidden is view-only). */
  function sectionMembership(section, doc) {
    var positions = positionsOf(doc, sectionMapKey(section));
    var hidden = hiddenIdSet(doc);
    var geometric = [];
    var pinned = [];
    var associated = [];
    var projected = [];
    var unplacedPinned = [];
    var hiddenMemberIds = [];
    var records = {};
    allNodeIdsOf(doc, section).forEach(function (id) {
      var m = nodeSectionMembership(id, section, doc);
      if (!m.geometric && !m.pinned) return;
      records[id] = m;
      if (m.geometric) geometric.push(id);
      if (m.pinned) pinned.push(id);
      if (m.associated) associated.push(id);
      if (m.projected) projected.push(id);
      if (m.unplacedPinned) unplacedPinned.push(id);
      if (hidden.has(id)) hiddenMemberIds.push(id);
    });
    var members = sortUnique(geometric.concat(pinned));
    var workspaceMembers = sortUnique(geometric.concat(projected));
    return {
      sectionId: section && section.id,
      geometric: geometric,
      pinned: pinned,
      associated: associated,
      projected: projected,
      unplacedPinned: unplacedPinned,
      members: members,
      workspaceMembers: workspaceMembers,
      hiddenMemberIds: sortUnique(hiddenMemberIds),
      records: records,
      counts: {
        geometric: geometric.length,
        pinned: pinned.length,
        associated: associated.length,
        projected: projected.length,
        unplacedPinned: unplacedPinned.length,
        members: members.length,
        workspaceMembers: workspaceMembers.length,
        hiddenMembers: hiddenMemberIds.length
      }
    };
  }

  /* Classify one node across sections (optionally only one map's sections).
   * Sections from different maps never form a cross-map intersection. */
  function classifyNode(nodeId, doc, opts) {
    var o = opts || {};
    var mapFilter = typeof opts === 'string' ? opts : (o.mapId || null);
    var sections = sectionsOf(doc, mapFilter || undefined);
    var perSection = [];
    var geometricSectionIds = [];
    var pinnedSectionIds = [];
    var associatedSectionIds = [];
    var chosen = null;
    var groups = {};
    sections.forEach(function (section) {
      var key = sectionMapKey(section);
      if (!groups[key]) groups[key] = [];
      groups[key].push(section);
    });
    Object.keys(groups).sort().forEach(function (key) {
      var geoIds = [];
      var pinIds = [];
      var assocIds = [];
      groups[key].forEach(function (section) {
        var m = nodeSectionMembership(nodeId, section, doc);
        if (!m.geometric && !m.pinned) return;
        perSection.push({
          sectionId: section.id,
          name: section.name,
          color: section.color,
          mapId: key,
          geometric: m.geometric,
          pinned: m.pinned,
          associated: m.associated,
          projected: m.projected,
          unplacedPinned: m.unplacedPinned,
          uv: m.uv,
          distance: m.distance
        });
        if (m.geometric) geoIds.push(section.id);
        if (m.pinned) pinIds.push(section.id);
        if (m.associated) assocIds.push(section.id);
      });
      geoIds.sort();
      pinIds.sort();
      assocIds.sort();
      var memberIds = sortUnique(geoIds.concat(pinIds));
      var kind = null;
      if (geoIds.length >= 2) kind = 'geometric';
      else if (memberIds.length >= 2 && assocIds.length >= 1) kind = 'associated';
      if (kind) {
        var inter = {
          nodeId: nodeId,
          kind: kind,
          mapId: key,
          sectionIds: memberIds,
          geometricSectionIds: geoIds,
          pinnedSectionIds: pinIds,
          associatedSectionIds: assocIds,
          placed: !!positionsOf(doc, key)[nodeId]
        };
        if (!chosen || (chosen.kind === 'associated' && kind === 'geometric')) chosen = inter;
      }
      geoIds.forEach(function (id) { if (geometricSectionIds.indexOf(id) < 0) geometricSectionIds.push(id); });
      pinIds.forEach(function (id) { if (pinnedSectionIds.indexOf(id) < 0) pinnedSectionIds.push(id); });
      assocIds.forEach(function (id) { if (associatedSectionIds.indexOf(id) < 0) associatedSectionIds.push(id); });
    });
    geometricSectionIds.sort();
    pinnedSectionIds.sort();
    associatedSectionIds.sort();
    var memberSectionIds = sortUnique(geometricSectionIds.concat(pinnedSectionIds));
    var placed = !!positionsOf(doc, mapFilter || null)[nodeId];
    if (!placed) {
      var mapKeys = Object.keys(groups);
      for (var i = 0; i < mapKeys.length; i += 1) {
        if (positionsOf(doc, mapKeys[i])[nodeId]) { placed = true; break; }
      }
    }
    return {
      nodeId: nodeId,
      placed: placed,
      sections: perSection,
      geometricSectionIds: geometricSectionIds,
      pinnedSectionIds: pinnedSectionIds,
      associatedSectionIds: associatedSectionIds,
      memberSectionIds: memberSectionIds,
      intersection: chosen
    };
  }

  /* Geometric vs associated intersections (optionally scoped to one map). */
  function analyzeIntersections(doc, opts) {
    var mapId = typeof opts === 'string' ? opts : (opts && opts.mapId ? opts.mapId : null);
    var geometric = [];
    var associated = [];
    var byNode = {};
    var ids = allNodeIdsOf(doc, null);
    ids.forEach(function (id) {
      var cls = classifyNode(id, doc, mapId ? { mapId: mapId } : null);
      if (!cls.intersection) return;
      byNode[id] = cls.intersection;
      if (cls.intersection.kind === 'geometric') geometric.push(cls.intersection);
      else associated.push(cls.intersection);
    });
    geometric.sort(function (a, b) { return a.nodeId.localeCompare(b.nodeId); });
    associated.sort(function (a, b) { return a.nodeId.localeCompare(b.nodeId); });
    return {
      geometric: geometric,
      associated: associated,
      byNode: byNode,
      counts: { geometric: geometric.length, associated: associated.length }
    };
  }

  /* Sections a node belongs to, with geometric/pinned/projection classification. */
  function sectionsOfNode(nodeId, doc, opts) {
    return classifyNode(nodeId, doc, opts).sections;
  }

  /* Project every placed node into a section's 2D coordinates (no write-back). */
  function projectAllNodes(section, doc) {
    var positions = positionsOf(doc, sectionMapKey(section));
    var out = {};
    Object.keys(positions).sort().forEach(function (id) {
      var proj = projectPointToPlane(positions[id], section);
      out[id] = { u: proj.u, v: proj.v, d: proj.d };
    });
    return out;
  }

  function typeAllowed(type, relationTypes) {
    if (relationTypes === undefined || relationTypes === null) return true;
    if (relationTypes instanceof Set) return relationTypes.has(type);
    if (Array.isArray(relationTypes)) return relationTypes.indexOf(type) >= 0;
    if (isObj(relationTypes)) return relationTypes[type] !== false;
    return true;
  }

  /*
   * Section relations (spec §5.1 / §5.2):
   *   workspace member = placed geometric member OR placed pinned member.
   *   internal: both endpoints are workspace members.
   *   external: exactly one endpoint is a workspace member -> port on inside node.
   *             direction 'out' = inside -> outside, 'in' = outside -> inside.
   *   neither endpoint in workspace -> not shown.
   * External relations are never returned as internal edges.
   */
  function sectionRelations(section, doc, opts) {
    var o = opts || {};
    var mem = sectionMembership(section, doc);
    var workspaceSet = new Set(mem.workspaceMembers);
    var byId = {};
    (doc && Array.isArray(doc.nodes) ? doc.nodes : []).forEach(function (n) { if (n && n.id) byId[n.id] = n; });
    var hidden = hiddenIdSet(doc);
    var internal = [];
    var external = [];
    var portsByNode = {};
    if (o.enabled !== false) {
      (doc && Array.isArray(doc.relations) ? doc.relations : []).forEach(function (rel) {
        if (!rel || !isStr(rel.from) || !isStr(rel.to)) return;
        if (!typeAllowed(rel.type, o.relationTypes)) return;
        var fromIn = workspaceSet.has(rel.from);
        var toIn = workspaceSet.has(rel.to);
        if (!fromIn && !toIn) return;
        if (fromIn && toIn) {
          var assocIds = [];
          if (mem.records[rel.from] && mem.records[rel.from].associated) assocIds.push(rel.from);
          if (mem.records[rel.to] && mem.records[rel.to].associated) assocIds.push(rel.to);
          internal.push({
            relationId: rel.id,
            id: rel.id,
            from: rel.from,
            to: rel.to,
            type: rel.type,
            label: rel.label || '',
            note: rel.note || '',
            associated: assocIds.length > 0,
            associatedIds: assocIds,
            relation: rel
          });
          return;
        }
        var insideId = fromIn ? rel.from : rel.to;
        var outsideId = fromIn ? rel.to : rel.from;
        var targetNode = byId[outsideId] || null;
        var secMapKey = sectionMapKey(section);
        var targetSections = sectionsOfNode(outsideId, doc, { mapId: secMapKey }).map(function (s) {
          return { sectionId: s.sectionId, name: s.name, geometric: s.geometric, pinned: s.pinned, projected: s.projected };
        });
        var targetPos = positionsOf(doc, secMapKey)[outsideId] || null;
        var insideRec = mem.records[insideId] || null;
        var item = {
          relationId: rel.id,
          id: rel.id,
          from: rel.from,
          to: rel.to,
          type: rel.type,
          label: rel.label || '',
          note: rel.note || '',
          direction: fromIn ? 'out' : 'in',
          insideId: insideId,
          outsideId: outsideId,
          targetId: outsideId,
          targetTitle: targetNode ? (targetNode.title || '') : '',
          targetType: targetNode ? targetNode.type : null,
          targetPlaced: !!targetPos,
          targetHidden: hidden.has(outsideId),
          targetSections: targetSections,
          insideAssociated: !!(insideRec && insideRec.associated),
          relation: rel
        };
        external.push(item);
        if (!portsByNode[insideId]) {
          portsByNode[insideId] = { nodeId: insideId, insideId: insideId, count: 0, outCount: 0, inCount: 0, items: [] };
        }
        portsByNode[insideId].count += 1;
        if (item.direction === 'out') portsByNode[insideId].outCount += 1;
        else portsByNode[insideId].inCount += 1;
        portsByNode[insideId].items.push(item);
      });
    }
    var ports = Object.keys(portsByNode).sort().map(function (id) { return portsByNode[id]; });
    return {
      sectionId: section && section.id,
      membership: mem,
      internal: internal,
      external: external,
      ports: ports,
      portsByNode: portsByNode,
      counts: { internal: internal.length, external: external.length, portNodes: ports.length }
    };
  }

  /* ---------------- layout sectionImpact ---------------- */
  function intersectionListForSection(analysis, sectionId) {
    var out = [];
    analysis.geometric.concat(analysis.associated).forEach(function (entry) {
      if (entry.sectionIds.indexOf(sectionId) >= 0) {
        out.push({
          nodeId: entry.nodeId,
          kind: entry.kind,
          sectionIds: entry.sectionIds.slice(),
          geometricSectionIds: entry.geometricSectionIds.slice(),
          pinnedSectionIds: entry.pinnedSectionIds.slice()
        });
      }
    });
    out.sort(function (a, b) { return a.nodeId.localeCompare(b.nodeId); });
    return out;
  }

  function intersectionSnapshot(entry) {
    if (!entry) return null;
    return {
      kind: entry.kind,
      sectionIds: entry.sectionIds.slice(),
      geometricSectionIds: entry.geometricSectionIds.slice(),
      pinnedSectionIds: entry.pinnedSectionIds.slice()
    };
  }

  /*
   * Compare section memberships/intersections between beforeDoc and afterDoc.
   * Uses the section definitions from beforeDoc (layout never edits sections).
   * Returns an array containing only sections that changed; [] when no sections
   * or no changes. Deterministic (sorted ids/sections), pure.
   */
  function computeSectionImpact(beforeDoc, afterDoc, opts) {
    var mapId = typeof opts === 'string' ? opts : (opts && opts.mapId ? opts.mapId : null);
    var sections = sectionsOf(beforeDoc, mapId || undefined);
    if (!sections.length) return [];
    if (sections.length > MAX_IMPACT_SECTIONS) {
      throw new Error('section-impact-limit: sections ' + sections.length + ' > ' + MAX_IMPACT_SECTIONS);
    }
    var nodeCount = (beforeDoc && Array.isArray(beforeDoc.nodes) ? beforeDoc.nodes.length : 0);
    if (nodeCount > MAX_IMPACT_NODES) {
      throw new Error('section-impact-limit: nodes ' + nodeCount + ' > ' + MAX_IMPACT_NODES);
    }
    var beforeInter = analyzeIntersections(beforeDoc, mapId ? { mapId: mapId } : null);
    var afterInter = analyzeIntersections(afterDoc, mapId ? { mapId: mapId } : null);
    var interNodeIds = unionIds(Object.keys(beforeInter.byNode), Object.keys(afterInter.byNode));
    var impact = [];
    sections.slice().sort(function (a, b) { return String(a.id).localeCompare(String(b.id)); }).forEach(function (section) {
      var beforeMem = sectionMembership(section, beforeDoc);
      var afterMem = sectionMembership(section, afterDoc);
      var addedGeometricIds = diffIds(afterMem.geometric, beforeMem.geometric);
      var removedGeometricIds = diffIds(beforeMem.geometric, afterMem.geometric);
      var addedAssociatedIds = diffIds(afterMem.associated, beforeMem.associated);
      var removedAssociatedIds = diffIds(beforeMem.associated, afterMem.associated);
      var addedMemberIds = diffIds(afterMem.members, beforeMem.members);
      var removedMemberIds = diffIds(beforeMem.members, afterMem.members);
      var pinnedUnchanged = sameIdArray(beforeMem.pinned, afterMem.pinned);
      var intersectionChanges = [];
      interNodeIds.forEach(function (id) {
        var b = beforeInter.byNode[id] || null;
        var a = afterInter.byNode[id] || null;
        var bRelevant = !!(b && b.sectionIds.indexOf(section.id) >= 0);
        var aRelevant = !!(a && a.sectionIds.indexOf(section.id) >= 0);
        if (!bRelevant && !aRelevant) return;
        var bKind = b ? b.kind : null;
        var aKind = a ? a.kind : null;
        if (b && a && bKind === aKind && sameIdArray(b.sectionIds, a.sectionIds)
          && sameIdArray(b.geometricSectionIds, a.geometricSectionIds)
          && sameIdArray(b.pinnedSectionIds, a.pinnedSectionIds)) return;
        var change;
        if (!b) change = 'added';
        else if (!a) change = 'removed';
        else if (bKind !== aKind) change = 'type-changed';
        else change = 'sections-changed';
        intersectionChanges.push({
          nodeId: id,
          change: change,
          before: intersectionSnapshot(b),
          after: intersectionSnapshot(a)
        });
      });
      intersectionChanges.sort(function (a, b) { return a.nodeId.localeCompare(b.nodeId); });
      var hasChanges = addedGeometricIds.length > 0 || removedGeometricIds.length > 0
        || addedAssociatedIds.length > 0 || removedAssociatedIds.length > 0
        || addedMemberIds.length > 0 || removedMemberIds.length > 0
        || intersectionChanges.length > 0;
      if (!hasChanges) return;
      impact.push({
        sectionId: section.id,
        mapId: section.mapId || 'map-main',
        name: section.name,
        before: {
          geometricIds: beforeMem.geometric.slice(),
          associatedIds: beforeMem.associated.slice(),
          pinnedIds: beforeMem.pinned.slice(),
          memberIds: beforeMem.members.slice(),
          workspaceMemberIds: beforeMem.workspaceMembers.slice()
        },
        after: {
          geometricIds: afterMem.geometric.slice(),
          associatedIds: afterMem.associated.slice(),
          pinnedIds: afterMem.pinned.slice(),
          memberIds: afterMem.members.slice(),
          workspaceMemberIds: afterMem.workspaceMembers.slice()
        },
        addedGeometricIds: addedGeometricIds,
        removedGeometricIds: removedGeometricIds,
        addedAssociatedIds: addedAssociatedIds,
        removedAssociatedIds: removedAssociatedIds,
        addedMemberIds: addedMemberIds,
        removedMemberIds: removedMemberIds,
        pinnedUnchanged: pinnedUnchanged,
        intersectionsBefore: intersectionListForSection(beforeInter, section.id),
        intersectionsAfter: intersectionListForSection(afterInter, section.id),
        intersectionChanges: intersectionChanges
      });
    });
    return impact;
  }

  /* Summary used by preview UI and tests. */
  function summarizeSectionImpact(impact) {
    var out = {
      hasChanges: false,
      changedSectionIds: [],
      changedSectionCount: 0,
      addedGeometricCount: 0,
      removedGeometricCount: 0,
      changedGeometricMemberCount: 0,
      addedAssociatedCount: 0,
      removedAssociatedCount: 0,
      addedIntersectionCount: 0,
      removedIntersectionCount: 0,
      typeChangedIntersectionCount: 0,
      sectionsChangedIntersectionCount: 0,
      intersectionChangeCount: 0,
      affectedNodeIds: []
    };
    if (!Array.isArray(impact)) return out;
    var nodes = new Set();
    impact.forEach(function (entry) {
      if (!isObj(entry)) return;
      out.changedSectionIds.push(entry.sectionId);
      (entry.addedGeometricIds || []).forEach(function (id) { out.addedGeometricCount += 1; nodes.add(id); });
      (entry.removedGeometricIds || []).forEach(function (id) { out.removedGeometricCount += 1; nodes.add(id); });
      (entry.addedAssociatedIds || []).forEach(function (id) { out.addedAssociatedCount += 1; nodes.add(id); });
      (entry.removedAssociatedIds || []).forEach(function (id) { out.removedAssociatedCount += 1; nodes.add(id); });
      (entry.intersectionChanges || []).forEach(function (c) {
        out.intersectionChangeCount += 1;
        if (c.change === 'added') out.addedIntersectionCount += 1;
        else if (c.change === 'removed') out.removedIntersectionCount += 1;
        else if (c.change === 'type-changed') out.typeChangedIntersectionCount += 1;
        else out.sectionsChangedIntersectionCount += 1;
        if (c.nodeId) nodes.add(c.nodeId);
      });
    });
    out.changedSectionIds.sort();
    out.changedSectionCount = out.changedSectionIds.length;
    out.changedGeometricMemberCount = out.addedGeometricCount + out.removedGeometricCount;
    out.affectedNodeIds = Array.from(nodes).sort();
    out.hasChanges = out.changedSectionCount > 0;
    return out;
  }

  /* Structural validation for preview.sectionImpact (anti-tamper helper). */
  function validateSectionImpact(impact) {
    var errors = [];
    function err(msg) { if (errors.length < 40) errors.push(msg); }
    if (!Array.isArray(impact)) return { ok: false, errors: ['sectionImpact must be an array'] };
    impact.forEach(function (entry, i) {
      var p = 'sectionImpact[' + i + ']';
      if (!isObj(entry)) { err(p + ' must be an object'); return; }
      if (!isStr(entry.sectionId) || !entry.sectionId) err(p + '.sectionId must be a non-empty string');
      if (!isStr(entry.name)) err(p + '.name must be a string');
      if (!isStr(entry.mapId)) err(p + '.mapId must be a string');
      ['addedGeometricIds', 'removedGeometricIds', 'addedAssociatedIds', 'removedAssociatedIds',
        'addedMemberIds', 'removedMemberIds', 'intersectionChanges'].forEach(function (key) {
        if (!Array.isArray(entry[key])) err(p + '.' + key + ' must be an array');
      });
      if (!isObj(entry.before) || !isObj(entry.after)) err(p + '.before/.after must be objects');
      if (typeof entry.pinnedUnchanged !== 'boolean') err(p + '.pinnedUnchanged must be a boolean');
      if (Array.isArray(entry.intersectionChanges)) {
        entry.intersectionChanges.forEach(function (c, j) {
          var cp = p + '.intersectionChanges[' + j + ']';
          if (!isObj(c)) { err(cp + ' must be an object'); return; }
          if (!isStr(c.nodeId) || !c.nodeId) err(cp + '.nodeId invalid');
          if (['added', 'removed', 'type-changed', 'sections-changed'].indexOf(c.change) < 0) err(cp + '.change invalid: ' + c.change);
          if (c.before !== null && !isObj(c.before)) err(cp + '.before must be null or object');
          if (c.after !== null && !isObj(c.after)) err(cp + '.after must be null or object');
        });
      }
    });
    return { ok: errors.length === 0, errors: errors };
  }

  return {
    UNIT_TOL: UNIT_TOL,
    ORTHO_TOL: ORTHO_TOL,
    HANDED_TOL: HANDED_TOL,
    MAX_IMPACT_SECTIONS: MAX_IMPACT_SECTIONS,
    MAX_IMPACT_NODES: MAX_IMPACT_NODES,
    vec: { add: add, sub: sub, scale: scale, dot: dot, cross: cross, len: len, normalize: normalize, toVec: toVec },
    validatePlane: validatePlane,
    validateSection: validateSection,
    signedDistance: signedDistance,
    thicknessOf: thicknessOf,
    isGeometricMember: isGeometricMember,
    projectPointToPlane: projectPointToPlane,
    sectionProjection: sectionProjection,
    sectionToWorld: sectionToWorld,
    planeToWorld: planeToWorld,
    planeIntersection: planeIntersection,
    distanceToIntersectionLine: distanceToIntersectionLine,
    translateSection: translateSection,
    positionsOf: positionsOf,
    sectionsOf: sectionsOf,
    nodeSectionMembership: nodeSectionMembership,
    positionsOf: positionsOf,
    sectionsOf: sectionsOf,
    sectionMembership: sectionMembership,
    classifyNode: classifyNode,
    analyzeIntersections: analyzeIntersections,
    sectionsOfNode: sectionsOfNode,
    projectAllNodes: projectAllNodes,
    sectionRelations: sectionRelations,
    computeSectionImpact: computeSectionImpact,
    summarizeSectionImpact: summarizeSectionImpact,
    validateSectionImpact: validateSectionImpact
  };
});
