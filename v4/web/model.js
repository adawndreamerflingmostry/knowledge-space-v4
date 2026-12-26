/*
 * Knowledge Space v4 · Phase 3 — data model, validation and pure operations.
 * Adds SpatialMap (3D visual positions) on top of Phase 1/2 (pendingCleanup / managed fields).
 * UMD: browser (window.V4Model) + Node (require).
 *
 * Format: format="knowledge-space", version=4.
 * The document is self-contained: nodes, relations, processes, resources,
 * nodeResourceLinks, layouts (2D mind map coordinates + per-view hidden ids),
 * settings, spatialMaps (3D visual positions, independent from 2D layouts),
 * and reserved researchSections (Phase 4; empty in Phase 3).
 * Coordinates in spatialMaps are visual layout only — never knowledge attributes.
 * No OneNote source/containerId structure; no v3 migration.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.V4Model = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var FORMAT = 'knowledge-space';
  var VERSION = 4;
  var DEFAULT_LAYOUT_ID = 'layout-main';
  var DEFAULT_SPATIAL_MAP_ID = 'map-main';
  var SPATIAL_MODES = ['auto', 'manual'];
  var SPATIAL_STATUSES = ['unplaced', 'placed', 'locked'];
  var SPATIAL_COORDINATE_SYSTEM = 'cartesian3';
  var SECTION_MEMBERSHIP_MODE = 'hybrid';
  var SECTION_DEFAULT_COLOR = '#5b8cff';
  var SECTION_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  var G = (typeof require === 'function' && typeof module === 'object' && module.exports)
    ? require('./section-geometry.js')
    : (typeof window !== 'undefined' ? window.V4SectionGeometry : null);
  var NODE_TYPES = ['note', 'concept', 'theory', 'question', 'task', 'source', 'folder', 'other'];
  var CONTENT_FORMATS = ['markdown', 'plain'];
  var RELATION_TYPES = ['contains', 'supports', 'contradicts', 'causes', 'depends_on', 'analogous_to', 'references', 'transforms', 'custom'];
  /* Phase 5D: Processes are first-class knowledge objects (not nodes, not relations). */
  var PROCESS_TYPES = ['deduction', 'experiment', 'synthesis', 'causal', 'other'];
  var PROCESS_STATUSES = ['draft', 'active', 'supported', 'refuted', 'archived'];
  var PROCESS_DEFAULT_TYPE = 'other';
  var PROCESS_DEFAULT_STATUS = 'draft';
  var RESOURCE_KINDS = ['onenote-page', 'onenote-section', 'pdf', 'txt', 'markdown', 'image', 'url', 'folder', 'file'];
  var STORAGE_MODES = ['linked', 'managed'];
  var LINK_ROLES = ['source', 'evidence', 'draft', 'output', 'reference', 'other'];
  var PALETTE = ['#5b8cff', '#4cc9f0', '#2ec4b6', '#4ade80', '#a3e635', '#ffd166', '#ff9f43', '#ff6b6b', '#ff5c8a', '#c084fc', '#a78bfa', '#94a3b8'];

  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function isStr(v) { return typeof v === 'string'; }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function isId(v) { return typeof v === 'string' && v.trim().length > 0; }
  function isSafeRelativePath(p) {
    if (!isStr(p) || !p.trim()) return false;
    if (p.indexOf('\0') >= 0) return false;
    if (p[0] === '/' || p[0] === '\\') return false;
    if (/^[A-Za-z]:/.test(p)) return false;
    if (/[\\/]{2}/.test(p) || /[\\/]$/.test(p)) return false;
    var parts = p.split(/[\\/]/);
    for (var i = 0; i < parts.length; i += 1) {
      if (parts[i] === '..' || parts[i] === '.' || parts[i] === '') return false;
    }
    return true;
  }

  /*
   * v1 SpatialMap: one global "Knowledge Universe" (cartesian3, right-handed:
   * X horizontal, Y depth, Z vertical). nodePositions only store visual layout
   * state; they never express knowledge properties (distance != relation strength).
   */
  function createDefaultSpatialMap() {
    return {
      id: DEFAULT_SPATIAL_MAP_ID,
      name: 'Knowledge Universe',
      coordinateSystem: SPATIAL_COORDINATE_SYSTEM,
      nodePositions: {},
      sections: [],
      camera: {}
    };
  }

  function createEmptyKnowledge(now) {
    var t = isNum(now) ? now : Date.now();
    return {
      format: FORMAT,
      version: VERSION,
      revision: 0,
      savedAt: null,
      nodes: [],
      relations: [],
      processes: [],
      resources: [],
      nodeResourceLinks: [],
      pendingCleanup: [],
      layouts: [{
        id: DEFAULT_LAYOUT_ID,
        name: '默认 2D 导图',
        type: 'mindmap-2d',
        nodes: {},
        hiddenNodeIds: []
      }],
      settings: {},
      spatialMaps: [createDefaultSpatialMap()],
      researchSections: [],
      createdAt: t,
      updatedAt: t
    };
  }

  function defaultLayout(doc) {
    if (!doc || !Array.isArray(doc.layouts)) return null;
    return doc.layouts.find(function (l) { return l && l.id === DEFAULT_LAYOUT_ID; }) || doc.layouts[0] || null;
  }

  /* SpatialMap by id, or the first map when mapId is omitted (old Phase 1/2 docs may have none). */
  function spatialMapOf(doc, mapId) {
    if (!doc || !Array.isArray(doc.spatialMaps) || !doc.spatialMaps.length) return null;
    if (mapId) return doc.spatialMaps.find(function (m) { return m && m.id === mapId; }) || null;
    return doc.spatialMaps[0] || null;
  }

  /* Resolve a view-only active map id: preferred when it exists, otherwise first map (or null). */
  function resolveActiveMapId(doc, preferred) {
    if (!doc || !Array.isArray(doc.spatialMaps) || !doc.spatialMaps.length) return null;
    if (preferred && doc.spatialMaps.some(function (m) { return m && m.id === preferred; })) return preferred;
    return doc.spatialMaps[0] && doc.spatialMaps[0].id ? doc.spatialMaps[0].id : null;
  }

  /* Return a clone of doc with a default SpatialMap added when missing/empty.
   * Pure: never mutates the input. Used when saving old docs or editing 3D on them. */
  function ensureSpatialMap(doc) {
    var d = clone(doc);
    if (!Array.isArray(d.spatialMaps) || !d.spatialMaps.length) {
      d.spatialMaps = [createDefaultSpatialMap()];
    }
    return d;
  }

  function findNode(doc, id) { return (doc.nodes || []).find(function (n) { return n.id === id; }) || null; }
  function findResource(doc, id) { return (doc.resources || []).find(function (r) { return r.id === id; }) || null; }
  function findLink(doc, id) { return (doc.nodeResourceLinks || []).find(function (l) { return l.id === id; }) || null; }
  function findRelation(doc, id) { return (doc.relations || []).find(function (r) { return r.id === id; }) || null; }
  function findProcess(doc, id) { return (doc.processes || []).find(function (p) { return p && p.id === id; }) || null; }

  function nextId(prefix, existing) {
    var max = 0;
    (existing || []).forEach(function (id) {
      if (typeof id !== 'string') return;
      var m = id.match(new RegExp('^' + prefix + '-(\\d+)$'));
      if (m) max = Math.max(max, Number(m[1]));
    });
    var n = max + 1;
    var out;
    do {
      out = prefix + '-' + String(n).padStart(3, '0');
      n += 1;
    } while ((existing || []).indexOf(out) >= 0);
    return out;
  }

  /* ---------------- Phase 5D: process helpers ---------------- */
  /*
   * Processes are first-class knowledge objects with typed input/output ports.
   * They never create or modify nodes, relations, mapParentId, resources or
   * sections, and never produce logical relations automatically.
   * Port policy: the same nodeId may appear at most once per side (inputs /
   * outputs); the same node MAY be both an input and an output (transformation).
   * Empty ports are tolerated by validation (legacy reserved entries such as
   * {id,name} and processes emptied by deleting a node); addProcess requires at
   * least one port so newly created processes always have semantics.
   */
  function validateProcessFields(src, base, opts) {
    var o = opts || {};
    var s = isObj(src) ? src : {};
    var b = isObj(base) ? base : {};
    var out = {};
    var name = s.name !== undefined ? s.name : b.name;
    if (name === undefined) {
      if (o.requireName) return { ok: false, error: 'name must be a non-empty string' };
      out.name = '';
    } else {
      if (!isStr(name)) return { ok: false, error: 'name must be a string' };
      if (o.requireName && !name.trim()) return { ok: false, error: 'name must be a non-empty string' };
      out.name = name;
    }
    var type = s.type !== undefined ? s.type : (b.type !== undefined ? b.type : PROCESS_DEFAULT_TYPE);
    if (PROCESS_TYPES.indexOf(type) < 0) return { ok: false, error: 'type must be one of: ' + PROCESS_TYPES.join(', ') };
    out.type = type;
    var status = s.status !== undefined ? s.status : (b.status !== undefined ? b.status : PROCESS_DEFAULT_STATUS);
    if (PROCESS_STATUSES.indexOf(status) < 0) return { ok: false, error: 'status must be one of: ' + PROCESS_STATUSES.join(', ') };
    out.status = status;
    var note = s.note !== undefined ? s.note : (b.note !== undefined ? b.note : '');
    if (!isStr(note)) return { ok: false, error: 'note must be a string' };
    out.note = note;
    var evidence = s.evidence !== undefined ? s.evidence : (b.evidence !== undefined ? b.evidence : []);
    if (!Array.isArray(evidence)) return { ok: false, error: 'evidence must be an array' };
    for (var ei = 0; ei < evidence.length; ei += 1) {
      if (!isStr(evidence[ei]) && !isObj(evidence[ei])) return { ok: false, error: 'evidence[' + ei + '] must be a string or object' };
    }
    out.evidence = clone(evidence);
    var total = 0;
    var sides = ['inputs', 'outputs'];
    for (var si = 0; si < sides.length; si += 1) {
      var side = sides[si];
      var raw = s[side] !== undefined ? s[side] : (b[side] !== undefined ? b[side] : []);
      if (!Array.isArray(raw)) return { ok: false, error: side + ' must be an array' };
      var seen = new Set();
      var ports = [];
      for (var pi = 0; pi < raw.length; pi += 1) {
        var port = raw[pi];
        var pp = side + '[' + pi + ']';
        if (!isObj(port)) return { ok: false, error: pp + ' must be an object' };
        if (!isId(port.nodeId)) return { ok: false, error: pp + '.nodeId must be a non-empty string' };
        if (o.nodeIds && !o.nodeIds.has(port.nodeId)) return { ok: false, error: pp + '.nodeId references missing node: ' + port.nodeId };
        if (seen.has(port.nodeId)) return { ok: false, error: side + ' duplicate nodeId: ' + port.nodeId };
        seen.add(port.nodeId);
        if (port.role !== undefined && port.role !== null && !isStr(port.role)) return { ok: false, error: pp + '.role must be a string' };
        var clean = { nodeId: port.nodeId };
        if (isStr(port.role) && port.role.trim() !== '') clean.role = port.role;
        ports.push(clean);
        total += 1;
      }
      out[side] = ports;
    }
    if (o.requirePorts && total < 1) return { ok: false, error: 'process must have at least one input or output port' };
    return { ok: true, value: out };
  }

  /* Fill new-model defaults for a process without mutating the input (used on save/export). */
  function normalizeProcess(pr) {
    var v = validateProcessFields(pr, null, {});
    if (!v.ok) return clone(pr);
    var out = { id: pr && pr.id };
    Object.keys(v.value).forEach(function (k) { out[k] = v.value[k]; });
    if (pr && isNum(pr.createdAt)) out.createdAt = pr.createdAt;
    if (pr && isNum(pr.updatedAt)) out.updatedAt = pr.updatedAt;
    return out;
  }

  function processPortCount(pr) {
    if (!isObj(pr)) return 0;
    return (Array.isArray(pr.inputs) ? pr.inputs.length : 0) + (Array.isArray(pr.outputs) ? pr.outputs.length : 0);
  }

  function addProcess(doc, input, now) {
    var t = isNum(now) ? now : Date.now();
    var d = clone(doc);
    var inp = isObj(input) ? input : {};
    if (!Array.isArray(d.processes)) d.processes = [];
    var id = inp.id !== undefined ? inp.id : nextId('proc', d.processes.map(function (p) { return p && p.id; }));
    if (!isId(id)) return { ok: false, error: 'process id must be a non-empty string' };
    if (findProcess(d, id)) return { ok: false, error: 'process id already exists: ' + id };
    if (findNode(d, id) || findRelation(d, id)) return { ok: false, error: 'process id conflicts with an existing node/relation id: ' + id };
    var nodeIds = new Set(d.nodes.map(function (n) { return n.id; }));
    var v = validateProcessFields(inp, null, { nodeIds: nodeIds, requireName: true, requirePorts: true });
    if (!v.ok) return { ok: false, error: v.error };
    var pr = { id: id };
    Object.keys(v.value).forEach(function (k) { pr[k] = v.value[k]; });
    pr.createdAt = t;
    pr.updatedAt = t;
    d.processes.push(pr);
    d.updatedAt = t;
    return finish(d);
  }

  function updateProcess(doc, id, patch, now) {
    var t = isNum(now) ? now : Date.now();
    var d = clone(doc);
    var pr = findProcess(d, id);
    if (!pr) return { ok: false, error: 'process not found: ' + id };
    var p = isObj(patch) ? patch : {};
    if (p.id !== undefined && p.id !== id) return { ok: false, error: 'process id cannot be changed' };
    var nodeIds = new Set(d.nodes.map(function (n) { return n.id; }));
    var v = validateProcessFields(p, pr, { nodeIds: nodeIds, requireName: true, requirePorts: false });
    if (!v.ok) return { ok: false, error: v.error };
    Object.keys(v.value).forEach(function (k) { pr[k] = v.value[k]; });
    pr.updatedAt = t;
    d.updatedAt = t;
    return finish(d);
  }

  function deleteProcess(doc, id, now) {
    var t = isNum(now) ? now : Date.now();
    var d = clone(doc);
    if (!findProcess(d, id)) return { ok: false, error: 'process not found: ' + id };
    d.processes = d.processes.filter(function (p) { return !p || p.id !== id; });
    d.layouts.forEach(function (layout) {
      if (layout && isObj(layout.processes) && Object.prototype.hasOwnProperty.call(layout.processes, id)) delete layout.processes[id];
    });
    d.updatedAt = t;
    return finish(d);
  }

  /* 2D process card position lives in layouts[0].processes (never in nodes / SpatialMap). */
  function setProcessPosition(doc, id, x, y) {
    if (!isNum(x) || !isNum(y)) return { ok: false, error: 'x and y must be finite numbers' };
    var d = clone(doc);
    if (!findProcess(d, id)) return { ok: false, error: 'process not found: ' + id };
    var layout = defaultLayout(d);
    if (!layout) return { ok: false, error: 'default layout missing' };
    if (!isObj(layout.processes)) layout.processes = {};
    layout.processes[id] = { x: Number(x), y: Number(y) };
    return finish(d);
  }

  function clearProcessPosition(doc, id) {
    var d = clone(doc);
    if (!findProcess(d, id)) return { ok: false, error: 'process not found: ' + id };
    var layout = defaultLayout(d);
    if (!layout) return { ok: false, error: 'default layout missing' };
    if (isObj(layout.processes) && Object.prototype.hasOwnProperty.call(layout.processes, id)) delete layout.processes[id];
    return finish(d);
  }

  /* ---------------- validation ---------------- */
  function validateKnowledge(doc) {
    var errors = [];
    function err(msg) { if (errors.length < 60) errors.push(msg); }
    if (!isObj(doc)) return { ok: false, errors: ['document must be an object'] };
    if (doc.format !== FORMAT) err('format must be "' + FORMAT + '"');
    if (doc.version !== VERSION) err('version must be ' + VERSION);
    if (!isNum(doc.revision) || doc.revision < 0 || Math.floor(doc.revision) !== doc.revision) err('revision must be a non-negative integer');
    if (doc.savedAt !== null && doc.savedAt !== undefined && !isNum(doc.savedAt)) err('savedAt must be a number or null');
    ['nodes', 'relations', 'processes', 'resources', 'nodeResourceLinks', 'layouts'].forEach(function (key) {
      if (!Array.isArray(doc[key])) err(key + ' must be an array');
    });
    if (doc.settings !== undefined && !isObj(doc.settings)) err('settings must be an object');
    if (doc.spatialMaps !== undefined && !Array.isArray(doc.spatialMaps)) err('spatialMaps must be an array');
    if (doc.researchSections !== undefined && !Array.isArray(doc.researchSections)) err('researchSections must be an array');
    if (errors.length) return { ok: false, errors: errors };

    // nodes
    var nodeIds = new Set();
    doc.nodes.forEach(function (n, i) {
      var p = 'nodes[' + i + ']';
      if (!isObj(n)) { err(p + ' must be an object'); return; }
      if (!isId(n.id)) err(p + '.id must be a non-empty string');
      else if (nodeIds.has(n.id)) err(p + '.id duplicate: ' + n.id);
      else nodeIds.add(n.id);
      if (!isStr(n.type) || !n.type) err(p + '.type must be a non-empty string');
      if (!isStr(n.title)) err(p + '.title must be a string');
      if (!isStr(n.content)) err(p + '.content must be a string');
      if (CONTENT_FORMATS.indexOf(n.contentFormat) < 0) err(p + '.contentFormat must be markdown or plain');
      if (!isNum(n.mapOrder)) err(p + '.mapOrder must be a finite number');
      if (n.mapParentId !== null && !isId(n.mapParentId)) err(p + '.mapParentId must be null or a node id');
      if (!isObj(n.metadata)) err(p + '.metadata must be an object');
      else {
        if (n.metadata.tags !== undefined && (!Array.isArray(n.metadata.tags) || n.metadata.tags.some(function (t) { return !isStr(t); }))) err(p + '.metadata.tags must be a string array');
        if (n.metadata.custom !== undefined && !isObj(n.metadata.custom)) err(p + '.metadata.custom must be an object');
        if (n.metadata.nodeColor !== undefined && n.metadata.nodeColor !== null && !isStr(n.metadata.nodeColor)) err(p + '.metadata.nodeColor must be a string or null');
        if (n.metadata.emphasis !== undefined && typeof n.metadata.emphasis !== 'boolean') err(p + '.metadata.emphasis must be a boolean');
      }
      if (!isNum(n.createdAt) || !isNum(n.updatedAt)) err(p + '.createdAt/updatedAt must be finite numbers');
    });
    // parent references + cycles
    doc.nodes.forEach(function (n) {
      if (!isObj(n) || !isId(n.id)) return;
      if (n.mapParentId !== null) {
        if (n.mapParentId === n.id) err('node ' + n.id + ' cannot be its own parent');
        else if (!nodeIds.has(n.mapParentId)) err('node ' + n.id + ' mapParentId is dangling: ' + n.mapParentId);
        else {
          var seen = new Set([n.id]);
          var cur = n.mapParentId;
          while (cur) {
            if (seen.has(cur)) { err('map parent cycle involving node ' + n.id); break; }
            seen.add(cur);
            var parent = doc.nodes.find(function (x) { return x && x.id === cur; });
            cur = parent && parent.mapParentId ? parent.mapParentId : null;
          }
        }
      }
    });

    // relations
    var relIds = new Set();
    doc.relations.forEach(function (r, i) {
      var p = 'relations[' + i + ']';
      if (!isObj(r)) { err(p + ' must be an object'); return; }
      if (!isId(r.id)) err(p + '.id must be a non-empty string');
      else if (relIds.has(r.id)) err(p + '.id duplicate: ' + r.id);
      else relIds.add(r.id);
      if (!nodeIds.has(r.from)) err(p + '.from references missing node: ' + r.from);
      if (!nodeIds.has(r.to)) err(p + '.to references missing node: ' + r.to);
      if (r.from === r.to) err(p + ' cannot relate a node to itself');
      if (RELATION_TYPES.indexOf(r.type) < 0) err(p + '.type is not a known relation type: ' + r.type);
      if (r.layer !== undefined && !isStr(r.layer)) err(p + '.layer must be a string');
      if (r.label !== undefined && !isStr(r.label)) err(p + '.label must be a string');
      if (r.note !== undefined && !isStr(r.note)) err(p + '.note must be a string');
      if (r.evidence !== undefined && !Array.isArray(r.evidence)) err(p + '.evidence must be an array');
      if (r.style !== undefined && !isObj(r.style)) err(p + '.style must be an object');
      if (r.spaceIds !== undefined && !Array.isArray(r.spaceIds)) err(p + '.spaceIds must be an array');
      if (r.createdAt !== undefined && !isNum(r.createdAt)) err(p + '.createdAt must be a finite number');
      if (r.updatedAt !== undefined && !isNum(r.updatedAt)) err(p + '.updatedAt must be a finite number');
    });

    // processes (Phase 5D first-class objects; legacy {id,name} entries remain valid)
    var processIds = new Set();
    doc.processes.forEach(function (pr, i) {
      var p = 'processes[' + i + ']';
      if (!isObj(pr)) { err(p + ' must be an object'); return; }
      if (!isId(pr.id)) err(p + '.id must be a non-empty string');
      else if (processIds.has(pr.id)) err(p + '.id duplicate: ' + pr.id);
      else processIds.add(pr.id);
      var pv = validateProcessFields(pr, null, { nodeIds: nodeIds });
      if (!pv.ok) err(p + ': ' + pv.error);
      if (pr.createdAt !== undefined && !isNum(pr.createdAt)) err(p + '.createdAt must be a finite number');
      if (pr.updatedAt !== undefined && !isNum(pr.updatedAt)) err(p + '.updatedAt must be a finite number');
    });

    // resources
    var resourceIds = new Set();
    doc.resources.forEach(function (res, i) {
      var p = 'resources[' + i + ']';
      if (!isObj(res)) { err(p + ' must be an object'); return; }
      if (!isId(res.id)) err(p + '.id must be a non-empty string');
      else if (resourceIds.has(res.id)) err(p + '.id duplicate: ' + res.id);
      else resourceIds.add(res.id);
      if (RESOURCE_KINDS.indexOf(res.kind) < 0) err(p + '.kind is not a known resource kind: ' + res.kind);
      if (!isStr(res.title)) err(p + '.title must be a string');
      if (STORAGE_MODES.indexOf(res.storage) < 0) err(p + '.storage must be linked or managed');
      if (!isObj(res.locator)) err(p + '.locator must be an object');
      if (res.storage === 'managed' && isStr(res.locator && res.locator.path) && res.locator.path !== '' && !isSafeRelativePath(res.locator.path)) {
        err(p + '.locator.path must be a safe relative path for managed storage');
      }
      if (res.mime !== undefined && res.mime !== null && !isStr(res.mime)) err(p + '.mime must be a string or null');
      if (res.size !== undefined && res.size !== null && !isNum(res.size)) err(p + '.size must be a number or null');
      if (res.hash !== undefined && res.hash !== null && !isStr(res.hash)) err(p + '.hash must be a string or null');
      if (!isNum(res.addedAt) || !isNum(res.updatedAt)) err(p + '.addedAt/updatedAt must be finite numbers');
      if (res.meta !== undefined && !isObj(res.meta)) err(p + '.meta must be an object');
    });

    // nodeResourceLinks
    var linkIds = new Set();
    var primaryByNode = new Map();
    doc.nodeResourceLinks.forEach(function (link, i) {
      var p = 'nodeResourceLinks[' + i + ']';
      if (!isObj(link)) { err(p + ' must be an object'); return; }
      if (!isId(link.id)) err(p + '.id must be a non-empty string');
      else if (linkIds.has(link.id)) err(p + '.id duplicate: ' + link.id);
      else linkIds.add(link.id);
      if (!nodeIds.has(link.nodeId)) err(p + '.nodeId references missing node: ' + link.nodeId);
      if (!resourceIds.has(link.resourceId)) err(p + '.resourceId references missing resource: ' + link.resourceId);
      if (!isStr(link.role) || !link.role) err(p + '.role must be a non-empty string');
      if (typeof link.isPrimary !== 'boolean') err(p + '.isPrimary must be a boolean');
      if (!isNum(link.order)) err(p + '.order must be a finite number');
      if (link.isPrimary === true) {
        if (primaryByNode.has(link.nodeId)) err('node ' + link.nodeId + ' has more than one primary resource');
        else primaryByNode.set(link.nodeId, link.id);
      }
    });

    // pendingCleanup (optional; old Phase 1 documents without it remain valid)
    if (doc.pendingCleanup !== undefined) {
      if (!Array.isArray(doc.pendingCleanup)) err('pendingCleanup must be an array');
      else {
        var cleanupIds = new Set();
        doc.pendingCleanup.forEach(function (e, i) {
          var p = 'pendingCleanup[' + i + ']';
          if (!isObj(e)) { err(p + ' must be an object'); return; }
          if (!isId(e.id)) err(p + '.id must be a non-empty string');
          else if (cleanupIds.has(e.id)) err(p + '.id duplicate: ' + e.id);
          else cleanupIds.add(e.id);
          if (!isStr(e.resourceId)) err(p + '.resourceId must be a string');
          if (!isStr(e.title)) err(p + '.title must be a string');
          if (!isSafeRelativePath(e.relativePath)) err(p + '.relativePath must be a safe relative path');
          if (e.size !== undefined && e.size !== null && !isNum(e.size)) err(p + '.size must be a number or null');
          if (!isNum(e.deletedAt)) err(p + '.deletedAt must be a finite number');
        });
      }
    }

    // layouts (2D mind map coordinates + hidden ids)
    var layoutIds = new Set();
    if (doc.layouts.length === 0) err('layouts must contain at least one layout');
    doc.layouts.forEach(function (layout, i) {
      var p = 'layouts[' + i + ']';
      if (!isObj(layout)) { err(p + ' must be an object'); return; }
      if (!isId(layout.id)) err(p + '.id must be a non-empty string');
      else if (layoutIds.has(layout.id)) err(p + '.id duplicate: ' + layout.id);
      else layoutIds.add(layout.id);
      if (layout.type !== undefined && layout.type !== 'mindmap-2d') err(p + '.type must be mindmap-2d');
      if (!isObj(layout.nodes)) err(p + '.nodes must be an object');
      else {
        Object.keys(layout.nodes).forEach(function (id) {
          if (!nodeIds.has(id)) err(p + '.nodes references missing node: ' + id);
          var pos = layout.nodes[id];
          if (!isObj(pos) || !isNum(pos.x) || !isNum(pos.y)) err(p + '.nodes[' + id + '] must be {x,y} finite numbers');
        });
      }
      if (!Array.isArray(layout.hiddenNodeIds)) err(p + '.hiddenNodeIds must be an array');
      else {
        var seen = new Set();
        layout.hiddenNodeIds.forEach(function (id) {
          if (!nodeIds.has(id)) err(p + '.hiddenNodeIds references missing node: ' + id);
          if (seen.has(id)) err(p + '.hiddenNodeIds duplicate: ' + id);
          seen.add(id);
        });
      }
      // Phase 5D: optional 2D process card positions
      if (layout.processes !== undefined) {
        if (!isObj(layout.processes)) err(p + '.processes must be an object');
        else {
          Object.keys(layout.processes).forEach(function (id) {
            if (!processIds.has(id)) err(p + '.processes references missing process: ' + id);
            var pos = layout.processes[id];
            if (!isObj(pos) || !isNum(pos.x) || !isNum(pos.y)) err(p + '.processes[' + id + '] must be {x,y} finite numbers');
          });
        }
      }
    });

    // spatialMaps (Phase 3; optional for old Phase 1/2 docs; [] also accepted for compatibility)
    if (doc.spatialMaps !== undefined) {
      var mapIds = new Set();
      doc.spatialMaps.forEach(function (map, i) {
        var p = 'spatialMaps[' + i + ']';
        if (!isObj(map)) { err(p + ' must be an object'); return; }
        if (!isId(map.id)) err(p + '.id must be a non-empty string');
        else if (mapIds.has(map.id)) err(p + '.id duplicate: ' + map.id);
        else mapIds.add(map.id);
        if (map.name !== undefined && !isStr(map.name)) err(p + '.name must be a string');
        if (map.coordinateSystem !== undefined && map.coordinateSystem !== SPATIAL_COORDINATE_SYSTEM) {
          err(p + '.coordinateSystem must be ' + SPATIAL_COORDINATE_SYSTEM);
        }
        if (map.sections !== undefined) {
          if (!Array.isArray(map.sections)) err(p + '.sections must be an array');
          else if (map.sections.length > 0) err(p + '.sections must stay empty; Research Sections live in top-level researchSections (single source of truth)');
        }
        if (map.camera !== undefined && !isObj(map.camera)) err(p + '.camera must be an object');
        if (!isObj(map.nodePositions)) {
          err(p + '.nodePositions must be an object');
          return;
        }
        Object.keys(map.nodePositions).forEach(function (id) {
          var pp = p + '.nodePositions[' + id + ']';
          if (!nodeIds.has(id)) err(pp + ' references missing node: ' + id);
          var pos = map.nodePositions[id];
          if (!isObj(pos)) { err(pp + ' must be an object'); return; }
          if (SPATIAL_STATUSES.indexOf(pos.status) < 0) err(pp + '.status must be unplaced, placed or locked');
          if (pos.mode !== undefined && SPATIAL_MODES.indexOf(pos.mode) < 0) err(pp + '.mode must be auto or manual');
          if (pos.locked !== undefined && typeof pos.locked !== 'boolean') err(pp + '.locked must be a boolean');
          var hasX = pos.x !== undefined, hasY = pos.y !== undefined, hasZ = pos.z !== undefined;
          if (pos.status === 'unplaced') {
            if (hasX || hasY || hasZ) {
              if (!isNum(pos.x) || !isNum(pos.y) || !isNum(pos.z)) err(pp + ' x/y/z must be finite numbers when present');
            }
            if (pos.locked === true) err(pp + ' unplaced position cannot be locked');
          } else {
            if (pos.mode === undefined) err(pp + '.mode is required for placed/locked positions');
            if (typeof pos.locked !== 'boolean') err(pp + '.locked is required for placed/locked positions');
            if (!isNum(pos.x) || !isNum(pos.y) || !isNum(pos.z)) err(pp + ' x/y/z must be finite numbers');
            if (pos.locked === true && pos.status !== 'locked') err(pp + " locked:true requires status 'locked'");
            if (pos.status === 'locked' && pos.locked !== true) err(pp + " status 'locked' requires locked:true");
          }
        });
      });
    }

    // researchSections (Phase 4; optional for old Phase 1–3 docs; top-level single source)
    if (doc.researchSections !== undefined) {
      var sectionIds = new Set();
      var mapIdSet = new Set((doc.spatialMaps || []).map(function (m) { return m && m.id; }));
      doc.researchSections.forEach(function (sec, i) {
        var p = 'researchSections[' + i + ']';
        if (!isObj(sec)) { err(p + ' must be an object'); return; }
        if (!isId(sec.id)) err(p + '.id must be a non-empty string');
        else if (sectionIds.has(sec.id)) err(p + '.id duplicate: ' + sec.id);
        else sectionIds.add(sec.id);
        if (!isStr(sec.name) || !sec.name.trim()) err(p + '.name must be a non-empty string');
        if (sec.mapId !== undefined) {
          if (!isId(sec.mapId)) err(p + '.mapId must be a non-empty string');
          else if (!mapIdSet.has(sec.mapId)) err(p + '.mapId references missing spatialMap: ' + sec.mapId);
        }
        if (sec.plane === undefined) err(p + '.plane is required');
        else if (!G) err(p + '.plane cannot be validated (section-geometry module missing)');
        else {
          var pv = G.validatePlane(sec.plane);
          if (!pv.ok) pv.errors.forEach(function (e) { err(p + '.plane: ' + e); });
        }
        if (!isObj(sec.membership)) err(p + '.membership must be an object');
        else {
          if (sec.membership.mode !== SECTION_MEMBERSHIP_MODE) err(p + ".membership.mode must be 'hybrid'");
          if (!Array.isArray(sec.membership.pinnedNodeIds)) err(p + '.membership.pinnedNodeIds must be an array');
          else {
            var seenPinned = new Set();
            sec.membership.pinnedNodeIds.forEach(function (id, j) {
              if (!isId(id)) err(p + '.membership.pinnedNodeIds[' + j + '] must be a non-empty string');
              else {
                if (seenPinned.has(id)) err(p + '.membership.pinnedNodeIds duplicate: ' + id);
                seenPinned.add(id);
                if (!nodeIds.has(id)) err(p + '.membership.pinnedNodeIds references missing node: ' + id);
              }
            });
          }
        }
        if (!isStr(sec.color) || !SECTION_COLOR_RE.test(sec.color)) err(p + '.color must be a #rrggbb hex color');
        if (typeof sec.visible !== 'boolean') err(p + '.visible must be a boolean');
        if (sec.showExternalPorts !== undefined && typeof sec.showExternalPorts !== 'boolean') err(p + '.showExternalPorts must be a boolean');
        if (sec.showGhostNodes !== undefined && typeof sec.showGhostNodes !== 'boolean') err(p + '.showGhostNodes must be a boolean');
        if (!isNum(sec.createdAt) || !isNum(sec.updatedAt)) err(p + '.createdAt/updatedAt must be finite numbers');
      });
    }
    return { ok: errors.length === 0, errors: errors };
  }

  function finish(doc) {
    var v = validateKnowledge(doc);
    if (!v.ok) return { ok: false, error: v.errors.join('; '), errors: v.errors };
    return { ok: true, doc: doc };
  }

  /* ---------------- tree helpers ---------------- */
  function isDescendant(doc, ancestorId, nodeId) {
    var byId = new Map((doc.nodes || []).map(function (n) { return [n.id, n]; }));
    var cur = byId.get(nodeId);
    var guard = 0;
    while (cur && cur.mapParentId && guard < 10000) {
      if (cur.mapParentId === ancestorId) return true;
      cur = byId.get(cur.mapParentId);
      guard += 1;
    }
    return false;
  }

  function childrenOf(doc, parentId) {
    return (doc.nodes || []).filter(function (n) { return n.mapParentId === parentId; })
      .sort(function (a, b) { return (a.mapOrder - b.mapOrder) || a.id.localeCompare(b.id); });
  }

  function siblingsOf(doc, node) {
    return childrenOf(doc, node.mapParentId);
  }

  function nextMapOrder(doc, parentId) {
    var list = childrenOf(doc, parentId);
    return list.length ? Math.max.apply(null, list.map(function (n) { return n.mapOrder; })) + 1 : 0;
  }

  /*
   * Visible tree model for the 2D view:
   * - hidden nodes are removed from the tree; their children are promoted to the
   *   nearest visible ancestor (or top level). Hidden never hides children.
   * - collapsed nodes stay visible but their descendants are not rendered.
   * Returns sorted arrays/maps without mutating the document.
   */
  function visibleNodeModel(doc, collapsedIds) {
    var collapsed = collapsedIds instanceof Set ? collapsedIds : new Set(collapsedIds || []);
    var layout = defaultLayout(doc);
    var hidden = new Set(layout && Array.isArray(layout.hiddenNodeIds) ? layout.hiddenNodeIds : []);
    var byId = new Map((doc.nodes || []).map(function (n) { return [n.id, n]; }));
    var effectiveParent = new Map();
    (doc.nodes || []).forEach(function (n) {
      if (hidden.has(n.id)) return;
      var cur = n.mapParentId;
      var guard = 0;
      while (cur && hidden.has(cur) && guard < 10000) {
        var p = byId.get(cur);
        cur = p ? p.mapParentId : null;
        guard += 1;
      }
      effectiveParent.set(n.id, cur && !hidden.has(cur) && byId.has(cur) ? cur : null);
    });
    var childrenMap = new Map();
    effectiveParent.forEach(function (parent, id) {
      var key = parent === null ? '__root__' : parent;
      if (!childrenMap.has(key)) childrenMap.set(key, []);
      childrenMap.get(key).push(id);
    });
    childrenMap.forEach(function (list) {
      list.sort(function (a, b) {
        var na = byId.get(a), nb = byId.get(b);
        return ((na.mapOrder || 0) - (nb.mapOrder || 0)) || a.localeCompare(b);
      });
    });
    var hasChildren = new Set();
    childrenMap.forEach(function (list, key) {
      if (key !== '__root__' && list.length) hasChildren.add(key);
    });
    var visible = [];
    var parentOfVisible = new Map();
    var childrenOfVisible = new Map();
    function walk(id, visibleParent) {
      if (collapsed.has(id)) return;
      var kids = childrenMap.get(id) || [];
      kids.forEach(function (kid) {
        visible.push(kid);
        parentOfVisible.set(kid, visibleParent);
        if (!childrenOfVisible.has(visibleParent || '__root__')) childrenOfVisible.set(visibleParent || '__root__', []);
        childrenOfVisible.get(visibleParent || '__root__').push(kid);
        if (!collapsed.has(kid)) walk(kid, kid);
      });
    }
    (childrenMap.get('__root__') || []).forEach(function (rootId) {
      visible.push(rootId);
      parentOfVisible.set(rootId, null);
      if (!childrenOfVisible.has('__root__')) childrenOfVisible.set('__root__', []);
      childrenOfVisible.get('__root__').push(rootId);
      if (!collapsed.has(rootId)) walk(rootId, rootId);
    });
    visible.sort();
    return {
      visibleIds: visible,
      parentOf: parentOfVisible,
      childrenOf: childrenOfVisible,
      hasChildren: hasChildren,
      hiddenIds: hidden,
      collapsedIds: collapsed
    };
  }

  function layoutPositionForNewNode(doc, parentId) {
    var layout = defaultLayout(doc);
    var nodesPos = layout ? layout.nodes : {};
    var parent = parentId ? findNode(doc, parentId) : null;
    if (parent) {
      var p = nodesPos[parent.id] || { x: 0, y: 0 };
      var kids = childrenOf(doc, parent.id).filter(function (n) { return nodesPos[n.id]; });
      var maxY = kids.length ? Math.max.apply(null, kids.map(function (n) { return nodesPos[n.id].y; })) : null;
      return { x: Math.round(p.x + 260), y: Math.round(maxY === null ? p.y : maxY + 100) };
    }
    var roots = (doc.nodes || []).filter(function (n) { return n.mapParentId === null && nodesPos[n.id]; });
    if (!roots.length) return { x: 0, y: 0 };
    var allXs = (doc.nodes || []).filter(function (n) { return nodesPos[n.id]; }).map(function (n) { return nodesPos[n.id].x; });
    var maxX = Math.max.apply(null, allXs);
    return { x: Math.round(maxX + 260), y: 0 };
  }

  /* ---------------- node operations ---------------- */
  function addNode(doc, input, now) {
    var t = isNum(now) ? now : Date.now();
    var inp = input || {};
    var d = clone(doc);
    var layout = defaultLayout(d);
    if (!layout) return { ok: false, error: 'default layout missing' };
    var parentId = inp.mapParentId === undefined ? null : inp.mapParentId;
    if (parentId !== null && !findNode(d, parentId)) return { ok: false, error: 'parent node not found: ' + parentId };
    var id = isId(inp.id) ? inp.id : nextId('n', d.nodes.map(function (n) { return n.id; }));
    if (findNode(d, id)) return { ok: false, error: 'node id already exists: ' + id };
    var metadata = Object.assign({ tags: [], custom: {}, nodeColor: null, emphasis: false }, inp.metadata || {});
    var node = {
      id: id,
      type: isStr(inp.type) && inp.type ? inp.type : 'concept',
      title: isStr(inp.title) ? inp.title : '新节点',
      content: isStr(inp.content) ? inp.content : '',
      contentFormat: inp.contentFormat === 'plain' ? 'plain' : 'markdown',
      mapParentId: parentId,
      mapOrder: isNum(inp.mapOrder) ? inp.mapOrder : nextMapOrder(d, parentId),
      metadata: metadata,
      createdAt: t,
      updatedAt: t
    };
    d.nodes.push(node);
    var pos = (isNum(inp.x) && isNum(inp.y)) ? { x: inp.x, y: inp.y } : layoutPositionForNewNode(d, parentId);
    layout.nodes[id] = { x: pos.x, y: pos.y };
    d.updatedAt = t;
    return finish(d);
  }

  function updateNode(doc, id, patch, now) {
    var t = isNum(now) ? now : Date.now();
    var d = clone(doc);
    var node = findNode(d, id);
    if (!node) return { ok: false, error: 'node not found: ' + id };
    var p = patch || {};
    for (var i = 0; i < ['title', 'content', 'type'].length; i += 1) {
      var key = ['title', 'content', 'type'][i];
      if (p[key] !== undefined) {
        if (!isStr(p[key])) return { ok: false, error: 'field ' + key + ' must be a string' };
        node[key] = p[key];
      }
    }    if (p.contentFormat !== undefined) {
      if (CONTENT_FORMATS.indexOf(p.contentFormat) < 0) return { ok: false, error: 'invalid contentFormat' };
      node.contentFormat = p.contentFormat;
    }
    if (p.metadata !== undefined) {
      if (!isObj(p.metadata)) return { ok: false, error: 'metadata must be an object' };
      node.metadata = Object.assign({}, node.metadata, p.metadata);
    }
    node.updatedAt = t;
    d.updatedAt = t;
    return finish(d);
  }

  function setNodeColor(doc, id, color, now) {
    if (color !== null && PALETTE.indexOf(color) < 0) return { ok: false, error: 'color is not in the 12-color palette: ' + color };
    return updateNode(doc, id, { metadata: { nodeColor: color } }, now);
  }

  function setEmphasis(doc, id, value, now) {
    if (typeof value !== 'boolean') return { ok: false, error: 'emphasis must be boolean' };
    return updateNode(doc, id, { metadata: { emphasis: value } }, now);
  }

  /*
   * Delete rules (documented in README):
   * - remove the node itself
   * - its relations (from or to) are removed
   * - its nodeResourceLinks are removed; resources are never deleted
   * - its children are reparented to the deleted node's mapParentId (top level
   *   when the deleted node was a root); mapOrder of children is preserved
   * - its 2D layout position and hidden id are removed
   * - its 3D SpatialMap positions are removed from every spatialMap (undo restores
   *   them because the model is pure and the UI snapshot stack keeps the old doc)
   */
  function deleteNode(doc, id, now) {
    var t = isNum(now) ? now : Date.now();
    var d = clone(doc);
    var node = findNode(d, id);
    if (!node) return { ok: false, error: 'node not found: ' + id };
    var newParent = node.mapParentId === undefined ? null : node.mapParentId;
    d.nodes = d.nodes.filter(function (n) { return n.id !== id; });
    d.nodes.forEach(function (n) {
      if (n.mapParentId === id) {
        n.mapParentId = newParent;
        n.updatedAt = t;
      }
    });
    d.relations = d.relations.filter(function (r) { return r.from !== id && r.to !== id; });
    d.nodeResourceLinks = d.nodeResourceLinks.filter(function (l) { return l.nodeId !== id; });
    // Phase 5D: remove the deleted node from process ports; empty processes stay (never auto-deleted)
    if (Array.isArray(d.processes)) {
      d.processes.forEach(function (pr) {
        if (!pr) return;
        var changed = false;
        ['inputs', 'outputs'].forEach(function (side) {
          if (!Array.isArray(pr[side])) return;
          var next = pr[side].filter(function (port) { return port && port.nodeId !== id; });
          if (next.length !== pr[side].length) { pr[side] = next; changed = true; }
        });
        if (changed) pr.updatedAt = t;
      });
    }
    d.layouts.forEach(function (layout) {
      if (layout && layout.nodes && Object.prototype.hasOwnProperty.call(layout.nodes, id)) delete layout.nodes[id];
      if (layout && Array.isArray(layout.hiddenNodeIds)) layout.hiddenNodeIds = layout.hiddenNodeIds.filter(function (x) { return x !== id; });
    });
    if (Array.isArray(d.spatialMaps)) {
      d.spatialMaps.forEach(function (map) {
        if (map && isObj(map.nodePositions) && Object.prototype.hasOwnProperty.call(map.nodePositions, id)) delete map.nodePositions[id];
      });
    }
    // Phase 4: clean pinned references in Research Sections (sections themselves stay)
    if (Array.isArray(d.researchSections)) {
      d.researchSections.forEach(function (sec) {
        if (!sec || !sec.membership || !Array.isArray(sec.membership.pinnedNodeIds)) return;
        var next = sec.membership.pinnedNodeIds.filter(function (x) { return x !== id; });
        if (next.length !== sec.membership.pinnedNodeIds.length) {
          sec.membership.pinnedNodeIds = next;
          sec.updatedAt = t;
        }
      });
    }
    d.updatedAt = t;
    return finish(d);
  }

  function changeParent(doc, nodeId, parentId, now) {
    var t = isNum(now) ? now : Date.now();
    var d = clone(doc);
    var node = findNode(d, nodeId);
    if (!node) return { ok: false, error: 'node not found: ' + nodeId };
    var nextParent = parentId === undefined ? null : parentId;
    if (nextParent !== null) {
      if (!findNode(d, nextParent)) return { ok: false, error: 'parent node not found: ' + nextParent };
      if (nextParent === nodeId) return { ok: false, error: 'cannot set a node as its own parent' };
      if (isDescendant(d, nodeId, nextParent)) return { ok: false, error: 'cannot create a map parent cycle' };
    }
    if (node.mapParentId === nextParent) return { ok: true, doc: d };
    node.mapParentId = nextParent;
    node.mapOrder = nextMapOrder(d, nextParent);
    node.updatedAt = t;
    d.updatedAt = t;
    return finish(d);
  }

  function moveNodeOrder(doc, nodeId, direction, now) {
    var t = isNum(now) ? now : Date.now();
    var d = clone(doc);
    var node = findNode(d, nodeId);
    if (!node) return { ok: false, error: 'node not found: ' + nodeId };
    var siblings = siblingsOf(d, node);
    var idx = siblings.findIndex(function (n) { return n.id === nodeId; });
    var target = idx + (direction < 0 ? -1 : 1);
    if (target < 0 || target >= siblings.length) return { ok: true, doc: d };
    var other = siblings[target];
    var tmp = node.mapOrder;
    node.mapOrder = other.mapOrder;
    other.mapOrder = tmp;
    if (node.mapOrder === other.mapOrder) {
      // equal orders: enforce deterministic swap by reindexing
      siblings.forEach(function (n, i) { n.mapOrder = i; });
      var a = siblings[idx], b = siblings[target];
      var tv = a.mapOrder; a.mapOrder = b.mapOrder; b.mapOrder = tv;
    }
    node.updatedAt = t;
    other.updatedAt = t;
    d.updatedAt = t;
    return finish(d);
  }

  function setNodePosition(doc, nodeId, x, y) {
    if (!isNum(x) || !isNum(y)) return { ok: false, error: 'x and y must be finite numbers' };
    var d = clone(doc);
    if (!findNode(d, nodeId)) return { ok: false, error: 'node not found: ' + nodeId };
    var layout = defaultLayout(d);
    if (!layout) return { ok: false, error: 'default layout missing' };
    layout.nodes[nodeId] = { x: Number(x), y: Number(y) };
    return finish(d);
  }

  function hideNodes(doc, ids) {
    var d = clone(doc);
    var layout = defaultLayout(d);
    if (!layout) return { ok: false, error: 'default layout missing' };
    var list = Array.isArray(ids) ? ids : [ids];
    for (var i = 0; i < list.length; i += 1) {
      if (!findNode(d, list[i])) return { ok: false, error: 'node not found: ' + list[i] };
    }
    var set = new Set(layout.hiddenNodeIds);
    list.forEach(function (id) { set.add(id); });
    layout.hiddenNodeIds = Array.from(set);
    return finish(d);
  }

  function showNodes(doc, ids) {
    var d = clone(doc);
    var layout = defaultLayout(d);
    if (!layout) return { ok: false, error: 'default layout missing' };
    var remove = new Set(Array.isArray(ids) ? ids : [ids]);
    layout.hiddenNodeIds = layout.hiddenNodeIds.filter(function (id) { return !remove.has(id); });
    return finish(d);
  }

  function showAllHidden(doc) {
    var d = clone(doc);
    var layout = defaultLayout(d);
    if (!layout) return { ok: false, error: 'default layout missing' };
    layout.hiddenNodeIds = [];
    return finish(d);
  }

  /* ---------------- relation operations ---------------- */
  function addRelation(doc, input, now) {
    var t = isNum(now) ? now : Date.now();
    var inp = input || {};
    var d = clone(doc);
    if (!findNode(d, inp.from)) return { ok: false, error: 'from node not found: ' + inp.from };
    if (!findNode(d, inp.to)) return { ok: false, error: 'to node not found: ' + inp.to };
    if (inp.from === inp.to) return { ok: false, error: 'relation cannot connect a node to itself' };
    if (RELATION_TYPES.indexOf(inp.type) < 0) return { ok: false, error: 'invalid relation type: ' + inp.type };
    var id = isId(inp.id) ? inp.id : nextId('rel', d.relations.map(function (r) { return r.id; }));
    if (findRelation(d, id)) return { ok: false, error: 'relation id already exists: ' + id };
    d.relations.push({
      id: id,
      from: inp.from,
      to: inp.to,
      type: inp.type,
      layer: isStr(inp.layer) && inp.layer ? inp.layer : 'logic',
      label: isStr(inp.label) ? inp.label : '',
      note: isStr(inp.note) ? inp.note : '',
      evidence: Array.isArray(inp.evidence) ? inp.evidence : [],
      style: isObj(inp.style) ? inp.style : {},
      spaceIds: Array.isArray(inp.spaceIds) ? inp.spaceIds : [],
      createdAt: t,
      updatedAt: t
    });
    d.updatedAt = t;
    return finish(d);
  }

  function updateRelation(doc, id, patch, now) {
    var t = isNum(now) ? now : Date.now();
    var d = clone(doc);
    var rel = findRelation(d, id);
    if (!rel) return { ok: false, error: 'relation not found: ' + id };
    var p = patch || {};
    if (p.from !== undefined) { if (!findNode(d, p.from)) return { ok: false, error: 'from node not found: ' + p.from }; rel.from = p.from; }
    if (p.to !== undefined) { if (!findNode(d, p.to)) return { ok: false, error: 'to node not found: ' + p.to }; rel.to = p.to; }
    if (rel.from === rel.to) return { ok: false, error: 'relation cannot connect a node to itself' };
    if (p.type !== undefined) { if (RELATION_TYPES.indexOf(p.type) < 0) return { ok: false, error: 'invalid relation type' }; rel.type = p.type; }
    for (var i = 0; i < ['label', 'note', 'layer'].length; i += 1) {
      var key = ['label', 'note', 'layer'][i];
      if (p[key] !== undefined) {
        if (!isStr(p[key])) return { ok: false, error: 'field ' + key + ' must be a string' };
        rel[key] = p[key];
      }
    }
    rel.updatedAt = t;
    d.updatedAt = t;
    return finish(d);
  }

  function deleteRelation(doc, id) {
    var d = clone(doc);
    if (!findRelation(d, id)) return { ok: false, error: 'relation not found: ' + id };
    d.relations = d.relations.filter(function (r) { return r.id !== id; });
    return finish(d);
  }

  /* ---------------- resource operations ---------------- */
  function addResource(doc, input, now) {
    var t = isNum(now) ? now : Date.now();
    var inp = input || {};
    var d = clone(doc);
    if (RESOURCE_KINDS.indexOf(inp.kind) < 0) return { ok: false, error: 'invalid resource kind: ' + inp.kind };
    if (inp.storage !== undefined && STORAGE_MODES.indexOf(inp.storage) < 0) return { ok: false, error: 'invalid storage mode' };
    if (inp.locator !== undefined && !isObj(inp.locator)) return { ok: false, error: 'locator must be an object' };
    var id = isId(inp.id) ? inp.id : nextId('res', d.resources.map(function (r) { return r.id; }));
    if (findResource(d, id)) return { ok: false, error: 'resource id already exists: ' + id };
    d.resources.push({
      id: id,
      kind: inp.kind,
      title: isStr(inp.title) && inp.title.trim() ? inp.title : '未命名资源',
      storage: inp.storage === 'managed' ? 'managed' : 'linked',
      locator: isObj(inp.locator) ? inp.locator : {},
      mime: isStr(inp.mime) ? inp.mime : null,
      size: isNum(inp.size) ? inp.size : null,
      hash: isStr(inp.hash) ? inp.hash : null,
      addedAt: t,
      updatedAt: t,
      meta: isObj(inp.meta) ? inp.meta : {}
    });
    d.updatedAt = t;
    return finish(d);
  }

  function updateResource(doc, id, patch, now) {
    var t = isNum(now) ? now : Date.now();
    var d = clone(doc);
    var res = findResource(d, id);
    if (!res) return { ok: false, error: 'resource not found: ' + id };
    var p = patch || {};
    if (p.kind !== undefined) { if (RESOURCE_KINDS.indexOf(p.kind) < 0) return { ok: false, error: 'invalid resource kind' }; res.kind = p.kind; }
    if (p.title !== undefined) { if (!isStr(p.title)) return { ok: false, error: 'title must be a string' }; res.title = p.title; }
    if (p.storage !== undefined) { if (STORAGE_MODES.indexOf(p.storage) < 0) return { ok: false, error: 'invalid storage mode' }; res.storage = p.storage; }
    if (p.locator !== undefined) { if (!isObj(p.locator)) return { ok: false, error: 'locator must be an object' }; res.locator = p.locator; }
    if (p.mime !== undefined) res.mime = p.mime === null ? null : String(p.mime);
    if (p.size !== undefined) res.size = p.size === null ? null : Number(p.size);
    if (p.hash !== undefined) res.hash = p.hash === null ? null : String(p.hash);
    if (p.meta !== undefined) { if (!isObj(p.meta)) return { ok: false, error: 'meta must be an object' }; res.meta = p.meta; }
    res.updatedAt = t;
    d.updatedAt = t;
    return finish(d);
  }

  /*
   * Delete resource record:
   * - linked: remove resource + its links; external file is never touched.
   * - managed: remove resource + its links, and add a pendingCleanup entry so the
   *   managed copy under data/v4/files/ can be explicitly cleaned later (never
   *   auto-deleted here; files are only deleted by the confirmed cleanup API).
   */
  function deleteResource(doc, id, now) {
    var t = isNum(now) ? now : Date.now();
    var d = clone(doc);
    var res = findResource(d, id);
    if (!res) return { ok: false, error: 'resource not found: ' + id };
    d.resources = d.resources.filter(function (r) { return r.id !== id; });
    d.nodeResourceLinks = d.nodeResourceLinks.filter(function (l) { return l.resourceId !== id; });
    if (!Array.isArray(d.pendingCleanup)) d.pendingCleanup = [];
    if (res.storage === 'managed' && isStr(res.locator && res.locator.path) && res.locator.path) {
      d.pendingCleanup.push({
        id: nextId('cln', d.pendingCleanup.map(function (e) { return e.id; })),
        resourceId: res.id,
        title: res.title || '',
        relativePath: res.locator.path,
        size: isNum(res.size) ? res.size : null,
        deletedAt: t
      });
    }
    d.updatedAt = t;
    return finish(d);
  }

  function removePendingCleanup(doc, entryId) {
    var d = clone(doc);
    var list = Array.isArray(d.pendingCleanup) ? d.pendingCleanup : [];
    if (!list.some(function (e) { return e.id === entryId; })) return { ok: false, error: 'pendingCleanup entry not found: ' + entryId };
    d.pendingCleanup = list.filter(function (e) { return e.id !== entryId; });
    return finish(d);
  }

  /*
   * Convert a file resource to managed after the server copied it to
   * data/v4/files/<resourceId>/<safeName>. Keeps the resource id and all links.
   */
  function setResourceManaged(doc, id, info, now) {
    var t = isNum(now) ? now : Date.now();
    var d = clone(doc);
    var res = findResource(d, id);
    if (!res) return { ok: false, error: 'resource not found: ' + id };
    var p = info || {};
    if (!isSafeRelativePath(p.relativePath)) return { ok: false, error: 'relativePath must be a safe relative path' };
    var oldPath = isStr(res.locator && res.locator.path) ? res.locator.path : '';
    var locator = { path: p.relativePath };
    var originalPath = isStr(p.originalPath) && p.originalPath ? p.originalPath : (isStr(res.locator && res.locator.originalPath) ? res.locator.originalPath : oldPath);
    if (originalPath) locator.originalPath = originalPath;
    res.storage = 'managed';
    res.locator = locator;
    if (p.mime !== undefined) res.mime = p.mime === null ? null : String(p.mime);
    if (p.size !== undefined) res.size = isNum(p.size) ? p.size : null;
    if (p.hash !== undefined) res.hash = p.hash === null ? null : String(p.hash);
    res.meta = Object.assign({}, isObj(res.meta) ? res.meta : {}, isObj(p.meta) ? p.meta : {});
    if (isStr(p.originalName)) res.meta.originalName = p.originalName;
    res.meta.managedAt = isNum(p.managedAt) ? p.managedAt : t;
    res.updatedAt = t;
    d.updatedAt = t;
    return finish(d);
  }

  function linkResource(doc, input, now) {
    var t = isNum(now) ? now : Date.now();
    var inp = input || {};
    var d = clone(doc);
    if (!findNode(d, inp.nodeId)) return { ok: false, error: 'node not found: ' + inp.nodeId };
    if (!findResource(d, inp.resourceId)) return { ok: false, error: 'resource not found: ' + inp.resourceId };
    var id = isId(inp.id) ? inp.id : nextId('lnk', d.nodeResourceLinks.map(function (l) { return l.id; }));
    if (findLink(d, id)) return { ok: false, error: 'link id already exists: ' + id };
    var order = isNum(inp.order) ? inp.order : (function () {
      var list = d.nodeResourceLinks.filter(function (l) { return l.nodeId === inp.nodeId; });
      return list.length ? Math.max.apply(null, list.map(function (l) { return l.order; })) + 1 : 0;
    })();
    var isPrimary = inp.isPrimary === true;
    if (isPrimary) {
      d.nodeResourceLinks.forEach(function (l) { if (l.nodeId === inp.nodeId) l.isPrimary = false; });
    }
    d.nodeResourceLinks.push({
      id: id,
      nodeId: inp.nodeId,
      resourceId: inp.resourceId,
      role: isStr(inp.role) && inp.role ? inp.role : 'source',
      isPrimary: isPrimary,
      order: order,
      createdAt: t
    });
    d.updatedAt = t;
    return finish(d);
  }

  function updateLink(doc, id, patch) {
    var d = clone(doc);
    var link = findLink(d, id);
    if (!link) return { ok: false, error: 'link not found: ' + id };
    var p = patch || {};
    if (p.role !== undefined) { if (!isStr(p.role) || !p.role) return { ok: false, error: 'role must be a non-empty string' }; link.role = p.role; }
    if (p.order !== undefined) { if (!isNum(p.order)) return { ok: false, error: 'order must be a finite number' }; link.order = p.order; }
    if (p.isPrimary !== undefined) {
      if (typeof p.isPrimary !== 'boolean') return { ok: false, error: 'isPrimary must be boolean' };
      if (p.isPrimary) d.nodeResourceLinks.forEach(function (l) { if (l.nodeId === link.nodeId) l.isPrimary = false; });
      link.isPrimary = p.isPrimary;
    }
    return finish(d);
  }

  function unlinkResource(doc, linkId) {
    var d = clone(doc);
    if (!findLink(d, linkId)) return { ok: false, error: 'link not found: ' + linkId };
    d.nodeResourceLinks = d.nodeResourceLinks.filter(function (l) { return l.id !== linkId; });
    return finish(d);
  }

  /* ---------------- SpatialMap (Phase 3) pure operations ---------------- */
  /*
   * Position entry accessor. Missing entry or status 'unplaced' means the node is
   * not placed in 3D (returns null). Only finite placed/locked positions are valid.
   */
  function getSpatialPosition(doc, nodeId, mapId) {
    var map = mapId ? (Array.isArray(doc.spatialMaps) ? doc.spatialMaps.find(function (m) { return m && m.id === mapId; }) : null) : spatialMapOf(doc);
    if (!map || !isObj(map.nodePositions)) return null;
    var p = map.nodePositions[nodeId];
    if (!isObj(p) || p.status === 'unplaced') return null;
    if (!isNum(p.x) || !isNum(p.y) || !isNum(p.z)) return null;
    return {
      x: p.x, y: p.y, z: p.z,
      mode: p.mode === 'manual' ? 'manual' : 'auto',
      locked: p.locked === true,
      status: p.status === 'locked' || p.locked === true ? 'locked' : 'placed'
    };
  }

  function spatialPositionStatus(doc, nodeId, mapId) {
    var p = getSpatialPosition(doc, nodeId, mapId);
    return p ? p.status : 'unplaced';
  }

  /*
   * Manual position edit (3D panel / numeric input): sets mode='manual',
   * locked=false, status='placed'. Locked nodes cannot be edited until unlocked.
   * Only SpatialMap.nodePositions is changed; 2D layout and node data are untouched.
   */
  function setSpatialPosition(doc, nodeId, coords, opts, now) {
    var t = isNum(now) ? now : (opts && isNum(opts.now) ? opts.now : Date.now());
    var o = opts || {};
    if (!findNode(doc, nodeId)) return { ok: false, error: 'node not found: ' + nodeId };
    if (!coords || !isNum(coords.x) || !isNum(coords.y) || !isNum(coords.z)) {
      return { ok: false, error: 'x, y and z must be finite numbers' };
    }
    var d = ensureSpatialMap(doc);
    var map = o.mapId ? spatialMapOf(d, o.mapId) : spatialMapOf(d);
    if (!map) return { ok: false, error: o.mapId ? ('spatialMap not found: ' + o.mapId) : 'spatialMap missing' };
    var current = map.nodePositions[nodeId];
    if (isObj(current) && (current.locked === true || current.status === 'locked')) {
      return { ok: false, error: 'node is locked; unlock it before editing position: ' + nodeId };
    }
    var mode = o.mode === 'auto' ? 'auto' : 'manual';
    map.nodePositions[nodeId] = {
      x: Number(coords.x),
      y: Number(coords.y),
      z: Number(coords.z),
      mode: mode,
      locked: false,
      status: 'placed'
    };
    d.updatedAt = t;
    return finish(d);
  }

  /*
   * Lock / unlock a placed node. Locking keeps mode (auto/manual) and sets
   * locked=true + status='locked'. Unlocking keeps mode and sets status='placed'.
   * Unplaced nodes cannot be locked (initialize or set a position first).
   */
  function setSpatialLocked(doc, nodeId, locked, now, mapId) {
    var t = isNum(now) ? now : Date.now();
    if (typeof locked !== 'boolean') return { ok: false, error: 'locked must be a boolean' };
    if (!findNode(doc, nodeId)) return { ok: false, error: 'node not found: ' + nodeId };
    var d = ensureSpatialMap(doc);
    var map = mapId ? spatialMapOf(d, mapId) : spatialMapOf(d);
    if (!map) return { ok: false, error: mapId ? ('spatialMap not found: ' + mapId) : 'spatialMap missing' };
    var cur = map.nodePositions[nodeId];
    if (!isObj(cur) || cur.status === 'unplaced' || !isNum(cur.x) || !isNum(cur.y) || !isNum(cur.z)) {
      return { ok: false, error: 'cannot change lock on an unplaced node: ' + nodeId };
    }
    cur.mode = cur.mode === 'manual' ? 'manual' : 'auto';
    cur.locked = locked;
    cur.status = locked ? 'locked' : 'placed';
    d.updatedAt = t;
    return finish(d);
  }

  /* Change the coordinate source (auto/manual) of a placed/locked node without moving it. */
  function setSpatialMode(doc, nodeId, mode, now, mapId) {
    var t = isNum(now) ? now : Date.now();
    if (SPATIAL_MODES.indexOf(mode) < 0) return { ok: false, error: 'mode must be auto or manual' };
    if (!findNode(doc, nodeId)) return { ok: false, error: 'node not found: ' + nodeId };
    var d = ensureSpatialMap(doc);
    var map = mapId ? spatialMapOf(d, mapId) : spatialMapOf(d);
    if (!map) return { ok: false, error: mapId ? ('spatialMap not found: ' + mapId) : 'spatialMap missing' };
    var cur = map.nodePositions[nodeId];
    if (!isObj(cur) || cur.status === 'unplaced' || !isNum(cur.x) || !isNum(cur.y) || !isNum(cur.z)) {
      return { ok: false, error: 'cannot change mode on an unplaced node: ' + nodeId };
    }
    cur.mode = mode;
    d.updatedAt = t;
    return finish(d);
  }

  /* ---------------- Multi SpatialMap (Phase 5E) pure operations ---------------- */
  /*
   * Active map is view state (state.activeMapId / resolveActiveMapId), never stored
   * in knowledge.json. These operations only add/rename/delete/duplicate entries in
   * spatialMaps and (for duplicate/delete) their map-bound researchSections; global
   * nodes/relations/resources/processes/2D layouts are never modified.
   */
  function normalizeSpatialMapName(name, fallback) {
    if (name === undefined || name === null) return { ok: true, value: fallback };
    if (!isStr(name) || !name.trim()) return { ok: false, error: 'name must be a non-empty string' };
    return { ok: true, value: name.trim() };
  }
  function nextSpatialMapId(doc) {
    var ids = (doc && Array.isArray(doc.spatialMaps) ? doc.spatialMaps : []).map(function (m) { return m && m.id; }).filter(Boolean);
    return nextId('map', ids);
  }
  function sectionMapIdOf(section) {
    return section && section.mapId ? section.mapId : DEFAULT_SPATIAL_MAP_ID;
  }
  function createSpatialMap(doc, input, now) {
    var t = isNum(now) ? now : Date.now();
    var inp = isObj(input) ? input : (isStr(input) ? { name: input } : {});
    var d = clone(doc);
    if (!Array.isArray(d.spatialMaps)) d.spatialMaps = [];
    var id = inp.id !== undefined ? inp.id : nextSpatialMapId(d);
    if (!isId(id)) return { ok: false, error: 'spatialMap id must be a non-empty string' };
    if (d.spatialMaps.some(function (m) { return m && m.id === id; })) return { ok: false, error: 'spatialMap id already exists: ' + id };
    var defaultName = '空间 ' + (d.spatialMaps.length + 1);
    var nameRes = normalizeSpatialMapName(inp.name, defaultName);
    if (!nameRes.ok) return { ok: false, error: nameRes.error };
    var map = {
      id: id,
      name: nameRes.value,
      coordinateSystem: SPATIAL_COORDINATE_SYSTEM,
      nodePositions: {},
      sections: [],
      camera: {}
    };
    d.spatialMaps.push(map);
    d.updatedAt = t;
    var res = finish(d);
    if (res.ok) res.mapId = id;
    return res;
  }
  function renameSpatialMap(doc, mapId, name, now) {
    var t = isNum(now) ? now : Date.now();
    var d = clone(doc);
    if (!Array.isArray(d.spatialMaps)) return { ok: false, error: 'spatialMap not found: ' + mapId };
    var map = d.spatialMaps.find(function (m) { return m && m.id === mapId; });
    if (!map) return { ok: false, error: 'spatialMap not found: ' + mapId };
    var nameRes = normalizeSpatialMapName(name, null);
    if (!nameRes.ok) return { ok: false, error: nameRes.error };
    if (!nameRes.value) return { ok: false, error: 'name must be a non-empty string' };
    map.name = nameRes.value;
    d.updatedAt = t;
    var res = finish(d);
    if (res.ok) res.mapId = mapId;
    return res;
  }
  function deleteSpatialMap(doc, mapId, now) {
    var t = isNum(now) ? now : Date.now();
    var d = clone(doc);
    if (!Array.isArray(d.spatialMaps)) return { ok: false, error: 'spatialMap not found: ' + mapId };
    var idx = d.spatialMaps.findIndex(function (m) { return m && m.id === mapId; });
    if (idx < 0) return { ok: false, error: 'spatialMap not found: ' + mapId };
    if (d.spatialMaps.length <= 1) return { ok: false, error: 'cannot delete the last spatialMap' };
    d.spatialMaps.splice(idx, 1);
    var deletedSectionIds = [];
    if (Array.isArray(d.researchSections)) {
      d.researchSections = d.researchSections.filter(function (s) {
        if (!s || sectionMapIdOf(s) !== mapId) return true;
        deletedSectionIds.push(s.id);
        return false;
      });
    }
    d.updatedAt = t;
    var res = finish(d);
    if (res.ok) {
      res.mapId = mapId;
      res.deletedSectionIds = deletedSectionIds;
      res.remainingMapIds = d.spatialMaps.map(function (m) { return m.id; });
    }
    return res;
  }
  function duplicateSpatialMap(doc, mapId, input, now) {
    var t = isNum(now) ? now : Date.now();
    var inp = isObj(input) ? input : {};
    var d = clone(doc);
    if (!Array.isArray(d.spatialMaps)) return { ok: false, error: 'spatialMap not found: ' + mapId };
    var src = d.spatialMaps.find(function (m) { return m && m.id === mapId; });
    if (!src) return { ok: false, error: 'spatialMap not found: ' + mapId };
    var id = inp.id !== undefined ? inp.id : nextSpatialMapId(d);
    if (!isId(id)) return { ok: false, error: 'spatialMap id must be a non-empty string' };
    if (d.spatialMaps.some(function (m) { return m && m.id === id; })) return { ok: false, error: 'spatialMap id already exists: ' + id };
    var nameRes = normalizeSpatialMapName(inp.name, (src.name || src.id) + ' 副本');
    if (!nameRes.ok) return { ok: false, error: nameRes.error };
    if (!Array.isArray(d.researchSections)) d.researchSections = [];
    var srcSections = d.researchSections.filter(function (s) { return s && sectionMapIdOf(s) === mapId; });
    var newMap = {
      id: id,
      name: nameRes.value,
      coordinateSystem: SPATIAL_COORDINATE_SYSTEM,
      nodePositions: isObj(src.nodePositions) ? clone(src.nodePositions) : {},
      sections: [],
      camera: isObj(src.camera) ? clone(src.camera) : {}
    };
    var newSectionIds = [];
    srcSections.forEach(function (s) {
      var sec = clone(s);
      var existing = d.researchSections.map(function (x) { return x && x.id; }).filter(Boolean);
      sec.id = nextId('section', existing);
      sec.mapId = id;
      sec.createdAt = t;
      sec.updatedAt = t;
      d.researchSections.push(sec);
      newSectionIds.push(sec.id);
    });
    d.spatialMaps.push(newMap);
    d.updatedAt = t;
    var res = finish(d);
    if (res.ok) {
      res.mapId = id;
      res.sectionIds = newSectionIds;
    }
    return res;
  }

  /* ---------------- Research Sections (Phase 4) pure operations ---------------- */
  function researchSectionsOf(doc) {
    return doc && Array.isArray(doc.researchSections) ? doc.researchSections : [];
  }
  function findResearchSection(doc, id) {
    return researchSectionsOf(doc).find(function (s) { return s && s.id === id; }) || null;
  }
  function nextSectionId(doc) {
    return nextId('section', researchSectionsOf(doc).map(function (s) { return s && s.id; }).filter(Boolean));
  }
  function normalizeVec3(v, label) {
    if (Array.isArray(v)) {
      if (v.length !== 3) return { ok: false, error: label + ' must have 3 components' };
      var arr = v.map(Number);
      if (!arr.every(isNum)) return { ok: false, error: label + ' must contain finite numbers' };
      return { ok: true, value: arr };
    }
    return { ok: false, error: label + ' must be a 3-element array' };
  }
  function normalizePlane(input, base) {
    var src = isObj(input) ? input : {};
    var prev = isObj(base) ? base : {};
    var out = {
      origin: src.origin !== undefined ? src.origin : prev.origin,
      normal: src.normal !== undefined ? src.normal : prev.normal,
      basisU: src.basisU !== undefined ? src.basisU : prev.basisU,
      basisV: src.basisV !== undefined ? src.basisV : prev.basisV,
      thickness: src.thickness !== undefined ? Number(src.thickness) : (prev.thickness !== undefined ? Number(prev.thickness) : 0.1)
    };
    ['origin', 'normal', 'basisU', 'basisV'].forEach(function (k) {
      if (out[k] !== undefined) {
        var r = normalizeVec3(out[k], 'plane.' + k);
        if (r.ok) out[k] = r.value;
      }
    });
    var extentSrc = src.extent !== undefined ? src.extent : prev.extent;
    if (extentSrc === null || extentSrc === undefined) {
      // no extent (optional)
    } else if (isObj(extentSrc)) {
      out.extent = { u: Number(extentSrc.u), v: Number(extentSrc.v) };
    } else {
      out.extent = extentSrc;
    }
    if (!G) return { ok: false, error: 'section-geometry module missing' };
    var pv = G.validatePlane(out);
    if (!pv.ok) return { ok: false, error: 'invalid plane: ' + pv.errors.join('; ') };
    return { ok: true, value: out };
  }
  function normalizePinned(doc, ids) {
    if (!Array.isArray(ids)) return { ok: false, error: 'pinnedNodeIds must be an array' };
    var seen = new Set();
    for (var i = 0; i < ids.length; i += 1) {
      var id = ids[i];
      if (!isId(id)) return { ok: false, error: 'pinnedNodeIds[' + i + '] must be a non-empty string' };
      if (seen.has(id)) return { ok: false, error: 'pinnedNodeIds duplicate: ' + id };
      if (!findNode(doc, id)) return { ok: false, error: 'pinned node not found: ' + id };
      seen.add(id);
    }
    return { ok: true, value: ids.slice() };
  }
  function normalizeSectionName(name) {
    if (!isStr(name) || !name.trim()) return { ok: false, error: 'section name must be a non-empty string' };
    return { ok: true, value: name.trim() };
  }
  function normalizeSectionColor(color, fallback) {
    var c = color === undefined || color === null ? fallback : color;
    if (!isStr(c) || !SECTION_COLOR_RE.test(c)) return { ok: false, error: 'color must be a #rrggbb hex color' };
    return { ok: true, value: c };
  }
  function normalizeBool(v, fallback, label) {
    if (v === undefined) return { ok: true, value: fallback };
    if (typeof v !== 'boolean') return { ok: false, error: label + ' must be a boolean' };
    return { ok: true, value: v };
  }

  /*
   * Add a Research Section. Defaults: mapId='map-main', membership.mode='hybrid',
   * pinnedNodeIds=[], color='#5b8cff', visible=true, showExternalPorts=true,
   * showGhostNodes=true. Pure; never touches node positions/2D layout/relations.
   */
  function addResearchSection(doc, input, now) {
    var t = isNum(now) ? now : Date.now();
    var inp = isObj(input) ? input : {};
    var d = ensureSpatialMap(doc);
    if (!Array.isArray(d.researchSections)) d.researchSections = [];
    var id = inp.id !== undefined ? inp.id : nextSectionId(d);
    if (!isId(id)) return { ok: false, error: 'section id must be a non-empty string' };
    if (findResearchSection(d, id)) return { ok: false, error: 'section id already exists: ' + id };
    var nameRes = normalizeSectionName(inp.name);
    if (!nameRes.ok) return { ok: false, error: nameRes.error };
    var mapId = inp.mapId === undefined ? DEFAULT_SPATIAL_MAP_ID : inp.mapId;
    if (!isId(mapId)) return { ok: false, error: 'mapId must be a non-empty string' };
    if (!d.spatialMaps.some(function (m) { return m && m.id === mapId; })) {
      return { ok: false, error: 'mapId not found: ' + mapId };
    }
    var planeInput = inp.plane !== undefined ? inp.plane : {
      origin: [0, 0, 0], normal: [0, 0, 1], basisU: [1, 0, 0], basisV: [0, 1, 0], thickness: 0.1
    };
    var planeRes = normalizePlane(planeInput, null);
    if (!planeRes.ok) return { ok: false, error: planeRes.error };
    var membership = isObj(inp.membership) ? inp.membership : {};
    var mode = membership.mode === undefined ? SECTION_MEMBERSHIP_MODE : membership.mode;
    if (mode !== SECTION_MEMBERSHIP_MODE) return { ok: false, error: "membership.mode must be 'hybrid'" };
    var pinnedRaw = membership.pinnedNodeIds !== undefined ? membership.pinnedNodeIds : (inp.pinnedNodeIds !== undefined ? inp.pinnedNodeIds : []);
    var pinnedRes = normalizePinned(d, pinnedRaw);
    if (!pinnedRes.ok) return { ok: false, error: pinnedRes.error };
    var colorRes = normalizeSectionColor(inp.color, SECTION_DEFAULT_COLOR);
    if (!colorRes.ok) return { ok: false, error: colorRes.error };
    var visibleRes = normalizeBool(inp.visible, true, 'visible');
    if (!visibleRes.ok) return { ok: false, error: visibleRes.error };
    var portsRes = normalizeBool(inp.showExternalPorts, true, 'showExternalPorts');
    if (!portsRes.ok) return { ok: false, error: portsRes.error };
    var ghostRes = normalizeBool(inp.showGhostNodes, true, 'showGhostNodes');
    if (!ghostRes.ok) return { ok: false, error: ghostRes.error };
    var section = {
      id: id,
      name: nameRes.value,
      mapId: mapId,
      plane: planeRes.value,
      membership: { mode: SECTION_MEMBERSHIP_MODE, pinnedNodeIds: pinnedRes.value },
      color: colorRes.value,
      visible: visibleRes.value,
      showExternalPorts: portsRes.value,
      showGhostNodes: ghostRes.value,
      createdAt: t,
      updatedAt: t
    };
    d.researchSections.push(section);
    d.updatedAt = t;
    return finish(d);
  }

  /*
   * Update a Research Section (name/plane/membership/color/visible/show*).
   * Changing the plane or thickness never moves any node or changes 2D layout;
   * pinned is never auto-promoted to geometric. Node 3D positions are untouched.
   */
  function updateResearchSection(doc, sectionId, patch, now) {
    var t = isNum(now) ? now : Date.now();
    var p = isObj(patch) ? patch : {};
    var d = clone(doc);
    if (!Array.isArray(d.researchSections)) return { ok: false, error: 'research section not found: ' + sectionId };
    var sec = d.researchSections.find(function (s) { return s && s.id === sectionId; });
    if (!sec) return { ok: false, error: 'research section not found: ' + sectionId };
    if (p.name !== undefined) {
      var nameRes = normalizeSectionName(p.name);
      if (!nameRes.ok) return { ok: false, error: nameRes.error };
      sec.name = nameRes.value;
    }
    if (p.mapId !== undefined) {
      if (!isId(p.mapId)) return { ok: false, error: 'mapId must be a non-empty string' };
      if (!Array.isArray(d.spatialMaps) || !d.spatialMaps.some(function (m) { return m && m.id === p.mapId; })) {
        return { ok: false, error: 'mapId not found: ' + p.mapId };
      }
      sec.mapId = p.mapId;
    }
    if (p.plane !== undefined) {
      if (!isObj(p.plane)) return { ok: false, error: 'plane must be an object' };
      var planeRes = normalizePlane(p.plane, sec.plane);
      if (!planeRes.ok) return { ok: false, error: planeRes.error };
      sec.plane = planeRes.value;
    }
    var pinnedRaw;
    if (p.membership !== undefined) {
      if (!isObj(p.membership)) return { ok: false, error: 'membership must be an object' };
      if (p.membership.mode !== undefined && p.membership.mode !== SECTION_MEMBERSHIP_MODE) {
        return { ok: false, error: "membership.mode must be 'hybrid'" };
      }
      if (p.membership.pinnedNodeIds !== undefined) pinnedRaw = p.membership.pinnedNodeIds;
    }
    if (p.pinnedNodeIds !== undefined) pinnedRaw = p.pinnedNodeIds;
    if (pinnedRaw !== undefined) {
      var pinnedRes = normalizePinned(d, pinnedRaw);
      if (!pinnedRes.ok) return { ok: false, error: pinnedRes.error };
      if (!isObj(sec.membership)) sec.membership = { mode: SECTION_MEMBERSHIP_MODE, pinnedNodeIds: [] };
      sec.membership.mode = SECTION_MEMBERSHIP_MODE;
      sec.membership.pinnedNodeIds = pinnedRes.value;
    }
    if (p.color !== undefined) {
      var colorRes = normalizeSectionColor(p.color, null);
      if (!colorRes.ok) return { ok: false, error: colorRes.error };
      sec.color = colorRes.value;
    }
    if (p.visible !== undefined) {
      if (typeof p.visible !== 'boolean') return { ok: false, error: 'visible must be a boolean' };
      sec.visible = p.visible;
    }
    if (p.showExternalPorts !== undefined) {
      if (typeof p.showExternalPorts !== 'boolean') return { ok: false, error: 'showExternalPorts must be a boolean' };
      sec.showExternalPorts = p.showExternalPorts;
    }
    if (p.showGhostNodes !== undefined) {
      if (typeof p.showGhostNodes !== 'boolean') return { ok: false, error: 'showGhostNodes must be a boolean' };
      sec.showGhostNodes = p.showGhostNodes;
    }
    sec.updatedAt = t;
    d.updatedAt = t;
    return finish(d);
  }

  /* Delete a section only: nodes, 3D positions, 2D layout and relations stay. */
  function deleteResearchSection(doc, sectionId, now) {
    var t = isNum(now) ? now : Date.now();
    var d = clone(doc);
    if (!Array.isArray(d.researchSections)) return { ok: false, error: 'research section not found: ' + sectionId };
    var idx = d.researchSections.findIndex(function (s) { return s && s.id === sectionId; });
    if (idx < 0) return { ok: false, error: 'research section not found: ' + sectionId };
    d.researchSections.splice(idx, 1);
    d.updatedAt = t;
    return finish(d);
  }

  function setSectionPinned(doc, sectionId, nodeIds, now) {
    return updateResearchSection(doc, sectionId, { pinnedNodeIds: nodeIds }, now);
  }

  function pinNodeToSection(doc, sectionId, nodeId, now) {
    var t = isNum(now) ? now : Date.now();
    var sec = findResearchSection(doc, sectionId);
    if (!sec) return { ok: false, error: 'research section not found: ' + sectionId };
    if (!findNode(doc, nodeId)) return { ok: false, error: 'node not found: ' + nodeId };
    var current = sec.membership && Array.isArray(sec.membership.pinnedNodeIds) ? sec.membership.pinnedNodeIds : [];
    if (current.indexOf(nodeId) >= 0) return { ok: true, doc: clone(doc) };
    return updateResearchSection(doc, sectionId, { pinnedNodeIds: current.concat([nodeId]) }, t);
  }

  function unpinNodeFromSection(doc, sectionId, nodeId, now) {
    var t = isNum(now) ? now : Date.now();
    var sec = findResearchSection(doc, sectionId);
    if (!sec) return { ok: false, error: 'research section not found: ' + sectionId };
    var current = sec.membership && Array.isArray(sec.membership.pinnedNodeIds) ? sec.membership.pinnedNodeIds : [];
    if (current.indexOf(nodeId) < 0) return { ok: true, doc: clone(doc) };
    return updateResearchSection(doc, sectionId, { pinnedNodeIds: current.filter(function (x) { return x !== nodeId; }) }, t);
  }

  function setSectionVisible(doc, sectionId, visible, now) {
    return updateResearchSection(doc, sectionId, { visible: visible }, now);
  }

  /* ---------------- search ---------------- */
  function searchKnowledge(doc, query) {
    var q = String(query || '').trim().toLowerCase();
    if (!q) return { nodes: [], resources: [] };
    var nodes = (doc.nodes || []).filter(function (n) {
      return (n.title + ' ' + n.content + ' ' + n.type + ' ' + (n.metadata && n.metadata.tags ? n.metadata.tags.join(' ') : '')).toLowerCase().indexOf(q) >= 0;
    }).map(function (n) { return n.id; });
    var resources = (doc.resources || []).filter(function (r) {
      var loc = Object.keys(r.locator || {}).map(function (k) { return String(r.locator[k]); }).join(' ');
      return (r.title + ' ' + r.kind + ' ' + loc).toLowerCase().indexOf(q) >= 0;
    }).map(function (r) { return r.id; });
    return { nodes: nodes, resources: resources };
  }

  function linksOfNode(doc, nodeId) {
    return (doc.nodeResourceLinks || []).filter(function (l) { return l.nodeId === nodeId; })
      .sort(function (a, b) { return (a.order - b.order) || a.id.localeCompare(b.id); });
  }

  function relationsOfNode(doc, nodeId) {
    return (doc.relations || []).filter(function (r) { return r.from === nodeId || r.to === nodeId; });
  }

  return {
    FORMAT: FORMAT,
    VERSION: VERSION,
    DEFAULT_LAYOUT_ID: DEFAULT_LAYOUT_ID,
    DEFAULT_SPATIAL_MAP_ID: DEFAULT_SPATIAL_MAP_ID,
    SPATIAL_MODES: SPATIAL_MODES,
    SPATIAL_STATUSES: SPATIAL_STATUSES,
    SPATIAL_COORDINATE_SYSTEM: SPATIAL_COORDINATE_SYSTEM,
    NODE_TYPES: NODE_TYPES,
    CONTENT_FORMATS: CONTENT_FORMATS,
    RELATION_TYPES: RELATION_TYPES,
    PROCESS_TYPES: PROCESS_TYPES,
    PROCESS_STATUSES: PROCESS_STATUSES,
    PROCESS_DEFAULT_TYPE: PROCESS_DEFAULT_TYPE,
    PROCESS_DEFAULT_STATUS: PROCESS_DEFAULT_STATUS,
    RESOURCE_KINDS: RESOURCE_KINDS,
    STORAGE_MODES: STORAGE_MODES,
    LINK_ROLES: LINK_ROLES,
    PALETTE: PALETTE,
    clone: clone,
    createEmptyKnowledge: createEmptyKnowledge,
    createDefaultSpatialMap: createDefaultSpatialMap,
    defaultLayout: defaultLayout,
    spatialMapOf: spatialMapOf,
    resolveActiveMapId: resolveActiveMapId,
    ensureSpatialMap: ensureSpatialMap,
    createSpatialMap: createSpatialMap,
    renameSpatialMap: renameSpatialMap,
    deleteSpatialMap: deleteSpatialMap,
    duplicateSpatialMap: duplicateSpatialMap,
    findNode: findNode,
    findResource: findResource,
    findLink: findLink,
    findRelation: findRelation,
    findProcess: findProcess,
    nextId: nextId,
    validateKnowledge: validateKnowledge,
    isSafeRelativePath: isSafeRelativePath,
    isDescendant: isDescendant,
    childrenOf: childrenOf,
    siblingsOf: siblingsOf,
    nextMapOrder: nextMapOrder,
    visibleNodeModel: visibleNodeModel,
    layoutPositionForNewNode: layoutPositionForNewNode,
    addNode: addNode,
    updateNode: updateNode,
    setNodeColor: setNodeColor,
    setEmphasis: setEmphasis,
    deleteNode: deleteNode,
    changeParent: changeParent,
    moveNodeOrder: moveNodeOrder,
    setNodePosition: setNodePosition,
    hideNodes: hideNodes,
    showNodes: showNodes,
    showAllHidden: showAllHidden,
    addRelation: addRelation,
    updateRelation: updateRelation,
    deleteRelation: deleteRelation,
    normalizeProcess: normalizeProcess,
    processPortCount: processPortCount,
    addProcess: addProcess,
    updateProcess: updateProcess,
    deleteProcess: deleteProcess,
    setProcessPosition: setProcessPosition,
    clearProcessPosition: clearProcessPosition,
    addResource: addResource,
    updateResource: updateResource,
    deleteResource: deleteResource,
    removePendingCleanup: removePendingCleanup,
    setResourceManaged: setResourceManaged,
    linkResource: linkResource,
    updateLink: updateLink,
    unlinkResource: unlinkResource,
    searchKnowledge: searchKnowledge,
    linksOfNode: linksOfNode,
    relationsOfNode: relationsOfNode,
    getSpatialPosition: getSpatialPosition,
    spatialPositionStatus: spatialPositionStatus,
    setSpatialPosition: setSpatialPosition,
    setSpatialLocked: setSpatialLocked,
    setSpatialMode: setSpatialMode,
    SECTION_MEMBERSHIP_MODE: SECTION_MEMBERSHIP_MODE,
    SECTION_DEFAULT_COLOR: SECTION_DEFAULT_COLOR,
    researchSectionsOf: researchSectionsOf,
    findResearchSection: findResearchSection,
    nextSectionId: nextSectionId,
    addResearchSection: addResearchSection,
    updateResearchSection: updateResearchSection,
    deleteResearchSection: deleteResearchSection,
    setSectionPinned: setSectionPinned,
    pinNodeToSection: pinNodeToSection,
    unpinNodeFromSection: unpinNodeFromSection,
    setSectionVisible: setSectionVisible
  };
});
