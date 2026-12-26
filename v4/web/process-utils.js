/*
 * Knowledge Space v4 · Phase 5D — pure helpers for Processes (2D/3D derived view data)
 * and large-graph performance mode decisions. UMD: browser (window.V4ProcessUtils) + Node.
 * These functions never mutate the document and never create relations/nodes/positions.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.V4ProcessUtils = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var PROCESS_TYPES = ['deduction', 'experiment', 'synthesis', 'causal', 'other'];
  var PROCESS_STATUSES = ['draft', 'active', 'supported', 'refuted', 'archived'];

  var TYPE_META = {
    deduction: { label: '推导', icon: '⊢', color: '#7c9cff' },
    experiment: { label: '实验', icon: '⚗', color: '#4ade80' },
    synthesis: { label: '综合', icon: '⊕', color: '#c084fc' },
    causal: { label: '因果', icon: '→', color: '#fb923c' },
    other: { label: '其他', icon: '◆', color: '#94a3b8' }
  };
  var STATUS_META = {
    draft: { label: '草稿', color: '#94a3b8' },
    active: { label: '进行中', color: '#38bdf8' },
    supported: { label: '已支持', color: '#4ade80' },
    refuted: { label: '已反驳', color: '#f87171' },
    archived: { label: '已归档', color: '#6b7280' }
  };
  var INPUT_COLOR = '#38bdf8';
  var OUTPUT_COLOR = '#fbbf24';

  var NODE_THRESHOLD = 300;
  var RELATION_THRESHOLD = 600;
  var PROCESS_THRESHOLD = 100;

  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function typeMeta(type) { return TYPE_META[type] || TYPE_META.other; }
  function statusMeta(status) { return STATUS_META[status] || STATUS_META.draft; }

  function defaultLayoutOf(doc) {
    if (!doc || !Array.isArray(doc.layouts)) return null;
    return doc.layouts.find(function (l) { return l && l.id === 'layout-main'; }) || doc.layouts[0] || null;
  }
  function spatialMapOf(doc, mapId) {
    if (!doc || !Array.isArray(doc.spatialMaps) || !doc.spatialMaps.length) return null;
    if (mapId) return doc.spatialMaps.find(function (m) { return m && m.id === mapId; }) || null;
    return doc.spatialMaps[0] || null;
  }
  function nodeMapOf(doc) {
    var map = new Map();
    (doc && Array.isArray(doc.nodes) ? doc.nodes : []).forEach(function (n) { if (n && n.id) map.set(n.id, n); });
    return map;
  }

  /* Flattened ports in stable order: inputs then outputs. */
  function processPorts(proc) {
    var out = [];
    if (!isObj(proc)) return out;
    ['inputs', 'outputs'].forEach(function (side) {
      if (!Array.isArray(proc[side])) return;
      proc[side].forEach(function (port) {
        if (!isObj(port) || typeof port.nodeId !== 'string' || !port.nodeId) return;
        out.push({ side: side, nodeId: port.nodeId, role: typeof port.role === 'string' ? port.role : '' });
      });
    });
    return out;
  }

  function processPortCounts(proc) {
    var inputs = isObj(proc) && Array.isArray(proc.inputs) ? proc.inputs.length : 0;
    var outputs = isObj(proc) && Array.isArray(proc.outputs) ? proc.outputs.length : 0;
    return { inputs: inputs, outputs: outputs, total: inputs + outputs };
  }

  function processPortNodeIds(proc) {
    var seen = new Set();
    var out = [];
    processPorts(proc).forEach(function (p) {
      if (!seen.has(p.nodeId)) { seen.add(p.nodeId); out.push(p.nodeId); }
    });
    return out;
  }

  /*
   * Derived input/output links (never stored as relations):
   *   input port  -> node → process (dashed, blue)
   *   output port -> process → node (solid, amber)
   * opts.visibleIds: optional Set limiting links to visible nodes.
   * opts.includeMissing: when true missing nodes are still returned (flagged missing).
   */
  function processLinks(doc, proc, opts) {
    var o = opts || {};
    var nodes = o.nodeMap || nodeMapOf(doc);
    var links = [];
    processPorts(proc).forEach(function (p) {
      if (o.visibleIds && !o.visibleIds.has(p.nodeId)) return;
      var node = nodes.get(p.nodeId) || null;
      if (!node && !o.includeMissing) return;
      links.push({
        processId: proc.id,
        nodeId: p.nodeId,
        side: p.side,
        role: p.role,
        nodeTitle: node ? (node.title || '（无标题）') : '（节点缺失）',
        color: p.side === 'inputs' ? INPUT_COLOR : OUTPUT_COLOR,
        dashed: p.side === 'inputs',
        missing: !node
      });
    });
    return links;
  }

  /* 2D auto position = centroid of port nodes that have an explicit 2D layout position. */
  function processAutoPosition2D(doc, proc) {
    var layout = defaultLayoutOf(doc);
    var nodes = layout && isObj(layout.nodes) ? layout.nodes : {};
    var ids = processPortNodeIds(proc);
    var sx = 0, sy = 0, count = 0;
    ids.forEach(function (id) {
      var p = nodes[id];
      if (isObj(p) && isNum(p.x) && isNum(p.y)) { sx += p.x; sy += p.y; count += 1; }
    });
    if (!count) return { x: 0, y: 0, anchored: false, count: 0 };
    return { x: Math.round((sx / count) * 10) / 10, y: Math.round((sy / count) * 10) / 10, anchored: true, count: count };
  }

  /* 2D effective position: manual layout.processes[id] wins, otherwise derived centroid. */
  function processPosition2D(doc, proc) {
    var layout = defaultLayoutOf(doc);
    var manual = layout && isObj(layout.processes) && proc ? layout.processes[proc.id] : null;
    var auto = processAutoPosition2D(doc, proc);
    if (isObj(manual) && isNum(manual.x) && isNum(manual.y)) {
      return { x: manual.x, y: manual.y, manual: true, anchored: true, autoX: auto.x, autoY: auto.y, autoAnchored: auto.anchored, portNodeCount: auto.count };
    }
    return { x: auto.x, y: auto.y, manual: false, anchored: auto.anchored, autoX: auto.x, autoY: auto.y, autoAnchored: auto.anchored, portNodeCount: auto.count };
  }

  /*
   * 3D anchor = centroid of placed input/output port nodes in the active SpatialMap
   * (opts.mapId; omitted -> first map, legacy single-map behavior).
   * No processPositions are ever written. Processes with no placed visible port node
   * are not drawn in 3D and are listed as "no 3D anchor" in the panel.
   * opts.visibleIds: Set of node ids visible in 3D (already includes showHidden logic).
   * opts.showHidden: when true and visibleIds omitted, hidden ids are not excluded.
   */
  function processAnchor3D(doc, proc, opts) {
    var o = opts || {};
    var map = spatialMapOf(doc, o.mapId || null);
    var positions = map && isObj(map.nodePositions) ? map.nodePositions : {};
    var nodeMap = o.nodeMap || nodeMapOf(doc);
    var portIds = processPortNodeIds(proc);
    var placedNodeIds = [];
    var unplacedNodeIds = [];
    var excludedNodeIds = [];
    var missingNodeIds = [];
    var sx = 0, sy = 0, sz = 0;
    portIds.forEach(function (id) {
      if (!nodeMap.has(id)) { missingNodeIds.push(id); return; }
      if (o.visibleIds && !o.visibleIds.has(id)) { excludedNodeIds.push(id); return; }
      var p = positions[id];
      if (!isObj(p) || p.status === 'unplaced' || !isNum(p.x) || !isNum(p.y) || !isNum(p.z)) {
        unplacedNodeIds.push(id);
        return;
      }
      placedNodeIds.push(id);
      sx += p.x; sy += p.y; sz += p.z;
    });
    var anchored = placedNodeIds.length > 0;
    return {
      processId: proc && proc.id,
      anchored: anchored,
      x: anchored ? sx / placedNodeIds.length : 0,
      y: anchored ? sy / placedNodeIds.length : 0,
      z: anchored ? sz / placedNodeIds.length : 0,
      portNodeIds: portIds,
      placedNodeIds: placedNodeIds,
      unplacedNodeIds: unplacedNodeIds,
      excludedNodeIds: excludedNodeIds,
      missingNodeIds: missingNodeIds,
      placedCount: placedNodeIds.length,
      portCount: portIds.length
    };
  }

  /* Readable issues for process panel / modal (never throws). */
  function processIssues(doc, proc, opts) {
    var issues = [];
    var counts = processPortCounts(proc);
    if (counts.total === 0) issues.push({ code: 'no-ports', level: 'warn', text: '无端口：该过程没有输入/输出节点（不会自动删除，可编辑补充端口或删除过程）' });
    var nodeMap = nodeMapOf(doc);
    processPorts(proc).forEach(function (p) {
      if (!nodeMap.has(p.nodeId)) issues.push({ code: 'missing-node', level: 'error', text: (p.side === 'inputs' ? '输入' : '输出') + '端口引用不存在的节点：' + p.nodeId });
    });
    if (opts && opts.include3d) {
      var anchor = processAnchor3D(doc, proc, opts);
      if (!anchor.anchored && counts.total > 0) {
        var reasons = [];
        if (anchor.unplacedNodeIds.length) reasons.push('未放置 ' + anchor.unplacedNodeIds.length);
        if (anchor.excludedNodeIds.length) reasons.push('隐藏/不可见 ' + anchor.excludedNodeIds.length);
        if (anchor.missingNodeIds.length) reasons.push('缺失 ' + anchor.missingNodeIds.length);
        issues.push({ code: 'no-3d-anchor', level: 'info', text: '无 3D 锚点（' + (reasons.join('，') || '无已放置端口节点') + '）：3D 不绘制，不写入坐标' });
      }
    }
    return issues;
  }

  /* ---------------- performance mode (view-only; never writes knowledge) ---------------- */
  function perfModeFor(doc, preference) {
    var pref = preference === 'full' || preference === 'compact' ? preference : 'auto';
    var nodeCount = doc && Array.isArray(doc.nodes) ? doc.nodes.length : 0;
    var relationCount = doc && Array.isArray(doc.relations) ? doc.relations.length : 0;
    var processCount = doc && Array.isArray(doc.processes) ? doc.processes.length : 0;
    var reasons = [];
    if (nodeCount > NODE_THRESHOLD) reasons.push('节点 ' + nodeCount + ' > ' + NODE_THRESHOLD);
    if (relationCount > RELATION_THRESHOLD) reasons.push('关系 ' + relationCount + ' > ' + RELATION_THRESHOLD);
    if (processCount > PROCESS_THRESHOLD) reasons.push('过程 ' + processCount + ' > ' + PROCESS_THRESHOLD);
    var autoCompact = reasons.length > 0;
    var effective = pref === 'full' ? 'full' : (pref === 'compact' ? 'compact' : (autoCompact ? 'compact' : 'full'));
    return {
      preference: pref,
      effective: effective,
      autoCompact: autoCompact,
      overridden: pref !== 'auto',
      nodeCount: nodeCount,
      relationCount: relationCount,
      processCount: processCount,
      thresholds: { nodes: NODE_THRESHOLD, relations: RELATION_THRESHOLD, processes: PROCESS_THRESHOLD },
      reasons: reasons
    };
  }

  return {
    PROCESS_TYPES: PROCESS_TYPES,
    PROCESS_STATUSES: PROCESS_STATUSES,
    TYPE_META: TYPE_META,
    STATUS_META: STATUS_META,
    INPUT_COLOR: INPUT_COLOR,
    OUTPUT_COLOR: OUTPUT_COLOR,
    NODE_THRESHOLD: NODE_THRESHOLD,
    RELATION_THRESHOLD: RELATION_THRESHOLD,
    PROCESS_THRESHOLD: PROCESS_THRESHOLD,
    typeMeta: typeMeta,
    statusMeta: statusMeta,
    processPorts: processPorts,
    processPortCounts: processPortCounts,
    processPortNodeIds: processPortNodeIds,
    processLinks: processLinks,
    processAutoPosition2D: processAutoPosition2D,
    processPosition2D: processPosition2D,
    processAnchor3D: processAnchor3D,
    processIssues: processIssues,
    perfModeFor: perfModeFor
  };
});
