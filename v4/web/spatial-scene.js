/*
 * Knowledge Space v4 · Phase 3 — pure 3D scene helpers (UMD).
 * No Three.js / DOM dependency: hidden filtering, relation/structure filtering,
 * neighborhood computation, label layout/LOD, axes/grid geometry, camera fit, stats.
 * These functions never mutate the document.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.V4SpatialScene = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  /* Relation styles coordinated with the 2D view (colors / dashed / arrows). */
  var RELATION_STYLES = {
    contains: { label: '包含', color: '#9ca3af', dashed: false, arrow: 'none', width: 0.014, dashSize: 0.1, gapSize: 0.1 },
    supports: { label: '支持', color: '#4ade80', dashed: false, arrow: 'end', width: 0.022, dashSize: 0.1, gapSize: 0.1 },
    contradicts: { label: '矛盾', color: '#f87171', dashed: true, arrow: 'end', width: 0.024, dashSize: 0.18, gapSize: 0.12 },
    causes: { label: '导致', color: '#fb923c', dashed: false, arrow: 'end', width: 0.026, dashSize: 0.1, gapSize: 0.1 },
    depends_on: { label: '依赖', color: '#38bdf8', dashed: false, arrow: 'end', width: 0.02, dashSize: 0.1, gapSize: 0.1 },
    analogous_to: { label: '类比', color: '#c084fc', dashed: false, arrow: 'both', width: 0.02, dashSize: 0.1, gapSize: 0.1 },
    references: { label: '引用', color: '#94a3b8', dashed: true, arrow: 'none', width: 0.016, dashSize: 0.09, gapSize: 0.11 },
    transforms: { label: '转化', color: '#f472b6', dashed: true, arrow: 'end', width: 0.022, dashSize: 0.09, gapSize: 0.11 },
    custom: { label: '自定义', color: '#facc15', dashed: false, arrow: 'end', width: 0.018, dashSize: 0.1, gapSize: 0.1 }
  };
  var RELATION_TYPES = ['contains', 'supports', 'contradicts', 'causes', 'depends_on', 'analogous_to', 'references', 'transforms', 'custom'];

  var TYPE_COLORS = {
    note: '#94a3b8', concept: '#5b8cff', theory: '#c084fc', question: '#fbbf24',
    task: '#4ade80', source: '#4cc9f0', folder: '#ff9f43', other: '#a78bfa'
  };

  var STRUCTURE_STYLE = {
    color: '#7dd3fc', dashed: true, dashSize: 0.07, gapSize: 0.12, opacity: 0.55,
    arrow: 'end', width: 0.012, label: '结构/父子层 (mapParentId)'
  };

  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function isFiniteNum(v) { return typeof v === 'number' && isFinite(v); }

  function relationStyle(type) { return RELATION_STYLES[type] || RELATION_STYLES.custom; }
  function typeColor(type) { return TYPE_COLORS[type] || TYPE_COLORS.other; }
  function nodeColor(node) {
    var c = node && node.metadata && node.metadata.nodeColor;
    return typeof c === 'string' && c ? c : typeColor(node && node.type);
  }

  /* 3D default follows layouts[0].hiddenNodeIds; hidden is view-only. */
  function hiddenIds(doc) {
    var layout = doc && Array.isArray(doc.layouts) ? (doc.layouts.find(function (l) { return l && l.id === 'layout-main'; }) || doc.layouts[0]) : null;
    var ids = layout && Array.isArray(layout.hiddenNodeIds) ? layout.hiddenNodeIds : [];
    return Array.from(new Set(ids)).sort();
  }
  function isHidden(doc, id) { return hiddenIds(doc).indexOf(id) >= 0; }

  /* Phase 5E: mapId omitted -> first map (legacy single-map behavior). */
  function spatialMapOf(doc, mapId) {
    var maps = doc && Array.isArray(doc.spatialMaps) ? doc.spatialMaps : [];
    if (mapId) return maps.find(function (m) { return m && m.id === mapId; }) || null;
    return maps[0] || null;
  }
  function positionOf(doc, id, mapId) {
    var map = spatialMapOf(doc, mapId);
    var p = map && isObj(map.nodePositions) ? map.nodePositions[id] : null;
    if (!isObj(p) || p.status === 'unplaced') return null;
    if (!isFiniteNum(p.x) || !isFiniteNum(p.y) || !isFiniteNum(p.z)) return null;
    return {
      x: p.x, y: p.y, z: p.z,
      mode: p.mode === 'manual' ? 'manual' : 'auto',
      locked: p.locked === true || p.status === 'locked',
      status: p.status === 'locked' || p.locked === true ? 'locked' : 'placed'
    };
  }

  function allNodeIds(doc) {
    return (doc && Array.isArray(doc.nodes) ? doc.nodes : []).map(function (n) { return n && n.id; }).filter(Boolean).sort();
  }

  /* Visible nodes in 3D: hidden ids are excluded unless showHidden is true. */
  function visibleNodeIds(doc, opts) {
    var showHidden = !!(opts && opts.showHidden);
    var hidden = new Set(hiddenIds(doc));
    return allNodeIds(doc).filter(function (id) { return showHidden || !hidden.has(id); });
  }

  function placedNodeIds(doc, opts) {
    var mapId = opts && opts.mapId ? opts.mapId : null;
    return visibleNodeIds(doc, opts).filter(function (id) { return !!positionOf(doc, id, mapId); });
  }

  /* Unplaced nodes (missing entry or status 'unplaced'), regardless of hidden. */
  function unplacedNodeIds(doc, opts) {
    var mapId = opts && opts.mapId ? opts.mapId : null;
    return allNodeIds(doc).filter(function (id) { return !positionOf(doc, id, mapId); });
  }

  function asIdSet(ids) {
    if (ids instanceof Set) return ids;
    if (Array.isArray(ids)) return new Set(ids);
    return new Set(allNodeIds({ nodes: (ids && ids.nodes) || [] }));
  }

  function typeAllowed(type, relationTypes) {
    if (relationTypes === undefined || relationTypes === null) return true;
    if (relationTypes instanceof Set) return relationTypes.has(type);
    if (Array.isArray(relationTypes)) return relationTypes.indexOf(type) >= 0;
    if (isObj(relationTypes)) return relationTypes[type] === true;
    return true;
  }

  /* Layer map is additive (missing layer = allowed); explicit false hides it. */
  function layerAllowed(layer, layers) {
    if (layers === undefined || layers === null) return true;
    if (layers instanceof Set) return layers.has(layer);
    if (Array.isArray(layers)) return layers.indexOf(layer) >= 0;
    if (isObj(layers)) return layers[layer] !== false;
    return true;
  }

  function filterRelations(doc, opts) {
    var o = opts || {};
    if (o.enabled === false) return [];
    var visible = o.visibleIds !== undefined ? asIdSet(o.visibleIds) : null;
    var keep = o.keepRelationIds ? asIdSet(o.keepRelationIds) : null;
    var list = (doc && Array.isArray(doc.relations) ? doc.relations : []).filter(function (rel) {
      if (!rel) return false;
      if (visible && (!visible.has(rel.from) || !visible.has(rel.to))) return false;
      if (keep && keep.has(rel.id)) return true;
      if (!typeAllowed(rel.type, o.relationTypes)) return false;
      if (!layerAllowed(rel.layer || 'logic', o.relationLayers)) return false;
      return true;
    });
    return list.slice().sort(function (a, b) { return String(a.id).localeCompare(String(b.id)); });
  }

  /* Parent -> child structure edges from mapParentId (never logical relations). */
  function structureEdges(doc, visibleIds) {
    var visible = visibleIds !== undefined ? asIdSet(visibleIds) : null;
    var byId = new Map();
    (doc && Array.isArray(doc.nodes) ? doc.nodes : []).forEach(function (n) { if (n && n.id) byId.set(n.id, n); });
    var out = [];
    byId.forEach(function (n) {
      if (!n.mapParentId || n.mapParentId === n.id || !byId.has(n.mapParentId)) return;
      if (visible && (!visible.has(n.id) || !visible.has(n.mapParentId))) return;
      out.push({ id: 'struct:' + n.id, parentId: n.mapParentId, childId: n.id });
    });
    out.sort(function (a, b) { return a.childId.localeCompare(b.childId); });
    return out;
  }

  function normalizeDepth(depth) {
    if (depth === 'all') return 'all';
    var n = Number(depth);
    if (!isFinite(n) || n < 1) return 1;
    return Math.floor(n);
  }

  /* Neighborhood over logical relations + structure edges (undirected BFS). */
  function neighborhood(doc, selectedId, depth, opts) {
    var includeStructure = !(opts && opts.includeStructure === false);
    var result = { selectedId: selectedId || null, depth: normalizeDepth(depth), nodeIds: [], relationIds: [], structureEdgeIds: [] };
    var ids = allNodeIds(doc);
    if (!selectedId || ids.indexOf(selectedId) < 0) return result;
    var idSet = new Set(ids);
    var adj = new Map();
    function link(a, b) {
      if (!idSet.has(a) || !idSet.has(b) || a === b) return;
      if (!adj.has(a)) adj.set(a, new Set());
      if (!adj.has(b)) adj.set(b, new Set());
      adj.get(a).add(b);
      adj.get(b).add(a);
    }
    (doc.relations || []).forEach(function (rel) { if (rel) link(rel.from, rel.to); });
    var structs = includeStructure ? structureEdges(doc) : [];
    structs.forEach(function (e) { link(e.parentId, e.childId); });
    var visited = new Set([selectedId]);
    if (result.depth === 'all') {
      var queue = [selectedId];
      while (queue.length) {
        var cur = queue.shift();
        Array.from(adj.get(cur) || new Set()).sort().forEach(function (n) {
          if (!visited.has(n)) { visited.add(n); queue.push(n); }
        });
      }
    } else {
      var frontier = [selectedId];
      for (var d = 0; d < result.depth; d += 1) {
        var next = [];
        frontier.forEach(function (cur) {
          Array.from(adj.get(cur) || new Set()).sort().forEach(function (n) {
            if (!visited.has(n)) { visited.add(n); next.push(n); }
          });
        });
        frontier = next;
        if (!frontier.length) break;
      }
    }
    result.nodeIds = Array.from(visited).sort();
    result.relationIds = (doc.relations || []).filter(function (rel) {
      return rel && visited.has(rel.from) && visited.has(rel.to);
    }).map(function (rel) { return rel.id; }).sort();
    result.structureEdgeIds = includeStructure ? structs.filter(function (e) {
      return visited.has(e.parentId) && visited.has(e.childId);
    }).map(function (e) { return e.id; }).sort() : [];
    return result;
  }

  /* ---------------- label layout / LOD ---------------- */
  function estimateLabelWidth(title) {
    var s = String(title == null ? '' : title);
    var w = 0;
    for (var i = 0; i < s.length; i += 1) {
      w += s.charCodeAt(i) > 255 ? 12 : 6.5;
    }
    return Math.max(42, Math.min(220, Math.ceil(w) + 30));
  }

  /*
   * Greedy label placement with priority + rectangle overlap avoidance.
   * items: [{id, x, y, title, selected, neighbor, emphasis}]
   * opts: {width, height, enabled, maxLabels, margin}
   * Selected labels always win; neighbors/emphasis next; others are dropped when
   * they overlap or exceed maxLabels. Returns labels in priority order.
   */
  function computeLabelLayout(items, opts) {
    var o = opts || {};
    var width = Number(o.width) || 0;
    var height = Number(o.height) || 0;
    var margin = o.margin === undefined ? 40 : Number(o.margin);
    var maxLabels = o.maxLabels === undefined ? 60 : Math.max(0, Math.floor(Number(o.maxLabels) || 0));
    var enabled = o.enabled !== false;
    var labels = [];
    if (!enabled) {
      return { labels: (items || []).map(function (it) { return { id: it.id, x: it.x, y: it.y, w: estimateLabelWidth(it.title), h: 20, show: false, reason: 'disabled', priority: 0 }; }), shownCount: 0, total: (items || []).length };
    }
    var list = (items || []).map(function (it) {
      var priority = typeof it.priority === 'number' ? it.priority : (it.selected ? 1000 : (it.neighbor ? 500 : (it.emphasis ? 300 : 100)));
      return {
        id: it.id, x: Number(it.x) || 0, y: Number(it.y) || 0,
        w: estimateLabelWidth(it.title), h: 20, priority: priority,
        show: false, reason: null
      };
    });
    list.sort(function (a, b) { return (b.priority - a.priority) || String(a.id).localeCompare(String(b.id)); });
    var accepted = [];
    var shown = 0;
    var pad = 2;
    list.forEach(function (l) {
      if (l.x < -margin || l.x > width + margin || l.y < -margin || l.y > height + margin) {
        l.reason = 'offscreen';
        labels.push(l);
        return;
      }
      var rect = { x1: l.x - l.w / 2 - pad, y1: l.y - l.h - 2 - pad, x2: l.x + l.w / 2 + pad, y2: l.y + 2 + pad };
      var overlap = false;
      for (var i = 0; i < accepted.length; i += 1) {
        var a = accepted[i];
        if (!(rect.x2 < a.x1 || rect.x1 > a.x2 || rect.y2 < a.y1 || rect.y1 > a.y2)) { overlap = true; break; }
      }
      if (overlap && l.priority < 1000) {
        l.reason = 'overlap';
      } else if (shown >= maxLabels && l.priority < 1000) {
        l.reason = 'limit';
      } else {
        l.show = true;
        l.reason = null;
        accepted.push(rect);
        shown += 1;
      }
      labels.push(l);
    });
    return { labels: labels, shownCount: shown, total: list.length };
  }

  /* ---------------- axes / grid / camera ---------------- */
  function buildGridGeometry(opts) {
    var o = opts || {};
    var extent = o.extent === undefined ? 8 : Number(o.extent);
    var step = o.step === undefined ? 1 : Number(o.step);
    var z = o.z === undefined ? 0 : Number(o.z);
    if (!(extent > 0) || !(step > 0)) throw new Error('extent and step must be > 0');
    var grid = [];
    for (var v = -extent; v <= extent + 1e-9; v += step) {
      var c = Number(v.toFixed(6));
      grid.push([-extent, c, z, extent, c, z]);
      grid.push([c, -extent, z, c, extent, z]);
    }
    var axes = [
      { axis: 'x', from: [-extent, 0, z], to: [extent, 0, z], color: '#ef4444' },
      { axis: 'y', from: [0, -extent, z], to: [0, extent, z], color: '#22c55e' },
      { axis: 'z', from: [0, 0, 0], to: [0, 0, extent * 0.75], color: '#3b82f6' }
    ];
    return { grid: grid, axes: axes, extent: extent, step: step, z: z, coordinateSystem: 'cartesian3', upAxis: 'z' };
  }

  function cameraFit(points, opts) {
    var o = opts || {};
    var minRadius = o.minRadius === undefined ? 4 : Number(o.minRadius);
    var maxRadius = o.maxRadius === undefined ? 60 : Number(o.maxRadius);
    var defaultRadius = o.defaultRadius === undefined ? 12 : Number(o.defaultRadius);
    var pts = (points || []).filter(function (p) { return p && isFiniteNum(p.x) && isFiniteNum(p.y) && isFiniteNum(p.z); });
    if (!pts.length) return { target: { x: 0, y: 0, z: 0 }, radius: defaultRadius };
    var c = { x: 0, y: 0, z: 0 };
    pts.forEach(function (p) { c.x += p.x; c.y += p.y; c.z += p.z; });
    c.x /= pts.length; c.y /= pts.length; c.z /= pts.length;
    var maxDist = 0;
    pts.forEach(function (p) {
      var dx = p.x - c.x, dy = p.y - c.y, dz = p.z - c.z;
      maxDist = Math.max(maxDist, Math.sqrt(dx * dx + dy * dy + dz * dz));
    });
    var radius = Math.max(minRadius, Math.min(maxRadius, maxDist * 2.4 + 2));
    return { target: c, radius: radius };
  }

  function stats(doc, opts) {
    var mapId = opts && opts.mapId ? opts.mapId : null;
    var total = allNodeIds(doc).length;
    var placed = 0, locked = 0, manual = 0;
    allNodeIds(doc).forEach(function (id) {
      var p = positionOf(doc, id, mapId);
      if (!p) return;
      placed += 1;
      if (p.locked) locked += 1;
      if (p.mode === 'manual') manual += 1;
    });
    return {
      total: total,
      placed: placed,
      unplaced: total - placed,
      locked: locked,
      manual: manual,
      auto: placed - manual,
      hidden: hiddenIds(doc).length
    };
  }

  /* Combined view graph used by the 3D renderer; filters never mutate data. */
  function buildViewGraph(doc, opts) {
    var o = opts || {};
    var mapId = o.mapId || null;
    var showHidden = o.showHidden === true;
    var hidden = new Set(hiddenIds(doc));
    var visibleIds = visibleNodeIds(doc, { showHidden: showHidden });
    var visibleSet = new Set(visibleIds);
    var placedVisibleIds = visibleIds.filter(function (id) { return !!positionOf(doc, id, mapId); });
    var relations = filterRelations(doc, {
      visibleIds: visibleSet,
      relationTypes: o.relationTypes,
      relationLayers: o.relationLayers,
      keepRelationIds: o.keepRelationIds,
      enabled: o.showRelations !== false
    });
    var structs = o.showStructure === false ? [] : structureEdges(doc, visibleSet);
    return {
      mapId: mapId,
      visibleIds: visibleIds,
      placedVisibleIds: placedVisibleIds,
      relations: relations,
      structureEdges: structs,
      hiddenIds: Array.from(hidden).sort()
    };
  }

  return {
    RELATION_STYLES: RELATION_STYLES,
    RELATION_TYPES: RELATION_TYPES,
    TYPE_COLORS: TYPE_COLORS,
    STRUCTURE_STYLE: STRUCTURE_STYLE,
    relationStyle: relationStyle,
    typeColor: typeColor,
    nodeColor: nodeColor,
    hiddenIds: hiddenIds,
    isHidden: isHidden,
    positionOf: positionOf,
    allNodeIds: allNodeIds,
    visibleNodeIds: visibleNodeIds,
    placedNodeIds: placedNodeIds,
    unplacedNodeIds: unplacedNodeIds,
    filterRelations: filterRelations,
    structureEdges: structureEdges,
    neighborhood: neighborhood,
    estimateLabelWidth: estimateLabelWidth,
    computeLabelLayout: computeLabelLayout,
    buildGridGeometry: buildGridGeometry,
    cameraFit: cameraFit,
    stats: stats,
    buildViewGraph: buildViewGraph
  };
});
