/*
 * Knowledge Space v4 · Phase 3 — 2D mind map + file resources + 3D SpatialMap view,
 * manual 3D positions and layout engine preview/confirm frontend.
 * Depends on /model.js, /spatial-layout.js, /spatial-scene.js, /spatial3d.js and
 * /vendor/three.min.js (all local; no framework, no external network).
 */
(function () {
  'use strict';

  var M = window.V4Model;
  var SL = window.V4SpatialLayout;
  var SS = window.V4SpatialScene;
  var S3 = window.V4Spatial3D;
  var SG = window.V4SectionGeometry;
  var SW = window.V4SectionWorkspace;
  var SE = window.V4SpatialEdit || null;
  var TI = window.V4TextIndex || null;
  var PR = window.V4PdfReader || null;
  var PU = window.V4PathUtils || null;
  var PX = window.V4ProcessUtils || null;
  var SVG_NS = 'http://www.w3.org/2000/svg';

  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function defaultRelationTypeFilter() {
    var o = {};
    (SS ? SS.RELATION_TYPES : M.RELATION_TYPES).forEach(function (t) { o[t] = true; });
    return o;
  }
  function fmtCoord(n) {
    if (typeof n !== 'number' || !isFinite(n)) return '—';
    return Number(n.toFixed(4)).toString();
  }
  function fmtNum(n, digits) {
    if (typeof n !== 'number' || !isFinite(n)) return '—';
    return n.toFixed(digits === undefined ? 4 : digits);
  }

  function $(id) { return document.getElementById(id); }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function nowMs() { return Date.now(); }
  function isFiniteNum(v) { return typeof v === 'number' && isFinite(v); }

  var TYPE_META = {
    note: { icon: '≡', label: '笔记', color: '#94a3b8' },
    concept: { icon: '◆', label: '概念', color: '#5b8cff' },
    theory: { icon: '✦', label: '理论', color: '#c084fc' },
    question: { icon: '?', label: '问题', color: '#fbbf24' },
    task: { icon: '✓', label: '任务', color: '#4ade80' },
    source: { icon: '↗', label: '来源', color: '#4cc9f0' },
    folder: { icon: '▸', label: '文件夹', color: '#ff9f43' },
    other: { icon: '•', label: '其他', color: '#a78bfa' }
  };
  function typeMeta(t) { return TYPE_META[t] || TYPE_META.other; }

  var REL_META = {
    contains: { label: '包含', color: '#9ca3af', dash: '', arrow: 'none' },
    supports: { label: '支持', color: '#4ade80', dash: '', arrow: 'end' },
    contradicts: { label: '矛盾', color: '#f87171', dash: '6 4', arrow: 'end' },
    causes: { label: '导致', color: '#fb923c', dash: '', arrow: 'end' },
    depends_on: { label: '依赖', color: '#38bdf8', dash: '', arrow: 'end' },
    analogous_to: { label: '类比', color: '#c084fc', dash: '', arrow: 'both' },
    references: { label: '引用', color: '#94a3b8', dash: '2 4', arrow: 'none' },
    transforms: { label: '转化', color: '#f472b6', dash: '8 3', arrow: 'end' },
    custom: { label: '自定义', color: '#facc15', dash: '', arrow: 'end' }
  };
  function relMeta(t) { return REL_META[t] || REL_META.custom; }

  var RES_KIND_META = {
    'onenote-page': { tag: 'ON', label: 'OneNote 页面引用' },
    'onenote-section': { tag: 'ONS', label: 'OneNote 分区引用' },
    pdf: { tag: 'PDF', label: 'PDF' },
    txt: { tag: 'TXT', label: '文本' },
    markdown: { tag: 'MD', label: 'Markdown' },
    image: { tag: 'IMG', label: '图片' },
    url: { tag: 'URL', label: '网页链接' },
    folder: { tag: 'DIR', label: '文件夹' },
    file: { tag: 'FILE', label: '文件' }
  };
  function resKindMeta(k) { return RES_KIND_META[k] || { tag: 'RES', label: k }; }

  var ROLE_LABELS = { source: '来源', evidence: '证据', draft: '草稿', output: '产出', reference: '参考', other: '其他' };
  function roleLabel(r) { return ROLE_LABELS[r] ? ROLE_LABELS[r] + ' (' + r + ')' : r; }

  var FILE_KINDS = ['pdf', 'txt', 'markdown', 'image', 'file', 'folder'];
  var PREVIEW_KINDS = ['txt', 'markdown', 'image'];
  var OPEN_KINDS = ['pdf', 'txt', 'markdown', 'image', 'file', 'folder', 'url'];
  function isFileKind(kind) { return FILE_KINDS.indexOf(kind) >= 0; }
  function isPreviewable(kind) { return PREVIEW_KINDS.indexOf(kind) >= 0; }
  function isOpenable(kind) { return OPEN_KINDS.indexOf(kind) >= 0; }

  var state = {
    doc: M.createEmptyKnowledge(),
    revision: 0,
    exists: false,
    readonly: false,
    serverReadonly: false,
    ready: false,
    dirty: false,
    saving: false,
    selectedId: null,
    selectedIds: new Set(),
    selectedRelationId: null,
    relationModal: null,
    relationPick: null,
    parentPick: null,
    sidebarTab: 'detail',
    marquee: null,
    collapsed: new Set(),
    history: [],
    future: [],
    view: { panX: 0, panY: 0, zoom: 1 },
    loadError: null,
    conflict: null,
    drag: null,
    processDrag: null,
    pan: null,
    suppressClick: false,
    touch: {
      points: new Map(),
      pinch: null,
      singlePan: null,
      longTimer: null,
      longFired: false,
      suppressDrag: false,
      pinchSession: false,
      suppressTimer: null,
      menuGuardUntil: 0,
      longReleaseGuardUntil: 0
    },
    contextNodeId: null,
    resourceCtx: null,
    resourceStatus: {},
    lastStatusJson: '',
    previewCtx: null,
    relocateCtx: null,
    textIndex: {
      loaded: false,
      exists: false,
      corrupted: false,
      errors: [],
      index: null,
      size: 0,
      building: false,
      cancel: false,
      progress: null,
      lastSummary: null
    },
    pdfReader: null,
    thumbNonce: 0,
    pickerBusy: false,
    viewMode: '2d',
    sectionSelectedId: null,
    sectionModal: null,
    workspace: {
      open: false,
      sectionId: null,
      returnMode: '3d',
      view: { scale: 1, offsetX: 0, offsetY: 0 },
      fitPending: true,
      hideHiddenMembers: false,
      includeStructure: false,
      portInfo: null,
      selectedPortNodeId: null,
      model: null,
      hitNodes: [],
      hitPorts: [],
      drag: null
    },
    view3d: {
      showHidden: false,
      showRelations: true,
      showStructure: true,
      showSections: true,
      showProcesses: true,
      relationTypes: defaultRelationTypeFilter(),
      labelsEnabled: true,
      neighborDepth: 1,
      preview: null,
      controller: null,
      entered: false
    },
    spatialEdit: {
      tool: 'browse',
      constraint: 'xy',
      snap: 0.25,
      angleSnap: 15,
      dragging: null,
      hover: null,
      lastHudLive: ''
    },
    /* Phase 5C — shared view-only relation filter (types live in view3d.relationTypes) */
    relationFilter: {
      layers: {}
    },
    pathExplore: {
      start: '',
      end: '',
      directed: true,
      maxHops: 6,
      includeStructure: false,
      ignoreFilter: false,
      result: null,
      activeIndex: -1,
      highlight: null,
      loading: false,
      staleNote: ''
    },
    onenote: {
      open: false,
      loading: false,
      importing: false,
      statusLoaded: false,
      status: null,
      error: null,
      notebooks: [],
      pageCount: 0,
      truncated: false,
      pageIndex: {},
      expandedNotebooks: {},
      expandedSections: {},
      search: '',
      preview: null,
      previewLoading: false
    },
    /* Phase 5D — processes (view selection + modal draft) and view-only performance mode */
    processes: {
      selectedId: null,
      show: true,
      showLinks: true,
      modal: null
    },
    perf: {
      preference: 'auto',
      effective: 'full',
      info: null,
      loadMs: null,
      first2dMs: null,
      first3dMs: null,
      last3dMs: null
    },
    /* Phase 5E — multi SpatialMap (view state; never written to knowledge) */
    activeMapId: null,
    mapModal: null,
    /* internal render caches (never written to doc) */
    _render: {
      nodeDoc: null, nodeSig: '', nodeCards: new Map(),
      edgeDoc: null, edgeSig: '',
      pathSelectDoc: null,
      onenoteStatusDoc: null
    }
  };

  /* ---------------- Phase 5C helpers: relation filter / path highlight / OneNote ---------------- */
  function relTypeAllowed(type) {
    return state.view3d.relationTypes[type] !== false;
  }
  function relLayerAllowed(layer) {
    var l = layer || 'logic';
    return state.relationFilter.layers[l] !== false;
  }
  function relationPassesFilter(rel) {
    if (!rel) return false;
    if (state.view3d.showRelations === false) return false;
    if (!relTypeAllowed(rel.type)) return false;
    if (!relLayerAllowed(rel.layer || 'logic')) return false;
    return true;
  }
  function filteredRelations() {
    return (state.doc.relations || []).filter(relationPassesFilter);
  }
  function distinctRelationLayers() {
    var set = new Set();
    (state.doc.relations || []).forEach(function (r) { if (r) set.add(r.layer || 'logic'); });
    if (!set.size) set.add('logic');
    return Array.from(set).sort();
  }
  function relationFilterSummary() {
    var rels = state.doc.relations || [];
    var shown = 0;
    var hiddenByType = {};
    var hiddenByLayer = {};
    var hiddenTypeCount = 0;
    var hiddenLayerCount = 0;
    rels.forEach(function (rel) {
      if (!rel) return;
      var typeOk = relTypeAllowed(rel.type);
      var layerOk = relLayerAllowed(rel.layer || 'logic');
      if (state.view3d.showRelations !== false && typeOk && layerOk) shown += 1;
      else {
        if (!typeOk) { hiddenByType[rel.type] = true; }
        if (!layerOk) { hiddenByLayer[rel.layer || 'logic'] = true; }
      }
    });
    (M.RELATION_TYPES || []).forEach(function (t) { if (!relTypeAllowed(t)) hiddenTypeCount += 1; });
    distinctRelationLayers().forEach(function (l) { if (!relLayerAllowed(l)) hiddenLayerCount += 1; });
    return {
      total: rels.length,
      shown: shown,
      hidden: rels.length - shown,
      hiddenTypeCount: hiddenTypeCount,
      hiddenLayerCount: hiddenLayerCount,
      showRelations: state.view3d.showRelations !== false,
      hiddenByType: Object.keys(hiddenByType).sort(),
      hiddenByLayer: Object.keys(hiddenByLayer).sort()
    };
  }
  function pathHighlightSets(hl) {
    if (!hl) return null;
    var nodes = new Set(hl.nodeIds || []);
    var rels = new Set(hl.relationIds || []);
    var structs = new Set(hl.structureEdgeIds || []);
    if (!nodes.size && !rels.size && !structs.size) return null;
    return { nodes: nodes, rels: rels, structs: structs };
  }
  /* ---------------- Phase 5D helpers: processes + view-only performance mode ---------------- */
  function procTypeMeta(t) {
    if (PX) return PX.typeMeta(t);
    return { label: t || '其他', icon: '◆', color: '#7c9cff' };
  }
  function procStatusMeta(s) {
    if (PX) return PX.statusMeta(s);
    return { label: s || '草稿', color: '#38bdf8' };
  }
  function selectedProcess() {
    if (!state.processes.selectedId) return null;
    return M.findProcess(state.doc, state.processes.selectedId);
  }
  function processPortNodeSet(proc) {
    var set = new Set();
    if (!proc) return set;
    ['inputs', 'outputs'].forEach(function (side) {
      if (!Array.isArray(proc[side])) return;
      proc[side].forEach(function (p) { if (p && p.nodeId) set.add(p.nodeId); });
    });
    return set;
  }
  function processPositionOf(proc) {
    if (!proc) return { x: 0, y: 0, manual: false, anchored: false };
    if (PX) return PX.processPosition2D(state.doc, proc);
    var layout = M.defaultLayout(state.doc);
    var pos = layout && layout.processes && layout.processes[proc.id];
    if (pos && isFiniteNum(pos.x) && isFiniteNum(pos.y)) return { x: pos.x, y: pos.y, manual: true, anchored: true };
    return { x: 0, y: 0, manual: false, anchored: false };
  }
  /* ---------------- Phase 5E: multi SpatialMap (active map is view state only) ---------------- */
  function activeMapId() {
    var id = M.resolveActiveMapId(state.doc, state.activeMapId);
    if (id !== state.activeMapId) state.activeMapId = id;
    return id || M.DEFAULT_SPATIAL_MAP_ID;
  }
  function activeMapObj() {
    return M.spatialMapOf(state.doc, activeMapId());
  }
  function sectionsOfActiveMap() {
    var mapId = activeMapId();
    return M.researchSectionsOf(state.doc).filter(function (s) { return (s.mapId || M.DEFAULT_SPATIAL_MAP_ID) === mapId; });
  }
  function sectionBelongsToActiveMap(sec) {
    return !!sec && (sec.mapId || M.DEFAULT_SPATIAL_MAP_ID) === activeMapId();
  }
  function cancelActive3dDrag() {
    if (!state.spatialEdit.dragging) return;
    var c = state.view3d.controller;
    if (c && typeof c.cancelDrag === 'function') {
      try { c.cancelDrag(); } catch (e) { /* ignore */ }
    }
    if (state.spatialEdit.dragging) {
      state.spatialEdit.dragging = null;
      state.spatialEdit.lastHudLive = '';
    }
  }
  function closeMapModal() {
    if ($('mapModal')) $('mapModal').hidden = true;
    state.mapModal = null;
  }
  /* Safe cancellation before switching/creating/deleting maps: never write to the wrong map. */
  function prepareMapTransition() {
    cancelActive3dDrag();
    if (state.view3d.preview) {
      state.view3d.preview = null;
      if ($('layoutPreviewModal')) $('layoutPreviewModal').hidden = true;
    }
    if (state.sectionModal) {
      if ($('sectionModal')) $('sectionModal').hidden = true;
      state.sectionModal = null;
    }
    closeMapModal();
    if (state.workspace.open) {
      state.workspace.open = false;
      state.workspace.portInfo = null;
      state.workspace.selectedPortNodeId = null;
      state.workspace.drag = null;
    }
    state.sectionSelectedId = null;
  }
  function syncMapControls() {
    var maps = state.doc && Array.isArray(state.doc.spatialMaps) ? state.doc.spatialMaps : [];
    var ro = state.readonly === true;
    var cur = activeMapId();
    var sel = $('mapSelect');
    if (sel) {
      var html;
      if (maps.length) {
        html = maps.map(function (m) {
          return '<option value="' + escHtml(m.id) + '">' + escHtml((m.name || m.id) + (m.id === cur ? '（当前）' : '')) + '</option>';
        }).join('');
      } else {
        html = '<option value="map-main">默认空间（map-main）</option>';
      }
      if (sel.innerHTML !== html) sel.innerHTML = html;
      sel.value = cur;
      sel.disabled = false;
    }
    var qsel = $('sp3QuickMap');
    if (qsel) {
      var qhtml;
      if (maps.length) {
        qhtml = maps.map(function (m) { return '<option value="' + escHtml(m.id) + '">' + escHtml(m.name || m.id) + '</option>'; }).join('');
      } else {
        qhtml = '<option value="map-main">默认空间（map-main）</option>';
      }
      if (qsel.innerHTML !== qhtml) qsel.innerHTML = qhtml;
      qsel.value = cur;
      qsel.disabled = false;
    }
    if ($('btnMapNew')) $('btnMapNew').disabled = ro;
    if ($('btnMapRename')) $('btnMapRename').disabled = ro || !maps.length;
    if ($('btnMapDuplicate')) $('btnMapDuplicate').disabled = ro || !maps.length;
    if ($('btnMapDelete')) $('btnMapDelete').disabled = ro || maps.length <= 1;
  }
  function setActiveMap(mapId, opts) {
    var o = opts || {};
    if (!state.doc || !Array.isArray(state.doc.spatialMaps)) return false;
    var map = state.doc.spatialMaps.find(function (m) { return m && m.id === mapId; });
    if (!map) { toast('空间不存在', 'error', 1800); return false; }
    if (state.activeMapId === mapId) { syncMapControls(); return true; }
    prepareMapTransition();
    state.activeMapId = mapId;
    if (state.viewMode !== '3d') state.viewMode = '3d';
    applyViewMode();
    renderAll();
    var c = state.view3d.controller;
    if (c && c.available && c.available() && state.viewMode === '3d' && !state.workspace.open) {
      var camOk = false;
      if (map.camera && typeof map.camera === 'object' && typeof c.setCamera === 'function') camOk = c.setCamera(map.camera);
      if (!camOk) {
        if (typeof c.resetCamera === 'function') c.resetCamera();
        var st = SS ? SS.stats(state.doc, { mapId: mapId }) : null;
        if (st && st.placed > 0 && typeof c.fit === 'function') c.fit();
      }
    }
    syncMapControls();
    if (!o.silent) toast('已切换到空间「' + (map.name || map.id) + '」（仅视图状态，不写数据）', '', 1800);
    return true;
  }
  function showMapErrors(errs) {
    var box = $('mapFormErrors');
    if (!box) return;
    if (!errs || !errs.length) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    box.innerHTML = errs.map(function (e) { return '<div>· ' + escHtml(e) + '</div>'; }).join('');
  }
  function openMapModal(mode) {
    if (state.readonly) { toast('只读模式：不能新建/重命名/复制/删除空间', 'error', 2200); return; }
    if (mode !== 'new' && mode !== 'rename' && mode !== 'duplicate') return;
    var map = activeMapObj();
    if ((mode === 'rename' || mode === 'duplicate') && !map) { toast('当前没有可操作的空间（旧文档默认 map-main）', 'error', 2200); return; }
    state.mapModal = { mode: mode, mapId: map ? map.id : null };
    $('mapModalTitle').textContent = mode === 'new' ? '新建空间' : (mode === 'rename' ? '重命名空间' : '复制当前空间');
    var maps = state.doc.spatialMaps || [];
    $('mapNameInput').value = mode === 'rename' ? (map.name || map.id) : (mode === 'duplicate' ? ((map.name || map.id) + ' 副本') : ('空间 ' + (maps.length + 1)));
    $('mapModalHint').textContent = mode === 'new'
      ? '新建空白空间：不复制 3D 坐标、相机或截面；节点/关系/过程全局共享。创建后可点击「初始化当前空间布局」为它分配坐标。'
      : (mode === 'rename' ? '仅修改空间名称；不改坐标、截面、相机或 active 视图。'
        : '复制当前空间的 3D 坐标、相机与绑定截面（生成独立新 id 的截面）；不会复制节点/关系/过程。');
    showMapErrors([]);
    $('btnMapSave').disabled = state.readonly;
    openModal('mapModal');
    setTimeout(function () { try { $('mapNameInput').focus(); $('mapNameInput').select(); } catch (e) { /* ignore */ } }, 0);
  }
  function saveMapModal() {
    if (!state.mapModal) return;
    if (state.readonly) { toast('只读模式：不能修改空间', 'error', 2000); return; }
    var name = String($('mapNameInput').value || '').trim();
    if (!name) { showMapErrors(['空间名称不能为空']); return; }
    var mode = state.mapModal.mode;
    var mapId = state.mapModal.mapId;
    var res;
    if (mode === 'new') res = commitOp(function (d) { return M.createSpatialMap(d, { name: name }, nowMs()); });
    else if (mode === 'rename') res = commitOp(function (d) { return M.renameSpatialMap(d, mapId, name, nowMs()); });
    else if (mode === 'duplicate') res = commitOp(function (d) { return M.duplicateSpatialMap(d, mapId, { name: name }, nowMs()); });
    if (!res) return;
    closeMapModal();
    if (mode === 'rename') {
      renderAll();
      toast('已重命名空间为「' + name + '」（需保存）', 'ok', 2000);
    } else {
      setActiveMap(res.mapId, { silent: true });
      toast(mode === 'duplicate'
        ? ('已复制为新空间「' + name + '」并切换（' + (res.sectionIds ? res.sectionIds.length : 0) + ' 个截面独立复制；需保存）')
        : ('已新建空白空间「' + name + '」并切换；可点击「初始化当前空间布局」分配坐标（需保存）'), 'ok', 2600);
    }
  }
  function confirmDeleteActiveMap() {
    if (!guardEdit()) return;
    var map = activeMapObj();
    if (!map) { toast('没有可删除的空间', 'error', 1800); return; }
    var maps = state.doc.spatialMaps || [];
    if (maps.length <= 1) { toast('不能删除最后一个空间', 'error', 2200); return; }
    var secs = M.researchSectionsOf(state.doc).filter(function (s) { return (s.mapId || M.DEFAULT_SPATIAL_MAP_ID) === map.id; });
    askConfirm('删除空间「' + (map.name || map.id) + '」？\n\n将删除该空间的 3D 坐标、相机，以及 ' + secs.length + ' 个绑定研究截面（' + (secs.map(function (s) { return s.name; }).join('、') || '无') + '）。\n不会删除节点、关系、过程、资源或 2D 导图；其它空间不受影响；可撤销；需保存。').then(function (ok) {
      if (!ok) return;
      var delId = map.id;
      var res = commitOp(function (d) { return M.deleteSpatialMap(d, delId, nowMs()); });
      if (!res) return;
      var nextId = M.resolveActiveMapId(state.doc, null);
      prepareMapTransition();
      state.activeMapId = nextId;
      applyViewMode();
      renderAll();
      var c = state.view3d.controller;
      if (c && c.available && c.available() && state.viewMode === '3d' && !state.workspace.open) {
        var nm = activeMapObj();
        var camOk = !!(nm && nm.camera && typeof nm.camera === 'object' && typeof c.setCamera === 'function' && c.setCamera(nm.camera));
        if (!camOk) {
          if (typeof c.resetCamera === 'function') c.resetCamera();
          var st = SS ? SS.stats(state.doc, { mapId: activeMapId() }) : null;
          if (st && st.placed > 0 && typeof c.fit === 'function') c.fit();
        }
      }
      toast('已删除空间「' + (map.name || map.id) + '」' + (res.deletedSectionIds && res.deletedSectionIds.length ? ('及 ' + res.deletedSectionIds.length + ' 个截面') : '') + '；已切换到「' + ((activeMapObj() && (activeMapObj().name || activeMapObj().id)) || '默认') + '」（可撤销；需保存）', 'ok', 3000);
    });
  }
  function perfInfoNow() {
    if (PX) return PX.perfModeFor(state.doc, state.perf.preference);
    var n = (state.doc.nodes || []).length;
    var r = (state.doc.relations || []).length;
    var auto = n > 300 || r > 600;
    var pref = state.perf.preference;
    var eff = pref === 'full' ? 'full' : (pref === 'compact' ? 'compact' : (auto ? 'compact' : 'full'));
    return { preference: pref, effective: eff, autoCompact: auto, overridden: pref !== 'auto', nodeCount: n, relationCount: r, processCount: (state.doc.processes || []).length, thresholds: { nodes: 300, relations: 600, processes: 100 }, reasons: auto ? ['超过阈值'] : [] };
  }
  function refreshPerfState() {
    var info = perfInfoNow();
    state.perf.info = info;
    state.perf.effective = info.effective;
    document.body.classList.toggle('perf-compact', info.effective === 'compact');
    return info;
  }
  function updatePerfUi() {
    var info = state.perf.info || refreshPerfState();
    var compact = info.effective === 'compact';
    var badge = $('perfBadge');
    if (badge) {
      badge.hidden = false;
      badge.className = 'perf-badge' + (compact ? '' : ' full');
      badge.textContent = compact ? ('性能模式 · ' + info.nodeCount + ' 节点 / ' + info.relationCount + ' 关系') : ('详细模式 · ' + info.nodeCount + ' 节点');
      badge.title = compact ? ('大图性能模式已启用（' + (info.reasons.join('；') || '手动') + '）：2D 省略摘要/关系标签，3D 精简标签/关系几何；仅视图状态，不写数据') : '详细模式：完整标签/摘要/几何（仅视图状态）';
    }
    var stats = $('perfStats');
    if (stats) {
      stats.innerHTML = '当前：<b>' + (compact ? '性能（精简）' : '详细（完整）') + '</b> · 偏好：' + escHtml(info.preference) +
        ' · 节点 ' + info.nodeCount + ' / 关系 ' + info.relationCount + ' / 过程 ' + info.processCount +
        (info.autoCompact ? ' · 自动阈值已触发（' + escHtml(info.reasons.join('；')) + '）' : '') +
        (state.perf.loadMs != null ? ' · 加载 ' + Math.round(state.perf.loadMs) + 'ms' : '') +
        (state.perf.first2dMs != null ? ' · 2D 首帧 ' + Math.round(state.perf.first2dMs) + 'ms' : '') +
        (state.perf.first3dMs != null ? ' · 3D 首帧 ' + Math.round(state.perf.first3dMs) + 'ms' : '');
    }
    var sel = $('perfMode');
    if (sel && sel.value !== state.perf.preference) sel.value = state.perf.preference;
  }
  function onenoteStatusText() {
    var st = state.onenote.status;
    if (!st) return state.onenote.error ? ('检测失败：' + state.onenote.error) : '尚未检测';
    if (st.available) return 'OneNote 可用' + (st.version ? ' · 版本 ' + st.version : '') + '（只读连接器）';
    var why = st.message || st.reason || '未检测到 OneNote';
    if (st.disabled) return 'OneNote 连接器已禁用：' + why + '。应用其它功能不受影响。';
    return '未检测到 OneNote / 连接器不可用：' + why + '。应用其它功能不受影响。';
  }

  var toastTimer = null;
  function toast(msg, kind, ms) {
    var el = $('toast');
    el.textContent = msg;
    el.className = kind || '';
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, ms || 2200);
  }

  function guardEdit() {
    if (state.readonly) { toast('只读模式：不能修改或保存', 'error'); return false; }
    return true;
  }

  function statusOf(resourceId) {
    return state.resourceStatus && state.resourceStatus[resourceId] ? state.resourceStatus[resourceId] : null;
  }

  async function refreshStatuses(showToast) {
    try {
      var resp = await fetch('/api/resources/status', { cache: 'no-store' });
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !data.ok) {
        if (showToast) toast('状态检查失败：' + (data.message || data.error || ('HTTP ' + resp.status)), 'error', 3000);
        return;
      }
      state.resourceStatus = data.status || {};
      var sig = JSON.stringify(state.resourceStatus);
      if (sig !== state.lastStatusJson) {
        state.lastStatusJson = sig;
        renderAll();
      }
      if (showToast) toast('文件状态已检查', 'ok', 1400);
    } catch (e) {
      if (showToast) toast('状态检查失败：' + e.message, 'error', 3000);
    }
  }

  async function pickLocalFile() {
    if (state.pickerBusy) return null;
    state.pickerBusy = true;
    try {
      var resp = await fetch('/api/fs/pick-file', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      var data = await resp.json().catch(function () { return {}; });
      if (resp.ok && data.ok) return data;
      if (data.error === 'cancelled') return null;
      toast((data.message || '无法打开系统文件选择') + ' 请手动填写路径。', 'error', 3200);
      return null;
    } catch (e) {
      toast('选择本地文件失败：' + e.message + ' 请手动填写路径。', 'error', 3200);
      return null;
    } finally {
      state.pickerBusy = false;
    }
  }

  async function copyToManaged(resourceId, sourcePath, fileName) {
    try {
      var body = { resourceId: resourceId, sourcePath: sourcePath };
      if (fileName) body.fileName = fileName;
      var resp = await fetch('/api/files/managed', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !data.ok) {
        toast('复制到托管目录失败：' + (data.message || data.error || ('HTTP ' + resp.status)), 'error', 3600);
        return null;
      }
      return data;
    } catch (e) {
      toast('复制到托管目录失败：' + e.message, 'error', 3600);
      return null;
    }
  }

  /* ---------------- status / readonly ---------------- */
  function updateStatus() {
    var el = $('saveStatus');
    if (!state.ready) { el.textContent = '加载中…'; el.className = 'status-pill'; return; }
    if (state.readonly) {
      el.textContent = '只读 · rev ' + state.revision;
      el.className = 'status-pill';
    } else if (state.saving) {
      el.textContent = '保存中…';
      el.className = 'status-pill saving';
    } else if (state.conflict) {
      el.textContent = '保存冲突 · rev ' + state.revision;
      el.className = 'status-pill error';
    } else if (state.dirty) {
      el.textContent = '未保存的修改' + (state.exists ? ' · rev ' + state.revision : ' · 新库');
      el.className = 'status-pill dirty';
    } else {
      el.textContent = (state.exists ? '已保存' : '空库（尚未保存）') + ' · rev ' + state.revision;
      el.className = 'status-pill saved';
    }
  }

  function updateToolbar() {
    var ro = state.readonly;
    var hasSel = !!(state.selectedId && M.findNode(state.doc, state.selectedId));
    $('btnNewRoot').disabled = ro || !state.ready;
    $('btnNewChild').disabled = ro || !state.ready || !hasSel;
    $('btnNewSibling').disabled = ro || !state.ready || !hasSel;
    $('btnEmptyNewRoot').disabled = ro;
    $('btnUndo').disabled = ro || state.history.length === 0;
    $('btnRedo').disabled = ro || state.future.length === 0;
    $('btnSave').disabled = ro || state.saving || !state.ready;
    $('btnReload').disabled = state.saving;
    if ($('btnSecNew')) $('btnSecNew').disabled = ro || !state.ready;
  }

  function applyReadonlyUI() {
    document.body.classList.toggle('readonly', state.readonly);
    $('readonlyBadge').hidden = !state.readonly;
    $('readonlyBanner').hidden = !state.readonly;
    updateToolbar();
    updateStatus();
  }

  function showConflict(msg) {
    state.conflict = state.conflict || { message: msg };
    $('conflictText').textContent = msg || '保存冲突：数据已在别处更新，请重新加载。';
    $('conflictBanner').hidden = false;
    updateStatus();
  }
  function hideConflict() {
    state.conflict = null;
    $('conflictBanner').hidden = true;
  }
  function showLoadError(msg) {
    $('loadErrorText').textContent = msg || '加载失败';
    $('loadErrorBanner').hidden = false;
  }
  function hideLoadError() { $('loadErrorBanner').hidden = true; }

  /* ---------------- history / mutations ---------------- */
  function afterChange() {
    state.activeMapId = M.resolveActiveMapId(state.doc, state.activeMapId);
    if (state.selectedId && !M.findNode(state.doc, state.selectedId)) state.selectedId = null;
    if (state.relationModal && state.relationModal.relationId && !M.findRelation(state.doc, state.relationModal.relationId)) {
      $('relationModal').hidden = true;
      state.relationModal = null;
      state.selectedRelationId = null;
    }
    if (state.selectedRelationId && !M.findRelation(state.doc, state.selectedRelationId)) state.selectedRelationId = null;
    if (state.processes.selectedId && !M.findProcess(state.doc, state.processes.selectedId)) state.processes.selectedId = null;
    if (state.processes.modal && state.processes.modal.mode === 'edit' && state.processes.modal.processId && !M.findProcess(state.doc, state.processes.modal.processId)) {
      closeProcessModal();
    }
    if (state.mapModal && state.mapModal.mode === 'rename' && state.mapModal.mapId && !M.spatialMapOf(state.doc, state.mapModal.mapId)) closeMapModal();
    if (state.sectionSelectedId) {
      var secSel = M.findResearchSection(state.doc, state.sectionSelectedId);
      if (!secSel || !sectionBelongsToActiveMap(secSel)) state.sectionSelectedId = null;
    }
    if (state.workspace.open) {
      var wsSec = M.findResearchSection(state.doc, state.workspace.sectionId);
      if (!wsSec || !sectionBelongsToActiveMap(wsSec)) {
        state.workspace.open = false;
        state.workspace.portInfo = null;
        state.workspace.selectedPortNodeId = null;
        state.workspace.drag = null;
        applyViewMode();
      } else if (state.workspace.portInfo && !M.findNode(state.doc, state.workspace.portInfo.nodeId)) {
        state.workspace.portInfo = null;
        state.workspace.selectedPortNodeId = null;
      }
    }
    if (state.view3d.preview) {
      state.view3d.preview = null;
      if ($('layoutPreviewModal')) $('layoutPreviewModal').hidden = true;
    }
    renderAll();
  }

  function commitOp(fn) {
    if (!guardEdit()) return null;
    if (state.spatialEdit.dragging) cancelActive3dDrag();
    var before = clone(state.doc);
    var res;
    try { res = fn(state.doc); } catch (e) { toast('操作失败：' + e.message, 'error'); return null; }
    if (!res || !res.ok) { toast('操作失败：' + ((res && res.error) || '未知错误'), 'error', 3200); return null; }
    state.history.push(before);
    if (state.history.length > 80) state.history.shift();
    state.future = [];
    state.doc = res.doc;
    state.dirty = true;
    if (state.conflict) hideConflict();
    afterChange();
    return res;
  }

  function commitSeq(fns) {
    if (!guardEdit()) return null;
    if (state.spatialEdit.dragging) cancelActive3dDrag();
    var before = clone(state.doc);
    var cur = before;
    for (var i = 0; i < fns.length; i += 1) {
      var res;
      try { res = fns[i](cur); } catch (e) { toast('操作失败：' + e.message, 'error'); return null; }
      if (!res || !res.ok) { toast('操作失败：' + ((res && res.error) || '未知错误'), 'error', 3200); return null; }
      cur = res.doc;
    }
    state.history.push(before);
    if (state.history.length > 80) state.history.shift();
    state.future = [];
    state.doc = cur;
    state.dirty = true;
    if (state.conflict) hideConflict();
    afterChange();
    return { ok: true, doc: cur };
  }

  function undo() {
    if (!guardEdit()) return;
    if (!state.history.length) return;
    state.future.push(clone(state.doc));
    state.doc = state.history.pop();
    state.dirty = true;
    afterChange();
    toast('已撤销', '', 900);
  }
  function redo() {
    if (!guardEdit()) return;
    if (!state.future.length) return;
    state.history.push(clone(state.doc));
    state.doc = state.future.pop();
    state.dirty = true;
    afterChange();
    toast('已重做', '', 900);
  }

  /* ---------------- load / save ---------------- */
  async function load() {
    state.loadError = null;
    var tLoad = (window.performance && window.performance.now) ? window.performance.now() : Date.now();
    try {
      var results = await Promise.all([
        fetch('/api/health', { cache: 'no-store' }).then(function (r) { return r.json(); }),
        fetch('/api/knowledge', { cache: 'no-store' })
      ]);
      var health = results[0];
      var resp = results[1];
      var data = await resp.json().catch(function () { return {}; });
      state.serverReadonly = !!(health && health.readonly);
      if (!resp.ok || !data.ok) {
        state.loadError = data.message || ('加载失败：HTTP ' + resp.status);
        state.doc = M.createEmptyKnowledge();
        state.revision = 0;
        state.exists = false;
        state.ready = true;
        state.readonly = new URLSearchParams(location.search).get('readonly') === '1' || state.serverReadonly;
        showLoadError(state.loadError);
        applyReadonlyUI();
        renderAll();
        return;
      }
      if (data.exists) {
        var check = M.validateKnowledge(data.knowledge);
        if (!check.ok) {
          state.loadError = '服务器返回的数据未通过校验：' + check.errors.join('; ');
          showLoadError(state.loadError);
          state.doc = M.createEmptyKnowledge();
          state.revision = 0;
          state.exists = false;
        } else {
          state.doc = data.knowledge;
          state.revision = data.revision;
          state.exists = true;
        }
      } else {
        state.doc = M.createEmptyKnowledge();
        state.revision = 0;
        state.exists = false;
      }
      var qr = new URLSearchParams(location.search).get('readonly') === '1';
      state.readonly = qr || state.serverReadonly || !!data.readonly;
      state.dirty = false;
      state.history = [];
      state.future = [];
      state.selectedId = null;
      state.selectedIds = new Set();
      state.selectedRelationId = null;
      state.relationModal = null;
      state.relationPick = null;
      state.parentPick = null;
      state.sidebarTab = 'detail';
      state.marquee = null;
      state.activeMapId = M.resolveActiveMapId(state.doc, null);
      state.mapModal = null;
      if ($('mapModal')) $('mapModal').hidden = true;
      state.processes.selectedId = null;
      state.processes.show = true;
      state.processes.showLinks = true;
      state.processes.modal = null;
      state.processDrag = null;
      if ($('processModal')) $('processModal').hidden = true;
      state._render.nodeDoc = null; state._render.nodeSig = ''; state._render.nodeCards = new Map();
      state._render.edgeDoc = null; state._render.edgeSig = '';
      state._render.detailDoc = null; state._render.detailSig = '';
      state._render.pathSelectDoc = null;
      state.perf.loadMs = null; state.perf.first2dMs = null; state.perf.first3dMs = null; state.perf.last3dMs = null;
      state.collapsed = new Set();
      state.view = { panX: 110, panY: 110, zoom: 1 };
      state.view3d.preview = null;
      state.view3d.showHidden = false;
      state.view3d.showRelations = true;
      state.view3d.showStructure = true;
      state.view3d.showSections = true;
      state.view3d.showProcesses = true;
      state.view3d.relationTypes = defaultRelationTypeFilter();
      state.relationFilter = { layers: {} };
      state.pathExplore = { start: '', end: '', directed: true, maxHops: 6, includeStructure: false, ignoreFilter: false, result: null, activeIndex: -1, highlight: null, loading: false, staleNote: '' };
      state.onenote = { open: false, loading: false, importing: false, statusLoaded: false, status: null, error: null, notebooks: [], pageCount: 0, truncated: false, pageIndex: {}, expandedNotebooks: {}, expandedSections: {}, search: '', preview: null, previewLoading: false };
      state.view3d.labelsEnabled = true;
      state.view3d.neighborDepth = 1;
      state.view3d.entered = false;
      state.sectionSelectedId = null;
      state.sectionModal = null;
      state.spatialEdit.tool = 'browse';
      state.spatialEdit.constraint = 'xy';
      state.spatialEdit.snap = 0.25;
      state.spatialEdit.angleSnap = 15;
      state.spatialEdit.dragging = null;
      state.spatialEdit.hover = null;
      state.spatialEdit.lastHudLive = '';
      state.workspace.open = false;
      state.workspace.sectionId = null;
      state.workspace.portInfo = null;
      state.workspace.selectedPortNodeId = null;
      state.workspace.fitPending = true;
      resetTouchState();
      if ($('layoutPreviewModal')) $('layoutPreviewModal').hidden = true;
      if ($('sectionModal')) $('sectionModal').hidden = true;
      if (state.pdfReader) state.pdfReader.close();
      applyViewMode();
      state.ready = true;
      state.conflict = null;
      hideConflict();
      hideLoadError();
      applyReadonlyUI();
      if ($('sp3ShowProcesses')) $('sp3ShowProcesses').checked = state.view3d.showProcesses !== false;
      syncMapControls();
      state.perf.loadMs = ((window.performance && window.performance.now) ? window.performance.now() : Date.now()) - tLoad;
      state.perf.first2dMs = state.perf.loadMs;
      renderAll();
      if (state.doc.nodes.length) fitView();
      if (state.viewMode === '3d' && state.view3d.controller) state.view3d.controller.resize();
      refreshStatuses();
      loadTextIndex();
    } catch (e) {
      state.loadError = '无法连接 v4 服务：' + e.message;
      state.doc = M.createEmptyKnowledge();
      state.ready = true;
      state.readonly = new URLSearchParams(location.search).get('readonly') === '1';
      showLoadError(state.loadError);
      applyReadonlyUI();
      renderAll();
    }
  }

  async function save() {
    if (state.readonly) { toast('只读模式：禁止保存', 'error'); return false; }
    if (state.saving || !state.ready) return false;
    state.saving = true;
    updateStatus();
    updateToolbar();
    try {
      var resp = await fetch('/api/knowledge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ knowledge: M.ensureSpatialMap(state.doc), baseRevision: state.revision })
      });
      var data = await resp.json().catch(function () { return {}; });
      state.saving = false;
      if (resp.status === 409) {
        state.conflict = data;
        showConflict(data.message || '保存冲突：数据已在别处更新，请重新加载。');
        updateStatus();
        updateToolbar();
        return false;
      }
      if (!resp.ok || !data.ok) {
        toast('保存失败：' + (data.message || data.error || ('HTTP ' + resp.status)), 'error', 4000);
        updateStatus();
        updateToolbar();
        return false;
      }
      state.doc = data.knowledge;
      state.revision = data.revision;
      state.exists = true;
      state.dirty = false;
      state.conflict = null;
      hideConflict();
      toast('已保存 · revision ' + data.revision + (data.backup ? ' · 已备份上一版' : ''), 'ok', 2600);
      updateStatus();
      updateToolbar();
      refreshStatuses();
      return true;
    } catch (e) {
      state.saving = false;
      toast('保存失败：' + e.message, 'error', 4000);
      updateStatus();
      updateToolbar();
      return false;
    }
  }

  /* ---------------- confirm modal ---------------- */
  var confirmResolver = null;
  function askConfirm(text) {
    $('confirmText').textContent = text;
    $('confirmModal').hidden = false;
    return new Promise(function (resolve) { confirmResolver = resolve; });
  }
  function resolveConfirm(v) {
    $('confirmModal').hidden = true;
    if (confirmResolver) { var r = confirmResolver; confirmResolver = null; r(v); }
  }

  /* ---------------- modal helpers ---------------- */
  function closeModal(name) {
    $(name).hidden = true;
    if (name === 'confirmModal') resolveConfirm(false);
  }
  function openModal(name) { $(name).hidden = false; }

  /* ---------------- rendering: nodes & edges ---------------- */
  function applyTransform() {
    $('canvasInner').style.transform = 'translate(' + state.view.panX + 'px,' + state.view.panY + 'px) scale(' + state.view.zoom + ')';
  }

  function nodeCenter(id) {
    var layout = M.defaultLayout(state.doc);
    var pos = layout && layout.nodes[id];
    return pos ? { x: pos.x, y: pos.y } : { x: 0, y: 0 };
  }

  function nodeFilterSig() {
    return JSON.stringify({
      rt: state.view3d.relationTypes,
      rl: state.relationFilter.layers,
      sr: state.view3d.showRelations !== false,
      st: state.lastStatusJson || ''
    });
  }

  function applyNodeClasses() {
    var relHl = pathHighlightSets(state.pathExplore.highlight);
    var procSel = selectedProcess();
    var procPorts = procSel ? processPortNodeSet(procSel) : null;
    state._render.nodeCards.forEach(function (card, id) {
      card.classList.toggle('selected', !!(state.selectedIds && state.selectedIds.has(id)));
      card.classList.toggle('primary-selected', state.selectedId === id);
      card.classList.toggle('relation-source', !!(state.relationPick && state.relationPick.fromId === id));
      card.classList.toggle('parent-source', !!(state.parentPick && state.parentPick.fromId === id));
      if (relHl) {
        card.classList.toggle('path-node', relHl.nodes.has(id));
        card.classList.toggle('path-dim', !relHl.nodes.has(id));
      } else {
        card.classList.remove('path-node');
        card.classList.remove('path-dim');
      }
      card.classList.toggle('process-port', !!(procPorts && procPorts.has(id)));
    });
  }

  function renderNodes(vis) {
    var layer = $('nodesLayer');
    var perf = state.perf.effective === 'compact';
    var visSig = vis.visibleIds.join(',') + '|' + Array.from(vis.hasChildren).sort().join(',') + '|' + Array.from(state.collapsed).sort().join(',');
    var sig = visSig + '#' + nodeFilterSig() + '#' + (perf ? 'c' : 'f');
    var rc = state._render;
    if (rc.nodeDoc === state.doc && rc.nodeSig === sig && rc.nodeCards.size && layer.children.length === rc.nodeCards.size) {
      applyNodeClasses();
      return;
    }
    layer.innerHTML = '';
    var layout = M.defaultLayout(state.doc);
    // O(N + R) maps: never filter all links/relations per node.
    var linksByNode = new Map();
    (state.doc.nodeResourceLinks || []).forEach(function (l) {
      if (!l) return;
      var a = linksByNode.get(l.nodeId);
      if (!a) { a = []; linksByNode.set(l.nodeId, a); }
      a.push(l);
    });
    var relsByNode = new Map();
    var shownRelCount = new Map();
    (state.doc.relations || []).forEach(function (r) {
      if (!r) return;
      [r.from, r.to].forEach(function (nid) {
        var a = relsByNode.get(nid);
        if (!a) { a = []; relsByNode.set(nid, a); }
        a.push(r);
        if (relationPassesFilter(r)) shownRelCount.set(nid, (shownRelCount.get(nid) || 0) + 1);
      });
    });
    var relHl = pathHighlightSets(state.pathExplore.highlight);
    var procSel = selectedProcess();
    var procPorts = procSel ? processPortNodeSet(procSel) : null;
    var frag = document.createDocumentFragment();
    var cards = new Map();
    vis.visibleIds.forEach(function (id) {
      var node = M.findNode(state.doc, id);
      if (!node) return;
      var pos = (layout && layout.nodes[id]) || { x: 0, y: 0 };
      var meta = typeMeta(node.type);
      var color = (node.metadata && node.metadata.nodeColor) || meta.color;
      var pathCls = '';
      if (relHl) pathCls = relHl.nodes.has(id) ? ' path-node' : ' path-dim';
      var card = document.createElement('div');
      var isSelected = !!(state.selectedIds && state.selectedIds.has(id));
      card.className = 'node-card type-' + node.type + (isSelected ? ' selected' : '') + (state.selectedId === id ? ' primary-selected' : '') + (state.relationPick && state.relationPick.fromId === id ? ' relation-source' : '') + (state.parentPick && state.parentPick.fromId === id ? ' parent-source' : '') + (node.metadata && node.metadata.emphasis ? ' emphasis' : '') + pathCls + (procPorts && procPorts.has(id) ? ' process-port' : '');
      card.dataset.id = id;
      card.style.left = pos.x + 'px';
      card.style.top = pos.y + 'px';
      card.style.setProperty('--nc', color);

      var head = document.createElement('div');
      head.className = 'node-head';
      var icon = document.createElement('span');
      icon.className = 'type-icon';
      icon.textContent = meta.icon;
      icon.title = meta.label;
      var title = document.createElement('span');
      title.className = 'node-title';
      title.textContent = node.title || '（无标题）';
      head.appendChild(icon);
      head.appendChild(title);
      card.appendChild(head);

      if (!perf && node.content && node.content.trim()) {
        var sub = document.createElement('div');
        sub.className = 'node-sub';
        sub.textContent = node.content.trim().replace(/\s+/g, ' ').slice(0, 60);
        card.appendChild(sub);
      }

      if (!perf) {
        var nodeLinks = linksByNode.get(id) || [];
        var nodeRels = relsByNode.get(id) || [];
        var shownCount = shownRelCount.get(id) || 0;
        var badges = document.createElement('div');
        badges.className = 'node-badges';
        if (node.metadata && node.metadata.emphasis) {
          var eb = document.createElement('span'); eb.className = 'badge emphasis-badge'; eb.textContent = '重点'; badges.appendChild(eb);
        }
        if (nodeLinks.some(function (l) { return l.isPrimary; })) {
          var pb = document.createElement('span'); pb.className = 'badge primary-res'; pb.textContent = '主资源'; badges.appendChild(pb);
        }
        if (nodeLinks.length) {
          var rb = document.createElement('span'); rb.className = 'badge'; rb.textContent = '资源 ' + nodeLinks.length; badges.appendChild(rb);
        }
        var missingCount = nodeLinks.filter(function (l) { var s = statusOf(l.resourceId); return s && s.missing; }).length;
        if (missingCount) {
          var mb = document.createElement('span'); mb.className = 'badge missing'; mb.textContent = '缺失 ' + missingCount; badges.appendChild(mb);
        }
        if (nodeRels.length) {
          var rlb = document.createElement('span'); rlb.className = 'badge'; rlb.textContent = '关系 ' + (shownCount === nodeRels.length ? nodeRels.length : (shownCount + '/' + nodeRels.length)); badges.appendChild(rlb);
        }
        if (badges.children.length) card.appendChild(badges);
      }

      if (vis.hasChildren.has(id)) {
        var tog = document.createElement('button');
        tog.className = 'collapse-toggle';
        tog.type = 'button';
        tog.dataset.action = 'toggle-collapse';
        tog.title = state.collapsed.has(id) ? '展开' : '折叠';
        tog.textContent = state.collapsed.has(id) ? '▸' : '▾';
        card.appendChild(tog);
      }
      frag.appendChild(card);
      cards.set(id, card);
    });
    layer.appendChild(frag);
    rc.nodeDoc = state.doc;
    rc.nodeSig = sig;
    rc.nodeCards = cards;
  }

  function svgEl(tag, attrs) {
    var el = document.createElementNS(SVG_NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); });
    return el;
  }

  function edgeSigOf(vis) {
    var hl = state.pathExplore.highlight;
    var ph = hl ? ((hl.nodeIds || []).join(',') + ';' + (hl.relationIds || []).join(',') + ';' + (hl.structureEdgeIds || []).join(',')) : '';
    return vis.visibleIds.join(',') + '#' + nodeFilterSig() + '#' + (state.perf.effective === 'compact' ? 'c' : 'f') + '#' + ph + '#' + (state.selectedRelationId || '') + '#' +
      (state.processes.show ? '1' : '0') + (state.processes.showLinks ? '1' : '0') + (state.processes.selectedId || '');
  }

  function renderEdges(vis) {
    var svg = $('edges');
    var sig = edgeSigOf(vis);
    var rc = state._render;
    if (rc.edgeDoc === state.doc && rc.edgeSig === sig && svg.childNodes.length) return;
    var perf = state.perf.effective === 'compact';
    var visibleSet = new Set(vis.visibleIds);
    var relHl = pathHighlightSets(state.pathExplore.highlight);
    var html = [];
    // defs: relation arrow markers + derived process port markers
    html.push('<defs>');
    Object.keys(REL_META).forEach(function (type) {
      var meta = REL_META[type];
      ['end', 'start'].forEach(function (pos) {
        if (meta.arrow === 'none') return;
        if (pos === 'start' && meta.arrow !== 'both') return;
        html.push('<marker id="mk-' + type + '-' + pos + '" viewBox="0 0 10 10" refX="' + (pos === 'end' ? 9 : 1) + '" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse" markerUnits="strokeWidth"><path d="' + (pos === 'end' ? 'M0,0 L10,5 L0,10 z' : 'M10,0 L0,5 L10,10 z') + '" fill="' + meta.color + '"/></marker>');
      });
    });
    html.push('<marker id="mk-proc-in" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse" markerUnits="strokeWidth"><path d="M0,0 L10,5 L0,10 z" fill="#38bdf8"/></marker>');
    html.push('<marker id="mk-proc-out" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse" markerUnits="strokeWidth"><path d="M0,0 L10,5 L0,10 z" fill="#fbbf24"/></marker>');
    html.push('</defs>');

    // tree edges (map parent -> child), only between visible nodes
    vis.visibleIds.forEach(function (id) {
      var parent = vis.parentOf.get(id);
      if (!parent || !visibleSet.has(parent)) return;
      var a = nodeCenter(parent), b = nodeCenter(id);
      var dx = b.x - a.x;
      var c1 = dx >= 0 ? a.x + Math.max(40, Math.min(120, Math.abs(dx) * 0.45)) : a.x - 40;
      var c2 = dx >= 0 ? b.x - Math.max(40, Math.min(120, Math.abs(dx) * 0.45)) : b.x + 40;
      var d = 'M' + a.x + ',' + a.y + ' C' + c1 + ',' + a.y + ' ' + c2 + ',' + b.y + ' ' + b.x + ',' + b.y;
      var structId = 'struct:' + id;
      var treeCls = '';
      if (relHl) treeCls = relHl.structs.has(structId) ? ' path-edge path-structure-edge' : ' edge-dim';
      html.push('<path d="' + d + '" fill="none" stroke="#34476a" stroke-width="1.6" stroke-linecap="round" data-struct-id="' + escHtml(structId) + '"' + (treeCls ? ' class="' + treeCls + '"' : '') + '/>');
    });

    // relation edges (filtered by shared type/layer filter; highlighted path edges are kept visible)
    var pairCount = {};
    var relList = filteredRelations();
    if (relHl) {
      var inList = new Set(relList.map(function (r) { return r.id; }));
      relHl.rels.forEach(function (rid) {
        if (!inList.has(rid)) {
          var extra = (state.doc.relations || []).find(function (r) { return r.id === rid; });
          if (extra) { relList.push(extra); inList.add(rid); }
        }
      });
    }
    var titleById = new Map();
    (state.doc.nodes || []).forEach(function (n) { if (n && n.id) titleById.set(n.id, n.title); });
    relList.forEach(function (rel) {
      if (!visibleSet.has(rel.from) || !visibleSet.has(rel.to)) return;
      var a = nodeCenter(rel.from), b = nodeCenter(rel.to);
      var meta = relMeta(rel.type);
      var dx = b.x - a.x, dy = b.y - a.y;
      var len = Math.sqrt(dx * dx + dy * dy) || 1;
      var nx = -dy / len, ny = dx / len;
      var key = rel.from < rel.to ? rel.from + '|' + rel.to : rel.to + '|' + rel.from;
      var idx = pairCount[key] || 0;
      pairCount[key] = idx + 1;
      var offset = Math.min(70, Math.max(22, len * 0.16)) * (1 + idx * 0.7) * (rel.from < rel.to ? 1 : -1);
      var mx = (a.x + b.x) / 2 + nx * offset;
      var my = (a.y + b.y) / 2 + ny * offset;
      var d = 'M' + a.x + ',' + a.y + ' Q' + mx + ',' + my + ' ' + b.x + ',' + b.y;
      var relCls = '';
      if (relHl) relCls = relHl.rels.has(rel.id) ? ' path-edge' : ' edge-dim';
      if (state.selectedRelationId === rel.id) relCls = (relCls ? relCls + ' ' : '') + 'rel-selected';
      var attrs = ' d="' + d + '" fill="none" stroke="' + meta.color + '" stroke-width="2" stroke-linecap="round" data-rel-id="' + escHtml(rel.id) + '" data-rel-type="' + escHtml(rel.type) + '" stroke-dasharray="' + (meta.dash || 'none') + '"' + (relCls ? ' class="' + relCls + '"' : '');
      if (meta.arrow === 'end' || meta.arrow === 'both') attrs += ' marker-end="url(#mk-' + rel.type + '-end)"';
      if (meta.arrow === 'both') attrs += ' marker-start="url(#mk-' + rel.type + '-start)"';
      var fromTitle = titleById.has(rel.from) ? titleById.get(rel.from) : rel.from;
      var toTitle = titleById.has(rel.to) ? titleById.get(rel.to) : rel.to;
      var titleText = (fromTitle || '（无标题）') + ' → ' + (toTitle || '（无标题）') + ' · ' + meta.label + (rel.label ? ' · ' + rel.label : '') + (rel.note ? ' · ' + rel.note : '');
      html.push('<path' + attrs + '><title>' + escHtml(titleText) + '</title></path>');
      if (!perf) {
        var tx = 0.25 * a.x + 0.5 * mx + 0.25 * b.x;
        var ty = 0.25 * a.y + 0.5 * my + 0.25 * b.y;
        var labelCls = relHl ? (relHl.rels.has(rel.id) ? 'path-edge-label' : 'edge-label-dim') : '';
        if (state.selectedRelationId === rel.id) labelCls = (labelCls ? labelCls + ' ' : '') + 'rel-selected';
        html.push('<text x="' + tx + '" y="' + (ty - 4) + '" fill="' + meta.color + '" font-size="11" text-anchor="middle" paint-order="stroke" stroke="#0c111c" stroke-width="3" stroke-linejoin="round" data-rel-label="' + escHtml(rel.id) + '"' + (labelCls ? ' class="' + labelCls + '"' : '') + '>' + escHtml(rel.label ? rel.label : meta.label) + '</text>');
      }
    });

    // Phase 5D: derived process input/output edges (never relations; independent of relation filter)
    if (state.processes.show && state.processes.showLinks) {
      (state.doc.processes || []).forEach(function (proc) {
        if (!proc) return;
        var ppos = processDisplayPosition(proc);
        var selCls = state.processes.selectedId === proc.id ? ' selected' : '';
        var dimCls = state.processes.selectedId && state.processes.selectedId !== proc.id ? ' dim' : '';
        (Array.isArray(proc.inputs) ? proc.inputs : []).forEach(function (port) {
          if (!port || !visibleSet.has(port.nodeId)) return;
          var np = nodeCenter(port.nodeId);
          var d = 'M' + np.x + ',' + np.y + ' L' + ppos.x + ',' + ppos.y;
          html.push('<path d="' + d + '" class="process-edge proc-in' + selCls + dimCls + '" stroke="#38bdf8" stroke-width="1.8" stroke-dasharray="7 5" marker-end="url(#mk-proc-in)" data-proc-edge="in" data-proc-id="' + escHtml(proc.id) + '" data-node-id="' + escHtml(port.nodeId) + '"><title>' + escHtml((port.role ? port.role + ' · ' : '') + (titleById.get(port.nodeId) || port.nodeId) + ' → ' + (proc.name || proc.id)) + '</title></path>');
        });
        (Array.isArray(proc.outputs) ? proc.outputs : []).forEach(function (port) {
          if (!port || !visibleSet.has(port.nodeId)) return;
          var np = nodeCenter(port.nodeId);
          var d = 'M' + ppos.x + ',' + ppos.y + ' L' + np.x + ',' + np.y;
          html.push('<path d="' + d + '" class="process-edge proc-out' + selCls + dimCls + '" stroke="#fbbf24" stroke-width="1.8" marker-end="url(#mk-proc-out)" data-proc-edge="out" data-proc-id="' + escHtml(proc.id) + '" data-node-id="' + escHtml(port.nodeId) + '"><title>' + escHtml((proc.name || proc.id) + ' → ' + (port.role ? port.role + ' · ' : '') + (titleById.get(port.nodeId) || port.nodeId)) + '</title></path>');
        });
      });
    }
    svg.innerHTML = html.join('');
    rc.edgeDoc = state.doc;
    rc.edgeSig = sig;
  }

  function renderEmpty() {
    $('emptyState').hidden = state.doc.nodes.length > 0 || !state.ready;
  }

  /* ---------------- Phase 5D: Processes (2D cards, panel, modal, drag) ---------------- */
  function processDisplayPosition(proc) {
    var pos = processPositionOf(proc);
    if (!proc) return { x: 0, y: 0 };
    if (!pos.manual) {
      if (!pos.anchored) {
        var idx = (state.doc.processes || []).indexOf(proc);
        return { x: 80, y: 60 + Math.max(0, idx) * 76, manual: false, anchored: false, fallback: true };
      }
      var near = false;
      ['inputs', 'outputs'].forEach(function (side) {
        (Array.isArray(proc[side]) ? proc[side] : []).forEach(function (p) {
          if (!p || !p.nodeId) return;
          var n = nodeCenter(p.nodeId);
          if (Math.abs(n.x - pos.x) < 10 && Math.abs(n.y - pos.y) < 10) near = true;
        });
      });
      if (near) return { x: pos.x, y: pos.y - 112, manual: false, anchored: true, offset: true };
    }
    return pos;
  }

  function selectProcess(id) {
    if (id && !M.findProcess(state.doc, id)) return;
    state.processes.selectedId = id || null;
    if (!state.workspace.open) state.sidebarTab = 'process';
    renderAll();
  }

  function processTitleMap() {
    var map = new Map();
    (state.doc.nodes || []).forEach(function (n) { if (n && n.id) map.set(n.id, n.title || '（无标题）'); });
    return map;
  }

  function renderProcesses(vis) {
    var layer = $('processLayer');
    if (!layer) return;
    var procs = state.doc.processes || [];
    if (!state.processes.show || !procs.length) {
      if (layer.innerHTML !== '') layer.innerHTML = '';
      return;
    }
    var titleById = processTitleMap();
    var frag = document.createDocumentFragment();
    procs.forEach(function (proc) {
      if (!proc || !proc.id) return;
      var pos = processDisplayPosition(proc);
      var tm = procTypeMeta(proc.type);
      var sm = procStatusMeta(proc.status);
      var counts = PX ? PX.processPortCounts(proc) : { inputs: (proc.inputs || []).length, outputs: (proc.outputs || []).length, total: (proc.inputs || []).length + (proc.outputs || []).length };
      var card = document.createElement('div');
      card.className = 'process-card' + (state.processes.selectedId === proc.id ? ' selected' : '') + (counts.total === 0 ? ' no-ports' : '');
      card.dataset.id = proc.id;
      card.style.left = pos.x + 'px';
      card.style.top = pos.y + 'px';
      card.style.setProperty('--pc', tm.color);
      card.style.setProperty('--sc', sm.color);
      card.title = (proc.name || '（未命名过程）') + ' · ' + tm.label + ' / ' + sm.label + (proc.note ? '\n' + proc.note : '') + '\n' + (pos.manual ? '手动位置（layouts[0].processes）' : (pos.anchored ? '自动位置：端口节点质心' : '无端口/无锚点'));

      var head = document.createElement('div');
      head.className = 'process-head';
      var icon = document.createElement('span');
      icon.className = 'process-icon';
      var iconInner = document.createElement('span');
      iconInner.textContent = tm.icon;
      icon.appendChild(iconInner);
      var title = document.createElement('span');
      title.className = 'process-title';
      title.textContent = proc.name || '（未命名过程）';
      head.appendChild(icon);
      head.appendChild(title);
      card.appendChild(head);

      var meta = document.createElement('div');
      meta.className = 'process-meta';
      var tchip = document.createElement('span'); tchip.className = 'process-chip type'; tchip.textContent = tm.label;
      var schip = document.createElement('span'); schip.className = 'process-chip status'; schip.textContent = sm.label;
      var pchip = document.createElement('span'); pchip.className = 'process-chip'; pchip.textContent = '入 ' + counts.inputs + ' · 出 ' + counts.outputs;
      meta.appendChild(tchip); meta.appendChild(schip); meta.appendChild(pchip);
      card.appendChild(meta);

      var ports = document.createElement('div');
      ports.className = 'process-ports';
      function portLine(side, cls, prefix) {
        var arr = Array.isArray(proc[side]) ? proc[side] : [];
        if (!arr.length) return;
        var parts = arr.slice(0, 3).map(function (p) {
          var t = titleById.get(p.nodeId) || p.nodeId;
          return (p.role ? p.role + '：' : '') + t;
        });
        if (arr.length > 3) parts.push('+' + (arr.length - 3));
        var line = document.createElement('span');
        line.className = cls;
        line.textContent = prefix + ' ' + parts.join(' / ');
        ports.appendChild(line);
      }
      portLine('inputs', 'pp-in', '入');
      portLine('outputs', 'pp-out', '出');
      if (ports.children.length) card.appendChild(ports);
      if (counts.total === 0) {
        var warn = document.createElement('div');
        warn.className = 'process-warn';
        warn.textContent = '无端口：不会自动删除，可编辑补充';
        card.appendChild(warn);
      }
      frag.appendChild(card);
    });
    layer.innerHTML = '';
    layer.appendChild(frag);
  }

  function renderProcessPanel() {
    var box = $('procList');
    if (!box) return;
    var procs = state.doc.processes || [];
    var sel = selectedProcess();
    var ro = state.readonly;
    var btnNew = $('btnProcNew'), btnEdit = $('btnProcEdit'), btnDel = $('btnProcDelete');
    if (btnNew) btnNew.disabled = ro;
    if (btnEdit) btnEdit.disabled = ro || !sel;
    if (btnDel) btnDel.disabled = ro || !sel;
    if ($('procShow')) $('procShow').checked = state.processes.show !== false;
    if ($('procShowLinks')) $('procShowLinks').checked = state.processes.showLinks !== false;
    var totalPorts = 0, noPorts = 0;
    procs.forEach(function (p) { var c = PX ? PX.processPortCounts(p) : { total: 0 }; totalPorts += c.total; if (!c.total) noPorts += 1; });
    if ($('procStats')) {
      $('procStats').textContent = '共 ' + procs.length + ' 个过程 · ' + totalPorts + ' 个端口' + (noPorts ? ' · ' + noPorts + ' 个无端口' : '') +
        (state.processes.show ? '' : ' · 2D 过程层已隐藏') + (state.processes.showLinks ? '' : ' · 连线已隐藏') + (state.readonly ? ' · 只读' : '');
    }
    var html = [];
    if (!procs.length) {
      html.push('<div class="proc-empty">尚无过程。点击「+ 新建过程」定义输入/输出端口、类型与状态；过程不是节点，不会改变节点/关系/结构。</div>');
    } else {
      procs.forEach(function (proc) {
        if (!proc || !proc.id) return;
        var tm = procTypeMeta(proc.type), sm = procStatusMeta(proc.status);
        var counts = PX ? PX.processPortCounts(proc) : { inputs: 0, outputs: 0, total: 0 };
        var issues = PX ? PX.processIssues(state.doc, proc, { mapId: activeMapId() }) : [];
        var warn = issues.filter(function (i) { return i.code === 'no-ports' || i.code === 'missing-node'; });
        html.push('<button type="button" class="proc-item' + (sel && sel.id === proc.id ? ' selected' : '') + '" data-proc-id="' + escHtml(proc.id) + '" title="' + escHtml(proc.name || proc.id) + '">' +
          '<span class="proc-item-dot" style="background:' + tm.color + '"></span>' +
          '<span class="proc-item-main"><span class="proc-item-name">' + escHtml(proc.name || '（未命名过程）') + '</span>' +
          '<span class="proc-item-sub">' + escHtml(tm.label + ' · ' + sm.label + ' · 入 ' + counts.inputs + ' / 出 ' + counts.outputs + ' · ' + proc.id) + '</span></span>' +
          (warn.length ? '<span class="proc-item-warn">' + escHtml(warn[0].code === 'no-ports' ? '无端口' : '端口缺失') + '</span>' : '') +
          '</button>');
      });
    }
    box.innerHTML = html.join('');
    var detail = $('procDetail');
    if (!detail) return;
    if (!sel) { detail.hidden = true; detail.innerHTML = ''; return; }
    detail.hidden = false;
    var tm = procTypeMeta(sel.type), sm = procStatusMeta(sel.status);
    var pos = processPositionOf(sel);
    var dhtml = [];
    dhtml.push('<div class="proc-detail-name">' + escHtml(sel.name || '（未命名过程）') + ' <span class="muted">· ' + escHtml(sel.id) + '</span></div>');
    dhtml.push('<div class="proc-detail-row"><span class="proc-detail-label">类型 / 状态：</span>' + escHtml(tm.label + ' (' + (sel.type || 'other') + ')') + ' / ' + escHtml(sm.label + ' (' + (sel.status || 'draft') + ')') + '</div>');
    dhtml.push('<div class="proc-detail-row"><span class="proc-detail-label">2D 位置：</span>' + (pos.manual ? '手动（layouts[0].processes）' : (pos.anchored ? '自动质心（端口节点）' : '无锚点（回退位置）')) + '</div>');
    if (sel.note) dhtml.push('<div class="proc-detail-row"><span class="proc-detail-label">备注：</span>' + escHtml(sel.note) + '</div>');
    if (Array.isArray(sel.evidence) && sel.evidence.length) {
      dhtml.push('<div class="proc-detail-row"><span class="proc-detail-label">证据：</span>' + sel.evidence.map(function (e) { return escHtml(typeof e === 'string' ? e : JSON.stringify(e)); }).join('；') + '</div>');
    }
    var titleById = processTitleMap();
    ['inputs', 'outputs'].forEach(function (side) {
      var arr = Array.isArray(sel[side]) ? sel[side] : [];
      dhtml.push('<div class="proc-detail-row"><span class="proc-detail-label">' + (side === 'inputs' ? '输入端口' : '输出端口') + ' (' + arr.length + ')：</span>');
      if (!arr.length) dhtml.push('<span class="muted">无</span>');
      arr.forEach(function (port) {
        var t = titleById.get(port.nodeId);
        dhtml.push('<button type="button" class="proc-port-jump' + (side === 'outputs' ? ' out' : '') + '" data-proc-jump-node="' + escHtml(port.nodeId) + '" title="在 2D/3D 中定位节点 ' + escHtml(port.nodeId) + '">' +
          (side === 'inputs' ? '→ ' : '← ') + escHtml((port.role ? port.role + '：' : '') + (t || '（缺失）' + port.nodeId)) + '</button>');
      });
      dhtml.push('</div>');
    });
    var issues = PX ? PX.processIssues(state.doc, sel, { include3d: true, mapId: activeMapId() }) : [];
    issues.forEach(function (iss) { dhtml.push('<div class="proc-issue ' + escHtml(iss.level || '') + '">' + escHtml(iss.text) + '</div>'); });
    if (state.readonly) dhtml.push('<div class="proc-issue info">只读模式：不能新建/编辑/删除/拖拽过程。</div>');
    detail.innerHTML = dhtml.join('');
  }

  function jumpToProcessPort(nodeId) {
    if (!M.findNode(state.doc, nodeId)) { toast('端口节点不存在', 'error', 1600); return; }
    if (state.viewMode === '3d') {
      if (!state.view3d.showHidden && SS.isHidden(state.doc, nodeId)) {
        state.view3d.showHidden = true;
        toast('节点在 2D 中隐藏；已打开 3D「显示隐藏」以定位（只影响视图）', '', 2200);
      }
      state.selectedId = nodeId;
      renderAll();
      var c = state.view3d.controller;
      if (c && c.available()) {
        if (SS.positionOf(state.doc, nodeId, activeMapId())) c.focusNode(nodeId);
        else toast('节点尚未放置到 3D，无法聚焦', '', 2000);
      }
      return;
    }
    if (!revealNode(nodeId)) { renderAll(); return; }
    state.selectedId = nodeId;
    renderAll();
    focusNode(nodeId);
    toast('已定位端口节点', '', 1000);
  }

  /* ----- process modal ----- */
  function evidenceToText(ev) {
    return (Array.isArray(ev) ? ev : []).map(function (e) { return typeof e === 'string' ? e : JSON.stringify(e); }).join('\n');
  }
  function parseEvidenceLines(text) {
    return String(text || '').split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean).map(function (l) {
      if (l[0] === '{' && l[l.length - 1] === '}') {
        try { var o = JSON.parse(l); if (o && typeof o === 'object' && !Array.isArray(o)) return o; } catch (e) { /* keep string */ }
      }
      return l;
    });
  }
  function showProcessFormErrors(errors) {
    var box = $('procFormErrors');
    if (!box) return;
    if (!errors || !errors.length) { box.hidden = true; box.textContent = ''; return; }
    box.hidden = false;
    box.innerHTML = errors.map(function (e) { return '<div>• ' + escHtml(e) + '</div>'; }).join('');
  }
  function closeProcessModal() {
    if ($('processModal')) $('processModal').hidden = true;
    state.processes.modal = null;
  }
  function openProcessModal(mode, processId) {
    if (state.readonly) { toast('只读模式：不能新建/编辑过程', 'error', 2000); return; }
    var proc = processId ? M.findProcess(state.doc, processId) : null;
    if (mode === 'edit' && !proc) { toast('过程不存在：' + processId, 'error', 1800); return; }
    var draft;
    if (proc) {
      draft = {
        id: proc.id,
        name: proc.name || '',
        type: M.PROCESS_TYPES.indexOf(proc.type) >= 0 ? proc.type : 'other',
        status: M.PROCESS_STATUSES.indexOf(proc.status) >= 0 ? proc.status : 'draft',
        note: proc.note || '',
        evidence: clone(Array.isArray(proc.evidence) ? proc.evidence : []),
        inputs: clone(Array.isArray(proc.inputs) ? proc.inputs : []).map(function (p) { return { nodeId: p.nodeId, role: p.role || '' }; }),
        outputs: clone(Array.isArray(proc.outputs) ? proc.outputs : []).map(function (p) { return { nodeId: p.nodeId, role: p.role || '' }; })
      };
    } else {
      draft = { id: null, name: '', type: 'deduction', status: 'draft', note: '', evidence: [], inputs: [], outputs: [] };
    }
    state.processes.modal = { mode: mode === 'edit' ? 'edit' : 'new', processId: proc ? proc.id : null, draft: draft, search: '' };
    $('processModalTitle').textContent = proc ? ('编辑过程 · ' + proc.id) : '新建过程';
    $('procId').value = proc ? proc.id : '';
    $('procName').value = draft.name;
    $('procType').value = draft.type;
    $('procStatus').value = draft.status;
    $('procNote').value = draft.note;
    $('procEvidence').value = evidenceToText(draft.evidence);
    $('procPortSearch').value = '';
    $('procRoleInput').value = '';
    $('btnProcDeleteInModal').hidden = !proc;
    showProcessFormErrors([]);
    renderProcessModalPicker();
    renderProcessModalPorts();
    openModal('processModal');
    try { $('procName').focus(); } catch (e) { /* ignore */ }
  }
  function renderProcessModalPicker() {
    var m = state.processes.modal;
    var sel = $('procNodeSelect');
    if (!m || !sel) return;
    var q = String(m.search || '').trim().toLowerCase();
    var nodes = (state.doc.nodes || []).filter(function (n) {
      if (!n || !n.id) return false;
      if (!q) return true;
      return ((n.title || '') + ' ' + n.id + ' ' + (n.type || '')).toLowerCase().indexOf(q) >= 0;
    });
    var cur = sel.value;
    sel.innerHTML = nodes.length ? nodes.map(function (n) {
      return '<option value="' + escHtml(n.id) + '">' + escHtml((n.title || '（无标题）') + ' · ' + n.id) + '</option>';
    }).join('') : '<option value="">（没有可添加的节点）</option>';
    if (nodes.some(function (n) { return n.id === cur; })) sel.value = cur;
  }
  function renderProcessModalPorts() {
    var m = state.processes.modal;
    if (!m) return;
    var titleById = processTitleMap();
    function rows(side) {
      var arr = m.draft[side] || [];
      if (!arr.length) return '<div class="proc-port-empty">' + (side === 'inputs' ? '暂无输入端口' : '暂无输出端口') + '</div>';
      return arr.map(function (p, idx) {
        var title = titleById.get(p.nodeId) || ('（缺失）' + p.nodeId);
        return '<div class="proc-port-row" data-side="' + side + '" data-index="' + idx + '">' +
          '<span class="pp-node" title="' + escHtml(p.nodeId) + '">' + escHtml(title) + ' <span class="muted">' + escHtml(p.nodeId) + '</span></span>' +
          '<input class="pp-role" type="text" maxlength="40" placeholder="角色" value="' + escHtml(p.role || '') + '" data-proc-role="' + side + ':' + idx + '">' +
          '<button type="button" class="btn tiny" data-proc-port-action="swap" title="移到另一侧">⇄</button>' +
          '<button type="button" class="btn tiny danger" data-proc-port-action="remove" title="移除端口">×</button>' +
          '</div>';
      }).join('');
    }
    $('procInputsList').innerHTML = rows('inputs');
    $('procOutputsList').innerHTML = rows('outputs');
    $('procInputCount').textContent = '(' + (m.draft.inputs || []).length + ')';
    $('procOutputCount').textContent = '(' + (m.draft.outputs || []).length + ')';
  }
  function addProcessPort(side) {
    var m = state.processes.modal;
    if (!m) return;
    var nodeId = $('procNodeSelect') ? $('procNodeSelect').value : '';
    if (!nodeId || !M.findNode(state.doc, nodeId)) { showProcessFormErrors(['请选择一个已存在的节点']); return; }
    var arr = m.draft[side];
    if (arr.some(function (p) { return p.nodeId === nodeId; })) {
      showProcessFormErrors([(side === 'inputs' ? '输入' : '输出') + '端口已包含节点 ' + nodeId + '（同一侧不能重复；可放在另一侧）']);
      return;
    }
    var role = $('procRoleInput') ? $('procRoleInput').value.trim() : '';
    arr.push({ nodeId: nodeId, role: role });
    if ($('procRoleInput')) $('procRoleInput').value = '';
    showProcessFormErrors([]);
    renderProcessModalPorts();
  }
  function onProcessModalPortAction(btn) {
    var m = state.processes.modal;
    if (!m) return;
    var row = btn.closest('.proc-port-row');
    if (!row) return;
    var side = row.dataset.side;
    var idx = Number(row.dataset.index);
    var arr = m.draft[side];
    if (!arr || !arr[idx]) return;
    var action = btn.getAttribute('data-proc-port-action');
    if (action === 'remove') {
      arr.splice(idx, 1);
      showProcessFormErrors([]);
      renderProcessModalPorts();
      return;
    }
    if (action === 'swap') {
      var other = side === 'inputs' ? 'outputs' : 'inputs';
      var port = arr[idx];
      if (m.draft[other].some(function (p) { return p.nodeId === port.nodeId; })) {
        showProcessFormErrors([(other === 'inputs' ? '输入' : '输出') + '端口已包含节点 ' + port.nodeId + '，无法移动']);
        return;
      }
      arr.splice(idx, 1);
      m.draft[other].push(port);
      showProcessFormErrors([]);
      renderProcessModalPorts();
    }
  }
  function saveProcessModal() {
    if (state.readonly) { toast('只读模式：不能保存过程', 'error', 1800); return; }
    var m = state.processes.modal;
    if (!m) return;
    var patch = {
      name: $('procName').value.trim(),
      type: $('procType').value,
      status: $('procStatus').value,
      note: $('procNote').value.trim(),
      evidence: parseEvidenceLines($('procEvidence').value),
      inputs: (m.draft.inputs || []).map(function (p) { var o = { nodeId: p.nodeId }; if (p.role && p.role.trim()) o.role = p.role.trim(); return o; }),
      outputs: (m.draft.outputs || []).map(function (p) { var o = { nodeId: p.nodeId }; if (p.role && p.role.trim()) o.role = p.role.trim(); return o; })
    };
    var now = nowMs();
    var pre = m.mode === 'edit' ? M.updateProcess(state.doc, m.processId, patch, now) : M.addProcess(state.doc, patch, now);
    if (!pre.ok) { showProcessFormErrors([pre.error]); return; }
    var wasEdit = m.mode === 'edit';
    var editId = m.processId;
    var res = commitOp(function (d) {
      return wasEdit ? M.updateProcess(d, editId, patch, nowMs()) : M.addProcess(d, patch, nowMs());
    });
    if (!res) return;
    if (wasEdit) {
      state.processes.selectedId = editId;
      closeProcessModal();
      renderAll();
      toast('过程已更新（可撤销；需保存）', 'ok', 1500);
    } else {
      var created = res.doc.processes[res.doc.processes.length - 1];
      state.processes.selectedId = created.id;
      closeProcessModal();
      renderAll();
      toast('过程已创建：' + created.name + '（可撤销；需保存）', 'ok', 1600);
    }
  }
  async function confirmDeleteProcess(id) {
    var proc = M.findProcess(state.doc, id);
    if (!proc) return;
    if (state.readonly) { toast('只读模式：不能删除过程', 'error', 1800); return; }
    var ok = await askConfirm('删除过程「' + (proc.name || proc.id) + '」？只删除该过程及其 2D 位置，不删除任何节点、逻辑关系或资源。');
    if (!ok) return;
    var res = commitOp(function (d) { return M.deleteProcess(d, id, nowMs()); });
    if (res) {
      if (state.processes.selectedId === id) state.processes.selectedId = null;
      if (state.processes.modal && state.processes.modal.processId === id) closeProcessModal();
      renderAll();
      toast('过程已删除（可撤销）', 'ok', 1400);
    }
  }
  /* ---------------- Phase 7: touch gestures (2D canvas) ---------------- */
  function isTouchExcludedTarget(target) {
    return !!(target && target.closest && target.closest('button,input,select,textarea,a,#contextMenu,#selectionBar,#emptyState,#canvasHint,[contenteditable]'));
  }
  function clearTouchLongPress() {
    var t = state.touch;
    if (t.longTimer) { clearTimeout(t.longTimer); t.longTimer = null; }
  }
  function suppressClicksFor(ms) {
    var t = state.touch;
    if (t.suppressTimer) { clearTimeout(t.suppressTimer); t.suppressTimer = null; }
    state.suppressClick = true;
    t.suppressTimer = setTimeout(function () {
      t.suppressTimer = null;
      state.suppressClick = false;
    }, ms || 400);
  }
  /* Cancel in-progress drags/pans/marquee without committing (visuals restored, doc untouched). */
  function cancelTouchDragState() {
    if (state.drag) {
      var d = state.drag;
      state.drag = null;
      if (d.multi) {
        (d.cards || []).forEach(function (c) {
          var o = d.orig && d.orig[c.dataset.id];
          if (o) { c.style.left = o.x + 'px'; c.style.top = o.y + 'px'; }
          c.classList.remove('dragging');
        });
      } else if (d.card) {
        d.card.style.left = d.origX + 'px';
        d.card.style.top = d.origY + 'px';
        d.card.classList.remove('dragging');
      }
      document.querySelectorAll('.node-card.drop-target').forEach(function (el) { el.classList.remove('drop-target'); });
    }
    if (state.processDrag) {
      var pd = state.processDrag;
      state.processDrag = null;
      if (pd.card) {
        pd.card.style.left = pd.origX + 'px';
        pd.card.style.top = pd.origY + 'px';
        pd.card.classList.remove('dragging');
      }
    }
    if (state.marquee) {
      state.marquee = null;
      if ($('marqueeBox')) $('marqueeBox').hidden = true;
    }
    if (state.pan) {
      state.pan = null;
      $('canvasWrap').classList.remove('panning');
    }
  }
  function touchMetrics2D() {
    var entries = Array.from(state.touch.points.entries()).slice(0, 2);
    var a = entries[0][1], b = entries[1][1];
    var rect = $('canvasWrap').getBoundingClientRect();
    return {
      dist: Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y)),
      midX: (a.x + b.x) / 2 - rect.left,
      midY: (a.y + b.y) / 2 - rect.top
    };
  }
  function startTouchPinch() {
    var t = state.touch;
    clearTouchLongPress();
    cancelTouchDragState();
    t.pinchSession = true;
    t.suppressDrag = true;
    t.singlePan = null;
    var m = touchMetrics2D();
    if (m.dist < 8) { t.pinch = null; return; }
    t.pinch = {
      startDist: m.dist,
      startZoom: state.view.zoom,
      startPanX: state.view.panX,
      startPanY: state.view.panY,
      startMidX: m.midX,
      startMidY: m.midY
    };
    suppressClicksFor(450);
  }
  function rebaseTouchPinch() {
    var t = state.touch;
    if (!t.pinch || t.points.size < 2) return;
    var m = touchMetrics2D();
    t.pinch = {
      startDist: Math.max(1, m.dist),
      startZoom: state.view.zoom,
      startPanX: state.view.panX,
      startPanY: state.view.panY,
      startMidX: m.midX,
      startMidY: m.midY
    };
  }
  function onTouchDownCapture(e) {
    if (e.pointerType !== 'touch') return;
    if (state.viewMode !== '2d' || state.workspace.open) return;
    if (isTouchExcludedTarget(e.target)) return;
    var t = state.touch;
    t.points.set(e.pointerId, { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY });
    if (t.points.size === 1) {
      t.pinch = null;
      t.singlePan = null;
      t.longFired = false;
      t.suppressDrag = false;
      t.pinchSession = false;
      clearTouchLongPress();
      var card = e.target.closest ? e.target.closest('.node-card') : null;
      if (card) {
        var id = card.dataset.id;
        var pointerId = e.pointerId;
        var sx = e.clientX, sy = e.clientY;
        t.longTimer = setTimeout(function () {
          t.longTimer = null;
          if (t.points.size !== 1 || t.pinch || t.suppressDrag) return;
          var p = t.points.get(pointerId);
          if (!p) return;
          if (Math.sqrt((p.x - sx) * (p.x - sx) + (p.y - sy) * (p.y - sy)) > 10) return;
          if (!M.findNode(state.doc, id)) return;
          t.longFired = true;
          t.suppressDrag = true;
          t.menuGuardUntil = Date.now() + 800;
          cancelTouchDragState();
          suppressClicksFor(500);
          openContextMenu(id, p.x, p.y);
        }, 600);
      }
    } else if (t.points.size === 2) {
      startTouchPinch();
      try { e.preventDefault(); } catch (_) { /* ignore */ }
    } else if (t.points.size > 2) {
      rebaseTouchPinch();
    }
  }
  function onTouchMoveCapture(e) {
    if (e.pointerType !== 'touch') return;
    var t = state.touch;
    if (!t.points.has(e.pointerId)) return;
    var p = t.points.get(e.pointerId);
    p.x = e.clientX;
    p.y = e.clientY;
    if (t.longTimer || t.longFired) {
      var movedFar = Math.sqrt((p.x - p.startX) * (p.x - p.startX) + (p.y - p.startY) * (p.y - p.startY)) > 10;
      if (t.longTimer && movedFar) clearTouchLongPress();
      if (t.longFired && movedFar) {
        t.longFired = false;
        t.suppressDrag = true;
        closeContextMenu();
        suppressClicksFor(300);
      }
    }
    if (t.pinch) {
      if (t.points.size < 2) return;
      var m = touchMetrics2D();
      if (t.pinch.startDist < 2) return;
      var newZoom = Math.max(0.35, Math.min(2.5, t.pinch.startZoom * (m.dist / t.pinch.startDist)));
      var ratio = newZoom / t.pinch.startZoom;
      state.view.zoom = newZoom;
      state.view.panX = m.midX - (t.pinch.startMidX - t.pinch.startPanX) * ratio;
      state.view.panY = m.midY - (t.pinch.startMidY - t.pinch.startPanY) * ratio;
      applyTransform();
      try { e.preventDefault(); } catch (_) { /* ignore */ }
      return;
    }
    if (t.singlePan && t.singlePan.pointerId === e.pointerId) {
      var dx = e.clientX - t.singlePan.lastX;
      var dy = e.clientY - t.singlePan.lastY;
      t.singlePan.lastX = e.clientX;
      t.singlePan.lastY = e.clientY;
      state.view.panX += dx;
      state.view.panY += dy;
      applyTransform();
      try { e.preventDefault(); } catch (_) { /* ignore */ }
    }
  }
  function onTouchEndCapture(e) {
    if (e.pointerType !== 'touch') return;
    var t = state.touch;
    if (!t.points.has(e.pointerId)) return;
    t.points.delete(e.pointerId);
    clearTouchLongPress();
    if (t.pinch) {
      if (t.points.size >= 2) {
        rebaseTouchPinch();
      } else {
        t.pinch = null;
        if (t.points.size === 1 && e.type !== 'pointercancel') {
          var rem = Array.from(t.points.entries())[0];
          t.singlePan = { pointerId: rem[0], lastX: rem[1].x, lastY: rem[1].y };
        } else {
          t.singlePan = null;
        }
        suppressClicksFor(400);
      }
    }
    if (t.points.size === 0) {
      var wasPinch = t.pinchSession;
      t.pinch = null;
      t.singlePan = null;
      t.pinchSession = false;
      if (wasPinch) suppressClicksFor(400);
      if (t.longFired) {
        t.longFired = false;
        if (e.type === 'pointercancel') {
          closeContextMenu();
          t.suppressDrag = true;
        }
        t.longReleaseGuardUntil = Date.now() + 180;
        suppressClicksFor(400);
      }
      t.suppressDrag = false;
    }
  }
  function resetTouchState() {
    var t = state.touch;
    clearTouchLongPress();
    if (t.suppressTimer) { clearTimeout(t.suppressTimer); t.suppressTimer = null; }
    t.points.clear();
    t.pinch = null;
    t.singlePan = null;
    t.longFired = false;
    t.suppressDrag = false;
    t.pinchSession = false;
    t.menuGuardUntil = 0;
    t.longReleaseGuardUntil = 0;
    state.suppressClick = false;
  }

  function onProcessPointerDown(e) {
    if (e.pointerType === 'touch' && (state.touch.pinch || state.touch.suppressDrag || state.touch.points.size > 1)) return;
    var card = e.target && e.target.closest ? e.target.closest('.process-card') : null;
    if (!card) return;
    if (e.button !== 0) return;
    if (state.readonly) return;
    var id = card.dataset.id;
    var proc = M.findProcess(state.doc, id);
    if (!proc) return;
    var pos = processDisplayPosition(proc);
    state.processDrag = { id: id, card: card, startX: e.clientX, startY: e.clientY, origX: pos.x, origY: pos.y, moved: false };
    try { card.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    if (e.pointerType !== 'touch') e.preventDefault();
    e.stopPropagation();
  }

  /* ---------------- sidebar ---------------- */
  function fillSelect(sel, options, value) {
    sel.innerHTML = '';
    options.forEach(function (o) {
      var opt = document.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      sel.appendChild(opt);
    });
    if (value !== undefined && value !== null) sel.value = String(value);
  }

  function appendSearchGroup(box, label) {
    var g = document.createElement('div');
    g.className = 'search-group-title';
    g.textContent = label;
    box.appendChild(g);
  }

  function appendIndexHint(box, text, actionLabel, actionFn) {
    var hint = document.createElement('div');
    hint.className = 'search-hint';
    var span = document.createElement('span');
    span.textContent = text;
    hint.appendChild(span);
    if (actionLabel && actionFn) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn tiny primary';
      btn.textContent = actionLabel;
      btn.disabled = state.readonly;
      btn.addEventListener('click', actionFn);
      hint.appendChild(btn);
    }
    box.appendChild(hint);
  }

  function openContentHit(hit, terms) {
    var res = M.findResource(state.doc, hit.resourceId);
    if (!res) { toast('资源已不存在', 'error'); return; }
    if (hit.entryKind === 'pdf' || res.kind === 'pdf') {
      openPdfReader(hit.resourceId, { page: hit.page, terms: terms || [] });
    } else if (res.kind === 'txt' || res.kind === 'markdown') {
      openPreview(hit.resourceId, { terms: terms || [] });
    } else {
      openResourceModal('edit', hit.resourceId);
    }
  }

  function renderSearch() {
    var q = $('searchInput').value.trim();
    var box = $('searchResults');
    box.innerHTML = '';
    if (!q) return;
    var res = M.searchKnowledge(state.doc, q);
    var parsed = TI ? TI.parseQuery(q) : { valid: false, reason: 'empty', terms: [] };
    var content = { hits: [], total: 0, truncated: false, reason: parsed.valid ? 'no-index' : parsed.reason, terms: parsed.terms || [] };
    if (TI && parsed.valid && state.textIndex.index) {
      content = TI.searchIndex(state.textIndex.index, state.doc.resources, q, { limit: TI.MAX_RESULTS });
    } else if (TI && parsed.valid && state.textIndex.corrupted) {
      content.reason = 'corrupted-index';
    }
    var hasAny = res.nodes.length || res.resources.length || content.hits.length;
    if (res.nodes.length) {
      appendSearchGroup(box, '节点 (' + res.nodes.length + ')');
      res.nodes.forEach(function (id) {
        var n = M.findNode(state.doc, id);
        if (!n) return;
        var row = document.createElement('div');
        row.className = 'search-row';
        row.dataset.kind = 'node';
        row.dataset.id = id;
        var icon = document.createElement('span'); icon.className = 'type-icon'; icon.textContent = typeMeta(n.type).icon;
        var t = document.createElement('span'); t.textContent = n.title || '（无标题）';
        var dim = document.createElement('span'); dim.className = 'dim'; dim.textContent = '节点 · ' + id;
        row.appendChild(icon); row.appendChild(t); row.appendChild(dim);
        row.addEventListener('click', function () { selectNode(id, true); });
        box.appendChild(row);
      });
    }
    if (res.resources.length) {
      appendSearchGroup(box, '资源 (' + res.resources.length + ')');
      res.resources.forEach(function (id) {
        var r = M.findResource(state.doc, id);
        if (!r) return;
        var row = document.createElement('div');
        row.className = 'search-row';
        row.dataset.kind = 'resource';
        row.dataset.id = id;
        var tag = document.createElement('span'); tag.className = 'kind-tag'; tag.textContent = resKindMeta(r.kind).tag;
        var t = document.createElement('span'); t.textContent = r.title || '（未命名资源）';
        var dim = document.createElement('span'); dim.className = 'dim'; dim.textContent = '资源 · ' + id;
        row.appendChild(tag); row.appendChild(t); row.appendChild(dim);
        row.addEventListener('click', function () { openResourceModal('edit', id); });
        box.appendChild(row);
      });
    }
    if (content.hits.length) {
      appendSearchGroup(box, '内容命中 (' + content.total + (content.truncated ? ' · 仅显示前 ' + content.hits.length + ' 条' : '') + ')');
      content.hits.forEach(function (hit) {
        var row = document.createElement('div');
        row.className = 'search-row search-hit';
        row.dataset.kind = 'content';
        row.dataset.resourceId = hit.resourceId;
        row.dataset.page = String(hit.page);
        var head = document.createElement('div');
        head.className = 'search-hit-head';
        var tag = document.createElement('span'); tag.className = 'kind-tag'; tag.textContent = resKindMeta(hit.entryKind || hit.resourceKind).tag;
        var title = document.createElement('span'); title.className = 'search-hit-title'; title.textContent = hit.resourceTitle;
        var loc = document.createElement('span'); loc.className = 'search-hit-loc'; loc.textContent = hit.entryKind === 'pdf' ? ('第 ' + hit.page + ' 页') : '文本';
        head.appendChild(tag); head.appendChild(title); head.appendChild(loc);
        row.appendChild(head);
        var snip = document.createElement('div');
        snip.className = 'search-snippet';
        // snippetHtml is built from escaped text + <mark> only (never raw user HTML)
        snip.innerHTML = (hit.prefix ? '…' : '') + hit.snippetHtml + (hit.suffix ? '…' : '');
        row.appendChild(snip);
        row.addEventListener('click', function () { openContentHit(hit, content.terms); });
        box.appendChild(row);
      });
    }
    if (!hasAny) {
      if (parsed.valid && (content.reason === 'no-index' || content.reason === 'corrupted-index')) {
        if (content.reason === 'corrupted-index') {
          appendIndexHint(box, state.readonly ? '内容索引文件损坏；只读模式不能重建索引。' : '内容索引文件损坏，可重建索引覆盖。', '重建索引', function () { buildTextIndex('rebuild'); });
        } else if (state.readonly) {
          appendIndexHint(box, '只读模式：尚无内容索引，不能建立索引（仅搜索节点/资源标题）。', null, null);
        } else {
          appendIndexHint(box, '尚未建立内容索引（仅搜索节点/资源标题）。', '建立索引', function () { buildTextIndex('update'); });
        }
      } else if (parsed.reason === 'query-too-long') {
        appendIndexHint(box, '查询过长：最多 ' + TI.MAX_QUERY_CHARS + ' 个字符。', null, null);
      }
      var empty = document.createElement('div');
      empty.className = 'search-empty';
      empty.textContent = '没有匹配的节点、资源或内容';
      box.appendChild(empty);
      return;
    }
    if (parsed.valid && !content.hits.length && (content.reason === 'no-index' || content.reason === 'corrupted-index')) {
      var noIdxText;
      if (content.reason === 'corrupted-index') noIdxText = state.readonly ? '内容索引文件损坏；只读模式不能重建索引。' : '内容索引文件损坏，可重建索引覆盖。';
      else noIdxText = state.readonly ? '只读模式：尚无内容索引，不能建立索引（仅搜索节点/资源标题）。' : '未建立内容索引：当前仅显示节点/资源标题命中。';
      appendIndexHint(box, noIdxText, state.readonly ? null : '建立索引', state.readonly ? null : function () { buildTextIndex('update'); });
    } else if (content.reason === 'query-too-long') {
      appendIndexHint(box, '内容搜索：查询过长（最多 ' + TI.MAX_QUERY_CHARS + ' 个字符）。', null, null);
    }
  }

  /* Wrap matched terms in <mark> inside rendered preview text (TXT / Markdown). */
  function highlightTermsInElement(rootEl, terms) {
    if (!rootEl || !terms || !terms.length) return 0;
    var lowerTerms = terms.map(function (t) { return String(t).toLowerCase(); }).filter(Boolean);
    if (!lowerTerms.length) return 0;
    var walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, null, false);
    var nodes = [];
    var n;
    while ((n = walker.nextNode())) nodes.push(n);
    var count = 0;
    nodes.forEach(function (node) {
      var text = node.nodeValue || '';
      var lower = text.toLowerCase();
      var ranges = [];
      lowerTerms.forEach(function (t) {
        var from = 0;
        while (from < lower.length) {
          var idx = lower.indexOf(t, from);
          if (idx < 0) break;
          ranges.push([idx, idx + t.length]);
          from = idx + Math.max(1, t.length);
          if (ranges.length > 100) break;
        }
      });
      if (!ranges.length) return;
      ranges.sort(function (a, b) { return a[0] - b[0] || b[1] - a[1]; });
      var frag = document.createDocumentFragment();
      var cursor = 0;
      ranges.forEach(function (r) {
        if (r[0] < cursor) return;
        frag.appendChild(document.createTextNode(text.slice(cursor, r[0])));
        var mark = document.createElement('mark');
        mark.className = 'search-hit-mark';
        mark.textContent = text.slice(r[0], r[1]);
        frag.appendChild(mark);
        cursor = r[1];
        count += 1;
      });
      frag.appendChild(document.createTextNode(text.slice(cursor)));
      if (node.parentNode) node.parentNode.replaceChild(frag, node);
    });
    var first = rootEl.querySelector('mark.search-hit-mark');
    if (first && typeof first.scrollIntoView === 'function') {
      try { first.scrollIntoView({ block: 'center' }); } catch (e) { /* ignore */ }
    }
    return count;
  }

  function locatorSummary(res) {
    var loc = res.locator || {};
    if (loc.url) return loc.url;
    if (loc.path) return loc.path;
    if (res.kind === 'onenote-page' || res.kind === 'onenote-section') {
      return ['pageId=' + (loc.pageId || '-'), 'sectionId=' + (loc.sectionId || '-'), 'notebookId=' + (loc.notebookId || '-')].join(' · ');
    }
    var keys = Object.keys(loc);
    return keys.length ? keys.map(function (k) { return k + '=' + loc[k]; }).join(' · ') : '（未填写 locator）';
  }

  function renderDetail() {
    var ro = state.readonly;
    var node = state.selectedId ? M.findNode(state.doc, state.selectedId) : null;
    $('detailEmpty').hidden = !!node;
    $('detailBody').hidden = !node;
    if (!node) { state._render.detailDoc = null; return; }
    var dSig = node.id + '|' + (state.lastStatusJson || '') + '|' + (ro ? '1' : '0');
    if (state._render.detailDoc === state.doc && state._render.detailSig === dSig) return;
    var id = node.id;

    $('nodeTitle').value = node.title || '';
    $('nodeContent').value = node.content || '';
    $('nodeContentFormat').value = node.contentFormat || 'markdown';
    $('nodeIdText').textContent = id;

    fillSelect($('nodeType'), M.NODE_TYPES.map(function (t) { return { value: t, label: typeMeta(t).label + ' (' + t + ')' }; }), node.type);
    var parentOptions = [{ value: '', label: '（顶层 / 无父节点）' }];
    state.doc.nodes.forEach(function (n) {
      if (n.id === id) return;
      if (M.isDescendant(state.doc, id, n.id)) return;
      parentOptions.push({ value: n.id, label: n.title + ' · ' + n.id });
    });
    fillSelect($('parentSelect'), parentOptions, node.mapParentId || '');

    ['nodeTitle', 'nodeType', 'nodeContent', 'nodeContentFormat', 'nodeContentFormat', 'parentSelect'].forEach(function (fid) { $(fid).disabled = ro; });
    var sibs = M.siblingsOf(state.doc, node);
    var idx = sibs.findIndex(function (n) { return n.id === id; });
    $('btnMoveUp').disabled = ro || idx <= 0;
    $('btnMoveDown').disabled = ro || idx < 0 || idx >= sibs.length - 1;
    $('btnAddChild').disabled = ro;
    $('btnAddSibling').disabled = ro;
    $('btnDeleteNode').disabled = ro;

    // palette
    var pal = $('palette');
    pal.innerHTML = '';
    var current = (node.metadata && node.metadata.nodeColor) || null;
    var defBtn = document.createElement('button');
    defBtn.type = 'button';
    defBtn.className = 'swatch default' + (current === null ? ' active' : '');
    defBtn.title = '默认颜色';
    defBtn.disabled = ro;
    defBtn.addEventListener('click', function () { commitOp(function (d) { return M.setNodeColor(d, id, null, nowMs()); }); });
    pal.appendChild(defBtn);
    M.PALETTE.forEach(function (color) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch' + (current === color ? ' active' : '');
      b.style.background = color;
      b.title = color;
      b.dataset.color = color;
      b.disabled = ro;
      b.addEventListener('click', function () { commitOp(function (d) { return M.setNodeColor(d, id, color, nowMs()); }); });
      pal.appendChild(b);
    });
    $('btnColorReset').disabled = ro;
    $('btnEmphasis').disabled = ro;
    $('btnEmphasis').textContent = '重点：' + (node.metadata && node.metadata.emphasis ? '开' : '关');
    $('btnHideNode').disabled = ro;

    // relations
    var rels = M.relationsOfNode(state.doc, id);
    $('relationCount').textContent = '(' + rels.length + ')';
    var relBox = $('nodeRelations');
    relBox.innerHTML = '';
    if (!rels.length) {
      var none = document.createElement('div'); none.className = 'muted'; none.textContent = '暂无关系'; relBox.appendChild(none);
    }
    rels.forEach(function (rel) {
      var otherId = rel.from === id ? rel.to : rel.from;
      var other = M.findNode(state.doc, otherId);
      var item = document.createElement('div');
      item.className = 'item';
      item.dataset.relId = rel.id;
      var head = document.createElement('div');
      head.className = 'item-head';
      var title = document.createElement('span');
      title.className = 'item-title';
      var fromN = M.findNode(state.doc, rel.from), toN = M.findNode(state.doc, rel.to);
      title.textContent = (rel.from === id ? '当前节点' : (fromN ? fromN.title : rel.from)) + ' → ' + (rel.to === id ? '当前节点' : (toN ? toN.title : rel.to));
      head.appendChild(title);
      item.appendChild(head);
      var actions = document.createElement('div');
      actions.className = 'item-actions';
      var typeSel = document.createElement('select');
      typeSel.className = 'rel-edit-type';
      fillSelect(typeSel, M.RELATION_TYPES.map(function (t) { return { value: t, label: relMeta(t).label + ' (' + t + ')' }; }), rel.type);
      typeSel.disabled = ro;
      var labelIn = document.createElement('input');
      labelIn.type = 'text';
      labelIn.className = 'rel-edit-label';
      labelIn.placeholder = '标签';
      labelIn.value = rel.label || '';
      labelIn.disabled = ro;
      actions.appendChild(typeSel);
      actions.appendChild(labelIn);
      item.appendChild(actions);
      var actions2 = document.createElement('div');
      actions2.className = 'item-actions';
      var noteIn = document.createElement('input');
      noteIn.type = 'text';
      noteIn.className = 'rel-edit-note';
      noteIn.placeholder = '备注';
      noteIn.value = rel.note || '';
      noteIn.disabled = ro;
      var saveBtn = document.createElement('button');
      saveBtn.className = 'btn small'; saveBtn.textContent = '保存'; saveBtn.disabled = ro;
      saveBtn.addEventListener('click', function () {
        commitOp(function (d) { return M.updateRelation(d, rel.id, { type: typeSel.value, label: labelIn.value, note: noteIn.value }, nowMs()); });
      });
      var delBtn = document.createElement('button');
      delBtn.className = 'btn small danger'; delBtn.textContent = '删除'; delBtn.disabled = ro;
      delBtn.addEventListener('click', function () {
        commitOp(function (d) { return M.deleteRelation(d, rel.id); });
        toast('关系已删除（可撤销）', '', 1200);
      });
      actions2.appendChild(noteIn); actions2.appendChild(saveBtn); actions2.appendChild(delBtn);
      item.appendChild(actions2);
      relBox.appendChild(item);
    });

    var toOptions = state.doc.nodes.filter(function (n) { return n.id !== id; }).map(function (n) { return { value: n.id, label: n.title + ' · ' + n.id }; });
    fillSelect($('relTo'), toOptions);
    fillSelect($('relType'), M.RELATION_TYPES.map(function (t) { return { value: t, label: relMeta(t).label + ' (' + t + ')' }; }), 'supports');
    $('relTo').disabled = ro || toOptions.length === 0;
    $('relType').disabled = ro;
    $('relLabel').disabled = ro;
    $('relNote').disabled = ro;
    $('btnAddRelation').disabled = ro || toOptions.length === 0;

    // resources / links
    var links = M.linksOfNode(state.doc, id);
    $('linkCount').textContent = '(' + links.length + ')';
    var linkBox = $('nodeLinks');
    linkBox.innerHTML = '';
    if (!links.length) {
      var lnone = document.createElement('div'); lnone.className = 'muted'; lnone.textContent = '暂无资源关联'; linkBox.appendChild(lnone);
    }
    links.forEach(function (link) {
      var res = M.findResource(state.doc, link.resourceId);
      if (!res) return;
      var item = document.createElement('div');
      item.className = 'item';
      item.dataset.linkId = link.id;
      item.dataset.resourceId = res.id;
      var head = document.createElement('div');
      head.className = 'item-head';
      var tag = document.createElement('span');
      tag.className = 'kind-tag' + (link.isPrimary ? ' primary' : '');
      tag.textContent = resKindMeta(res.kind).tag;
      var title = document.createElement('span');
      title.className = 'item-title';
      title.textContent = res.title || '（未命名资源）';
      head.appendChild(tag); head.appendChild(title);
      if (link.isPrimary) {
        var pb = document.createElement('span'); pb.className = 'badge primary-res'; pb.textContent = '主资源'; head.appendChild(pb);
      }
      var st = statusOf(res.id);
      if (st && st.missing) {
        var miss = document.createElement('span'); miss.className = 'status-tag missing'; miss.textContent = '文件缺失'; head.appendChild(miss);
      }
      item.appendChild(head);
      var sub = document.createElement('div');
      sub.className = 'item-sub';
      sub.textContent = resKindMeta(res.kind).label + ' · ' + (res.storage === 'managed' ? '托管' : '链接') + ' · ' + locatorSummary(res) + ' · ' + res.id;
      item.appendChild(sub);
      var actions = document.createElement('div');
      actions.className = 'item-actions';
      var roleSel = document.createElement('select');
      roleSel.className = 'link-edit-role';
      fillSelect(roleSel, M.LINK_ROLES.map(function (r) { return { value: r, label: roleLabel(r) }; }), link.role);
      if (M.LINK_ROLES.indexOf(link.role) < 0) {
        var o = document.createElement('option'); o.value = link.role; o.textContent = link.role; roleSel.appendChild(o); roleSel.value = link.role;
      }
      roleSel.disabled = ro;
      roleSel.addEventListener('change', function () {
        commitOp(function (d) { return M.updateLink(d, link.id, { role: roleSel.value }); });
      });
      var starBtn = document.createElement('button');
      starBtn.className = 'btn small'; starBtn.textContent = link.isPrimary ? '取消主资源' : '设为主资源'; starBtn.disabled = ro;
      starBtn.addEventListener('click', function () {
        commitOp(function (d) { return M.updateLink(d, link.id, { isPrimary: !link.isPrimary }); });
      });
      actions.appendChild(roleSel); actions.appendChild(starBtn);
      if (res.kind === 'pdf') {
        var pdfPrevBtn = document.createElement('button');
        pdfPrevBtn.className = 'btn small'; pdfPrevBtn.textContent = '预览'; pdfPrevBtn.dataset.action = 'preview';
        pdfPrevBtn.addEventListener('click', function () { openPreview(res.id); });
        actions.appendChild(pdfPrevBtn);
        var readBtn = document.createElement('button');
        readBtn.className = 'btn small primary'; readBtn.textContent = '在应用内阅读'; readBtn.dataset.action = 'read';
        readBtn.addEventListener('click', function () { openPdfReader(res.id); });
        actions.appendChild(readBtn);
      }
      if (isPreviewable(res.kind)) {
        var prevBtn = document.createElement('button');
        prevBtn.className = 'btn small'; prevBtn.textContent = '预览'; prevBtn.dataset.action = 'preview';
        prevBtn.addEventListener('click', function () { openPreview(res.id); });
        actions.appendChild(prevBtn);
      }
      if (isOpenable(res.kind)) {
        var openBtn = document.createElement('button');
        openBtn.className = 'btn small'; openBtn.textContent = '打开'; openBtn.dataset.action = 'open';
        openBtn.addEventListener('click', function () { openResource(res.id); });
        actions.appendChild(openBtn);
      }
      if (isFileKind(res.kind)) {
        var relocBtn = document.createElement('button');
        relocBtn.className = 'btn small'; relocBtn.textContent = '重新定位…'; relocBtn.dataset.action = 'relocate'; relocBtn.disabled = ro;
        relocBtn.addEventListener('click', function () { openRelocateModal(res.id); });
        actions.appendChild(relocBtn);
        if (res.storage === 'linked') {
          var cmBtn = document.createElement('button');
          cmBtn.className = 'btn small'; cmBtn.textContent = '复制到托管目录'; cmBtn.dataset.action = 'copy-managed'; cmBtn.disabled = ro;
          cmBtn.addEventListener('click', function () { convertToManaged(res.id); });
          actions.appendChild(cmBtn);
        }
      }
      var editBtn = document.createElement('button');
      editBtn.className = 'btn small'; editBtn.textContent = '编辑资源'; editBtn.disabled = ro;
      editBtn.addEventListener('click', function () { openResourceModal('edit', res.id); });
      var unlinkBtn = document.createElement('button');
      unlinkBtn.className = 'btn small danger'; unlinkBtn.textContent = '移除关联'; unlinkBtn.disabled = ro;
      unlinkBtn.addEventListener('click', function () {
        commitOp(function (d) { return M.unlinkResource(d, link.id); });
        toast('已移除关联（资源与外部文件保留，可撤销）', '', 1500);
      });
      actions.appendChild(editBtn); actions.appendChild(unlinkBtn);
      item.appendChild(actions);
      linkBox.appendChild(item);
    });

    var linkedRes = new Set(links.map(function (l) { return l.resourceId; }));
    var avail = state.doc.resources.filter(function (r) { return !linkedRes.has(r.id); });
    var opts = avail.length ? avail.map(function (r) { return { value: r.id, label: r.title + ' · ' + resKindMeta(r.kind).tag + ' · ' + r.id }; }) : [{ value: '', label: '（没有可关联的资源，请先新建）' }];
    fillSelect($('linkResourceSelect'), opts);
    fillSelect($('linkRoleSelect'), M.LINK_ROLES.map(function (r) { return { value: r, label: roleLabel(r) }; }), 'source');
    $('linkResourceSelect').disabled = ro || !avail.length;
    $('linkRoleSelect').disabled = ro;
    $('linkPrimary').disabled = ro;
    $('btnLinkExisting').disabled = ro || !avail.length;
    $('btnNewResource').disabled = ro;
    state._render.detailDoc = state.doc;
    state._render.detailSig = dSig;
  }

  function renderHiddenList() {
    var layout = M.defaultLayout(state.doc);
    var hidden = (layout && layout.hiddenNodeIds) || [];
    var box = $('hiddenList');
    box.innerHTML = '';
    if (!hidden.length) {
      var none = document.createElement('div'); none.className = 'muted'; none.textContent = '当前没有隐藏节点。'; box.appendChild(none);
    }
    hidden.forEach(function (id) {
      var n = M.findNode(state.doc, id);
      var item = document.createElement('div');
      item.className = 'item';
      var head = document.createElement('div'); head.className = 'item-head';
      var t = document.createElement('span'); t.className = 'item-title'; t.textContent = (n ? n.title : '（已不存在）') + ' · ' + id;
      head.appendChild(t); item.appendChild(head);
      var actions = document.createElement('div'); actions.className = 'item-actions';
      var btn = document.createElement('button'); btn.className = 'btn small'; btn.textContent = '恢复显示'; btn.disabled = state.readonly;
      btn.addEventListener('click', function () {
        commitOp(function (d) { return M.showNodes(d, [id]); });
        renderHiddenList();
        toast('已恢复显示', 'ok', 1200);
      });
      actions.appendChild(btn); item.appendChild(actions); box.appendChild(item);
    });
    $('btnShowAllHidden').disabled = state.readonly || !hidden.length;
  }

  function renderPendingCleanup() {
    var pending = Array.isArray(state.doc.pendingCleanup) ? state.doc.pendingCleanup : [];
    $('pendingCount').textContent = '(' + pending.length + ')';
    var box = $('pendingCleanupList');
    box.innerHTML = '';
    $('btnCleanupAll').disabled = state.readonly || pending.length === 0;
    if (!pending.length) {
      var none = document.createElement('div'); none.className = 'muted'; none.textContent = '没有待清理的托管文件。'; box.appendChild(none);
      return;
    }
    pending.forEach(function (entry) {
      var item = document.createElement('div');
      item.className = 'item';
      item.dataset.cleanupId = entry.id;
      var head = document.createElement('div'); head.className = 'item-head';
      var title = document.createElement('span'); title.className = 'item-title'; title.textContent = entry.title || '（未命名）';
      var idTag = document.createElement('span'); idTag.className = 'muted'; idTag.textContent = entry.id + ' · ' + entry.resourceId;
      head.appendChild(title); head.appendChild(idTag);
      item.appendChild(head);
      var sub = document.createElement('div'); sub.className = 'item-sub';
      var when = entry.deletedAt ? new Date(entry.deletedAt).toLocaleString() : '-';
      sub.textContent = '托管副本：' + entry.relativePath + ' · ' + (typeof entry.size === 'number' ? entry.size + ' B' : '大小未知') + ' · 删除于 ' + when;
      item.appendChild(sub);
      var actions = document.createElement('div'); actions.className = 'item-actions';
      var btn = document.createElement('button');
      btn.className = 'btn small danger'; btn.textContent = '清理…'; btn.disabled = state.readonly;
      btn.addEventListener('click', function () { confirmCleanup(entry.id); });
      actions.appendChild(btn); item.appendChild(actions);
      box.appendChild(item);
    });
  }

  /* Load cached PDF thumbnail via fetch (avoids console noise on 404) and show it in the library item. */
  function attachPdfThumb(item, res) {
    var row = document.createElement('div');
    row.className = 'res-thumb-row';
    var ph = document.createElement('span');
    ph.className = 'res-thumb-ph';
    ph.textContent = 'PDF';
    row.appendChild(ph);
    item.appendChild(row);
    fetch('/api/resources/thumbnail?id=' + encodeURIComponent(res.id) + '&v=' + state.thumbNonce, { cache: 'no-store' }).then(function (resp) {
      if (!resp.ok) return null;
      return resp.blob();
    }).then(function (blob) {
      if (!blob) return;
      var url = URL.createObjectURL(blob);
      var img = document.createElement('img');
      img.className = 'res-thumb';
      img.alt = (res.title || 'PDF') + ' 首页缩略图';
      img.dataset.resourceId = res.id;
      img.src = url;
      img.addEventListener('load', function () {
        ph.hidden = true;
        img.hidden = false;
        row.insertBefore(img, ph);
        setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ } }, 8000);
      });
      img.hidden = true;
    }).catch(function () { /* no cached thumbnail */ });
  }

  function renderResourceLibrary() {
    var box = $('resourceLibraryList');
    box.innerHTML = '';
    var libOpen = $('resourceLibraryModal') && !$('resourceLibraryModal').hidden;
    if ($('btnClearThumbs')) $('btnClearThumbs').disabled = state.readonly;
    if (!state.doc.resources.length) {
      var none = document.createElement('div'); none.className = 'muted'; none.textContent = '资源库为空。点击「新建资源」添加 url、OneNote 页面引用或文件路径。'; box.appendChild(none);
    }
    state.doc.resources.forEach(function (res) {
      var item = document.createElement('div');
      item.className = 'item';
      item.dataset.resourceId = res.id;
      var head = document.createElement('div'); head.className = 'item-head';
      var tag = document.createElement('span'); tag.className = 'kind-tag'; tag.textContent = resKindMeta(res.kind).tag;
      var title = document.createElement('span'); title.className = 'item-title'; title.textContent = res.title || '（未命名资源）';
      var idTag = document.createElement('span'); idTag.className = 'muted'; idTag.textContent = res.id;
      head.appendChild(tag); head.appendChild(title); head.appendChild(idTag);
      var st = statusOf(res.id);
      if (st && st.missing) {
        var miss = document.createElement('span'); miss.className = 'status-tag missing'; miss.textContent = '文件缺失'; head.appendChild(miss);
      } else if (st && st.exists === true) {
        var okTag = document.createElement('span'); okTag.className = 'status-tag exists'; okTag.textContent = '存在'; head.appendChild(okTag);
      } else if (isFileKind(res.kind) && st && st.exists === false && !st.missing) {
        var errTag = document.createElement('span'); errTag.className = 'status-tag missing'; errTag.textContent = '不可用'; head.appendChild(errTag);
      }
      item.appendChild(head);
      if (res.kind === 'pdf' && libOpen) attachPdfThumb(item, res);
      var sub = document.createElement('div'); sub.className = 'item-sub';
      var linkedNodes = state.doc.nodeResourceLinks.filter(function (l) { return l.resourceId === res.id; }).map(function (l) {
        var n = M.findNode(state.doc, l.nodeId);
        return (n ? n.title : l.nodeId) + (l.isPrimary ? '（主）' : '');
      });
      sub.textContent = resKindMeta(res.kind).label + ' · ' + (res.storage === 'managed' ? '托管（managed）' : '链接（linked）') + ' · ' + locatorSummary(res) + ' · 关联节点：' + (linkedNodes.length ? linkedNodes.join('、') : '无');
      if (res.storage === 'managed' && res.locator && res.locator.originalPath) {
        sub.textContent += ' · 原件：' + res.locator.originalPath;
      }
      item.appendChild(sub);
      var actions = document.createElement('div'); actions.className = 'item-actions';
      if (res.kind === 'pdf') {
        var pdfPrevBtn = document.createElement('button'); pdfPrevBtn.className = 'btn small'; pdfPrevBtn.textContent = '预览'; pdfPrevBtn.dataset.action = 'preview';
        pdfPrevBtn.addEventListener('click', function () { openPreview(res.id); });
        actions.appendChild(pdfPrevBtn);
        var readBtn = document.createElement('button'); readBtn.className = 'btn small primary'; readBtn.textContent = '阅读'; readBtn.dataset.action = 'read';
        readBtn.addEventListener('click', function () { openPdfReader(res.id); });
        actions.appendChild(readBtn);
        var thumbBtn = document.createElement('button'); thumbBtn.className = 'btn small'; thumbBtn.textContent = '生成缩略图'; thumbBtn.dataset.action = 'thumb'; thumbBtn.disabled = state.readonly;
        thumbBtn.addEventListener('click', function () { generateThumbnail(res.id); });
        actions.appendChild(thumbBtn);
      }
      if (isPreviewable(res.kind)) {
        var prevBtn = document.createElement('button'); prevBtn.className = 'btn small'; prevBtn.textContent = '预览';
        prevBtn.addEventListener('click', function () { openPreview(res.id); });
        actions.appendChild(prevBtn);
      }
      if (isOpenable(res.kind)) {
        var openBtn = document.createElement('button'); openBtn.className = 'btn small'; openBtn.textContent = '打开';
        openBtn.addEventListener('click', function () { openResource(res.id); });
        actions.appendChild(openBtn);
      }
      if (isFileKind(res.kind)) {
        var relocBtn = document.createElement('button'); relocBtn.className = 'btn small'; relocBtn.textContent = '重新定位…'; relocBtn.disabled = state.readonly;
        relocBtn.addEventListener('click', function () { openRelocateModal(res.id); });
        actions.appendChild(relocBtn);
        if (res.storage === 'linked') {
          var cmBtn = document.createElement('button'); cmBtn.className = 'btn small'; cmBtn.textContent = '复制到托管目录'; cmBtn.disabled = state.readonly;
          cmBtn.addEventListener('click', function () { convertToManaged(res.id); });
          actions.appendChild(cmBtn);
        }
      }
      var editBtn = document.createElement('button'); editBtn.className = 'btn small'; editBtn.textContent = '编辑'; editBtn.disabled = state.readonly;
      editBtn.addEventListener('click', function () { openResourceModal('edit', res.id); });
      var delBtn = document.createElement('button'); delBtn.className = 'btn small danger'; delBtn.textContent = '删除资源…'; delBtn.disabled = state.readonly;
      delBtn.addEventListener('click', function () { confirmDeleteResource(res.id); });
      actions.appendChild(editBtn); actions.appendChild(delBtn); item.appendChild(actions);
      box.appendChild(item);
    });
    renderPendingCleanup();
  }

  /* ---------------- Phase 5C: relation filter panel (2D / 3D shared) ---------------- */
  function initRelationFilterPanel() {
    var box = $('relFilterTypes');
    if (!box) return;
    box.innerHTML = '';
    (M.RELATION_TYPES || []).forEach(function (type) {
      var meta = REL_META[type] || REL_META.custom;
      var label = document.createElement('label');
      label.className = 'check';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.dataset.relFilterType = type;
      cb.checked = state.view3d.relationTypes[type] !== false;
      cb.addEventListener('change', function () {
        state.view3d.relationTypes[type] = cb.checked;
        syncRelationFilterControls();
        onRelationFilterChanged('2d');
      });
      var dot = document.createElement('span');
      dot.className = 'rel-dot';
      dot.style.background = meta.color;
      var txt = document.createElement('span');
      txt.textContent = meta.label;
      label.appendChild(cb);
      label.appendChild(dot);
      label.appendChild(txt);
      box.appendChild(label);
    });
    if ($('relFilterShowLogical')) {
      $('relFilterShowLogical').addEventListener('change', function () {
        state.view3d.showRelations = this.checked;
        syncRelationFilterControls();
        onRelationFilterChanged('shared');
      });
    }
    if ($('btnRelFilterAll')) $('btnRelFilterAll').addEventListener('click', function () { setAllRelationFilter('all'); });
    if ($('btnRelFilterNone')) $('btnRelFilterNone').addEventListener('click', function () { setAllRelationFilter('none'); });
    if ($('btnRelFilterDefault')) $('btnRelFilterDefault').addEventListener('click', function () { setAllRelationFilter('default'); });
  }

  function setAllRelationFilter(mode) {
    var types = (M.RELATION_TYPES || []);
    types.forEach(function (t) {
      if (mode === 'all' || mode === 'default') state.view3d.relationTypes[t] = true;
      else state.view3d.relationTypes[t] = false;
    });
    if (mode === 'all' || mode === 'default') {
      state.view3d.showRelations = true;
      distinctRelationLayers().forEach(function (l) { state.relationFilter.layers[l] = true; });
    }
    syncRelationFilterControls();
    onRelationFilterChanged('shared');
  }

  function syncRelationFilterControls() {
    document.querySelectorAll('#relFilterTypes input[data-rel-filter-type]').forEach(function (cb) {
      cb.checked = state.view3d.relationTypes[cb.dataset.relFilterType] !== false;
    });
    document.querySelectorAll('#sp3RelTypes input[data-rel-type]').forEach(function (cb) {
      cb.checked = state.view3d.relationTypes[cb.dataset.relType] !== false;
    });
    document.querySelectorAll('#relFilterLayers input[data-rel-filter-layer]').forEach(function (cb) {
      cb.checked = relLayerAllowed(cb.dataset.relFilterLayer);
    });
    if ($('relFilterShowLogical')) $('relFilterShowLogical').checked = state.view3d.showRelations !== false;
    if ($('sp3ShowRelations')) $('sp3ShowRelations').checked = state.view3d.showRelations !== false;
  }

  function renderRelationFilterPanel() {
    if (!$('relationFilterPanel')) return;
    // layer checkboxes (only when data uses more than the default layer, or layer disabled)
    var layers = distinctRelationLayers();
    var wrap = $('relFilterLayersWrap');
    var lbox = $('relFilterLayers');
    var showLayers = layers.length > 1 || layers.some(function (l) { return state.relationFilter.layers[l] === false; });
    if (wrap) wrap.hidden = !showLayers;
    if (lbox) {
      var sig = layers.join('|');
      if (lbox.dataset.sig !== sig) {
        lbox.dataset.sig = sig;
        lbox.innerHTML = '';
        layers.forEach(function (layer) {
          var label = document.createElement('label');
          label.className = 'check';
          var cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.dataset.relFilterLayer = layer;
          cb.checked = relLayerAllowed(layer);
          cb.addEventListener('change', function () {
            state.relationFilter.layers[layer] = cb.checked;
            syncRelationFilterControls();
            onRelationFilterChanged('2d');
          });
          var txt = document.createElement('span');
          txt.textContent = layer;
          label.appendChild(cb);
          label.appendChild(txt);
          lbox.appendChild(label);
        });
      }
    }
    syncRelationFilterControls();
    var s = relationFilterSummary();
    var status = $('relFilterStatus');
    if (status) {
      var parts = ['显示 ' + s.shown + ' / 共 ' + s.total + ' 条关系'];
      if (s.hidden > 0 || s.hiddenTypeCount > 0 || s.hiddenLayerCount > 0) {
        parts.push('已隐藏 ' + (s.hiddenTypeCount + s.hiddenLayerCount) + ' 类关系（类型 ' + s.hiddenTypeCount + ' / layer ' + s.hiddenLayerCount + '）· ' + s.hidden + ' 条');
      } else {
        parts.push('已隐藏 0 类关系');
      }
      if (!s.showRelations) parts.push('逻辑关系层已关闭');
      status.textContent = parts.join(' · ');
      status.dataset.shown = String(s.shown);
      status.dataset.total = String(s.total);
      status.dataset.hidden = String(s.hidden);
    }
  }

  function onRelationFilterChanged(source) {
    var pe = state.pathExplore;
    var hadPath = !!(pe.result || pe.highlight);
    if (hadPath) {
      pe.result = null;
      pe.activeIndex = -1;
      pe.highlight = null;
      pe.staleNote = '关系过滤已变化，已清除路径结果与高亮；请重新「查找路径」。';
    }
    renderAll();
    if (source === '3d') renderSpatial3D();
  }

  /* ---------------- Phase 5C: path exploration panel ---------------- */
  function renderPathPanel() {
    if (!$('pathPanel')) return;
    var pe = state.pathExplore;
    var nodes = state.doc.nodes || [];
    var hasNode = function (id) { return !!(id && nodes.some(function (n) { return n.id === id; })); };
    if (!hasNode(pe.start)) pe.start = '';
    if (!hasNode(pe.end)) pe.end = '';
    var opts = [{ value: '', label: '（选择节点）' }].concat(nodes.map(function (n) {
      return { value: n.id, label: (n.title || '（无标题）') + ' · ' + n.id };
    }));
    var sameDoc = state._render.pathSelectDoc === state.doc && $('pathStart') && $('pathEnd') && $('pathStart').options.length === opts.length && $('pathEnd').options.length === opts.length;
    if (!sameDoc) {
      if ($('pathStart')) fillSelect($('pathStart'), opts, pe.start);
      if ($('pathEnd')) fillSelect($('pathEnd'), opts, pe.end);
      state._render.pathSelectDoc = state.doc;
    } else {
      if ($('pathStart').value !== pe.start) $('pathStart').value = pe.start;
      if ($('pathEnd').value !== pe.end) $('pathEnd').value = pe.end;
    }
    if ($('pathDirected')) $('pathDirected').checked = pe.directed !== false;
    if ($('pathIncludeStructure')) $('pathIncludeStructure').checked = !!pe.includeStructure;
    if ($('pathIgnoreFilter')) $('pathIgnoreFilter').checked = !!pe.ignoreFilter;
    if ($('pathMaxHops')) $('pathMaxHops').value = String(pe.maxHops || 6);

    var selNode = state.selectedId && M.findNode(state.doc, state.selectedId);
    if ($('btnPathStartSel')) $('btnPathStartSel').disabled = !selNode;
    if ($('btnPathEndSel')) $('btnPathEndSel').disabled = !selNode;
    if ($('btnFindPaths')) $('btnFindPaths').disabled = !nodes.length || pe.loading;

    var sum = $('pathSummary');
    var box = $('pathResults');
    if (!box) return;
    box.innerHTML = '';
    if (pe.loading) { if (sum) sum.textContent = '计算中…'; return; }
    var res = pe.result;
    if (!res) {
      if (sum) sum.textContent = '';
      var note = document.createElement('div');
      note.className = 'path-empty muted';
      note.textContent = pe.staleNote || '选择起点和终点（可先选中节点再点「设为起点/终点」），然后点击「查找路径」。';
      box.appendChild(note);
      return;
    }
    if (!res.ok) {
      if (sum) sum.textContent = '无法查找';
      var bad = document.createElement('div');
      bad.className = 'path-empty path-error';
      bad.textContent = res.message || '无法查找路径';
      box.appendChild(bad);
      return;
    }
    if (!res.paths.length) {
      if (sum) sum.textContent = '0 条路径';
      var msg = '未找到路径（最多 ' + (pe.maxHops || 6) + ' 跳 · ' + (pe.directed !== false ? '有向' : '无向') + '；可用逻辑关系 ' + (res.stats ? res.stats.eligibleRelations : 0) + ' 条';
      if (res.stats && res.stats.structureEdges) msg += ' + 结构边 ' + res.stats.structureEdges + ' 条';
      msg += '）';
      if (res.stats && res.stats.filteredRelations > 0) msg += '；有 ' + res.stats.filteredRelations + ' 条关系被过滤';
      if (state.view3d.showRelations === false && !pe.ignoreFilter) msg += '；逻辑关系层当前已关闭';
      var none = document.createElement('div');
      none.className = 'path-empty path-none';
      none.textContent = msg;
      box.appendChild(none);
      return;
    }
    if (sum) sum.textContent = '找到 ' + res.paths.length + ' 条路径（共 ' + (res.totalFound || res.paths.length) + ' 条候选，最多显示 5 条）';
    res.paths.forEach(function (p, i) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'path-item' + (pe.activeIndex === i ? ' active' : '');
      btn.dataset.pathIndex = String(i);
      btn.dataset.hops = String(p.hops);
      var head = document.createElement('span');
      head.className = 'path-item-head';
      head.textContent = '路径 ' + (i + 1) + ' · ' + p.hops + ' 跳';
      var chain = document.createElement('span');
      chain.className = 'path-item-chain';
      var typeChain = p.types.map(function (t) { return t === 'structure' ? '父子' : relMeta(t).label; }).join(' → ');
      var nodeChain = p.nodeIds.map(function (id) { var n = M.findNode(state.doc, id); return n ? (n.title || '（无标题）') : id; }).join(' → ');
      chain.textContent = '边：' + typeChain + ' ｜ 节点：' + nodeChain;
      btn.appendChild(head);
      btn.appendChild(chain);
      btn.addEventListener('click', function () { selectPathResult(i); });
      box.appendChild(btn);
    });
  }

  function setPathEndpointFromSelection(which) {
    var pe = state.pathExplore;
    if (!state.selectedId || !M.findNode(state.doc, state.selectedId)) {
      toast('请先选中一个节点', 'error', 1800);
      return;
    }
    if (which === 'start') pe.start = state.selectedId;
    else pe.end = state.selectedId;
    pe.staleNote = '';
    renderAll();
  }

  function clearPathExplore() {
    var pe = state.pathExplore;
    pe.result = null;
    pe.activeIndex = -1;
    pe.highlight = null;
    pe.staleNote = '';
    renderAll();
    toast('已清除路径结果与高亮', '', 1200);
  }

  function runPathSearch() {
    if (!PU) { toast('路径模块未加载', 'error'); return; }
    var pe = state.pathExplore;
    if (!pe.start || !pe.end) {
      pe.result = { ok: false, paths: [], reason: 'missing-endpoints', message: '请先选择起点和终点' };
      pe.activeIndex = -1;
      pe.highlight = null;
      renderAll();
      return;
    }
    pe.loading = true;
    pe.staleNote = '';
    renderPathPanel();
    var rels = (pe.ignoreFilter || state.view3d.showRelations !== false) ? (state.doc.relations || []) : [];
    var res = PU.findPaths({
      nodes: state.doc.nodes || [],
      relations: rels,
      start: pe.start,
      end: pe.end,
      directed: pe.directed !== false,
      maxHops: Number(pe.maxHops) || 6,
      maxPaths: 5,
      includeStructure: !!pe.includeStructure,
      relationTypes: state.view3d.relationTypes,
      relationLayers: state.relationFilter.layers,
      ignoreFilter: !!pe.ignoreFilter
    });
    pe.loading = false;
    pe.result = res;
    if (res.ok && res.paths.length) {
      pe.activeIndex = 0;
      pe.highlight = PU.pathToHighlight(res.paths[0]);
    } else {
      pe.activeIndex = -1;
      pe.highlight = null;
    }
    renderAll();
  }

  function selectPathResult(index) {
    var pe = state.pathExplore;
    if (!PU || !pe.result || !pe.result.paths || !pe.result.paths[index]) return;
    pe.activeIndex = index;
    pe.highlight = PU.pathToHighlight(pe.result.paths[index]);
    renderAll();
  }

  /* ---------------- Phase 5C: OneNote optional read-only panel ---------------- */
  function onenoteFindPage(pageId) {
    return state.onenote.pageIndex[pageId] || null;
  }

  function indexOnenotePages() {
    var idx = {};
    (state.onenote.notebooks || []).forEach(function (nb) {
      (nb.sections || []).forEach(function (sec) {
        (sec.pages || []).forEach(function (pg) {
          idx[pg.id] = { page: pg, section: sec, notebook: nb };
        });
      });
    });
    state.onenote.pageIndex = idx;
  }

  function onenotePageMarker(pageId) {
    var out = { referenced: false, imported: false, resourceIds: [], nodeIds: [] };
    var resIds = [];
    (state.doc.resources || []).forEach(function (r) {
      if (r && r.kind === 'onenote-page' && r.locator && r.locator.pageId === pageId) {
        out.referenced = true;
        resIds.push(r.id);
        if (r.meta && r.meta.imported === true) out.imported = true;
      }
    });
    out.resourceIds = resIds;
    if (resIds.length) {
      (state.doc.nodeResourceLinks || []).forEach(function (l) {
        if (l && resIds.indexOf(l.resourceId) >= 0 && out.nodeIds.indexOf(l.nodeId) < 0) out.nodeIds.push(l.nodeId);
      });
    }
    return out;
  }

  function findOnenoteResource(pageId) {
    return (state.doc.resources || []).find(function (r) {
      return r && r.kind === 'onenote-page' && r.locator && r.locator.pageId === pageId;
    }) || null;
  }

  function openOnenotePanel() {
    if (!$('onenoteModal')) return;
    $('onenoteModal').hidden = false;
    state.onenote.open = true;
    renderOnenotePanel();
    refreshOnenote(true);
  }

  async function refreshOnenote(force) {
    if (state.onenote.loading) return;
    state.onenote.loading = true;
    state.onenote.error = null;
    renderOnenotePanel();
    try {
      var resp = await fetch('/api/onenote/status', { cache: 'no-store' });
      var st = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !st || st.ok === false) {
        st = { ok: false, available: false, reason: 'status-failed', message: '状态检查失败（HTTP ' + resp.status + '）' };
      }
      state.onenote.status = st;
      state.onenote.statusLoaded = true;
      state.onenote.notebooks = [];
      state.onenote.pageCount = 0;
      state.onenote.truncated = false;
      state.onenote.pageIndex = {};
      if (st.available) {
        var hresp = await fetch('/api/onenote/hierarchy', { cache: 'no-store' });
        var h = await hresp.json().catch(function () { return {}; });
        if (!hresp.ok || !h || h.ok === false) {
          state.onenote.error = (h && h.message) || ('读取 OneNote 目录失败（HTTP ' + hresp.status + '）');
        } else if (h.available === false) {
          state.onenote.status = { ok: true, available: false, reason: h.reason || 'unavailable', message: h.message || '' };
        } else {
          state.onenote.notebooks = h.notebooks || [];
          state.onenote.pageCount = h.pageCount || 0;
          state.onenote.truncated = !!h.truncated;
          indexOnenotePages();
          var nbKeys = Object.keys(state.onenote.expandedNotebooks);
          if (!nbKeys.length) {
            state.onenote.notebooks.forEach(function (nb) {
              state.onenote.expandedNotebooks[nb.id] = true;
              (nb.sections || []).forEach(function (sec) { state.onenote.expandedSections[sec.id] = true; });
            });
          }
        }
      }
    } catch (e) {
      state.onenote.error = '无法连接 v4 服务：' + e.message;
      state.onenote.status = { ok: false, available: false, reason: 'fetch-failed', message: e.message };
    }
    state.onenote.loading = false;
    renderOnenotePanel();
  }

  function renderOnenoteStatus() {
    var el = $('onenoteStatus');
    if (!el) return;
    el.textContent = state.onenote.loading ? '正在检测 OneNote…' : onenoteStatusText();
    el.className = 'onenote-status ' + (state.onenote.loading ? 'muted' : (state.onenote.status && state.onenote.status.available ? 'ok' : 'warn'));
    el.dataset.available = state.onenote.status && state.onenote.status.available ? 'true' : 'false';
    if ($('btnOneNoteRefresh')) {
      $('btnOneNoteRefresh').disabled = state.onenote.loading;
      $('btnOneNoteRefresh').textContent = state.onenote.loading ? '读取中…' : '刷新状态与目录';
    }
    if ($('onenoteFootNote')) {
      $('onenoteFootNote').textContent = '只读连接器 · 仅在打开面板/点击操作时调用 · 导入/引用后请显式保存（Ctrl+S）';
    }
  }

  function renderOnenotePreview() {
    var box = $('onenotePreview');
    if (!box) return;
    box.innerHTML = '';
    box.className = 'onenote-preview';
    var pv = state.onenote.preview;
    var avail = !!(state.onenote.status && state.onenote.status.available);
    var hasPage = !!(pv && pv.pageId && !pv.loading && !pv.error);
    var btnImp = $('btnOneNoteImportPreview');
    var btnRef = $('btnOneNoteRefPreview');
    var btnOpen = $('btnOneNoteOpenPreview');
    if (btnImp) { btnImp.disabled = !(hasPage && avail && !state.readonly); btnImp.title = state.readonly ? '只读模式禁用导入' : (hasPage ? '' : '请先预览页面'); }
    if (btnRef) { btnRef.disabled = !(hasPage && avail && !state.readonly); btnRef.title = state.readonly ? '只读模式禁用引用' : (hasPage ? '' : '请先预览页面'); }
    if (btnOpen) { btnOpen.disabled = !(pv && pv.pageId && avail && !pv.loading); }
    if (!pv) {
      box.className = 'onenote-preview muted';
      box.textContent = '点击目录中的「预览」查看页面纯文本；目录浏览不会读取所有正文。';
      return;
    }
    if (pv.loading) {
      box.className = 'onenote-preview muted';
      box.textContent = '正在读取页面正文（只读）…';
      return;
    }
    if (pv.error) {
      box.className = 'onenote-preview path-error';
      box.textContent = pv.error;
      return;
    }
    var title = document.createElement('div');
    title.className = 'onenote-preview-title';
    title.textContent = pv.title || '（无标题页面）';
    box.appendChild(title);
    var meta = document.createElement('div');
    meta.className = 'onenote-preview-meta muted';
    meta.textContent = '纯文本快照 · ' + (pv.text || '').length + ' 字符' + (pv.truncated ? ' · 已截断' : '') + ' · 不随 OneNote 更新';
    box.appendChild(meta);
    var body = document.createElement('pre');
    body.className = 'onenote-preview-text';
    body.textContent = pv.text || '（页面没有可显示的文本内容）';
    box.appendChild(body);
  }

  function renderOnenoteTree() {
    var box = $('onenoteTree');
    if (!box) return;
    box.innerHTML = '';
    var on = state.onenote;
    var status = on.status;
    var avail = !!(status && status.available);
    var counts = $('onenoteCounts');
    if (on.loading) {
      if (counts) counts.textContent = '';
      var ld = document.createElement('div');
      ld.className = 'onenote-empty muted';
      ld.textContent = '正在读取 OneNote 目录…';
      box.appendChild(ld);
      return;
    }
    if (!avail) {
      if (counts) counts.textContent = '';
      var un = document.createElement('div');
      un.className = 'onenote-empty';
      un.textContent = onenoteStatusText();
      box.appendChild(un);
      return;
    }
    if (on.error) {
      if (counts) counts.textContent = '';
      var er = document.createElement('div');
      er.className = 'onenote-empty path-error';
      er.textContent = on.error;
      box.appendChild(er);
      return;
    }
    var q = (on.search || '').trim().toLowerCase();
    var matchedPages = 0;
    var matchedSections = 0;
    var nbList = on.notebooks || [];
    if (!nbList.length) {
      if (counts) counts.textContent = '0 个笔记本';
      var empty = document.createElement('div');
      empty.className = 'onenote-empty muted';
      empty.textContent = 'OneNote 中没有可显示的笔记本 / 分区 / 页面。';
      box.appendChild(empty);
      return;
    }
    function pageMatches(pg, sec, nb) {
      if (!q) return true;
      return (pg.title || '').toLowerCase().indexOf(q) >= 0 ||
        (sec.name || '').toLowerCase().indexOf(q) >= 0 ||
        (nb.name || '').toLowerCase().indexOf(q) >= 0;
    }
    var totalShown = 0;
    nbList.forEach(function (nb) {
      var secsOut = [];
      (nb.sections || []).forEach(function (sec) {
        var pagesOut = (sec.pages || []).filter(function (pg) { return pageMatches(pg, sec, nb); });
        if (q && !pagesOut.length && (sec.name || '').toLowerCase().indexOf(q) < 0 && (nb.name || '').toLowerCase().indexOf(q) < 0) return;
        if (!q || pagesOut.length || (sec.name || '').toLowerCase().indexOf(q) >= 0 || (nb.name || '').toLowerCase().indexOf(q) >= 0) {
          secsOut.push({ sec: sec, pages: pagesOut });
        }
      });
      var nbNameMatch = q && (nb.name || '').toLowerCase().indexOf(q) >= 0;
      if (q && !secsOut.length && !nbNameMatch) return;
      var nbExpanded = q ? true : on.expandedNotebooks[nb.id] !== false;
      var nbRow = document.createElement('div');
      nbRow.className = 'on-nb';
      var nbHead = document.createElement('button');
      nbHead.type = 'button';
      nbHead.className = 'on-row on-nb-row';
      nbHead.dataset.onAction = 'toggle-notebook';
      nbHead.dataset.notebookId = nb.id;
      var nbSecCount = (nb.sections || []).length;
      var nbPageCount = 0;
      (nb.sections || []).forEach(function (s) { nbPageCount += (s.pages || []).length; });
      nbHead.textContent = (nbExpanded ? '▾ ' : '▸ ') + nb.name + '（' + nbSecCount + ' 分区 / ' + nbPageCount + ' 页）';
      nbRow.appendChild(nbHead);
      if (nbExpanded) {
        secsOut.forEach(function (item) {
          var sec = item.sec;
          var pages = item.pages;
          matchedSections += 1;
          var secExpanded = q ? true : on.expandedSections[sec.id] !== false;
          var secWrap = document.createElement('div');
          secWrap.className = 'on-sec';
          var secHead = document.createElement('button');
          secHead.type = 'button';
          secHead.className = 'on-row on-sec-row';
          secHead.dataset.onAction = 'toggle-section';
          secHead.dataset.sectionId = sec.id;
          secHead.textContent = (secExpanded ? '▾ ' : '▸ ') + sec.name + '（' + pages.length + ' 页）';
          secWrap.appendChild(secHead);
          if (secExpanded) {
            pages.forEach(function (pg) {
              matchedPages += 1;
              totalShown += 1;
              var mk = onenotePageMarker(pg.id);
              var row = document.createElement('div');
              row.className = 'on-page' + (mk.imported ? ' is-imported' : (mk.referenced ? ' is-referenced' : ''));
              row.dataset.pageId = pg.id;
              row.dataset.sectionId = sec.id;
              row.dataset.notebookId = nb.id;
              var title = document.createElement('span');
              title.className = 'on-page-title';
              title.textContent = (pg.title || '（无标题页面）');
              title.title = pg.id;
              row.appendChild(title);
              if (pg.pageLevel && pg.pageLevel > 1) {
                var lv = document.createElement('span');
                lv.className = 'on-badge level';
                lv.textContent = 'L' + pg.pageLevel;
                row.appendChild(lv);
              }
              if (mk.imported) {
                var bi = document.createElement('span'); bi.className = 'on-badge imported'; bi.textContent = '已导入'; row.appendChild(bi);
              } else if (mk.referenced) {
                var br = document.createElement('span'); br.className = 'on-badge referenced'; br.textContent = '已引用'; row.appendChild(br);
              }
              var acts = document.createElement('span');
              acts.className = 'on-page-actions';
              function mkBtn(action, text, cls, disabled, titleText) {
                var b = document.createElement('button');
                b.type = 'button';
                b.className = 'btn tiny ' + (cls || '');
                b.dataset.onAction = action;
                b.dataset.pageId = pg.id;
                b.textContent = text;
                b.disabled = !!disabled;
                if (titleText) b.title = titleText;
                acts.appendChild(b);
              }
              mkBtn('preview', '预览', '', false, '只读读取页面正文并转为安全纯文本');
              mkBtn('open', '在 OneNote 中打开', '', !avail, '仅 UI 导航（NavigateTo），不修改内容');
              mkBtn('import', '导入为新节点', 'primary', state.readonly, state.readonly ? '只读模式禁用导入' : '一次性快照：新建顶层节点 + onenote-page 资源关联');
              mkBtn('ref', '仅引用', '', state.readonly, state.readonly ? '只读模式禁用引用' : '仅为当前选中节点添加 onenote-page 资源引用');
              row.appendChild(acts);
              secWrap.appendChild(row);
            });
          }
          nbRow.appendChild(secWrap);
        });
      }
      box.appendChild(nbRow);
    });
    if (counts) {
      counts.textContent = '显示 ' + matchedPages + ' / 共 ' + on.pageCount + ' 页' + (q ? '（过滤：' + q + '）' : '') + (on.truncated ? ' · 目录已截断' : '');
      counts.dataset.shown = String(matchedPages);
      counts.dataset.total = String(on.pageCount);
    }
    if (q && !matchedPages && !matchedSections) {
      var nom = document.createElement('div');
      nom.className = 'onenote-empty muted';
      nom.textContent = '没有匹配「' + q + '」的页面 / 分区 / 笔记本。';
      box.appendChild(nom);
    }
  }

  function renderOnenotePanel() {
    renderOnenoteStatus();
    renderOnenoteTree();
    renderOnenotePreview();
    if ($('onenoteSearch') && document.activeElement !== $('onenoteSearch')) {
      $('onenoteSearch').value = state.onenote.search || '';
    }
  }

  async function onenoteFetchPageContent(pageId) {
    try {
      var resp = await fetch('/api/onenote/page?id=' + encodeURIComponent(pageId), { cache: 'no-store' });
      var data = await resp.json().catch(function () { return {}; });
      if (data && data.available === false) {
        state.onenote.status = { ok: true, available: false, reason: data.reason || 'unavailable', message: data.message || '' };
        return { ok: false, unavailable: true, message: data.message || 'OneNote 不可用' };
      }
      if (!resp.ok || !data.ok) {
        return { ok: false, error: data.error || 'page-failed', message: data.message || ('读取页面失败（HTTP ' + resp.status + '）') };
      }
      return { ok: true, data: data };
    } catch (e) {
      return { ok: false, error: 'fetch-failed', message: '读取页面失败：' + e.message };
    }
  }

  async function previewOnenotePage(pageId) {
    if (!pageId || state.onenote.previewLoading) return;
    var info = onenoteFindPage(pageId);
    state.onenote.previewLoading = true;
    state.onenote.preview = { pageId: pageId, loading: true };
    renderOnenotePanel();
    var r = await onenoteFetchPageContent(pageId);
    state.onenote.previewLoading = false;
    if (!r.ok) {
      state.onenote.preview = { pageId: pageId, error: r.message || '读取页面失败' };
      if (r.unavailable) state.onenote.error = null;
      renderOnenotePanel();
      return;
    }
    var d = r.data;
    state.onenote.preview = {
      pageId: pageId,
      title: d.title || (info && info.page ? info.page.title : '') || '（无标题页面）',
      text: d.text || '',
      truncated: !!d.truncated
    };
    renderOnenotePanel();
  }

  async function onenoteImportPage(pageId) {
    if (!guardEdit()) return;
    if (state.onenote.importing) return;
    var info = onenoteFindPage(pageId);
    if (!info) { toast('页面不在当前 OneNote 目录中，请刷新目录', 'error', 2400); return; }
    state.onenote.importing = true;
    var r = await onenoteFetchPageContent(pageId);
    state.onenote.importing = false;
    if (!r.ok) {
      toast(r.message || '读取 OneNote 页面失败', 'error', 3200);
      renderOnenotePanel();
      return;
    }
    var d = r.data;
    var title = d.title || info.page.title || 'OneNote 页面';
    var text = d.text || '';
    var now = nowMs();
    var newResId = null;
    var newNodeId = null;
    var res = commitOp(function (doc) {
      var r1 = M.addNode(doc, { title: title, content: text, contentFormat: 'plain', type: 'note', mapParentId: null }, now);
      if (!r1.ok) return r1;
      var createdNode = r1.doc.nodes[r1.doc.nodes.length - 1];
      newNodeId = createdNode.id;
      var existing = (r1.doc.resources || []).find(function (x) { return x && x.kind === 'onenote-page' && x.locator && x.locator.pageId === pageId; });
      var doc2;
      if (existing) {
        newResId = existing.id;
        doc2 = r1.doc;
      } else {
        var r2 = M.addResource(r1.doc, {
          kind: 'onenote-page',
          title: title,
          storage: 'linked',
          locator: {
            pageId: pageId,
            sectionId: info.section.id,
            sectionName: info.section.name || '',
            notebookId: info.notebook.id,
            notebookName: info.notebook.name || '',
            pageTitle: info.page.title || title,
            source: 'onenote'
          },
          meta: { source: 'onenote', imported: true }
        }, now);
        if (!r2.ok) return r2;
        var createdRes = r2.doc.resources[r2.doc.resources.length - 1];
        newResId = createdRes.id;
        doc2 = r2.doc;
      }
      var r3 = M.linkResource(doc2, { nodeId: createdNode.id, resourceId: newResId, role: 'source', isPrimary: true }, now);
      return r3;
    });
    if (!res) { renderOnenotePanel(); return; }
    if (newNodeId) state.selectedId = newNodeId;
    renderAll();
    renderOnenotePanel();
    toast('已导入为节点（一次性内容快照 + OneNote 页面引用）；未自动保存，请 Ctrl+S 保存', 'ok', 3600);
  }

  async function onenoteReferencePage(pageId) {
    if (!guardEdit()) return;
    if (!state.selectedId || !M.findNode(state.doc, state.selectedId)) {
      toast('请先在导图/3D 中选中一个节点，再使用「仅引用到当前选中节点」', 'error', 3000);
      return;
    }
    var info = onenoteFindPage(pageId);
    if (!info) { toast('页面不在当前 OneNote 目录中，请刷新目录', 'error', 2400); return; }
    var nodeId = state.selectedId;
    var now = nowMs();
    var res = commitOp(function (doc) {
      var existing = (doc.resources || []).find(function (x) { return x && x.kind === 'onenote-page' && x.locator && x.locator.pageId === pageId; });
      var doc2 = doc;
      var resourceId;
      if (existing) {
        resourceId = existing.id;
      } else {
        var r2 = M.addResource(doc, {
          kind: 'onenote-page',
          title: info.page.title || 'OneNote 页面',
          storage: 'linked',
          locator: {
            pageId: pageId,
            sectionId: info.section.id,
            sectionName: info.section.name || '',
            notebookId: info.notebook.id,
            notebookName: info.notebook.name || '',
            pageTitle: info.page.title || '',
            source: 'onenote'
          },
          meta: { source: 'onenote', imported: false }
        }, now);
        if (!r2.ok) return r2;
        doc2 = r2.doc;
        resourceId = doc2.resources[doc2.resources.length - 1].id;
      }
      var dup = (doc2.nodeResourceLinks || []).some(function (l) { return l.nodeId === nodeId && l.resourceId === resourceId; });
      if (dup) return { ok: false, error: '该节点已引用此 OneNote 页面' };
      return M.linkResource(doc2, { nodeId: nodeId, resourceId: resourceId, role: 'reference', isPrimary: false }, now);
    });
    if (res) {
      toast('已为当前选中节点添加 OneNote 页面引用（不新建节点/不改父级；未保存，请 Ctrl+S）', 'ok', 3200);
    }
  }

  async function onenoteOpenPage(pageId) {
    try {
      var resp = await fetch('/api/onenote/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pageId: pageId })
      });
      var data = await resp.json().catch(function () { return {}; });
      if (data && data.available === false) {
        state.onenote.status = { ok: true, available: false, reason: data.reason || 'unavailable', message: data.message || '' };
        renderOnenotePanel();
        toast('OneNote 不可用：' + (data.message || data.reason || '未检测到 OneNote'), 'error', 3000);
        return;
      }
      if (!resp.ok || !data.ok) {
        toast('无法在 OneNote 中打开：' + (data.message || data.error || ('HTTP ' + resp.status)), 'error', 3200);
        return;
      }
      toast('已请求在 OneNote 中打开页面（仅 UI 导航，不修改内容）', 'ok', 2400);
    } catch (e) {
      toast('无法在 OneNote 中打开：' + e.message, 'error', 3000);
    }
  }

  function onenotePreviewPageInfo() {
    var pv = state.onenote.preview;
    if (!pv || !pv.pageId) return null;
    return { pageId: pv.pageId };
  }

  function initPathPanelEvents() {
    if ($('pathStart')) $('pathStart').addEventListener('change', function () { state.pathExplore.start = this.value; state.pathExplore.staleNote = ''; renderPathPanel(); });
    if ($('pathEnd')) $('pathEnd').addEventListener('change', function () { state.pathExplore.end = this.value; state.pathExplore.staleNote = ''; renderPathPanel(); });
    if ($('pathDirected')) $('pathDirected').addEventListener('change', function () { state.pathExplore.directed = this.checked; renderPathPanel(); });
    if ($('pathIncludeStructure')) $('pathIncludeStructure').addEventListener('change', function () { state.pathExplore.includeStructure = this.checked; renderPathPanel(); });
    if ($('pathIgnoreFilter')) $('pathIgnoreFilter').addEventListener('change', function () { state.pathExplore.ignoreFilter = this.checked; renderPathPanel(); });
    if ($('pathMaxHops')) $('pathMaxHops').addEventListener('change', function () { state.pathExplore.maxHops = Number(this.value) || 6; renderPathPanel(); });
    if ($('btnPathStartSel')) $('btnPathStartSel').addEventListener('click', function () { setPathEndpointFromSelection('start'); });
    if ($('btnPathEndSel')) $('btnPathEndSel').addEventListener('click', function () { setPathEndpointFromSelection('end'); });
    if ($('btnSwapPath')) $('btnSwapPath').addEventListener('click', function () {
      var pe = state.pathExplore;
      var t = pe.start; pe.start = pe.end; pe.end = t;
      pe.staleNote = '';
      renderAll();
    });
    if ($('btnClearPath')) $('btnClearPath').addEventListener('click', clearPathExplore);
    if ($('btnFindPaths')) $('btnFindPaths').addEventListener('click', runPathSearch);
  }

  function initOnenotePanelEvents() {
    if ($('btnOneNoteRefresh')) $('btnOneNoteRefresh').addEventListener('click', function () { refreshOnenote(true); });
    if ($('onenoteSearch')) $('onenoteSearch').addEventListener('input', function () { state.onenote.search = this.value; renderOnenoteTree(); });
    if ($('onenoteTree')) $('onenoteTree').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-on-action]');
      if (!btn || btn.disabled) return;
      var action = btn.getAttribute('data-on-action');
      if (action === 'toggle-notebook') {
        var nbid = btn.getAttribute('data-notebook-id');
        state.onenote.expandedNotebooks[nbid] = (state.onenote.expandedNotebooks[nbid] === false);
        renderOnenoteTree();
        return;
      }
      if (action === 'toggle-section') {
        var sid = btn.getAttribute('data-section-id');
        state.onenote.expandedSections[sid] = (state.onenote.expandedSections[sid] === false);
        renderOnenoteTree();
        return;
      }
      var pageId = btn.getAttribute('data-page-id');
      if (!pageId) return;
      if (action === 'preview') previewOnenotePage(pageId);
      else if (action === 'open') onenoteOpenPage(pageId);
      else if (action === 'import') onenoteImportPage(pageId);
      else if (action === 'ref') onenoteReferencePage(pageId);
    });
    if ($('btnOneNoteImportPreview')) $('btnOneNoteImportPreview').addEventListener('click', function () { var p = onenotePreviewPageInfo(); if (p) onenoteImportPage(p.pageId); });
    if ($('btnOneNoteRefPreview')) $('btnOneNoteRefPreview').addEventListener('click', function () { var p = onenotePreviewPageInfo(); if (p) onenoteReferencePage(p.pageId); });
    if ($('btnOneNoteOpenPreview')) $('btnOneNoteOpenPreview').addEventListener('click', function () { var p = onenotePreviewPageInfo(); if (p) onenoteOpenPage(p.pageId); });
  }

  function renderSelectionBar() {
    var bar = $('selectionBar');
    if (!bar) return;
    var ids = selectedNodeIdList();
    var show = state.viewMode === '2d' && !state.workspace.open && ids.length > 0;
    bar.hidden = !show;
    if (!show) return;
    $('selectionCount').textContent = '已选 ' + ids.length + ' 个节点';
    $('btnSelDuplicate').disabled = state.readonly;
    $('btnSelDelete').disabled = state.readonly;
    $('btnSelClear').disabled = false;
  }

  var SIDEBAR_TAB_PANELS = {
    detail: 'detailPanel',
    relations: 'relationFilterPanel',
    path: 'pathPanel',
    process: 'processPanel',
    index: 'indexPanel',
    perf: 'perfPanel',
    space: 'spatialPanel'
  };

  function renderSidebarTabs() {
    var tabs = document.querySelectorAll('#sidebarTabs [data-sidebar-tab]');
    var allowedSpace = state.viewMode === '3d';
    Array.prototype.forEach.call(tabs, function (btn) {
      var tab = btn.getAttribute('data-sidebar-tab');
      var allowed = tab !== 'space' || allowedSpace;
      btn.hidden = !allowed;
      var active = allowed && state.sidebarTab === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    Object.keys(SIDEBAR_TAB_PANELS).forEach(function (tab) {
      var panel = $(SIDEBAR_TAB_PANELS[tab]);
      if (panel) panel.hidden = state.sidebarTab !== tab || (tab === 'space' && !allowedSpace);
    });
  }

  function setSidebarTab(tab) {
    if (!SIDEBAR_TAB_PANELS[tab]) return;
    if (tab === 'space' && state.viewMode !== '3d') return;
    state.sidebarTab = tab;
    renderAll();
    var sb = $('sidebar');
    if (sb) sb.scrollTop = 0;
  }

  function ensureSidebarForSelector(selector) {
    var el = document.querySelector(selector);
    if (!el) return false;
    var panel = el.closest ? el.closest('section.panel') : null;
    if (!panel) return false;
    if (!panel.hidden) return true;
    var tab = null;
    Object.keys(SIDEBAR_TAB_PANELS).forEach(function (k) {
      if (SIDEBAR_TAB_PANELS[k] === panel.id) tab = k;
    });
    if (!tab) return false;
    if (tab === 'space' && state.viewMode !== '3d') return false;
    state.sidebarTab = tab;
    renderAll();
    return true;
  }

  function renderRelationZeroHint() {
    var el = $('relationZeroHint');
    if (!el) return;
    var show = state.viewMode === '2d' && !state.workspace.open && (state.doc.nodes || []).length > 0 && (state.doc.relations || []).length === 0;
    el.hidden = !show;
    if (show) {
      el.textContent = '当前没有逻辑关系线（只有父子结构线）· 右键节点 →「添加关系…」→ 点另一个节点 → 确认关系类型；建立后点彩色曲线/标签可编辑。父子线不是逻辑关系。';
    }
  }

  function renderRelationPickUi() {
    var el = $('relationPickHint');
    var pick = state.relationPick || state.parentPick;
    document.body.classList.toggle('relation-picking', !!pick);
    if (!el) return;
    el.hidden = !pick;
    if (pick) {
      var from = M.findNode(state.doc, pick.fromId);
      var fromText = (from && from.title) || pick.fromId;
      if (state.parentPick) el.textContent = '改父级：「' + fromText + '」→ 点击画布上的另一个节点作为新父级；Esc / 点击空白取消';
      else el.textContent = '添加关系：起点「' + fromText + '」→ 点击画布上的另一个节点作为终点；Esc / 点击空白取消';
    }
  }

  function renderAll() {
    var hr0 = (window.performance && window.performance.now) ? window.performance.now() : Date.now();
    if ((state.relationPick || state.parentPick) && (state.viewMode !== '2d' || state.workspace.open)) { state.relationPick = null; state.parentPick = null; }
    if (state.sidebarTab === 'space' && state.viewMode !== '3d') state.sidebarTab = 'detail';
    normalizeSelection();
    var bd = {};
    function mark(k) { bd[k] = Math.round(((window.performance && window.performance.now) ? window.performance.now() : Date.now()) - hr0); }
    refreshPerfState();
    var vis = M.visibleNodeModel(state.doc, state.collapsed);
    mark('model');
    renderNodes(vis);
    mark('nodes');
    renderEdges(vis);
    mark('edges');
    renderProcesses(vis);
    renderEmpty();
    renderDetail();
    renderSelectionBar();
    renderRelationZeroHint();
    renderRelationPickUi();
    renderSearch();
    renderHiddenList();
    renderResourceLibrary();
    renderIndexPanel();
    renderRelationFilterPanel();
    renderPathPanel();
    renderProcessPanel();
    renderSidebarTabs();
    updatePerfUi();
    if ($('onenoteModal') && !$('onenoteModal').hidden) renderOnenotePanel();
    applyTransform();
    updateToolbar();
    updateStatus();
    mark('panels');
    renderSpatialPanels();
    mark('spatialPanels');
    renderSpatial3D();
    mark('spatial3D');
    renderSectionWorkspace();
    mark('total');
    state.perf.lastRenderAll = bd;
  }

  /* ---------------- Phase 3: 2D/3D view, SpatialMap panels, layout preview ---------------- */
  function initSpatial3D() {
    if (!S3 || !$('scene3d')) return;
    var forceNoWebgl = new URLSearchParams(location.search).get('nowebgl') === '1';
    state.view3d.controller = S3.create({
      canvas: $('scene3d'),
      labelsEl: $('labels3d'),
      fallbackEl: $('webglFallback'),
      forceNoWebgl: forceNoWebgl,
      onSelect: function (id) { selectNode(id, false); },
      onProcessSelect: function (id) { if (id) selectProcess(id); },
      onSectionClick: function (sectionId) {
        var sec = M.findResearchSection(state.doc, sectionId);
        if (!sec) return;
        state.sectionSelectedId = sectionId;
        focusSection3D(sectionId);
        renderAll();
        if (state.spatialEdit.tool === 'browse') {
          toast('已选中截面「' + sec.name + '」：可在侧栏进入 Section Workspace', '', 2200);
        } else {
          toast('已选中截面「' + sec.name + '」：可拖动手柄/平面直接编辑', '', 1800);
        }
      },
      onEditDragStart: handleEditDragStart,
      onEditPreview: handleEditPreview,
      onEditCommit: handleEditCommit,
      onEditCancel: handleEditCancel,
      onEditBlocked: handleEditBlocked,
      onEditHover: setEditHover
    });
    initSpatialRelTypeFilters();
    applyViewMode();
  }

  function initSpatialRelTypeFilters() {
    var box = $('sp3RelTypes');
    if (!box || !SS) return;
    box.innerHTML = '';
    SS.RELATION_TYPES.forEach(function (type) {
      var meta = REL_META[type] || REL_META.custom;
      var label = document.createElement('label');
      label.className = 'check';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.dataset.relType = type;
      cb.checked = state.view3d.relationTypes[type] !== false;
      cb.addEventListener('change', function () {
        state.view3d.relationTypes[type] = cb.checked;
        syncRelationFilterControls();
        onRelationFilterChanged('3d');
      });
      var dot = document.createElement('span');
      dot.className = 'rel-dot';
      dot.style.background = meta.color;
      var txt = document.createElement('span');
      txt.textContent = meta.label;
      label.appendChild(cb);
      label.appendChild(dot);
      label.appendChild(txt);
      box.appendChild(label);
    });
  }

  function updateViewToggle() {
    var b2 = $('btnView2D'), b3 = $('btnView3D');
    if (!b2 || !b3) return;
    b2.classList.toggle('active', state.viewMode !== '3d');
    b3.classList.toggle('active', state.viewMode === '3d');
    b2.setAttribute('aria-pressed', state.viewMode !== '3d' ? 'true' : 'false');
    b3.setAttribute('aria-pressed', state.viewMode === '3d' ? 'true' : 'false');
  }

  function applyViewMode() {
    var is3d = state.viewMode === '3d';
    var wsOpen = state.workspace.open === true;
    if ($('canvasWrap')) $('canvasWrap').hidden = is3d || wsOpen;
    if ($('spatialWrap')) $('spatialWrap').hidden = !is3d || wsOpen;
    if ($('workspaceWrap')) $('workspaceWrap').hidden = !wsOpen;
    document.body.classList.toggle('view-3d', is3d && !wsOpen);
    document.body.classList.toggle('workspace-open', wsOpen);
    updateViewToggle();
  }

  function switchView(mode) {
    if (mode !== '2d' && mode !== '3d') return;
    resetTouchState();
    cancelTouchDragState();
    if (state.spatialEdit.dragging && state.view3d.controller) {
      try { state.view3d.controller.cancelDrag(); } catch (e) { /* ignore */ }
    }
    var wasWs = state.workspace.open === true;
    state.workspace.open = false;
    state.workspace.portInfo = null;
    state.workspace.selectedPortNodeId = null;
    if (state.viewMode === mode && !wasWs) return;
    state.viewMode = mode;
    if (mode === '3d') { if (state.sidebarTab === 'detail') state.sidebarTab = 'space'; }
    else if (state.sidebarTab === 'space') state.sidebarTab = 'detail';
    applyViewMode();
    var tSwitch = (window.performance && window.performance.now) ? window.performance.now() : Date.now();
    renderAll();
    var tAfterRenderAll = (window.performance && window.performance.now) ? window.performance.now() : Date.now();
    var swTiming = { renderAllMs: Math.round(tAfterRenderAll - tSwitch) };
    if (mode === '3d') {
      var c = state.view3d.controller;
      if (c) {
        c.resize();
        window.requestAnimationFrame(function () { if (state.view3d.controller) state.view3d.controller.resize(); });
        if (!state.view3d.entered) {
          state.view3d.entered = true;
          var am = activeMapObj();
          var camOk = !!(am && am.camera && typeof am.camera === 'object' && typeof c.setCamera === 'function' && c.setCamera(am.camera));
          if (!camOk) {
            var hasPlaced = SS.placedNodeIds(state.doc, { mapId: activeMapId() }).length > 0;
            if (hasPlaced && c.available()) c.fit();
            else c.resetCamera();
          }
        }
      }
      swTiming.postMs = Math.round(((window.performance && window.performance.now) ? window.performance.now() : Date.now()) - tAfterRenderAll);
      state.perf.switchTiming = swTiming;
      // One rAF: the 3D loop (registered earlier) renders in the same frame before this callback.
      window.requestAnimationFrame(function () {
        if (state.viewMode !== '3d') return;
        var dt = ((window.performance && window.performance.now) ? window.performance.now() : Date.now()) - tSwitch;
        state.perf.last3dMs = dt;
        if (state.perf.first3dMs == null) state.perf.first3dMs = dt;
        state.perf.switchTiming = Object.assign({}, swTiming, { firstFrameMs: Math.round(dt), rafWaitMs: Math.round(dt - (swTiming.renderAllMs + (swTiming.postMs || 0))) });
        updatePerfUi();
      });
    } else {
      applyTransform();
    }
  }

  function build3DModel() {
    return {
      doc: state.doc,
      selectedId: state.selectedId,
      sectionSelectedId: state.sectionSelectedId || null,
      mapId: activeMapId(),
      showHidden: state.view3d.showHidden,
      showRelations: state.view3d.showRelations,
      showStructure: state.view3d.showStructure,
      showSections: state.view3d.showSections !== false,
      showProcesses: state.view3d.showProcesses !== false,
      relationTypes: state.view3d.relationTypes,
      relationLayers: state.relationFilter.layers,
      pathHighlight: state.pathExplore.highlight,
      labelsEnabled: state.view3d.labelsEnabled,
      neighborDepth: state.view3d.neighborDepth,
      preview: state.view3d.preview,
      readonly: state.readonly,
      processSelectedId: state.processes.selectedId || null,
      perfMode: state.perf.effective === 'compact' ? 'compact' : 'full',
      processes: state.doc.processes || []
    };
  }

  function renderSpatial3D() {
    var c = state.view3d.controller;
    if (!c) return;
    if (state.readonly && state.spatialEdit.tool !== 'browse') {
      state.spatialEdit.tool = 'browse';
      if (state.spatialEdit.dragging) {
        try { c.cancelDrag(); } catch (e) { /* ignore */ }
      }
    }
    var hrt0 = (window.performance && window.performance.now) ? window.performance.now() : Date.now();
    function hr() { return (window.performance && window.performance.now) ? window.performance.now() : Date.now(); }
    syncEditTo3d();
    var hrt1 = hr();
    if (state.viewMode !== '3d' || state.workspace.open) {
      c.setActive(false);
      renderEditUi();
      state.perf._sp3 = { sync: Math.round(hrt1 - hrt0), inactive: Math.round(hr() - hrt1) };
      return;
    }
    c.setModel(build3DModel());
    var hrt2 = hr();
    c.setActive(true);
    var hrt3 = hr();
    renderEditUi();
    var hrt4 = hr();
    state.perf._sp3 = { sync: Math.round(hrt1 - hrt0), setModel: Math.round(hrt2 - hrt1), setActive: Math.round(hrt3 - hrt2), editUi: Math.round(hrt4 - hrt3) };
  }

  /* ---------------- Phase 5A: 3D direct editing (tools / HUD / drag tx) ---------------- */
  function editStateFor3d() {
    return {
      tool: state.spatialEdit.tool,
      constraint: state.spatialEdit.constraint,
      snap: state.spatialEdit.snap,
      angleSnap: state.spatialEdit.angleSnap,
      readonly: state.readonly === true,
      sectionSelectedId: state.sectionSelectedId || null
    };
  }

  function syncEditTo3d() {
    var c = state.view3d.controller;
    if (c && typeof c.setEditState === 'function') c.setEditState(editStateFor3d());
  }

  function anyOverlayOpen() {
    var ids = ['previewModal', 'pdfReaderModal', 'layoutPreviewModal', 'sectionModal', 'mapModal', 'resourceModal', 'resourceLibraryModal', 'hiddenModal', 'helpModal', 'relocateModal', 'confirmModal', 'onenoteModal', 'processModal', 'relationModal'];
    for (var i = 0; i < ids.length; i += 1) {
      var el = $(ids[i]);
      if (el && !el.hidden) return true;
    }
    if (state.workspace.open) return true;
    if ($('contextMenu') && !$('contextMenu').hidden) return true;
    return false;
  }

  function editHintForTool(tool) {
    var hints = {
      browse: '浏览：左键拖空白旋转 · 右键/Shift 拖动平移 · 滚轮缩放 · 点击节点/平面选择 · 不修改数据',
      'move-node': '移动节点：按住节点/标签拖动（约束平面内）；按住 Shift 沿 Z 垂直移动；Esc 取消拖动恢复原值；一次拖动 = 一个撤销条目',
      'move-section': '移动截面：选中截面后拖中心手柄/平面本体（约束平面）；拖法向箭头或按住 Shift 沿法向移动；不移动节点/pinned；Esc 取消',
      'rotate-section': '旋转截面：选中截面后拖金(绕法向)/蓝(绕 U)/粉(绕 V) 旋转环；角度吸附；Esc 取消；退化自动拒绝'
    };
    return hints[tool] || '';
  }

  function renderEditUi() {
    var tb = $('editToolbar');
    var hud = $('editHud');
    if (!tb || !hud) return;
    var c = state.view3d.controller;
    var avail = !!(c && c.available && c.available());
    var show = avail && state.viewMode === '3d' && !state.workspace.open;
    tb.hidden = !show;
    hud.hidden = !show;
    if (!show) return;
    var ro = state.readonly === true;
    var keyMap = { browse: 'V', 'move-node': 'M', 'move-section': 'S', 'rotate-section': 'E' };
    Array.prototype.slice.call(tb.querySelectorAll('button[data-edit-tool]')).forEach(function (btn) {
      var t = btn.getAttribute('data-edit-tool');
      var active = state.spatialEdit.tool === t;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.disabled = ro && t !== 'browse';
      var lbl = SE && SE.TOOL_LABELS[t] ? SE.TOOL_LABELS[t] : t;
      btn.title = lbl + ' (' + keyMap[t] + ')' + (ro && t !== 'browse' ? ' · 只读模式不可用' : '');
    });
    var cs = $('editConstraint'), sn = $('editSnap'), an = $('editAngleSnap');
    if (cs) { cs.value = state.spatialEdit.constraint; cs.disabled = ro; }
    if (sn) { sn.value = String(state.spatialEdit.snap); sn.disabled = ro; }
    if (an) { an.value = String(state.spatialEdit.angleSnap); an.disabled = ro; }
    var node = state.selectedId ? M.findNode(state.doc, state.selectedId) : null;
    var pos = node ? M.getSpatialPosition(state.doc, node.id, activeMapId()) : null;
    var secSel = state.sectionSelectedId ? M.findResearchSection(state.doc, state.sectionSelectedId) : null;
    var lockBtn = $('btnEditLock');
    if (lockBtn) {
      lockBtn.disabled = ro || !node || !pos;
      lockBtn.textContent = pos && pos.locked ? '解锁' : '锁定';
      lockBtn.title = pos ? (pos.locked ? '解锁选中节点（进撤销）' : '锁定选中节点（进撤销；锁定后不可拖动）') : '选中已放置节点后可锁定';
    }
    var focusBtn = $('btnEditFocus');
    if (focusBtn) focusBtn.disabled = !(node || secSel);
    var toolLabel = SE && SE.TOOL_LABELS[state.spatialEdit.tool] ? SE.TOOL_LABELS[state.spatialEdit.tool] : state.spatialEdit.tool;
    var cLabel = SE && SE.CONSTRAINT_LABELS[state.spatialEdit.constraint] ? SE.CONSTRAINT_LABELS[state.spatialEdit.constraint] : state.spatialEdit.constraint;
    var snapTxt = state.spatialEdit.snap > 0 ? String(state.spatialEdit.snap) : '关';
    var angTxt = state.spatialEdit.angleSnap > 0 ? state.spatialEdit.angleSnap + '°' : '关';
    var main = $('editHudMain');
    if (main) main.textContent = '工具：' + toolLabel + (ro ? '（只读：仅浏览）' : '') + ' · 约束：' + cLabel + ' · 吸附：' + snapTxt + ' · 角度吸附：' + angTxt;
    var selTxt;
    if (state.spatialEdit.tool === 'move-node' || state.spatialEdit.tool === 'browse') {
      if (node) {
        selTxt = '选中节点：「' + (node.title || '（无标题）') + '」' + node.id + (pos ? ' (' + fmtCoord(pos.x) + ', ' + fmtCoord(pos.y) + ', ' + fmtCoord(pos.z) + ') · ' + (pos.locked ? '已锁定' : '可拖动') + ' · ' + pos.mode : ' · 未放置');
      } else {
        selTxt = '选中节点：无';
      }
      if (secSel) selTxt += ' · 选中截面：「' + secSel.name + '」';
    } else if (secSel) {
      selTxt = '选中截面：「' + secSel.name + '」 origin (' + fmtCoord(secSel.plane.origin[0]) + ', ' + fmtCoord(secSel.plane.origin[1]) + ', ' + fmtCoord(secSel.plane.origin[2]) + ') · 法向 (' + fmtCoord(secSel.plane.normal[0]) + ', ' + fmtCoord(secSel.plane.normal[1]) + ', ' + fmtCoord(secSel.plane.normal[2]) + ') · 厚度 ' + fmtCoord(secSel.plane.thickness);
    } else {
      selTxt = '选中截面：无（请先点击 3D 平面 / 标签 / 侧栏列表选择截面）';
    }
    var selEl = $('editHudSel');
    if (selEl) selEl.textContent = selTxt;
    var hintEl = $('editHudHint');
    if (hintEl) hintEl.textContent = ro ? '只读模式：仅可浏览，不能拖动节点或编辑截面' : editHintForTool(state.spatialEdit.tool);
    var live = $('editHudLive');
    if (live) {
      if (!state.spatialEdit.dragging) { live.textContent = ''; live.hidden = true; }
      else { live.hidden = false; live.textContent = state.spatialEdit.lastHudLive || ''; }
    }
    var hov = $('editHudHover');
    if (hov) {
      var hv = state.spatialEdit.hover;
      if (!hv || !hv.text) { hov.textContent = ''; hov.hidden = true; }
      else { hov.textContent = hv.text; hov.hidden = false; }
    }
  }

  function updateEditHudLiveOnly() {
    var d = state.spatialEdit.dragging;
    var live = $('editHudLive');
    if (live) {
      if (!d) { live.hidden = true; live.textContent = ''; }
      else { live.hidden = false; live.textContent = state.spatialEdit.lastHudLive || ''; }
    }
    if (!d) return;
    var selEl = $('editHudSel');
    if (!selEl) return;
    if (d.kind === 'node') {
      var node = M.findNode(state.doc, d.id);
      var pos = node ? M.getSpatialPosition(state.doc, node.id, activeMapId()) : null;
      if (node && pos) {
        selEl.textContent = '选中节点：「' + (node.title || '（无标题）') + '」' + node.id + ' (' + fmtCoord(pos.x) + ', ' + fmtCoord(pos.y) + ', ' + fmtCoord(pos.z) + ') · 拖动中 · 松开提交';
      }
    } else {
      var sec = M.findResearchSection(state.doc, d.id);
      if (sec) {
        selEl.textContent = '选中截面：「' + sec.name + '」 origin (' + fmtCoord(sec.plane.origin[0]) + ', ' + fmtCoord(sec.plane.origin[1]) + ', ' + fmtCoord(sec.plane.origin[2]) + ') · 法向 (' + fmtCoord(sec.plane.normal[0]) + ', ' + fmtCoord(sec.plane.normal[1]) + ', ' + fmtCoord(sec.plane.normal[2]) + ') · 拖动中 · 松开提交';
      }
    }
  }

  function setEditHover(hv) {
    var text = '';
    if (hv && hv.type === 'node' && hv.locked) text = '已锁定，先解锁（不可拖动）';
    else if (hv && hv.type === 'node') text = '按住拖动节点（' + (SE ? SE.CONSTRAINT_LABELS[state.spatialEdit.constraint] : '') + '）；Shift 沿 Z';
    else if (hv && hv.type === 'handle') {
      var map = {
        'section-move-center': '拖中心手柄移动截面',
        'section-move-normal': '拖法向箭头沿法向移动截面',
        'section-rotate-normal': '拖金色环：绕法向旋转（roll）',
        'section-rotate-u': '拖蓝色环：绕 U 轴倾斜',
        'section-rotate-v': '拖粉色环：绕 V 轴倾斜'
      };
      text = map[hv.handleId] || '拖动手柄编辑截面';
    } else if (hv && hv.type === 'plane') {
      text = hv.sectionId === state.sectionSelectedId ? '按住拖动平面（移动截面）' : '点击选中该截面平面';
    }
    var prev = state.spatialEdit.hover;
    if (prev && prev.text === text) return;
    state.spatialEdit.hover = text ? { text: text, raw: hv } : null;
    var el = $('editHudHover');
    if (el) { el.textContent = text; el.hidden = !text; }
  }

  function setEditTool(tool, opts) {
    if (!SE || SE.TOOLS.indexOf(tool) < 0) return false;
    if (state.spatialEdit.dragging) return false;
    if (state.readonly && tool !== 'browse') { toast('只读模式：仅可浏览，不能使用编辑工具', 'error', 1900); return false; }
    if (state.viewMode !== '3d' || state.workspace.open) {
      if (!(opts && opts.silent)) toast('请先切换到 3D 空间视图', '', 1600);
      return false;
    }
    var c = state.view3d.controller;
    if (!c || !c.available || !c.available()) {
      toast('WebGL 不可用：3D 编辑工具已禁用（2D 仍可用）', 'error', 2200);
      return false;
    }
    state.spatialEdit.tool = tool;
    if (tool === 'move-node' && state.spatialEdit.constraint === 'normal') state.spatialEdit.constraint = 'xy';
    if (tool === 'browse') state.spatialEdit.hover = null;
    syncEditTo3d();
    renderEditUi();
    if (!(opts && opts.silent)) {
      toast('3D 工具：' + SE.TOOL_LABELS[tool] + (tool === 'browse' ? '' : '（Esc 退出工具；锁定节点不可拖动）'), '', 1700);
    }
    return true;
  }

  function setEditConstraint(kind) {
    if (!SE || SE.CONSTRAINTS.indexOf(kind) < 0) return false;
    state.spatialEdit.constraint = kind;
    syncEditTo3d();
    renderEditUi();
    return true;
  }
  function setEditSnap(v) {
    var n = Number(v);
    if (!isFinite(n) || n < 0) return false;
    state.spatialEdit.snap = n;
    syncEditTo3d();
    renderEditUi();
    return true;
  }
  function setEditAngleSnap(v) {
    var n = Number(v);
    if (!isFinite(n) || n < 0) return false;
    state.spatialEdit.angleSnap = n;
    syncEditTo3d();
    renderEditUi();
    return true;
  }

  function handleEditDragStart(kind, payload) {
    if (state.readonly) { toast('只读模式：不能编辑', 'error', 1800); return false; }
    if (!SE || state.spatialEdit.dragging) return false;
    var beforeDoc = clone(state.doc);
    var tx;
    if (kind === 'node') {
      var nodeId = payload.nodeId;
      var dragMapId = activeMapId();
      tx = SE.createDragTransaction({
        beforeDoc: beforeDoc,
        compute: function (value) {
          var res = M.setSpatialPosition(beforeDoc, nodeId, { x: value.x, y: value.y, z: value.z }, { mapId: dragMapId }, nowMs());
          if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'setSpatialPosition failed' };
          return { ok: true, doc: res.doc };
        }
      });
    } else if (kind === 'section-move' || kind === 'section-rotate') {
      var sectionId = payload.sectionId;
      tx = SE.createDragTransaction({
        beforeDoc: beforeDoc,
        compute: function (value) {
          var res = M.updateResearchSection(beforeDoc, sectionId, { plane: value.plane }, nowMs());
          if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'updateResearchSection failed' };
          return { ok: true, doc: res.doc };
        }
      });
    } else {
      return false;
    }
    state.spatialEdit.dragging = {
      kind: kind,
      id: payload.nodeId || payload.sectionId,
      tx: tx,
      beforeDoc: beforeDoc,
      beforeDirty: state.dirty,
      payload: payload
    };
    state.spatialEdit.lastHudLive = '';
    return true;
  }

  function syncEditSidebarLive(kind, payload) {
    if (kind !== 'node') return;
    if (state.selectedId !== payload.nodeId) return;
    var x = $('sp3X'), y = $('sp3Y'), z = $('sp3Z');
    if (x) x.value = fmtCoord(payload.x);
    if (y) y.value = fmtCoord(payload.y);
    if (z) z.value = fmtCoord(payload.z);
    var meta = $('sp3PosMeta');
    if (meta) meta.textContent = '拖动中：(' + fmtCoord(payload.x) + ', ' + fmtCoord(payload.y) + ', ' + fmtCoord(payload.z) + ') · 松开后提交为 mode=manual';
  }

  function handleEditPreview(kind, payload) {
    var drag = state.spatialEdit.dragging;
    if (!drag || drag.kind !== kind) return;
    var value = kind === 'node' ? { x: payload.x, y: payload.y, z: payload.z } : { plane: payload.plane };
    var res = drag.tx.preview(value);
    if (!res || !res.ok) {
      state.spatialEdit.lastHudLive = '无效操作已忽略：' + ((res && res.error) || '');
      updateEditHudLiveOnly();
      return;
    }
    state.doc = res.doc;
    state.dirty = true;
    var c = state.view3d.controller;
    if (c && typeof c.refreshSectionsFromDoc === 'function') c.refreshSectionsFromDoc(state.doc);
    syncEditSidebarLive(kind, payload);
    renderSectionPanel();
    if (state.workspace.open) renderSectionWorkspace();
    updateStatus();
    var liveTxt;
    if (kind === 'node') {
      liveTxt = '拖动中：x=' + fmtCoord(payload.x) + ' y=' + fmtCoord(payload.y) + ' z=' + fmtCoord(payload.z)
        + ' · Δ=(' + fmtCoord(payload.delta.x) + ', ' + fmtCoord(payload.delta.y) + ', ' + fmtCoord(payload.delta.z) + ')'
        + ' · 约束=' + (payload.constraint === 'z-axis' ? '沿 Z 轴（Shift）' : (SE.CONSTRAINT_LABELS[payload.constraint] || payload.constraint));
    } else if (kind === 'section-move') {
      var pl = payload.plane;
      liveTxt = '移动截面中：origin=(' + fmtCoord(pl.origin[0]) + ', ' + fmtCoord(pl.origin[1]) + ', ' + fmtCoord(pl.origin[2]) + ')'
        + ' · 沿法向 ' + fmtCoord(payload.offset) + ' · 厚度 ' + fmtCoord(pl.thickness)
        + ' · 约束=' + (payload.mode === 'move-normal' ? '沿法向' : (SE.CONSTRAINT_LABELS[state.spatialEdit.constraint] || state.spatialEdit.constraint));
    } else {
      liveTxt = '旋转截面中：角度 ' + fmtCoord(payload.angleDeg) + '°（绕 ' + (payload.axisName === 'normal' ? '法向' : (payload.axisName === 'u' ? 'U 轴' : 'V 轴')) + '）'
        + ' · 法向=(' + fmtCoord(payload.plane.normal[0]) + ', ' + fmtCoord(payload.plane.normal[1]) + ', ' + fmtCoord(payload.plane.normal[2]) + ')';
    }
    state.spatialEdit.lastHudLive = liveTxt;
    updateEditHudLiveOnly();
  }

  function handleEditCommit(kind, payload) {
    var drag = state.spatialEdit.dragging;
    if (!drag) return;
    var res = drag.tx.commit();
    state.spatialEdit.dragging = null;
    state.spatialEdit.lastHudLive = '';
    if (!res.ok) {
      state.doc = drag.beforeDoc;
      state.dirty = drag.beforeDirty;
      afterChange();
      toast('拖动失败，已恢复原值', 'error', 2400);
      return;
    }
    if (!res.changed) {
      state.doc = drag.beforeDoc;
      state.dirty = drag.beforeDirty;
      afterChange();
      return;
    }
    state.history.push(drag.beforeDoc);
    if (state.history.length > 80) state.history.shift();
    state.future = [];
    state.doc = res.doc;
    state.dirty = true;
    if (state.conflict) hideConflict();
    if (kind === 'node') state.selectedId = payload.nodeId;
    if (kind === 'section-move' || kind === 'section-rotate') state.sectionSelectedId = payload.sectionId;
    afterChange();
    if (kind === 'node') {
      var p = M.getSpatialPosition(state.doc, payload.nodeId, activeMapId());
      toast('已拖动节点：(' + fmtCoord(p.x) + ', ' + fmtCoord(p.y) + ', ' + fmtCoord(p.z) + ') · mode=manual · 1 个撤销条目（需保存）', 'ok', 2600);
    } else if (kind === 'section-move') {
      toast('已移动截面「' + editSectionName(payload.sectionId) + '」 · origin (' + fmtCoord(payload.plane.origin[0]) + ', ' + fmtCoord(payload.plane.origin[1]) + ', ' + fmtCoord(payload.plane.origin[2]) + ') · 节点/pinned 未动（需保存）', 'ok', 2600);
    } else {
      toast('已旋转截面「' + editSectionName(payload.sectionId) + '」 ' + fmtCoord(payload.angleDeg) + '°（绕 ' + (payload.axisName === 'normal' ? '法向' : (payload.axisName === 'u' ? 'U 轴' : 'V 轴')) + '）· 节点/pinned 未动（需保存）', 'ok', 2800);
    }
  }

  function handleEditCancel(kind, payload) {
    var drag = state.spatialEdit.dragging;
    if (!drag) return;
    var p = payload || {};
    var hadPreview = drag.tx.state().hasPreview;
    var res = drag.tx.cancel();
    state.spatialEdit.dragging = null;
    state.spatialEdit.lastHudLive = '';
    state.doc = res.doc;
    state.dirty = drag.beforeDirty;
    if (p.click && !hadPreview) return;
    afterChange();
    if (!p.click) toast('已取消拖动：恢复拖动前的值，未写入历史', '', 2000);
  }

  function handleEditBlocked(reason, info) {
    var msg = (info && info.message) || '';
    if (reason === 'locked') {
      toast('已锁定，先解锁（侧栏或 3D 工具栏「解锁」）', 'error', 2200);
      setEditHover({ type: 'node', locked: true });
      return;
    }
    if (reason === 'unplaced') { toast('未放置节点不能拖动：请先初始化布局或输入坐标', 'error', 2400); return; }
    if (reason === 'readonly') { toast('只读模式：仅可浏览，不能编辑', 'error', 2000); return; }
    if (reason === 'section-not-found') { toast('请先点击平面 / 标签 / 列表选中一个截面', 'error', 2200); return; }
    if (reason === 'wrong-tool') { toast(msg || '请先切换工具', '', 1800); return; }
    if (reason === 'degenerate' || reason === 'invalid-plane') {
      var now = Date.now();
      if (!state.spatialEdit.lastBlockAt || now - state.spatialEdit.lastBlockAt > 900) {
        state.spatialEdit.lastBlockAt = now;
        toast('旋转结果退化或非法，已拒绝并保持原平面：' + msg, 'error', 2600);
      }
    }
  }

  function editSectionName(id) {
    var s = M.findResearchSection(state.doc, id);
    return s ? s.name : id;
  }

  function toggleSelectedLock() {
    if (!guardEdit()) return;
    var id = state.selectedId;
    if (!id || !M.findNode(state.doc, id)) { toast('请先选中节点', 'error', 1800); return; }
    var pos = M.getSpatialPosition(state.doc, id, activeMapId());
    if (!pos) { toast('未放置节点不能锁定：请先初始化布局或应用坐标', 'error', 2400); return; }
    var next = !pos.locked;
    var res = commitOp(function (d) { return M.setSpatialLocked(d, id, next, nowMs(), activeMapId()); });
    if (res) toast(next ? '已锁定 3D 位置（不可拖动；自动布局永不移动；需保存）' : '已解锁 3D 位置（mode 保留为 ' + pos.mode + '）', 'ok', 2400);
  }

  function focusSelected3d() {
    if (state.viewMode !== '3d') return false;
    var c = state.view3d.controller;
    if (!c || !c.available || !c.available()) return false;
    if (state.selectedId && M.findNode(state.doc, state.selectedId)) {
      if (c.focusNode(state.selectedId)) { toast('已聚焦选中节点', '', 1200); return true; }
    }
    if (state.sectionSelectedId && M.findResearchSection(state.doc, state.sectionSelectedId)) {
      if (c.focusSection(state.sectionSelectedId)) { toast('已聚焦选中截面', '', 1200); return true; }
    }
    toast('未选中可聚焦的节点或截面', '', 1400);
    return false;
  }

  function nudgeSelectedNode(dx, dy, dz) {
    if (state.viewMode !== '3d' || state.readonly) return false;
    var id = state.selectedId;
    if (!id) return false;
    var pos = M.getSpatialPosition(state.doc, id, activeMapId());
    if (!pos) return false;
    if (pos.locked) { toast('已锁定，先解锁', 'error', 1600); return false; }
    var step = state.spatialEdit.snap > 0 ? state.spatialEdit.snap : 0.25;
    var mapId = activeMapId();
    var res = commitOp(function (d) {
      return M.setSpatialPosition(d, id, {
        x: dx ? Number((pos.x + dx * step).toFixed(9)) : pos.x,
        y: dy ? Number((pos.y + dy * step).toFixed(9)) : pos.y,
        z: dz ? Number((pos.z + dz * step).toFixed(9)) : pos.z
      }, { mapId: mapId }, nowMs());
    });
    return !!res;
  }

  function syncSpatialControls() {
    if ($('sp3ShowHidden')) $('sp3ShowHidden').checked = state.view3d.showHidden === true;
    if ($('sp3ShowRelations')) $('sp3ShowRelations').checked = state.view3d.showRelations !== false;
    if ($('sp3ShowStructure')) $('sp3ShowStructure').checked = state.view3d.showStructure !== false;
    if ($('sp3ShowSections')) $('sp3ShowSections').checked = state.view3d.showSections !== false;
    if ($('sp3Labels')) $('sp3Labels').checked = state.view3d.labelsEnabled !== false;
    if ($('sp3Depth')) $('sp3Depth').value = String(state.view3d.neighborDepth);
    document.querySelectorAll('#sp3RelTypes input[data-rel-type]').forEach(function (cb) {
      cb.checked = state.view3d.relationTypes[cb.dataset.relType] !== false;
    });
    syncRelationFilterControls();
  }

  function renderMapPanel() {
    var maps = state.doc && Array.isArray(state.doc.spatialMaps) ? state.doc.spatialMaps : [];
    var cur = activeMapId();
    syncMapControls();
    var map = activeMapObj();
    var stats = SS ? SS.stats(state.doc, { mapId: cur }) : { placed: 0, unplaced: 0 };
    var secs = sectionsOfActiveMap();
    if ($('mapActiveCount')) $('mapActiveCount').textContent = maps.length ? ('(' + (maps.findIndex(function (m) { return m.id === cur; }) + 1) + '/' + maps.length + ')') : '（默认 map-main）';
    if ($('mapSummary')) {
      $('mapSummary').innerHTML = map
        ? '当前：<b>' + escHtml(map.name || map.id) + '</b> <code>' + escHtml(map.id) + '</code> · 已放置 <b>' + stats.placed + '</b> / 未放置 <b>' + stats.unplaced + '</b> · 截面 <b>' + secs.length + '</b> · 坐标 ' + escHtml(map.coordinateSystem || 'cartesian3')
        : '当前：默认空间 <code>map-main</code>（旧文档尚未写入 spatialMaps；首次初始化/保存时创建，视图按默认空间处理）';
    }
    var list = $('mapList');
    if (list) {
      list.innerHTML = '';
      if (!maps.length) {
        var d = document.createElement('div');
        d.className = 'muted';
        d.textContent = '尚无 spatialMaps（旧文档默认 map-main）。点击「新建」创建第一个命名空间。';
        list.appendChild(d);
      } else {
        maps.forEach(function (m) {
          var st = SS ? SS.stats(state.doc, { mapId: m.id }) : { placed: 0, unplaced: 0 };
          var sc = M.researchSectionsOf(state.doc).filter(function (s) { return (s.mapId || M.DEFAULT_SPATIAL_MAP_ID) === m.id; }).length;
          var row = document.createElement('div');
          row.className = 'map-row' + (m.id === cur ? ' active' : '');
          row.dataset.mapId = m.id;
          row.title = '点击切换当前空间（仅视图状态，不写数据）';
          var nm = document.createElement('span');
          nm.className = 'map-row-name';
          nm.textContent = (m.id === cur ? '● ' : '') + (m.name || m.id);
          var meta = document.createElement('span');
          meta.className = 'map-row-meta';
          meta.textContent = '已放置 ' + st.placed + ' · 未放置 ' + st.unplaced + ' · 截面 ' + sc + ' · ' + m.id;
          row.appendChild(nm);
          row.appendChild(meta);
          row.addEventListener('click', function () { setActiveMap(m.id); });
          list.appendChild(row);
        });
      }
    }
    var empty = $('sp3MapEmpty');
    if (empty) {
      var show = state.ready && state.viewMode === '3d' && !state.workspace.open && maps.length > 0 && stats.placed === 0;
      empty.hidden = !show;
      if (show) {
        if ($('sp3MapEmptyText')) $('sp3MapEmptyText').textContent = '当前空间「' + (map.name || map.id) + '」没有已放置的 3D 节点（未放置 ' + stats.unplaced + '）。可点击「初始化当前空间布局」为它分配坐标，或切换到其它空间；不会自动初始化。';
        if ($('btnMapEmptyInit')) $('btnMapEmptyInit').disabled = state.readonly || !state.ready;
        if ($('btnMapEmptySwitch')) {
          var other = maps.find(function (m) { return m.id !== cur && SS && SS.stats(state.doc, { mapId: m.id }).placed > 0; }) || maps.find(function (m) { return m.id !== cur; });
          $('btnMapEmptySwitch').disabled = !other;
        }
      }
    }
  }

  function renderSpatialPanels() {
    if (!$('spatialPanel') || !SS || !SL) return;
    renderMapPanel();
    var stats = SS.stats(state.doc, { mapId: activeMapId() });
    var chips = [
      '<span class="sp3-chip">节点<b>' + stats.total + '</b></span>',
      '<span class="sp3-chip">已放置<b>' + stats.placed + '</b></span>',
      '<span class="sp3-chip' + (stats.unplaced ? ' warn' : '') + '">未放置<b>' + stats.unplaced + '</b></span>',
      '<span class="sp3-chip locked">锁定<b>' + stats.locked + '</b></span>',
      '<span class="sp3-chip manual">手动<b>' + stats.manual + '</b></span>',
      '<span class="sp3-chip">auto<b>' + stats.auto + '</b></span>',
      '<span class="sp3-chip">2D 隐藏<b>' + stats.hidden + '</b></span>'
    ];
    $('sp3Stats').innerHTML = chips.join('');
    if ($('sp3AlgoVer')) $('sp3AlgoVer').textContent = SL.ALGORITHM_VERSION;
    syncSpatialControls();
    renderSectionPanel();

    // unplaced list (active map only)
    var unplaced = SS.unplacedNodeIds(state.doc, { mapId: activeMapId() });
    $('sp3UnplacedCount').textContent = '(' + unplaced.length + ')';
    var box = $('sp3Unplaced');
    box.innerHTML = '';
    if (!unplaced.length) {
      var none = document.createElement('div');
      none.className = 'muted';
      none.textContent = '所有节点均已放置到 3D 空间。';
      box.appendChild(none);
    } else {
      unplaced.forEach(function (id) {
        var node = M.findNode(state.doc, id);
        if (!node) return;
        var row = document.createElement('div');
        row.className = 'sp3-unplaced-row';
        row.dataset.nodeId = id;
        var title = document.createElement('span');
        title.textContent = node.title || '（无标题）';
        var dim = document.createElement('span');
        dim.className = 'dim';
        dim.textContent = (SS.isHidden(state.doc, id) ? '2D 隐藏 · ' : '') + id;
        row.appendChild(title);
        row.appendChild(dim);
        row.addEventListener('click', function () { selectNode(id, true); });
        box.appendChild(row);
      });
    }

    // selected node position editor
    var node = state.selectedId ? M.findNode(state.doc, state.selectedId) : null;
    $('sp3SelId').textContent = node ? '· ' + node.id : '';
    $('sp3SelectedEmpty').hidden = !!node;
    $('sp3SelectedBox').hidden = !node;
    var ro = state.readonly;
    var btnInit = $('btnSp3Init');
    var btnLocal = $('btnSp3LocalPreview');
    var btnGlobal = $('btnSp3GlobalPreview');
    btnInit.disabled = ro || stats.unplaced === 0;
    btnLocal.disabled = !node;
    btnGlobal.disabled = stats.placed === 0;
    renderNodeSectionPanel(node);
    if (!node) return;
    var pos = M.getSpatialPosition(state.doc, node.id, activeMapId());
    var xIn = $('sp3X'), yIn = $('sp3Y'), zIn = $('sp3Z');
    var applyBtn = $('btnSp3Apply'), lockBtn = $('btnSp3Lock'), modeBtn = $('btnSp3ModeAuto');
    if (pos) {
      $('sp3PosMeta').textContent = '状态：' + pos.status + ' · 来源：' + pos.mode + ' · ' + (pos.locked ? '已锁定（不可编辑位置，需先解锁）' : '可编辑') + (pos.mode === 'manual' ? ' · 自动布局默认不动 manual' : '');
      xIn.value = fmtCoord(pos.x); yIn.value = fmtCoord(pos.y); zIn.value = fmtCoord(pos.z);
      xIn.disabled = ro || pos.locked; yIn.disabled = ro || pos.locked; zIn.disabled = ro || pos.locked;
      applyBtn.disabled = ro || pos.locked;
      lockBtn.disabled = ro;
      lockBtn.textContent = pos.locked ? '解锁' : '锁定';
      modeBtn.disabled = ro || pos.locked || pos.mode !== 'manual';
      modeBtn.textContent = pos.mode === 'manual' ? '改为 auto' : '已是 auto';
    } else {
      $('sp3PosMeta').textContent = '状态：unplaced（未放置）· 初始化布局或输入 X/Y/Z 并应用后可放置；未放置节点不能锁定。';
      xIn.value = ''; yIn.value = ''; zIn.value = '';
      xIn.disabled = ro; yIn.disabled = ro; zIn.disabled = ro;
      applyBtn.disabled = ro;
      lockBtn.disabled = true;
      lockBtn.textContent = '锁定';
      modeBtn.disabled = true;
      modeBtn.textContent = '改为 auto';
    }
  }

  /* ---------------- Phase 4: Research Sections panel / modal ---------------- */
  function hexToRgba(hex, alpha) {
    var m = /^#([0-9a-fA-F]{6})$/.exec(hex || '');
    if (!m) return 'rgba(91,140,255,' + alpha + ')';
    var n = parseInt(m[1], 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
  }
  function truncateText(s, max) {
    var t = String(s == null ? '' : s);
    return t.length > max ? t.slice(0, max - 1) + '…' : t;
  }

  function renderSectionPanel() {
    var box = $('sectionList');
    if (!box || !SG) return;
    box.innerHTML = '';
    var sections = sectionsOfActiveMap();
    if (!sections.length) {
      var none = document.createElement('div');
      none.className = 'muted';
      var am = activeMapObj();
      none.textContent = '当前空间' + (am ? '「' + (am.name || am.id) + '」' : '（默认 map-main）') + '暂无研究截面。点击「+ 新建截面」定义几何平面（默认绑定当前空间），再用 pinned 人工关联成员；其它空间的截面不在此显示。';
      box.appendChild(none);
      return;
    }
    var inter = SG.analyzeIntersections(state.doc, { mapId: activeMapId() });
    sections.forEach(function (sec) {
      var mem = SG.sectionMembership(sec, state.doc);
      var interIds = Object.keys(inter.byNode).filter(function (id) { return inter.byNode[id].sectionIds.indexOf(sec.id) >= 0; });
      var row = document.createElement('div');
      row.className = 'section-row' + (state.sectionSelectedId === sec.id ? ' selected' : '')
        + (state.workspace.open && state.workspace.sectionId === sec.id ? ' active' : '');
      row.dataset.sectionId = sec.id;
      var top = document.createElement('div');
      top.className = 'section-row-top';
      var dot = document.createElement('i');
      dot.className = 'section-dot';
      dot.style.background = sec.color;
      var name = document.createElement('span');
      name.className = 'section-name';
      name.textContent = sec.name;
      var vis = document.createElement('input');
      vis.type = 'checkbox';
      vis.title = '在 3D 中显示/隐藏平面（只影响视图）';
      vis.checked = sec.visible !== false;
      vis.disabled = state.readonly;
      vis.addEventListener('click', function (ev) { ev.stopPropagation(); });
      vis.addEventListener('change', function () {
        commitOp(function (d) { return M.setSectionVisible(d, sec.id, vis.checked, nowMs()); });
      });
      top.appendChild(dot); top.appendChild(name); top.appendChild(vis);
      row.appendChild(top);
      var meta = document.createElement('div');
      meta.className = 'section-meta';
      meta.textContent = '几何 ' + mem.counts.geometric + ' · 关联 ' + mem.counts.projected + ' · 交点 ' + interIds.length
        + ' · 厚度 ' + fmtCoord(sec.plane.thickness) + ' · ' + sec.id;
      row.appendChild(meta);
      var acts = document.createElement('div');
      acts.className = 'section-actions';
      function mkBtn(label, title, fn, cls) {
        var b = document.createElement('button');
        b.className = 'btn tiny' + (cls ? ' ' + cls : '');
        b.textContent = label;
        b.title = title || '';
        b.addEventListener('click', function (ev) { ev.stopPropagation(); fn(); });
        return b;
      }
      acts.appendChild(mkBtn('进入 Workspace', '打开截面二维投影工作区', function () { openSectionWorkspace(sec.id); }));
      acts.appendChild(mkBtn('聚焦', '在 3D 中聚焦该平面', function () { focusSection3D(sec.id); }));
      var editBtn = mkBtn('编辑', '编辑截面平面 / 厚度 / pinned', function () { openSectionModal('edit', sec.id); });
      editBtn.disabled = state.readonly;
      acts.appendChild(editBtn);
      var delBtn = mkBtn('删除', '删除截面（不删除节点/位置/关系）', function () { confirmDeleteSection(sec.id); }, 'danger');
      delBtn.disabled = state.readonly;
      acts.appendChild(delBtn);
      row.appendChild(acts);
      row.addEventListener('click', function () {
        state.sectionSelectedId = sec.id;
        focusSection3D(sec.id);
      });
      box.appendChild(row);
    });
  }

  function renderNodeSectionPanel(node) {
    var box = $('sp3NodeSections');
    if (!box) return;
    if (!node) { box.innerHTML = '<div class="muted">未选中节点。</div>'; return; }
    if (!SG) { box.innerHTML = '<div class="muted">截面几何模块未加载。</div>'; return; }
    var sections = sectionsOfActiveMap();
    if (!sections.length) { box.innerHTML = '<div class="muted">当前空间暂无研究截面。</div>'; return; }
    var cls = SG.classifyNode(node.id, state.doc, { mapId: activeMapId() });
    var bySec = {};
    cls.sections.forEach(function (s) { bySec[s.sectionId] = s; });
    var placed = !!M.getSpatialPosition(state.doc, node.id, activeMapId());
    box.innerHTML = '';
    if (cls.intersection) {
      var interEl = document.createElement('div');
      interEl.className = 'node-sec-intersection ' + cls.intersection.kind;
      interEl.textContent = (cls.intersection.kind === 'geometric' ? '几何交点（同时为 ≥2 个截面的几何成员）' : '关联交点（非几何共同 + 人工关联）') +
        '：' + cls.intersection.sectionIds.join('、');
      box.appendChild(interEl);
    }
    sections.forEach(function (sec) {
      var m = bySec[sec.id] || null;
      var status = m ? (m.geometric ? '几何成员' : '人工关联') : '非成员';
      var extra = '';
      if (m && m.pinned && m.geometric) extra = ' · 已关联';
      if (m && m.unplacedPinned) extra = ' · 未放置（不能投影）';
      var row = document.createElement('div');
      row.className = 'node-sec-row' + (m ? (m.geometric ? ' geometric' : ' associated') : '');
      var info = document.createElement('div');
      info.className = 'node-sec-info';
      info.innerHTML = '<i class="section-dot" style="background:' + escHtml(sec.color) + '"></i> ' +
        '<b>' + escHtml(sec.name) + '</b> <span class="muted">' + escHtml(status + extra) + '</span>';
      row.appendChild(info);
      if (!placed) {
        var hint = document.createElement('span');
        hint.className = 'muted';
        hint.textContent = '未放置 3D';
        row.appendChild(hint);
      }
      var btn = document.createElement('button');
      btn.className = 'btn tiny';
      var isPinned = !!(m && m.pinned);
      btn.textContent = isPinned ? '取消关联' : '关联到截面';
      btn.disabled = state.readonly;
      btn.addEventListener('click', function () {
        var res = commitOp(function (d) {
          return isPinned ? M.unpinNodeFromSection(d, sec.id, node.id, nowMs()) : M.pinNodeToSection(d, sec.id, node.id, nowMs());
        });
        if (res) toast(isPinned ? '已取消人工关联（不改 3D 坐标）' : '已人工关联到截面（pinned 投影，不改 3D 坐标；不会自动升级为几何成员）', 'ok', 2400);
      });
      row.appendChild(btn);
      box.appendChild(row);
    });
  }

  function focusSection3D(sectionId) {
    var sec = M.findResearchSection(state.doc, sectionId);
    if (!sec) return false;
    if (state.workspace.open) {
      state.workspace.open = false;
      state.workspace.portInfo = null;
      state.workspace.selectedPortNodeId = null;
    }
    if (state.viewMode !== '3d') state.viewMode = '3d';
    applyViewMode();
    renderAll();
    var c = state.view3d.controller;
    if (c && c.available()) {
      c.resize();
      var ok = c.focusSection ? c.focusSection(sectionId) : false;
      if (!ok) toast('无法聚焦截面（WebGL 不可用）', 'error', 2200);
    }
    return true;
  }

  /* ---------------- Phase 4: section modal ---------------- */
  function readNumInput(id) {
    var el = $(id);
    if (!el) return null;
    var raw = String(el.value).trim();
    if (raw === '') return null;
    var v = Number(raw);
    return isFinite(v) ? v : NaN;
  }
  function readVecInputs(prefix) {
    var xs = ['X', 'Y', 'Z'].map(function (a) { return readNumInput(prefix + a); });
    if (xs.some(function (v) { return v === null || !isFinite(v); })) return null;
    return xs;
  }
  function setVecInputs(prefix, arr) {
    ['X', 'Y', 'Z'].forEach(function (a, i) {
      var el = $(prefix + a);
      if (el) el.value = arr && isFiniteNum(arr[i]) ? fmtCoord(arr[i]) : '';
    });
  }
  var PLANE_PRESETS = {
    xy: { origin: [0, 0, 0], normal: [0, 0, 1], basisU: [1, 0, 0], basisV: [0, 1, 0] },
    xz: { origin: [0, 0, 0], normal: [0, 1, 0], basisU: [1, 0, 0], basisV: [0, 0, -1] },
    yz: { origin: [0, 0, 0], normal: [1, 0, 0], basisU: [0, 1, 0], basisV: [0, 0, 1] },
    diag: { origin: [0, 0, 0], normal: [Math.SQRT1_2, 0, Math.SQRT1_2], basisU: [0, 1, 0], basisV: [-Math.SQRT1_2, 0, Math.SQRT1_2] }
  };
  function applyPlanePreset(name) {
    var p = PLANE_PRESETS[name];
    if (!p) return;
    setVecInputs('secOrigin', p.origin);
    setVecInputs('secNormal', p.normal);
    setVecInputs('secU', p.basisU);
    setVecInputs('secV', p.basisV);
    showSectionErrors([]);
  }
  function showSectionErrors(errors) {
    var el = $('secFormErrors');
    if (!el) return;
    if (!errors || !errors.length) { el.hidden = true; el.textContent = ''; return; }
    el.hidden = false;
    el.innerHTML = '<b>截面校验失败：</b><br>' + errors.map(function (e) { return '· ' + escHtml(e); }).join('<br>');
  }
  function normalizePlaneInputs() {
    var origin = readVecInputs('secOrigin');
    var nRaw = readVecInputs('secNormal');
    var uRaw = readVecInputs('secU');
    if (!origin || !nRaw) { showSectionErrors(['origin 与 normal 必须为有限的 X/Y/Z 数值']); return; }
    if (SG.vec.len(nRaw) < 1e-9) { showSectionErrors(['normal 不能为零向量']); return; }
    var N = SG.vec.normalize(nRaw);
    var U = null;
    if (uRaw && SG.vec.len(uRaw) > 1e-9) {
      var proj = SG.vec.sub(uRaw, SG.vec.scale(N, SG.vec.dot(uRaw, N)));
      if (SG.vec.len(proj) > 1e-6) U = SG.vec.normalize(proj);
    }
    if (!U) {
      var axis = Math.abs(N[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      var p2 = SG.vec.sub(axis, SG.vec.scale(N, SG.vec.dot(axis, N)));
      U = SG.vec.normalize(p2);
    }
    var V = SG.vec.cross(N, U);
    function tidy(v) { return v.map(function (x) { return Number(x.toFixed(6)); }); }
    setVecInputs('secOrigin', origin);
    setVecInputs('secNormal', tidy(N));
    setVecInputs('secU', tidy(U));
    setVecInputs('secV', tidy(V));
    $('secPlanePreset').value = '';
    showSectionErrors([]);
    toast('已按法向生成右手正交基（U × V = N）', 'ok', 1800);
  }
  function renderSectionPinnedList() {
    var box = $('secPinnedList');
    if (!box || !state.sectionModal) return;
    var q = String(($('secPinnedSearch') && $('secPinnedSearch').value) || '').trim().toLowerCase();
    box.innerHTML = '';
    var nodes = state.doc.nodes.slice().sort(function (a, b) {
      return String(a.title || '').localeCompare(String(b.title || '')) || String(a.id).localeCompare(String(b.id));
    });
    var shown = 0;
    nodes.forEach(function (n) {
      if (q && (String(n.title || '') + ' ' + n.id).toLowerCase().indexOf(q) < 0) return;
      shown += 1;
      var row = document.createElement('label');
      row.className = 'pinned-row';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.dataset.nodeId = n.id;
      cb.checked = state.sectionModal.pinned.indexOf(n.id) >= 0;
      cb.addEventListener('change', function () {
        if (!state.sectionModal) return;
        var cur = state.sectionModal.pinned;
        if (cb.checked) {
          if (cur.indexOf(n.id) < 0) state.sectionModal.pinned = cur.concat([n.id]);
        } else {
          state.sectionModal.pinned = cur.filter(function (x) { return x !== n.id; });
        }
      });
      var txt = document.createElement('span');
      var modalMapId = (state.sectionModal && state.sectionModal.mapId) || activeMapId();
      var pos = M.getSpatialPosition(state.doc, n.id, modalMapId);
      txt.textContent = (n.title || '（无标题）') + ' · ' + n.id + (pos ? '' : ' · 未放置（不能投影）');
      row.appendChild(cb);
      row.appendChild(txt);
      box.appendChild(row);
    });
    if (!shown) box.innerHTML = '<div class="muted">没有匹配的节点。</div>';
  }
  function openSectionModal(mode, sectionId) {
    if (!SG) return;
    if (state.readonly) { toast('只读模式：不能新建或编辑研究截面', 'error'); return; }
    var sec = mode === 'edit' ? M.findResearchSection(state.doc, sectionId) : null;
    if (mode === 'edit' && !sec) { toast('截面不存在', 'error'); return; }
    var modalMapId = sec ? (sec.mapId || M.DEFAULT_SPATIAL_MAP_ID) : activeMapId();
    state.sectionModal = {
      mode: mode,
      sectionId: sec ? sec.id : null,
      mapId: modalMapId,
      pinned: sec && sec.membership ? sec.membership.pinnedNodeIds.slice() : []
    };
    $('sectionModalTitle').textContent = sec ? ('编辑研究截面 · ' + sec.name) : '新建研究截面';
    $('secId').value = sec ? sec.id : '';
    $('secName').value = sec ? sec.name : '';
    var mapSel = $('secMapId');
    if (mapSel) {
      var maps = Array.isArray(state.doc.spatialMaps) && state.doc.spatialMaps.length ? state.doc.spatialMaps : [{ id: M.DEFAULT_SPATIAL_MAP_ID, name: '默认空间' }];
      mapSel.innerHTML = maps.map(function (m) {
        return '<option value="' + escHtml(m.id) + '">' + escHtml((m.name || m.id) + ' (' + m.id + ')') + (m.id === activeMapId() ? ' · 当前' : '') + '</option>';
      }).join('');
      mapSel.value = modalMapId;
      mapSel.disabled = state.readonly || (mode === 'new' && !(state.doc.spatialMaps || []).length);
    }
    var sections = sectionsOfActiveMap();
    $('secColor').value = sec ? sec.color : (M.PALETTE[sections.length % M.PALETTE.length] || '#5b8cff');
    var plane = sec ? sec.plane : { origin: [0, 0, 0], normal: [0, 0, 1], basisU: [1, 0, 0], basisV: [0, 1, 0], thickness: 0.1, extent: { u: 6, v: 4.4 } };
    setVecInputs('secOrigin', plane.origin);
    setVecInputs('secNormal', plane.normal);
    setVecInputs('secU', plane.basisU);
    setVecInputs('secV', plane.basisV);
    $('secThickness').value = plane.thickness;
    $('secExtentU').value = plane.extent && isFiniteNum(plane.extent.u) ? plane.extent.u : '';
    $('secExtentV').value = plane.extent && isFiniteNum(plane.extent.v) ? plane.extent.v : '';
    $('secVisible').checked = sec ? sec.visible !== false : true;
    $('secShowPorts').checked = sec ? sec.showExternalPorts !== false : true;
    $('secShowGhosts').checked = sec ? sec.showGhostNodes !== false : true;
    $('secPlanePreset').value = '';
    $('secPinnedSearch').value = '';
    $('btnSecDelete').hidden = !sec;
    $('btnSecDelete').disabled = state.readonly;
    $('btnSecSave').disabled = state.readonly;
    showSectionErrors([]);
    renderSectionPinnedList();
    openModal('sectionModal');
  }
  function saveSectionModal() {
    if (state.readonly) { toast('只读模式：不能保存研究截面', 'error'); return; }
    if (!state.sectionModal) return;
    var errs = [];
    var name = String($('secName').value || '').trim();
    if (!name) errs.push('名称不能为空');
    var color = String($('secColor').value || '').trim();
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) errs.push('颜色必须为 #rrggbb');
    var origin = readVecInputs('secOrigin');
    var normal = readVecInputs('secNormal');
    var basisU = readVecInputs('secU');
    var basisV = readVecInputs('secV');
    if (!origin) errs.push('origin 必须为有限的 X/Y/Z 数值');
    if (!normal) errs.push('normal 必须为有限的 X/Y/Z 数值');
    if (!basisU) errs.push('basisU 必须为有限的 X/Y/Z 数值');
    if (!basisV) errs.push('basisV 必须为有限的 X/Y/Z 数值');
    var thickness = readNumInput('secThickness');
    if (thickness === null || !isFinite(thickness) || thickness <= 0) errs.push('thickness 必须为 > 0 的有限数字');
    var eu = readNumInput('secExtentU');
    var ev = readNumInput('secExtentV');
    var extent;
    if ((eu === null) !== (ev === null)) errs.push('extent.u 与 extent.v 必须同时填写或同时留空');
    else if (eu !== null) {
      if (!isFinite(eu) || eu <= 0 || !isFinite(ev) || ev <= 0) errs.push('extent.u / extent.v 必须为 > 0 的有限数字');
      else extent = { u: eu, v: ev };
    }
    var plane = null;
    var mapIds = (state.doc.spatialMaps || []).map(function (m) { return m && m.id; }).filter(Boolean);
    if (!mapIds.length) mapIds = [M.DEFAULT_SPATIAL_MAP_ID];
    var secMapId = $('secMapId') ? String($('secMapId').value || '') : ((state.sectionModal && state.sectionModal.mapId) || activeMapId());
    if (!secMapId || mapIds.indexOf(secMapId) < 0) errs.push('所属空间不存在：' + (secMapId || '（空）'));
    if (!errs.length) {
      plane = { origin: origin, normal: normal, basisU: basisU, basisV: basisV, thickness: thickness };
      if (extent) plane.extent = extent;
      var temp = {
        id: state.sectionModal.sectionId || 'section-new',
        name: name,
        mapId: secMapId,
        plane: plane,
        membership: { mode: 'hybrid', pinnedNodeIds: state.sectionModal.pinned.slice() },
        color: color,
        visible: $('secVisible').checked,
        showExternalPorts: $('secShowPorts').checked,
        showGhostNodes: $('secShowGhosts').checked,
        createdAt: 0, updatedAt: 0
      };
      var v = SG.validateSection(temp, { nodeIds: state.doc.nodes.map(function (n) { return n.id; }), mapIds: mapIds });
      if (!v.ok) errs = v.errors;
    }
    if (errs.length) { showSectionErrors(errs); toast('截面校验失败，请查看提示', 'error', 2600); return; }
    var payload = {
      name: name,
      mapId: secMapId,
      color: color,
      plane: plane,
      membership: { mode: 'hybrid', pinnedNodeIds: state.sectionModal.pinned.slice() },
      visible: $('secVisible').checked,
      showExternalPorts: $('secShowPorts').checked,
      showGhostNodes: $('secShowGhosts').checked
    };
    var res;
    if (state.sectionModal.mode === 'new') {
      res = commitOp(function (d) { return M.addResearchSection(d, payload, nowMs()); });
      if (res) {
        var list = M.researchSectionsOf(res.doc);
        state.sectionSelectedId = list.length ? list[list.length - 1].id : null;
      }
    } else {
      var sid = state.sectionModal.sectionId;
      res = commitOp(function (d) { return M.updateResearchSection(d, sid, payload, nowMs()); });
    }
    if (res) {
      $('sectionModal').hidden = true;
      state.sectionModal = null;
      renderAll();
      toast('截面已保存（只改截面定义；不移动任何节点/2D 布局；需保存）', 'ok', 2600);
    }
  }
  function confirmDeleteSection(sectionId) {
    if (!guardEdit()) return;
    var sec = M.findResearchSection(state.doc, sectionId);
    if (!sec) return;
    askConfirm('删除截面「' + sec.name + '」？只删除截面定义与 pinned 引用，不删除任何节点、3D 位置、2D 布局或关系；可撤销。').then(function (ok) {
      if (!ok) return;
      if (state.sectionModal && state.sectionModal.sectionId === sectionId) {
        $('sectionModal').hidden = true;
        state.sectionModal = null;
      }
      var res = commitOp(function (d) { return M.deleteResearchSection(d, sectionId, nowMs()); });
      if (res) toast('截面已删除（节点/位置/关系保持不变；需保存）', 'ok', 2400);
    });
  }

  /* ---------------- Phase 4: Section Workspace ---------------- */
  function openSectionWorkspace(sectionId) {
    var sec = M.findResearchSection(state.doc, sectionId);
    if (!sec) { toast('截面不存在', 'error'); return; }
    if (!sectionBelongsToActiveMap(sec)) { toast('该截面属于其它空间：请先切换到它所属的空间再进入 Workspace', 'error', 2600); return; }
    if (!SW || !SG) { toast('Section Workspace 模块未加载', 'error'); return; }
    if (state.spatialEdit.dragging && state.view3d.controller) {
      try { state.view3d.controller.cancelDrag(); } catch (e) { /* ignore */ }
    }
    state.workspace.open = true;
    state.workspace.sectionId = sectionId;
    state.workspace.returnMode = state.viewMode === '2d' ? '2d' : '3d';
    state.workspace.portInfo = null;
    state.workspace.selectedPortNodeId = null;
    state.workspace.fitPending = true;
    state.workspace.drag = null;
    state.workspace.hitNodes = [];
    state.workspace.hitPorts = [];
    state.sectionSelectedId = sectionId;
    applyViewMode();
    renderAll();
  }
  function closeSectionWorkspace() {
    if (!state.workspace.open) return;
    state.workspace.open = false;
    state.workspace.portInfo = null;
    state.workspace.selectedPortNodeId = null;
    state.workspace.drag = null;
    applyViewMode();
    renderAll();
    if (state.viewMode === '3d' && state.view3d.controller) {
      state.view3d.controller.resize();
      window.requestAnimationFrame(function () { if (state.view3d.controller) state.view3d.controller.resize(); });
    }
  }
  function switchWorkspaceSection(sectionId) {
    var sec = M.findResearchSection(state.doc, sectionId);
    if (!sec) return;
    if (!sectionBelongsToActiveMap(sec)) { toast('该截面属于其它空间，Workspace 仅列出当前空间的截面', 'error', 2200); return; }
    state.workspace.sectionId = sectionId;
    state.workspace.portInfo = null;
    state.workspace.selectedPortNodeId = null;
    state.workspace.fitPending = true;
    state.sectionSelectedId = sectionId;
    renderAll();
  }
  function workspaceCanvasSize() {
    var wrap = $('wsCanvasWrap');
    var rect = wrap ? wrap.getBoundingClientRect() : null;
    var w = rect && rect.width > 0 ? Math.floor(rect.width) : 900;
    var h = rect && rect.height > 0 ? Math.floor(rect.height) : 560;
    return { w: w, h: h };
  }
  function workspaceScreenOf(uv) {
    if (!uv) return null;
    return SW.worldToScreen(uv.u, uv.v, state.workspace.view);
  }
  function renderWorkspacePortInfo(ws) {
    var box = $('wsPortInfo');
    if (!box) return;
    var info = state.workspace.portInfo;
    if (!info) {
      box.innerHTML = '<div class="muted">点击成员节点旁的端口查看外部关系目标；可在 3D 中定位目标。</div>';
      return;
    }
    var port = ws.portsByNode[info.nodeId];
    var node = M.findNode(state.doc, info.nodeId);
    if (!port) {
      box.innerHTML = '<div class="muted">该节点当前没有截面外关系端口。</div>';
      return;
    }
    var items = port.items;
    if (info.relationId) items = items.filter(function (it) { return it.relationId === info.relationId; });
    if (!items.length) items = port.items;
    box.innerHTML = '<div class="ws-port-title">端口节点：<b>' + escHtml(node ? node.title : info.nodeId) + '</b> <span class="muted">(' + escHtml(info.nodeId) + ')</span> · 共 ' + port.count + ' 条外部关系</div>' +
      items.map(function (it) {
        var targetSecs = it.targetSections.length
          ? it.targetSections.map(function (s) { return escHtml(s.name) + (s.geometric ? '（几何）' : (s.pinned ? '（关联）' : '')); }).join('、')
          : '不属于任何截面';
        return '<div class="ws-port-item">' +
          '<div><span class="ws-dir ' + (it.direction === 'out' ? 'out' : 'in') + '">' + (it.direction === 'out' ? '→ 向外' : '← 向内') + '</span> ' +
          '<b style="color:' + escHtml(it.style.color) + '">' + escHtml(it.style.label) + '</b> <span class="muted">' + escHtml(it.relationId) + '</span></div>' +
          '<div>目标：<b>' + escHtml(it.targetTitle || '（无标题）') + '</b> <span class="muted">(' + escHtml(it.targetId) + ')</span>' +
          (it.targetPlaced ? '' : ' · 未放置 3D') + (it.targetHidden ? ' · 2D 隐藏' : '') + '</div>' +
          '<div class="muted">目标所属截面：' + targetSecs + '</div>' +
          '<button class="btn tiny" data-ws-locate="' + escHtml(it.targetId) + '">在 3D 中定位目标</button>' +
          '</div>';
      }).join('') +
      '<div class="muted ws-port-note">截面外关系只以端口显示，不会被画成截面内连线。</div>';
  }
  function drawArrowHead(ctx, fromX, fromY, toX, toY, size) {
    var ang = Math.atan2(toY - fromY, toX - fromX);
    var s = size || 7;
    ctx.beginPath();
    ctx.moveTo(toX, toY);
    ctx.lineTo(toX - s * Math.cos(ang - 0.42), toY - s * Math.sin(ang - 0.42));
    ctx.lineTo(toX - s * Math.cos(ang + 0.42), toY - s * Math.sin(ang + 0.42));
    ctx.closePath();
    ctx.fill();
  }
  function drawWorkspaceCanvas(ws) {
    var canvas = $('wsCanvas');
    if (!canvas || !ws || !ws.ok) return;
    var size = workspaceCanvasSize();
    var W = size.w, H = size.h;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.floor(W * dpr) || canvas.height !== Math.floor(H * dpr)) {
      canvas.width = Math.floor(W * dpr);
      canvas.height = Math.floor(H * dpr);
    }
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#0a1020';
    ctx.fillRect(0, 0, W, H);
    if (state.workspace.fitPending) {
      state.workspace.view = SW.computeFitView(ws.bounds, W, H, 72);
      state.workspace.fitPending = false;
    }
    var view = state.workspace.view;
    if (!view || !isFiniteNum(view.scale) || view.scale <= 0) {
      view = SW.computeFitView(ws.bounds, W, H, 72);
      state.workspace.view = view;
    }
    var section = ws.section;
    var ext = ws.extent;
    function scr(uv) { return SW.worldToScreen(uv.u, uv.v, view); }
    // plane extent rectangle + axes
    var c1 = scr({ u: -ext.u, v: -ext.v });
    var c2 = scr({ u: ext.u, v: -ext.v });
    var c3 = scr({ u: ext.u, v: ext.v });
    var c4 = scr({ u: -ext.u, v: ext.v });
    ctx.save();
    ctx.beginPath(); ctx.moveTo(c1.x, c1.y); ctx.lineTo(c2.x, c2.y); ctx.lineTo(c3.x, c3.y); ctx.lineTo(c4.x, c4.y); ctx.closePath();
    ctx.fillStyle = hexToRgba(section.color, 0.06); ctx.fill();
    ctx.strokeStyle = hexToRgba(section.color, 0.55); ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]); ctx.stroke(); ctx.setLineDash([]);
    var o = scr({ u: 0, v: 0 });
    ctx.strokeStyle = 'rgba(148,163,184,0.28)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(scr({ u: -ext.u, v: 0 }).x, scr({ u: -ext.u, v: 0 }).y); ctx.lineTo(scr({ u: ext.u, v: 0 }).x, scr({ u: ext.u, v: 0 }).y); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(scr({ u: 0, v: -ext.v }).x, scr({ u: 0, v: -ext.v }).y); ctx.lineTo(scr({ u: 0, v: ext.v }).x, scr({ u: 0, v: ext.v }).y); ctx.stroke();
    ctx.fillStyle = 'rgba(148,163,184,0.7)'; ctx.font = '11px sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText('u', scr({ u: ext.u, v: 0 }).x - 14, scr({ u: ext.u, v: 0 }).y - 4);
    ctx.fillText('v', scr({ u: 0, v: ext.v }).x + 4, scr({ u: 0, v: ext.v }).y + 14);
    ctx.restore();

    var selId = state.selectedId;
    var hasSel = !!(selId && M.findNode(state.doc, selId));
    var nb = ws.neighborhood || { nodeIds: [], relationIds: [], structureEdgeIds: [] };
    var nbSet = new Set(nb.nodeIds || []);
    var nbRel = new Set(nb.relationIds || []);
    var nbStruct = new Set(nb.structureEdgeIds || []);

    // structure edges (optional)
    if (ws.structureEdges.length) {
      ws.structureEdges.forEach(function (e) {
        var a = scr(e.parentUV), b = scr(e.childUV);
        var alpha = hasSel && !nbStruct.has(e.edgeId) ? 0.15 : 0.6;
        ctx.save(); ctx.globalAlpha = alpha;
        ctx.strokeStyle = SS.STRUCTURE_STYLE.color; ctx.lineWidth = 1.2; ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = SS.STRUCTURE_STYLE.color;
        drawArrowHead(ctx, a.x, a.y, b.x, b.y, 6);
        ctx.restore();
      });
    }

    // internal relations
    ws.internalRelations.forEach(function (r) {
      var a = scr(r.fromUV), b = scr(r.toUV);
      var style = r.style;
      var alpha = hasSel && !nbRel.has(r.relationId) ? 0.14 : 0.95;
      ctx.save(); ctx.globalAlpha = alpha;
      ctx.strokeStyle = style.color; ctx.fillStyle = style.color;
      ctx.lineWidth = r.associated ? 1.6 : 2.1;
      ctx.setLineDash(style.dashed ? [6, 4] : (r.associated ? [3, 3] : []));
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.setLineDash([]);
      if (style.arrow === 'end' || style.arrow === 'both') drawArrowHead(ctx, a.x, a.y, b.x, b.y, 7);
      if (style.arrow === 'both') drawArrowHead(ctx, b.x, b.y, a.x, a.y, 7);
      if (r.label) {
        ctx.font = '10px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
        ctx.fillStyle = style.color;
        ctx.fillText(truncateText(r.label, 18), (a.x + b.x) / 2, (a.y + b.y) / 2 - 4);
      }
      ctx.restore();
    });

    var hitPorts = [];
    // external relation ports (never drawn as in-section edges)
    ws.externalPorts.forEach(function (port) {
      var p = scr(port.uv);
      var items = port.items;
      var count = items.length;
      var spread = Math.PI / 2;
      items.forEach(function (it, i) {
        var ang = count === 1 ? -Math.PI / 4 : (-Math.PI / 2 + (i * spread) / (count - 1));
        var r0 = 22, r1 = 40;
        var x0 = p.x + Math.cos(ang) * r0, y0 = p.y + Math.sin(ang) * r0;
        var x1 = p.x + Math.cos(ang) * r1, y1 = p.y + Math.sin(ang) * r1;
        ctx.save();
        ctx.strokeStyle = it.style.color; ctx.fillStyle = it.style.color; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        if (it.direction === 'out') drawArrowHead(ctx, x0, y0, x1, y1, 6);
        else drawArrowHead(ctx, x1, y1, x0, y0, 6);
        ctx.beginPath(); ctx.arc(x1, y1, 2.6, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        hitPorts.push({ nodeId: port.nodeId, relationId: it.relationId, x: x1, y: y1, r: 12 });
      });
      // count pill
      var px = p.x + 30, py = p.y + 26;
      ctx.save();
      ctx.fillStyle = 'rgba(15,23,42,0.92)'; ctx.strokeStyle = 'rgba(148,163,184,0.65)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(px - 19, py - 9, 38, 18, 8) : ctx.rect(px - 19, py - 9, 38, 18);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#cbd5e1'; ctx.font = '10px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('端口 ' + port.count, px, py + 0.5);
      ctx.restore();
      hitPorts.push({ nodeId: port.nodeId, relationId: null, x: px, y: py, r: 14 });
    });

    var hitNodes = [];
    // members
    ws.visibleMembers.forEach(function (m) {
      var p = scr(m.uv);
      var isSel = m.nodeId === selId;
      var isNb = hasSel && nbSet.has(m.nodeId) && !isSel;
      var dim = hasSel && !nbSet.has(m.nodeId);
      var r = 15;
      ctx.save();
      ctx.globalAlpha = dim ? 0.22 : 1;
      if (m.associated) {
        var dr = r + 3;
        ctx.beginPath(); ctx.moveTo(p.x, p.y - dr); ctx.lineTo(p.x + dr, p.y); ctx.lineTo(p.x, p.y + dr); ctx.lineTo(p.x - dr, p.y); ctx.closePath();
        ctx.fillStyle = '#1b1430'; ctx.fill();
        ctx.strokeStyle = '#c084fc'; ctx.lineWidth = 2; ctx.setLineDash([4, 3]); ctx.stroke(); ctx.setLineDash([]);
      } else {
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fillStyle = m.color; ctx.fill();
        ctx.strokeStyle = '#0b1220'; ctx.lineWidth = 2; ctx.stroke();
      }
      if (m.emphasis) {
        ctx.beginPath(); ctx.arc(p.x, p.y, r + 4, 0, Math.PI * 2); ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 2; ctx.stroke();
      }
      if (m.intersectionKind === 'geometric') {
        ctx.beginPath(); ctx.arc(p.x, p.y, r + 7, 0, Math.PI * 2); ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 2.5; ctx.stroke();
        ctx.beginPath(); ctx.arc(p.x, p.y, r + 11, 0, Math.PI * 2); ctx.strokeStyle = 'rgba(255,209,102,0.5)'; ctx.lineWidth = 1.5; ctx.stroke();
      } else if (m.intersectionKind === 'associated') {
        ctx.beginPath(); ctx.arc(p.x, p.y, r + 7, 0, Math.PI * 2); ctx.strokeStyle = '#c084fc'; ctx.lineWidth = 2.5; ctx.setLineDash([5, 3]); ctx.stroke(); ctx.setLineDash([]);
        ctx.beginPath(); ctx.arc(p.x, p.y, r + 11, 0, Math.PI * 2); ctx.strokeStyle = 'rgba(192,132,252,0.5)'; ctx.lineWidth = 1.5; ctx.stroke();
      }
      if (isSel) {
        ctx.beginPath(); ctx.arc(p.x, p.y, r + 15, 0, Math.PI * 2); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3; ctx.stroke();
      } else if (isNb) {
        ctx.beginPath(); ctx.arc(p.x, p.y, r + 14, 0, Math.PI * 2); ctx.strokeStyle = '#7dd3fc'; ctx.lineWidth = 2; ctx.stroke();
      }
      ctx.font = '11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.shadowColor = 'rgba(0,0,0,0.9)'; ctx.shadowBlur = 4;
      ctx.fillStyle = '#e5e7eb';
      ctx.fillText(truncateText(m.title || '（无标题）', 16), p.x, p.y + r + 12);
      var badges = [];
      if (m.associated) badges.push('关联');
      if (m.intersectionKind === 'geometric') badges.push('几何交点');
      else if (m.intersectionKind === 'associated') badges.push('关联交点');
      if (m.associated && isFiniteNum(m.distance)) badges.push('d=' + fmtCoord(m.distance));
      if (badges.length) {
        ctx.font = '10px sans-serif';
        ctx.fillStyle = m.intersectionKind === 'geometric' ? '#ffd166' : ((m.associated || m.intersectionKind === 'associated') ? '#c084fc' : '#94a3b8');
        ctx.fillText(badges.join(' · '), p.x, p.y + r + 26);
      }
      ctx.restore();
      hitNodes.push({ nodeId: m.nodeId, x: p.x, y: p.y, r: r + 8 });
    });
    state.workspace.hitNodes = hitNodes;
    state.workspace.hitPorts = hitPorts;

    var emptyEl = $('wsEmpty');
    if (emptyEl) {
      var showEmpty = ws.visibleMembers.length === 0;
      emptyEl.hidden = !showEmpty;
      if (showEmpty) {
        emptyEl.textContent = ws.members.length
          ? '当前过滤条件下没有可显示的成员（2D 隐藏成员被过滤；可取消勾选「隐藏 2D 隐藏成员」）。'
          : '该截面暂无已放置的几何成员或关联成员。可在侧栏编辑截面（调整平面/厚度或添加 pinned 成员），或先初始化布局放置节点。';
      }
    }
  }
  function renderSectionWorkspace() {
    if (!state.workspace.open) return;
    if (!SW || !SG) return;
    var sec = M.findResearchSection(state.doc, state.workspace.sectionId);
    if (!sec || !sectionBelongsToActiveMap(sec)) { state.workspace.open = false; applyViewMode(); return; }
    var ws = SW.buildWorkspace(state.doc, sec.id, {
      hideHiddenMembers: state.workspace.hideHiddenMembers === true,
      includeStructure: state.workspace.includeStructure === true,
      includeRelations: true,
      relationTypes: state.view3d.relationTypes,
      neighborDepth: state.view3d.neighborDepth,
      selectedId: state.selectedId,
      showExternalPorts: sec.showExternalPorts !== false
    });
    if (!ws.ok) { state.workspace.open = false; applyViewMode(); return; }
    state.workspace.model = ws;
    var sel = $('wsSectionSelect');
    if (sel) {
      var options = sectionsOfActiveMap().map(function (s) {
        return '<option value="' + escHtml(s.id) + '"' + (s.id === sec.id ? ' selected' : '') + '>' + escHtml(s.name) + ' (' + escHtml(s.id) + ')</option>';
      }).join('');
      if (sel.innerHTML !== options) sel.innerHTML = options;
      sel.value = sec.id;
    }
    if ($('wsHideHidden')) $('wsHideHidden').checked = state.workspace.hideHiddenMembers === true;
    if ($('wsIncludeStructure')) $('wsIncludeStructure').checked = state.workspace.includeStructure === true;
    if ($('wsDepth')) $('wsDepth').value = String(state.view3d.neighborDepth);
    if ($('wsRule')) $('wsRule').textContent = SW.VISIBILITY_RULE;
    var st = ws.stats;
    if ($('wsStats')) {
      $('wsStats').innerHTML =
        '<div class="ws-stat-line"><i class="section-dot" style="background:' + escHtml(sec.color) + '"></i> <b>' + escHtml(sec.name) + '</b> <span class="muted">(' + escHtml(sec.id) + ')</span></div>' +
        '<div>成员：几何 <b>' + st.geometricCount + '</b> · 关联投影 <b>' + st.associatedCount + '</b> · 未放置关联 <b>' + st.unplacedPinnedCount + '</b> · 2D 隐藏成员 <b>' + st.hiddenMemberCount + '</b></div>' +
        '<div>截面内关系：<b>' + st.internalRelationCount + '</b> · 截面外端口：<b>' + st.externalPortCount + '</b> 节点 / <b>' + st.portItemCount + '</b> 条</div>' +
        '<div>共同交点：几何 <b>' + st.geometricIntersectionCount + '</b> · 关联 <b>' + st.associatedIntersectionCount + '</b></div>' +
        '<div>厚度 ' + fmtCoord(sec.plane.thickness) + ' · extent ±' + fmtCoord(ws.extent.u) + ' / ±' + fmtCoord(ws.extent.v) + '（仅显示范围，不影响成员判定）</div>' +
        '<div class="muted">' + (state.workspace.hideHiddenMembers
          ? '当前仅绘制非 2D 隐藏成员（只过滤绘制；成员/交点/端口仍按全量节点计算）'
          : '当前显示全部成员（含 2D 隐藏；隐藏不改变成员/交点/端口）') + '</div>';
    }
    if ($('wsUnplacedCount')) $('wsUnplacedCount').textContent = '(' + ws.unplacedPinned.length + ')';
    var ul = $('wsUnplacedList');
    if (ul) {
      ul.innerHTML = '';
      if (!ws.unplacedPinned.length) ul.innerHTML = '<div class="muted">无未放置的关联成员。</div>';
      else {
        ws.unplacedPinned.forEach(function (u) {
          var row = document.createElement('div');
          row.className = 'ws-unplaced-row';
          row.dataset.nodeId = u.nodeId;
          row.textContent = (u.title || '（无标题）') + ' · ' + u.nodeId + (u.isHidden ? ' · 2D 隐藏' : '') + ' · 未放置（不能投影）';
          row.addEventListener('click', function () { state.selectedId = u.nodeId; renderAll(); });
          ul.appendChild(row);
        });
      }
    }
    renderWorkspacePortInfo(ws);
    drawWorkspaceCanvas(ws);
  }
  function workspacePointerPos(e) {
    var canvas = $('wsCanvas');
    var rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  function workspaceHandlePointerDown(e) {
    if (!state.workspace.open || !state.workspace.model) return;
    if (e.button !== 0) return;
    var pos = workspacePointerPos(e);
    // ports first (top-most)
    var bestPort = null, bestPortD = Infinity;
    state.workspace.hitPorts.forEach(function (h) {
      var d = Math.hypot(pos.x - h.x, pos.y - h.y);
      if (d <= h.r && d < bestPortD) { bestPort = h; bestPortD = d; }
    });
    if (bestPort) {
      state.workspace.portInfo = { nodeId: bestPort.nodeId, relationId: bestPort.relationId };
      state.workspace.selectedPortNodeId = bestPort.nodeId;
      renderSectionWorkspace();
      return;
    }
    var bestNode = null, bestNodeD = Infinity;
    state.workspace.hitNodes.forEach(function (h) {
      var d = Math.hypot(pos.x - h.x, pos.y - h.y);
      if (d <= h.r && d < bestNodeD) { bestNode = h; bestNodeD = d; }
    });
    if (bestNode) {
      state.selectedId = bestNode.nodeId;
      renderAll();
      return;
    }
    state.workspace.drag = {
      startX: e.clientX, startY: e.clientY,
      offsetX: state.workspace.view.offsetX, offsetY: state.workspace.view.offsetY, moved: false
    };
    try { $('wsCanvas').setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  }
  function workspaceHandlePointerMove(e) {
    if (!state.workspace.open) return;
    if (state.workspace.drag) {
      var d = state.workspace.drag;
      var dx = e.clientX - d.startX, dy = e.clientY - d.startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
      state.workspace.view.offsetX = d.offsetX + dx;
      state.workspace.view.offsetY = d.offsetY + dy;
      if (state.workspace.model) drawWorkspaceCanvas(state.workspace.model);
      return;
    }
    var canvas = $('wsCanvas');
    if (!canvas) return;
    var pos = workspacePointerPos(e);
    var hit = false;
    state.workspace.hitPorts.forEach(function (h) { if (Math.hypot(pos.x - h.x, pos.y - h.y) <= h.r) hit = true; });
    if (!hit) state.workspace.hitNodes.forEach(function (h) { if (Math.hypot(pos.x - h.x, pos.y - h.y) <= h.r) hit = true; });
    canvas.style.cursor = hit ? 'pointer' : 'grab';
  }
  function workspaceHandlePointerUp(e) {
    if (!state.workspace.open) return;
    var d = state.workspace.drag;
    state.workspace.drag = null;
    if (d && !d.moved) {
      state.workspace.portInfo = null;
      state.workspace.selectedPortNodeId = null;
      renderSectionWorkspace();
    }
  }
  function workspaceHandleWheel(e) {
    if (!state.workspace.open || !state.workspace.model) return;
    e.preventDefault();
    var pos = workspacePointerPos(e);
    var view = state.workspace.view;
    var factor = e.deltaY > 0 ? 0.9 : 1.1;
    var newScale = Math.max(0.05, Math.min(600, view.scale * factor));
    var world = SW.screenToWorld(pos.x, pos.y, view);
    state.workspace.view = {
      scale: newScale,
      offsetX: pos.x - world.u * newScale,
      offsetY: pos.y + world.v * newScale
    };
    state.workspace.fitPending = false;
    drawWorkspaceCanvas(state.workspace.model);
  }
  function workspaceFit() {
    if (!state.workspace.open || !state.workspace.model) return;
    var size = workspaceCanvasSize();
    state.workspace.view = SW.computeFitView(state.workspace.model.bounds, size.w, size.h, 72);
    state.workspace.fitPending = false;
    drawWorkspaceCanvas(state.workspace.model);
  }
  function workspaceLocate() {
    if (!state.workspace.open || !state.workspace.model) return;
    var q = String(($('wsSearch') && $('wsSearch').value) || '').trim().toLowerCase();
    if (!q) { toast('请输入要定位的节点标题或 ID', '', 1800); return; }
    var ws = state.workspace.model;
    var nodes = state.doc.nodes.slice().sort(function (a, b) { return String(a.id).localeCompare(String(b.id)); });
    var found = nodes.find(function (n) { return String(n.id).toLowerCase() === q; })
      || nodes.find(function (n) { return String(n.title || '').toLowerCase().indexOf(q) >= 0; });
    if (!found) { toast('未找到匹配节点', 'error', 1800); return; }
    var m = ws.members.find(function (x) { return x.nodeId === found.id; });
    if (m) {
      if (!ws.visibleMemberIds || ws.visibleMemberIds.indexOf(found.id) < 0) {
        toast('节点在当前截面但被「隐藏 2D 隐藏成员」过滤，请取消勾选后查看', '', 2600);
        return;
      }
      state.selectedId = found.id;
      var size = workspaceCanvasSize();
      var view = state.workspace.view;
      view.offsetX = size.w / 2 - m.uv.u * view.scale;
      view.offsetY = size.h / 2 + m.uv.v * view.scale;
      state.workspace.fitPending = false;
      renderAll();
      toast('已定位成员：' + (found.title || found.id), 'ok', 1800);
      return;
    }
    if (ws.unplacedPinned.some(function (u) { return u.nodeId === found.id; })) {
      state.selectedId = found.id;
      renderAll();
      toast('该节点是未放置的关联成员（不能投影）', '', 2400);
      return;
    }
    var secs = SG.sectionsOfNode(found.id, state.doc, { mapId: activeMapId() });
    if (secs.length) {
      toast('节点不在当前截面；它属于：' + secs.map(function (s) { return s.name; }).join('、') + '（可切换截面）', '', 2800);
    } else {
      toast('节点不在当前截面，也不属于任何截面：' + (found.title || found.id), '', 2400);
    }
  }
  function locateWorkspaceTarget(targetId) {
    var node = M.findNode(state.doc, targetId);
    if (!node) { toast('目标节点不存在', 'error', 1800); return; }
    state.workspace.open = false;
    state.workspace.portInfo = null;
    state.workspace.selectedPortNodeId = null;
    state.viewMode = '3d';
    applyViewMode();
    renderAll();
    selectNode(targetId, true);
    var c = state.view3d.controller;
    if (c) c.resize();
    toast('已在 3D 中定位目标：' + (node.title || node.id), 'ok', 2000);
  }

  function layoutSeedFromInput() {
    var raw = $('sp3Seed') ? $('sp3Seed').value : '42';
    var v = Number(raw);
    if (String(raw).trim() === '' || !isFinite(v) || Math.floor(v) !== v || v < 0) {
      toast('随机种子 seed 需为非负整数', 'error', 2200);
      return null;
    }
    return v;
  }

  function buildLayoutOptions() {
    var seed = layoutSeedFromInput();
    if (seed === null) return null;
    return { seed: seed, includeManual: $('sp3IncludeManual') && $('sp3IncludeManual').checked === true, mapId: activeMapId() };
  }

  function applyEngineResult(res, msg) {
    if (!guardEdit()) return false;
    if (!res || !res.ok) {
      toast('布局操作失败：' + ((res && res.error) || '未知错误'), 'error', 3600);
      return false;
    }
    var before = clone(state.doc);
    state.history.push(before);
    if (state.history.length > 80) state.history.shift();
    state.future = [];
    state.doc = res.doc;
    state.dirty = true;
    state.view3d.preview = null;
    if (state.conflict) hideConflict();
    afterChange();
    toast(msg, 'ok', 2800);
    return true;
  }

  function metricRowHtml(label, before, after, digits, lowerIsBetter) {
    var bTxt = typeof before === 'number' ? fmtNum(before, digits) : '—';
    var aTxt = typeof after === 'number' ? fmtNum(after, digits) : '—';
    var deltaTxt = '—';
    var cls = '';
    if (typeof before === 'number' && typeof after === 'number' && isFinite(before) && isFinite(after)) {
      var d = after - before;
      if (Math.abs(d) > Math.pow(10, -(digits === undefined ? 4 : digits)) / 2) {
        deltaTxt = (d > 0 ? '+' : '') + fmtNum(d, digits);
        if (lowerIsBetter) cls = d < 0 ? 'delta-down' : 'delta-up';
      } else {
        deltaTxt = '0';
      }
    }
    return '<tr><td>' + escHtml(label) + '</td><td class="num">' + bTxt + '</td><td class="num">' + aTxt + '</td><td class="num ' + cls + '">' + deltaTxt + '</td></tr>';
  }

  function nodeLabelOf(id) {
    var n = M.findNode(state.doc, id);
    return n ? ((n.title || '（无标题）') + ' · ' + id) : id;
  }
  function renderSectionImpactHtml(preview) {
    var impact = Array.isArray(preview.sectionImpact) ? preview.sectionImpact : [];
    var hasSections = sectionsOfActiveMap().length > 0;
    if (!impact.length) {
      return '<div class="si-ok">无截面成员/交点变化</div>' +
        '<div class="muted">Phase 4 · <code>sectionImpact</code> 已启用；' +
        (hasSections
          ? '当前布局不会改变任何截面的几何成员或交点（pinned 不变）。'
          : '当前文档没有 Research Section，<code>sectionImpact</code> 为空数组 []。') +
        '</div>';
    }
    var sum = SG ? SG.summarizeSectionImpact(impact) : {
      changedGeometricMemberCount: 0, intersectionChangeCount: 0, addedGeometricCount: 0, removedGeometricCount: 0,
      addedAssociatedCount: 0, removedAssociatedCount: 0, addedIntersectionCount: 0, removedIntersectionCount: 0,
      typeChangedIntersectionCount: 0, sectionsChangedIntersectionCount: 0, changedSectionCount: impact.length
    };
    var html = '<div class="si-warning">⚠ 将改变 <b>' + sum.changedGeometricMemberCount + '</b> 个截面成员 / <b>' + sum.intersectionChangeCount + '</b> 个交点' +
      '（涉及 <b>' + impact.length + '</b> 个截面）</div>' +
      '<div class="si-note">布局只改 3D 位置（<code>SpatialMap.nodePositions</code>），不改截面定义 / pinned / 2D 导图 / 知识结构；Phase 4 C 方案：取消不改，确认后才应用；确认后几何成员/交点按新坐标重算，可撤销。</div>' +
      '<div class="si-list">';
    impact.forEach(function (entry) {
      var sec = M.findResearchSection(state.doc, entry.sectionId);
      var color = sec ? sec.color : '#5b8cff';
      html += '<div class="si-section"><div class="si-sec-head"><i class="section-dot" style="background:' + escHtml(color) + '"></i> <b>' + escHtml(entry.name || entry.sectionId) + '</b> <span class="muted">(' + escHtml(entry.sectionId) + ')</span></div>';
      var lines = [];
      if (entry.addedGeometricIds && entry.addedGeometricIds.length) {
        lines.push('<div class="si-line add"><span class="si-tag">+ 新增几何成员 (' + entry.addedGeometricIds.length + ')</span> ' +
          entry.addedGeometricIds.map(function (id) { return '<span class="si-chip">' + escHtml(nodeLabelOf(id)) + '</span>'; }).join('') + '</div>');
      }
      if (entry.removedGeometricIds && entry.removedGeometricIds.length) {
        lines.push('<div class="si-line remove"><span class="si-tag">− 移除几何成员 (' + entry.removedGeometricIds.length + ')</span> ' +
          entry.removedGeometricIds.map(function (id) { return '<span class="si-chip">' + escHtml(nodeLabelOf(id)) + '</span>'; }).join('') + '</div>');
      }
      if (entry.addedAssociatedIds && entry.addedAssociatedIds.length) {
        lines.push('<div class="si-line assoc"><span class="si-tag">+ 新增关联投影 (' + entry.addedAssociatedIds.length + ')</span> ' +
          entry.addedAssociatedIds.map(function (id) { return '<span class="si-chip">' + escHtml(nodeLabelOf(id)) + '</span>'; }).join('') + '</div>');
      }
      if (entry.removedAssociatedIds && entry.removedAssociatedIds.length) {
        lines.push('<div class="si-line assoc"><span class="si-tag">− 移除关联投影 (' + entry.removedAssociatedIds.length + ')</span> ' +
          entry.removedAssociatedIds.map(function (id) { return '<span class="si-chip">' + escHtml(nodeLabelOf(id)) + '</span>'; }).join('') + '</div>');
      }
      if (entry.intersectionChanges && entry.intersectionChanges.length) {
        var interRows = entry.intersectionChanges.map(function (c) {
          var bTxt = c.before ? (c.before.kind === 'geometric' ? '几何交点' : '关联交点') + ' [' + c.before.sectionIds.join(', ') + ']' : '无';
          var aTxt = c.after ? (c.after.kind === 'geometric' ? '几何交点' : '关联交点') + ' [' + c.after.sectionIds.join(', ') + ']' : '无';
          var chLabel = c.change === 'added' ? '新增交点' : (c.change === 'removed' ? '消失' : (c.change === 'type-changed' ? '类型变化' : '涉及截面变化'));
          return '<div class="si-inter-row"><span class="si-chip">' + escHtml(nodeLabelOf(c.nodeId)) + '</span> <span class="si-change ' + escHtml(c.change) + '">' + escHtml(chLabel) + '</span> <span class="muted">' + escHtml(bTxt) + ' → ' + escHtml(aTxt) + '</span></div>';
        }).join('');
        lines.push('<div class="si-line inter"><span class="si-tag">交点变化 (' + entry.intersectionChanges.length + ')</span>' + interRows + '</div>');
      }
      if (!lines.length) lines.push('<div class="muted">该截面无成员/交点变化。</div>');
      lines.push('<div class="muted si-pinned">pinned 成员：不变（布局从不修改 pinned / 截面定义）</div>');
      html += lines.join('') + '</div>';
    });
    html += '</div>';
    return html;
  }

  function renderLayoutPreview(preview) {
    if (!preview || !preview.ok) return;
    var isLocal = preview.op === 'local-optimize';
    $('layoutPreviewTitle').textContent = isLocal ? '局部优化预览（需确认）' : '全局优化预览（需确认）';
    var w = preview.options.weights || {};
    var pmap = preview.mapId ? M.spatialMapOf(state.doc, preview.mapId) : activeMapObj();
    var chips = [
      '<span class="sp3-chip">空间<b>' + escHtml(pmap ? (pmap.name || pmap.id) : (preview.mapId || '默认')) + '</b></span>',
      '<span class="sp3-chip">op<b>' + escHtml(preview.op) + '</b></span>',
      '<span class="sp3-chip">事务<b>' + escHtml(preview.transactionId) + '</b></span>',
      '<span class="sp3-chip">算法<b>' + escHtml(preview.algorithmVersion) + '</b></span>',
      '<span class="sp3-chip">seed<b>' + preview.seed + '</b></span>',
      '<span class="sp3-chip">将移动<b>' + preview.changes.length + '</b></span>',
      '<span class="sp3-chip">保护<b>' + (preview.protectedIds ? preview.protectedIds.length : 0) + '</b></span>'
    ];
    if (isLocal) {
      chips.push('<span class="sp3-chip">邻域<b>' + (preview.scopeAllNodeIds ? preview.scopeAllNodeIds.length : 0) + ' · hops ' + preview.hops + '</b></span>');
    }
    chips.push('<span class="sp3-chip">权重<b>rel ' + w.relation + ' / col ' + w.collision + ' / hier ' + w.hierarchy + ' / dist ' + w.distribution + ' / stab ' + w.stability + '</b></span>');
    $('layoutPreviewMeta').innerHTML = chips.join('');

    var mb = preview.metricsBefore, ma = preview.metricsAfter;
    var metricsHtml = '<table class="lp-table"><thead><tr><th>指标</th><th>前</th><th>后</th><th>变化</th></tr></thead><tbody>' +
      metricRowHtml('已放置节点数', mb.nodeCount, ma.nodeCount, 0, false) +
      metricRowHtml('关系边数（两端已放置）', mb.relationCount, ma.relationCount, 0, false) +
      metricRowHtml('关系平均长度', mb.relationLength.mean, ma.relationLength.mean, 4, true) +
      metricRowHtml('关系最大长度', mb.relationLength.max, ma.relationLength.max, 4, true) +
      metricRowHtml('层级平均距离（mapParentId）', mb.hierarchy.mean, ma.hierarchy.mean, 4, true) +
      metricRowHtml('碰撞数（距离 < collisionRadius）', mb.collisions, ma.collisions, 0, true) +
      metricRowHtml('分布 RMS 半径', mb.distribution.rmsRadius, ma.distribution.rmsRadius, 4, false) +
      metricRowHtml('平均位移（stability）', mb.stability.meanDisplacement, ma.stability.meanDisplacement, 4, true) +
      metricRowHtml('最大位移（stability）', mb.stability.maxDisplacement, ma.stability.maxDisplacement, 4, true) +
      metricRowHtml('energy（仅同场景/权重前后可比）', mb.energy, ma.energy, 4, true) +
      '</tbody></table>';

    var changesHtml = '';
    if (!preview.changes.length) {
      changesHtml = '<div class="muted">没有节点需要移动（可能都受保护，或已在目标位置附近）。</div>';
    } else {
      var rows = preview.changes.map(function (c) {
        var n = M.findNode(state.doc, c.nodeId);
        var oldTxt = c.before ? [c.before.x, c.before.y, c.before.z].map(fmtCoord).join(', ') : '未放置';
        var newTxt = [c.after.x, c.after.y, c.after.z].map(fmtCoord).join(', ');
        var disp = c.displacement === null || c.displacement === undefined ? '—' : fmtNum(c.displacement, 4);
        return '<tr><td>' + escHtml(n ? n.title : '（节点已不存在）') + '<div class="muted">' + escHtml(c.nodeId) + '</div></td>' +
          '<td class="num">' + oldTxt + '</td><td class="num">' + newTxt + '</td><td class="num">' + disp + '</td>' +
          '<td>' + escHtml(c.modeBefore || '—') + ' → ' + escHtml(c.modeAfter || 'auto') + '</td></tr>';
      }).join('');
      changesHtml = '<div class="lp-changes-wrap"><table class="lp-table"><thead><tr><th>节点</th><th>旧坐标 (x,y,z)</th><th>新坐标 (x,y,z)</th><th>位移</th><th>mode</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    }

    var protHtml = '';
    if (preview.protectedDetails && preview.protectedDetails.length) {
      protHtml = '<div class="lp-protected">' + preview.protectedDetails.map(function (p) {
        var n = M.findNode(state.doc, p.nodeId);
        var reason = p.reason === 'locked' ? 'locked 锁定（永不移动）' : 'manual 手动保护';
        return '<span class="tag ' + escHtml(p.reason) + '">' + escHtml(n ? n.title : p.nodeId) + ' · ' + escHtml(p.nodeId) + ' · ' + reason + '</span>';
      }).join('') + '</div>';
    } else if (preview.protectedIds && preview.protectedIds.length) {
      protHtml = '<div class="lp-protected">' + preview.protectedIds.map(function (id) {
        var n = M.findNode(state.doc, id);
        return '<span class="tag">' + escHtml(n ? n.title : id) + ' · ' + escHtml(id) + '</span>';
      }).join('') + '</div>';
    } else {
      protHtml = '<div class="muted">无受保护节点（没有 locked/manual 节点，或已显式允许移动 manual）。</div>';
    }

    var manualNote = preview.options.includeManual
      ? '已显式勾选「允许优化移动 manual 节点」：manual 节点可参与优化；locked 节点仍然永不移动。'
      : 'manual 节点默认受保护不移动；locked 节点永不移动。如需让 manual 参与，请勾选「允许优化移动 manual 节点」。';

    $('layoutPreviewBody').innerHTML =
      '<div class="lp-section"><div class="lp-section-title">概要</div><div class="lp-summary">' +
      '将移动 <b>' + preview.changes.length + '</b> 个节点；' + escHtml(manualNote) +
      (isLocal ? '<br>局部范围：选中种子 ' + escHtml((preview.seedNodeIds || []).join(', ')) + '，ego ' + escHtml(String(preview.hops)) + ' 跳（逻辑关系 + 父子结构边），邻域共 ' + (preview.scopeAllNodeIds ? preview.scopeAllNodeIds.length : 0) + ' 个节点；邻域外节点坐标逐字节不变。' : '<br>全局范围：所有已放置节点；未放置节点不参与（请先初始化布局）。') +
      '</div></div>' +
      '<div class="lp-section"><div class="lp-section-title">指标前后（energy 仅同场景/同权重可比）</div>' + metricsHtml + '</div>' +
      '<div class="lp-section"><div class="lp-section-title">将移动的节点 <span class="count">(' + preview.changes.length + ')</span></div>' + changesHtml + '</div>' +
      '<div class="lp-section"><div class="lp-section-title">受保护节点 <span class="count">(' + (preview.protectedIds ? preview.protectedIds.length : 0) + ')</span></div>' + protHtml + '</div>' +
      '<div class="lp-section"><div class="lp-section-title">截面影响（Section Impact） <span class="count">(' + (Array.isArray(preview.sectionImpact) ? preview.sectionImpact.length : 0) + ' 个截面)</span></div>' +
      renderSectionImpactHtml(preview) + '</div>';

    var impactSummary = SG ? SG.summarizeSectionImpact(preview.sectionImpact) : { changedGeometricMemberCount: 0, intersectionChangeCount: 0 };
    $('btnLayoutConfirm').disabled = state.readonly;
    $('btnLayoutConfirm').textContent = '确认应用（' + preview.changes.length + ' 个节点' +
      (impactSummary.changedGeometricMemberCount || impactSummary.intersectionChangeCount
        ? '；截面影响：' + impactSummary.changedGeometricMemberCount + ' 成员 / ' + impactSummary.intersectionChangeCount + ' 交点'
        : '') + '）';
    $('layoutPreviewFootNote').textContent = state.readonly
      ? '只读模式：可预览，不能应用布局/编辑位置/锁定/保存。'
      : '确认后进入撤销栈（Ctrl+Z 可撤销）；只改 3D 位置，需显式保存。';
  }

  function openLayoutPreview(preview) {
    state.view3d.preview = preview;
    renderLayoutPreview(preview);
    $('layoutPreviewModal').hidden = false;
    renderSpatial3D();
  }

  function closeLayoutPreview() {
    $('layoutPreviewModal').hidden = true;
    state.view3d.preview = null;
    renderSpatial3D();
  }

  function confirmLayoutPreview() {
    if (state.readonly) { toast('只读模式：不能应用布局', 'error'); return; }
    var preview = state.view3d.preview;
    if (!preview) { toast('没有待确认的布局预览', 'error'); return; }
    var res = SL.applyPreview(state.doc, preview, true);
    if (!res.ok) {
      toast('应用失败，已回滚：' + res.error, 'error', 4200);
      closeLayoutPreview();
      return;
    }
    $('layoutPreviewModal').hidden = true;
    state.view3d.preview = null;
    applyEngineResult(res, '已应用布局：移动 ' + res.changedIds.length + ' 个节点（仅 3D 位置；需保存）');
  }

  /* ---------------- selection / tree actions ---------------- */
  function revealNode(id) {
    var node = M.findNode(state.doc, id);
    if (!node) return false;
    // expand collapsed ancestors (UI state only)
    var cur = node.mapParentId;
    var guard = 0;
    while (cur && guard < 10000) {
      state.collapsed.delete(cur);
      var p = M.findNode(state.doc, cur);
      cur = p ? p.mapParentId : null;
      guard += 1;
    }
    var layout = M.defaultLayout(state.doc);
    if (layout && layout.hiddenNodeIds.indexOf(id) >= 0) {
      if (state.readonly) {
        toast('节点已隐藏；只读模式下无法恢复显示', 'error', 2600);
        return false;
      }
      var res = commitOp(function (d) { return M.showNodes(d, [id]); });
      if (!res) return false;
      toast('已取消隐藏并定位', 'ok', 1300);
    }
    return true;
  }

  function focusNode(id) {
    var pos = nodeCenter(id);
    var rect = $('canvasWrap').getBoundingClientRect();
    state.view.panX = rect.width / 2 - pos.x * state.view.zoom;
    state.view.panY = rect.height / 2 - pos.y * state.view.zoom;
    applyTransform();
  }

  function fitView() {
    var vis = M.visibleNodeModel(state.doc, state.collapsed);
    if (!vis.visibleIds.length) {
      state.view = { panX: 110, panY: 110, zoom: 1 };
      applyTransform();
      return;
    }
    var xs = [], ys = [];
    vis.visibleIds.forEach(function (id) { var p = nodeCenter(id); xs.push(p.x); ys.push(p.y); });
    var minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs);
    var minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys);
    var rect = $('canvasWrap').getBoundingClientRect();
    var availW = Math.max(300, rect.width - 80);
    var availH = Math.max(220, rect.height - 110);
    var spanX = (maxX - minX) + 300;
    var spanY = (maxY - minY) + 190;
    var zoom = Math.max(0.35, Math.min(1.05, Math.min(availW / spanX, availH / spanY)));
    var midX = (minX + maxX) / 2, midY = (minY + maxY) / 2;
    state.view.zoom = zoom;
    state.view.panX = rect.width / 2 - midX * zoom;
    state.view.panY = rect.height / 2 - midY * zoom;
    applyTransform();
  }

  function selectedNodeIdList() {
    if (!state.selectedIds) state.selectedIds = new Set();
    var ids = (state.doc.nodes || []).filter(function (n) { return n && state.selectedIds.has(n.id); }).map(function (n) { return n.id; });
    if (!ids.length && state.selectedId && M.findNode(state.doc, state.selectedId)) ids = [state.selectedId];
    return ids;
  }

  function normalizeSelection() {
    if (!(state.selectedIds instanceof Set)) state.selectedIds = new Set();
    var valid = new Set((state.doc.nodes || []).map(function (n) { return n && n.id; }));
    Array.from(state.selectedIds).forEach(function (id) { if (!valid.has(id)) state.selectedIds.delete(id); });
    if (!state.selectedId) { state.selectedIds.clear(); return; }
    if (!valid.has(state.selectedId)) { state.selectedId = null; state.selectedIds.clear(); return; }
    if (!state.selectedIds.has(state.selectedId)) state.selectedIds = new Set([state.selectedId]);
  }

  function setSelectedNodes(ids, primary) {
    var valid = new Set((state.doc.nodes || []).map(function (n) { return n && n.id; }));
    var list = (ids || []).filter(function (id, i, arr) { return valid.has(id) && arr.indexOf(id) === i; });
    state.selectedIds = new Set(list);
    if (primary && state.selectedIds.has(primary)) state.selectedId = primary;
    else state.selectedId = list.length ? list[list.length - 1] : null;
  }

  function clearNodeSelection() {
    state.selectedIds = new Set();
    state.selectedId = null;
  }

  function selectNode(id, focus, opts) {
    if (!M.findNode(state.doc, id)) return;
    if (opts && opts.additive && state.viewMode === '2d' && !state.workspace.open) {
      if (state.processes.selectedId) state.processes.selectedId = null;
      if (!(state.selectedIds instanceof Set)) state.selectedIds = new Set();
      if (state.selectedIds.has(id)) {
        state.selectedIds.delete(id);
        if (state.selectedId === id) {
          var rest = selectedNodeIdList();
          state.selectedId = rest.length ? rest[rest.length - 1] : null;
        }
      } else {
        state.selectedIds.add(id);
        state.selectedId = id;
      }
      normalizeSelection();
      if (state.viewMode === '2d' && !state.workspace.open) state.sidebarTab = 'detail';
      renderAll();
      return;
    }
    state.selectedIds = new Set([id]);
    if (state.viewMode === '2d' && !state.workspace.open) state.sidebarTab = 'detail';
    if (state.processes.selectedId) state.processes.selectedId = null;
    if (state.workspace.open) {
      state.selectedId = id;
      renderAll();
      return;
    }
    if (state.viewMode === '3d') {
      // 3D: never unhide data from search; toggle the view-only "show hidden" filter instead.
      if (!state.view3d.showHidden && SS.isHidden(state.doc, id)) {
        state.view3d.showHidden = true;
        toast('节点在 2D 中隐藏；已打开 3D「显示隐藏」以定位（只影响视图，不改数据）', '', 2400);
      }
      state.selectedId = id;
      renderAll();
      if (focus) {
        var c = state.view3d.controller;
        var placed = !!SS.positionOf(state.doc, id, activeMapId());
        if (placed) {
          if (c && c.available()) c.focusNode(id);
        } else {
          toast('节点尚未放置到 3D：请先初始化布局或输入坐标应用', '', 2600);
        }
      }
      return;
    }
    if (!revealNode(id)) { renderAll(); return; }
    state.selectedId = id;
    renderAll();
    if (focus) focusNode(id);
  }

  function addNodeAndSelect(input) {
    var res = commitOp(function (d) { return M.addNode(d, input, nowMs()); });
    if (!res) return;
    var newNode = res.doc.nodes[res.doc.nodes.length - 1];
    state.selectedId = newNode.id;
    renderAll();
    focusNode(newNode.id);
    toast('已新建节点：' + newNode.title, 'ok', 1200);
  }

  function addChild() {
    if (!state.selectedId) { toast('请先选中一个节点', '', 1400); return; }
    addNodeAndSelect({ title: '新节点', mapParentId: state.selectedId });
  }
  function addSibling() {
    if (!state.selectedId) { toast('请先选中一个节点', '', 1400); return; }
    var node = M.findNode(state.doc, state.selectedId);
    addNodeAndSelect({ title: '新节点', mapParentId: node ? node.mapParentId : null });
  }
  function addRoot() { addNodeAndSelect({ title: '新根节点', mapParentId: null }); }

  async function confirmDeleteNodes(ids) {
    var list = (ids || []).filter(function (id, i, arr) { return M.findNode(state.doc, id) && arr.indexOf(id) === i; });
    if (!list.length) return;
    var msg;
    if (list.length === 1) {
      var id = list[0], node = M.findNode(state.doc, id);
      var kids = M.childrenOf(state.doc, id);
      var rels = M.relationsOfNode(state.doc, id).length;
      var links = M.linksOfNode(state.doc, id).length;
      msg = '删除节点「' + (node.title || id) + '」？\n\n' +
        '· 节点本身被删除\n' +
        '· 它的 ' + rels + ' 条关系、' + links + ' 条资源关联被移除\n' +
        '· ' + kids.length + ' 个子节点回退到' + (node.mapParentId ? '被删节点的父节点' : '顶层') + '\n' +
        '· 资源本身与外部文件不会被删除\n' +
        '· 此操作可撤销（Ctrl+Z）';
    } else {
      var relIds = new Set(), childCount = 0;
      list.forEach(function (nid) {
        (M.relationsOfNode(state.doc, nid) || []).forEach(function (r) { relIds.add(r.id); });
        childCount += M.childrenOf(state.doc, nid).filter(function (c) { return list.indexOf(c.id) < 0; }).length;
      });
      msg = '删除选中的 ' + list.length + ' 个节点？\n\n' +
        '· ' + list.length + ' 个节点本身被删除\n' +
        '· 涉及 ' + relIds.size + ' 条逻辑关系会被移除\n' +
        '· 这些节点的资源关联被移除（资源与外部文件不删）\n' +
        '· 未选中的子节点会回退到各自父级/顶层\n' +
        '· 一次操作可撤销（Ctrl+Z）';
    }
    var ok = await askConfirm(msg);
    if (!ok) return;
    var res = commitOp(function (d) {
      var cur = d;
      for (var i = 0; i < list.length; i += 1) {
        if (!M.findNode(cur, list[i])) continue;
        var r = M.deleteNode(cur, list[i], nowMs());
        if (!r || !r.ok) return r || { ok: false, error: '删除失败' };
        cur = r.doc;
      }
      return { ok: true, doc: cur };
    });
    if (!res) return;
    state.selectedId = null;
    state.selectedIds = new Set();
    state.selectedRelationId = null;
    if (state.relationModal) { $('relationModal').hidden = true; state.relationModal = null; }
    renderAll();
    toast(list.length === 1 ? '节点已删除（可撤销）' : ('已删除 ' + list.length + ' 个节点（可撤销）'), '', 1500);
  }

  function confirmDeleteNode(id) {
    return confirmDeleteNodes([id]);
  }

  function duplicateSelectedNodes(ids) {
    if (!guardEdit()) return;
    var wanted = new Set(ids && ids.length ? ids : selectedNodeIdList());
    var sources = (state.doc.nodes || []).filter(function (n) { return wanted.has(n.id); });
    if (!sources.length) { toast('请先选中要复制的节点', '', 1600); return; }
    var now = nowMs();
    var idMap = {};
    var newIds = [];
    var res = commitOp(function (doc) {
      var cur = doc;
      var layout = M.defaultLayout(cur);
      for (var i = 0; i < sources.length; i += 1) {
        var src = sources[i];
        var pos = (layout && layout.nodes && layout.nodes[src.id]) || { x: 0, y: 0 };
        var meta = JSON.parse(JSON.stringify(src.metadata || {}));
        var r = M.addNode(cur, {
          title: (src.title || '（无标题）') + ' 副本',
          type: src.type,
          content: src.content || '',
          contentFormat: src.contentFormat,
          mapParentId: src.mapParentId === undefined ? null : src.mapParentId,
          metadata: meta,
          x: Math.round(pos.x + 36),
          y: Math.round(pos.y + 36)
        }, now);
        if (!r || !r.ok) return r || { ok: false, error: '复制节点失败' };
        cur = r.doc;
        var copyId = cur.nodes[cur.nodes.length - 1].id;
        idMap[src.id] = copyId;
        newIds.push(copyId);
      }
      // Copy resource links as references to the same resource (never duplicate external files).
      var links = (doc.nodeResourceLinks || []).slice();
      for (var li = 0; li < links.length; li += 1) {
        var srcLink = links[li];
        var newLinkNode = idMap[srcLink.nodeId];
        if (!newLinkNode) continue;
        var lr = M.linkResource(cur, {
          nodeId: newLinkNode,
          resourceId: srcLink.resourceId,
          role: srcLink.role || 'source',
          isPrimary: srcLink.isPrimary === true,
          order: srcLink.order
        }, now);
        if (!lr || !lr.ok) return lr || { ok: false, error: '复制资源关联失败' };
        cur = lr.doc;
      }
      // Copy only relations whose both endpoints were among the copied nodes.
      var rels = (doc.relations || []).slice();
      for (var ri = 0; ri < rels.length; ri += 1) {
        var rel = rels[ri];
        if (!idMap[rel.from] || !idMap[rel.to]) continue;
        var rr = M.addRelation(cur, {
          from: idMap[rel.from], to: idMap[rel.to], type: rel.type, layer: rel.layer,
          label: rel.label || '', note: rel.note || '', evidence: rel.evidence || [], style: rel.style || {}, spaceIds: rel.spaceIds || []
        }, now);
        if (!rr || !rr.ok) return rr || { ok: false, error: '复制内部关系失败' };
        cur = rr.doc;
      }
      return { ok: true, doc: cur };
    });
    if (!res) return;
    setSelectedNodes(newIds, newIds[newIds.length - 1]);
    renderAll();
    if (newIds.length) focusNode(newIds[newIds.length - 1]);
    toast('已复制 ' + newIds.length + ' 个节点（副本、资源引用、内部关系；可撤销；未自动保存）', 'ok', 2400);
  }

  async function confirmDeleteResource(id) {
    var res = M.findResource(state.doc, id);
    if (!res) return;
    var count = state.doc.nodeResourceLinks.filter(function (l) { return l.resourceId === id; }).length;
    var managed = res.storage === 'managed';
    var ok = await askConfirm('删除资源「' + (res.title || id) + '」？\n\n· 资源记录及其 ' + count + ' 条节点关联会被移除\n' +
      (managed ? '· 该资源为 managed：托管副本不会立即删除，将进入「待清理的托管文件」，需再明确确认后清理\n· 外部原文件（如有）不会被删除' : '· 该资源为 linked：不会删除任何外部文件') +
      '\n· 此操作可撤销（Ctrl+Z）；但已执行的托管文件清理不可撤销');
    if (!ok) return;
    var r = commitOp(function (d) { return M.deleteResource(d, id, nowMs()); });
    if (r) {
      $('resourceModal').hidden = true;
      renderAll();
      toast(managed ? '资源已删除，托管副本已进入待清理（可撤销）' : '资源已删除（外部文件保留，可撤销）', '', 2200);
    }
  }

  /* ---------------- resource modal ---------------- */
  function updateLocatorVisibility() {
    var kind = $('resKind').value;
    var isFile = isFileKind(kind);
    var showUrl = kind === 'url' || kind === 'onenote-page';
    var showOn = kind === 'onenote-page' || kind === 'onenote-section';
    document.querySelectorAll('#resourceModal [data-loc="url"]').forEach(function (el) { el.hidden = !showUrl; });
    document.querySelectorAll('#resourceModal [data-loc="path"]').forEach(function (el) { el.hidden = !isFile; });
    document.querySelectorAll('#resourceModal [data-loc="onenote"]').forEach(function (el) { el.hidden = !showOn; });
    $('resStorageField').hidden = isFile;
    $('resManagedField').hidden = !isFile;
    var ctx = state.resourceCtx || {};
    var existingManaged = ctx.mode === 'edit' && ctx.existingStorage === 'managed';
    if (isFile) {
      if (existingManaged) {
        $('resManagedCopy').checked = true;
        $('resManagedCopy').disabled = true;
        $('locPath').disabled = true;
        $('btnPickFile').disabled = true;
        $('resManagedHint').textContent = '已托管：路径相对 data/v4/files/；外部原件保留，不随托管副本删除。';
      } else {
        $('resManagedCopy').disabled = state.readonly;
        $('locPath').disabled = state.readonly;
        $('btnPickFile').disabled = state.readonly;
        $('resManagedHint').textContent = $('resManagedCopy').checked
          ? '保存前会把该路径文件复制到 data/v4/files/<资源ID>/，并保存为 managed；原外部文件保留。'
          : '不勾选 = linked（仅引用外部绝对路径）；勾选 = 复制到托管目录并保存为 managed。';
      }
    }
    var hint = '';
    if (kind === 'url') hint = 'locator: { url }（打开时用系统默认浏览器）';
    else if (kind === 'onenote-page') hint = 'locator: { pageId, sectionId, notebookId }，可选 url（手动填写引用；不连接/不写回 OneNote）';
    else if (kind === 'onenote-section') hint = 'locator: { sectionId, notebookId }';
    else if (isFile) hint = existingManaged ? 'locator: { path: 相对托管路径, originalPath? }；托管文件由 data/v4/files/ 管理' : 'locator: { path: 绝对路径 }；可点「选择本地文件…」由本地服务选择，或手动填写；可勾选复制到托管目录';
    $('locatorHint').textContent = hint;
  }

  function openResourceModal(mode, resourceId, opts) {
    var o = opts || {};
    var modal = $('resourceModal');
    var res = mode === 'edit' ? M.findResource(state.doc, resourceId) : null;
    if (mode === 'edit' && !res) { toast('资源不存在', 'error'); return; }
    state.resourceCtx = { mode: mode, resourceId: resourceId || null, presetNodeId: o.nodeId || state.selectedId || null, existingStorage: res ? res.storage : 'linked' };
    $('resourceModalTitle').textContent = mode === 'edit' ? '编辑资源 · ' + resourceId : '新建资源';
    $('resId').value = resourceId || '';
    fillSelect($('resKind'), M.RESOURCE_KINDS.map(function (k) { return { value: k, label: resKindMeta(k).label + ' (' + k + ')' }; }), res ? res.kind : 'url');
    fillSelect($('resLinkRole'), M.LINK_ROLES.map(function (r) { return { value: r, label: roleLabel(r) }; }), 'source');
    var nodeOpts = [{ value: '', label: '（不关联节点，仅保存到资源库）' }].concat(state.doc.nodes.map(function (n) { return { value: n.id, label: n.title + ' · ' + n.id }; }));
    fillSelect($('resLinkNode'), nodeOpts, state.resourceCtx.presetNodeId || '');
    $('resTitle').value = res ? res.title : '';
    $('resStorage').value = res ? res.storage : 'linked';
    $('resManagedCopy').checked = !!(res && res.storage === 'managed');
    $('locUrl').value = res && res.locator && res.locator.url ? res.locator.url : '';
    $('locPath').value = res && res.locator && res.locator.path ? res.locator.path : '';
    $('locPageId').value = res && res.locator && res.locator.pageId ? res.locator.pageId : '';
    $('locSectionId').value = res && res.locator && res.locator.sectionId ? res.locator.sectionId : '';
    $('locNotebookId').value = res && res.locator && res.locator.notebookId ? res.locator.notebookId : '';
    $('resMime').value = res && res.mime ? res.mime : '';
    $('resSize').value = res && res.size !== null && res.size !== undefined ? res.size : '';
    $('resHash').value = res && res.hash ? res.hash : '';
    $('resFilePicker').value = '';
    $('resLinkBox').hidden = mode === 'edit';
    $('btnResDelete').hidden = mode !== 'edit';
    $('btnResSave').disabled = state.readonly;
    $('btnResDelete').disabled = state.readonly;
    modal.querySelectorAll('input, select, textarea').forEach(function (el) { el.disabled = state.readonly; });
    $('btnPickFile').disabled = state.readonly;
    updateLocatorVisibility();
    modal.hidden = false;
  }

  function collectLocator() {
    var kind = $('resKind').value;
    var loc = {};
    if (kind === 'url') {
      loc.url = $('locUrl').value.trim();
    } else if (kind === 'onenote-page') {
      var pid = $('locPageId').value.trim(), sid = $('locSectionId').value.trim(), nid = $('locNotebookId').value.trim(), url = $('locUrl').value.trim();
      if (pid) loc.pageId = pid;
      if (sid) loc.sectionId = sid;
      if (nid) loc.notebookId = nid;
      if (url) loc.url = url;
    } else if (kind === 'onenote-section') {
      var sid2 = $('locSectionId').value.trim(), nid2 = $('locNotebookId').value.trim();
      if (sid2) loc.sectionId = sid2;
      if (nid2) loc.notebookId = nid2;
    } else {
      loc.path = $('locPath').value.trim();
    }
    return loc;
  }

  async function saveResourceModal() {
    if (!guardEdit()) return;
    var ctx = state.resourceCtx;
    if (!ctx) return;
    var kind = $('resKind').value;
    var title = $('resTitle').value.trim() || '未命名资源';
    var isFile = isFileKind(kind);
    var existing = ctx.mode === 'edit' ? M.findResource(state.doc, ctx.resourceId) : null;
    var existingManaged = !!(existing && existing.storage === 'managed');
    var pathVal = $('locPath').value.trim();
    var sizeVal = $('resSize').value.trim();
    var size = sizeVal === '' ? null : Number(sizeVal);
    if (size !== null && (!isFinite(size) || size < 0)) { toast('大小必须是非负数字', 'error'); return; }
    var mime = $('resMime').value.trim() || null;
    var hash = $('resHash').value.trim() || null;
    var storage;
    var locator;
    var extraPatch = {};
    if (isFile) {
      if (existingManaged) {
        storage = 'managed';
        locator = { path: existing.locator.path };
        if (existing.locator.originalPath) locator.originalPath = existing.locator.originalPath;
      } else if ($('resManagedCopy').checked) {
        if (!pathVal) { toast('复制到托管目录需要填写或选择源文件路径', 'error'); return; }
        var targetId = ctx.mode === 'edit' ? ctx.resourceId : M.nextId('res', state.doc.resources.map(function (x) { return x.id; }));
        var copied = await copyToManaged(targetId, pathVal);
        if (!copied) return;
        storage = 'managed';
        locator = { path: copied.relativePath, originalPath: pathVal };
        mime = copied.mime;
        size = copied.size;
        hash = copied.hash;
        extraPatch.meta = Object.assign({}, existing && existing.meta ? existing.meta : {}, { originalName: copied.originalName, managedAt: copied.managedAt });
      } else {
        if (!pathVal) { toast('该类型资源需要填写路径', 'error'); return; }
        storage = 'linked';
        locator = { path: pathVal };
      }
    } else {
      storage = $('resStorage').value;
      locator = collectLocator();
      if (kind === 'url' && !locator.url) { toast('URL 资源需要填写 URL', 'error'); return; }
      if (kind === 'onenote-page' && !locator.pageId && !locator.url) { toast('OneNote 页面引用至少填写 pageId 或 URL', 'error'); return; }
    }
    var patch = { kind: kind, title: title, storage: storage, locator: locator, mime: mime, size: size, hash: hash };
    if (extraPatch.meta) patch.meta = extraPatch.meta;
    if (ctx.mode === 'edit') {
      var r = commitOp(function (d) { return M.updateResource(d, ctx.resourceId, patch, nowMs()); });
      if (r) {
        $('resourceModal').hidden = true;
        toast(storage === 'managed' && !existingManaged ? '已复制到托管目录并更新资源（请保存）' : '资源已更新', 'ok', 1800);
        refreshStatuses();
      }
      return;
    }
    var newId = M.nextId('res', state.doc.resources.map(function (x) { return x.id; }));
    var fns = [function (d) { return M.addResource(d, Object.assign({ id: newId }, patch), nowMs()); }];
    var linkNode = $('resLinkNode').value;
    if (linkNode) {
      var role = $('resLinkRole').value;
      var primary = $('resLinkPrimary').checked;
      fns.push(function (d) { return M.linkResource(d, { nodeId: linkNode, resourceId: newId, role: role, isPrimary: primary }, nowMs()); });
    }
    var res = commitSeq(fns);
    if (res) {
      $('resourceModal').hidden = true;
      toast('资源已创建' + (linkNode ? '并关联到节点' : '') + (storage === 'managed' ? '（已复制到托管目录，请保存）' : ''), 'ok', 1800);
      refreshStatuses();
    }
  }

  /* ---------------- Phase 2: managed copy / relocate / preview / open / cleanup ---------------- */
  async function convertToManaged(resourceId) {
    if (!guardEdit()) return;
    var res = M.findResource(state.doc, resourceId);
    if (!res) return;
    if (res.storage === 'managed') { toast('该资源已经是托管资源', '', 1400); return; }
    var p = res.locator && res.locator.path;
    if (!p) { toast('资源缺少路径，无法复制到托管目录', 'error'); return; }
    var copied = await copyToManaged(resourceId, p);
    if (!copied) return;
    var r = commitOp(function (d) {
      return M.setResourceManaged(d, resourceId, { relativePath: copied.relativePath, originalPath: p, size: copied.size, hash: copied.hash, mime: copied.mime, originalName: copied.originalName, managedAt: copied.managedAt }, nowMs());
    });
    if (r) {
      await save();
      toast('已复制到托管目录并改为 managed（原文件保留）', 'ok', 2400);
      refreshStatuses();
    }
  }

  function openRelocateModal(resourceId) {
    if (state.readonly) { toast('只读模式：不能重新定位保存', 'error'); return; }
    var res = M.findResource(state.doc, resourceId);
    if (!res) return;
    state.relocateCtx = { resourceId: resourceId };
    var managed = res.storage === 'managed';
    $('relocateTitle').textContent = '重新定位资源 · ' + (res.title || res.id);
    $('relocateCurrent').textContent = '当前：' + resKindMeta(res.kind).label + ' · ' + (managed ? '托管（managed）' : '链接（linked）') + ' · ' + locatorSummary(res) + (res.locator && res.locator.originalPath ? ' · 原件：' + res.locator.originalPath : '');
    $('relocatePath').value = '';
    $('relocateToManaged').checked = managed;
    $('relocateManagedRow').hidden = managed;
    $('relocateHint').textContent = managed
      ? '该资源为托管（managed）：选择新文件后将重新复制到 data/v4/files/' + resourceId + '/，保持资源 ID、关联、角色、主资源与标题不变。'
      : '选择或填写新的绝对路径；不勾选则仍为 linked（仅更新 locator.path）；勾选则复制到托管目录并改为 managed（原外部文件保留）。';
    $('relocatePath').disabled = false;
    $('btnRelocatePick').disabled = false;
    $('btnRelocateSave').disabled = false;
    $('relocateModal').hidden = false;
  }

  async function saveRelocateModal() {
    if (!guardEdit()) return;
    var ctx = state.relocateCtx;
    if (!ctx) return;
    var res = M.findResource(state.doc, ctx.resourceId);
    if (!res) { $('relocateModal').hidden = true; return; }
    var newPath = $('relocatePath').value.trim();
    if (!newPath) { toast('请填写或选择新的文件路径', 'error'); return; }
    var toManaged = res.storage === 'managed' || $('relocateToManaged').checked;
    if (toManaged) {
      var copied = await copyToManaged(res.id, newPath);
      if (!copied) return;
      var r = commitOp(function (d) {
        return M.updateResource(d, res.id, {
          storage: 'managed',
          locator: { path: copied.relativePath, originalPath: newPath },
          size: copied.size, mime: copied.mime, hash: copied.hash,
          meta: Object.assign({}, res.meta || {}, { originalName: copied.originalName, managedAt: copied.managedAt })
        }, nowMs());
      });
      if (r) {
        $('relocateModal').hidden = true;
        await save();
        toast('已重新定位（managed）并更新状态', 'ok', 2200);
        refreshStatuses();
      }
    } else {
      var r2 = commitOp(function (d) { return M.updateResource(d, res.id, { locator: { path: newPath } }, nowMs()); });
      if (r2) {
        $('relocateModal').hidden = true;
        await save();
        toast('已重新定位并更新状态', 'ok', 2000);
        refreshStatuses();
      }
    }
  }

  /* ---------------- Phase 5B: text index / content search / thumbnails / PDF reader ---------------- */
  var thumbBusy = {};

  function indexableResources() {
    if (!TI) return [];
    return state.doc.resources.filter(function (r) { return TI.INDEXABLE_KINDS.indexOf(r.kind) >= 0; });
  }

  async function loadTextIndex() {
    if (!TI) return;
    try {
      var resp = await fetch('/api/text-index', { cache: 'no-store' });
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !data.ok) {
        state.textIndex.loaded = true;
        state.textIndex.errors = [data.message || data.error || ('HTTP ' + resp.status)];
        renderIndexPanel();
        return;
      }
      state.textIndex.loaded = true;
      state.textIndex.exists = !!data.exists;
      state.textIndex.corrupted = !!data.corrupted;
      state.textIndex.errors = data.errors || [];
      state.textIndex.index = data.index || null;
      state.textIndex.size = data.size || 0;
      renderIndexPanel();
      renderSearch();
    } catch (e) {
      state.textIndex.loaded = true;
      state.textIndex.errors = ['读取内容索引失败：' + e.message];
      renderIndexPanel();
    }
  }

  function setIndexProgress(done, total, label) {
    state.textIndex.progress = total ? { done: done, total: total, label: label } : null;
    var box = $('indexProgress');
    if (!box) return;
    if (!total) { box.hidden = true; return; }
    box.hidden = false;
    var pct = total ? Math.round((done / total) * 100) : 0;
    $('indexProgressFill').style.width = pct + '%';
    $('indexProgressText').textContent = label || (done + ' / ' + total);
  }

  function renderIndexPanel() {
    var statsEl = $('indexStats');
    var errEl = $('indexErrors');
    if (!statsEl || !TI) return;
    var ti = state.textIndex;
    var resources = indexableResources();
    var stats = TI.indexStats(ti.index);
    var parts = [];
    if (!ti.loaded) parts.push('正在读取索引状态…');
    else if (ti.corrupted) parts.push('索引文件损坏（可重建覆盖）');
    else if (!ti.exists || !ti.index) parts.push('尚无内容索引 · 可索引资源 ' + resources.length + ' 个');
    else {
      var stale = TI.staleResources(ti.index, state.doc.resources, state.resourceStatus);
      parts.push('已索引 ' + stats.resources + ' 个资源（PDF ' + stats.kinds.pdf + ' / TXT ' + stats.kinds.txt + ' / MD ' + stats.kinds.markdown + '）');
      parts.push('页/段 ' + stats.pages + ' · 字符 ' + stats.chars);
      parts.push('缓存 ' + TI.formatBytes(ti.size || stats.sizeBytes) + ' · 更新于 ' + (stats.updatedAt ? new Date(stats.updatedAt).toLocaleString() : '—'));
      if (stale.length) parts.push('待更新 ' + stale.length + ' 个（文件变化/缺失/新增）');
    }
    if (ti.building) parts.push('正在构建索引…');
    statsEl.textContent = parts.join(' · ');
    var ro = state.readonly;
    ['btnIndexUpdate', 'btnIndexRebuild', 'btnIndexClear'].forEach(function (id) {
      var b = $(id); if (b) b.disabled = ro || ti.building;
    });
    var cancelBtn = $('btnIndexCancel');
    if (cancelBtn) cancelBtn.hidden = !ti.building;
    if (errEl) {
      errEl.innerHTML = '';
      var lines = [];
      if (ti.corrupted && ti.errors && ti.errors.length) lines.push('索引损坏：' + ti.errors.slice(0, 2).join('; '));
      if (ti.index && ti.index.resources) {
        Object.keys(ti.index.resources).forEach(function (id) {
          var e = ti.index.resources[id];
          if (!e) return;
          if (e.status === 'error' || e.status === 'missing' || e.status === 'unsupported' || e.status === 'partial' || e.truncated) {
            var label = e.title || id;
            if (e.status === 'missing') lines.push(label + '：文件缺失（未删除资源）');
            else if (e.status === 'error') lines.push(label + '：' + (e.error || '抽取失败'));
            else if (e.status === 'partial' || e.truncated) lines.push(label + '：内容过长，已截断（部分索引）');
            else if (e.status === 'unsupported') lines.push(label + '：不支持索引');
          }
        });
      }
      lines.slice(0, 8).forEach(function (line) {
        var d = document.createElement('div');
        d.className = 'index-error-line';
        d.textContent = line;
        errEl.appendChild(d);
      });
      if (lines.length > 8) {
        var more = document.createElement('div');
        more.className = 'muted';
        more.textContent = '…另有 ' + (lines.length - 8) + ' 条';
        errEl.appendChild(more);
      }
    }
  }

  function pdfItemsToText(items) {
    var out = '';
    (items || []).forEach(function (it) {
      if (!it || typeof it.str !== 'string') return;
      var s = it.str;
      if (s) {
        if (out && !/\s$/.test(out) && !/^\s/.test(s)) {
          var prev = out.charAt(out.length - 1);
          var next = s.charAt(0);
          if (/[A-Za-z0-9]/.test(prev) && /[A-Za-z0-9]/.test(next)) out += ' ';
        }
        out += s;
      }
      if (it.hasEOL) out += '\n';
    });
    return out;
  }

  async function indexOneResource(res, stat) {
    var now = Date.now();
    var baseMeta = {
      kind: res.kind,
      title: res.title || '',
      size: stat && typeof stat.size === 'number' ? stat.size : null,
      mtime: stat && typeof stat.mtime === 'number' ? stat.mtime : null,
      hash: res.hash || null,
      now: now
    };
    if (stat && stat.exists === false) {
      return TI.createEntry(Object.assign({}, baseMeta, { status: 'missing', error: stat.message || '文件缺失', errorCode: 'missing' }));
    }
    if (res.kind === 'txt' || res.kind === 'markdown') {
      var resp = await fetch('/api/resources/preview?id=' + encodeURIComponent(res.id), { cache: 'no-store' });
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !data.ok) {
        var code = data.error || ('http-' + resp.status);
        if (code === 'missing') return TI.createEntry(Object.assign({}, baseMeta, { status: 'missing', error: data.message || '文件缺失', errorCode: 'missing' }));
        return TI.createEntry(Object.assign({}, baseMeta, { status: 'error', error: data.message || code, errorCode: code }));
      }
      var rawText = typeof data.text === 'string' ? data.text : '';
      var text = res.kind === 'markdown' ? TI.stripMarkdown(rawText) : TI.normalizeText(rawText);
      return TI.createEntry(Object.assign({}, baseMeta, {
        text: text,
        truncated: !!data.truncated,
        size: typeof data.size === 'number' ? data.size : baseMeta.size,
        mtime: typeof data.mtime === 'number' ? data.mtime : baseMeta.mtime
      }));
    }
    if (res.kind === 'pdf') {
      var pr = await fetch('/api/resources/pdf?id=' + encodeURIComponent(res.id), { cache: 'no-store' });
      if (!pr.ok) {
        var pd = await pr.json().catch(function () { return {}; });
        var pcode = pd.error || ('http-' + pr.status);
        if (pcode === 'missing') return TI.createEntry(Object.assign({}, baseMeta, { status: 'missing', error: pd.message || '文件缺失', errorCode: 'missing' }));
        return TI.createEntry(Object.assign({}, baseMeta, { status: 'error', error: pd.message || pcode, errorCode: pcode }));
      }
      var buf = await pr.arrayBuffer();
      var lib = await PR.loadPdfJs();
      var task = lib.getDocument({
        data: new Uint8Array(buf),
        isEvalSupported: false,
        disableAutoFetch: true,
        disableStream: true,
        disableRange: true,
        cMapUrl: '/vendor/pdfjs/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: '/vendor/pdfjs/standard_fonts/',
        useSystemFonts: false,
        enableXfa: false,
        verbosity: 0
      });
      var doc;
      try {
        doc = await task.promise;
      } catch (e) {
        var nm = e && e.name;
        if (nm === 'PasswordException') return TI.createEntry(Object.assign({}, baseMeta, { status: 'error', error: 'PDF 已加密，无法抽取文本', errorCode: 'password' }));
        return TI.createEntry(Object.assign({}, baseMeta, { status: 'error', error: 'PDF 损坏或无法解析：' + ((e && e.message) || ''), errorCode: nm === 'InvalidPDFException' ? 'invalid-pdf' : 'parse-failed' }));
      }
      try {
        var pages = [];
        var totalPages = doc.numPages || 0;
        var limit = Math.min(totalPages, TI.MAX_PAGES);
        var truncated = totalPages > limit;
        for (var p = 1; p <= limit; p += 1) {
          if (state.textIndex.cancel) { truncated = true; break; }
          var page = await doc.getPage(p);
          var tc = await page.getTextContent();
          pages.push({ page: p, text: TI.normalizeText(pdfItemsToText(tc.items)) });
        }
        return TI.createEntry(Object.assign({}, baseMeta, { pages: pages, truncated: truncated, now: Date.now() }));
      } finally {
        try { doc.destroy(); } catch (e2) { /* ignore */ }
      }
    }
    return null;
  }

  async function saveTextIndex(index) {
    try {
      var resp = await fetch('/api/text-index', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ index: index })
      });
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !data.ok) {
        if (resp.status === 403) { toast('只读模式：不能写入内容索引', 'error', 2800); return false; }
        toast('保存内容索引失败：' + (data.message || data.error || ('HTTP ' + resp.status)), 'error', 3200);
        return false;
      }
      state.textIndex.exists = true;
      state.textIndex.corrupted = false;
      state.textIndex.errors = [];
      state.textIndex.index = index;
      state.textIndex.size = data.size || 0;
      return true;
    } catch (e) {
      toast('保存内容索引失败：' + e.message, 'error', 3200);
      return false;
    }
  }

  async function buildTextIndex(mode) {
    if (!TI || !PR) { toast('索引模块未加载', 'error'); return; }
    if (state.readonly) { toast('只读模式：不能建立或更新内容索引', 'error', 2800); return; }
    if (state.textIndex.building) { toast('索引正在构建中', '', 1400); return; }
    var ti = state.textIndex;
    ti.building = true;
    ti.cancel = false;
    ti.lastSummary = null;
    await refreshStatuses(false);
    var force = mode === 'rebuild';
    var base = (ti.index && !ti.corrupted) ? JSON.parse(JSON.stringify(ti.index)) : TI.createEmptyIndex();
    if (force) base.resources = {};
    var prune = TI.pruneResources(base, state.doc.resources.map(function (r) { return r.id; }), Date.now());
    base = prune.index;
    var resources = indexableResources();
    var plan = [];
    resources.forEach(function (res) {
      var entry = base.resources[res.id] || null;
      var st = statusOf(res.id);
      var chk = TI.isEntryStale(entry, res, st);
      if (!force && !chk.stale) return;
      plan.push({ res: res, stat: st });
    });
    var total = plan.length;
    var done = 0;
    var skipped = resources.length - total;
    var cancelled = false;
    renderIndexPanel();
    if (!total) {
      ti.building = false;
      setIndexProgress(0, 0, '');
      var changed = prune.removed.length > 0;
      if (changed) {
        var ok0 = await saveTextIndex(base);
        ti.lastSummary = { mode: mode, total: 0, done: 0, skipped: skipped, saved: ok0, removed: prune.removed.length };
      } else {
        ti.lastSummary = { mode: mode, total: 0, done: 0, skipped: skipped, saved: false, removed: 0 };
      }
      renderIndexPanel();
      renderSearch();
      toast(changed ? '已移除失效索引条目' : '索引已是最新（无需更新）', 'ok', 2000);
      return;
    }
    setIndexProgress(0, total, '准备索引 ' + total + ' 个资源…');
    for (var i = 0; i < plan.length; i += 1) {
      if (ti.cancel) { cancelled = true; break; }
      var item = plan[i];
      var res = item.res;
      setIndexProgress(done, total, '正在索引（' + (done + 1) + ' / ' + total + '）：' + (res.title || res.id) + ' · ' + resKindMeta(res.kind).label);
      var entry;
      try {
        entry = await indexOneResource(res, item.stat);
      } catch (e) {
        entry = TI.createEntry({
          kind: res.kind, title: res.title || '', size: item.stat && item.stat.size, mtime: item.stat && item.stat.mtime,
          status: 'error', error: '抽取失败：' + e.message, errorCode: 'extract-failed', now: Date.now()
        });
      }
      if (!entry) continue;
      base = TI.setEntry(base, res.id, entry, Date.now());
      done += 1;
      setIndexProgress(done, total, '已索引 ' + done + ' / ' + total + '：' + (res.title || res.id));
      renderIndexPanel();
    }
    ti.building = false;
    var saved = await saveTextIndex(base);
    setIndexProgress(0, 0, '');
    ti.lastSummary = { mode: mode, total: total, done: done, skipped: skipped, saved: saved, cancelled: cancelled, removed: prune.removed.length };
    renderIndexPanel();
    renderSearch();
    if (saved) {
      toast(cancelled ? ('已取消：已保存 ' + done + ' 个资源的索引') : ('内容索引已更新：' + done + ' 个资源' + (skipped ? '，跳过未变 ' + skipped + ' 个' : '')), 'ok', 2600);
    }
  }

  async function clearTextIndex() {
    if (!TI) return;
    if (state.readonly) { toast('只读模式：不能清空内容索引', 'error', 2400); return; }
    if (state.textIndex.building) { toast('索引正在构建中，请先取消', '', 1600); return; }
    var ok = await askConfirm('清空内容索引缓存？\n\n· 仅删除 data/v4/index/text-index.json\n· 不删除资源、文件或节点，不影响 knowledge.json\n· 清空后需重新「更新索引」才能搜索内容');
    if (!ok) return;
    try {
      var resp = await fetch('/api/text-index/clear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !data.ok) { toast('清空索引失败：' + (data.message || data.error || ('HTTP ' + resp.status)), 'error', 3000); return; }
      state.textIndex.exists = false;
      state.textIndex.corrupted = false;
      state.textIndex.index = null;
      state.textIndex.errors = [];
      state.textIndex.size = 0;
      state.textIndex.lastSummary = null;
      renderIndexPanel();
      renderSearch();
      toast('内容索引已清空', 'ok', 1800);
    } catch (e) { toast('清空索引失败：' + e.message, 'error', 3000); }
  }

  function getPdfReader() {
    if (!state.pdfReader && PR) state.pdfReader = PR.create();
    return state.pdfReader;
  }

  function openPdfReader(resourceId, opts) {
    var o = opts || {};
    var res = M.findResource(state.doc, resourceId);
    if (!res) { toast('资源不存在', 'error'); return null; }
    if (res.kind !== 'pdf') { toast('该资源不是 PDF', 'error'); return null; }
    var reader = getPdfReader();
    if (!reader) { toast('PDF 阅读器模块未加载', 'error'); return null; }
    var thumbRequested = false;
    reader.open({
      resourceId: resourceId,
      title: res.title || res.id,
      page: o.page || 1,
      canOpenSystem: true,
      onSystemOpen: function (id) { openResource(id); },
      onRelocate: function (id) {
        if (state.readonly) toast('只读模式：不能重新定位', 'error', 2200);
        else openRelocateModal(id);
      },
      onPageRendered: function () {
        if (thumbRequested) return;
        thumbRequested = true;
        maybeCacheThumbnail(resourceId, reader);
      },
      onClosed: function () {
        state.thumbNonce += 1;
        renderAll();
      }
    });
    return reader;
  }

  async function maybeCacheThumbnail(resourceId, reader) {
    if (state.readonly || thumbBusy[resourceId]) return;
    thumbBusy[resourceId] = true;
    try {
      var head = await fetch('/api/resources/thumbnail?id=' + encodeURIComponent(resourceId) + '&v=' + state.thumbNonce, { cache: 'no-store' });
      if (head.ok) { thumbBusy[resourceId] = false; return; }
      if (!reader || !reader.getState().open) { thumbBusy[resourceId] = false; return; }
      var t = await reader.makeThumbnailDataUrl(220);
      if (!t) { thumbBusy[resourceId] = false; return; }
      var resp = await fetch('/api/resources/thumbnail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: resourceId, png: t.dataUrl })
      });
      var data = await resp.json().catch(function () { return {}; });
      if (resp.ok && data.ok) {
        state.thumbNonce += 1;
        renderResourceLibrary();
      }
    } catch (e) { /* thumbnail cache is best-effort */ }
    thumbBusy[resourceId] = false;
  }

  async function generateThumbnail(resourceId) {
    if (!PR) return;
    var res = M.findResource(state.doc, resourceId);
    if (!res || res.kind !== 'pdf') return;
    if (state.readonly) { toast('只读模式：不能写入缩略图缓存', 'error', 2400); return; }
    if (thumbBusy[resourceId]) { toast('缩略图生成中…', '', 1200); return; }
    thumbBusy[resourceId] = true;
    var task = null;
    var doc = null;
    try {
      var pr = await fetch('/api/resources/pdf?id=' + encodeURIComponent(resourceId), { cache: 'no-store' });
      if (!pr.ok) {
        var pd = await pr.json().catch(function () { return {}; });
        toast('无法生成缩略图：' + (pd.message || pd.error || ('HTTP ' + pr.status)), 'error', 3000);
        thumbBusy[resourceId] = false;
        return;
      }
      var buf = await pr.arrayBuffer();
      var lib = await PR.loadPdfJs();
      task = lib.getDocument({
        data: new Uint8Array(buf),
        isEvalSupported: false,
        disableAutoFetch: true,
        disableStream: true,
        disableRange: true,
        cMapUrl: '/vendor/pdfjs/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: '/vendor/pdfjs/standard_fonts/',
        useSystemFonts: false,
        enableXfa: false,
        verbosity: 0
      });
      doc = await task.promise;
      var page = await doc.getPage(1);
      var vp1 = page.getViewport({ scale: 1 });
      var viewport = page.getViewport({ scale: 220 / vp1.width });
      var canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      var ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: viewport }).promise;
      var dataUrl = canvas.toDataURL('image/png');
      var resp = await fetch('/api/resources/thumbnail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: resourceId, png: dataUrl })
      });
      var data = await resp.json().catch(function () { return {}; });
      if (resp.ok && data.ok) {
        state.thumbNonce += 1;
        toast('缩略图已生成并缓存', 'ok', 1800);
        renderResourceLibrary();
      } else {
        toast('保存缩略图失败：' + (data.message || data.error || ('HTTP ' + resp.status)), 'error', 3000);
      }
    } catch (e) {
      toast('生成缩略图失败：' + e.message, 'error', 3000);
    } finally {
      if (doc) { try { doc.destroy(); } catch (e2) { /* ignore */ } }
      else if (task) { try { task.destroy(); } catch (e3) { /* ignore */ } }
      thumbBusy[resourceId] = false;
    }
  }

  async function clearThumbnailCache() {
    if (state.readonly) { toast('只读模式：不能清理缩略图缓存', 'error', 2400); return; }
    var ok = await askConfirm('清理缩略图缓存？\n\n· 仅删除 data/v4/cache/thumbnails/ 内的缩略图缓存\n· 不删除 PDF 文件、资源或节点，不影响 knowledge.json\n· 之后可在资源库重新生成');
    if (!ok) return;
    try {
      var resp = await fetch('/api/cache/thumbnails/clear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !data.ok) { toast('清理缩略图失败：' + (data.message || data.error || ('HTTP ' + resp.status)), 'error', 3000); return; }
      state.thumbNonce += 1;
      renderResourceLibrary();
      toast('已清理 ' + (data.removed || 0) + ' 个缩略图缓存文件', 'ok', 2000);
    } catch (e) { toast('清理缩略图失败：' + e.message, 'error', 3000); }
  }

  function closePreview() {
    if (state.previewCtx && state.previewCtx.objectUrl) {
      try { URL.revokeObjectURL(state.previewCtx.objectUrl); } catch (e) { /* ignore */ }
    }
    state.previewCtx = null;
    $('previewModal').hidden = true;
    $('previewBody').innerHTML = '';
  }

  function showPreviewError(message, resourceId, code) {
    var body = $('previewBody');
    body.innerHTML = '';
    var div = document.createElement('div');
    div.className = 'preview-error';
    var text = document.createElement('div');
    text.textContent = message;
    div.appendChild(text);
    if (code === 'missing' && !state.readonly) {
      var btn = document.createElement('button');
      btn.className = 'btn small'; btn.textContent = '重新定位…';
      btn.addEventListener('click', function () { closePreview(); openRelocateModal(resourceId); });
      div.appendChild(btn);
    } else if (code === 'missing' && state.readonly) {
      var note = document.createElement('div');
      note.className = 'muted';
      note.textContent = '只读模式：可查看缺失状态，但不能重新定位保存。';
      div.appendChild(note);
    }
    body.appendChild(div);
  }

  async function openPreview(resourceId, opts) {
    var o = opts || {};
    var res = M.findResource(state.doc, resourceId);
    if (!res) return;
    closePreview();
    var terms = Array.isArray(o.terms) ? o.terms.slice() : [];
    state.previewCtx = { resourceId: resourceId, objectUrl: null, terms: terms };
    $('previewTitle').textContent = '预览 · ' + (res.title || res.id);
    $('previewMeta').textContent = resKindMeta(res.kind).label + ' · ' + (res.storage === 'managed' ? '托管（managed）' : '链接（linked）') + ' · ' + locatorSummary(res);
    $('previewFootNote').textContent = '只读预览 · 仅解析已保存资源';
    $('btnPreviewOpen').hidden = !isOpenable(res.kind);
    $('btnPreviewOpen').onclick = function () { openResource(resourceId); };
    $('btnPreviewRead').hidden = res.kind !== 'pdf';
    $('btnPreviewRead').onclick = function () { var rid = resourceId; closePreview(); openPdfReader(rid); };
    var body = $('previewBody');
    body.innerHTML = '';
    $('previewModal').hidden = false;
    if (!isPreviewable(res.kind)) {
      if (res.kind === 'pdf') {
        var pmsg = document.createElement('div');
        pmsg.className = 'preview-message';
        pmsg.textContent = 'PDF 不内嵌预览；可点击「在应用内阅读」使用本地 PDF.js 离线阅读（不联网、不执行 PDF 脚本），或用系统默认程序打开。';
        body.appendChild(pmsg);
        var pact = document.createElement('div');
        pact.className = 'preview-pdf-actions';
        var pbtn = document.createElement('button');
        pbtn.type = 'button';
        pbtn.className = 'btn small primary';
        pbtn.textContent = '在应用内阅读';
        pbtn.addEventListener('click', function () { var rid = resourceId; closePreview(); openPdfReader(rid); });
        pact.appendChild(pbtn);
        body.appendChild(pact);
        var ctxRef = state.previewCtx;
        fetch('/api/resources/thumbnail?id=' + encodeURIComponent(resourceId) + '&v=' + state.thumbNonce, { cache: 'no-store' }).then(function (r) {
          if (!r.ok) return null;
          return r.blob();
        }).then(function (blob) {
          if (!blob || state.previewCtx !== ctxRef) return;
          var url = URL.createObjectURL(blob);
          ctxRef.objectUrl = url;
          var im = document.createElement('img');
          im.className = 'preview-thumb';
          im.alt = 'PDF 首页缩略图';
          im.src = url;
          body.appendChild(im);
        }).catch(function () { /* no cached thumbnail */ });
        return;
      }
      var msg = document.createElement('div');
      msg.className = 'preview-message';
      msg.textContent = isOpenable(res.kind) ? '该类型不支持内嵌预览，请使用系统默认程序打开。' : '该资源类型（' + resKindMeta(res.kind).label + '）没有本地文件预览，仅作为引用。';
      body.appendChild(msg);
      return;
    }
    var loading = document.createElement('div');
    loading.className = 'preview-loading';
    loading.textContent = '加载中…';
    body.appendChild(loading);
    try {
      var resp = await fetch('/api/resources/preview?id=' + encodeURIComponent(resourceId), { cache: 'no-store' });
      if (!state.previewCtx || state.previewCtx.resourceId !== resourceId) return;
      if (res.kind === 'image') {
        if (!resp.ok) {
          var d = await resp.json().catch(function () { return {}; });
          showPreviewError(d.message || d.error || ('预览失败 HTTP ' + resp.status), resourceId, d.error);
          return;
        }
        var blob = await resp.blob();
        var url = URL.createObjectURL(blob);
        state.previewCtx.objectUrl = url;
        body.innerHTML = '';
        var wrap = document.createElement('div');
        wrap.className = 'preview-image-wrap';
        var img = document.createElement('img');
        img.className = 'preview-image';
        img.alt = res.title || '图片预览';
        img.src = url;
        img.addEventListener('error', function () { showPreviewError('图片解码失败或格式不受支持。', resourceId); });
        wrap.appendChild(img);
        body.appendChild(wrap);
        return;
      }
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !data.ok) {
        showPreviewError(data.message || data.error || ('预览失败 HTTP ' + resp.status), resourceId, data.error);
        return;
      }
      body.innerHTML = '';
      if (data.truncated) {
        var notice = document.createElement('div');
        notice.className = 'preview-notice';
        notice.textContent = '内容超过预览上限（512KB），仅显示前 512KB。';
        body.appendChild(notice);
      }
      if (res.kind === 'markdown') {
        var md = document.createElement('div');
        md.className = 'md-body';
        md.innerHTML = window.V4Preview ? window.V4Preview.renderMarkdownSafe(data.text) : '';
        body.appendChild(md);
        if (terms.length) highlightTermsInElement(md, terms);
      } else {
        var pre = document.createElement('pre');
        pre.className = 'preview-pre';
        pre.textContent = data.text;
        body.appendChild(pre);
        if (terms.length) highlightTermsInElement(pre, terms);
      }
      $('previewMeta').textContent += ' · ' + data.size + ' B';
    } catch (e) {
      if (state.previewCtx && state.previewCtx.resourceId === resourceId) showPreviewError('预览失败：' + e.message, resourceId);
    }
  }

  async function openResource(resourceId) {
    try {
      var resp = await fetch('/api/resources/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: resourceId }) });
      var data = await resp.json().catch(function () { return {}; });
      if (resp.ok && data.ok) {
        toast('已交给系统默认程序打开' + (data.dryRun ? '（dry-run）' : ''), 'ok', 1800);
        return;
      }
      if (data.error === 'missing') {
        toast(data.message || '文件缺失，请重新定位。', 'error', 3000);
        if (!state.readonly) openRelocateModal(resourceId);
        return;
      }
      toast('打开失败：' + (data.message || data.error || ('HTTP ' + resp.status)), 'error', 3200);
    } catch (e) {
      toast('打开失败：' + e.message, 'error', 3200);
    }
  }

  async function confirmCleanup(entryId) {
    if (!guardEdit()) return;
    var pending = Array.isArray(state.doc.pendingCleanup) ? state.doc.pendingCleanup : [];
    var entry = pending.find(function (e) { return e.id === entryId; });
    if (!entry) return;
    var ok = await askConfirm('清理托管文件？\n\n文件：' + entry.relativePath + '\n大小：' + (typeof entry.size === 'number' ? entry.size + ' B' : '未知') + '\n\n· 将永久删除 data/v4/files/ 内的应用托管副本\n· 不影响外部原文件、节点、关联或资源库其他资源\n· 此文件删除操作不可撤销');
    if (!ok) return;
    try {
      var resp = await fetch('/api/cleanup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entryId: entryId, confirm: true }) });
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !data.ok) { toast('清理失败：' + (data.message || data.error || ('HTTP ' + resp.status)), 'error', 3200); return; }
      var r = commitOp(function (d) { return M.removePendingCleanup(d, entryId); });
      if (r) {
        await save();
        toast('托管副本已清理（记录已更新）', 'ok', 2200);
        refreshStatuses();
      }
    } catch (e) { toast('清理失败：' + e.message, 'error', 3200); }
  }

  async function confirmCleanupAll() {
    if (!guardEdit()) return;
    var pending = Array.isArray(state.doc.pendingCleanup) ? state.doc.pendingCleanup : [];
    if (!pending.length) { toast('没有待清理的托管文件', '', 1400); return; }
    var total = pending.reduce(function (s, e) { return s + (typeof e.size === 'number' ? e.size : 0); }, 0);
    var ok = await askConfirm('清理全部待清理托管文件？\n\n共 ' + pending.length + ' 个文件，合计 ' + total + ' B\n\n· 将永久删除 data/v4/files/ 内的这些托管副本\n· 不影响外部原文件、节点或关联\n· 此文件删除操作不可撤销');
    if (!ok) return;
    var ids = pending.map(function (e) { return e.id; });
    try {
      var resp = await fetch('/api/cleanup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entryIds: ids, confirm: true }) });
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !data.ok) { toast('清理失败：' + (data.message || data.error || ('HTTP ' + resp.status)), 'error', 3200); return; }
      var fns = ids.map(function (id) { return function (d) { return M.removePendingCleanup(d, id); }; });
      var r = commitSeq(fns);
      if (r) {
        await save();
        toast('已清理 ' + (data.removedCount || 0) + ' 个托管副本（记录已更新）', 'ok', 2400);
        refreshStatuses();
      }
    } catch (e) { toast('清理失败：' + e.message, 'error', 3200); }
  }

  /* ---------------- drag / pan / zoom ---------------- */
  function onNodePointerDown(e) {
    if (e.pointerType === 'touch' && (state.touch.pinch || state.touch.suppressDrag || state.touch.points.size > 1)) return;
    var card = e.target.closest('.node-card');
    if (!card) return;
    if (e.button !== 0) return;
    if (state.readonly) return;
    if (state.relationPick || state.parentPick) return;
    if (e.target.closest('.collapse-toggle')) return;
    if (e.shiftKey || e.ctrlKey || e.metaKey) return; // modifier-click toggles selection, never starts a drag
    var id = card.dataset.id;
    var selected = selectedNodeIdList();
    if (selected.length > 1 && state.selectedIds && state.selectedIds.has(id)) {
      var cards = [], orig = {};
      selected.forEach(function (sid) {
        var c = state._render.nodeCards ? state._render.nodeCards.get(sid) : null;
        if (!c) c = document.querySelector('.node-card[data-id="' + sid + '"]');
        if (!c) return;
        cards.push(c);
        orig[sid] = nodeCenter(sid);
      });
      if (cards.length > 1) {
        state.drag = { multi: true, ids: selected, cards: cards, orig: orig, startX: e.clientX, startY: e.clientY, moved: false, card: card };
        try { card.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
        if (e.pointerType !== 'touch') e.preventDefault();
        return;
      }
    }
    var pos = nodeCenter(id);
    state.drag = { id: id, card: card, startX: e.clientX, startY: e.clientY, origX: pos.x, origY: pos.y, moved: false, targetId: null };
    try { card.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    if (e.pointerType !== 'touch') e.preventDefault();
  }

  function updateDropTarget(drag, clientX, clientY) {
    var els = document.elementsFromPoint(clientX, clientY);
    var target = null;
    for (var i = 0; i < els.length; i += 1) {
      var c = els[i].closest ? els[i].closest('.node-card') : null;
      if (c && c.dataset.id !== drag.id) { target = c.dataset.id; break; }
    }
    if (target) {
      var node = M.findNode(state.doc, drag.id);
      var valid = target !== drag.id && !M.isDescendant(state.doc, drag.id, target) && node && node.mapParentId !== target;
      if (!valid) target = null;
    }
    document.querySelectorAll('.node-card.drop-target').forEach(function (el) { el.classList.remove('drop-target'); });
    if (target) {
      var tEl = document.querySelector('.node-card[data-id="' + target + '"]');
      if (tEl) tEl.classList.add('drop-target');
    }
    drag.targetId = target;
  }

  function onWindowPointerMove(e) {
    if (e.pointerType === 'touch') {
      if (state.touch.pinch) return;
      if (state.touch.pinchSession && state.touch.singlePan) return;
      if (state.touch.longFired) return;
    }
    if (state.processDrag) {
      var pd = state.processDrag;
      var pdx = (e.clientX - pd.startX) / state.view.zoom;
      var pdy = (e.clientY - pd.startY) / state.view.zoom;
      if (!pd.moved && Math.sqrt(pdx * pdx + pdy * pdy) * state.view.zoom > 4) {
        pd.moved = true;
        pd.card.classList.add('dragging');
      }
      if (pd.moved) {
        pd.card.style.left = (pd.origX + pdx) + 'px';
        pd.card.style.top = (pd.origY + pdy) + 'px';
      }
      return;
    }
    if (state.drag) {
      var d = state.drag;
      var dx = (e.clientX - d.startX) / state.view.zoom;
      var dy = (e.clientY - d.startY) / state.view.zoom;
      if (!d.moved && Math.sqrt(dx * dx + dy * dy) * state.view.zoom > 4) {
        d.moved = true;
        if (d.multi) d.cards.forEach(function (c) { c.classList.add('dragging'); });
        else d.card.classList.add('dragging');
      }
      if (d.moved) {
        if (d.multi) {
          d.ids.forEach(function (sid) {
            var c = state._render.nodeCards ? state._render.nodeCards.get(sid) : null;
            if (!c || !d.orig[sid]) return;
            c.style.left = (d.orig[sid].x + dx) + 'px';
            c.style.top = (d.orig[sid].y + dy) + 'px';
          });
        } else {
          d.card.style.left = (d.origX + dx) + 'px';
          d.card.style.top = (d.origY + dy) + 'px';
          updateDropTarget(d, e.clientX, e.clientY);
        }
      }
      return;
    }
    if (state.marquee) {
      var m = state.marquee;
      var mx = e.clientX - m.startX, my = e.clientY - m.startY;
      if (!m.moved && Math.sqrt(mx * mx + my * my) > 4) m.moved = true;
      if (m.moved) {
        var box = $('marqueeBox');
        var cwRect = $('canvasWrap').getBoundingClientRect();
        var left = Math.min(m.startX, e.clientX) - cwRect.left;
        var top = Math.min(m.startY, e.clientY) - cwRect.top;
        box.style.left = left + 'px';
        box.style.top = top + 'px';
        box.style.width = Math.abs(e.clientX - m.startX) + 'px';
        box.style.height = Math.abs(e.clientY - m.startY) + 'px';
        box.hidden = false;
      }
      return;
    }
    if (state.pan) {
      var p = state.pan;
      var pdx = e.clientX - p.startX, pdy = e.clientY - p.startY;
      if (!p.moved && Math.sqrt(pdx * pdx + pdy * pdy) > 3) p.moved = true;
      if (p.moved) {
        state.view.panX = p.origPanX + pdx;
        state.view.panY = p.origPanY + pdy;
        applyTransform();
      }
    }
  }

  function onWindowPointerUp(e) {
    if (e.pointerType === 'touch') {
      if (state.touch.pinch || state.touch.pinchSession || state.touch.longFired) return;
    }
    if (state.processDrag) {
      var pd = state.processDrag;
      state.processDrag = null;
      try { pd.card.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      pd.card.classList.remove('dragging');
      state.suppressClick = true;
      setTimeout(function () { state.suppressClick = false; }, 60);
      if (!pd.moved) {
        selectProcess(pd.id);
        return;
      }
      var pdx = (e.clientX - pd.startX) / state.view.zoom;
      var pdy = (e.clientY - pd.startY) / state.view.zoom;
      var pnx = Math.round(pd.origX + pdx), pny = Math.round(pd.origY + pdy);
      var pres = commitOp(function (d) { return M.setProcessPosition(d, pd.id, pnx, pny); });
      if (pres) toast('过程位置已更新（仅 layouts[0].processes；可撤销）', 'ok', 1600);
      return;
    }
    if (state.marquee) {
      var m = state.marquee;
      state.marquee = null;
      try { $('canvasWrap').releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      $('marqueeBox').hidden = true;
      state.suppressClick = true;
      setTimeout(function () { state.suppressClick = false; }, 60);
      if (!m.moved) { clearNodeSelection(); renderAll(); return; }
      var x1 = Math.min(m.startX, e.clientX), x2 = Math.max(m.startX, e.clientX);
      var y1 = Math.min(m.startY, e.clientY), y2 = Math.max(m.startY, e.clientY);
      var ids = [];
      document.querySelectorAll('#nodesLayer .node-card').forEach(function (c) {
        var r = c.getBoundingClientRect();
        if (r.left < x2 && r.right > x1 && r.top < y2 && r.bottom > y1) ids.push(c.dataset.id);
      });
      setSelectedNodes(ids, ids.length ? ids[ids.length - 1] : null);
      renderAll();
      if (ids.length) toast('已框选 ' + ids.length + ' 个节点', '', 1200);
      return;
    }
    if (state.drag) {
      var d = state.drag;
      state.drag = null;
      try { d.card.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      if (d.multi) d.cards.forEach(function (c) { c.classList.remove('dragging'); });
      else d.card.classList.remove('dragging');
      document.querySelectorAll('.node-card.drop-target').forEach(function (el) { el.classList.remove('drop-target'); });
      if (!d.moved) return;
      state.suppressClick = true;
      setTimeout(function () { state.suppressClick = false; }, 60);
      if (d.multi) {
        var mdx = (e.clientX - d.startX) / state.view.zoom;
        var mdy = (e.clientY - d.startY) / state.view.zoom;
        var moved = commitOp(function (doc) {
          var cur = doc;
          d.ids.forEach(function (sid) {
            var o = d.orig[sid];
            if (!o) return;
            var r = M.setNodePosition(cur, sid, Math.round(o.x + mdx), Math.round(o.y + mdy));
            if (r && r.ok) cur = r.doc;
          });
          return { ok: true, doc: cur };
        });
        if (moved) toast('已移动 ' + d.ids.length + ' 个节点（仅 2D 位置；可撤销）', 'ok', 1800);
        return;
      }
      if (d.targetId) {
        var res = commitOp(function (doc) { return M.changeParent(doc, d.id, d.targetId, nowMs()); });
        if (res) toast('已改变父节点', 'ok', 1200);
      } else {
        var dx = (e.clientX - d.startX) / state.view.zoom;
        var dy = (e.clientY - d.startY) / state.view.zoom;
        var nx = Math.round(d.origX + dx), ny = Math.round(d.origY + dy);
        commitOp(function (doc) { return M.setNodePosition(doc, d.id, nx, ny); });
      }
      return;
    }
    if (state.pan) {
      var p = state.pan;
      state.pan = null;
      $('canvasWrap').classList.remove('panning');
      if (e.pointerType === 'touch' && p.moved) suppressClicksFor(120);
      if (!p.moved && p.background) {
        clearNodeSelection();
        renderAll();
      }
    }
  }

  function findRelationNearPoint(clientX, clientY, tolerance) {
    var tol = typeof tolerance === 'number' ? tolerance : 12;
    var best = null, bestDist = tol;
    var paths = document.querySelectorAll('#edges path[data-rel-id]');
    for (var i = 0; i < paths.length; i += 1) {
      var p = paths[i];
      var r = p.getBoundingClientRect();
      if (clientX < r.left - tol || clientX > r.right + tol || clientY < r.top - tol || clientY > r.bottom + tol) continue;
      var len = 0;
      try { len = p.getTotalLength(); } catch (_) { len = 0; }
      if (!len) continue;
      var m = p.getScreenCTM();
      if (!m) continue;
      var samples = 24;
      for (var j = 0; j <= samples; j += 1) {
        var pt = p.getPointAtLength(len * j / samples);
        var sx = m.a * pt.x + m.c * pt.y + m.e;
        var sy = m.b * pt.x + m.d * pt.y + m.f;
        var dist = Math.sqrt((sx - clientX) * (sx - clientX) + (sy - clientY) * (sy - clientY));
        if (dist < bestDist) { bestDist = dist; best = p; }
      }
    }
    return best;
  }

  function onCanvasPointerDown(e) {
    if (e.pointerType === 'touch' && (state.touch.pinch || state.touch.suppressDrag || state.touch.points.size > 1)) return;
    if (e.target.closest('.node-card')) return;
    if (e.target.closest('.process-card')) return;
    if (e.target.closest('#contextMenu') || e.target.closest('#emptyState') || e.target.closest('#selectionBar')) return;
    if (state.relationPick) { cancelRelationPick(); return; }
    if (state.parentPick) { cancelParentPick(); return; }
    if (e.target.closest('[data-rel-id]') || e.target.closest('[data-rel-label]')) return;
    if (e.button === 0 && findRelationNearPoint(e.clientX, e.clientY, 12)) return;
    if (e.button !== 0 && e.button !== 1) return;
    if (e.shiftKey && e.button === 0) {
      state.marquee = { startX: e.clientX, startY: e.clientY, moved: false };
      $('marqueeBox').hidden = true;
      try { $('canvasWrap').setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      if (e.pointerType !== 'touch') e.preventDefault();
      return;
    }
    state.pan = {
      startX: e.clientX, startY: e.clientY,
      origPanX: state.view.panX, origPanY: state.view.panY,
      moved: false, background: !e.target.closest('#canvasHint')
    };
    $('canvasWrap').classList.add('panning');
    try { $('canvasWrap').setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    if (e.pointerType !== 'touch') e.preventDefault();
  }

  function onCanvasWheel(e) {
    e.preventDefault();
    var rect = $('canvasWrap').getBoundingClientRect();
    var sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    var oldZoom = state.view.zoom;
    var wx = (sx - state.view.panX) / oldZoom;
    var wy = (sy - state.view.panY) / oldZoom;
    var newZoom = Math.max(0.35, Math.min(2, oldZoom * Math.exp(-e.deltaY * 0.0012)));
    state.view.zoom = newZoom;
    state.view.panX = sx - wx * newZoom;
    state.view.panY = sy - wy * newZoom;
    applyTransform();
  }

  /* ---------------- context menu ---------------- */
  function openContextMenu(id, clientX, clientY) {
    if (state.relationPick) state.relationPick = null;
    if (state.parentPick) state.parentPick = null;
    state.contextNodeId = id;
    if (!(state.selectedIds instanceof Set)) state.selectedIds = new Set();
    if (!state.selectedIds.has(id)) state.selectedIds = new Set([id]);
    state.selectedId = id;
    renderAll();
    var rl = $('cmRelationList');
    if (rl) {
      rl.innerHTML = '';
      var rels = M.relationsOfNode(state.doc, id);
      if (rels.length) {
        var lbl = document.createElement('div');
        lbl.className = 'cm-label';
        lbl.textContent = '编辑已有关系';
        rl.appendChild(lbl);
        rels.slice(0, 8).forEach(function (rel) {
          var otherId = rel.from === id ? rel.to : rel.from;
          var other = M.findNode(state.doc, otherId);
          var b = document.createElement('button');
          b.setAttribute('data-cm', 'editrel');
          b.setAttribute('data-rel-id', rel.id);
          b.textContent = (other ? other.title : otherId) + ' · ' + relMeta(rel.type).label + (rel.label ? '「' + rel.label + '」' : '');
          rl.appendChild(b);
        });
        if (rels.length > 8) {
          var more = document.createElement('div');
          more.className = 'cm-label';
          more.textContent = '还有 ' + (rels.length - 8) + ' 条关系，可在侧栏逻辑关系里编辑';
          rl.appendChild(more);
        }
      }
    }
    var selCount = selectedNodeIdList().length;
    var cm = $('contextMenu');
    var dupBtn = cm.querySelector('[data-cm="duplicate"]');
    var delBtn = cm.querySelector('[data-cm="delete"]');
    var hideBtn = cm.querySelector('[data-cm="hide"]');
    if (dupBtn) dupBtn.textContent = selCount > 1 ? ('复制选中节点（' + selCount + ' 个）') : '复制节点';
    if (delBtn) delBtn.textContent = selCount > 1 ? ('删除选中的节点…（Del）') : '删除节点…（Del）';
    if (hideBtn) hideBtn.textContent = selCount > 1 ? ('隐藏选中的节点') : '在 2D 视图中隐藏';
    var menu = $('contextMenu');
    menu.hidden = false;
    var rect = menu.getBoundingClientRect();
    var x = Math.min(clientX, window.innerWidth - rect.width - 8);
    var y = Math.min(clientY, window.innerHeight - rect.height - 8);
    menu.style.left = Math.max(4, x) + 'px';
    menu.style.top = Math.max(4, y) + 'px';
  }
  function closeContextMenu() { $('contextMenu').hidden = true; state.contextNodeId = null; }

  /* ---------------- relation quick editor ---------------- */
  function showRelationModalError(msg) {
    var el = $('relModalError');
    if (!el) return;
    el.hidden = !msg;
    el.textContent = msg || '';
  }

  function closeRelationModal() {
    var el = $('relationModal');
    if (el) el.hidden = true;
    state.relationModal = null;
    state.selectedRelationId = null;
    showRelationModalError('');
    renderAll();
  }

  function openRelationEditor(relId) {
    var rel = M.findRelation(state.doc, relId);
    if (!rel) { toast('关系不存在（可能已删除）', 'error', 1600); return; }
    var cm = state.relationModal = { relationId: rel.id, fromId: rel.from, toId: rel.to };
    var options = state.doc.nodes.map(function (n) { return { value: n.id, label: (n.title || '（无标题）') + ' · ' + n.id }; });
    fillSelect($('relModalFrom'), options, rel.from);
    fillSelect($('relModalTo'), options, rel.to);
    fillSelect($('relModalType'), M.RELATION_TYPES.map(function (t) { return { value: t, label: relMeta(t).label + ' (' + t + ')' }; }), rel.type);
    $('relModalLabel').value = rel.label || '';
    $('relModalNote').value = rel.note || '';
    $('relationModalTitle').textContent = '编辑关系 · ' + relMeta(rel.type).label;
    $('btnRelModalDelete').hidden = false;
    $('btnRelModalSave').textContent = '保存关系';
    state.selectedRelationId = rel.id;
    var ro = state.readonly;
    ['relModalFrom', 'relModalTo', 'relModalType', 'relModalLabel', 'relModalNote', 'btnRelModalSave', 'btnRelModalDelete'].forEach(function (id) {
      var el = $(id); if (el) el.disabled = ro;
    });
    showRelationModalError('');
    $('relationModal').hidden = false;
    renderAll();
  }

  function openRelationCreate(fromId, toId) {
    if (!guardEdit()) return;
    if (!M.findNode(state.doc, fromId)) { toast('起点节点不存在', 'error', 1600); return; }
    var others = state.doc.nodes.filter(function (n) { return n.id !== fromId; });
    if (!others.length) { toast('至少需要两个节点才能建立关系', 'error', 2200); return; }
    var target = toId && toId !== fromId && M.findNode(state.doc, toId) ? toId : others[0].id;
    state.relationModal = { relationId: null, fromId: fromId, toId: target };
    var options = state.doc.nodes.map(function (n) { return { value: n.id, label: (n.title || '（无标题）') + ' · ' + n.id }; });
    fillSelect($('relModalFrom'), options, fromId);
    fillSelect($('relModalTo'), options, target);
    fillSelect($('relModalType'), M.RELATION_TYPES.map(function (t) { return { value: t, label: relMeta(t).label + ' (' + t + ')' }; }), 'supports');
    $('relModalLabel').value = '';
    $('relModalNote').value = '';
    $('relationModalTitle').textContent = '添加关系';
    $('btnRelModalDelete').hidden = true;
    $('btnRelModalSave').textContent = '添加关系';
    state.selectedRelationId = null;
    var ro = state.readonly;
    ['relModalFrom', 'relModalTo', 'relModalType', 'relModalLabel', 'relModalNote', 'btnRelModalSave'].forEach(function (id) {
      var el = $(id); if (el) el.disabled = ro;
    });
    showRelationModalError('');
    $('relationModal').hidden = false;
    renderAll();
  }

  function cancelRelationPick(silent) {
    if (!state.relationPick) return;
    state.relationPick = null;
    renderAll();
    if (!silent) toast('已取消添加关系', '', 1200);
  }

  function startRelationPick(fromId) {
    if (!guardEdit()) return;
    if (!M.findNode(state.doc, fromId)) { toast('起点节点不存在', 'error', 1600); return; }
    if (state.doc.nodes.length < 2) { toast('至少需要两个节点才能建立关系', 'error', 2200); return; }
    state.relationPick = { fromId: fromId };
    state.relationModal = null;
    state.selectedRelationId = null;
    setSelectedNodes([fromId], fromId);
    renderAll();
    toast('已选择起点「' + ((M.findNode(state.doc, fromId) || {}).title || fromId) + '」：点击另一个节点作为终点；Esc 取消', 'ok', 3200);
  }

  function completeRelationPick(toId) {
    var pick = state.relationPick;
    if (!pick) return;
    if (!toId || !M.findNode(state.doc, toId)) { cancelRelationPick(); return; }
    if (toId === pick.fromId) { toast('请选择另一个节点作为终点（不能连到自己）', '', 1800); return; }
    var fromId = pick.fromId;
    state.relationPick = null;
    renderAll();
    openRelationCreate(fromId, toId);
  }

  function cancelParentPick(silent) {
    if (!state.parentPick) return;
    state.parentPick = null;
    renderAll();
    if (!silent) toast('已取消改父级', '', 1200);
  }

  function startParentPick(fromId) {
    if (!guardEdit()) return;
    var node = M.findNode(state.doc, fromId);
    if (!node) { toast('节点不存在', 'error', 1600); return; }
    state.parentPick = { fromId: fromId };
    state.relationPick = null;
    state.relationModal = null;
    state.selectedRelationId = null;
    setSelectedNodes([fromId], fromId);
    renderAll();
    var old = node.mapParentId ? (M.findNode(state.doc, node.mapParentId) || {}).title : '顶层（无父级）';
    toast('改父级：「' + (node.title || fromId) + '」当前在「' + old + '」下；点击另一个节点作为新父级；Esc/空白取消', 'ok', 3600);
  }

  function completeParentPick(toId) {
    var pick = state.parentPick;
    if (!pick) return;
    var node = M.findNode(state.doc, pick.fromId);
    var target = M.findNode(state.doc, toId);
    if (!node) { cancelParentPick(true); return; }
    if (!target) { cancelParentPick(); return; }
    if (toId === pick.fromId) { toast('不能把节点设为自己的父级', '', 1800); return; }
    if (M.isDescendant(state.doc, pick.fromId, toId)) { toast('不能把节点移动到自己的子孙节点下（会形成循环）', 'error', 2400); return; }
    if (node.mapParentId === toId) { toast('它已经在这个父节点下了', '', 1600); state.parentPick = null; renderAll(); return; }
    var res = commitOp(function (d) { return M.changeParent(d, pick.fromId, toId, nowMs()); });
    if (!res) return;
    state.parentPick = null;
    renderAll();
    toast('父级已改为「' + (target.title || toId) + '」（可撤销；未自动保存）', 'ok', 2000);
  }

  function moveNodeToTop(id) {
    if (!guardEdit()) return;
    var node = M.findNode(state.doc, id);
    if (!node) return;
    if (node.mapParentId === null || node.mapParentId === undefined) { toast('它已经是顶层节点', '', 1400); return; }
    var res = commitOp(function (d) { return M.changeParent(d, id, null, nowMs()); });
    if (!res) return;
    state.parentPick = null;
    renderAll();
    toast('已移到顶层（无父节点；可撤销；未自动保存）', 'ok', 2000);
  }

  function saveRelationModal() {
    if (!guardEdit()) return;
    var cm = state.relationModal;
    if (!cm) return;
    var from = $('relModalFrom').value, to = $('relModalTo').value;
    var type = $('relModalType').value, label = $('relModalLabel').value, note = $('relModalNote').value;
    if (!from || !to) { showRelationModalError('请选择起点和终点节点'); return; }
    if (from === to) { showRelationModalError('关系不能连接到同一个节点'); return; }
    var res, relId = cm.relationId;
    if (relId) {
      res = commitOp(function (d) { return M.updateRelation(d, relId, { from: from, to: to, type: type, label: label, note: note }, nowMs()); });
    } else {
      var beforeIds = new Set((state.doc.relations || []).map(function (r) { return r.id; }));
      res = commitOp(function (d) { return M.addRelation(d, { from: from, to: to, type: type, label: label, note: note }, nowMs()); });
      if (res) {
        var added = (res.doc.relations || []).find(function (r) { return !beforeIds.has(r.id); });
        if (added) relId = added.id;
      }
    }
    if (!res) return;
    $('relationModal').hidden = true;
    state.relationModal = null;
    state.selectedRelationId = relId || null;
    showRelationModalError('');
    renderAll();
    toast(cm.relationId ? '关系已更新（可撤销）' : '关系已添加（可撤销；未自动保存）', 'ok', 1900);
  }

  async function deleteRelationFromModal() {
    if (!guardEdit()) return;
    var cm = state.relationModal;
    if (!cm || !cm.relationId) return;
    var rel = M.findRelation(state.doc, cm.relationId);
    if (!rel) { closeRelationModal(); return; }
    var ok = await askConfirm('删除这条关系？\n\n· 只删除逻辑关系，不改节点、父子、资源\n· 可撤销（Ctrl+Z）');
    if (!ok) return;
    var res = commitOp(function (d) { return M.deleteRelation(d, cm.relationId); });
    if (!res) return;
    $('relationModal').hidden = true;
    state.relationModal = null;
    state.selectedRelationId = null;
    renderAll();
    toast('关系已删除（可撤销）', '', 1400);
  }

  /* ---------------- event wiring ---------------- */
  function wireEvents() {
    // toolbar
    var sidebarTabButtons = document.querySelectorAll('#sidebarTabs [data-sidebar-tab]');
    Array.prototype.forEach.call(sidebarTabButtons, function (btn) {
      btn.addEventListener('click', function () { setSidebarTab(btn.getAttribute('data-sidebar-tab')); });
    });
    $('btnNewRoot').addEventListener('click', addRoot);
    $('btnEmptyNewRoot').addEventListener('click', addRoot);
    $('btnNewChild').addEventListener('click', addChild);
    $('btnAddChild').addEventListener('click', addChild);
    $('btnNewSibling').addEventListener('click', addSibling);
    $('btnAddSibling').addEventListener('click', addSibling);
    $('btnUndo').addEventListener('click', undo);
    $('btnRedo').addEventListener('click', redo);
    $('btnSave').addEventListener('click', save);
    $('btnFit').addEventListener('click', function () {
      if (state.viewMode === '3d') {
        if (state.view3d.controller) state.view3d.controller.fit();
      } else {
        fitView();
      }
    });

    // Phase 3: 2D / 3D view toggle
    $('btnView2D').addEventListener('click', function () { switchView('2d'); });
    $('btnView3D').addEventListener('click', function () { switchView('3d'); });

    // Phase 3: 3D filters (view-only state, never written to doc)
    $('sp3ShowHidden').addEventListener('change', function () {
      state.view3d.showHidden = this.checked;
      renderSpatial3D();
    });
    $('sp3ShowStructure').addEventListener('change', function () {
      state.view3d.showStructure = this.checked;
      renderSpatial3D();
    });
    $('sp3ShowRelations').addEventListener('change', function () {
      state.view3d.showRelations = this.checked;
      syncRelationFilterControls();
      onRelationFilterChanged('3d');
    });
    $('sp3Labels').addEventListener('change', function () {
      state.view3d.labelsEnabled = this.checked;
      renderSpatial3D();
    });
    $('sp3ShowSections').addEventListener('change', function () {
      state.view3d.showSections = this.checked;
      renderSpatial3D();
    });
    if ($('sp3ShowProcesses')) $('sp3ShowProcesses').addEventListener('change', function () {
      state.view3d.showProcesses = this.checked;
      renderSpatial3D();
    });
    $('sp3Depth').addEventListener('change', function () {
      state.view3d.neighborDepth = this.value === 'all' ? 'all' : Number(this.value);
      renderSpatial3D();
      if (state.workspace.open) renderSectionWorkspace();
    });

    // Phase 4: Research Sections (modal, panel, workspace)
    if ($('btnSecNew')) $('btnSecNew').addEventListener('click', function () { openSectionModal('new', null); });
    if ($('btnSecSave')) $('btnSecSave').addEventListener('click', saveSectionModal);
    if ($('btnSecDelete')) $('btnSecDelete').addEventListener('click', function () {
      if (state.sectionModal && state.sectionModal.sectionId) confirmDeleteSection(state.sectionModal.sectionId);
    });
    if ($('btnSecNormalize')) $('btnSecNormalize').addEventListener('click', normalizePlaneInputs);
    if ($('secPlanePreset')) $('secPlanePreset').addEventListener('change', function () { applyPlanePreset(this.value); });
    if ($('secPinnedSearch')) $('secPinnedSearch').addEventListener('input', renderSectionPinnedList);
    if ($('sp3NodeSections')) $('sp3NodeSections').addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn || btn.disabled) return;
      // node section buttons are bound directly in renderNodeSectionPanel
    });
    if ($('btnWsBack')) $('btnWsBack').addEventListener('click', closeSectionWorkspace);
    if ($('btnWsFit')) $('btnWsFit').addEventListener('click', workspaceFit);
    if ($('wsSectionSelect')) $('wsSectionSelect').addEventListener('change', function () { switchWorkspaceSection(this.value); });
    if ($('wsHideHidden')) $('wsHideHidden').addEventListener('change', function () {
      state.workspace.hideHiddenMembers = this.checked;
      renderAll();
    });
    if ($('wsIncludeStructure')) $('wsIncludeStructure').addEventListener('change', function () {
      state.workspace.includeStructure = this.checked;
      renderAll();
    });
    if ($('wsDepth')) $('wsDepth').addEventListener('change', function () {
      state.view3d.neighborDepth = this.value === 'all' ? 'all' : Number(this.value);
      if ($('sp3Depth')) $('sp3Depth').value = String(state.view3d.neighborDepth);
      renderAll();
      renderSpatial3D();
    });
    if ($('btnWsSearch')) $('btnWsSearch').addEventListener('click', workspaceLocate);
    if ($('wsSearch')) $('wsSearch').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); workspaceLocate(); } });
    if ($('wsPortInfo')) $('wsPortInfo').addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-ws-locate]');
      if (!btn) return;
      locateWorkspaceTarget(btn.getAttribute('data-ws-locate'));
    });
    if ($('wsCanvas')) {
      $('wsCanvas').addEventListener('pointerdown', workspaceHandlePointerDown);
      $('wsCanvas').addEventListener('pointermove', workspaceHandlePointerMove);
      $('wsCanvas').addEventListener('pointerup', workspaceHandlePointerUp);
      $('wsCanvas').addEventListener('pointercancel', function () { state.workspace.drag = null; });
      $('wsCanvas').addEventListener('wheel', workspaceHandleWheel, { passive: false });
      $('wsCanvas').addEventListener('contextmenu', function (e) { e.preventDefault(); });
    }
    window.addEventListener('resize', function () { if (state.workspace.open) renderSectionWorkspace(); });

    // Phase 5E: multi SpatialMap selector / management
    if ($('mapSelect')) $('mapSelect').addEventListener('change', function () { setActiveMap(String(this.value || '')); });
    if ($('sp3QuickMap')) $('sp3QuickMap').addEventListener('change', function () { setActiveMap(String(this.value || '')); });
    if ($('btnQuickMapManage')) $('btnQuickMapManage').addEventListener('click', function () {
      var blk = $('mapBlock');
      if (blk && blk.scrollIntoView) blk.scrollIntoView({ block: 'center', behavior: 'smooth' });
      if ($('mapSelect')) { try { $('mapSelect').focus(); } catch (e) { /* ignore */ } }
    });
    if ($('btnMapNew')) $('btnMapNew').addEventListener('click', function () { openMapModal('new'); });
    if ($('btnMapRename')) $('btnMapRename').addEventListener('click', function () { openMapModal('rename'); });
    if ($('btnMapDuplicate')) $('btnMapDuplicate').addEventListener('click', function () { openMapModal('duplicate'); });
    if ($('btnMapDelete')) $('btnMapDelete').addEventListener('click', confirmDeleteActiveMap);
    if ($('btnMapSave')) $('btnMapSave').addEventListener('click', saveMapModal);
    if ($('mapNameInput')) $('mapNameInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); saveMapModal(); }
    });
    if ($('btnMapEmptyInit')) $('btnMapEmptyInit').addEventListener('click', function () {
      if (!guardEdit()) return;
      var opts = buildLayoutOptions();
      if (!opts) return;
      var res = SL.initializeLayout(state.doc, opts);
      if (!res.ok) { toast('初始化布局失败：' + res.error, 'error', 3600); return; }
      if (!res.changedIds.length) { toast('当前空间没有未放置节点', '', 2200); return; }
      var msg = '初始化当前空间完成：放置 ' + res.changedIds.length + ' 个节点（仅 3D 位置；需保存）';
      if (SG && Array.isArray(res.sectionImpact) && res.sectionImpact.length) {
        var si = SG.summarizeSectionImpact(res.sectionImpact);
        msg += ' · 截面影响：' + si.changedSectionCount + ' 截面';
      }
      applyEngineResult(res, msg);
    });
    if ($('btnMapEmptySwitch')) $('btnMapEmptySwitch').addEventListener('click', function () {
      var maps = state.doc.spatialMaps || [];
      var cur = activeMapId();
      var other = maps.find(function (m) { return m.id !== cur && SS && SS.stats(state.doc, { mapId: m.id }).placed > 0; }) || maps.find(function (m) { return m.id !== cur; });
      if (other) setActiveMap(other.id);
      else toast('没有其它空间可切换', '', 1800);
    });
    if ($('secMapId')) $('secMapId').addEventListener('change', function () {
      if (!state.sectionModal) return;
      state.sectionModal.mapId = String(this.value || '');
      renderSectionPinnedList();
    });

    // Phase 3: layout actions
    $('btnSp3Init').addEventListener('click', function () {
      if (!guardEdit()) return;
      var opts = buildLayoutOptions();
      if (!opts) return;
      var res = SL.initializeLayout(state.doc, opts);
      if (!res.ok) { toast('初始化布局失败：' + res.error, 'error', 3600); return; }
      if (!res.changedIds.length) { toast('没有未放置节点（初始化只处理缺失/unplaced 节点，不移动已有坐标）', '', 2400); return; }
      var initMsg = '初始化完成：放置 ' + res.changedIds.length + ' 个节点（仅 3D 位置；需保存）';
      if (SG && Array.isArray(res.sectionImpact) && res.sectionImpact.length) {
        var si = SG.summarizeSectionImpact(res.sectionImpact);
        var memberChanges = si.addedGeometricCount + si.removedGeometricCount + si.addedAssociatedCount + si.removedAssociatedCount;
        initMsg += ' · 截面影响：' + si.changedSectionCount + ' 截面 / ' + memberChanges + ' 成员 / ' + si.intersectionChangeCount + ' 交点（可撤销）';
      }
      applyEngineResult(res, initMsg);
    });
    $('btnSp3LocalPreview').addEventListener('click', function () {
      if (!state.selectedId) { toast('请先选中一个节点作为局部优化种子', 'error', 2200); return; }
      var opts = buildLayoutOptions();
      if (!opts) return;
      var hops = Number($('sp3LocalHops').value) || 1;
      var res = SL.previewLocalOptimize(state.doc, { seedNodeIds: [state.selectedId], hops: hops, options: opts, mapId: opts.mapId });
      if (!res.ok) { toast('局部优化预览失败：' + res.error, 'error', 3600); return; }
      openLayoutPreview(res);
    });
    $('btnSp3GlobalPreview').addEventListener('click', function () {
      var opts = buildLayoutOptions();
      if (!opts) return;
      var res = SL.previewGlobalOptimize(state.doc, opts);
      if (!res.ok) { toast('全局优化预览失败：' + res.error, 'error', 3600); return; }
      openLayoutPreview(res);
    });

    // Phase 3: manual 3D position / lock / mode
    $('btnSp3Apply').addEventListener('click', function () {
      if (!guardEdit()) return;
      var id = state.selectedId;
      if (!id || !M.findNode(state.doc, id)) { toast('请先选中节点', 'error', 1800); return; }
      var raw = [$('sp3X').value, $('sp3Y').value, $('sp3Z').value];
      if (raw.some(function (v) { return String(v).trim() === ''; })) { toast('请填写完整的 X / Y / Z 坐标', 'error', 2200); return; }
      var xyz = raw.map(Number);
      if (xyz.some(function (v) { return !isFinite(v); })) { toast('X / Y / Z 必须是有限数字', 'error', 2200); return; }
      var res = commitOp(function (d) {
        return M.setSpatialPosition(d, id, { x: xyz[0], y: xyz[1], z: xyz[2] }, { mapId: activeMapId() }, nowMs());
      });
      if (res) toast('3D 位置已更新（mode=manual）；需保存', 'ok', 2200);
    });
    $('btnSp3Lock').addEventListener('click', function () { toggleSelectedLock(); });

    // Phase 5A: 3D direct-edit toolbar / constraint / snap / angle snap / lock / focus
    Array.prototype.slice.call(document.querySelectorAll('#editToolbar button[data-edit-tool]')).forEach(function (btn) {
      btn.addEventListener('click', function () {
        setEditTool(btn.getAttribute('data-edit-tool'));
      });
    });
    if ($('editConstraint')) $('editConstraint').addEventListener('change', function () { setEditConstraint(this.value); });
    if ($('editSnap')) $('editSnap').addEventListener('change', function () { setEditSnap(this.value); });
    if ($('editAngleSnap')) $('editAngleSnap').addEventListener('change', function () { setEditAngleSnap(this.value); });
    if ($('btnEditLock')) $('btnEditLock').addEventListener('click', function () { toggleSelectedLock(); });
    if ($('btnEditFocus')) $('btnEditFocus').addEventListener('click', function () { focusSelected3d(); });
    $('btnSp3ModeAuto').addEventListener('click', function () {
      if (!guardEdit()) return;
      var id = state.selectedId;
      if (!id || !M.findNode(state.doc, id)) { toast('请先选中节点', 'error', 1800); return; }
      var res = commitOp(function (d) { return M.setSpatialMode(d, id, 'auto', nowMs(), activeMapId()); });
      if (res) toast('已改为 auto：可被自动布局移动（需保存）', 'ok', 2200);
    });
    $('btnLayoutConfirm').addEventListener('click', confirmLayoutPreview);
    $('btnReload').addEventListener('click', async function () {
      if (state.dirty && !state.readonly) {
        var ok = await askConfirm('有未保存的修改，重新加载会丢弃这些修改。继续？');
        if (!ok) return;
      }
      await load();
      toast('已从服务器重新加载', 'ok', 1200);
    });
    $('btnConflictReload').addEventListener('click', async function () {
      await load();
      toast('已重新加载服务器数据', 'ok', 1400);
    });
    $('btnLoadRetry').addEventListener('click', load);
    $('btnHidden').addEventListener('click', function () { renderHiddenList(); openModal('hiddenModal'); });
    $('btnResources').addEventListener('click', function () { openModal('resourceLibraryModal'); renderResourceLibrary(); });
    if ($('btnOneNote')) $('btnOneNote').addEventListener('click', openOnenotePanel);
    $('btnHelp').addEventListener('click', function () { openModal('helpModal'); });

    // Phase 5D: processes + performance mode (view-only)
    if ($('btnProcesses')) $('btnProcesses').addEventListener('click', function () {
      var panel = $('processPanel');
      state.sidebarTab = 'process';
      renderAll();
      if (panel && panel.scrollIntoView) { try { panel.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { /* ignore */ } }
      renderProcessPanel();
    });
    if ($('btnProcNew')) $('btnProcNew').addEventListener('click', function () { openProcessModal('new', null); });
    if ($('btnProcEdit')) $('btnProcEdit').addEventListener('click', function () {
      var sel = selectedProcess();
      if (!sel) { toast('请先在过程列表中选择一个过程', '', 1600); return; }
      openProcessModal('edit', sel.id);
    });
    if ($('btnProcDelete')) $('btnProcDelete').addEventListener('click', function () {
      var sel = selectedProcess();
      if (!sel) { toast('请先在过程列表中选择一个过程', '', 1600); return; }
      confirmDeleteProcess(sel.id);
    });
    if ($('procShow')) $('procShow').addEventListener('change', function () { state.processes.show = this.checked; renderAll(); });
    if ($('procShowLinks')) $('procShowLinks').addEventListener('change', function () { state.processes.showLinks = this.checked; renderAll(); });
    if ($('procList')) $('procList').addEventListener('click', function (e) {
      var item = e.target.closest('.proc-item');
      if (!item) return;
      selectProcess(item.getAttribute('data-proc-id'));
    });
    if ($('procDetail')) $('procDetail').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-proc-jump-node]');
      if (!btn) return;
      jumpToProcessPort(btn.getAttribute('data-proc-jump-node'));
    });
    if ($('processLayer')) {
      $('processLayer').addEventListener('click', function (e) {
        if (state.suppressClick) return;
        var card = e.target.closest('.process-card');
        if (card) selectProcess(card.dataset.id);
      });
      $('processLayer').addEventListener('dblclick', function (e) {
        var card = e.target.closest('.process-card');
        if (card && !state.readonly) openProcessModal('edit', card.dataset.id);
      });
      $('processLayer').addEventListener('pointerdown', onProcessPointerDown);
    }
    if ($('btnProcSave')) $('btnProcSave').addEventListener('click', saveProcessModal);
    if ($('btnProcDeleteInModal')) $('btnProcDeleteInModal').addEventListener('click', function () {
      if (state.processes.modal && state.processes.modal.processId) confirmDeleteProcess(state.processes.modal.processId);
    });
    if ($('procPortSearch')) $('procPortSearch').addEventListener('input', function () {
      if (state.processes.modal) { state.processes.modal.search = this.value; renderProcessModalPicker(); }
    });
    if ($('btnProcAddInput')) $('btnProcAddInput').addEventListener('click', function () { addProcessPort('inputs'); });
    if ($('btnProcAddOutput')) $('btnProcAddOutput').addEventListener('click', function () { addProcessPort('outputs'); });
    if ($('processModal')) {
      $('processModal').addEventListener('click', function (e) {
        var btn = e.target.closest('[data-proc-port-action]');
        if (btn) { onProcessModalPortAction(btn); return; }
      });
      $('processModal').addEventListener('input', function (e) {
        var inp = e.target.closest('[data-proc-role]');
        if (!inp || !state.processes.modal) return;
        var parts = inp.getAttribute('data-proc-role').split(':');
        var arr = state.processes.modal.draft[parts[0]];
        var idx = Number(parts[1]);
        if (arr && arr[idx]) arr[idx].role = inp.value;
      });
      $('processModal').addEventListener('mousedown', function (e) { if (e.target === $('processModal')) closeProcessModal(); });
    }
    if ($('perfMode')) $('perfMode').addEventListener('change', function () {
      state.perf.preference = this.value === 'full' || this.value === 'compact' ? this.value : 'auto';
      renderAll();
      toast('渲染模式：' + (state.perf.effective === 'compact' ? '性能（精简）' : '详细（完整）') + '（仅视图状态，不写数据）', '', 1800);
    });
    initRelationFilterPanel();
    initPathPanelEvents();
    initOnenotePanelEvents();
    $('btnShowAllHidden').addEventListener('click', function () {
      var res = commitOp(function (d) { return M.showAllHidden(d); });
      if (res) { renderHiddenList(); toast('已恢复全部隐藏节点', 'ok', 1200); }
    });

    // detail fields
    $('nodeTitle').addEventListener('change', function () {
      if (!state.selectedId) return;
      var v = $('nodeTitle').value;
      commitOp(function (d) { return M.updateNode(d, state.selectedId, { title: v }, nowMs()); });
    });
    $('nodeTitle').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('nodeTitle').blur(); } });
    $('nodeContent').addEventListener('change', function () {
      if (!state.selectedId) return;
      var v = $('nodeContent').value;
      commitOp(function (d) { return M.updateNode(d, state.selectedId, { content: v }, nowMs()); });
    });
    $('nodeType').addEventListener('change', function () {
      if (!state.selectedId) return;
      var v = $('nodeType').value;
      commitOp(function (d) { return M.updateNode(d, state.selectedId, { type: v }, nowMs()); });
    });
    $('nodeContentFormat').addEventListener('change', function () {
      if (!state.selectedId) return;
      var v = $('nodeContentFormat').value;
      commitOp(function (d) { return M.updateNode(d, state.selectedId, { contentFormat: v }, nowMs()); });
    });
    $('parentSelect').addEventListener('change', function () {
      if (!state.selectedId) return;
      var v = $('parentSelect').value || null;
      commitOp(function (d) { return M.changeParent(d, state.selectedId, v, nowMs()); });
    });
    $('btnMoveUp').addEventListener('click', function () {
      if (!state.selectedId) return;
      commitOp(function (d) { return M.moveNodeOrder(d, state.selectedId, -1, nowMs()); });
    });
    $('btnMoveDown').addEventListener('click', function () {
      if (!state.selectedId) return;
      commitOp(function (d) { return M.moveNodeOrder(d, state.selectedId, 1, nowMs()); });
    });
    $('btnColorReset').addEventListener('click', function () {
      if (!state.selectedId) return;
      commitOp(function (d) { return M.setNodeColor(d, state.selectedId, null, nowMs()); });
    });
    $('btnEmphasis').addEventListener('click', function () {
      if (!state.selectedId) return;
      var node = M.findNode(state.doc, state.selectedId);
      var next = !(node && node.metadata && node.metadata.emphasis);
      commitOp(function (d) { return M.setEmphasis(d, state.selectedId, next, nowMs()); });
    });
    $('btnHideNode').addEventListener('click', function () {
      if (!state.selectedId) return;
      var id = state.selectedId;
      var res = commitOp(function (d) { return M.hideNodes(d, [id]); });
      if (res) { state.selectedId = null; renderAll(); toast('已在 2D 视图中隐藏（可在「隐藏节点」恢复）', '', 1800); }
    });
    $('btnDeleteNode').addEventListener('click', function () { if (state.selectedId) confirmDeleteNode(state.selectedId); });

    // relations add
    $('btnAddRelation').addEventListener('click', function () {
      if (!state.selectedId) return;
      var to = $('relTo').value;
      if (!to) { toast('请选择目标节点', 'error'); return; }
      var res = commitOp(function (d) {
        return M.addRelation(d, { from: state.selectedId, to: to, type: $('relType').value, label: $('relLabel').value.trim(), note: $('relNote').value.trim() }, nowMs());
      });
      if (res) { $('relLabel').value = ''; $('relNote').value = ''; toast('关系已添加', 'ok', 1200); }
    });

    // links
    $('btnLinkExisting').addEventListener('click', function () {
      if (!state.selectedId) return;
      var rid = $('linkResourceSelect').value;
      if (!rid) { toast('没有可关联的资源', 'error'); return; }
      var res = commitOp(function (d) {
        return M.linkResource(d, { nodeId: state.selectedId, resourceId: rid, role: $('linkRoleSelect').value, isPrimary: $('linkPrimary').checked }, nowMs());
      });
      if (res) { $('linkPrimary').checked = false; toast('已关联资源', 'ok', 1200); }
    });
    $('btnNewResource').addEventListener('click', function () { openResourceModal('new', null, { nodeId: state.selectedId }); });
    $('btnNewResourceFromLib').addEventListener('click', function () { openResourceModal('new', null, { nodeId: null }); });

    // resource modal
    $('resKind').addEventListener('change', updateLocatorVisibility);
    $('resManagedCopy').addEventListener('change', updateLocatorVisibility);
    $('btnPickFile').addEventListener('click', async function () {
      if (state.readonly) { toast('只读模式：不能选择/修改文件路径', 'error'); return; }
      var picked = await pickLocalFile();
      if (!picked) return;
      $('locPath').value = picked.path || '';
      if (!$('resTitle').value.trim() && picked.name) $('resTitle').value = picked.name.replace(/\.[^.]+$/, '');
      if (!$('resMime').value.trim() && picked.mime) $('resMime').value = picked.mime;
      if (picked.size !== null && picked.size !== undefined) $('resSize').value = picked.size;
      toast('已填入本地文件路径', 'ok', 1200);
    });
    $('resFilePicker').addEventListener('change', function () {
      var f = $('resFilePicker').files && $('resFilePicker').files[0];
      if (!f) return;
      if (!$('resTitle').value.trim()) $('resTitle').value = f.name.replace(/\.[^.]+$/, '');
      if (!$('resMime').value.trim()) $('resMime').value = f.type || '';
      $('resSize').value = f.size;
      toast('已填入标题/大小/MIME；路径请手动填写（浏览器不提供绝对路径）', '', 2800);
    });
    $('btnResSave').addEventListener('click', saveResourceModal);
    $('btnResDelete').addEventListener('click', function () {
      if (state.resourceCtx && state.resourceCtx.mode === 'edit') confirmDeleteResource(state.resourceCtx.resourceId);
    });

    // Phase 2: library / preview / relocate
    $('btnRefreshStatus').addEventListener('click', function () { refreshStatuses(true); });
    $('btnCleanupAll').addEventListener('click', confirmCleanupAll);
    // Phase 5B: content index / thumbnails
    $('btnIndexUpdate').addEventListener('click', function () { buildTextIndex('update'); });
    $('btnIndexRebuild').addEventListener('click', function () { buildTextIndex('rebuild'); });
    $('btnIndexCancel').addEventListener('click', function () {
      if (!state.textIndex.building) return;
      state.textIndex.cancel = true;
      $('indexProgressText').textContent = '正在取消…';
    });
    $('btnIndexClear').addEventListener('click', clearTextIndex);
    $('btnClearThumbs').addEventListener('click', clearThumbnailCache);
    $('btnRelocatePick').addEventListener('click', async function () {
      if (state.readonly) { toast('只读模式：不能重新定位', 'error'); return; }
      var picked = await pickLocalFile();
      if (!picked) return;
      $('relocatePath').value = picked.path || '';
    });
    $('btnRelocateSave').addEventListener('click', saveRelocateModal);

    // modal close buttons & backdrop
    document.querySelectorAll('[data-close]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var name = btn.getAttribute('data-close');
        if (name === 'confirmModal') resolveConfirm(false);
        else if (name === 'previewModal') closePreview();
        else if (name === 'layoutPreviewModal') closeLayoutPreview();
        else if (name === 'sectionModal') { $('sectionModal').hidden = true; state.sectionModal = null; }
        else if (name === 'mapModal') closeMapModal();
        else if (name === 'processModal') closeProcessModal();
        else if (name === 'relationModal') closeRelationModal();
        else { $(name).hidden = true; if (name === 'onenoteModal') state.onenote.open = false; }
      });
    });
    ['resourceModal', 'resourceLibraryModal', 'hiddenModal', 'helpModal', 'relocateModal', 'onenoteModal'].forEach(function (name) {
      $(name).addEventListener('mousedown', function (e) { if (e.target === $(name)) { $(name).hidden = true; if (name === 'onenoteModal') state.onenote.open = false; } });
    });
    $('sectionModal').addEventListener('mousedown', function (e) {
      if (e.target === $('sectionModal')) { $('sectionModal').hidden = true; state.sectionModal = null; }
    });
    if ($('mapModal')) $('mapModal').addEventListener('mousedown', function (e) {
      if (e.target === $('mapModal')) closeMapModal();
    });
    $('previewModal').addEventListener('mousedown', function (e) { if (e.target === $('previewModal')) closePreview(); });
    $('layoutPreviewModal').addEventListener('mousedown', function (e) { if (e.target === $('layoutPreviewModal')) closeLayoutPreview(); });
    $('confirmModal').addEventListener('mousedown', function (e) { if (e.target === $('confirmModal')) resolveConfirm(false); });
    $('relationModal').addEventListener('mousedown', function (e) { if (e.target === $('relationModal')) closeRelationModal(); });
    $('btnConfirmOk').addEventListener('click', function () { resolveConfirm(true); });
    $('btnConfirmCancel').addEventListener('click', function () { resolveConfirm(false); });

    // search
    $('searchInput').addEventListener('input', renderSearch);

    // canvas interactions
    $('nodesLayer').addEventListener('click', function (e) {
      var tog = e.target.closest('.collapse-toggle');
      if (tog) {
        var cid = tog.closest('.node-card').dataset.id;
        if (state.collapsed.has(cid)) state.collapsed.delete(cid); else state.collapsed.add(cid);
        renderAll();
        return;
      }
      if (state.relationPick) {
        var pickCard = e.target.closest('.node-card');
        if (!pickCard) return;
        e.preventDefault();
        completeRelationPick(pickCard.dataset.id);
        return;
      }
      if (state.parentPick) {
        var parentPickCard = e.target.closest('.node-card');
        if (!parentPickCard) return;
        e.preventDefault();
        completeParentPick(parentPickCard.dataset.id);
        return;
      }
      if (state.suppressClick) return;
      var card = e.target.closest('.node-card');
      if (card) selectNode(card.dataset.id, false, { additive: !!(e.shiftKey || e.ctrlKey || e.metaKey) });
    });
    $('edges').addEventListener('click', function (e) {
      if (state.suppressClick || state.viewMode !== '2d') return;
      var rid = null;
      var relEl = e.target.closest ? e.target.closest('[data-rel-id]') : null;
      if (relEl) rid = relEl.getAttribute('data-rel-id');
      if (!rid) {
        var lbl = e.target.closest ? e.target.closest('[data-rel-label]') : null;
        if (lbl) rid = lbl.getAttribute('data-rel-label');
      }
      if (rid) {
        e.preventDefault();
        e.stopPropagation();
        openRelationEditor(rid);
      }
    });
    $('edges').addEventListener('contextmenu', function (e) {
      if (state.viewMode !== '2d') return;
      var relEl = e.target.closest ? e.target.closest('[data-rel-id]') : null;
      if (!relEl) return;
      e.preventDefault();
      e.stopPropagation();
      openRelationEditor(relEl.getAttribute('data-rel-id'));
    });
    $('canvasWrap').addEventListener('click', function (e) {
      if (state.suppressClick || state.viewMode !== '2d' || state.workspace.open) return;
      if (e.target.closest && e.target.closest('.node-card,.process-card,button,input,select,textarea,a,#selectionBar,#contextMenu,#canvasHint,#emptyState')) return;
      var near = findRelationNearPoint(e.clientX, e.clientY, 12);
      if (!near) return;
      e.preventDefault();
      openRelationEditor(near.getAttribute('data-rel-id'));
    });
    $('nodesLayer').addEventListener('contextmenu', function (e) {
      var card = e.target.closest('.node-card');
      if (!card) return;
      e.preventDefault();
      if (state.touch.points.size > 0) return; // touch long-press menu is driven by our timer
      openContextMenu(card.dataset.id, e.clientX, e.clientY);
    });
    $('nodesLayer').addEventListener('pointerdown', onNodePointerDown);
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerUp);
    $('canvasWrap').addEventListener('pointerdown', onTouchDownCapture, true);
    window.addEventListener('pointermove', onTouchMoveCapture, true);
    window.addEventListener('pointerup', onTouchEndCapture, true);
    window.addEventListener('pointercancel', onTouchEndCapture, true);
    $('canvasWrap').addEventListener('pointerdown', onCanvasPointerDown);
    $('canvasWrap').addEventListener('wheel', onCanvasWheel, { passive: false });
    $('btnRelModalSave').addEventListener('click', saveRelationModal);
    $('btnRelModalDelete').addEventListener('click', deleteRelationFromModal);
    $('btnSelDuplicate').addEventListener('click', function () {
      var ids = selectedNodeIdList();
      if (ids.length) duplicateSelectedNodes(ids);
    });
    $('btnSelDelete').addEventListener('click', function () {
      var ids = selectedNodeIdList();
      if (ids.length) confirmDeleteNodes(ids);
    });
    $('btnSelClear').addEventListener('click', function () {
      clearNodeSelection();
      renderAll();
    });
    document.addEventListener('click', function (e) {
      if (state.touch.longReleaseGuardUntil && Date.now() < state.touch.longReleaseGuardUntil) {
        e.preventDefault();
        e.stopPropagation();
        if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      }
    }, true);
    document.addEventListener('click', function (e) {
      if (state.touch.menuGuardUntil && Date.now() < state.touch.menuGuardUntil) return;
      if (!e.target.closest('#contextMenu')) closeContextMenu();
    });
    // Right-click is part of the app's own interactions (2D node menu, 3D orbit/pan).
    // Suppress Chromium's native page menu everywhere except editable text fields,
    // where copy/paste/undo of typing should stay available.
    function allowsNativeContextMenu(target) {
      if (!target || typeof target.closest !== 'function') return false;
      return !!target.closest('input, textarea, [contenteditable="true"], [contenteditable=""]');
    }
    document.addEventListener('contextmenu', function (e) {
      if (allowsNativeContextMenu(e.target)) return;
      e.preventDefault();
      var onNodeCard = !!(e.target && typeof e.target.closest === 'function' && e.target.closest('.node-card'));
      var onOwnMenu = !!(e.target && typeof e.target.closest === 'function' && e.target.closest('#contextMenu'));
      if (!onNodeCard && !onOwnMenu) closeContextMenu();
    });
    document.addEventListener('keydown', function (e) {
      var tag = (e.target && e.target.tagName) || '';
      var typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!(e.target && e.target.isContentEditable);
      if (e.key === 'Escape' && state.spatialEdit.dragging) {
        e.preventDefault();
        var dc = state.view3d.controller;
        if (dc && typeof dc.cancelDrag === 'function') dc.cancelDrag();
        return;
      }
      if (state.spatialEdit.dragging) return;
      if (e.key === 'Escape' && state.relationPick) {
        e.preventDefault();
        cancelRelationPick();
        return;
      }
      if (e.key === 'Escape' && state.parentPick) {
        e.preventDefault();
        cancelParentPick();
        return;
      }
      if (e.key === 'Escape') {
        var hadOverlay = anyOverlayOpen();
        closeContextMenu();
        if (!$('relationModal').hidden) closeRelationModal();
        if (!$('previewModal').hidden) closePreview();
        if (!$('layoutPreviewModal').hidden) closeLayoutPreview();
        if (!$('sectionModal').hidden) { $('sectionModal').hidden = true; state.sectionModal = null; }
        if ($('mapModal') && !$('mapModal').hidden) closeMapModal();
        if (state.workspace.open) closeSectionWorkspace();
        ['resourceModal', 'resourceLibraryModal', 'hiddenModal', 'helpModal', 'relocateModal', 'onenoteModal'].forEach(function (n) { if (!$(n).hidden) { $(n).hidden = true; if (n === 'onenoteModal') state.onenote.open = false; } });
        if (!$('processModal').hidden) closeProcessModal();
        if (!$('confirmModal').hidden) resolveConfirm(false);
        if (!hadOverlay && state.viewMode === '3d' && !state.workspace.open) {
          if (state.spatialEdit.tool !== 'browse') {
            setEditTool('browse', { silent: true });
            toast('已退出编辑工具：浏览模式', '', 1400);
          } else if (state.selectedId || state.sectionSelectedId) {
            state.selectedId = null;
            state.sectionSelectedId = null;
            state.spatialEdit.hover = null;
            renderAll();
            toast('已取消选中', '', 1000);
          }
        }
        if (!hadOverlay && state.viewMode !== '3d' && !state.workspace.open && selectedNodeIdList().length) {
          clearNodeSelection();
          renderAll();
          toast('已取消选择', '', 1000);
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        save();
        return;
      }
      if (typing) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) { e.preventDefault(); redo(); return; }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'a') {
        if (state.viewMode === '2d' && !anyOverlayOpen() && !state.workspace.open) {
          e.preventDefault();
          var visAll = M.visibleNodeModel(state.doc, state.collapsed);
          var allIds = (visAll.visibleIds || []).slice();
          if (!allIds.length) { toast('当前没有可见节点', '', 1200); return; }
          setSelectedNodes(allIds, allIds[allIds.length - 1]);
          renderAll();
          toast('已全选 ' + allIds.length + ' 个可见节点', '', 1400);
          return;
        }
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'd') {
        if (!anyOverlayOpen() && !state.workspace.open && selectedNodeIdList().length) {
          e.preventDefault();
          duplicateSelectedNodes(selectedNodeIdList());
          return;
        }
      }
      if ((e.key === 'Delete' || e.key === 'Del') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        if (!anyOverlayOpen() && !state.workspace.open && !state.drag && !state.marquee && selectedNodeIdList().length) {
          e.preventDefault();
          confirmDeleteNodes(selectedNodeIdList());
          return;
        }
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && state.viewMode === '3d' && !anyOverlayOpen() && SE) {
        var k = e.key.toLowerCase();
        if (k === 'v' || k === 'm' || k === 's' || k === 'e') {
          e.preventDefault();
          setEditTool(SE.TOOL_SHORTCUTS[k]);
          return;
        }
        if (k === 'f') {
          e.preventDefault();
          focusSelected3d();
          return;
        }
        if (state.spatialEdit.tool === 'move-node' && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].indexOf(e.key) >= 0) {
          e.preventDefault();
          var dx = 0, dy = 0, dz = 0;
          if (e.key === 'ArrowLeft') dx = -1;
          else if (e.key === 'ArrowRight') dx = 1;
          else if (e.key === 'ArrowUp') { if (e.shiftKey) dz = 1; else dy = 1; }
          else if (e.key === 'ArrowDown') { if (e.shiftKey) dz = -1; else dy = -1; }
          else if (e.key === 'PageUp') dz = 1;
          else if (e.key === 'PageDown') dz = -1;
          nudgeSelectedNode(dx, dy, dz);
        }
      }
    });

    // context menu actions
    $('contextMenu').addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-cm]');
      if (!btn) return;
      var id = state.contextNodeId;
      var action = btn.getAttribute('data-cm');
      var relId = btn.getAttribute('data-rel-id');
      closeContextMenu();
      if (!id || !M.findNode(state.doc, id)) return;
      var actionIds = selectedNodeIdList();
      if (actionIds.indexOf(id) < 0) actionIds = [id];
      if (action === 'child') { setSelectedNodes([id], id); renderAll(); addChild(); }
      else if (action === 'sibling') { setSelectedNodes([id], id); renderAll(); addSibling(); }
      else if (action === 'parent') { startParentPick(id); }
      else if (action === 'top') { setSelectedNodes([id], id); renderAll(); moveNodeToTop(id); }
      else if (action === 'duplicate') { duplicateSelectedNodes(actionIds); }
      else if (action === 'relation') { startRelationPick(id); }
      else if (action === 'editrel') { if (relId) openRelationEditor(relId); }
      else if (action === 'rename') {
        setSelectedNodes([id], id);
        renderAll();
        if ($('nodeTitle')) {
          $('nodeTitle').scrollIntoView({ block: 'nearest' });
          $('nodeTitle').focus();
          $('nodeTitle').select();
        }
      }
      else if (action === 'resource') { setSelectedNodes([id], id); renderAll(); openResourceModal('new', null, { nodeId: id }); }
      else if (action === 'hide') {
        var res = commitOp(function (d) { return M.hideNodes(d, actionIds); });
        if (res) { clearNodeSelection(); renderAll(); toast('已隐藏 ' + actionIds.length + ' 个节点（可在「隐藏节点」恢复）', '', 1800); }
      } else if (action === 'delete') { confirmDeleteNodes(actionIds); }
    });
  }

  /* ---------------- debug / smoke hook ---------------- */
  window.__v4 = {
    state: state,
    M: M,
    load: load,
    save: save,
    selectNode: selectNode,
    openResourceModal: openResourceModal,
    addRoot: addRoot,
    addChild: addChild,
    addSibling: addSibling,
    undo: undo,
    redo: redo,
    renderAll: renderAll,
    setSidebarTab: setSidebarTab,
    ensureSidebarForSelector: ensureSidebarForSelector,
    focusNode: focusNode,
    fitView: fitView,
    nodeCenter: nodeCenter,
    refreshStatuses: refreshStatuses,
    openPreview: openPreview,
    closePreview: closePreview,
    openResource: openResource,
    // Phase 5B
    TI: TI,
    PR: PR,
    loadTextIndex: loadTextIndex,
    buildTextIndex: buildTextIndex,
    clearTextIndex: clearTextIndex,
    renderIndexPanel: renderIndexPanel,
    openPdfReader: openPdfReader,
    getPdfReader: getPdfReader,
    getPdfReaderState: function () { return state.pdfReader ? state.pdfReader.getState() : null; },
    generateThumbnail: generateThumbnail,
    clearThumbnailCache: clearThumbnailCache,
    renderSearch: renderSearch,
    highlightTermsInElement: highlightTermsInElement,
    searchContent: function (q) {
      if (!TI) return { hits: [], total: 0, reason: 'no-module' };
      return TI.searchIndex(state.textIndex.index, state.doc.resources, q, { limit: TI.MAX_RESULTS });
    },
    openRelocateModal: openRelocateModal,
    saveRelocateModal: saveRelocateModal,
    convertToManaged: convertToManaged,
    confirmCleanup: confirmCleanup,
    confirmCleanupAll: confirmCleanupAll,
    pickLocalFile: pickLocalFile,
    visibleModel: function () { return M.visibleNodeModel(state.doc, state.collapsed); },
    // Phase 5E — multi SpatialMap (view state only)
    activeMapId: activeMapId,
    activeMapObj: activeMapObj,
    setActiveMap: setActiveMap,
    sectionsOfActiveMap: sectionsOfActiveMap,
    openMapModal: openMapModal,
    saveMapModal: saveMapModal,
    closeMapModal: closeMapModal,
    confirmDeleteActiveMap: confirmDeleteActiveMap,
    getTouchInfo: function () {
      return {
        activePoints: state.touch.points.size,
        pinch: !!state.touch.pinch,
        pinchSession: state.touch.pinchSession,
        singlePan: !!state.touch.singlePan,
        longFired: state.touch.longFired,
        suppressDrag: state.touch.suppressDrag,
        suppressClick: state.suppressClick
      };
    },
    // Phase 3
    SL: SL,
    SS: SS,
    switchView: switchView,
    renderSpatial3D: renderSpatial3D,
    renderSpatialPanels: renderSpatialPanels,
    get3dInfo: function () { return state.view3d.controller ? state.view3d.controller.getInfo() : null; },
    spatialStats: function () { return SS.stats(state.doc, { mapId: activeMapId() }); },
    openLayoutPreview: openLayoutPreview,
    closeLayoutPreview: closeLayoutPreview,
    confirmLayoutPreview: confirmLayoutPreview,
    // Phase 4
    SG: SG,
    SW: SW,
    // Phase 5A
    SE: SE,
    setEditTool: setEditTool,
    setEditConstraint: setEditConstraint,
    setEditSnap: setEditSnap,
    setEditAngleSnap: setEditAngleSnap,
    getEditInfo: function () {
      var c = state.view3d.controller;
      var info = c && typeof c.getEditInfo === 'function' ? c.getEditInfo() : null;
      if (!info) return null;
      info.ui = {
        toolbarHidden: $('editToolbar') ? $('editToolbar').hidden : null,
        hudHidden: $('editHud') ? $('editHud').hidden : null,
        hudMain: $('editHudMain') ? $('editHudMain').textContent : '',
        hudSel: $('editHudSel') ? $('editHudSel').textContent : '',
        hudHint: $('editHudHint') ? $('editHudHint').textContent : '',
        hudLive: $('editHudLive') ? $('editHudLive').textContent : '',
        hudHover: $('editHudHover') ? $('editHudHover').textContent : '',
        toolButtons: Array.prototype.slice.call(document.querySelectorAll('#editToolbar button[data-edit-tool]')).map(function (b) {
          return { tool: b.getAttribute('data-edit-tool'), active: b.classList.contains('active'), disabled: b.disabled };
        })
      };
      info.app = {
        tool: state.spatialEdit.tool,
        constraint: state.spatialEdit.constraint,
        snap: state.spatialEdit.snap,
        angleSnap: state.spatialEdit.angleSnap,
        dragging: !!state.spatialEdit.dragging,
        dirty: state.dirty,
        historyLen: state.history.length,
        futureLen: state.future.length,
        readonly: state.readonly
      };
      return info;
    },
    get3dController: function () { return state.view3d.controller; },
    getNodeScreenPosition: function (id) {
      var c = state.view3d.controller;
      return c && c.getNodeScreenPosition ? c.getNodeScreenPosition(id) : null;
    },
    getSectionOriginScreen: function (id) {
      var c = state.view3d.controller;
      return c && c.getSectionOriginScreen ? c.getSectionOriginScreen(id) : null;
    },
    getProcessScreenPosition: function (id) {
      var c = state.view3d.controller;
      return c && c.getProcessScreenPosition ? c.getProcessScreenPosition(id) : null;
    },
    projectWorld: function (p) {
      var c = state.view3d.controller;
      return c && c.projectWorld ? c.projectWorld(p) : null;
    },
    focusSelected3d: focusSelected3d,
    toggleSelectedLock: toggleSelectedLock,
    nudgeSelectedNode: nudgeSelectedNode,
    openSectionModal: openSectionModal,
    saveSectionModal: saveSectionModal,
    confirmDeleteSection: confirmDeleteSection,
    openSectionWorkspace: openSectionWorkspace,
    closeSectionWorkspace: closeSectionWorkspace,
    switchWorkspaceSection: switchWorkspaceSection,
    focusSection3D: focusSection3D,
    workspaceLocate: workspaceLocate,
    workspaceFit: workspaceFit,
    locateWorkspaceTarget: locateWorkspaceTarget,
    renderSectionWorkspace: renderSectionWorkspace,
    getWorkspaceModel: function () { return state.workspace.model || null; },
    getWorkspaceInfo: function () {
      var m = state.workspace.model;
      var c = $('wsCanvas');
      return {
        open: state.workspace.open,
        sectionId: state.workspace.sectionId,
        model: m ? { stats: m.stats, bounds: m.bounds, members: m.members.map(function (x) { return { nodeId: x.nodeId, geometric: x.geometric, associated: x.associated, intersectionKind: x.intersectionKind, uv: x.uv }; }), internalRelationIds: m.internalRelations.map(function (r) { return r.relationId; }), portNodes: m.externalPorts.map(function (p) { return { nodeId: p.nodeId, count: p.count, items: p.items.map(function (it) { return { relationId: it.relationId, direction: it.direction, targetId: it.targetId }; }) }; }), unplacedPinned: m.unplacedPinned.map(function (u) { return u.nodeId; }) } : null,
        hitNodes: state.workspace.hitNodes.map(function (h) { return { nodeId: h.nodeId, x: h.x, y: h.y, r: h.r }; }),
        hitPorts: state.workspace.hitPorts.map(function (h) { return { nodeId: h.nodeId, relationId: h.relationId, x: h.x, y: h.y, r: h.r }; }),
        canvas: c ? { width: c.width, height: c.height, cssW: c.style.width, cssH: c.style.height } : null,
        view: state.workspace.view,
        portInfo: state.workspace.portInfo
      };
    },
    // Phase 5C
    PU: PU,
    openOnenotePanel: openOnenotePanel,
    refreshOnenote: refreshOnenote,
    previewOnenotePage: previewOnenotePage,
    onenoteImportPage: onenoteImportPage,
    onenoteReferencePage: onenoteReferencePage,
    onenoteOpenPage: onenoteOpenPage,
    renderOnenotePanel: renderOnenotePanel,
    // Phase 5D
    PX: PX,
    selectProcess: selectProcess,
    openProcessModal: openProcessModal,
    closeProcessModal: closeProcessModal,
    saveProcessModal: saveProcessModal,
    confirmDeleteProcess: confirmDeleteProcess,
    renderProcessPanel: renderProcessPanel,
    renderProcesses: renderProcesses,
    processPositionOf: processPositionOf,
    processDisplayPosition: processDisplayPosition,
    processModalAddPort: addProcessPort,
    jumpToProcessPort: jumpToProcessPort,
    getPerfInfo: function () { return refreshPerfState(); },
    setPerfPreference: function (pref) { state.perf.preference = pref === 'full' || pref === 'compact' ? pref : 'auto'; renderAll(); return state.perf.info; },
    setPathEndpointFromSelection: setPathEndpointFromSelection,
    runPathSearch: runPathSearch,
    selectPathResult: selectPathResult,
    clearPathExplore: clearPathExplore,
    relationFilterSummary: relationFilterSummary,
    filteredRelations: filteredRelations,
    setAllRelationFilter: setAllRelationFilter
  };

  initSpatial3D();
  wireEvents();
  load();
})();
