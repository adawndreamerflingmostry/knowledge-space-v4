/*
 * Knowledge Space v4 · Phase 3 — Three.js r128 3D scene controller (vendored, no CDN).
 * Renders SpatialMap positions only; filters/selection/camera are view state and
 * never write the document. All pure helpers come from V4SpatialScene.
 */
(function () {
  'use strict';

  var S = window.V4SpatialScene;
  var G = window.V4SectionGeometry || null;
  var E = window.V4SpatialEdit || null;
  var PX = window.V4ProcessUtils || null;
  var DIM_R = 0.03, DIM_G = 0.05, DIM_B = 0.09;
  var TOOLS_SAFE = E ? E.TOOLS : ['browse', 'move-node', 'move-section', 'rotate-section'];
  var THREE_OK = typeof window.THREE !== 'undefined';
  var NODE_RADIUS = 0.22;
  var TYPE_LABELS = {
    note: '笔记', concept: '概念', theory: '理论', question: '问题',
    task: '任务', source: '来源', folder: '文件夹', other: '其他'
  };
  var FALLBACK_MESSAGE = 'WebGL / Three.js 不可用，3D 视图已降级；2D 导图仍可正常使用。';

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function create(opts) {
    var o = opts || {};
    var canvas = o.canvas;
    var labelsEl = o.labelsEl;
    var fallbackEl = o.fallbackEl || null;
    var onSelect = typeof o.onSelect === 'function' ? o.onSelect : function () {};
    var onSectionClick = typeof o.onSectionClick === 'function' ? o.onSectionClick : function () {};
    var onEditDragStart = typeof o.onEditDragStart === 'function' ? o.onEditDragStart : function () { return true; };
    var onEditPreview = typeof o.onEditPreview === 'function' ? o.onEditPreview : function () {};
    var onEditCommit = typeof o.onEditCommit === 'function' ? o.onEditCommit : function () {};
    var onEditCancel = typeof o.onEditCancel === 'function' ? o.onEditCancel : function () {};
    var onEditBlocked = typeof o.onEditBlocked === 'function' ? o.onEditBlocked : function () {};
    var onEditHover = typeof o.onEditHover === 'function' ? o.onEditHover : function () {};
    var onProcessSelect = typeof o.onProcessSelect === 'function' ? o.onProcessSelect : function () {};
    var forceNoWebgl = o.forceNoWebgl === true;

    var available = false;
    var fallbackReason = '';
    var renderer = null, scene = null, camera = null, raycaster = null;
    var axesGroup = null, sectionsGroup = null, structureGroup = null, edgesGroup = null, nodesGroup = null, ghostsGroup = null, handlesGroup = null, processesGroup = null;
    var nodeObjects = new Map();
    var edgeObjects = [];
    var structureObjects = [];
    var processObjects = [];
    var processLabelObjects = [];
    var processInfo = { anchored: [], unanchored: [] };
    var nbCache = { key: '', value: null };
    var compactNodes = null;
    var lastBuildMs = 0;
    var lastRenderMs = 0;
    var firstRenderMs = null;
    var lastLabelMs = 0;
    var needsRender = true;
    var edgeLabelObjects = [];
    var ghostObjects = [];
    var sectionObjects = [];
    var sectionLabelObjects = [];
    var sectionMarkerObjects = [];
    var pinnedProjectionObjects = [];
    var intersectionMarkerObjects = [];
    var cameraState = { target: null, radius: 12, yaw: 0.72, pitch: 0.42 };
    var model = null;
    var active = false;
    var hoverId = null;
    var lastDoc = null;
    var lastFilterSig = '';
    var lastPreviewSig = '';
    var lastGraph = null;
    var lastSize = { w: 0, h: 0 };
    var drag = null;
    var visibleLabelCount = 0;
    var handlePickables = [];
    var editHandles = [];
    var editDrag = null;
    var editState = {
      tool: 'browse', constraint: 'xy', snap: 0.25, angleSnap: 15,
      readonly: false, sectionSelectedId: null
    };
    var lastHiddenSet = new Set();
    var lastVisiblePlacedSet = new Set();
    var lastPointer = null;
    var editRafPending = false;
    var pendingPointerEvent = null;
    var lastDragEndAt = 0;
    var touchPoints3d = new Map();
    var touchPinch3d = null;
    var touchSession3d = false;
    var touchSuppressTapUntil = 0;

    function fallback(reason) {
      available = false;
      fallbackReason = reason || FALLBACK_MESSAGE;
      if (canvas) canvas.hidden = true;
      if (labelsEl) labelsEl.hidden = true;
      if (fallbackEl) {
        fallbackEl.hidden = false;
        fallbackEl.textContent = reason || FALLBACK_MESSAGE;
      }
    }

    function init() {
      if (forceNoWebgl) { fallback('WebGL 已按测试参数禁用（?nowebgl=1），3D 视图已降级；2D 导图仍可正常使用。'); return; }
      if (!THREE_OK) { fallback('未加载 Three.js（vendor/three.min.js），3D 视图已降级；2D 导图仍可正常使用。'); return; }
      try {
        renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: false, preserveDrawingBuffer: true });
        if (!renderer || !renderer.getContext()) throw new Error('WebGL context unavailable');
      } catch (e) {
        fallback('WebGL 不可用（' + (e && e.message ? e.message : 'context creation failed') + '），3D 视图已降级；2D 导图仍可正常使用。');
        return;
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      // The 3D section is hidden while in 2D mode; pre-size the drawing buffer to the
      // 2D canvas container (same flex area) so the first 2D→3D switch does not trigger
      // a slow backing-store reallocation (measured multi-second in software WebGL).
      var wrap2d = document.getElementById('canvasWrap');
      var initW = canvas.clientWidth || (wrap2d && wrap2d.clientWidth) || window.innerWidth || 900;
      var initH = canvas.clientHeight || (wrap2d && wrap2d.clientHeight) || window.innerHeight || 600;
      renderer.setSize(initW, initH, false);
      lastSize = { w: initW, h: initH };
      scene = new THREE.Scene();
      scene.background = new THREE.Color(0x070b16);
      camera = new THREE.PerspectiveCamera(45, initW / initH, 0.05, 500);
      camera.up.set(0, 0, 1);
      scene.add(new THREE.AmbientLight(0xffffff, 0.78));
      var dir = new THREE.DirectionalLight(0xffffff, 0.72);
      dir.position.set(6, -7, 9);
      scene.add(dir);
      var dir2 = new THREE.DirectionalLight(0x88aaff, 0.35);
      dir2.position.set(-7, 5, -4);
      scene.add(dir2);
      axesGroup = new THREE.Group();
      sectionsGroup = new THREE.Group();
      structureGroup = new THREE.Group();
      edgesGroup = new THREE.Group();
      nodesGroup = new THREE.Group();
      ghostsGroup = new THREE.Group();
      handlesGroup = new THREE.Group();
      processesGroup = new THREE.Group();
      scene.add(axesGroup, sectionsGroup, structureGroup, edgesGroup, nodesGroup, ghostsGroup, handlesGroup, processesGroup);
      raycaster = new THREE.Raycaster();
      cameraState.target = new THREE.Vector3(0, 0, 0);
      buildAxes();
      bindPointer();
      available = true;
      updateCamera();
      if (fallbackEl) fallbackEl.hidden = true;
      if (canvas) canvas.hidden = false;
      if (labelsEl) labelsEl.hidden = false;
      window.requestAnimationFrame(loop);
    }

    function buildAxes() {
      var geo = S.buildGridGeometry({ extent: 8, step: 1, z: 0 });
      var pts = [];
      geo.grid.forEach(function (seg) {
        pts.push(new THREE.Vector3(seg[0], seg[1], seg[2]));
        pts.push(new THREE.Vector3(seg[3], seg[4], seg[5]));
      });
      var gridGeo = new THREE.BufferGeometry().setFromPoints(pts);
      var gridMat = new THREE.LineBasicMaterial({ color: 0x1c2740, transparent: true, opacity: 0.75 });
      axesGroup.add(new THREE.LineSegments(gridGeo, gridMat));
      geo.axes.forEach(function (ax) {
        var g = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(ax.from[0], ax.from[1], ax.from[2]),
          new THREE.Vector3(ax.to[0], ax.to[1], ax.to[2])
        ]);
        var m = new THREE.LineBasicMaterial({ color: new THREE.Color(ax.color), transparent: true, opacity: 0.85 });
        axesGroup.add(new THREE.Line(g, m));
      });
    }

    function updateCamera() {
      if (!available) return;
      needsRender = true;
      var cp = Math.cos(cameraState.pitch), sp = Math.sin(cameraState.pitch);
      camera.position.set(
        cameraState.target.x + cameraState.radius * cp * Math.cos(cameraState.yaw),
        cameraState.target.y + cameraState.radius * cp * Math.sin(cameraState.yaw),
        cameraState.target.z + cameraState.radius * sp
      );
      camera.up.set(0, 0, 1);
      camera.lookAt(cameraState.target);
      camera.updateMatrixWorld();
    }

    function disposeGroup(group) {
      if (!group) return;
      group.traverse(function (obj) {
        if (obj.geometry && typeof obj.geometry.dispose === 'function') obj.geometry.dispose();
        if (obj.material) {
          if (Array.isArray(obj.material)) obj.material.forEach(function (m) { if (m && m.dispose) m.dispose(); });
          else if (obj.material.dispose) obj.material.dispose();
        }
      });
      while (group.children.length) group.remove(group.children[0]);
    }

    function nodeMapOf(doc) {
      var map = new Map();
      (doc.nodes || []).forEach(function (n) { if (n && n.id) map.set(n.id, n); });
      return map;
    }

    /* Phase 5E: active SpatialMap id (view state passed via model.mapId; legacy -> first map). */
    function activeMapIdOf() {
      if (model && model.mapId) return model.mapId;
      var doc = model && model.doc;
      var maps = doc && Array.isArray(doc.spatialMaps) ? doc.spatialMaps : [];
      return maps[0] && maps[0].id ? maps[0].id : 'map-main';
    }

    function labelHtml(node, pos, hidden, secBadges) {
      var badges = '';
      badges += '<span class="nl3-type">' + escapeHtml(TYPE_LABELS[node.type] || node.type || '其他') + '</span>';
      if (node.metadata && node.metadata.emphasis) badges += '<span class="nl3-badge emphasis">重点</span>';
      if (pos.locked) badges += '<span class="nl3-badge locked">锁</span>';
      else if (pos.mode === 'manual') badges += '<span class="nl3-badge manual">手动</span>';
      if (hidden) badges += '<span class="nl3-badge hidden">隐藏</span>';
      if (secBadges) {
        if (secBadges.pinned) badges += '<span class="nl3-badge sec-pinned">关联</span>';
        if (secBadges.intersection === 'geometric') badges += '<span class="nl3-badge sec-inter-geo">几何交点</span>';
        else if (secBadges.intersection === 'associated') badges += '<span class="nl3-badge sec-inter-assoc">关联交点</span>';
      }
      return '<span class="nl3-title">' + escapeHtml(node.title || '（无标题）') + '</span><span class="nl3-badges">' + badges + '</span>';
    }

    function sectionExtentOf(section) {
      var e = section && section.plane && section.plane.extent;
      if (e && typeof e.u === 'number' && e.u > 0 && typeof e.v === 'number' && e.v > 0) return { u: e.u, v: e.v };
      return { u: 6, v: 4.4 };
    }

    function planeMatrixOf(section) {
      var p = section.plane;
      var u = new THREE.Vector3(p.basisU[0], p.basisU[1], p.basisU[2]);
      var v = new THREE.Vector3(p.basisV[0], p.basisV[1], p.basisV[2]);
      var n = new THREE.Vector3(p.normal[0], p.normal[1], p.normal[2]);
      var m = new THREE.Matrix4().makeBasis(u, v, n);
      m.setPosition(new THREE.Vector3(p.origin[0], p.origin[1], p.origin[2]));
      return m;
    }

    function addSectionMarker(mesh, baseOpacity) {
      mesh.userData.baseOpacity = baseOpacity;
      sectionsGroup.add(mesh);
      sectionMarkerObjects.push({ mesh: mesh, material: mesh.material, baseOpacity: baseOpacity });
    }

    function buildSections(doc, byId, visiblePlacedSet, hiddenSet) {
      sectionObjects = [];
      sectionLabelObjects = [];
      sectionMarkerObjects = [];
      pinnedProjectionObjects = [];
      intersectionMarkerObjects = [];
      if (!G || !model || model.showSections === false) return;
      var mapId = activeMapIdOf();
      var sections = (doc.researchSections || []).filter(function (s) {
        return s && s.visible !== false && ((s.mapId || 'map-main') === mapId);
      });
      if (!sections.length) return;
      var selectedSectionId = currentSectionSelectedId();
      var inter = null;
      try { inter = G.analyzeIntersections(doc, { mapId: mapId }); } catch (e) { inter = { byNode: {} }; }
      var seenGeoInter = new Set();
      var seenAssocInter = new Set();
      sections.forEach(function (section) {
        var ext = sectionExtentOf(section);
        var color = new THREE.Color(section.color || '#5b8cff');
        var mat4 = planeMatrixOf(section);
        var origin = section.plane.origin;
        var isSelSection = selectedSectionId === section.id;
        var geo = new THREE.PlaneGeometry(ext.u * 2, ext.v * 2, 1, 1);
        var mat = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: isSelSection ? 0.28 : 0.13, side: THREE.DoubleSide, depthWrite: false });
        var mesh = new THREE.Mesh(geo, mat);
        mesh.matrixAutoUpdate = false;
        mesh.matrix.copy(mat4);
        mesh.matrixWorldNeedsUpdate = true;
        mesh.updateMatrixWorld(true);
        mesh.renderOrder = 1;
        mesh.userData.sectionId = section.id;
        sectionsGroup.add(mesh);
        var corners = [[-ext.u, -ext.v], [ext.u, -ext.v], [ext.u, ext.v], [-ext.u, ext.v], [-ext.u, -ext.v]];
        var pts = corners.map(function (c) { return new THREE.Vector3(c[0], c[1], 0).applyMatrix4(mat4); });
        var borderMat = new THREE.LineBasicMaterial({ color: color, transparent: true, opacity: isSelSection ? 1 : 0.85 });
        var border = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), borderMat);
        border.matrixAutoUpdate = false;
        border.matrix.copy(mat4);
        border.matrixWorldNeedsUpdate = true;
        border.updateMatrixWorld(true);
        sectionsGroup.add(border);
        sectionObjects.push({ sectionId: section.id, mesh: mesh, border: border, materials: [mat, borderMat], section: section });
        if (labelsEl) {
          var labelEl = document.createElement('div');
          labelEl.className = 'section-label3d' + (isSelSection ? ' is-selected' : '');
          labelEl.dataset.sectionId = section.id;
          labelEl.innerHTML = '<i style="background:' + escapeHtml(section.color || '#5b8cff') + '"></i>' + escapeHtml(section.name || section.id);
          labelEl.addEventListener('pointerdown', function (ev) {
            if (ev.button !== 0) return;
            var edit = editState || {};
            if (edit.readonly || edit.tool !== 'move-section') return;
            if (currentSectionSelectedId() !== section.id) return;
            ev.preventDefault();
            ev.stopPropagation();
            startSectionDrag({ id: 'section-move-center', kind: 'move-center', sectionId: section.id }, ev);
          });
          labelEl.addEventListener('click', function (ev) {
            ev.stopPropagation();
            if (Date.now() - lastDragEndAt < 250) return;
            onSectionClick(section.id);
          });
          labelsEl.appendChild(labelEl);
          sectionLabelObjects.push({ sectionId: section.id, labelEl: labelEl, position: { x: origin[0], y: origin[1], z: origin[2] } });
        }
        var mem = null;
        try { mem = G.sectionMembership(section, doc); } catch (e) { mem = null; }
        if (!mem) return;
        // geometric members: colored ring on the plane at the projected foot
        mem.geometric.forEach(function (id) {
          if (!visiblePlacedSet.has(id)) return;
          var pos = S.positionOf(doc, id, mapId);
          if (!pos) return;
          var interEntry = inter.byNode[id] || null;
          var isGeoInter = !!(interEntry && interEntry.kind === 'geometric');
          var ringColor = isGeoInter ? new THREE.Color(0xffd166) : color;
          var ring = new THREE.Mesh(
            new THREE.RingGeometry(isGeoInter ? 0.34 : 0.27, isGeoInter ? 0.42 : 0.33, 24),
            new THREE.MeshBasicMaterial({ color: ringColor, side: THREE.DoubleSide, transparent: true, opacity: 0.9, depthWrite: false })
          );
          var proj = G.projectPointToPlane(pos, section);
          var local = new THREE.Matrix4().makeTranslation(proj.u, proj.v, 0);
          ring.matrixAutoUpdate = false;
          ring.matrix.copy(mat4).multiply(local);
          ring.matrixWorldNeedsUpdate = true;
          ring.updateMatrixWorld(true);
          ring.renderOrder = 2;
          addSectionMarker(ring, 0.9);
          if (isGeoInter && !seenGeoInter.has(id)) {
            seenGeoInter.add(id);
            var torus = new THREE.Mesh(
              new THREE.TorusGeometry(0.44, 0.035, 8, 40),
              new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.95 })
            );
            torus.position.set(pos.x, pos.y, pos.z);
            sectionsGroup.add(torus);
            intersectionMarkerObjects.push({ mesh: torus, material: torus.material, nodeId: id, kind: 'geometric', baseOpacity: 0.95 });
          }
        });
        // pinned (associated) members: dashed projection line + diamond marker; real 3D position untouched
        mem.projected.forEach(function (id) {
          if (!visiblePlacedSet.has(id)) return;
          var pos = S.positionOf(doc, id, mapId);
          if (!pos) return;
          var proj = G.projectPointToPlane(pos, section);
          var foot = proj.point;
          var lineMat = new THREE.LineDashedMaterial({ color: color, transparent: true, opacity: 0.8, dashSize: 0.14, gapSize: 0.09 });
          var lineGeo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(pos.x, pos.y, pos.z),
            new THREE.Vector3(foot.x, foot.y, foot.z)
          ]);
          var line = new THREE.Line(lineGeo, lineMat);
          line.computeLineDistances();
          line.renderOrder = 2;
          sectionsGroup.add(line);
          pinnedProjectionObjects.push({ sectionId: section.id, nodeId: id, line: line, material: lineMat, baseOpacity: 0.8 });
          var diamond = new THREE.Mesh(
            new THREE.OctahedronGeometry(0.13, 0),
            new THREE.MeshBasicMaterial({ color: 0xc084fc, wireframe: true, transparent: true, opacity: 0.95 })
          );
          diamond.position.set(foot.x, foot.y, foot.z);
          diamond.renderOrder = 2;
          addSectionMarker(diamond, 0.95);
          var interEntry = inter.byNode[id] || null;
          if (interEntry && interEntry.kind === 'associated' && !seenAssocInter.has(id)) {
            seenAssocInter.add(id);
            var atorus = new THREE.Mesh(
              new THREE.TorusGeometry(0.4, 0.03, 8, 36),
              new THREE.MeshBasicMaterial({ color: 0xc084fc, transparent: true, opacity: 0.9 })
            );
            atorus.position.set(pos.x, pos.y, pos.z);
            sectionsGroup.add(atorus);
            intersectionMarkerObjects.push({ mesh: atorus, material: atorus.material, nodeId: id, kind: 'associated', baseOpacity: 0.9 });
          }
        });
      });
    }

    /* Phase 5D perf: compact relation geometry = one batched LineSegments per relation type
     * (curves + arrowheads as line segments with per-vertex color for dimming). */
    function buildRelationsCompact(graph, positions) {
      var batches = new Map();
      function batchFor(type) {
        var b = batches.get(type);
        if (!b) { b = { pos: [], col: [], ranges: [], geometry: null, material: null }; batches.set(type, b); }
        return b;
      }
      graph.relations.forEach(function (rel) {
        var a = positions[rel.from], b = positions[rel.to];
        if (!a || !b) return;
        var start = new THREE.Vector3(a.x, a.y, a.z);
        var end = new THREE.Vector3(b.x, b.y, b.z);
        var dir = end.clone().sub(start);
        var len = dir.length();
        if (len < 1e-4) return;
        var mid = start.clone().add(end).multiplyScalar(0.5);
        var side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 0, 1));
        if (side.length() < 1e-4) side.set(1, 0, 0);
        side.normalize();
        var ctrl = mid.clone().addScaledVector(side, 0.16 + len * 0.07).add(new THREE.Vector3(0, 0, 0.1));
        var curve = new THREE.QuadraticBezierCurve3(start, ctrl, end);
        var style = S.relationStyle(rel.type);
        var color = new THREE.Color(style.color);
        var batch = batchFor(rel.type);
        var startVertex = batch.pos.length / 3;
        function pushSeg(p1, p2) {
          batch.pos.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
          batch.col.push(color.r, color.g, color.b, color.r, color.g, color.b);
        }
        var pts = curve.getPoints(12);
        for (var i = 0; i < pts.length - 1; i += 1) pushSeg(pts[i], pts[i + 1]);
        function addArrowLine(point, tangent, reverse) {
          var t = tangent.clone().normalize();
          if (reverse) t.multiplyScalar(-1);
          var up = Math.abs(t.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
          var sidev = new THREE.Vector3().crossVectors(t, up).normalize();
          var back = point.clone().addScaledVector(t, -0.22);
          pushSeg(point, back.clone().addScaledVector(sidev, 0.075));
          pushSeg(point, back.clone().addScaledVector(sidev, -0.075));
        }
        if (style.arrow === 'end' || style.arrow === 'both') addArrowLine(curve.getPoint(0.96), curve.getTangent(0.98), false);
        if (style.arrow === 'both') addArrowLine(curve.getPoint(0.04), curve.getTangent(0.02), true);
        var count = batch.pos.length / 3 - startVertex;
        edgeObjects.push({ relationId: rel.id, type: rel.type, materials: [], baseOpacities: [], batch: batch, range: { start: startVertex, count: count }, baseColor: color, dimmed: false });
      });
      batches.forEach(function (batch) {
        var geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(batch.pos, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(batch.col, 3));
        var mat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9 });
        var line = new THREE.LineSegments(geo, mat);
        edgesGroup.add(line);
        batch.geometry = geo;
        batch.material = mat;
      });
    }

    function buildStructureCompact(graph, positions) {
      var batch = { pos: [], col: [], geometry: null, material: null };
      var st = S.STRUCTURE_STYLE;
      var color = new THREE.Color(st.color);
      function pushSeg(p1, p2) {
        batch.pos.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
        batch.col.push(color.r, color.g, color.b, color.r, color.g, color.b);
      }
      graph.structureEdges.forEach(function (edge) {
        var a = positions[edge.parentId], b = positions[edge.childId];
        if (!a || !b) return;
        var start = new THREE.Vector3(a.x, a.y, a.z);
        var end = new THREE.Vector3(b.x, b.y, b.z);
        var dir = end.clone().sub(start);
        var len = dir.length();
        if (len < 1e-4) return;
        var startVertex = batch.pos.length / 3;
        pushSeg(start, end);
        var t = dir.clone().normalize();
        var p = start.clone().addScaledVector(dir, 0.94);
        var up = Math.abs(t.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
        var sidev = new THREE.Vector3().crossVectors(t, up).normalize();
        var back = p.clone().addScaledVector(t, -0.16);
        pushSeg(p, back.clone().addScaledVector(sidev, 0.055));
        pushSeg(p, back.clone().addScaledVector(sidev, -0.055));
        var count = batch.pos.length / 3 - startVertex;
        structureObjects.push({ edgeId: edge.id, parentId: edge.parentId, childId: edge.childId, materials: [], baseOpacities: [], batch: batch, range: { start: startVertex, count: count }, baseColor: color, dimmed: false });
      });
      if (!batch.pos.length) return;
      var geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(batch.pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(batch.col, 3));
      var mat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.62 });
      var line = new THREE.LineSegments(geo, mat);
      structureGroup.add(line);
      batch.geometry = geo;
      batch.material = mat;
    }

    /* Phase 5D perf (compact mode): all node spheres in one InstancedMesh (1 draw call),
     * per-instance color for selection/neighborhood/path dimming, single selected ring. */
    function buildNodesCompact(graph, positions, byId, hiddenSet, secBadges, geoSphere, geoEmphasisRing, geoLockRing, geoSelectedRing) {
      var ids = graph.placedVisibleIds.filter(function (id) { return byId.get(id) && positions[id]; });
      if (!ids.length) return;
      // MeshBasicMaterial + no blending: software WebGL friendly (flat per-instance colors;
      // selection/path/hover are conveyed by color tint + selected ring + labels).
      var mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      var mesh = new THREE.InstancedMesh(geoSphere, mat, ids.length);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      var dummy = new THREE.Object3D();
      var indexById = new Map();
      var baseColors = [];
      ids.forEach(function (id, i) {
        var node = byId.get(id);
        var pos = positions[id];
        dummy.position.set(pos.x, pos.y, pos.z);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        var base = new THREE.Color(S.nodeColor(node));
        var isHidden = hiddenSet.has(id);
        if (isHidden) base.multiplyScalar(0.45);
        baseColors.push(base);
        mesh.setColorAt(i, base);
        indexById.set(id, i);
        var labelEl = document.createElement('div');
        labelEl.className = 'node-label3d' + (isHidden ? ' is-hidden-node' : '');
        labelEl.dataset.nodeId = id;
        labelEl.innerHTML = labelHtml(node, pos, isHidden, secBadges[id] || null);
        labelEl.addEventListener('pointerdown', function (ev) {
          if (ev.button !== 0) return;
          var edit = editState || {};
          if (edit.readonly || edit.tool !== 'move-node') return;
          ev.preventDefault();
          ev.stopPropagation();
          startNodeDrag(id, ev);
        });
        labelEl.addEventListener('click', function (ev) {
          ev.stopPropagation();
          if (Date.now() - lastDragEndAt < 250) return;
          onSelect(id);
        });
        labelEl.addEventListener('dblclick', function (ev) { ev.stopPropagation(); focusNode(id); });
        if (labelsEl) labelsEl.appendChild(labelEl);
        var emphasisRing = null;
        if (node.metadata && node.metadata.emphasis) {
          emphasisRing = new THREE.Mesh(geoEmphasisRing, new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.95 }));
          emphasisRing.position.set(pos.x, pos.y, pos.z);
          nodesGroup.add(emphasisRing);
        }
        var lockRing = null;
        if (pos.locked) {
          lockRing = new THREE.Mesh(geoLockRing, new THREE.MeshBasicMaterial({ color: 0xf87171, transparent: true, opacity: 0.95 }));
          lockRing.position.set(pos.x, pos.y, pos.z);
          nodesGroup.add(lockRing);
        }
        nodeObjects.set(id, {
          node: node, position: { x: pos.x, y: pos.y, z: pos.z },
          sphere: null, sphereMat: null, hidden: isHidden, labelEl: labelEl,
          selectedRing: null, emphasisRing: emphasisRing, lockRing: lockRing
        });
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      nodesGroup.add(mesh);
      var selRing = new THREE.Mesh(geoSelectedRing, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.98 }));
      selRing.visible = false;
      nodesGroup.add(selRing);
      compactNodes = { mesh: mesh, ids: ids, indexById: indexById, baseColors: baseColors, selectedRing: selRing, dummy: dummy };
    }

    /* Phase 5D: read-only process markers at centroid of placed visible port nodes.
     * Never writes nodePositions / never adds processPositions. */
    function buildProcesses(graph, positions, byId, perf) {
      var doc = model.doc;
      var procs = Array.isArray(doc.processes) ? doc.processes : [];
      if (model.showProcesses === false || !procs.length) return;
      var visibleSet = new Set(graph.visibleIds);
      var geoOcta = new THREE.OctahedronGeometry(0.36, 0);
      procs.forEach(function (proc) {
        if (!proc || !proc.id) return;
        var anchor;
        if (PX) {
          anchor = PX.processAnchor3D(doc, proc, { visibleIds: visibleSet, nodeMap: byId, mapId: activeMapIdOf() });
        } else {
          var ids = [];
          ['inputs', 'outputs'].forEach(function (side) {
            (Array.isArray(proc[side]) ? proc[side] : []).forEach(function (p) { if (p && p.nodeId && ids.indexOf(p.nodeId) < 0) ids.push(p.nodeId); });
          });
          var placed = ids.filter(function (id) { return visibleSet.has(id) && positions[id]; });
          anchor = { anchored: placed.length > 0, portNodeIds: ids, placedNodeIds: placed, placedCount: placed.length, portCount: ids.length, x: 0, y: 0, z: 0 };
          placed.forEach(function (id) { anchor.x += positions[id].x; anchor.y += positions[id].y; anchor.z += positions[id].z; });
          if (placed.length) { anchor.x /= placed.length; anchor.y /= placed.length; anchor.z /= placed.length; }
        }
        if (!anchor.anchored) {
          processInfo.unanchored.push({
            id: proc.id, name: proc.name || proc.id,
            portCount: anchor.portCount || 0,
            unplacedCount: (anchor.unplacedNodeIds || []).length,
            excludedCount: (anchor.excludedNodeIds || []).length,
            missingCount: (anchor.missingNodeIds || []).length
          });
          return;
        }
        processInfo.anchored.push(proc.id);
        var tm = PX ? PX.typeMeta(proc.type) : { color: '#7c9cff', label: '其他' };
        var colorHex = tm.color;
        var mat = new THREE.MeshPhongMaterial({ color: new THREE.Color(colorHex), emissive: 0x000000, shininess: 70, transparent: true, opacity: 0.96 });
        var marker = new THREE.Mesh(geoOcta, mat);
        marker.position.set(anchor.x, anchor.y, anchor.z);
        marker.userData.processId = proc.id;
        processesGroup.add(marker);
        var linkMats = [];
        var linkCount = 0;
        anchor.placedNodeIds.forEach(function (nid) {
          var np = positions[nid];
          if (!np) return;
          var isInput = false, isOutput = false;
          (Array.isArray(proc.inputs) ? proc.inputs : []).forEach(function (p) { if (p && p.nodeId === nid) isInput = true; });
          (Array.isArray(proc.outputs) ? proc.outputs : []).forEach(function (p) { if (p && p.nodeId === nid) isOutput = true; });
          var sides = [];
          if (isInput) sides.push({ color: 0x38bdf8, dashed: true });
          if (isOutput) sides.push({ color: 0xfbbf24, dashed: false });
          sides.forEach(function (sd) {
            var geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(np.x, np.y, np.z), new THREE.Vector3(anchor.x, anchor.y, anchor.z)]);
            var lmat = sd.dashed
              ? new THREE.LineDashedMaterial({ color: sd.color, transparent: true, opacity: 0.85, dashSize: 0.14, gapSize: 0.1 })
              : new THREE.LineBasicMaterial({ color: sd.color, transparent: true, opacity: 0.85 });
            var line = new THREE.Line(geo, lmat);
            if (sd.dashed) line.computeLineDistances();
            processesGroup.add(line);
            linkMats.push(lmat);
            linkCount += 1;
          });
        });
        var labelEl = null;
        if (labelsEl) {
          labelEl = document.createElement('div');
          labelEl.className = 'process-label3d';
          labelEl.dataset.processId = proc.id;
          labelEl.style.setProperty('--pc', colorHex);
          labelEl.innerHTML = '<span class="pl3-diamond"></span><span class="pl3-title">' + escapeHtml(proc.name || '（未命名过程）') + '</span><span class="pl3-chip">' + escapeHtml(tm.label) + '</span>';
          labelEl.addEventListener('click', function (ev) {
            ev.stopPropagation();
            if (Date.now() - lastDragEndAt < 250) return;
            onProcessSelect(proc.id);
          });
          labelsEl.appendChild(labelEl);
          processLabelObjects.push({ id: proc.id, labelEl: labelEl, position: { x: anchor.x, y: anchor.y, z: anchor.z }, process: proc });
        }
        processObjects.push({
          id: proc.id, process: proc, marker: marker, material: mat,
          position: { x: anchor.x, y: anchor.y, z: anchor.z }, labelEl: labelEl,
          linkMats: linkMats, linkCount: linkCount,
          portNodeIds: anchor.placedNodeIds.slice(), typeColor: colorHex
        });
      });
    }

    function pickProcess(event) {
      if (!available || !processObjects.length) return null;
      var rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      var nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      var ny = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera({ x: nx, y: ny }, camera);
      var meshes = [];
      processObjects.forEach(function (po) { if (po.marker) meshes.push(po.marker); });
      var hits = raycaster.intersectObjects(meshes, false);
      return hits.length ? hits[0].object.userData.processId : null;
    }

    function buildScene() {
      if (!available || !model || !model.doc) return;
      var doc = model.doc;
      var byId = nodeMapOf(doc);
      var perf = model.perfMode === 'compact';
      disposeGroup(nodesGroup); disposeGroup(edgesGroup); disposeGroup(structureGroup); disposeGroup(ghostsGroup); disposeGroup(sectionsGroup); disposeGroup(processesGroup);
      if (labelsEl) labelsEl.innerHTML = '';
      nodeObjects.clear();
      edgeObjects = [];
      structureObjects = [];
      processObjects = [];
      processLabelObjects = [];
      processInfo = { anchored: [], unanchored: [] };
      nbCache = { key: '', value: null };
      compactNodes = null;
      edgeLabelObjects = [];
      ghostObjects = [];
      sectionObjects = [];
      sectionLabelObjects = [];
      sectionMarkerObjects = [];
      pinnedProjectionObjects = [];
      intersectionMarkerObjects = [];
      hoverId = null;

      var mapId = activeMapIdOf();
      var graph = S.buildViewGraph(doc, {
        mapId: mapId,
        showHidden: model.showHidden === true,
        showRelations: model.showRelations !== false,
        showStructure: model.showStructure !== false,
        relationTypes: model.relationTypes,
        relationLayers: model.relationLayers,
        keepRelationIds: model.pathHighlight && Array.isArray(model.pathHighlight.relationIds) ? model.pathHighlight.relationIds : null
      });
      lastGraph = graph;
      var hiddenSet = new Set(graph.hiddenIds);
      var positions = {};
      graph.placedVisibleIds.forEach(function (id) { positions[id] = S.positionOf(doc, id, mapId); });
      var visiblePlacedSet = new Set(graph.placedVisibleIds);
      lastHiddenSet = hiddenSet;
      lastVisiblePlacedSet = visiblePlacedSet;
      // Phase 4: per-node section badges (pinned / geometric or associated intersection)
      var secBadges = {};
      if (G) {
        try {
          graph.placedVisibleIds.forEach(function (id) {
            var cls = G.classifyNode(id, doc, { mapId: mapId });
            var anyPinned = cls.pinnedSectionIds.length > 0;
            var kind = cls.intersection ? cls.intersection.kind : null;
            if (anyPinned || kind) secBadges[id] = { pinned: anyPinned, intersection: kind };
          });
        } catch (e) { secBadges = {}; }
      }

      // ---- nodes ----
      // Phase 5D perf: share one geometry per shape for the whole scene (never one geometry per node)
      var geoSphere = new THREE.SphereGeometry(NODE_RADIUS, perf ? 7 : 20, perf ? 5 : 16);
      var geoEmphasisRing = new THREE.TorusGeometry(0.31, 0.026, 8, perf ? 18 : 36);
      var geoLockRing = new THREE.TorusGeometry(0.28, 0.02, 8, perf ? 16 : 32);
      var geoSelectedRing = new THREE.TorusGeometry(0.37, 0.032, 8, perf ? 18 : 40);
      if (perf) {
        buildNodesCompact(graph, positions, byId, hiddenSet, secBadges, geoSphere, geoEmphasisRing, geoLockRing, geoSelectedRing);
      } else {
      graph.placedVisibleIds.forEach(function (id) {
        var node = byId.get(id);
        var pos = positions[id];
        if (!node || !pos) return;
        var baseColor = S.nodeColor(node);
        var isHidden = hiddenSet.has(id);
        var group = new THREE.Group();
        group.position.set(pos.x, pos.y, pos.z);

        var sphereMat = new THREE.MeshPhongMaterial({
          color: new THREE.Color(baseColor), emissive: 0x000000, shininess: 60,
          transparent: true, opacity: isHidden ? 0.35 : 1
        });
        var sphere = new THREE.Mesh(geoSphere, sphereMat);
        sphere.userData.nodeId = id;
        group.add(sphere);

        var emphasisRing = null;
        if (node.metadata && node.metadata.emphasis) {
          emphasisRing = new THREE.Mesh(
            geoEmphasisRing,
            new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.95 })
          );
          group.add(emphasisRing);
        }
        var lockRing = null;
        if (pos.locked) {
          lockRing = new THREE.Mesh(
            geoLockRing,
            new THREE.MeshBasicMaterial({ color: 0xf87171, transparent: true, opacity: 0.95 })
          );
          group.add(lockRing);
        }
        var selectedRing = new THREE.Mesh(
          geoSelectedRing,
          new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.98 })
        );
        selectedRing.visible = false;
        group.add(selectedRing);
        nodesGroup.add(group);

        var labelEl = document.createElement('div');
        labelEl.className = 'node-label3d' + (isHidden ? ' is-hidden-node' : '');
        labelEl.dataset.nodeId = id;
        labelEl.innerHTML = labelHtml(node, pos, isHidden, secBadges[id] || null);
        labelEl.addEventListener('pointerdown', function (ev) {
          if (ev.button !== 0) return;
          var edit = editState || {};
          if (edit.readonly || edit.tool !== 'move-node') return;
          ev.preventDefault();
          ev.stopPropagation();
          if (startNodeDrag(id, ev)) {
            // drag continues via window listeners; click is suppressed by lastDragEndAt
          }
        });
        labelEl.addEventListener('click', function (ev) {
          ev.stopPropagation();
          if (Date.now() - lastDragEndAt < 250) return;
          onSelect(id);
        });
        labelEl.addEventListener('dblclick', function (ev) { ev.stopPropagation(); focusNode(id); });
        if (labelsEl) labelsEl.appendChild(labelEl);

        nodeObjects.set(id, {
          group: group, sphere: sphere, emphasisRing: emphasisRing, lockRing: lockRing,
          selectedRing: selectedRing, labelEl: labelEl, baseColor: baseColor, hidden: isHidden,
          position: { x: pos.x, y: pos.y, z: pos.z }, node: node, pos: pos
        });
      });
      }

      // ---- logical relations ----
      if (perf) {
        buildRelationsCompact(graph, positions);
      } else {
      graph.relations.forEach(function (rel) {
        var a = positions[rel.from], b = positions[rel.to];
        if (!a || !b) return;
        var start = new THREE.Vector3(a.x, a.y, a.z);
        var end = new THREE.Vector3(b.x, b.y, b.z);
        var dir = end.clone().sub(start);
        var len = dir.length();
        if (len < 1e-4) return;
        var mid = start.clone().add(end).multiplyScalar(0.5);
        var side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 0, 1));
        if (side.length() < 1e-4) side.set(1, 0, 0);
        side.normalize();
        var ctrl = mid.clone().addScaledVector(side, 0.16 + len * 0.07).add(new THREE.Vector3(0, 0, 0.1));
        var curve = new THREE.QuadraticBezierCurve3(start, ctrl, end);
        var style = S.relationStyle(rel.type);
        var color = new THREE.Color(style.color);
        var materials = [];
        var baseOpacities = [];
        if (style.dashed) {
          var pts = curve.getPoints(36);
          var geo = new THREE.BufferGeometry().setFromPoints(pts);
          var mat = new THREE.LineDashedMaterial({
            color: color, transparent: true, opacity: 0.92,
            dashSize: style.dashSize, gapSize: style.gapSize
          });
          var line = new THREE.Line(geo, mat);
          line.computeLineDistances();
          edgesGroup.add(line);
          materials.push(mat); baseOpacities.push(0.92);
        } else {
          var tubeMat = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.9 });
          var tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 26, style.width, 6, false), tubeMat);
          edgesGroup.add(tube);
          materials.push(tubeMat); baseOpacities.push(0.9);
        }
        function addArrow(point, tangent, reverse) {
          var t = tangent.clone().normalize();
          if (reverse) t.multiplyScalar(-1);
          var am = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.95 });
          var cone = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.22, 10), am);
          cone.position.copy(point);
          cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), t);
          edgesGroup.add(cone);
          materials.push(am); baseOpacities.push(0.95);
        }
        if (style.arrow === 'end' || style.arrow === 'both') addArrow(curve.getPoint(0.955), curve.getTangent(1), false);
        if (style.arrow === 'both') addArrow(curve.getPoint(0.045), curve.getTangent(0), true);
        edgeObjects.push({ relationId: rel.id, type: rel.type, materials: materials, baseOpacities: baseOpacities });

        if (rel.label && rel.label.trim() && labelsEl) {
          var midPoint = curve.getPoint(0.5);
          var el = document.createElement('div');
          el.className = 'edge-label3d';
          el.dataset.relationId = rel.id;
          el.textContent = rel.label;
          labelsEl.appendChild(el);
          edgeLabelObjects.push({ relationId: rel.id, labelEl: el, position: { x: midPoint.x, y: midPoint.y, z: midPoint.z }, materials: materials });
        }
      });
      }

      // ---- structure / parent-child layer (mapParentId) ----
      if (perf) {
        buildStructureCompact(graph, positions);
      } else {
      graph.structureEdges.forEach(function (edge) {
        var a = positions[edge.parentId], b = positions[edge.childId];
        if (!a || !b) return;
        var start = new THREE.Vector3(a.x, a.y, a.z);
        var end = new THREE.Vector3(b.x, b.y, b.z);
        var dir = end.clone().sub(start);
        var len = dir.length();
        if (len < 1e-4) return;
        var st = S.STRUCTURE_STYLE;
        var color = new THREE.Color(st.color);
        var lineMat = new THREE.LineDashedMaterial({
          color: color, transparent: true, opacity: st.opacity,
          dashSize: st.dashSize, gapSize: st.gapSize
        });
        var lineGeo = new THREE.BufferGeometry().setFromPoints([start, end]);
        var line = new THREE.Line(lineGeo, lineMat);
        line.computeLineDistances();
        structureGroup.add(line);
        var arrowMat = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.62 });
        var cone = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.16, 8), arrowMat);
        var p = start.clone().addScaledVector(dir, 0.94);
        cone.position.copy(p);
        cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
        structureGroup.add(cone);
        structureObjects.push({
          edgeId: edge.id, parentId: edge.parentId, childId: edge.childId,
          materials: [lineMat, arrowMat], baseOpacities: [st.opacity, 0.62]
        });
      });
      }

      // ---- Phase 5D: processes (read-only markers at centroid of placed port nodes) ----
      buildProcesses(graph, positions, byId, perf);

      // ---- Phase 4: Research Section planes / member markers / pinned projections ----
      buildSections(doc, byId, visiblePlacedSet, hiddenSet);

      // ---- layout preview ghosts ----
      if (model.preview && model.preview.ok && Array.isArray(model.preview.changes)) {
        var beforePositions = (model.preview.before && model.preview.before.spatialMap && model.preview.before.spatialMap.nodePositions) || {};
        model.preview.changes.forEach(function (change) {
          var after = change && change.after;
          if (!after) return;
          var ghostMat = new THREE.MeshBasicMaterial({ color: 0xffe066, wireframe: true, transparent: true, opacity: 0.9 });
          var ghost = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), ghostMat);
          ghost.position.set(after.x, after.y, after.z);
          ghostsGroup.add(ghost);
          ghostObjects.push(ghost);
          var before = beforePositions[change.nodeId];
          if (before && typeof before.x === 'number' && typeof before.y === 'number' && typeof before.z === 'number') {
            var lg = new THREE.BufferGeometry().setFromPoints([
              new THREE.Vector3(before.x, before.y, before.z),
              new THREE.Vector3(after.x, after.y, after.z)
            ]);
            var lm = new THREE.LineBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.45 });
            ghostsGroup.add(new THREE.Line(lg, lm));
          }
        });
      }

      lastDoc = doc;
      lastFilterSig = filterSigOf(model);
      lastPreviewSig = previewSigOf(model);
      needsRender = true;
      rebuildHandles(doc);
      updateHighlight();
    }

    function filterSigOf(m) {
      return JSON.stringify({
        mapId: activeMapIdOf(),
        showHidden: m.showHidden === true,
        showRelations: m.showRelations !== false,
        showStructure: m.showStructure !== false,
        showSections: m.showSections !== false,
        relationTypes: m.relationTypes || null,
        relationLayers: m.relationLayers || null,
        showProcesses: m.showProcesses !== false,
        perfMode: m.perfMode === 'compact' ? 'compact' : 'full',
        pathRelIds: m.pathHighlight && Array.isArray(m.pathHighlight.relationIds) ? m.pathHighlight.relationIds.slice().sort() : null
      });
    }
    function previewSigOf(m) {
      if (!m.preview || !m.preview.ok) return '';
      return String(m.preview.transactionId || '') + '|' + (m.preview.changes ? m.preview.changes.length : 0);
    }

    function computeNeighborhood() {
      var result = { nodeIds: new Set(), relationIds: new Set(), structureEdgeIds: new Set() };
      if (!model || !model.doc || !model.selectedId) return result;
      if (!nodeObjects.has(model.selectedId)) return result;
      var key = String(model.selectedId) + '|' + String(model.neighborDepth) + '|' + (model.showStructure !== false ? '1' : '0');
      if (nbCache.key === key && nbCache.value) return nbCache.value;
      var nb = S.neighborhood(model.doc, model.selectedId, model.neighborDepth, {
        includeStructure: model.showStructure !== false
      });
      nb.nodeIds.forEach(function (id) { result.nodeIds.add(id); });
      nb.relationIds.forEach(function (id) { result.relationIds.add(id); });
      nb.structureEdgeIds.forEach(function (id) { result.structureEdgeIds.add(id); });
      nbCache = { key: key, value: result };
      return result;
    }

    function pathSetsOf(m) {
      var ph = m && m.pathHighlight;
      if (!ph) return null;
      var nodes = Array.isArray(ph.nodeIds) ? ph.nodeIds : [];
      var rels = Array.isArray(ph.relationIds) ? ph.relationIds : [];
      var structs = Array.isArray(ph.structureEdgeIds) ? ph.structureEdgeIds : [];
      if (!nodes.length && !rels.length && !structs.length) return null;
      return { nodes: new Set(nodes), rels: new Set(rels), structs: new Set(structs), raw: ph };
    }

    function setBatchEdgeDim(e, dim) {
      if (e.dimmed === dim || !e.batch || !e.batch.geometry) return;
      e.dimmed = dim;
      var attr = e.batch.geometry.attributes.color;
      if (!attr) return;
      var arr = attr.array;
      var r = dim ? DIM_R : e.baseColor.r;
      var g = dim ? DIM_G : e.baseColor.g;
      var b = dim ? DIM_B : e.baseColor.b;
      var start = e.range.start;
      for (var i = 0; i < e.range.count; i += 1) {
        var o = (start + i) * 3;
        arr[o] = r; arr[o + 1] = g; arr[o + 2] = b;
      }
      attr.needsUpdate = true;
    }

    function updateHighlight() {
      if (!available || !model) return;
      needsRender = true;
      var selectedId = model.selectedId || null;
      var hasSel = !!(selectedId && nodeObjects.has(selectedId));
      var nb = hasSel ? computeNeighborhood() : { nodeIds: new Set(), relationIds: new Set(), structureEdgeIds: new Set() };
      var ph = pathSetsOf(model);
      var hasPath = !!ph;
      var selPid = model.processSelectedId || null;
      var selProcObj = null;
      if (selPid) {
        for (var pi = 0; pi < processObjects.length; pi += 1) {
          if (processObjects[pi].id === selPid) { selProcObj = processObjects[pi]; break; }
        }
      }
      var portSet = selProcObj ? new Set(selProcObj.portNodeIds) : null;
      function applyNodeLabel(obj, id, isSel, isNb, isPath, dim) {
        if (!obj.labelEl) return;
        obj.labelEl.classList.toggle('is-selected', isSel);
        obj.labelEl.classList.toggle('is-neighbor', !hasPath && hasSel && !isSel && isNb);
        obj.labelEl.classList.toggle('is-path', isPath);
        obj.labelEl.classList.toggle('is-dim', dim);
        obj.labelEl.classList.toggle('is-hover', id === hoverId);
        obj.labelEl.classList.toggle('is-process-port', !!(portSet && portSet.has(id)));
      }
      if (compactNodes) {
        var selObjC = hasSel ? nodeObjects.get(selectedId) : null;
        if (selObjC && selObjC.position) {
          compactNodes.selectedRing.position.set(selObjC.position.x, selObjC.position.y, selObjC.position.z);
          compactNodes.selectedRing.visible = true;
        } else {
          compactNodes.selectedRing.visible = false;
        }
        var whiteC = new THREE.Color(0xffffff);
        compactNodes.ids.forEach(function (id, i) {
          var obj = nodeObjects.get(id);
          if (!obj) return;
          var isSel = hasSel && id === selectedId;
          var isNb = nb.nodeIds.has(id);
          var isPath = hasPath && ph.nodes.has(id);
          var dim = hasPath ? !isPath : (hasSel && !isNb);
          var c = compactNodes.baseColors[i].clone();
          if (dim) c.multiplyScalar(0.16);
          else if (isSel) c.lerp(whiteC, 0.4);
          else if (isPath) c.lerp(whiteC, 0.25);
          else if (id === hoverId) c.lerp(whiteC, 0.3);
          compactNodes.mesh.setColorAt(i, c);
          if (obj.emphasisRing) obj.emphasisRing.material.opacity = dim ? 0.15 : 0.95;
          if (obj.lockRing) obj.lockRing.material.opacity = dim ? 0.15 : 0.95;
          applyNodeLabel(obj, id, isSel, isNb, isPath, dim);
        });
        if (compactNodes.mesh.instanceColor) compactNodes.mesh.instanceColor.needsUpdate = true;
      } else {
        nodeObjects.forEach(function (obj, id) {
          var isSel = hasSel && id === selectedId;
          var isNb = nb.nodeIds.has(id);
          var isPath = hasPath && ph.nodes.has(id);
          var dim = hasPath ? !isPath : (hasSel && !isNb);
          if (!obj.sphere) return;
          obj.sphere.material.opacity = dim ? 0.14 : (obj.hidden ? 0.35 : 1);
          obj.sphere.material.transparent = true;
          obj.sphere.material.emissive.setHex(isSel ? 0x445577 : (isPath ? 0x1f4d3a : 0x000000));
          obj.sphere.scale.setScalar(id === hoverId ? 1.28 : (isPath ? 1.12 : 1));
          if (obj.selectedRing) obj.selectedRing.visible = isSel;
          if (obj.emphasisRing) obj.emphasisRing.material.opacity = dim ? 0.15 : 0.95;
          if (obj.lockRing) obj.lockRing.material.opacity = dim ? 0.15 : 0.95;
          applyNodeLabel(obj, id, isSel, isNb, isPath, dim);
        });
      }
      edgeObjects.forEach(function (e) {
        var on = hasPath ? ph.rels.has(e.relationId) : (!hasSel || nb.relationIds.has(e.relationId));
        var dim = hasPath ? !on : (hasSel && !on);
        if (e.batch) { setBatchEdgeDim(e, dim); return; }
        e.materials.forEach(function (mat, idx) {
          mat.opacity = dim ? 0.07 : e.baseOpacities[idx];
        });
      });
      structureObjects.forEach(function (e) {
        var on = hasPath ? ph.structs.has(e.edgeId) : (!hasSel || nb.structureEdgeIds.has(e.edgeId));
        var dim = hasPath ? !on : (hasSel && !on);
        if (e.batch) { setBatchEdgeDim(e, dim); return; }
        e.materials.forEach(function (mat, idx) {
          mat.opacity = dim ? 0.07 : e.baseOpacities[idx];
        });
      });
      edgeLabelObjects.forEach(function (e) {
        var on = hasPath ? ph.rels.has(e.relationId) : (!hasSel || nb.relationIds.has(e.relationId));
        e.labelEl.classList.toggle('is-dim', hasPath ? !on : (hasSel && !on));
      });
      processObjects.forEach(function (po) {
        var isSel = selPid === po.id;
        var dim = !!(selPid && !isSel);
        if (po.marker) po.marker.scale.setScalar(isSel ? 1.35 : 1);
        po.material.opacity = dim ? 0.3 : 0.96;
        po.material.emissive.setHex(isSel ? 0x4b2d8a : 0x000000);
        po.linkMats.forEach(function (m) { m.opacity = dim ? 0.12 : 0.85; });
        if (po.labelEl) {
          po.labelEl.classList.toggle('is-selected', isSel);
          po.labelEl.classList.toggle('is-dim', dim);
        }
      });
    }

    function projectToScreen(pos) {
      var v = new THREE.Vector3(pos.x, pos.y, pos.z).project(camera);
      var w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
      return {
        x: (v.x * 0.5 + 0.5) * w,
        y: (-v.y * 0.5 + 0.5) * h,
        visible: v.z < 1 && v.z > -1
      };
    }

    function updateLabels() {
      if (!available || !model) return;
      var perf = model.perfMode === 'compact';
      function setLabel(el, show, x, y) {
        if (!el) return;
        var want = show ? '' : 'none';
        if (el.style.display !== want) el.style.display = want;
        if (show) {
          el.style.left = x.toFixed(1) + 'px';
          el.style.top = y.toFixed(1) + 'px';
        }
      }
      if (model.labelsEnabled === false) {
        nodeObjects.forEach(function (obj) { setLabel(obj.labelEl, false); });
        edgeLabelObjects.forEach(function (e) { setLabel(e.labelEl, false); });
        sectionLabelObjects.forEach(function (s) { if (s.labelEl) setLabel(s.labelEl, false); });
        processLabelObjects.forEach(function (p) { setLabel(p.labelEl, false); });
        visibleLabelCount = 0;
        return;
      }
      sectionLabelObjects.forEach(function (s) {
        var ps = projectToScreen(s.position);
        if (!ps.visible) { setLabel(s.labelEl, false); return; }
        setLabel(s.labelEl, true, ps.x, ps.y);
      });
      var procShown = 0;
      processLabelObjects.forEach(function (p) {
        var ps = projectToScreen(p.position);
        if (!ps.visible) { setLabel(p.labelEl, false); return; }
        setLabel(p.labelEl, true, ps.x, ps.y);
        procShown += 1;
      });
      var nb = computeNeighborhood();
      var hasSel = !!(model.selectedId && nodeObjects.has(model.selectedId));
      var ph = pathSetsOf(model);
      var hasPath = !!ph;
      var items = [];
      nodeObjects.forEach(function (obj, id) {
        var s = projectToScreen(obj.position);
        var isSel = hasSel && id === model.selectedId;
        var isNb = nb.nodeIds.has(id);
        var isPath = hasPath && ph.nodes.has(id);
        items.push({
          id: id,
          x: s.visible ? s.x : -99999,
          y: s.visible ? s.y : -99999,
          title: obj.node.title || '（无标题）',
          selected: isSel || isPath,
          neighbor: !hasPath && hasSel && !isSel && isNb,
          emphasis: !!(obj.node.metadata && obj.node.metadata.emphasis)
        });
      });
      if (!perf) {
        edgeLabelObjects.forEach(function (e) {
          var s = projectToScreen(e.position);
          items.push({
            id: 'edge:' + e.relationId,
            x: s.visible ? s.x : -99999,
            y: s.visible ? s.y : -99999,
            title: e.labelEl.textContent || '',
            priority: 60
          });
        });
      }
      var layout = S.computeLabelLayout(items, {
        width: canvas.clientWidth || 1,
        height: canvas.clientHeight || 1,
        enabled: true,
        maxLabels: perf ? 36 : 80
      });
      var byId = new Map();
      layout.labels.forEach(function (l) { byId.set(l.id, l); });
      var shown = 0;
      nodeObjects.forEach(function (obj, id) {
        var l = byId.get(id);
        if (!l || !l.show) { setLabel(obj.labelEl, false); return; }
        shown += 1;
        setLabel(obj.labelEl, true, l.x, l.y);
      });
      edgeLabelObjects.forEach(function (e) {
        var l = byId.get('edge:' + e.relationId);
        if (!l || !l.show) { setLabel(e.labelEl, false); return; }
        shown += 1;
        setLabel(e.labelEl, true, l.x, l.y);
      });
      visibleLabelCount = shown + procShown;
    }

    var lastResizeTiming = null;
    function resize() {
      if (!available) return;
      var trA = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      var w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
      var trB = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      if (w === lastSize.w && h === lastSize.h) return;
      var pr = renderer.getPixelRatio ? renderer.getPixelRatio() : 1;
      var near = canvas.width > 0 && Math.abs(w * pr - canvas.width) <= 12 && Math.abs(h * pr - canvas.height) <= 12;
      lastSize = { w: w, h: h };
      needsRender = true;
      if (!near) renderer.setSize(w, h, false);
      var trC = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      var trD = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      lastResizeTiming = { readMs: Math.round(trB - trA), setSizeMs: Math.round(trC - trB), camMs: Math.round(trD - trC), w: w, h: h, near: near };
    }

    function loop() {
      if (!available) return;
      // On-demand rendering: only render when camera/highlight/model/size changed.
      // Avoids burning a continuous software-WebGL frame loop while idle.
      if (active && needsRender) {
        needsRender = false;
        resize();
        nodeObjects.forEach(function (obj) {
          if (obj.emphasisRing) obj.emphasisRing.quaternion.copy(camera.quaternion);
          if (obj.lockRing) obj.lockRing.quaternion.copy(camera.quaternion);
          if (obj.selectedRing) obj.selectedRing.quaternion.copy(camera.quaternion);
        });
        if (compactNodes) compactNodes.selectedRing.quaternion.copy(camera.quaternion);
        intersectionMarkerObjects.forEach(function (obj) {
          if (obj.mesh) obj.mesh.quaternion.copy(camera.quaternion);
        });
        var tr0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        renderer.render(scene, camera);
        lastRenderMs = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - tr0;
        if (firstRenderMs == null) firstRenderMs = Math.round(lastRenderMs);
        var tl0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        updateLabels();
        lastLabelMs = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - tl0;
      }
      window.requestAnimationFrame(loop);
    }

    function pickNode(event) {
      if (!available) return null;
      var rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      var nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      var ny = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera({ x: nx, y: ny }, camera);
      if (compactNodes) {
        var ihits = raycaster.intersectObject(compactNodes.mesh, false);
        if (ihits.length && ihits[0].instanceId != null) return compactNodes.ids[ihits[0].instanceId] || null;
        return null;
      }
      var meshes = [];
      nodeObjects.forEach(function (obj) { meshes.push(obj.sphere); });
      var hits = raycaster.intersectObjects(meshes, false);
      return hits.length ? hits[0].object.userData.nodeId : null;
    }

    function pickPlane(event) {
      if (!available || !sectionObjects.length) return null;
      var rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      var nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      var ny = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera({ x: nx, y: ny }, camera);
      var meshes = sectionObjects.map(function (s) { return s.mesh; });
      var hits = raycaster.intersectObjects(meshes, false);
      return hits.length ? hits[0].object.userData.sectionId : null;
    }

    /* ---------------- Phase 5A: direct edit helpers ---------------- */
    function currentSectionSelectedId() {
      if (editState && editState.sectionSelectedId) return editState.sectionSelectedId;
      if (model && model.sectionSelectedId) return model.sectionSelectedId;
      return null;
    }

    function selectedSectionOf(doc) {
      var sid = currentSectionSelectedId();
      if (!sid || !doc) return null;
      var list = doc.researchSections || [];
      return list.find(function (s) { return s && s.id === sid; }) || null;
    }

    function rayFromEvent(event) {
      if (!available || !camera || !event) return null;
      var rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      var nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      var ny = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera({ x: nx, y: ny }, camera);
      var ray = raycaster.ray;
      return {
        origin: [ray.origin.x, ray.origin.y, ray.origin.z],
        dir: [ray.direction.x, ray.direction.y, ray.direction.z]
      };
    }

    function cameraDirVec() {
      if (!camera) return [0, 0, -1];
      var d = new THREE.Vector3();
      camera.getWorldDirection(d);
      return [d.x, d.y, d.z];
    }

    function projectWorld(p) {
      if (!available || !camera) return null;
      var rect = canvas.getBoundingClientRect();
      var v = new THREE.Vector3(p.x, p.y, p.z).project(camera);
      var lx = (v.x * 0.5 + 0.5) * rect.width;
      var ly = (-v.y * 0.5 + 0.5) * rect.height;
      return {
        x: lx, y: ly,
        clientX: rect.left + lx, clientY: rect.top + ly,
        visible: v.z < 1 && v.z > -1
      };
    }

    function rebuildHandles(doc) {
      if (!handlesGroup) return;
      disposeGroup(handlesGroup);
      handlePickables = [];
      editHandles = [];
      if (!available || !doc || !E || !model) return;
      if (editState.readonly) return;
      var tool = editState.tool;
      if (tool !== 'move-section' && tool !== 'rotate-section') return;
      if (model.showSections === false) return;
      var section = selectedSectionOf(doc);
      if (!section || section.visible === false) return;
      var handles = E.sectionHandles(section, { radius: 1.5, arrowLen: 1.8 });
      var plane = section.plane;
      var origin = new THREE.Vector3(plane.origin[0], plane.origin[1], plane.origin[2]);
      var n = new THREE.Vector3(plane.normal[0], plane.normal[1], plane.normal[2]);
      var u = new THREE.Vector3(plane.basisU[0], plane.basisU[1], plane.basisU[2]);
      var v = new THREE.Vector3(plane.basisV[0], plane.basisV[1], plane.basisV[2]);
      handles.forEach(function (h) {
        if (tool === 'move-section' && h.kind !== 'move-center' && h.kind !== 'move-normal') return;
        if (tool === 'rotate-section' && h.kind !== 'rotate') return;
        var pos = new THREE.Vector3(h.position[0], h.position[1], h.position[2]);
        var mesh = null;
        if (h.kind === 'move-center') {
          mesh = new THREE.Mesh(
            new THREE.SphereGeometry(0.17, 16, 12),
            new THREE.MeshBasicMaterial({ color: 0xffd166, depthTest: false, transparent: true, opacity: 0.96 })
          );
          mesh.position.copy(pos);
          mesh.renderOrder = 8;
          handlesGroup.add(mesh);
          handlePickables.push(mesh);
          var arrowLen = 1.8;
          var tipPos = origin.clone().addScaledVector(n, arrowLen);
          var line = new THREE.Line(
            new THREE.BufferGeometry().setFromPoints([origin.clone(), tipPos.clone()]),
            new THREE.LineBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.96, depthTest: false })
          );
          line.renderOrder = 7;
          handlesGroup.add(line);
          var cone = new THREE.Mesh(
            new THREE.ConeGeometry(0.11, 0.3, 12),
            new THREE.MeshBasicMaterial({ color: 0xffd166, depthTest: false, transparent: true, opacity: 0.96 })
          );
          cone.position.copy(tipPos);
          cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n.clone().normalize());
          cone.renderOrder = 8;
          handlesGroup.add(cone);
          var tip = new THREE.Mesh(
            new THREE.SphereGeometry(0.18, 12, 10),
            new THREE.MeshBasicMaterial({ color: 0xffd166, depthTest: false, transparent: true, opacity: 0.001 })
          );
          tip.position.copy(tipPos);
          tip.renderOrder = 9;
          tip.userData.editHandle = 'section-move-normal';
          tip.userData.editKind = 'move-normal';
          tip.userData.sectionId = section.id;
          handlesGroup.add(tip);
          handlePickables.push(tip);
        } else if (h.kind === 'rotate') {
          var ringColor = h.axisName === 'normal' ? 0xffd166 : (h.axisName === 'u' ? 0x4cc9f0 : 0xf472b6);
          var torus = new THREE.Mesh(
            new THREE.TorusGeometry(h.radius, 0.055, 10, 64),
            new THREE.MeshBasicMaterial({ color: ringColor, transparent: true, opacity: 0.96, depthTest: false })
          );
          var basisMat = new THREE.Matrix4();
          if (h.axisName === 'normal') basisMat.makeBasis(u, v, n);
          else if (h.axisName === 'u') basisMat.makeBasis(v, n, u);
          else basisMat.makeBasis(n, u, v);
          basisMat.setPosition(origin);
          torus.matrixAutoUpdate = false;
          torus.matrix.copy(basisMat);
          torus.matrixWorldNeedsUpdate = true;
          torus.updateMatrixWorld(true);
          torus.renderOrder = 8;
          torus.userData.editHandle = h.id;
          torus.userData.editKind = 'rotate';
          torus.userData.axisName = h.axisName;
          torus.userData.sectionId = section.id;
          handlesGroup.add(torus);
          handlePickables.push(torus);
          var pick = new THREE.Mesh(
            new THREE.TorusGeometry(h.radius, 0.16, 6, 48),
            new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
          );
          pick.matrixAutoUpdate = false;
          pick.matrix.copy(basisMat);
          pick.matrixWorldNeedsUpdate = true;
          pick.updateMatrixWorld(true);
          pick.userData.editHandle = h.id;
          pick.userData.editKind = 'rotate';
          pick.userData.axisName = h.axisName;
          pick.userData.sectionId = section.id;
          handlesGroup.add(pick);
          handlePickables.push(pick);
        }
        if (mesh) {
          mesh.userData.editHandle = h.id;
          mesh.userData.editKind = h.kind;
          mesh.userData.sectionId = section.id;
        }
        editHandles.push({
          id: h.id, kind: h.kind, axisName: h.axisName || null, sectionId: section.id,
          position: { x: h.position[0], y: h.position[1], z: h.position[2] },
          center: h.center ? { x: h.center[0], y: h.center[1], z: h.center[2] } : null,
          radius: h.radius || 0, length: h.length || 0
        });
      });
    }

    /* Rebuild only section planes / markers / handles from a preview document. */
    function refreshSectionsFromDoc(doc) {
      if (!available || !doc) return;
      if (labelsEl) {
        Array.prototype.slice.call(labelsEl.querySelectorAll('.section-label3d')).forEach(function (el) { el.remove(); });
      }
      disposeGroup(sectionsGroup);
      sectionObjects = [];
      sectionLabelObjects = [];
      sectionMarkerObjects = [];
      pinnedProjectionObjects = [];
      intersectionMarkerObjects = [];
      var byId = nodeMapOf(doc);
      buildSections(doc, byId, lastVisiblePlacedSet, lastHiddenSet);
      rebuildHandles(doc);
      updateHighlight();
    }

    function applyNodePreview(nodeId, pos) {
      var obj = nodeObjects.get(nodeId);
      if (!obj) return;
      if (compactNodes && compactNodes.indexById.has(nodeId)) {
        var ci = compactNodes.indexById.get(nodeId);
        compactNodes.dummy.position.set(pos.x, pos.y, pos.z);
        compactNodes.dummy.scale.set(1, 1, 1);
        compactNodes.dummy.updateMatrix();
        compactNodes.mesh.setMatrixAt(ci, compactNodes.dummy.matrix);
        compactNodes.mesh.instanceMatrix.needsUpdate = true;
        if (obj.emphasisRing) obj.emphasisRing.position.set(pos.x, pos.y, pos.z);
        if (obj.lockRing) obj.lockRing.position.set(pos.x, pos.y, pos.z);
      } else if (obj.group) {
        obj.group.position.set(pos.x, pos.y, pos.z);
      }
      obj.position = { x: pos.x, y: pos.y, z: pos.z };
      if (obj.pos) { obj.pos.x = pos.x; obj.pos.y = pos.y; obj.pos.z = pos.z; }
      needsRender = true;
    }

    function pickHandle(event) {
      if (!available || !handlePickables.length) return null;
      var rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      var nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      var ny = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera({ x: nx, y: ny }, camera);
      var hits = raycaster.intersectObjects(handlePickables, false);
      if (!hits.length) return null;
      var ud = hits[0].object.userData || {};
      var kind = ud.editKind || (String(ud.editHandle || '').indexOf('rotate') >= 0 ? 'rotate' : (ud.editHandle === 'section-move-normal' ? 'move-normal' : 'move-center'));
      return { id: ud.editHandle, kind: kind, axisName: ud.axisName || null, sectionId: ud.sectionId || null };
    }

    function startNodeDrag(nodeId, event) {
      if (!available || !model || !model.doc) return false;
      if (editDrag) return false;
      var edit = editState || {};
      var pos = S.positionOf(model.doc, nodeId, activeMapIdOf());
      var guard = E ? E.canDragNode({
        readonly: edit.readonly === true, available: available, tool: edit.tool,
        position: pos, hasNode: nodeObjects.has(nodeId)
      }) : { ok: false, error: 'no-edit-module', message: '编辑模块未加载' };
      if (!guard.ok) {
        onEditBlocked(guard.error, { nodeId: nodeId, message: guard.message });
        return false;
      }
      var ray = rayFromEvent(event);
      if (!ray) return false;
      var startPos = [pos.x, pos.y, pos.z];
      var constraint = edit.constraint === 'normal' ? 'xy' : edit.constraint;
      var camDir = cameraDirVec();
      var planeDrag = null;
      if (!event.shiftKey) {
        var b = E.beginPlaneDrag(startPos, constraint, camDir, ray.origin, ray.dir);
        if (b.ok) { b.anchor = startPos.slice(); planeDrag = b; }
      }
      var startOk = onEditDragStart('node', { nodeId: nodeId, position: { x: pos.x, y: pos.y, z: pos.z }, mode: pos.mode, locked: pos.locked });
      if (startOk === false) return false;
      editDrag = {
        kind: 'node', nodeId: nodeId, pointerId: event.pointerId,
        startPos: startPos, lastPos: startPos.slice(),
        startClientX: event.clientX, startClientY: event.clientY,
        lastClientX: event.clientX, lastClientY: event.clientY,
        moved: 0, constraint: constraint, activeConstraint: constraint, camDir: camDir,
        planeDrag: planeDrag, planeDragConstraint: constraint,
        axisDrag: null, axisStartPos: null,
        snap: E.isNum(edit.snap) ? edit.snap : 0.25
      };
      if (event.shiftKey) {
        var a = E.beginAxisDrag(startPos, [0, 0, 1], ray.origin, ray.dir);
        if (a.ok) { editDrag.axisDrag = a; editDrag.axisStartPos = startPos.slice(); editDrag.activeConstraint = 'z-axis'; }
      }
      attachDragWindowListeners();
      canvas.style.cursor = 'grabbing';
      return true;
    }

    function startSectionDrag(handle, event) {
      if (!available || !model || !model.doc || !E) return false;
      if (editDrag) return false;
      var edit = editState || {};
      var section = null;
      if (handle && handle.sectionId) {
        section = (model.doc.researchSections || []).find(function (s) { return s && s.id === handle.sectionId; }) || null;
      } else {
        section = selectedSectionOf(model.doc);
      }
      var guard = E.canDragSection({ readonly: edit.readonly === true, available: available, tool: edit.tool, section: section });
      if (!guard.ok) {
        onEditBlocked(guard.error, { sectionId: section ? section.id : null, message: guard.message });
        return false;
      }
      var ray = rayFromEvent(event);
      if (!ray) return false;
      var plane = section.plane;
      var origin = plane.origin.slice();
      var normal = E.vec.normalize(plane.normal);
      if (!normal) return false;
      var tool = edit.tool;
      var mode;
      if (tool === 'move-section') {
        if (handle && handle.kind === 'move-normal') mode = 'move-normal';
        else if (event.shiftKey || edit.constraint === 'normal') mode = 'move-normal';
        else mode = 'move-plane';
      } else {
        if (!handle || handle.kind !== 'rotate') return false;
        mode = 'rotate';
      }
      var d = {
        kind: tool === 'move-section' ? 'section-move' : 'section-rotate',
        sectionId: section.id, handleId: handle ? handle.id : null,
        startPlane: JSON.parse(JSON.stringify(plane)),
        startOrigin: origin, normal: normal,
        lastPlane: JSON.parse(JSON.stringify(plane)),
        lastAngle: 0, angleDeg: 0,
        constraint: edit.constraint === 'normal' ? 'xy' : edit.constraint,
        camDir: cameraDirVec(),
        snap: E.isNum(edit.snap) ? edit.snap : 0.25,
        angleSnap: E.isNum(edit.angleSnap) ? edit.angleSnap : 15,
        startClientX: event.clientX, startClientY: event.clientY,
        lastClientX: event.clientX, lastClientY: event.clientY,
        moved: 0, mode: mode
      };
      if (mode === 'move-plane') {
        var b = E.beginPlaneDrag(origin, d.constraint, d.camDir, ray.origin, ray.dir);
        if (!b.ok) return false;
        b.anchor = origin.slice();
        d.planeDrag = b;
      } else if (mode === 'move-normal') {
        var a = E.beginAxisDrag(origin, normal, ray.origin, ray.dir);
        if (!a.ok) return false;
        d.axisDrag = a;
        d.axisAnchor = origin.slice();
      } else if (mode === 'rotate') {
        var axisName = handle.axisName || 'normal';
        var axisVec = axisName === 'normal' ? plane.normal : (axisName === 'u' ? plane.basisU : plane.basisV);
        d.axisName = axisName;
        d.axisVec = E.vec.normalize(axisVec);
        if (!d.axisVec) return false;
        var hs = E.sectionHandles(section, { radius: 1.5, arrowLen: 1.8 });
        var hd = hs.find(function (x) { return x.id === handle.id; });
        if (!hd) return false;
        d.ringRadius = hd.radius;
        d.ringRef = E.vec.sub(hd.position, origin);
        var startAngle = E.ringAngleFromRay(origin, d.axisVec, d.ringRef, ray.origin, ray.dir);
        if (startAngle === null) return false;
        d.startAngle = startAngle;
      }
      var startOk = onEditDragStart(d.kind, {
        sectionId: section.id, plane: JSON.parse(JSON.stringify(plane)), mode: mode, handleId: d.handleId
      });
      if (startOk === false) return false;
      editDrag = d;
      attachDragWindowListeners();
      canvas.style.cursor = 'grabbing';
      return true;
    }

    function processEditDrag(p) {
      if (!editDrag || !E) return;
      var ray = rayFromEvent({ clientX: p.clientX, clientY: p.clientY });
      if (!ray) return;
      var d = editDrag;
      if (d.kind === 'node') {
        var res = null;
        if (p.shiftKey) {
          if (!d.axisDrag) {
            var ab = E.beginAxisDrag(d.lastPos, [0, 0, 1], ray.origin, ray.dir);
            if (ab.ok) { d.axisDrag = ab; d.axisStartPos = d.lastPos.slice(); }
          }
          if (d.axisDrag) {
            d.activeConstraint = 'z-axis';
            res = E.updateAxisDrag({
              startAnchor: d.axisStartPos, axisDir: [0, 0, 1], startS: d.axisDrag.startS,
              rayOrigin: ray.origin, rayDir: ray.dir, snap: d.snap, snapMode: 'absolute'
            });
          }
        } else {
          if (d.axisDrag) {
            // switch back from Z axis to the constraint plane, re-anchored at the current position
            d.axisDrag = null;
            d.activeConstraint = d.constraint;
            var pb = E.beginPlaneDrag(d.lastPos, d.planeDragConstraint, cameraDirVec(), ray.origin, ray.dir);
            if (pb.ok) { pb.anchor = d.lastPos.slice(); d.planeDrag = pb; }
          }
          if (d.planeDrag) {
            res = E.updatePlaneDrag({
              startAnchor: d.planeDrag.anchor, constraint: d.planeDragConstraint, snap: d.snap,
              plane: d.planeDrag.plane, startHit: d.planeDrag.startHit,
              rayOrigin: ray.origin, rayDir: ray.dir
            });
            d.activeConstraint = d.planeDragConstraint;
          }
        }
        if (!res || !res.ok) return;
        var pt = res.point;
        d.lastPos = pt.slice();
        applyNodePreview(d.nodeId, { x: pt[0], y: pt[1], z: pt[2] });
        onEditPreview('node', {
          nodeId: d.nodeId, x: pt[0], y: pt[1], z: pt[2],
          delta: { x: pt[0] - d.startPos[0], y: pt[1] - d.startPos[1], z: pt[2] - d.startPos[2] },
          constraint: d.activeConstraint, startPos: { x: d.startPos[0], y: d.startPos[1], z: d.startPos[2] }
        });
        return;
      }
      if (d.kind === 'section-move') {
        var sres = null;
        if (d.mode === 'move-plane') {
          if (p.shiftKey) {
            var nab = E.beginAxisDrag(d.lastPlane.origin, d.normal, ray.origin, ray.dir);
            if (nab.ok) {
              d.axisDrag = nab; d.axisAnchor = d.lastPlane.origin.slice(); d.mode = 'move-normal';
            }
          } else if (d.planeDrag) {
            var pr = E.updatePlaneDrag({
              startAnchor: d.planeDrag.anchor, constraint: d.constraint, snap: d.snap,
              plane: d.planeDrag.plane, startHit: d.planeDrag.startHit,
              rayOrigin: ray.origin, rayDir: ray.dir
            });
            if (pr.ok) sres = E.moveSectionOrigin(d.startPlane, pr.point);
          }
        } else if (d.mode === 'move-normal' && !p.shiftKey && d.handleId !== 'section-move-normal') {
          // shift released while moving via plane: switch back re-anchored at current origin
          var pbk = E.beginPlaneDrag(d.lastPlane.origin, d.constraint, cameraDirVec(), ray.origin, ray.dir);
          if (pbk.ok) { pbk.anchor = d.lastPlane.origin.slice(); d.planeDrag = pbk; d.mode = 'move-plane'; d.axisDrag = null; }
        }
        if (d.mode === 'move-normal' && d.axisDrag) {
          var ar = E.updateAxisDrag({
            startAnchor: d.axisAnchor, axisDir: d.normal, startS: d.axisDrag.startS,
            rayOrigin: ray.origin, rayDir: ray.dir, snap: d.snap, snapMode: 'offset'
          });
          if (ar.ok) sres = E.moveSectionOrigin(d.startPlane, ar.point);
        }
        if (!sres || !sres.ok) return;
        var np = sres.plane;
        if (G && G.validatePlane) {
          var vp = G.validatePlane(np);
          if (!vp.ok) return;
        }
        d.lastPlane = np;
        onEditPreview('section-move', {
          sectionId: d.sectionId, plane: np, origin: np.origin,
          offset: E.vec.dot(E.vec.sub(np.origin, d.startOrigin), d.normal),
          mode: d.mode, handleId: d.handleId
        });
        return;
      }
      if (d.kind === 'section-rotate') {
        var curAngle = E.ringAngleFromRay(d.startOrigin, d.axisVec, d.ringRef, ray.origin, ray.dir);
        if (curAngle === null) return;
        var delta = E.normalizeAngle(curAngle - d.startAngle);
        var snapped = E.snapAngleRad(delta, d.angleSnap);
        var rr = E.rotateSectionPlane(d.startPlane, d.axisName, snapped);
        if (!rr.ok) { onEditBlocked('degenerate', { sectionId: d.sectionId, message: rr.error }); return; }
        if (G && G.validatePlane) {
          var vp2 = G.validatePlane(rr.plane);
          if (!vp2.ok) { onEditBlocked('invalid-plane', { sectionId: d.sectionId, message: vp2.errors.join('; ') }); return; }
        }
        d.lastPlane = rr.plane;
        d.lastAngle = snapped;
        d.angleDeg = Number((snapped * 180 / Math.PI).toFixed(4));
        onEditPreview('section-rotate', {
          sectionId: d.sectionId, plane: rr.plane, angleDeg: d.angleDeg,
          axisName: d.axisName, origin: rr.plane.origin
        });
      }
    }

    function onEditPointerMove(ev) {
      if (!editDrag) return;
      if (ev.cancelable) ev.preventDefault();
      editDrag.lastClientX = ev.clientX;
      editDrag.lastClientY = ev.clientY;
      editDrag.moved = Math.max(editDrag.moved, Math.abs(ev.clientX - editDrag.startClientX) + Math.abs(ev.clientY - editDrag.startClientY));
      pendingPointerEvent = { clientX: ev.clientX, clientY: ev.clientY, shiftKey: ev.shiftKey === true };
      if (!editRafPending) {
        editRafPending = true;
        window.requestAnimationFrame(function () {
          editRafPending = false;
          var p = pendingPointerEvent;
          pendingPointerEvent = null;
          if (!editDrag || !p) return;
          processEditDrag(p);
        });
      }
    }

    function onEditPointerUp(ev) {
      if (!editDrag) return;
      finishEditDrag(ev, false);
    }

    function onEditPointerCancel(ev) {
      if (!editDrag) return;
      finishEditDrag(ev, true);
    }

    function onEditWindowBlur() {
      if (!editDrag) return;
      finishEditDrag({ type: 'blur' }, true);
    }

    function attachDragWindowListeners() {
      window.addEventListener('pointermove', onEditPointerMove, true);
      window.addEventListener('pointerup', onEditPointerUp, true);
      window.addEventListener('pointercancel', onEditPointerCancel, true);
      window.addEventListener('blur', onEditWindowBlur);
    }

    function detachDragWindowListeners() {
      window.removeEventListener('pointermove', onEditPointerMove, true);
      window.removeEventListener('pointerup', onEditPointerUp, true);
      window.removeEventListener('pointercancel', onEditPointerCancel, true);
      window.removeEventListener('blur', onEditWindowBlur);
    }

    function finishEditDrag(ev, cancelled) {
      if (!editDrag) return;
      var d = editDrag;
      var isCancel = cancelled === true || (ev && ev.type === 'pointercancel');
      if (!isCancel && pendingPointerEvent) {
        var p = pendingPointerEvent;
        pendingPointerEvent = null;
        processEditDrag(p);
      }
      pendingPointerEvent = null;
      editRafPending = false;
      editDrag = null;
      detachDragWindowListeners();
      lastDragEndAt = Date.now();
      canvas.style.cursor = '';
      if (isCancel) {
        onEditCancel(d.kind, { nodeId: d.nodeId || null, sectionId: d.sectionId || null, cancelled: true });
        return;
      }
      var isClick = d.moved < 3;
      if (isClick) {
        onEditCancel(d.kind, { nodeId: d.nodeId || null, sectionId: d.sectionId || null, click: true });
        if (d.kind === 'node') onSelect(d.nodeId);
        else if (d.kind === 'section-move' || d.kind === 'section-rotate') onSectionClick(d.sectionId);
        return;
      }
      if (d.kind === 'node') {
        var pt = d.lastPos;
        onEditCommit('node', {
          nodeId: d.nodeId, x: pt[0], y: pt[1], z: pt[2],
          delta: { x: pt[0] - d.startPos[0], y: pt[1] - d.startPos[1], z: pt[2] - d.startPos[2] },
          constraint: d.activeConstraint || d.constraint,
          startPos: { x: d.startPos[0], y: d.startPos[1], z: d.startPos[2] }
        });
      } else {
        onEditCommit(d.kind, {
          sectionId: d.sectionId, plane: d.lastPlane, startPlane: d.startPlane,
          angleDeg: d.kind === 'section-rotate' ? d.angleDeg : 0,
          axisName: d.axisName || null, mode: d.mode, handleId: d.handleId
        });
      }
    }

    function cancelDrag() {
      if (!editDrag) return false;
      finishEditDrag({ type: 'cancel' }, true);
      return true;
    }

    function updateHoverCursor(e) {
      var edit = editState || {};
      var tool = edit.tool || 'browse';
      var cursor = 'grab';
      if (!edit.readonly && tool === 'move-node') {
        var id = pickNode(e);
        if (id !== hoverId) { hoverId = id; updateHighlight(); }
        if (id) {
          var pos = model && model.doc ? S.positionOf(model.doc, id, activeMapIdOf()) : null;
          var locked = !!(pos && (pos.locked || pos.status === 'locked'));
          cursor = locked ? 'not-allowed' : 'grab';
          onEditHover({ type: 'node', nodeId: id, locked: locked });
        } else {
          onEditHover({ type: null });
        }
      } else if (!edit.readonly && (tool === 'move-section' || tool === 'rotate-section')) {
        var h = pickHandle(e);
        if (h) {
          cursor = 'grab';
          onEditHover({ type: 'handle', handleId: h.id, kind: h.kind, axisName: h.axisName || null });
        } else {
          var sid = pickPlane(e);
          cursor = sid ? 'pointer' : 'grab';
          onEditHover(sid ? { type: 'plane', sectionId: sid } : { type: null });
        }
      } else {
        var hitId = pickNode(e);
        if (hitId !== hoverId) {
          hoverId = hitId;
          updateHighlight();
        }
        cursor = hitId ? 'pointer' : 'grab';
        onEditHover({ type: null });
      }
      canvas.style.cursor = cursor;
    }

    /* ---------------- Phase 7: 3D touch gestures ---------------- */
    function is3dTouchExcluded(target) {
      return !!(target && target.closest && target.closest('button,input,select,textarea,a,label,#editToolbar,#editHud,#sp3QuickMapBar,#sp3MapEmpty,.edit-toolbar,.edit-hud,.sp3-quick-map,.sp3-map-empty'));
    }
    function touchMetrics3d() {
      var entries = Array.from(touchPoints3d.entries()).slice(0, 2);
      var a = entries[0][1], b = entries[1][1];
      return {
        dist: Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y)),
        midX: (a.x + b.x) / 2,
        midY: (a.y + b.y) / 2
      };
    }
    function resetTouch3d() {
      touchPoints3d.clear();
      touchPinch3d = null;
      touchSession3d = false;
      touchSuppressTapUntil = 0;
    }
    function cancelTouch3dInteractions() {
      drag = null;
      canvas.style.cursor = '';
      if (editDrag) { try { cancelDrag(); } catch (e) { /* ignore */ } }
    }
    function startTouchPinch3d() {
      cancelTouch3dInteractions();
      var m = touchMetrics3d();
      if (m.dist < 8) { touchPinch3d = null; return; }
      touchSession3d = true;
      touchSuppressTapUntil = Date.now() + 600;
      lastDragEndAt = Date.now() + 250;
      touchPinch3d = {
        startDist: m.dist,
        startRadius: cameraState.radius,
        lastMidX: m.midX,
        lastMidY: m.midY
      };
    }
    function rebaseTouchPinch3d() {
      if (!touchPinch3d || touchPoints3d.size < 2) return;
      var m = touchMetrics3d();
      touchPinch3d = {
        startDist: Math.max(1, m.dist),
        startRadius: cameraState.radius,
        lastMidX: m.midX,
        lastMidY: m.midY
      };
    }
    function updateTouchPinch3d() {
      if (!touchPinch3d || touchPoints3d.size < 2) return;
      var m = touchMetrics3d();
      var scale = m.dist / Math.max(1, touchPinch3d.startDist);
      cameraState.radius = clamp(touchPinch3d.startRadius / scale, 2.5, 90);
      var dx = m.midX - touchPinch3d.lastMidX;
      var dy = m.midY - touchPinch3d.lastMidY;
      if (dx || dy) {
        var right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
        var up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
        var k = cameraState.radius * 0.0016;
        cameraState.target.addScaledVector(right, -dx * k);
        cameraState.target.addScaledVector(up, dy * k);
        touchPinch3d.lastMidX = m.midX;
        touchPinch3d.lastMidY = m.midY;
      }
      updateCamera();
    }
    function on3dTouchDown(e) {
      if (e.pointerType !== 'touch' || !active || !available) return;
      if (!canvas || !canvas.parentElement || !canvas.parentElement.contains(e.target)) return;
      if (is3dTouchExcluded(e.target)) return;
      touchPoints3d.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPoints3d.size === 1) {
        touchPinch3d = null;
        touchSession3d = false;
        touchSuppressTapUntil = 0;
      } else if (touchPoints3d.size === 2) {
        startTouchPinch3d();
        try { e.preventDefault(); } catch (_) { /* ignore */ }
      } else if (touchPoints3d.size > 2) {
        rebaseTouchPinch3d();
      }
    }
    function on3dTouchMove(e) {
      if (e.pointerType !== 'touch') return;
      if (!touchPoints3d.has(e.pointerId)) return;
      var p = touchPoints3d.get(e.pointerId);
      p.x = e.clientX;
      p.y = e.clientY;
      if (touchPinch3d || touchPoints3d.size >= 2) {
        if (!touchPinch3d && touchPoints3d.size >= 2) startTouchPinch3d();
        if (touchPinch3d) {
          updateTouchPinch3d();
          try { e.preventDefault(); } catch (_) { /* ignore */ }
        }
      }
    }
    function on3dTouchEnd(e) {
      if (e.pointerType !== 'touch') return;
      if (!touchPoints3d.has(e.pointerId)) return;
      var hadPinch = !!touchPinch3d;
      touchPoints3d.delete(e.pointerId);
      if (touchPinch3d) {
        if (touchPoints3d.size >= 2) {
          rebaseTouchPinch3d();
        } else {
          touchPinch3d = null;
          if (touchPoints3d.size === 1) {
            touchSuppressTapUntil = Date.now() + 500;
            lastDragEndAt = Date.now() + 250;
          }
        }
      }
      if (touchPoints3d.size === 0) {
        if (touchSession3d || hadPinch) {
          touchSuppressTapUntil = Date.now() + 400;
          lastDragEndAt = Date.now() + 250;
        }
        touchSession3d = false;
        touchPinch3d = null;
      }
    }

    function bindPointer() {
      canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
      window.addEventListener('pointerdown', on3dTouchDown, true);
      window.addEventListener('pointermove', on3dTouchMove, true);
      window.addEventListener('pointerup', on3dTouchEnd, true);
      window.addEventListener('pointercancel', on3dTouchEnd, true);
      canvas.addEventListener('pointerdown', function (e) {
        if (e.pointerType === 'touch' && (touchPoints3d.size > 1 || touchPinch3d || touchSession3d)) {
          e.preventDefault();
          return;
        }
        if (editDrag) return;
        var edit = editState || {};
        var tool = edit.tool || 'browse';
        var editTool = !edit.readonly && tool !== 'browse';
        if (e.button === 0 && editTool) {
          if (tool === 'move-node') {
            var hitId = pickNode(e);
            if (hitId) {
              e.preventDefault();
              if (startNodeDrag(hitId, e)) return;
              onSelect(hitId);
              return;
            }
          } else {
            var h = pickHandle(e);
            if (h) {
              e.preventDefault();
              startSectionDrag(h, e);
              return;
            }
            var sid = pickPlane(e);
            if (sid) {
              e.preventDefault();
              var selId = currentSectionSelectedId();
              if (sid === selId) {
                if (tool === 'move-section') {
                  startSectionDrag({ id: 'section-move-center', kind: 'move-center', sectionId: sid }, e);
                }
                return;
              }
              onSectionClick(sid);
              return;
            }
          }
        }
        if (e.button === 0 || e.button === 2) {
          try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
          drag = { x: e.clientX, y: e.clientY, mode: (e.button === 2 || e.shiftKey) ? 'pan' : 'rotate', moved: 0 };
          canvas.style.cursor = 'grabbing';
        }
      });
      canvas.addEventListener('pointermove', function (e) {
        lastPointer = { clientX: e.clientX, clientY: e.clientY };
        if (e.pointerType === 'touch' && (touchPinch3d || touchSession3d)) return;
        if (editDrag) return;
        if (!drag) {
          updateHoverCursor(e);
          return;
        }
        var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        drag.x = e.clientX; drag.y = e.clientY;
        drag.moved += Math.abs(dx) + Math.abs(dy);
        if (drag.mode === 'rotate') {
          cameraState.yaw -= dx * 0.006;
          cameraState.pitch = clamp(cameraState.pitch + dy * 0.005, -1.45, 1.45);
        } else {
          var right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
          var up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
          var k = cameraState.radius * 0.0016;
          cameraState.target.addScaledVector(right, -dx * k);
          cameraState.target.addScaledVector(up, dy * k);
        }
        updateCamera();
      });
      function endDrag(e) {
        if (!drag) return;
        var touchTapOk = !(e.pointerType === 'touch' && Date.now() < touchSuppressTapUntil);
        var wasClick = drag.moved < 5 && drag.mode === 'rotate' && (e.button === 0 || e.pointerType === 'touch') && touchTapOk;
        drag = null;
        canvas.style.cursor = '';
        if (wasClick) {
          var id = pickNode(e);
          if (id) onSelect(id);
          else {
            var pid = pickProcess(e);
            if (pid) onProcessSelect(pid);
            else {
              var sid = pickPlane(e);
              if (sid) onSectionClick(sid);
              else onSelect(null);
            }
          }
        }
        if (lastPointer) updateHoverCursor({ clientX: lastPointer.clientX, clientY: lastPointer.clientY });
      }
      canvas.addEventListener('pointerup', endDrag);
      canvas.addEventListener('pointercancel', function () { drag = null; canvas.style.cursor = ''; });
      canvas.addEventListener('wheel', function (e) {
        e.preventDefault();
        cameraState.radius = clamp(cameraState.radius * (e.deltaY > 0 ? 1.1 : 0.9), 2.5, 90);
        updateCamera();
      }, { passive: false });
    }

    function setModel(nextModel) {
      model = nextModel || null;
      if (!available || !model) return;
      var sig = filterSigOf(model);
      var psig = previewSigOf(model);
      if (model.doc !== lastDoc || sig !== lastFilterSig || psig !== lastPreviewSig) {
        var tBuild = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        buildScene();
        lastBuildMs = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - tBuild;
      } else {
        updateHighlight();
      }
    }

    function setEditState(next) {
      var prev = editState || {};
      var n = next || {};
      var tool = TOOLS_SAFE.indexOf(n.tool) >= 0 ? n.tool : 'browse';
      var constraint = n.constraint || 'xy';
      editState = {
        tool: tool,
        constraint: constraint,
        snap: E && E.isNum(n.snap) ? n.snap : 0.25,
        angleSnap: E && E.isNum(n.angleSnap) ? n.angleSnap : 15,
        readonly: n.readonly === true,
        sectionSelectedId: n.sectionSelectedId || null
      };
      if (labelsEl) {
        labelsEl.classList.toggle('edit-move-node', editState.tool === 'move-node' && !editState.readonly);
        labelsEl.classList.toggle('edit-section', (editState.tool === 'move-section' || editState.tool === 'rotate-section') && !editState.readonly);
      }
      if (!available || !model || editDrag) return;
      var selChanged = prev.sectionSelectedId !== editState.sectionSelectedId;
      var modeChanged = prev.tool !== editState.tool || prev.readonly !== editState.readonly;
      if (selChanged || modeChanged) {
        if (model.doc) {
          if (labelsEl) {
            Array.prototype.slice.call(labelsEl.querySelectorAll('.section-label3d')).forEach(function (el) { el.remove(); });
          }
          disposeGroup(sectionsGroup);
          sectionObjects = [];
          sectionLabelObjects = [];
          sectionMarkerObjects = [];
          pinnedProjectionObjects = [];
          intersectionMarkerObjects = [];
          buildSections(model.doc, nodeMapOf(model.doc), lastVisiblePlacedSet, lastHiddenSet);
        }
        rebuildHandles(model.doc);
        updateHighlight();
      } else {
        rebuildHandles(model.doc);
      }
      needsRender = true;
    }

    var lastActiveTiming = null;
    function setActive(v) {
      active = !!v;
      if (!active) resetTouch3d();
      if (active) needsRender = true;
      if (active && available) {
        var ta0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        resize();
        var ta1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        var rebuilt = false;
        if (model && (model.doc !== lastDoc || filterSigOf(model) !== lastFilterSig || previewSigOf(model) !== lastPreviewSig)) { buildScene(); rebuilt = true; }
        var ta2 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        updateCamera();
        var ta3 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        lastActiveTiming = { resize: Math.round(ta1 - ta0), rebuild: Math.round(ta2 - ta1), rebuilt: rebuilt, camera: Math.round(ta3 - ta2) };
      }
    }

    function focusNode(id) {
      if (!available || !model || !model.doc) return false;
      var pos = S.positionOf(model.doc, id, activeMapIdOf());
      if (!pos) return false;
      cameraState.target.set(pos.x, pos.y, pos.z);
      cameraState.radius = Math.min(cameraState.radius, Math.max(3.5, 7));
      updateCamera();
      return true;
    }

    function fit() {
      if (!available || !model || !model.doc) return false;
      var points = [];
      var mapId = activeMapIdOf();
      var graph = S.buildViewGraph(model.doc, {
        mapId: mapId,
        showHidden: model.showHidden === true,
        showRelations: model.showRelations !== false,
        showStructure: model.showStructure !== false,
        relationTypes: model.relationTypes,
        relationLayers: model.relationLayers,
        keepRelationIds: model.pathHighlight && Array.isArray(model.pathHighlight.relationIds) ? model.pathHighlight.relationIds : null
      });
      graph.placedVisibleIds.forEach(function (id) {
        var p = S.positionOf(model.doc, id, mapId);
        if (p) points.push(p);
      });
      var fitRes = S.cameraFit(points, { minRadius: 4, maxRadius: 90, defaultRadius: 12 });
      cameraState.target.set(fitRes.target.x, fitRes.target.y, fitRes.target.z);
      cameraState.radius = fitRes.radius;
      updateCamera();
      return true;
    }

    function resetCamera() {
      if (!available) return;
      cameraState.target.set(0, 0, 0);
      cameraState.radius = 12;
      cameraState.yaw = 0.72;
      cameraState.pitch = 0.42;
      updateCamera();
    }

    /* Phase 5E: optional per-map camera restore (read-only; camera is never written to knowledge). */
    function setCamera(cam) {
      if (!available) return false;
      if (!cam || typeof cam !== 'object') return false;
      var t = cam.target;
      var okTarget = t && typeof t.x === 'number' && isFinite(t.x) && typeof t.y === 'number' && isFinite(t.y) && typeof t.z === 'number' && isFinite(t.z);
      var okRadius = typeof cam.radius === 'number' && isFinite(cam.radius) && cam.radius > 0;
      var okYaw = typeof cam.yaw === 'number' && isFinite(cam.yaw);
      var okPitch = typeof cam.pitch === 'number' && isFinite(cam.pitch);
      if (!okTarget || !okRadius || !okYaw || !okPitch) return false;
      cameraState.target.set(t.x, t.y, t.z);
      cameraState.radius = cam.radius;
      cameraState.yaw = cam.yaw;
      cameraState.pitch = cam.pitch;
      updateCamera();
      return true;
    }
    function getCamera() {
      return {
        target: { x: cameraState.target.x, y: cameraState.target.y, z: cameraState.target.z },
        radius: cameraState.radius, yaw: cameraState.yaw, pitch: cameraState.pitch
      };
    }

    /* Phase 4: focus a Research Section plane (camera only; never writes data). */
    function focusSection(sectionId) {
      if (!available || !model || !model.doc) return false;
      var sections = Array.isArray(model.doc.researchSections) ? model.doc.researchSections : [];
      var section = sections.find(function (s) { return s && s.id === sectionId; });
      if (!section || !section.plane) return false;
      if ((section.mapId || 'map-main') !== activeMapIdOf()) return false;
      var o = section.plane.origin;
      var ext = sectionExtentOf(section);
      cameraState.target.set(o[0], o[1], o[2]);
      cameraState.radius = clamp(Math.max(ext.u, ext.v) * 1.6 + 4, 4, 80);
      updateCamera();
      return true;
    }

    function getEditInfo() {
      var selId = currentSectionSelectedId();
      var sec = model && model.doc ? selectedSectionOf(model.doc) : null;
      var handles = editHandles.map(function (h) {
        var ps = projectWorld(h.position);
        return {
          id: h.id, kind: h.kind, axisName: h.axisName, sectionId: h.sectionId,
          world: h.position, center: h.center, radius: h.radius, length: h.length,
          screen: ps
        };
      });
      return {
        available: available,
        tool: editState.tool,
        constraint: editState.constraint,
        snap: editState.snap,
        angleSnap: editState.angleSnap,
        readonly: editState.readonly === true,
        dragging: !!editDrag,
        dragKind: editDrag ? editDrag.kind : null,
        dragId: editDrag ? (editDrag.nodeId || editDrag.sectionId) : null,
        dragMode: editDrag ? (editDrag.activeConstraint || editDrag.mode || null) : null,
        dragLastPos: editDrag && editDrag.kind === 'node' ? editDrag.lastPos.slice() : null,
        dragLastPlane: editDrag && editDrag.kind !== 'node' ? editDrag.lastPlane : null,
        dragAngleDeg: editDrag ? (editDrag.angleDeg || 0) : 0,
        selectedSectionId: selId,
        selectedNodeId: model ? (model.selectedId || null) : null,
        handleCount: editHandles.length,
        handles: handles,
        handlePickCount: handlePickables.length,
        sectionPlaneCount: sectionObjects.length,
        selectedSectionPlane: sec ? {
          id: sec.id, origin: sec.plane.origin, normal: sec.plane.normal,
          basisU: sec.plane.basisU, basisV: sec.plane.basisV, thickness: sec.plane.thickness
        } : null
      };
    }

    function getInfo() {
      return {
        available: available,
        fallbackReason: fallbackReason,
        active: active,
        mapId: activeMapIdOf(),
        nodeCount: nodeObjects.size,
        relationCount: edgeObjects.length,
        structureCount: structureObjects.length,
        edgeLabelCount: edgeLabelObjects.length,
        visibleLabelCount: visibleLabelCount,
        ghostCount: ghostObjects.length,
        sectionPlaneCount: sectionObjects.length,
        sectionMarkerCount: sectionMarkerObjects.length,
        pinnedProjectionCount: pinnedProjectionObjects.length,
        sectionLabelCount: sectionLabelObjects.length,
        intersectionMarkerCount: intersectionMarkerObjects.length,
        processMarkerCount: processObjects.length,
        processLinkCount: processObjects.reduce(function (n, po) { return n + (po.linkCount || 0); }, 0),
        processLabelCount: processLabelObjects.length,
        processAnchoredCount: processInfo.anchored.length,
        processUnanchoredIds: processInfo.unanchored.map(function (u) { return u.id; }),
        processUnanchored: processInfo.unanchored.slice(),
        processSelectedId: model ? (model.processSelectedId || null) : null,
        perfMode: model ? (model.perfMode || 'full') : 'full',
        buildMs: Math.round(lastBuildMs),
        activeTiming: lastActiveTiming,
        resizeTiming: lastResizeTiming,
        renderMs: Math.round(lastRenderMs),
        firstRenderMs: firstRenderMs,
        labelMs: Math.round(lastLabelMs),
        renderInfo: renderer && renderer.info ? {
          calls: renderer.info.render.calls,
          triangles: renderer.info.render.triangles,
          geometries: renderer.info.memory.geometries,
          textures: renderer.info.memory.textures,
          programs: renderer.info.programs ? renderer.info.programs.length : 0
        } : null,
        editTool: editState.tool,
        editDragging: !!editDrag,
        editHandleCount: editHandles.length,
        hasSelection: !!(model && model.selectedId && nodeObjects.has(model.selectedId)),
        pathHighlight: (function () {
          var ph = pathSetsOf(model);
          if (!ph) return { active: false, nodeIds: [], relationIds: [], structureEdgeIds: [] };
          return {
            active: true,
            nodeIds: Array.from(ph.nodes).sort(),
            relationIds: Array.from(ph.rels).sort(),
            structureEdgeIds: Array.from(ph.structs).sort(),
            visibleNodeCount: Array.from(ph.nodes).filter(function (id) { return nodeObjects.has(id); }).length
          };
        })(),
        camera: {
          yaw: Number(cameraState.yaw.toFixed(4)),
          pitch: Number(cameraState.pitch.toFixed(4)),
          radius: Number(cameraState.radius.toFixed(4)),
          target: cameraState.target ? { x: cameraState.target.x, y: cameraState.target.y, z: cameraState.target.z } : { x: 0, y: 0, z: 0 }
        },
        graph: lastGraph ? {
          visibleIds: lastGraph.visibleIds.length,
          placedVisibleIds: lastGraph.placedVisibleIds.length,
          relations: lastGraph.relations.length,
          structureEdges: lastGraph.structureEdges.length,
          hiddenIds: lastGraph.hiddenIds.length
        } : null
      };
    }

    init();

    return {
      available: function () { return available; },
      fallbackReason: function () { return fallbackReason; },
      setModel: setModel,
      setEditState: setEditState,
      setActive: setActive,
      resize: resize,
      focusNode: focusNode,
      focusSection: focusSection,
      fit: fit,
      resetCamera: resetCamera,
      setCamera: setCamera,
      getCamera: getCamera,
      updateHighlight: updateHighlight,
      refreshSectionsFromDoc: refreshSectionsFromDoc,
      cancelDrag: cancelDrag,
      isDragging: function () { return !!editDrag; },
      getNodeScreenPosition: function (nodeId) {
        var obj = nodeObjects.get(nodeId);
        if (!obj) return null;
        return projectWorld(obj.position);
      },
      getProcessScreenPosition: function (processId) {
        for (var i = 0; i < processObjects.length; i += 1) {
          if (processObjects[i].id === processId) return projectWorld(processObjects[i].position);
        }
        return null;
      },
      getSectionOriginScreen: function (sectionId) {
        if (!model || !model.doc) return null;
        var sec = (model.doc.researchSections || []).find(function (s) { return s && s.id === sectionId; });
        if (!sec) return null;
        if ((sec.mapId || 'map-main') !== activeMapIdOf()) return null;
        return projectWorld({ x: sec.plane.origin[0], y: sec.plane.origin[1], z: sec.plane.origin[2] });
      },
      projectWorld: projectWorld,
      getEditInfo: getEditInfo,
      getInfo: getInfo
    };
  }

  window.V4Spatial3D = { create: create, FALLBACK_MESSAGE: FALLBACK_MESSAGE };
})();
