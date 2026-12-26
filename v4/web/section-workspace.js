/*
 * Knowledge Space v4 · Phase 4 — Section Workspace pure view helpers (UMD).
 * No DOM / Three.js dependency. Turns a Research Section + document into the 2D
 * projection workspace model: members (geometric vs pinned projection), common
 * intersections, in-section relations, external relation ports, optional
 * structure edges, neighborhood highlight, bounds and fit transform.
 *
 * Visibility rule: membership, intersections and ports are ALWAYS computed from
 * all nodes (2D hiddenNodeIds is a view setting and never changes geometry).
 * The workspace shows all members by default; opts.hideHiddenMembers === true
 * only filters which members/relations/ports are drawn (never data).
 */
(function (root, factory) {
  var G = (typeof require === 'function' && typeof module === 'object' && module.exports)
    ? require('./section-geometry.js')
    : (root && root.V4SectionGeometry);
  var S = (typeof require === 'function' && typeof module === 'object' && module.exports)
    ? require('./spatial-scene.js')
    : (root && root.V4SpatialScene);
  var api = factory(G, S);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.V4SectionWorkspace = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (G, S) {
  'use strict';

  var VISIBILITY_RULE = 'Section 成员/交点/端口按全量节点计算（2D hiddenNodeIds 只影响视图，不改变几何成员、交点或布局影响）；Workspace 默认显示全部成员，可勾选“隐藏 2D 隐藏成员”仅过滤绘制；3D 仍沿用 Phase 3 隐藏规则。';
  var DEFAULT_EXTENT = { u: 6, v: 4.4 };

  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function isStr(v) { return typeof v === 'string'; }

  function nodeMapOf(doc) {
    var map = new Map();
    (doc && Array.isArray(doc.nodes) ? doc.nodes : []).forEach(function (n) { if (n && n.id) map.set(n.id, n); });
    return map;
  }

  function extentOf(section) {
    var e = section && section.plane && isObj(section.plane.extent) ? section.plane.extent : null;
    if (e && isNum(e.u) && e.u > 0 && isNum(e.v) && e.v > 0) return { u: e.u, v: e.v };
    return { u: DEFAULT_EXTENT.u, v: DEFAULT_EXTENT.v };
  }

  function boundsOfMembers(members, section) {
    var ext = extentOf(section);
    if (!members.length) {
      return { minU: -ext.u, maxU: ext.u, minV: -ext.v, maxV: ext.v, width: ext.u * 2, height: ext.v * 2, empty: true, fromExtent: true };
    }
    var minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    members.forEach(function (m) {
      if (!m.uv) return;
      minU = Math.min(minU, m.uv.u); maxU = Math.max(maxU, m.uv.u);
      minV = Math.min(minV, m.uv.v); maxV = Math.max(maxV, m.uv.v);
    });
    if (!isFinite(minU) || !isFinite(maxU)) {
      return { minU: -ext.u, maxU: ext.u, minV: -ext.v, maxV: ext.v, width: ext.u * 2, height: ext.v * 2, empty: true, fromExtent: true };
    }
    var pad = 1.0;
    if (maxU - minU < 1) { var cu = (maxU + minU) / 2; minU = cu - 0.5; maxU = cu + 0.5; }
    if (maxV - minV < 1) { var cv = (maxV + minV) / 2; minV = cv - 0.5; maxV = cv + 0.5; }
    return { minU: minU - pad, maxU: maxU + pad, minV: minV - pad, maxV: maxV + pad, width: (maxU - minU) + pad * 2, height: (maxV - minV) + pad * 2, empty: false, fromExtent: false };
  }

  /*
   * Build the complete Section Workspace view model.
   * opts: { hideHiddenMembers, includeStructure, includeRelations, relationTypes,
   *         neighborDepth, selectedId }
   */
  function buildWorkspace(doc, sectionId, opts) {
    var o = opts || {};
    var sections = doc && Array.isArray(doc.researchSections) ? doc.researchSections : [];
    var section = sections.find(function (s) { return s && s.id === sectionId; }) || null;
    if (!section) return { ok: false, error: 'section-not-found: ' + sectionId, sectionId: sectionId || null };
    var byId = nodeMapOf(doc);
    var hiddenSet = new Set(S ? S.hiddenIds(doc) : []);
    var hideHidden = o.hideHiddenMembers === true;
    var sectionMapId = section.mapId || 'map-main';
    var membership = G.sectionMembership(section, doc);
    var analysis = G.analyzeIntersections(doc, { mapId: sectionMapId });
    var relations = G.sectionRelations(section, doc, {
      enabled: o.includeRelations !== false,
      relationTypes: o.relationTypes
    });

    var members = [];
    var memberById = {};
    membership.workspaceMembers.forEach(function (id) {
      var rec = membership.records[id];
      if (!rec || !rec.uv) return;
      var node = byId.get(id) || null;
      var inter = analysis.byNode[id] || null;
      var entry = {
        nodeId: id,
        title: node ? (node.title || '') : '',
        type: node ? node.type : 'other',
        nodeColor: node && node.metadata && node.metadata.nodeColor ? node.metadata.nodeColor : null,
        color: node ? S.nodeColor(node) : '#94a3b8',
        emphasis: !!(node && node.metadata && node.metadata.emphasis),
        geometric: rec.geometric,
        pinned: rec.pinned,
        associated: rec.associated,
        projected: rec.projected,
        placed: true,
        unplacedPinned: false,
        isHidden: hiddenSet.has(id),
        uv: { u: rec.uv.u, v: rec.uv.v },
        distance: rec.distance,
        intersection: inter,
        intersectionKind: inter ? inter.kind : null,
        intersectionSectionIds: inter ? inter.sectionIds.slice() : [],
        sectionIds: G.sectionsOfNode(id, doc, { mapId: sectionMapId }).map(function (s) { return s.sectionId; })
      };
      members.push(entry);
      memberById[id] = entry;
    });
    members.sort(function (a, b) { return a.nodeId.localeCompare(b.nodeId); });

    var unplacedPinned = [];
    membership.unplacedPinned.forEach(function (id) {
      var node = byId.get(id) || null;
      unplacedPinned.push({
        nodeId: id,
        title: node ? (node.title || '') : '',
        type: node ? node.type : 'other',
        pinned: true,
        unplaced: true,
        isHidden: hiddenSet.has(id),
        reason: 'unplaced'
      });
    });

    var visibleMembers = hideHidden ? members.filter(function (m) { return !m.isHidden; }) : members;
    var visibleSet = new Set(visibleMembers.map(function (m) { return m.nodeId; }));

    var internalRelations = [];
    relations.internal.forEach(function (r) {
      if (hideHidden && (!visibleSet.has(r.from) || !visibleSet.has(r.to))) return;
      var a = memberById[r.from];
      var b = memberById[r.to];
      if (!a || !b) return;
      internalRelations.push({
        relationId: r.relationId,
        id: r.relationId,
        from: r.from,
        to: r.to,
        type: r.type,
        label: r.label || '',
        note: r.note || '',
        associated: r.associated,
        associatedIds: r.associatedIds.slice(),
        style: S.relationStyle(r.type),
        fromUV: { u: a.uv.u, v: a.uv.v },
        toUV: { u: b.uv.u, v: b.uv.v }
      });
    });

    var externalPorts = [];
    if (o.showExternalPorts !== false) {
      relations.ports.forEach(function (port) {
        if (!memberById[port.insideId]) return;
        if (hideHidden && !visibleSet.has(port.insideId)) return;
        var m = memberById[port.insideId];
        externalPorts.push({
          nodeId: port.nodeId,
          insideId: port.insideId,
          count: port.count,
          outCount: port.outCount,
          inCount: port.inCount,
          uv: { u: m.uv.u, v: m.uv.v },
          items: port.items.map(function (it) {
            return {
              relationId: it.relationId,
              direction: it.direction,
              type: it.type,
              label: it.label || '',
              insideId: it.insideId,
              outsideId: it.outsideId,
              targetId: it.targetId,
              targetTitle: it.targetTitle,
              targetType: it.targetType,
              targetPlaced: it.targetPlaced,
              targetHidden: it.targetHidden,
              targetSections: it.targetSections,
              style: S.relationStyle(it.type)
            };
          })
        });
      });
    }
    var portsByNode = {};
    externalPorts.forEach(function (p) { portsByNode[p.insideId] = p; });

    var structureEdges = [];
    if (o.includeStructure === true && S) {
      var memberIds = members.map(function (m) { return m.nodeId; });
      S.structureEdges(doc, memberIds).forEach(function (e) {
        if (hideHidden && (!visibleSet.has(e.parentId) || !visibleSet.has(e.childId))) return;
        var a = memberById[e.parentId];
        var b = memberById[e.childId];
        if (!a || !b) return;
        structureEdges.push({
          edgeId: e.id,
          parentId: e.parentId,
          childId: e.childId,
          parentUV: { u: a.uv.u, v: a.uv.v },
          childUV: { u: b.uv.u, v: b.uv.v }
        });
      });
    }

    var neighborhood = { selectedId: null, depth: 1, nodeIds: [], relationIds: [], structureEdgeIds: [] };
    if (o.selectedId && byId.has(o.selectedId) && S) {
      neighborhood = S.neighborhood(doc, o.selectedId, o.neighborDepth === undefined ? 1 : o.neighborDepth, {
        includeStructure: o.includeStructure === true
      });
    }

    var geometricIntersectionIds = members.filter(function (m) { return m.intersectionKind === 'geometric'; }).map(function (m) { return m.nodeId; });
    var associatedIntersectionIds = members.filter(function (m) { return m.intersectionKind === 'associated'; }).map(function (m) { return m.nodeId; });

    var bounds = boundsOfMembers(visibleMembers, section);
    var stats = {
      memberCount: members.length,
      geometricCount: membership.geometric.length,
      associatedCount: membership.projected.length,
      pinnedCount: membership.pinned.length,
      unplacedPinnedCount: membership.unplacedPinned.length,
      hiddenMemberCount: membership.hiddenMemberIds.length,
      visibleMemberCount: visibleMembers.length,
      internalRelationCount: internalRelations.length,
      externalRelationCount: relations.external.length,
      externalPortCount: externalPorts.length,
      portItemCount: externalPorts.reduce(function (s, p) { return s + p.count; }, 0),
      intersectionCount: geometricIntersectionIds.length + associatedIntersectionIds.length,
      geometricIntersectionCount: geometricIntersectionIds.length,
      associatedIntersectionCount: associatedIntersectionIds.length,
      structureEdgeCount: structureEdges.length
    };

    return {
      ok: true,
      section: section,
      sectionId: section.id,
      membership: membership,
      members: members,
      visibleMembers: visibleMembers,
      visibleMemberIds: Array.from(visibleSet).sort(),
      unplacedPinned: unplacedPinned,
      internalRelations: internalRelations,
      externalPorts: externalPorts,
      portsByNode: portsByNode,
      structureEdges: structureEdges,
      neighborhood: neighborhood,
      intersections: {
        geometricIds: geometricIntersectionIds.slice().sort(),
        associatedIds: associatedIntersectionIds.slice().sort(),
        byNode: analysis.byNode,
        geometric: analysis.geometric,
        associated: analysis.associated
      },
      bounds: bounds,
      stats: stats,
      hiddenIds: Array.from(hiddenSet).sort(),
      hideHiddenMembers: hideHidden,
      extent: extentOf(section),
      visibilityRule: VISIBILITY_RULE
    };
  }

  /* Fit bounds {minU,maxU,minV,maxV} into width x height (pixels), padding px.
   * Screen mapping: x = offsetX + u*scale, y = offsetY - v*scale (v points up). */
  function computeFitView(bounds, width, height, padding) {
    var w = isNum(width) && width > 0 ? width : 800;
    var h = isNum(height) && height > 0 ? height : 600;
    var pad = isNum(padding) && padding >= 0 ? padding : 60;
    var b = isObj(bounds) ? bounds : null;
    if (!b || !isNum(b.minU) || !isNum(b.maxU) || !isNum(b.minV) || !isNum(b.maxV)) {
      return { scale: 1, offsetX: w / 2, offsetY: h / 2 };
    }
    var spanU = Math.max(1e-6, b.maxU - b.minU);
    var spanV = Math.max(1e-6, b.maxV - b.minV);
    var availW = Math.max(40, w - pad * 2);
    var availH = Math.max(40, h - pad * 2);
    var scale = Math.min(availW / spanU, availH / spanV);
    if (!isNum(scale) || scale <= 0) scale = 1;
    scale = Math.max(0.05, Math.min(600, scale));
    var cu = (b.minU + b.maxU) / 2;
    var cv = (b.minV + b.maxV) / 2;
    return {
      scale: scale,
      offsetX: w / 2 - cu * scale,
      offsetY: h / 2 + cv * scale
    };
  }

  function worldToScreen(u, v, view) {
    return { x: view.offsetX + u * view.scale, y: view.offsetY - v * view.scale };
  }

  function screenToWorld(x, y, view) {
    var scale = view && isNum(view.scale) && view.scale !== 0 ? view.scale : 1;
    return { u: (x - view.offsetX) / scale, v: (view.offsetY - y) / scale };
  }

  function directionLabel(direction) {
    return direction === 'in' ? '截面外 → 截面内' : '截面内 → 截面外';
  }

  return {
    VISIBILITY_RULE: VISIBILITY_RULE,
    DEFAULT_EXTENT: DEFAULT_EXTENT,
    buildWorkspace: buildWorkspace,
    computeFitView: computeFitView,
    worldToScreen: worldToScreen,
    screenToWorld: screenToWorld,
    directionLabel: directionLabel,
    extentOf: extentOf
  };
});
