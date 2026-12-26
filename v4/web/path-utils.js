/*
 * Knowledge Space v4 · Phase 5C — path exploration (pure UMD module, no deps).
 *
 * findPaths({ nodes, relations, start, end, directed, maxHops, maxPaths,
 *             includeStructure, relationTypes, relationLayers, ignoreFilter })
 *   - nodes: node array (uses id)
 *   - relations: relation array (may already be a filtered subset)
 *   - directed: default true; undirected traverses both directions
 *   - maxHops: default 6 (clamped 1..12)
 *   - maxPaths: default 3 (clamped 1..10)
 *   - includeStructure: default false; adds mapParentId parent->child edges
 *     (kind 'structure', id 'struct:<childId>')
 *   - relationTypes / relationLayers: optional filter maps (or arrays/Sets);
 *     ignored when ignoreFilter === true
 *
 * Algorithm: deterministic BFS shortest path + bounded DFS simple paths
 * (no repeated nodes), expansion-capped to avoid blow-ups; results sorted by
 * hops asc then deterministic edge-id chain. Inputs are never mutated.
 * Returns { ok, paths, reason, message, stats }.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.V4PathUtils = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var VERSION = '5c-1';
  var DEFAULT_MAX_HOPS = 6;
  var DEFAULT_MAX_PATHS = 3;
  var MAX_HOPS_LIMIT = 12;
  var MAX_PATHS_LIMIT = 10;
  var MAX_EXPANSIONS = 50000;
  var DFS_POOL_LIMIT = 500;
  var RELATION_TYPES = ['contains', 'supports', 'contradicts', 'causes', 'depends_on', 'analogous_to', 'references', 'transforms', 'custom'];

  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function str(v) { return v === undefined || v === null ? '' : String(v); }

  function allowed(spec, key, def) {
    if (spec === undefined || spec === null) return def;
    if (spec instanceof Set) return spec.has(key);
    if (Array.isArray(spec)) return spec.indexOf(key) >= 0;
    if (isObj(spec)) return spec[key] !== false;
    return def;
  }

  function clampInt(v, lo, hi, def) {
    var n = Number(v);
    if (!isFinite(n)) return def;
    n = Math.floor(n);
    if (n < lo) return lo;
    if (n > hi) return hi;
    return n;
  }

  function edgeKey(e) {
    return e.kind + ':' + e.relationId + ':' + e.from + '>' + e.to;
  }

  function makeRelationEdge(rel, from, to, reverse) {
    return {
      kind: 'relation',
      relationId: str(rel.id),
      type: str(rel.type),
      label: str(rel.label),
      from: from,
      to: to,
      direction: reverse ? 'reverse' : 'forward',
      sourceFrom: str(rel.from),
      sourceTo: str(rel.to)
    };
  }

  function makeStructureEdge(parentId, childId, reverse) {
    return {
      kind: 'structure',
      relationId: 'struct:' + childId,
      type: 'structure',
      label: '父子',
      from: reverse ? childId : parentId,
      to: reverse ? parentId : childId,
      direction: reverse ? 'reverse' : 'forward',
      sourceFrom: parentId,
      sourceTo: childId
    };
  }

  function buildPath(nodeIds, edges) {
    var edgeIds = edges.map(function (e) { return e.kind + ':' + e.relationId; });
    var types = edges.map(function (e) { return e.kind === 'structure' ? 'structure' : e.type; });
    return {
      hops: edges.length,
      length: edges.length,
      nodeIds: nodeIds.slice(),
      edges: edges.map(function (e) {
        return {
          kind: e.kind,
          relationId: e.relationId,
          type: e.type,
          label: e.label,
          from: e.from,
          to: e.to,
          direction: e.direction,
          sourceFrom: e.sourceFrom,
          sourceTo: e.sourceTo
        };
      }),
      edgeIds: edgeIds,
      types: types
    };
  }

  function pathSig(p) {
    return p.edgeIds.join('|') + '||' + p.nodeIds.join('>');
  }

  function sortPaths(paths) {
    return paths.slice().sort(function (a, b) {
      if (a.hops !== b.hops) return a.hops - b.hops;
      var ak = a.edgeIds.join('\u0001') + '\u0002' + a.nodeIds.join('\u0001');
      var bk = b.edgeIds.join('\u0001') + '\u0002' + b.nodeIds.join('\u0001');
      if (ak < bk) return -1;
      if (ak > bk) return 1;
      return 0;
    });
  }

  function fail(reason, message, stats) {
    return { ok: false, version: VERSION, paths: [], reason: reason, message: message, stats: stats || {} };
  }

  function findPaths(input, relationsArg, optionsArg) {
    var inp = input;
    if (Array.isArray(input) || input === undefined || input === null) {
      inp = Object.assign({}, optionsArg || {}, { nodes: input, relations: relationsArg });
    }
    var o = isObj(inp) ? inp : {};
    var stats = {
      nodes: 0, relations: 0, eligibleRelations: 0, structureEdges: 0,
      expansions: 0, truncated: false, filteredRelations: 0
    };
    if (!Array.isArray(o.nodes)) return fail('invalid-nodes', 'nodes 必须是数组', stats);
    var nodeSet = new Set();
    o.nodes.forEach(function (n) {
      if (n && typeof n.id === 'string' && n.id && !nodeSet.has(n.id)) nodeSet.add(n.id);
    });
    stats.nodes = nodeSet.size;

    var start = typeof o.start === 'string' ? o.start : '';
    var end = typeof o.end === 'string' ? o.end : '';
    if (!start) return fail('missing-start', '未指定起点', stats);
    if (!end) return fail('missing-end', '未指定终点', stats);
    if (!nodeSet.has(start)) return fail('unknown-start', '起点节点不存在：' + start, stats);
    if (!nodeSet.has(end)) return fail('unknown-end', '终点节点不存在：' + end, stats);
    if (start === end) return fail('same-node', '起点与终点相同', stats);

    var directed = o.directed !== false;
    var maxHops = clampInt(o.maxHops, 1, MAX_HOPS_LIMIT, DEFAULT_MAX_HOPS);
    var maxPaths = clampInt(o.maxPaths, 1, MAX_PATHS_LIMIT, DEFAULT_MAX_PATHS);
    var includeStructure = o.includeStructure === true;
    var ignoreFilter = o.ignoreFilter === true;
    var relations = Array.isArray(o.relations) ? o.relations : [];
    stats.relations = relations.length;

    // adjacency: from -> [{ to, edge }]
    var adj = new Map();
    function addEdge(from, to, edge) {
      if (!nodeSet.has(from) || !nodeSet.has(to) || from === to) return;
      if (!adj.has(from)) adj.set(from, []);
      adj.get(from).push({ to: to, edge: edge });
    }

    var eligible = 0;
    relations.forEach(function (rel) {
      if (!rel || typeof rel !== 'object') return;
      var from = typeof rel.from === 'string' ? rel.from : '';
      var to = typeof rel.to === 'string' ? rel.to : '';
      if (!nodeSet.has(from) || !nodeSet.has(to) || from === to) return;
      if (!ignoreFilter) {
        if (!allowed(o.relationTypes, rel.type, true)) { stats.filteredRelations += 1; return; }
        if (!allowed(o.relationLayers, rel.layer || 'logic', true)) { stats.filteredRelations += 1; return; }
      }
      eligible += 1;
      addEdge(from, to, makeRelationEdge(rel, from, to, false));
      if (!directed) addEdge(to, from, makeRelationEdge(rel, to, from, true));
    });
    stats.eligibleRelations = eligible;

    if (includeStructure) {
      var seenStruct = new Set();
      o.nodes.forEach(function (n) {
        if (!n || typeof n.id !== 'string' || !n.id) return;
        var parent = typeof n.mapParentId === 'string' ? n.mapParentId : '';
        if (!parent || parent === n.id || !nodeSet.has(parent)) return;
        var sid = 'struct:' + n.id;
        if (seenStruct.has(sid)) return;
        seenStruct.add(sid);
        stats.structureEdges += 1;
        addEdge(parent, n.id, makeStructureEdge(parent, n.id, false));
        if (!directed) addEdge(n.id, parent, makeStructureEdge(parent, n.id, true));
      });
    }

    adj.forEach(function (list) {
      list.sort(function (a, b) {
        if (a.to !== b.to) return a.to < b.to ? -1 : 1;
        if (a.edge.kind !== b.edge.kind) return a.edge.kind < b.edge.kind ? -1 : 1;
        var ak = edgeKey(a.edge), bk = edgeKey(b.edge);
        if (ak !== bk) return ak < bk ? -1 : 1;
        return 0;
      });
    });

    // 1) deterministic BFS shortest path
    function bfsShortest() {
      var prev = new Map();
      prev.set(start, null);
      var queue = [start];
      var head = 0;
      while (head < queue.length) {
        var cur = queue[head];
        head += 1;
        var curPathLen = 0;
        var p = cur;
        while (p !== start && p !== null) { curPathLen += 1; var rec = prev.get(p); p = rec ? rec.from : null; }
        if (curPathLen >= maxHops) continue;
        var list = adj.get(cur) || [];
        for (var i = 0; i < list.length; i += 1) {
          var next = list[i].to;
          if (prev.has(next)) continue;
          prev.set(next, { from: cur, edge: list[i].edge });
          if (next === end) {
            var nodes = [];
            var edges = [];
            var at = end;
            while (at !== null && at !== undefined) {
              nodes.push(at);
              var rec2 = prev.get(at);
              if (!rec2) break;
              edges.push(rec2.edge);
              at = rec2.from;
            }
            nodes.reverse();
            edges.reverse();
            return buildPath(nodes, edges);
          }
          queue.push(next);
        }
      }
      return null;
    }

    var found = [];
    var seenSig = new Set();
    var shortest = bfsShortest();
    if (shortest) {
      found.push(shortest);
      seenSig.add(pathSig(shortest));
    }

    // 2) bounded DFS for alternative simple paths
    var visited = new Set([start]);
    var curNodes = [start];
    var curEdges = [];
    var expansions = 0;
    var stopDfs = false;

    function dfs(cur) {
      if (stopDfs) return;
      if (curEdges.length >= maxHops) return;
      if (cur === end) {
        var p = buildPath(curNodes, curEdges);
        var sig = pathSig(p);
        if (!seenSig.has(sig)) {
          seenSig.add(sig);
          found.push(p);
          if (found.length >= DFS_POOL_LIMIT) stopDfs = true;
        }
        return;
      }
      var list = adj.get(cur) || [];
      for (var i = 0; i < list.length; i += 1) {
        if (stopDfs) return;
        if (expansions >= MAX_EXPANSIONS) { stats.truncated = true; stopDfs = true; return; }
        expansions += 1;
        var step = list[i];
        var next = step.to;
        if (visited.has(next)) continue;
        // Prune: cannot reach end within remaining hops (cheap check for 1-hop left)
        visited.add(next);
        curNodes.push(next);
        curEdges.push(step.edge);
        dfs(next);
        curEdges.pop();
        curNodes.pop();
        visited.delete(next);
      }
    }
    dfs(start);
    stats.expansions = expansions;

    var sorted = sortPaths(found);
    var out = sorted.slice(0, maxPaths);
    out.forEach(function (p, i) { p.index = i; });
    return {
      ok: true,
      version: VERSION,
      paths: out,
      totalFound: found.length,
      reason: out.length ? 'ok' : 'no-path',
      message: out.length ? '' : '未找到路径',
      stats: stats
    };
  }

  /* Convert a path result entry into highlight id sets. */
  function pathToHighlight(path) {
    var out = { nodeIds: [], relationIds: [], structureEdgeIds: [] };
    if (!path) return out;
    var seenN = new Set();
    (path.nodeIds || []).forEach(function (id) {
      if (typeof id === 'string' && id && !seenN.has(id)) { seenN.add(id); out.nodeIds.push(id); }
    });
    var seenR = new Set();
    var seenS = new Set();
    (path.edges || []).forEach(function (e) {
      if (!e) return;
      if (e.kind === 'structure') {
        if (e.relationId && !seenS.has(e.relationId)) { seenS.add(e.relationId); out.structureEdgeIds.push(e.relationId); }
      } else if (e.relationId && !seenR.has(e.relationId)) {
        seenR.add(e.relationId);
        out.relationIds.push(e.relationId);
      }
    });
    return out;
  }

  /* Filter helper shared by UI/tests: is a relation allowed by type/layer maps? */
  function relationAllowed(rel, relationTypes, relationLayers) {
    if (!rel) return false;
    if (!allowed(relationTypes, rel.type, true)) return false;
    if (!allowed(relationLayers, rel.layer || 'logic', true)) return false;
    return true;
  }

  return {
    VERSION: VERSION,
    RELATION_TYPES: RELATION_TYPES,
    DEFAULT_MAX_HOPS: DEFAULT_MAX_HOPS,
    DEFAULT_MAX_PATHS: DEFAULT_MAX_PATHS,
    MAX_HOPS_LIMIT: MAX_HOPS_LIMIT,
    MAX_PATHS_LIMIT: MAX_PATHS_LIMIT,
    MAX_EXPANSIONS: MAX_EXPANSIONS,
    findPaths: findPaths,
    pathToHighlight: pathToHighlight,
    relationAllowed: relationAllowed
  };
});
