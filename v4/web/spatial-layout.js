/*
 * Knowledge Space v4 · Phase 3 — SpatialMap layout engine (pure UMD module).
 *
 * Boundary (布局引擎原则 1–11):
 *   - Only SpatialMap.nodePositions are read/written (x,y,z,mode,locked,status).
 *   - Never touches node content/title/resources, mapParentId/mapOrder,
 *     relations, Research Section geometry, 2D Mind Map coordinates, hidden ids
 *     or any knowledge data. `researchSections` / sections are never moved.
 *   - Deterministic: explicit seed, stable id ordering, algorithmVersion and
 *     full options/weights recorded in every preview/transaction.
 *   - Operations: initialize (unplaced only, never moves existing valid
 *     positions), local preview (ego neighborhood over logical relations +
 *     mapParentId structure edges), global preview (all placed nodes),
 *     explicit apply/confirm, snapshot, undo/redo helpers, rollback on error
 *     or invalid/tampered preview.
 *   - Locked is always protected. Manual is protected by default; moving manual
 *     nodes requires explicit options.includeManual === true (locked still stays).
 *
 * Coordinates are visual layout only — never knowledge attributes. Distance or
 * height must not be interpreted as relation strength / importance.
 * API takes a full v4 document and returns { ok, doc, ... } pure results.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.V4SpatialLayout = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var G = (typeof require === 'function' && typeof module === 'object' && module.exports)
    ? require('./section-geometry.js')
    : (typeof window !== 'undefined' ? window.V4SectionGeometry : null);

  var ALGORITHM_VERSION = 'ks-layout-v4-1.0.0';
  var EPS = 1e-9;
  var MAX_COORD = 1e6;
  var MAX_ITERATIONS = 1000;
  var MAX_NODES = 5000;

  var DEFAULT_OPTIONS = {
    seed: 42,
    iterations: 160,
    localIterations: 50,
    stepSize: 0.18,
    maxStep: 0.4,
    idealRelationLength: 1.4,
    idealHierarchyLength: 1.1,
    collisionRadius: 0.9,
    distributionRadius: 2.6,
    includeManual: false,
    timeoutMs: 5000,
    maxNodes: 1000,
    weights: {
      relation: 1.0,
      collision: 3.0,
      hierarchy: 0.5,
      distribution: 0.3,
      stability: 0.35
    }
  };

  function clone(value) { return value === undefined ? undefined : JSON.parse(JSON.stringify(value)); }
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function isFiniteNum(v) { return typeof v === 'number' && isFinite(v); }

  function defaultSpatialMap() {
    return {
      id: 'map-main',
      name: 'Knowledge Universe',
      coordinateSystem: 'cartesian3',
      nodePositions: {},
      sections: [],
      camera: {}
    };
  }

  /* ---------------- options ---------------- */
  function normalizeOptions(raw) {
    if (raw !== undefined && raw !== null && !isObj(raw)) throw new Error('options must be an object');
    var src = raw || {};
    var out = {
      seed: src.seed === undefined ? DEFAULT_OPTIONS.seed : src.seed,
      iterations: src.iterations === undefined ? DEFAULT_OPTIONS.iterations : src.iterations,
      localIterations: src.localIterations === undefined ? DEFAULT_OPTIONS.localIterations : src.localIterations,
      stepSize: src.stepSize === undefined ? DEFAULT_OPTIONS.stepSize : src.stepSize,
      maxStep: src.maxStep === undefined ? DEFAULT_OPTIONS.maxStep : src.maxStep,
      idealRelationLength: src.idealRelationLength === undefined ? DEFAULT_OPTIONS.idealRelationLength : src.idealRelationLength,
      idealHierarchyLength: src.idealHierarchyLength === undefined ? DEFAULT_OPTIONS.idealHierarchyLength : src.idealHierarchyLength,
      collisionRadius: src.collisionRadius === undefined ? DEFAULT_OPTIONS.collisionRadius : src.collisionRadius,
      distributionRadius: src.distributionRadius === undefined ? DEFAULT_OPTIONS.distributionRadius : src.distributionRadius,
      includeManual: src.includeManual === undefined ? false : src.includeManual,
      timeoutMs: src.timeoutMs === undefined ? DEFAULT_OPTIONS.timeoutMs : src.timeoutMs,
      maxNodes: src.maxNodes === undefined ? DEFAULT_OPTIONS.maxNodes : src.maxNodes,
      weights: {}
    };
    ['seed', 'iterations', 'localIterations', 'stepSize', 'maxStep', 'idealRelationLength',
      'idealHierarchyLength', 'collisionRadius', 'distributionRadius', 'timeoutMs', 'maxNodes'].forEach(function (key) {
      if (typeof out[key] !== 'number' || !isFinite(out[key])) throw new Error('option ' + key + ' must be a finite number');
    });
    if (out.iterations < 1 || out.iterations > MAX_ITERATIONS) throw new Error('iterations must be between 1 and ' + MAX_ITERATIONS);
    if (out.localIterations < 1 || out.localIterations > MAX_ITERATIONS) throw new Error('localIterations must be between 1 and ' + MAX_ITERATIONS);
    if (out.stepSize <= 0 || out.stepSize > 1) throw new Error('stepSize must be in (0, 1]');
    if (out.maxStep <= 0 || out.maxStep > 10) throw new Error('maxStep must be in (0, 10]');
    if (out.idealRelationLength <= 0 || out.idealRelationLength > 100) throw new Error('idealRelationLength must be in (0, 100]');
    if (out.idealHierarchyLength <= 0 || out.idealHierarchyLength > 100) throw new Error('idealHierarchyLength must be in (0, 100]');
    if (out.collisionRadius <= 0 || out.collisionRadius > 50) throw new Error('collisionRadius must be in (0, 50]');
    if (out.distributionRadius <= 0 || out.distributionRadius > 100) throw new Error('distributionRadius must be in (0, 100]');
    if (out.timeoutMs < 1 || out.timeoutMs > 60000) throw new Error('timeoutMs must be in [1, 60000]');
    if (out.maxNodes < 1 || out.maxNodes > MAX_NODES) throw new Error('maxNodes must be in [1, ' + MAX_NODES + ']');
    if (typeof out.includeManual !== 'boolean') throw new Error('includeManual must be a boolean');
    if (src.weights !== undefined && !isObj(src.weights)) throw new Error('weights must be an object');
    var rawWeights = src.weights || {};
    Object.keys(rawWeights).forEach(function (key) {
      if (['relation', 'collision', 'hierarchy', 'distribution', 'stability'].indexOf(key) < 0) {
        throw new Error('unknown weight: ' + key);
      }
    });
    ['relation', 'collision', 'hierarchy', 'distribution', 'stability'].forEach(function (key) {
      var v = rawWeights[key] === undefined ? DEFAULT_OPTIONS.weights[key] : rawWeights[key];
      if (typeof v !== 'number' || !isFinite(v) || v < 0 || v > 100) throw new Error('weight ' + key + ' must be in [0, 100]');
      out.weights[key] = v;
    });
    out.seed = Math.floor(out.seed) >>> 0;
    out.iterations = Math.floor(out.iterations);
    out.localIterations = Math.floor(out.localIterations);
    out.timeoutMs = Math.floor(out.timeoutMs);
    out.maxNodes = Math.floor(out.maxNodes);
    return out;
  }

  /* ---------------- input helpers ---------------- */
  function validateDoc(doc) {
    var errors = [];
    if (!isObj(doc)) return { ok: false, errors: ['document must be an object'] };
    if (!Array.isArray(doc.nodes)) errors.push('nodes must be an array');
    if (!Array.isArray(doc.relations)) errors.push('relations must be an array');
    if (doc.spatialMaps !== undefined) {
      if (!Array.isArray(doc.spatialMaps)) errors.push('spatialMaps must be an array');
      else if (doc.spatialMaps.length) {
        doc.spatialMaps.forEach(function (map, i) {
          if (!isObj(map)) errors.push('spatialMaps[' + i + '] must be an object');
          else if (map.nodePositions !== undefined && !isObj(map.nodePositions)) errors.push('spatialMaps[' + i + '].nodePositions must be an object');
        });
      }
    }
    return { ok: errors.length === 0, errors: errors };
  }

  function assertDoc(doc) {
    var v = validateDoc(doc);
    if (!v.ok) throw new Error('invalid layout input: ' + v.errors.join('; '));
  }

  /* Phase 5E: resolve target map id. Explicit mapId must exist; omitted -> first map
   * (or 'map-main' when an old doc has no spatialMaps yet, preserving legacy behavior). */
  function resolveMapId(doc, rawMapId) {
    var maps = doc && Array.isArray(doc.spatialMaps) ? doc.spatialMaps : [];
    if (rawMapId !== undefined && rawMapId !== null && rawMapId !== '') {
      if (typeof rawMapId !== 'string') throw new Error('mapId must be a string');
      if (!maps.some(function (m) { return m && m.id === rawMapId; })) throw new Error('spatialMap not found: ' + rawMapId);
      return rawMapId;
    }
    if (maps.length && maps[0] && maps[0].id) return maps[0].id;
    return defaultSpatialMap().id;
  }

  function mapSnapshotOf(doc, mapId) {
    var maps = doc && Array.isArray(doc.spatialMaps) ? doc.spatialMaps : [];
    var targetId = mapId || (maps[0] && maps[0].id) || defaultSpatialMap().id;
    var map = maps.find(function (m) { return m && m.id === targetId; }) || null;
    if (!map) {
      var d = defaultSpatialMap();
      d.id = targetId;
      return d;
    }
    var m = clone(map);
    if (!isObj(m.nodePositions)) m.nodePositions = {};
    return m;
  }

  function snapshotSpatialMap(spatialMap) { return clone(spatialMap); }
  function restoreSpatialMap(snapshot) { return clone(snapshot); }

  function positionsOfMap(map) {
    return map && isObj(map.nodePositions) ? map.nodePositions : {};
  }

  function positionOf(positions, id) {
    var p = positions && positions[id];
    if (!isObj(p) || p.status === 'unplaced') return null;
    if (!isFiniteNum(p.x) || !isFiniteNum(p.y) || !isFiniteNum(p.z)) return null;
    return { x: p.x, y: p.y, z: p.z };
  }

  function docNodeIds(doc) {
    var ids = new Set();
    (doc.nodes || []).forEach(function (n) { if (n && typeof n.id === 'string' && n.id) ids.add(n.id); });
    return Array.from(ids).sort();
  }

  function stableNodeIds(doc) {
    var ids = new Set(docNodeIds(doc));
    Object.keys(positionsOfMap(mapSnapshotOf(doc))).forEach(function (id) { ids.add(id); });
    return Array.from(ids).sort();
  }

  function placedIds(doc, positions) {
    var pos = positions || positionsOfMap(mapSnapshotOf(doc));
    return docNodeIds(doc).filter(function (id) { return !!positionOf(pos, id); });
  }

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function distance(a, b) {
    var dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  function hierarchyEdges(doc) {
    var edges = [];
    var byId = new Map();
    (doc.nodes || []).forEach(function (n) { if (n && n.id) byId.set(n.id, n); });
    byId.forEach(function (n, id) {
      if (n.mapParentId && byId.has(n.mapParentId) && n.mapParentId !== id) {
        edges.push({ child: id, parent: n.mapParentId });
      }
    });
    edges.sort(function (a, b) { return (a.child + '|' + a.parent).localeCompare(b.child + '|' + b.parent); });
    return edges;
  }

  function normalizeHopsForNeighborhood(hops) {
    if (hops === 'all') return 'all';
    var n = Number(hops);
    if (!isFinite(n) || n < 1) return 1;
    return Math.floor(n);
  }

  /* Ego neighborhood over undirected logical relations + mapParentId structure edges.
   * hops: positive integer or 'all'. Returns sorted ids including the seeds. */
  function neighborhoodIds(seedIds, doc, hops) {
    var existing = new Set(docNodeIds(doc));
    var starts = (Array.isArray(seedIds) ? seedIds : [seedIds]).filter(function (id) { return existing.has(id); });
    starts = Array.from(new Set(starts)).sort();
    if (!starts.length) return [];
    var adj = new Map();
    function link(a, b) {
      if (!existing.has(a) || !existing.has(b) || a === b) return;
      if (!adj.has(a)) adj.set(a, new Set());
      if (!adj.has(b)) adj.set(b, new Set());
      adj.get(a).add(b);
      adj.get(b).add(a);
    }
    (doc.relations || []).forEach(function (rel) {
      if (!rel) return;
      link(rel.from, rel.to);
    });
    hierarchyEdges(doc).forEach(function (edge) { link(edge.child, edge.parent); });
    var visited = new Set(starts);
    if (hops === 'all') {
      var queue = starts.slice();
      while (queue.length) {
        var cur = queue.shift();
        Array.from(adj.get(cur) || new Set()).sort().forEach(function (n) {
          if (!visited.has(n)) { visited.add(n); queue.push(n); }
        });
      }
      return Array.from(visited).sort();
    }
    var depth = normalizeHopsForNeighborhood(hops);
    var frontier = starts.slice();
    for (var d = 0; d < depth; d += 1) {
      var next = [];
      frontier.forEach(function (cur) {
        Array.from(adj.get(cur) || new Set()).sort().forEach(function (n) {
          if (!visited.has(n)) { visited.add(n); next.push(n); }
        });
      });
      frontier = next;
      if (!frontier.length) break;
    }
    return Array.from(visited).sort();
  }

  /* Locked is always protected. Manual is protected unless includeManual === true. */
  function isProtectedPosition(pos, options) {
    if (!pos) return true;
    if (pos.status === 'locked' || pos.locked === true) return true;
    if (pos.mode === 'manual' && !options.includeManual) return true;
    return false;
  }

  function protectionReason(pos, options) {
    if (!pos) return null;
    if (pos.status === 'locked' || pos.locked === true) return 'locked';
    if (pos.mode === 'manual' && !options.includeManual) return 'manual';
    return null;
  }

  function metricsFor(doc, positions, baseline, options) {
    var relLengths = [];
    (doc.relations || []).forEach(function (rel) {
      if (!rel) return;
      var a = positionOf(positions, rel.from);
      var b = positionOf(positions, rel.to);
      if (a && b) relLengths.push(distance(a, b));
    });
    var hier = [];
    hierarchyEdges(doc).forEach(function (edge) {
      var a = positionOf(positions, edge.child);
      var b = positionOf(positions, edge.parent);
      if (a && b) hier.push(distance(a, b));
    });
    var ids = docNodeIds(doc).filter(function (id) { return !!positionOf(positions, id); });
    var collisions = 0;
    var collisionPairs = [];
    for (var i = 0; i < ids.length; i += 1) {
      for (var j = i + 1; j < ids.length; j += 1) {
        var d = distance(positionOf(positions, ids[i]), positionOf(positions, ids[j]));
        if (d < options.collisionRadius - 1e-9) {
          collisions += 1;
          collisionPairs.push([ids[i], ids[j], Number(d.toFixed(4))]);
        }
      }
    }
    var min = { x: Infinity, y: Infinity, z: Infinity };
    var max = { x: -Infinity, y: -Infinity, z: -Infinity };
    var centroid = { x: 0, y: 0, z: 0 };
    ids.forEach(function (id) {
      var p = positionOf(positions, id);
      min.x = Math.min(min.x, p.x); min.y = Math.min(min.y, p.y); min.z = Math.min(min.z, p.z);
      max.x = Math.max(max.x, p.x); max.y = Math.max(max.y, p.y); max.z = Math.max(max.z, p.z);
      centroid.x += p.x; centroid.y += p.y; centroid.z += p.z;
    });
    if (ids.length) {
      centroid.x /= ids.length; centroid.y /= ids.length; centroid.z /= ids.length;
    }
    var rmsRadius = 0;
    ids.forEach(function (id) { rmsRadius += Math.pow(distance(positionOf(positions, id), centroid), 2); });
    rmsRadius = ids.length ? Math.sqrt(rmsRadius / ids.length) : 0;
    var displacement = [];
    var maxDisplacement = 0;
    var meanDisplacement = 0;
    if (baseline) {
      ids.forEach(function (id) {
        var a = positionOf(positions, id);
        var b = positionOf(baseline, id);
        if (a && b) {
          var d = distance(a, b);
          displacement.push(d);
          maxDisplacement = Math.max(maxDisplacement, d);
        }
      });
      meanDisplacement = displacement.length ? displacement.reduce(function (s, v) { return s + v; }, 0) / displacement.length : 0;
    }
    var mean = function (list) { return list.length ? list.reduce(function (s, v) { return s + v; }, 0) / list.length : 0; };
    var relMean = mean(relLengths);
    var hierMean = mean(hier);
    var energy = options.weights.relation * relMean +
      options.weights.collision * collisions +
      options.weights.hierarchy * hierMean +
      options.weights.distribution * rmsRadius +
      options.weights.stability * meanDisplacement;
    return {
      nodeCount: ids.length,
      relationCount: relLengths.length,
      relationLength: {
        mean: Number(relMean.toFixed(6)),
        max: Number((relLengths.length ? Math.max.apply(null, relLengths) : 0).toFixed(6)),
        total: Number(relLengths.reduce(function (s, v) { return s + v; }, 0).toFixed(6))
      },
      hierarchy: {
        count: hier.length,
        mean: Number(hierMean.toFixed(6)),
        max: Number((hier.length ? Math.max.apply(null, hier) : 0).toFixed(6))
      },
      collisions: collisions,
      collisionPairs: collisionPairs.slice(0, 20),
      distribution: {
        bbox: { min: min, max: max },
        size: { x: Number((max.x - min.x).toFixed(6)), y: Number((max.y - min.y).toFixed(6)), z: Number((max.z - min.z).toFixed(6)) },
        centroid: { x: Number(centroid.x.toFixed(6)), y: Number(centroid.y.toFixed(6)), z: Number(centroid.z.toFixed(6)) },
        rmsRadius: Number(rmsRadius.toFixed(6))
      },
      stability: { meanDisplacement: Number(meanDisplacement.toFixed(6)), maxDisplacement: Number(maxDisplacement.toFixed(6)) },
      energy: Number(energy.toFixed(6)),
      energyNote: 'energy is a weighted sum of the metrics above; only comparable between before/after of the same scene with the same weights'
    };
  }

  /* Public metrics helper: takes a full doc, optional positions override, baseline
   * positions (for stability) and raw/normalized options. */
  function computeMetrics(doc, positionsOverride, baseline, rawOptions) {
    var options = normalizeOptions(rawOptions);
    var positions = positionsOverride || positionsOfMap(mapSnapshotOf(doc));
    return metricsFor(doc, positions, baseline || null, options);
  }

  /* Deterministic optimizer over positions (never mutates input). */
  function optimizePositions(doc, options, scopeIds, iterations, beforePositions) {
    var startTime = Date.now();
    var positions = clone(beforePositions);
    var baseline = clone(beforePositions);
    var allIds = placedIds(doc, positions);
    if (allIds.length > options.maxNodes) throw new Error('too-many-nodes: ' + allIds.length + ' > maxNodes ' + options.maxNodes);
    var scopeSet = scopeIds ? new Set(scopeIds) : null;
    var movable = [];
    var protectedIds = [];
    var protectedDetails = [];
    allIds.forEach(function (id) {
      var inScope = !scopeSet || scopeSet.has(id);
      if (!inScope) return;
      if (isProtectedPosition(positions[id], options)) {
        protectedIds.push(id);
        protectedDetails.push({ nodeId: id, reason: protectionReason(positions[id], options) });
      } else {
        movable.push(id);
      }
    });

    var relationAdj = new Map();
    (doc.relations || []).forEach(function (rel) {
      if (!rel) return;
      if (!relationAdj.has(rel.from)) relationAdj.set(rel.from, new Set());
      if (!relationAdj.has(rel.to)) relationAdj.set(rel.to, new Set());
      relationAdj.get(rel.from).add(rel.to);
      relationAdj.get(rel.to).add(rel.from);
    });
    relationAdj.forEach(function (set, key) { relationAdj.set(key, Array.from(set).sort()); });
    var hier = hierarchyEdges(doc);
    var parentOf = new Map();
    var childrenOf = new Map();
    hier.forEach(function (edge) {
      parentOf.set(edge.child, edge.parent);
      if (!childrenOf.has(edge.parent)) childrenOf.set(edge.parent, []);
      childrenOf.get(edge.parent).push(edge.child);
    });
    childrenOf.forEach(function (list, key) { childrenOf.set(key, list.slice().sort()); });
    var w = options.weights;
    var targetRadius = options.distributionRadius;

    if (!movable.length) {
      return { changes: [], movableIds: [], protectedIds: protectedIds, protectedDetails: protectedDetails, proposedPositions: positions, baseline: baseline };
    }

    // Deterministic seeded iteration order (Gauss-Seidel): same seed reproduces
    // byte-identical results, different seeds break symmetry without Math.random.
    var order = movable.slice();
    var orderRng = mulberry32(options.seed);
    for (var oi = order.length - 1; oi > 0; oi -= 1) {
      var oj = Math.floor(orderRng() * (oi + 1));
      var tmpId = order[oi]; order[oi] = order[oj]; order[oj] = tmpId;
    }

    for (var iter = 0; iter < iterations; iter += 1) {
      if (Date.now() - startTime > options.timeoutMs) throw new Error('layout-timeout after ' + iter + ' iterations');
      for (var m = 0; m < order.length; m += 1) {
        var id = order[m];
        var p = positionOf(positions, id);
        if (!p) continue;
        var force = { x: 0, y: 0, z: 0 };
        var addForce = function (dx, dy, dz, k) { force.x += dx * k; force.y += dy * k; force.z += dz * k; };

        // 1. logical relation clustering (pull to ideal relation length)
        (relationAdj.get(id) || []).forEach(function (otherId) {
          var q = positionOf(positions, otherId);
          if (!q) return;
          var dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z;
          var dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || EPS;
          var delta = dist - options.idealRelationLength;
          var mag = delta > 0 ? delta : delta * 0.15;
          addForce(dx / dist, dy / dist, dz / dist, (w.relation * mag) / options.idealRelationLength);
        });

        // 2. hierarchy guidance (parent/child spring, never changes mapParentId)
        var hierNeighbors = [];
        if (parentOf.has(id)) hierNeighbors.push(parentOf.get(id));
        (childrenOf.get(id) || []).forEach(function (c) { hierNeighbors.push(c); });
        hierNeighbors.forEach(function (otherId) {
          var q = positionOf(positions, otherId);
          if (!q) return;
          var dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z;
          var dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || EPS;
          var delta = dist - options.idealHierarchyLength;
          addForce(dx / dist, dy / dist, dz / dist, (w.hierarchy * delta) / options.idealHierarchyLength);
        });

        // 3. collision avoidance against every other positioned node
        for (var o = 0; o < allIds.length; o += 1) {
          var otherId = allIds[o];
          if (otherId === id) continue;
          var q = positionOf(positions, otherId);
          if (!q) continue;
          var dx = p.x - q.x, dy = p.y - q.y, dz = p.z - q.z;
          var dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || EPS;
          if (dist < options.collisionRadius * 1.4) {
            var range = options.collisionRadius * 1.4;
            var push = ((range - dist) / range) * 3.2;
            addForce(dx / dist, dy / dist, dz / dist, w.collision * push);
          }
        }

        // 4. global spatial distribution (gentle pull toward a stable target shell)
        var sum = { x: 0, y: 0, z: 0 };
        var count = 0;
        allIds.forEach(function (oid) {
          var q = positionOf(positions, oid);
          if (q) { sum.x += q.x; sum.y += q.y; sum.z += q.z; count += 1; }
        });
        if (count) {
          var center = { x: sum.x / count, y: sum.y / count, z: sum.z / count };
          var rx = baseline[id].x - center.x, ry = baseline[id].y - center.y, rz = baseline[id].z - center.z;
          var rl = Math.sqrt(rx * rx + ry * ry + rz * rz);
          if (rl < 1e-6) { rx = 0; ry = 0; rz = 1; rl = 1; }
          var target = {
            x: center.x + (rx / rl) * targetRadius,
            y: center.y + (ry / rl) * targetRadius,
            z: center.z + (rz / rl) * targetRadius
          };
          addForce(target.x - p.x, target.y - p.y, target.z - p.z, w.distribution * 0.7);
        }

        // 5. stability: stay close to the baseline position of this operation
        addForce(baseline[id].x - p.x, baseline[id].y - p.y, baseline[id].z - p.z, w.stability * 0.45);

        var fx = force.x * options.stepSize;
        var fy = force.y * options.stepSize;
        var fz = force.z * options.stepSize;
        var fl = Math.sqrt(fx * fx + fy * fy + fz * fz);
        if (!isFinite(fl)) throw new Error('non-finite force at node ' + id);
        if (fl > options.maxStep) {
          fx *= options.maxStep / fl; fy *= options.maxStep / fl; fz *= options.maxStep / fl;
        }
        positions[id] = {
          x: Number((p.x + fx).toFixed(6)),
          y: Number((p.y + fy).toFixed(6)),
          z: Number((p.z + fz).toFixed(6)),
          mode: 'auto',
          locked: false,
          status: 'placed'
        };
      }
    }

    // Deterministic collision-relaxation passes: only repulsion + weak stability.
    var relaxRange = options.collisionRadius * 1.4;
    for (var pass = 0; pass < 80; pass += 1) {
      var anyOverlap = false;
      for (var r = 0; r < movable.length; r += 1) {
        var rid = movable[r];
        var rp = positionOf(positions, rid);
        if (!rp) continue;
        var rf = { x: 0, y: 0, z: 0 };
        for (var q2 = 0; q2 < allIds.length; q2 += 1) {
          var oid = allIds[q2];
          if (oid === rid) continue;
          var oq = positionOf(positions, oid);
          if (!oq) continue;
          var ddx = rp.x - oq.x, ddy = rp.y - oq.y, ddz = rp.z - oq.z;
          var dd = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz) || EPS;
          if (dd < relaxRange) {
            anyOverlap = true;
            var rpush = ((relaxRange - dd) / relaxRange) * 3.2;
            rf.x += (ddx / dd) * w.collision * rpush;
            rf.y += (ddy / dd) * w.collision * rpush;
            rf.z += (ddz / dd) * w.collision * rpush;
          }
        }
        if (rf.x === 0 && rf.y === 0 && rf.z === 0) continue;
        rf.x += (baseline[rid].x - rp.x) * w.stability * 0.1;
        rf.y += (baseline[rid].y - rp.y) * w.stability * 0.1;
        rf.z += (baseline[rid].z - rp.z) * w.stability * 0.1;
        var sx = rf.x * options.stepSize, sy = rf.y * options.stepSize, sz = rf.z * options.stepSize;
        var sl = Math.sqrt(sx * sx + sy * sy + sz * sz);
        var maxRelax = options.maxStep * 0.75;
        if (sl > maxRelax) { sx *= maxRelax / sl; sy *= maxRelax / sl; sz *= maxRelax / sl; }
        if (!isFinite(sl)) throw new Error('non-finite relaxation force at node ' + rid);
        positions[rid] = {
          x: Number((rp.x + sx).toFixed(6)),
          y: Number((rp.y + sy).toFixed(6)),
          z: Number((rp.z + sz).toFixed(6)),
          mode: 'auto', locked: false, status: 'placed'
        };
      }
      if (!anyOverlap) break;
    }

    var changes = [];
    movable.forEach(function (id) {
      var before = baseline[id];
      var after = positions[id];
      var delta = distance(before, after);
      if (delta > 1e-6) {
        changes.push({
          nodeId: id,
          before: { x: before.x, y: before.y, z: before.z },
          after: { x: after.x, y: after.y, z: after.z },
          displacement: Number(delta.toFixed(6)),
          modeBefore: before.mode === 'manual' ? 'manual' : 'auto',
          modeAfter: 'auto'
        });
      }
    });
    changes.sort(function (a, b) { return a.nodeId.localeCompare(b.nodeId); });
    return {
      changes: changes,
      movableIds: movable.slice(),
      protectedIds: protectedIds.slice(),
      protectedDetails: protectedDetails.slice(),
      proposedPositions: positions,
      baseline: baseline
    };
  }

  function shortHash(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16);
  }

  /* Doc with one SpatialMap replaced by the given map snapshot (pure clone).
   * mapId omitted -> first map (legacy); other maps stay untouched. */
  function docWithSpatialMap(doc, mapSnapshot, mapId) {
    var d = clone(doc);
    var maps = Array.isArray(d.spatialMaps) ? d.spatialMaps : [];
    var targetId = mapId || (mapSnapshot && mapSnapshot.id) || (maps[0] && maps[0].id) || null;
    if (!maps.length) {
      d.spatialMaps = [clone(mapSnapshot)];
      return d;
    }
    var idx = targetId ? maps.findIndex(function (m) { return m && m.id === targetId; }) : -1;
    if (idx >= 0) maps[idx] = clone(mapSnapshot);
    else d.spatialMaps[0] = clone(mapSnapshot);
    return d;
  }

  function sectionImpactOf(doc, afterMap, mapId) {
    if (!G || !Array.isArray(doc.researchSections) || !doc.researchSections.length) return [];
    var afterDoc = docWithSpatialMap(doc, afterMap, mapId);
    return G.computeSectionImpact(doc, afterDoc, mapId ? { mapId: mapId } : null);
  }

  function buildPreview(op, doc, options, scopeIds, iterations, extra, mapId) {
    var targetMapId = mapId || resolveMapId(doc, undefined);
    var beforeMap = mapSnapshotOf(doc, targetMapId);
    var beforePositions = positionsOfMap(beforeMap);
    var metricsBefore = metricsFor(doc, beforePositions, null, options);
    var result = optimizePositions(doc, options, scopeIds, iterations, beforePositions);
    // After snapshot reflects exactly what applyPreview would write: only changes.
    var afterMap = clone(beforeMap);
    afterMap.nodePositions = isObj(afterMap.nodePositions) ? afterMap.nodePositions : {};
    result.changes.forEach(function (c) {
      afterMap.nodePositions[c.nodeId] = {
        x: c.after.x, y: c.after.y, z: c.after.z,
        mode: 'auto', locked: false, status: 'placed'
      };
    });
    var metricsAfter = metricsFor(doc, afterMap.nodePositions, beforePositions, options);
    var sectionImpact = sectionImpactOf(doc, afterMap, targetMapId);
    var scopeKey = scopeIds ? scopeIds.slice().sort().join(',') : '*';
    var transactionId = 'tx-' + op + '-' + options.seed + '-' + iterations + '-' + shortHash(op + '|' + targetMapId + '|' + options.seed + '|' + iterations + '|' + scopeKey + '|' + result.changes.map(function (c) { return c.nodeId; }).join(',') + '|' + sectionImpact.length);
    var preview = {
      ok: true,
      preview: true,
      applied: false,
      op: op,
      mapId: targetMapId,
      transactionId: transactionId,
      algorithmVersion: ALGORITHM_VERSION,
      seed: options.seed,
      options: clone(options),
      changes: result.changes,
      changedIds: result.changes.map(function (c) { return c.nodeId; }),
      scopeNodeIds: result.movableIds,
      protectedIds: result.protectedIds,
      protectedDetails: result.protectedDetails,
      metricsBefore: metricsBefore,
      metricsAfter: metricsAfter,
      sectionImpact: sectionImpact,
      before: { spatialMap: beforeMap },
      after: { spatialMap: afterMap },
      proposedNodePositions: afterMap.nodePositions,
      note: 'preview only — call applyPreview(doc, preview, true) to write; only the active SpatialMap.nodePositions change; sections are never modified (sectionImpact is an assessment only)'
    };
    if (extra) Object.keys(extra).forEach(function (k) { preview[k] = extra[k]; });
    return preview;
  }

  function previewGlobalOptimize(doc, rawOptions) {
    var original = isObj(doc) ? clone(doc) : doc;
    try {
      assertDoc(doc);
      var src = isObj(rawOptions) ? rawOptions : {};
      var mapId = resolveMapId(doc, src.mapId);
      var rawOpts = {};
      Object.keys(src).forEach(function (k) { if (k !== 'mapId') rawOpts[k] = src[k]; });
      var options = normalizeOptions(rawOpts);
      return buildPreview('global-optimize', doc, options, null, options.iterations, null, mapId);
    } catch (err) {
      return { ok: false, applied: false, rolledBack: true, error: String(err && err.message || err), doc: original };
    }
  }

  function previewLocalOptimize(doc, opts) {
    var original = isObj(doc) ? clone(doc) : doc;
    try {
      assertDoc(doc);
      var o = opts || {};
      if (!isObj(o)) throw new Error('local optimize options must be an object');
      var mapId = resolveMapId(doc, o.mapId);
      var seeds = Array.isArray(o.seedNodeIds) ? o.seedNodeIds : (o.nodeId ? [o.nodeId] : []);
      seeds = Array.from(new Set(seeds.filter(function (id) { return typeof id === 'string' && id; }))).sort();
      if (!seeds.length) throw new Error('local optimize requires seedNodeIds');
      var hops = o.hops === undefined ? 1 : o.hops;
      if (hops !== 'all') {
        var hn = Number(hops);
        if (!isFinite(hn) || hn < 1 || hn > 50 || Math.floor(hn) !== hn) throw new Error('hops must be an integer in [1, 50] or "all"');
        hops = hn;
      }
      var rawOptions = {};
      Object.keys(o).forEach(function (k) { if (k !== 'seedNodeIds' && k !== 'nodeId' && k !== 'hops' && k !== 'options' && k !== 'mapId') rawOptions[k] = o[k]; });
      if (o.options !== undefined) {
        if (!isObj(o.options)) throw new Error('options must be an object');
        Object.keys(o.options).forEach(function (k) { rawOptions[k] = o.options[k]; });
      }
      var options = normalizeOptions(rawOptions);
      var scope = neighborhoodIds(seeds, doc, hops);
      if (!scope.length) throw new Error('no valid seed node in document');
      var iterations = options.localIterations;
      var preview = buildPreview('local-optimize', doc, options, scope, iterations, {
        scopeAllNodeIds: scope,
        hops: hops,
        seedNodeIds: seeds
      }, mapId);
      return preview;
    } catch (err) {
      return { ok: false, applied: false, rolledBack: true, error: String(err && err.message || err), doc: original };
    }
  }

  /* Validate a preview against the current document. Any protection violation,
   * tampered snapshot, version/seed mismatch, unknown node, non-finite or
   * out-of-range coordinate is rejected. */
  function validatePreview(doc, preview) {
    var errors = [];
    function err(msg) { if (errors.length < 40) errors.push(msg); }
    if (!isObj(preview)) return { ok: false, errors: ['preview must be an object'] };
    if (preview.ok !== true || preview.preview !== true || preview.applied !== false) err('preview flags invalid');
    if (preview.op !== 'global-optimize' && preview.op !== 'local-optimize') err('preview op invalid: ' + preview.op);
    if (preview.algorithmVersion !== ALGORITHM_VERSION) err('preview algorithmVersion mismatch');
    if (!isObj(preview.options)) err('preview options missing');
    var options;
    try { options = normalizeOptions(preview.options); } catch (e) { err('preview options invalid: ' + e.message); options = null; }
    if (options) {
      if (options.seed !== preview.seed) err('preview seed mismatch');
      if (preview.options && preview.options.seed !== undefined && preview.options.seed !== options.seed) err('preview options.seed mismatch');
    }
    if (!Array.isArray(preview.sectionImpact)) err('preview sectionImpact must be an array');
    else if (G) {
      var siv = G.validateSectionImpact(preview.sectionImpact);
      if (!siv.ok) siv.errors.forEach(function (e) { err('preview ' + e); });
    }
    if (!Array.isArray(preview.changes)) { err('preview changes must be an array'); return { ok: false, errors: errors }; }
    if (Array.isArray(preview.changedIds)) {
      var expect = preview.changes.map(function (c) { return c && c.nodeId; });
      if (preview.changedIds.length !== expect.length || preview.changedIds.some(function (id, i) { return id !== expect[i]; })) {
        err('preview changedIds do not match changes');
      }
    }
    var beforeSnap = preview.before && preview.before.spatialMap && isObj(preview.before.spatialMap.nodePositions) ? preview.before.spatialMap.nodePositions : null;
    var afterSnap = preview.after && preview.after.spatialMap && isObj(preview.after.spatialMap.nodePositions) ? preview.after.spatialMap.nodePositions : null;
    if (!beforeSnap) err('preview.before.spatialMap.nodePositions missing');
    if (!afterSnap) err('preview.after.spatialMap.nodePositions missing');
    if (!beforeSnap || !afterSnap) return { ok: false, errors: errors };
    var mapId;
    if (preview.mapId !== undefined) {
      if (typeof preview.mapId !== 'string' || !preview.mapId) {
        err('preview mapId must be a non-empty string');
        mapId = null;
      } else if (Array.isArray(doc.spatialMaps) && doc.spatialMaps.length && !doc.spatialMaps.some(function (m) { return m && m.id === preview.mapId; })) {
        err('preview mapId references missing spatialMap: ' + preview.mapId);
        mapId = null;
      } else {
        mapId = preview.mapId;
      }
    } else {
      mapId = resolveMapId(doc, undefined);
    }
    var currentMap = mapSnapshotOf(doc, mapId);
    var currentPositions = positionsOfMap(currentMap);
    var nodeIds = new Set(docNodeIds(doc));
    var seen = new Set();
    var changedSet = new Set();
    preview.changes.forEach(function (change, idx) {
      if (!isObj(change) || typeof change.nodeId !== 'string' || !change.nodeId) { err('changes[' + idx + '] invalid nodeId'); return; }
      var id = change.nodeId;
      if (seen.has(id)) err('duplicate change for node ' + id);
      seen.add(id);
      changedSet.add(id);
      if (!nodeIds.has(id)) err('change references unknown node: ' + id);
      var cur = positionOf(currentPositions, id);
      if (!cur) { err('change targets unplaced or missing node: ' + id); return; }
      var curEntry = currentPositions[id];
      if (curEntry && (curEntry.status === 'locked' || curEntry.locked === true)) err('preview tries to move locked node ' + id);
      if (curEntry && curEntry.mode === 'manual' && options && !options.includeManual) err('preview tries to move protected manual node ' + id);
      if (Array.isArray(preview.protectedIds) && preview.protectedIds.indexOf(id) >= 0) err('preview tries to move a listed protected node ' + id);
      if (Array.isArray(preview.protectedDetails) && preview.protectedDetails.some(function (x) { return x && x.nodeId === id; })) {
        err('preview tries to move a protected node listed in protectedDetails ' + id);
      }
      if (!isObj(change.before) || !isFiniteNum(change.before.x) || !isFiniteNum(change.before.y) || !isFiniteNum(change.before.z)) {
        err('change.before invalid for ' + id);
      } else if (Math.abs(change.before.x - cur.x) > 1e-6 || Math.abs(change.before.y - cur.y) > 1e-6 || Math.abs(change.before.z - cur.z) > 1e-6) {
        err('change.before does not match current position for ' + id);
      }
      if (!isObj(change.after) || !isFiniteNum(change.after.x) || !isFiniteNum(change.after.y) || !isFiniteNum(change.after.z)) {
        err('change.after invalid for ' + id);
        return;
      }
      if (Math.abs(change.after.x) > MAX_COORD || Math.abs(change.after.y) > MAX_COORD || Math.abs(change.after.z) > MAX_COORD) {
        err('change.after out of range for ' + id);
      }
      var snapAfter = positionOf(afterSnap, id);
      if (!snapAfter || Math.abs(snapAfter.x - change.after.x) > 1e-6 || Math.abs(snapAfter.y - change.after.y) > 1e-6 || Math.abs(snapAfter.z - change.after.z) > 1e-6) {
        err('preview.after snapshot does not match change.after for ' + id);
      }
      var snapBefore = positionOf(beforeSnap, id);
      if (!snapBefore || Math.abs(snapBefore.x - cur.x) > 1e-6 || Math.abs(snapBefore.y - cur.y) > 1e-6 || Math.abs(snapBefore.z - cur.z) > 1e-6) {
        err('preview.before snapshot does not match current position for ' + id);
      }
    });
    // After snapshot must not introduce unknown nodes or unlisted position changes.
    Object.keys(afterSnap).forEach(function (id) {
      if (!nodeIds.has(id)) { err('preview.after snapshot references unknown node: ' + id); return; }
      var afterPos = positionOf(afterSnap, id);
      var beforePos = positionOf(beforeSnap, id);
      if (changedSet.has(id)) return;
      if (!afterPos && !beforePos) return;
      if (!afterPos || !beforePos) { err('preview.after snapshot changes unlisted node: ' + id); return; }
      if (Math.abs(afterPos.x - beforePos.x) > 1e-6 || Math.abs(afterPos.y - beforePos.y) > 1e-6 || Math.abs(afterPos.z - beforePos.z) > 1e-6) {
        err('preview.after snapshot changes unlisted node: ' + id);
      }
    });
    // Before snapshot must not introduce unknown nodes.
    Object.keys(beforeSnap).forEach(function (id) {
      if (!nodeIds.has(id)) err('preview.before snapshot references unknown node: ' + id);
    });
    // Phase 4 anti-tamper: sectionImpact must exactly match the impact computed
    // from the current document (before) and the preview after positions.
    if (G && Array.isArray(preview.sectionImpact)) {
      try {
        var expectedAfterDoc = docWithSpatialMap(doc, preview.after.spatialMap, mapId);
        var expectedImpact = G.computeSectionImpact(doc, expectedAfterDoc, mapId ? { mapId: mapId } : null);
        if (JSON.stringify(expectedImpact) !== JSON.stringify(preview.sectionImpact)) {
          err('preview sectionImpact does not match the section impact computed from before/after positions');
        }
      } catch (e) {
        err('preview sectionImpact cannot be verified: ' + String(e && e.message || e));
      }
    }
    return { ok: errors.length === 0, errors: errors };
  }

  function applyPreview(doc, preview, confirm) {
    var original = isObj(doc) ? clone(doc) : doc;
    try {
      assertDoc(doc);
      var confirmed = confirm === true || !!(confirm && confirm.confirm === true);
      if (!confirmed) return { ok: false, applied: false, error: 'confirmation-required', rolledBack: true, doc: original };
      var check = validatePreview(doc, preview);
      if (!check.ok) {
        return { ok: false, applied: false, error: 'invalid-preview: ' + check.errors.join('; '), errors: check.errors, rolledBack: true, doc: original };
      }
      var options = normalizeOptions(preview.options);
      var mapId = preview.mapId !== undefined ? preview.mapId : resolveMapId(doc, undefined);
      var d = clone(doc);
      if (!Array.isArray(d.spatialMaps) || !d.spatialMaps.length) d.spatialMaps = [mapSnapshotOf(doc, mapId)];
      var map = d.spatialMaps.find(function (m) { return m && m.id === mapId; });
      if (!map) {
        map = mapSnapshotOf(doc, mapId);
        d.spatialMaps.push(map);
      }
      if (!isObj(map.nodePositions)) map.nodePositions = {};
      var beforeMap = mapSnapshotOf(doc, mapId);
      var beforePositions = positionsOfMap(beforeMap);
      var appliedChanges = [];
      preview.changes.forEach(function (change) {
        var current = positionOf(beforePositions, change.nodeId);
        map.nodePositions[change.nodeId] = {
          x: change.after.x, y: change.after.y, z: change.after.z,
          mode: 'auto', locked: false, status: 'placed'
        };
        appliedChanges.push({
          nodeId: change.nodeId,
          before: { x: current.x, y: current.y, z: current.z },
          after: { x: change.after.x, y: change.after.y, z: change.after.z },
          displacement: change.displacement !== undefined ? change.displacement : Number(distance(current, change.after).toFixed(6)),
          modeBefore: change.modeBefore || 'auto',
          modeAfter: 'auto'
        });
      });
      appliedChanges.sort(function (a, b) { return a.nodeId.localeCompare(b.nodeId); });
      var afterMap = clone(map);
      return {
        ok: true,
        applied: true,
        preview: false,
        op: preview.op,
        mapId: mapId,
        transactionId: preview.transactionId,
        algorithmVersion: preview.algorithmVersion,
        seed: preview.seed,
        options: clone(options),
        changes: appliedChanges,
        changedIds: appliedChanges.map(function (c) { return c.nodeId; }),
        protectedIds: Array.isArray(preview.protectedIds) ? preview.protectedIds.slice() : [],
        sectionImpact: clone(preview.sectionImpact),
        doc: d,
        before: { spatialMap: beforeMap },
        after: { spatialMap: afterMap },
        metricsBefore: metricsFor(doc, beforePositions, null, options),
        metricsAfter: metricsFor(d, map.nodePositions, beforePositions, options)
      };
    } catch (err) {
      return { ok: false, applied: false, error: String(err && err.message || err), rolledBack: true, doc: original };
    }
  }

  function initializeLayout(doc, rawOptions) {
    var original = isObj(doc) ? clone(doc) : doc;
    try {
      assertDoc(doc);
      var src = isObj(rawOptions) ? rawOptions : {};
      var mapId = resolveMapId(doc, src.mapId);
      var rawOpts = {};
      Object.keys(src).forEach(function (k) { if (k !== 'mapId') rawOpts[k] = src[k]; });
      var options = normalizeOptions(rawOpts);
      var beforeMap = mapSnapshotOf(doc, mapId);
      var positions = clone(positionsOfMap(beforeMap));
      var rng = mulberry32(options.seed);
      var nodeIds = docNodeIds(doc);
      var existingIds = nodeIds.filter(function (id) { return !!positionOf(positions, id); });
      var unplacedIds = nodeIds.filter(function (id) { return !positionOf(positions, id); });
      if (nodeIds.length > options.maxNodes) throw new Error('too-many-nodes: ' + nodeIds.length + ' > maxNodes ' + options.maxNodes);

      // Anchor around existing placed nodes when present, otherwise origin.
      var center = { x: 0, y: 0, z: 0 };
      var baseRadius = 2.2;
      if (existingIds.length) {
        existingIds.forEach(function (id) {
          var p = positionOf(positions, id);
          center.x += p.x; center.y += p.y; center.z += p.z;
        });
        center.x /= existingIds.length; center.y /= existingIds.length; center.z /= existingIds.length;
        var maxR = 0;
        existingIds.forEach(function (id) {
          var p = positionOf(positions, id);
          maxR = Math.max(maxR, distance(p, center));
        });
        baseRadius = Math.max(2.2, maxR + 1.1);
      }

      var changedIds = [];
      var changes = [];
      var PER_SHELL = 24;
      unplacedIds.forEach(function (id, index) {
        var shell = Math.floor(index / PER_SHELL);
        var shellStart = shell * PER_SHELL;
        var shellCount = Math.min(PER_SHELL, unplacedIds.length - shellStart);
        var j = index - shellStart;
        var phi = Math.acos(1 - 2 * ((j + 0.5) / Math.max(1, shellCount)));
        var theta = Math.PI * (1 + Math.sqrt(5)) * (index + 1) + rng() * 0.35;
        var r = baseRadius + shell * 0.85 + rng() * 0.25;
        var pos = {
          x: Number((center.x + r * Math.sin(phi) * Math.cos(theta)).toFixed(6)),
          y: Number((center.y + r * Math.sin(phi) * Math.sin(theta)).toFixed(6)),
          z: Number((center.z + r * Math.cos(phi) * 0.75).toFixed(6)),
          mode: 'auto',
          locked: false,
          status: 'placed'
        };
        if (!isFiniteNum(pos.x) || !isFiniteNum(pos.y) || !isFiniteNum(pos.z)) throw new Error('non-finite initialized position at ' + id);
        positions[id] = pos;
        changedIds.push(id);
        changes.push({
          nodeId: id,
          before: null,
          after: { x: pos.x, y: pos.y, z: pos.z },
          displacement: null,
          modeBefore: null,
          modeAfter: 'auto'
        });
      });
      changedIds.sort();
      changes.sort(function (a, b) { return a.nodeId.localeCompare(b.nodeId); });

      var afterMap = clone(beforeMap);
      afterMap.nodePositions = positions;
      var d = clone(doc);
      if (!Array.isArray(d.spatialMaps) || !d.spatialMaps.length) d.spatialMaps = [clone(afterMap)];
      else {
        var mapIdx = d.spatialMaps.findIndex(function (m) { return m && m.id === mapId; });
        if (mapIdx >= 0) d.spatialMaps[mapIdx] = clone(afterMap);
        else d.spatialMaps[0] = clone(afterMap);
      }
      var initSectionImpact = (G && Array.isArray(doc.researchSections) && doc.researchSections.length)
        ? G.computeSectionImpact(doc, d, { mapId: mapId }) : [];
      return {
        ok: true,
        applied: true,
        preview: false,
        op: 'initialize',
        mapId: mapId,
        transactionId: 'tx-initialize-' + options.seed,
        algorithmVersion: ALGORITHM_VERSION,
        seed: options.seed,
        options: clone(options),
        changes: changes,
        changedIds: changedIds,
        protectedIds: [],
        sectionImpact: initSectionImpact,
        doc: d,
        before: { spatialMap: beforeMap },
        after: { spatialMap: afterMap },
        metricsBefore: metricsFor(doc, positionsOfMap(beforeMap), null, options),
        metricsAfter: metricsFor(d, positions, positionsOfMap(beforeMap), options)
      };
    } catch (err) {
      return { ok: false, applied: false, error: String(err && err.message || err), rolledBack: true, doc: original };
    }
  }

  function rollbackTransaction(tx) {
    if (!tx || !tx.before || !tx.before.spatialMap) return null;
    return clone(tx.before.spatialMap);
  }

  function undoTransaction(doc, tx) {
    var original = isObj(doc) ? clone(doc) : doc;
    if (!tx || !tx.before || !tx.before.spatialMap) return { ok: false, error: 'transaction has no before snapshot', doc: original };
    var d = clone(doc);
    var mapId = tx.mapId || (tx.before.spatialMap && tx.before.spatialMap.id) || resolveMapId(doc, undefined);
    if (!Array.isArray(d.spatialMaps) || !d.spatialMaps.length) d.spatialMaps = [clone(tx.before.spatialMap)];
    else {
      var idx = d.spatialMaps.findIndex(function (m) { return m && m.id === mapId; });
      if (idx >= 0) d.spatialMaps[idx] = clone(tx.before.spatialMap);
      else d.spatialMaps[0] = clone(tx.before.spatialMap);
    }
    return { ok: true, op: 'undo', mapId: mapId, undoneTransactionId: tx.transactionId || null, doc: d };
  }

  function redoTransaction(doc, tx) {
    var original = isObj(doc) ? clone(doc) : doc;
    if (!tx || !tx.after || !tx.after.spatialMap) return { ok: false, error: 'transaction has no after snapshot', doc: original };
    var d = clone(doc);
    var mapId = tx.mapId || (tx.after.spatialMap && tx.after.spatialMap.id) || resolveMapId(doc, undefined);
    if (!Array.isArray(d.spatialMaps) || !d.spatialMaps.length) d.spatialMaps = [clone(tx.after.spatialMap)];
    else {
      var idx = d.spatialMaps.findIndex(function (m) { return m && m.id === mapId; });
      if (idx >= 0) d.spatialMaps[idx] = clone(tx.after.spatialMap);
      else d.spatialMaps[0] = clone(tx.after.spatialMap);
    }
    return { ok: true, op: 'redo', mapId: mapId, redoneTransactionId: tx.transactionId || null, doc: d };
  }

  function runLocalOptimize(doc, opts, confirm) {
    var preview = previewLocalOptimize(doc, opts);
    if (!preview.ok) return preview;
    return applyPreview(doc, preview, confirm);
  }

  function runGlobalOptimize(doc, rawOptions, confirm) {
    var preview = previewGlobalOptimize(doc, rawOptions);
    if (!preview.ok) return preview;
    return applyPreview(doc, preview, confirm);
  }

  return {
    ALGORITHM_VERSION: ALGORITHM_VERSION,
    DEFAULT_OPTIONS: DEFAULT_OPTIONS,
    MAX_COORD: MAX_COORD,
    normalizeOptions: normalizeOptions,
    validateDoc: validateDoc,
    resolveMapId: resolveMapId,
    mapSnapshotOf: mapSnapshotOf,
    snapshotSpatialMap: snapshotSpatialMap,
    restoreSpatialMap: restoreSpatialMap,
    stableNodeIds: stableNodeIds,
    placedIds: placedIds,
    hierarchyEdges: hierarchyEdges,
    neighborhoodIds: neighborhoodIds,
    computeMetrics: computeMetrics,
    initializeLayout: initializeLayout,
    previewLocalOptimize: previewLocalOptimize,
    previewGlobalOptimize: previewGlobalOptimize,
    validatePreview: validatePreview,
    applyPreview: applyPreview,
    rollbackTransaction: rollbackTransaction,
    undoTransaction: undoTransaction,
    redoTransaction: redoTransaction,
    runLocalOptimize: runLocalOptimize,
    runGlobalOptimize: runGlobalOptimize
  };
});
