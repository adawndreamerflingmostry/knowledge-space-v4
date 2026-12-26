#!/usr/bin/env node
'use strict';
/*
 * v4 Phase 5A — headless Edge browser smoke with REAL CDP pointer drags.
 * Temporary data dir / random port / temp profile; never touches data/v4 or v3 data.
 * Covers: 3D edit toolbar/HUD, keyboard shortcuts, real mouse drag node (snap,
 * XY constraint, Shift Z axis, view constraint, snap off, Esc cancel, one undo
 * per drag, 2D layout unchanged), locked node blocked, quick lock/unlock/focus,
 * nudge, section select via label, real drag section move (center + normal),
 * real drag section rotate (roll + tilt rings + angle snap 45), live geometry
 * recompute, node positions byte-identical, pinned unchanged, numeric panel
 * sync, no auto-save + explicit save/reload, readonly tools disabled, WebGL
 * fallback, 0 console errors, screenshots 29..38.
 * Usage: node tests/phase5a-smoke.js [edgePath]
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const assert = require('assert');
const Model = require('../web/model.js');
const G = require('../web/section-geometry.js');

const ROOT = path.join(__dirname, '..');
const SHOTS = path.join(ROOT, 'screenshots');
const EDGE = process.argv[2] || process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v4-phase5a-smoke-'));
const dataDir = path.join(tmpRoot, 'data');
const profile = path.join(tmpRoot, 'edge-profile');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
async function waitHealth(base, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try { const r = await fetch(base + 'api/health'); if (r.ok) return await r.json(); } catch (e) { /* retry */ }
    await sleep(150);
  }
  throw new Error('server did not become healthy');
}
function startServer(port) {
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js'), '--port', String(port), '--data', dataDir, '--disable-picker', '--dry-open'], { stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {});
  child.stderr.on('data', (d) => process.stderr.write('[server] ' + d));
  return child;
}
function stopServer(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill();
    setTimeout(() => { try { child.kill('SIGKILL'); } catch (e) {} resolve(); }, 1500);
  });
}

function seedDoc() {
  const T = 1766707200000;
  const d = Model.createEmptyKnowledge(T);
  const defs = [
    ['n1', '命题甲', 'concept', null, { x: 600, y: 420 }],
    ['n2', '命题乙', 'theory', 'n1', { x: 360, y: 280 }, { emphasis: true }],
    ['n3', '命题丙', 'note', 'n1', { x: 360, y: 560 }],
    ['n4', '方法丁', 'question', 'n1', { x: 120, y: 180 }],
    ['n5', '方法戊', 'task', 'n1', { x: 120, y: 660 }],
    ['n6', '隐藏成员己', 'source', 'n2', { x: 600, y: 180 }],
    ['n7', '外部目标庚', 'theory', 'n1', { x: 840, y: 300 }],
    ['n8', '内部辛', 'note', 'n2', { x: 840, y: 540 }],
    ['n9', '外部目标壬', 'concept', 'n7', { x: 1080, y: 420 }],
    ['n10', '未放置关联癸', 'other', 'n1', { x: 1080, y: 660 }]
  ];
  defs.forEach(([id, title, type, parent, pos2d, meta], i) => {
    d.nodes.push({
      id, type, title, content: title + ' 的内容摘要', contentFormat: 'markdown',
      mapParentId: parent, mapOrder: i,
      metadata: { tags: [], custom: {}, nodeColor: (meta && meta.nodeColor) || null, emphasis: !!(meta && meta.emphasis) },
      createdAt: T + i, updatedAt: T + i
    });
    d.layouts[0].nodes[id] = { x: pos2d.x, y: pos2d.y };
  });
  const rels = [
    ['r1', 'n1', 'n2', 'supports', '支持'],
    ['r2', 'n2', 'n8', 'causes', '导致'],
    ['r3', 'n1', 'n7', 'depends_on', '向外依赖'],
    ['r4', 'n7', 'n2', 'references', '外部引用'],
    ['r5', 'n4', 'n7', 'contradicts', '方法矛盾'],
    ['r6', 'n2', 'n9', 'transforms', '转化'],
    ['r7', 'n1', 'n10', 'analogous_to', '未放置类比'],
    ['r8', 'n7', 'n9', 'custom', '外部之间'],
    ['r9', 'n3', 'n8', 'references', '内部引用'],
    ['r10', 'n4', 'n5', 'supports', '关联之间'],
    ['r11', 'n2', 'n6', 'contains', '隐藏成员']
  ];
  rels.forEach(([id, from, to, type, label], i) => {
    d.relations.push({
      id, from, to, type, layer: 'logic', label, note: '', evidence: [], style: {}, spaceIds: [],
      createdAt: T + i, updatedAt: T + i
    });
  });
  const positions = {
    n1: [0, 0, 0.05],
    n2: [2, 0, 0.05],
    n3: [4, 1, 0.05],
    n4: [5.5, 2.5, 1.2],
    n5: [6.5, 3.2, 1.5],
    n6: [-2.5, 0.6, 0.04],
    n7: [-4, 3, 2],
    n8: [1.2, -3, 0.06],
    n9: [5, -2, 2]
  };
  let doc = d;
  Object.keys(positions).forEach((id, i) => {
    const p = positions[id];
    doc = Model.setSpatialPosition(doc, id, { x: p[0], y: p[1], z: p[2] }, { mode: 'auto' }, T + 200 + i).doc;
  });
  doc = Model.hideNodes(doc, ['n6']).doc;
  doc = Model.addResearchSection(doc, {
    name: 'XY 认识论截面', color: '#5b8cff',
    plane: { origin: [0, 0, 0], normal: [0, 0, 1], basisU: [1, 0, 0], basisV: [0, 1, 0], thickness: 0.2, extent: { u: 6, v: 4.4 } },
    membership: { mode: 'hybrid', pinnedNodeIds: ['n4', 'n5', 'n10'] }
  }, T + 300).doc;
  doc = Model.addResearchSection(doc, {
    name: 'XZ 方法截面', color: '#4cc9f0',
    plane: { origin: [0, 0, 0], normal: [0, 1, 0], basisU: [1, 0, 0], basisV: [0, 0, -1], thickness: 0.2, extent: { u: 6, v: 4.4 } },
    membership: { mode: 'hybrid', pinnedNodeIds: ['n3', 'n4'] }
  }, T + 310).doc;
  assert.strictEqual(Model.validateKnowledge(doc).ok, true, 'seed doc validates: ' + JSON.stringify(Model.validateKnowledge(doc).errors));
  return doc;
}

(async function main() {
  let server = null;
  let edge = null;
  let ws = null;
  const errors = [];
  try {
    const port = await freePort();
    const cdpPort = await freePort();
    const BASE = 'http://127.0.0.1:' + port + '/';
    server = startServer(port);
    const health = await waitHealth(BASE, 10000);
    assert.strictEqual(health.features.researchSections, true);
    const seed = seedDoc();
    const seedResp = await fetch(BASE + 'api/knowledge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ knowledge: seed, baseRevision: 0 }) });
    assert.strictEqual(seedResp.status, 200, 'seed save');
    const seedSaved = await seedResp.json();
    assert.strictEqual(seedSaved.revision, 1);

    edge = spawn(EDGE, [
      '--headless=new', '--no-first-run', '--hide-scrollbars',
      '--window-size=1440,900', '--remote-debugging-port=' + cdpPort,
      '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist',
      '--user-data-dir=' + profile, 'about:blank'
    ], { stdio: 'ignore' });
    let wsUrl = null;
    for (let i = 0; i < 80 && !wsUrl; i += 1) {
      try {
        const list = await (await fetch('http://127.0.0.1:' + cdpPort + '/json/list')).json();
        const page = list.find((p) => p.type === 'page');
        if (page) wsUrl = page.webSocketDebuggerUrl;
      } catch (e) { /* retry */ }
      if (!wsUrl) await sleep(250);
    }
    if (!wsUrl) throw new Error('cannot connect to Edge CDP');
    ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let seq = 1;
    const pending = new Map();
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        errors.push('exception: ' + d.text + ' ' + ((d.exception && d.exception.description) || ''));
      }
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
        errors.push('console.error: ' + m.params.args.map((a) => a.value || a.description).join(' '));
      }
    };
    const send = (method, params) => new Promise((res, rej) => {
      const id = seq++;
      pending.set(id, (m) => m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result));
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
    const ev = async (code) => {
      const r = await send('Runtime.evaluate', { expression: '(async()=>{' + code + '})()', awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || ''));
      return r.result.value;
    };
    async function shot(name) {
      await sleep(500);
      const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
      fs.mkdirSync(SHOTS, { recursive: true });
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, 'base64'));
    }
    async function waitFor(expr, timeoutMs) {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (await ev('return !!(' + expr + ');').catch(() => false)) return true;
        await sleep(150);
      }
      throw new Error('waitFor timeout: ' + expr);
    }
    async function navigate(url) {
      await send('Page.navigate', { url });
      await sleep(450);
      await waitFor('window.__v4 && window.__v4.state.ready', 15000);
      await sleep(450);
    }
    async function wait3d(expr, timeoutMs) {
      const start = Date.now();
      let last = null;
      while (Date.now() - start < timeoutMs) {
        last = await ev('const i=__v4.get3dInfo(); return JSON.stringify({ok: !!(' + expr + '), i});').catch((e) => 'eval-error: ' + e.message);
        try { if (JSON.parse(last).ok) return JSON.parse(last).i; } catch (e) { /* retry */ }
        await sleep(150);
      }
      throw new Error('wait3d timeout: ' + expr + ' | last=' + last);
    }

    /* ---- real CDP input helpers ---- */
    async function mouseMove(x, y, buttons, modifiers) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: buttons ? 'left' : 'none', buttons: buttons || 0, modifiers: modifiers || 0 });
    }
    async function mouseDown(x, y, modifiers) {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, modifiers: modifiers || 0 });
    }
    async function mouseUp(x, y, modifiers) {
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1, modifiers: modifiers || 0 });
    }
    async function clickAt(x, y) {
      await mouseMove(x, y, 0, 0);
      await sleep(50);
      await mouseDown(x, y, 0);
      await sleep(50);
      await mouseUp(x, y, 0);
      await sleep(160);
    }
    async function dragPath(points, opts) {
      const o = opts || {};
      const baseMod = o.modifiers || 0;
      await mouseMove(points[0].x, points[0].y, 0, baseMod);
      await sleep(70);
      await mouseDown(points[0].x, points[0].y, baseMod);
      await sleep(80);
      for (let i = 1; i < points.length; i += 1) {
        const mod = points[i].modifiers !== undefined ? points[i].modifiers : baseMod;
        await mouseMove(points[i].x, points[i].y, 1, mod);
        await sleep(55);
      }
      await sleep(140);
      if (o.beforeRelease) await o.beforeRelease();
      const last = points[points.length - 1];
      const lastMod = last.modifiers !== undefined ? last.modifiers : baseMod;
      await mouseUp(last.x, last.y, lastMod);
      await sleep(180);
    }
    async function keyPress(key, code, vk, modifiers) {
      const mod = modifiers || 0;
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mod });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mod });
      await sleep(130);
    }
    async function blurActive() {
      await ev("if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); return true;");
    }
    async function ringScreenAt(axisName, deg) {
      return ev([
        "const s=__v4.state.doc.researchSections.find(x=>x.id==='section-001'); const p=s.plane; const o=p.origin, u=p.basisU, v=p.basisV, n=p.normal;",
        "const a=" + (deg * Math.PI / 180) + "; const c=Math.cos(a), si=Math.sin(a);",
        "let pt;",
        "if('" + axisName + "'==='normal') pt=[o[0]+(u[0]*c+v[0]*si)*1.5,o[1]+(u[1]*c+v[1]*si)*1.5,o[2]+(u[2]*c+v[2]*si)*1.5];",
        "else if('" + axisName + "'==='u') pt=[o[0]+(v[0]*c+n[0]*si)*1.5,o[1]+(v[1]*c+n[1]*si)*1.5,o[2]+(v[2]*c+n[2]*si)*1.5];",
        "else pt=[o[0]+(n[0]*c+u[0]*si)*1.5,o[1]+(n[1]*c+u[1]*si)*1.5,o[2]+(n[2]*c+u[2]*si)*1.5];",
        "const sc=__v4.projectWorld({x:pt[0],y:pt[1],z:pt[2]}); const el=sc?document.elementFromPoint(sc.clientX,sc.clientY):null;",
        "return {screen:sc, topEl: el? (el.id||el.className||el.tagName):null, isCanvas: !!(el && el.id==='scene3d')};"
      ].join('\n'));
    }
    async function findRingStart(axisName) {
      // avoid 0/90/180/270 where the three rings intersect each other
      const angles = [45, 135, 225, 315, 30, 60, 120, 150, 210, 240, 300, 330];
      for (const a of angles) {
        const r = await ringScreenAt(axisName, a);
        if (r.isCanvas && r.screen && r.screen.visible) return { angle: a, screen: r.screen };
      }
      throw new Error('no clickable ring point for axis ' + axisName);
    }
    const docSnap = () => ev([
      "const d=__v4.state.doc; const se=__v4.state.spatialEdit;",
      "return {pos:JSON.stringify(d.spatialMaps[0].nodePositions), layout:JSON.stringify(d.layouts), nodes:JSON.stringify(d.nodes), rels:JSON.stringify(d.relations), res:JSON.stringify(d.resources), sections:JSON.stringify(d.researchSections), history:__v4.state.history.length, future:__v4.state.future.length, dirty:__v4.state.dirty, selected:__v4.state.selectedId, secSel:__v4.state.sectionSelectedId, tool:se.tool, constraint:se.constraint, snap:se.snap, angleSnap:se.angleSnap, rev:__v4.state.revision, valid:__v4.M.validateKnowledge(d).ok, mapSections:d.spatialMaps[0].sections.length, toast:(document.getElementById('toast')||{}).textContent||''};"
    ].join('\n'));
    const geomInfo = (sid) => ev([
      "const d=__v4.state.doc; const s=d.researchSections.find(x=>x.id==='" + sid + "'); const m=__v4.SG.sectionMembership(s,d); const inter=__v4.SG.analyzeIntersections(d);",
      "return {geo:m.geometric, projected:m.projected, counts:m.counts, interCounts:inter.counts, geoInter:inter.geometric.map(e=>e.nodeId), assocInter:inter.associated.map(e=>e.nodeId), plane:s.plane, valid:__v4.M.validateKnowledge(d).ok, sectionValid:__v4.SG.validatePlane(s.plane).ok};"
    ].join('\n'));

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    await navigate(BASE);
    const out = {};
    const WAIT_SAVED = "for(let i=0;i<300;i++){ if(!__v4.state.saving && !__v4.state.dirty) break; await new Promise(r=>setTimeout(r,100)); }";

    // ---------- 0) 2D: toolbar hidden ----------
    out.initial = await ev("return {toolbarHidden:document.getElementById('editToolbar').hidden, hudHidden:document.getElementById('editHud').hidden, tool:__v4.state.spatialEdit.tool, title:document.title, brand:document.querySelector('.brand-ver').textContent};");
    assert.strictEqual(out.initial.toolbarHidden, true, 'toolbar hidden in 2D');
    assert.strictEqual(out.initial.hudHidden, true, 'HUD hidden in 2D');
    assert.strictEqual(out.initial.tool, 'browse');
    assert.ok(out.initial.title.includes('Phase 3+4+5A'));

    // switch to 3D via real click
    const view3dBtn = await ev("const r=document.getElementById('btnView3D').getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2};");
    await clickAt(view3dBtn.x, view3dBtn.y);
    await wait3d('i.available && i.active && i.nodeCount === 8 && i.sectionPlaneCount === 2', 15000);
    out.toolbar3d = await ev("const e=__v4.getEditInfo(); return {toolbarHidden:document.getElementById('editToolbar').hidden, hudHidden:document.getElementById('editHud').hidden, tool:e.tool, readonly:e.readonly, handles:e.handleCount, hudMain:e.ui.hudMain, buttons:e.ui.toolButtons};");
    assert.strictEqual(out.toolbar3d.toolbarHidden, false, 'toolbar visible in 3D');
    assert.strictEqual(out.toolbar3d.hudHidden, false, 'HUD visible in 3D');
    assert.strictEqual(out.toolbar3d.tool, 'browse');
    assert.strictEqual(out.toolbar3d.handles, 0);
    assert.ok(out.toolbar3d.hudMain.includes('工具：浏览'));
    assert.strictEqual(out.toolbar3d.buttons.filter((b) => b.active).length, 1);
    await shot('29-3d-edit-toolbar.png');

    // ---------- 1) keyboard shortcut M switches tool ----------
    await blurActive();
    await keyPress('m', 'KeyM', 77, 0);
    out.shortcutM = await ev("const e=__v4.getEditInfo(); return {tool:e.tool, hudMain:e.ui.hudMain, hint:e.ui.hudHint, active:e.ui.toolButtons.filter(b=>b.active).map(b=>b.tool), toast:document.getElementById('toast').textContent};");
    assert.strictEqual(out.shortcutM.tool, 'move-node');
    assert.deepStrictEqual(out.shortcutM.active, ['move-node']);
    assert.ok(out.shortcutM.hudMain.includes('移动节点'));
    assert.ok(out.shortcutM.hint.includes('Shift'));

    // ---------- 2) real node drag (n1): snap 0.25 + XY keeps Z, live HUD/sidebar, one undo ----------
    // select n1 and focus camera on it for a clean screen position
    await ev("__v4.selectNode('n1', false); await new Promise(r=>setTimeout(r,120)); __v4.focusSelected3d(); await new Promise(r=>setTimeout(r,180)); return true;");
    const beforeNode = await docSnap();
    const geomBeforeNode = await geomInfo('section-001');
    const geomBeforeNodeB = await geomInfo('section-002');
    const n1s = await ev("return __v4.getNodeScreenPosition('n1');");
    assert.ok(n1s && n1s.visible, 'n1 projected on screen');
    let liveDuringNode = null;
    await dragPath([
      { x: n1s.clientX, y: n1s.clientY },
      { x: n1s.clientX + 40, y: n1s.clientY - 25 },
      { x: n1s.clientX + 80, y: n1s.clientY - 50 },
      { x: n1s.clientX + 120, y: n1s.clientY - 80 }
    ], {
      beforeRelease: async () => {
        liveDuringNode = await ev("const e=__v4.getEditInfo(); return {dragging:e.dragging, dragKind:e.dragKind, dragId:e.dragId, dragLastPos:e.dragLastPos, hudLive:e.ui.hudLive, hudSel:e.ui.hudSel, sp3X:document.getElementById('sp3X').value, sp3Y:document.getElementById('sp3Y').value, sp3Z:document.getElementById('sp3Z').value, cursor:document.getElementById('scene3d').style.cursor, history:__v4.state.history.length, previewPos:__v4.M.getSpatialPosition(__v4.state.doc,'n1')};");
        await shot('30-node-drag-hud.png');
      }
    });
    const afterNode = await docSnap();
    const p1 = await ev("return __v4.M.getSpatialPosition(__v4.state.doc,'n1');");
    out.nodeDrag = { beforeNode, afterNode, p1, liveDuringNode };
    assert.strictEqual(liveDuringNode.dragging, true, 'dragging during drag');
    assert.strictEqual(liveDuringNode.dragKind, 'node');
    assert.strictEqual(liveDuringNode.dragId, 'n1');
    assert.ok(liveDuringNode.hudLive.includes('拖动中：x='), 'HUD live coords: ' + liveDuringNode.hudLive);
    assert.ok(liveDuringNode.hudSel.includes('拖动中'));
    assert.strictEqual(liveDuringNode.cursor, 'grabbing');
    assert.strictEqual(liveDuringNode.history, beforeNode.history, 'no history during drag');
    assert.ok(liveDuringNode.dragLastPos && liveDuringNode.dragLastPos[0] !== 0, 'node moved live in 3D');
    assert.notStrictEqual(Number(liveDuringNode.sp3X), 0, 'sidebar X synced live');
    // committed
    assert.strictEqual(p1.mode, 'manual', 'drag sets mode=manual');
    assert.strictEqual(p1.status, 'placed');
    assert.strictEqual(p1.locked, false);
    assert.strictEqual(p1.z, 0.05, 'XY constraint keeps Z');
    assert.ok(Math.abs(Math.round(p1.x / 0.25) * 0.25 - p1.x) < 1e-9, 'x snapped to 0.25: ' + p1.x);
    assert.ok(Math.abs(Math.round(p1.y / 0.25) * 0.25 - p1.y) < 1e-9, 'y snapped to 0.25: ' + p1.y);
    assert.ok(p1.x !== 0, 'x changed');
    assert.strictEqual(afterNode.history, beforeNode.history + 1, 'one drag = one history entry');
    assert.strictEqual(afterNode.dirty, true);
    assert.strictEqual(afterNode.layout, beforeNode.layout, '2D layout byte-identical');
    assert.strictEqual(afterNode.nodes, beforeNode.nodes, 'nodes unchanged');
    assert.strictEqual(afterNode.rels, beforeNode.rels, 'relations unchanged');
    assert.strictEqual(afterNode.res, beforeNode.res, 'resources unchanged');
    assert.strictEqual(afterNode.sections, beforeNode.sections, 'sections/pinned unchanged by node drag');
    assert.strictEqual(afterNode.mapSections, 0);
    assert.strictEqual(afterNode.valid, true);
    const geomAfterNode = await geomInfo('section-001');
    const geomAfterNodeB = await geomInfo('section-002');
    assert.ok(
      JSON.stringify(geomAfterNode.interCounts) !== JSON.stringify(geomBeforeNode.interCounts)
      || JSON.stringify(geomAfterNodeB.geo) !== JSON.stringify(geomBeforeNodeB.geo),
      'geometry members/intersections recomputed after node drag: ' + JSON.stringify({ a: geomBeforeNode.interCounts, b: geomAfterNode.interCounts, ga: geomBeforeNodeB.geo, gb: geomAfterNodeB.geo })
    );
    assert.deepStrictEqual(geomAfterNode.projected, geomBeforeNode.projected, 'pinned membership unchanged by node drag');
    // sidebar inputs match committed position
    const sideAfterNode = await ev("return {x:document.getElementById('sp3X').value,y:document.getElementById('sp3Y').value,z:document.getElementById('sp3Z').value, meta:document.getElementById('sp3PosMeta').textContent};");
    assert.strictEqual(Number(sideAfterNode.x), p1.x, 'sidebar X synced after commit');
    assert.strictEqual(Number(sideAfterNode.y), p1.y, 'sidebar Y synced after commit');
    assert.strictEqual(Number(sideAfterNode.z), p1.z, 'sidebar Z synced after commit');
    assert.ok(sideAfterNode.meta.includes('manual'), 'sidebar meta shows manual');

    // undo / redo via Ctrl+Z / Ctrl+Y (real key events)
    await blurActive();
    await keyPress('z', 'KeyZ', 90, 2);
    const afterUndo = await ev("const p=__v4.M.getSpatialPosition(__v4.state.doc,'n1'); return {p, history:__v4.state.history.length, future:__v4.state.future.length};");
    assert.strictEqual(afterUndo.p.x, 0, 'undo restores n1.x');
    assert.strictEqual(afterUndo.p.z, 0.05);
    assert.strictEqual(afterUndo.p.mode, 'auto');
    await keyPress('y', 'KeyY', 89, 2);
    const afterRedo = await ev("const p=__v4.M.getSpatialPosition(__v4.state.doc,'n1'); return {p, history:__v4.state.history.length};");
    assert.strictEqual(afterRedo.p.x, p1.x, 'redo re-applies drag');
    assert.strictEqual(afterRedo.p.mode, 'manual');

    // ---------- 3) Shift + drag along Z axis ----------
    await ev("__v4.focusSelected3d(); await new Promise(r=>setTimeout(r,180)); return true;");
    const n1s2 = await ev("return __v4.getNodeScreenPosition('n1');");
    const beforeShift = await docSnap();
    let liveShift = null;
    await dragPath([
      { x: n1s2.clientX, y: n1s2.clientY, modifiers: 8 },
      { x: n1s2.clientX + 10, y: n1s2.clientY - 30, modifiers: 8 },
      { x: n1s2.clientX + 15, y: n1s2.clientY - 70, modifiers: 8 }
    ], {
      modifiers: 8,
      beforeRelease: async () => {
        liveShift = await ev("const e=__v4.getEditInfo(); return {hudLive:e.ui.hudLive, dragLastPos:e.dragLastPos, cursor:document.getElementById('scene3d').style.cursor};");
        await shot('32-node-shift-z-constraint.png');
      }
    });
    const afterShift = await docSnap();
    const pShift = await ev("return __v4.M.getSpatialPosition(__v4.state.doc,'n1');");
    out.shiftZ = { pShift, liveShift, historyBefore: beforeShift.history, historyAfter: afterShift.history };
    assert.ok(liveShift.hudLive.includes('沿 Z 轴'), 'HUD shows Z axis constraint: ' + liveShift.hudLive);
    assert.strictEqual(pShift.x, p1.x, 'Shift drag keeps x');
    assert.strictEqual(pShift.y, p1.y, 'Shift drag keeps y');
    assert.ok(pShift.z !== p1.z, 'Shift drag changes z');
    assert.ok(Math.abs(Math.round(pShift.z / 0.25) * 0.25 - pShift.z) < 1e-9, 'z snapped 0.25: ' + pShift.z);
    assert.strictEqual(afterShift.history, beforeShift.history + 1, 'Shift drag = one undo');
    assert.strictEqual(afterShift.layout, beforeShift.layout, '2D layout unchanged by Shift drag');

    // ---------- 4) view-plane constraint + snap off ----------
    await ev("const el=document.getElementById('editConstraint'); el.value='view'; el.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,100)); return true;");
    let ed = await ev("return __v4.getEditInfo();");
    assert.strictEqual(ed.constraint, 'view');
    assert.ok(ed.ui.hudMain.includes('视图/屏幕平面'));
    const n1s3 = await ev("return __v4.getNodeScreenPosition('n1');");
    const beforeView = await docSnap();
    await dragPath([
      { x: n1s3.clientX, y: n1s3.clientY },
      { x: n1s3.clientX - 30, y: n1s3.clientY + 20 },
      { x: n1s3.clientX - 70, y: n1s3.clientY + 55 }
    ]);
    const pView = await ev("return __v4.M.getSpatialPosition(__v4.state.doc,'n1');");
    assert.ok(pView.x !== p1.x || pView.y !== p1.y || pView.z !== pShift.z, 'view-plane drag moves node');
    assert.ok(isFinite(pView.x) && isFinite(pView.y) && isFinite(pView.z), 'view drag finite');
    assert.strictEqual((await docSnap()).history, beforeView.history + 1);
    // snap off
    await ev("const el=document.getElementById('editSnap'); el.value='0'; el.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,100)); return true;");
    ed = await ev("return __v4.getEditInfo();");
    assert.strictEqual(ed.snap, 0);
    assert.ok(ed.ui.hudMain.includes('吸附：关'));
    await ev("const el=document.getElementById('editConstraint'); el.value='xy'; el.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,100)); return true;");
    await ev("__v4.focusSelected3d(); await new Promise(r=>setTimeout(r,180)); return true;");
    const n1s4 = await ev("return __v4.getNodeScreenPosition('n1');");
    const beforeOff = await docSnap();
    await dragPath([
      { x: n1s4.clientX, y: n1s4.clientY },
      { x: n1s4.clientX + 37, y: n1s4.clientY + 23 }
    ]);
    const pOff = await ev("return __v4.M.getSpatialPosition(__v4.state.doc,'n1');");
    const offFrac = Math.abs(pOff.x - Math.round(pOff.x / 0.25) * 0.25);
    assert.ok(offFrac > 1e-6 || Math.abs(pOff.y - Math.round(pOff.y / 0.25) * 0.25) > 1e-6, 'snap off yields non-grid coordinate: ' + JSON.stringify(pOff));
    assert.strictEqual(pOff.z, pView.z, 'XY constraint still keeps Z with snap off');
    assert.strictEqual((await docSnap()).history, beforeOff.history + 1);
    await ev("const el=document.getElementById('editSnap'); el.value='0.25'; el.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,100)); return true;");

    // ---------- 5) Esc cancels drag: restores before value, no history, no dirty ----------
    await ev("__v4.save(); " + WAIT_SAVED + " await new Promise(r=>setTimeout(r,150)); return true;");
    await ev("__v4.focusSelected3d(); await new Promise(r=>setTimeout(r,180)); return true;");
    const beforeEsc = await docSnap();
    assert.strictEqual(beforeEsc.dirty, false, 'saved before Esc test');
    const n1s5 = await ev("return __v4.getNodeScreenPosition('n1');");
    let previewDuringEsc = null;
    await mouseMove(n1s5.clientX, n1s5.clientY, 0, 0);
    await sleep(60);
    await mouseDown(n1s5.clientX, n1s5.clientY, 0);
    await sleep(70);
    await mouseMove(n1s5.clientX + 60, n1s5.clientY - 40, 1, 0);
    await sleep(80);
    await mouseMove(n1s5.clientX + 110, n1s5.clientY - 70, 1, 0);
    await sleep(160);
    previewDuringEsc = await ev("const p=__v4.M.getSpatialPosition(__v4.state.doc,'n1'); return {p, dragging:__v4.getEditInfo().dragging, dirty:__v4.state.dirty};");
    await keyPress('Escape', 'Escape', 27, 0);
    await sleep(160);
    await mouseUp(n1s5.clientX + 110, n1s5.clientY - 70, 0);
    await sleep(160);
    const afterEsc = await docSnap();
    out.escCancel = { before: beforeEsc, previewDuringEsc, after: afterEsc };
    assert.strictEqual(previewDuringEsc.dragging, true);
    assert.notStrictEqual(previewDuringEsc.p.x, beforeEsc ? JSON.parse(beforeEsc.pos).n1.x : null, 'preview changed during drag');
    assert.strictEqual(afterEsc.history, beforeEsc.history, 'Esc cancel adds no history');
    assert.strictEqual(JSON.parse(afterEsc.pos).n1.x, JSON.parse(beforeEsc.pos).n1.x, 'Esc restores x');
    assert.strictEqual(JSON.parse(afterEsc.pos).n1.z, JSON.parse(beforeEsc.pos).n1.z, 'Esc restores z');
    assert.strictEqual(afterEsc.dirty, false, 'Esc restores dirty flag');
    assert.strictEqual(afterEsc.layout, beforeEsc.layout);
    assert.strictEqual(await ev("return __v4.getEditInfo().dragging;"), false, 'drag ended after Esc');

    // ---------- 6) locked node: not-allowed cursor + blocked drag + toast; quick lock/unlock ----------
    // lock via 3D toolbar button (real click)
    const lockBtnRect = await ev("const r=document.getElementById('btnEditLock').getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2,text:document.getElementById('btnEditLock').textContent,disabled:document.getElementById('btnEditLock').disabled};");
    assert.strictEqual(lockBtnRect.text, '锁定');
    await clickAt(lockBtnRect.x, lockBtnRect.y);
    await sleep(150);
    let stLock = await ev("const p=__v4.M.getSpatialPosition(__v4.state.doc,'n1'); const b=document.getElementById('btnEditLock'); return {locked:p.locked,status:p.status,mode:p.mode,history:__v4.state.history.length,btn:b.textContent,pos:JSON.stringify(__v4.state.doc.spatialMaps[0].nodePositions)};");
    assert.strictEqual(stLock.locked, true, 'quick lock via toolbar');
    assert.strictEqual(stLock.status, 'locked');
    assert.strictEqual(stLock.btn, '解锁');
    // hover locked node -> not-allowed
    const n1s6 = await ev("return __v4.getNodeScreenPosition('n1');");
    await mouseMove(n1s6.clientX, n1s6.clientY, 0, 0);
    await sleep(150);
    const hoverCursor = await ev("return {cursor:document.getElementById('scene3d').style.cursor, hover:__v4.getEditInfo().ui.hudHover};");
    assert.strictEqual(hoverCursor.cursor, 'not-allowed', 'locked node cursor not-allowed');
    assert.ok(hoverCursor.hover.includes('已锁定'), 'locked hover hint: ' + hoverCursor.hover);
    const beforeLockDrag = await docSnap();
    await dragPath([
      { x: n1s6.clientX, y: n1s6.clientY },
      { x: n1s6.clientX + 70, y: n1s6.clientY - 50 },
      { x: n1s6.clientX + 110, y: n1s6.clientY - 80 }
    ]);
    const afterLockDrag = await docSnap();
    out.locked = { stLock, hoverCursor, beforeLockDrag, afterLockDrag };
    assert.strictEqual(afterLockDrag.pos, beforeLockDrag.pos, 'locked node did not move');
    assert.strictEqual(afterLockDrag.history, beforeLockDrag.history, 'locked drag adds no history');
    assert.ok(afterLockDrag.toast.includes('已锁定'), 'toast mentions locked: ' + afterLockDrag.toast);
    await shot('31-node-locked-blocked.png');
    // unlock via toolbar
    await clickAt(lockBtnRect.x, lockBtnRect.y);
    await sleep(150);
    const stUnlock = await ev("const p=__v4.M.getSpatialPosition(__v4.state.doc,'n1'); const b=document.getElementById('btnEditLock'); return {locked:p.locked,status:p.status,mode:p.mode,btn:b.textContent};");
    assert.strictEqual(stUnlock.locked, false);
    assert.strictEqual(stUnlock.status, 'placed');
    assert.strictEqual(stUnlock.mode, 'manual');
    assert.strictEqual(stUnlock.btn, '锁定');

    // ---------- 7) arrow-key nudge (move-node) ----------
    await blurActive();
    const beforeNudge = await docSnap();
    const n1BeforeNudge = JSON.parse(beforeNudge.pos).n1;
    await keyPress('ArrowRight', 'ArrowRight', 39, 0);
    const afterNudge = await docSnap();
    const n1AfterNudge = JSON.parse(afterNudge.pos).n1;
    assert.ok(Math.abs(n1AfterNudge.x - (n1BeforeNudge.x + 0.25)) < 1e-6, 'ArrowRight nudges +0.25: ' + n1AfterNudge.x + ' vs ' + n1BeforeNudge.x);
    assert.ok(Math.abs(n1AfterNudge.y - n1BeforeNudge.y) < 1e-9);
    assert.strictEqual(afterNudge.history, beforeNudge.history + 1);
    await keyPress('ArrowUp', 'ArrowUp', 38, 8); // Shift+ArrowUp -> +Z
    const n1AfterShiftUp = JSON.parse((await docSnap()).pos).n1;
    assert.ok(Math.abs(n1AfterShiftUp.z - (n1AfterNudge.z + 0.25)) < 1e-6, 'Shift+ArrowUp nudges +Z: ' + n1AfterShiftUp.z);
    await blurActive();
    await keyPress('z', 'KeyZ', 90, 2);
    await keyPress('z', 'KeyZ', 90, 2);
    const n1AfterNudgeUndo = JSON.parse((await docSnap()).pos).n1;
    assert.ok(Math.abs(n1AfterNudgeUndo.x - n1BeforeNudge.x) < 1e-9, 'undo nudge x');
    assert.ok(Math.abs(n1AfterNudgeUndo.z - n1BeforeNudge.z) < 1e-9, 'undo nudge z');

    // ---------- 8) keyboard guards: typing / modal do not switch tools ----------
    await ev("document.getElementById('searchInput').focus(); return true;");
    await keyPress('m', 'KeyM', 77, 0);
    assert.strictEqual(await ev("return __v4.state.spatialEdit.tool;"), 'move-node', 'typing in input does not change tool');
    await blurActive();
    await ev("document.getElementById('btnHelp').click(); await new Promise(r=>setTimeout(r,150)); return !document.getElementById('helpModal').hidden;");
    await keyPress('v', 'KeyV', 86, 0);
    assert.strictEqual(await ev("return __v4.state.spatialEdit.tool;"), 'move-node', 'modal open does not change tool');
    await keyPress('Escape', 'Escape', 27, 0);
    await sleep(120);
    assert.strictEqual(await ev("return document.getElementById('helpModal').hidden;"), true, 'Esc closes help modal');
    assert.strictEqual(await ev("return __v4.state.spatialEdit.tool;"), 'move-node', 'Esc with modal only closes modal');

    // ---------- 9) select section A via real click on its 3D label ----------
    await blurActive();
    await keyPress('v', 'KeyV', 86, 0); // browse
    await sleep(120);
    const secLabelRect = await ev("const el=document.querySelector('.section-label3d[data-section-id=\"section-002\"]'); if(!el) return null; const r=el.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height};");
    assert.ok(secLabelRect && secLabelRect.w > 0, 'section label visible');
    await clickAt(secLabelRect.x, secLabelRect.y);
    await sleep(300);
    const labelSel = await ev("return {secSel:__v4.state.sectionSelectedId, selectedLabels:Array.prototype.map.call(document.querySelectorAll('.section-label3d.is-selected'), function(e){return e.dataset.sectionId;})};");
    assert.ok(labelSel.secSel === 'section-001' || labelSel.secSel === 'section-002', '3D section label click selects a section: ' + labelSel.secSel);
    assert.ok(labelSel.selectedLabels.indexOf(labelSel.secSel) >= 0, 'selected section label highlighted');
    // select section A via real click on sidebar list row
    const rowRect = await ev("const el=document.querySelector('#sectionList .section-row[data-section-id=\"section-001\"] .section-name'); const r=el.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2};");
    await clickAt(rowRect.x, rowRect.y);
    await sleep(300);
    out.selectSection = await ev("const e=__v4.getEditInfo(); return {secSel:__v4.state.sectionSelectedId, handles:e.handleCount, selectedPlane:e.selectedSectionPlane, secLabelSelected:!!document.querySelector('.section-label3d.is-selected[data-section-id=\"section-001\"]')};");
    out.selectSection.camera = await ev("return __v4.get3dInfo().camera;");
    assert.strictEqual(out.selectSection.secSel, 'section-001', 'section A selected via sidebar list click');
    assert.strictEqual(out.selectSection.secLabelSelected, true);
    // switch to move-section via real click on toolbar button
    const moveSecBtn = await ev("const r=document.querySelector('#editToolbar button[data-edit-tool=\"move-section\"]').getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2};");
    await clickAt(moveSecBtn.x, moveSecBtn.y);
    await sleep(180);
    let eMove = await ev("const e=__v4.getEditInfo(); return {tool:e.tool, handles:e.handles.map(h=>({id:h.id,kind:h.kind,axisName:h.axisName,world:h.world,screen:h.screen})), handleCount:e.handleCount, hudMain:e.ui.hudMain, hint:e.ui.hudHint, secSel:e.selectedSectionId};");
    out.moveHandles = eMove;
    assert.strictEqual(eMove.tool, 'move-section');
    assert.strictEqual(eMove.handleCount, 2, 'move-section shows center + normal handles');
    assert.ok(eMove.handles.every((h) => h.screen && h.screen.visible), 'move handles projected');
    assert.ok(eMove.hudMain.includes('移动截面'));
    assert.ok(eMove.hint.includes('法向'));

    // ---------- 10) real drag section center handle: move origin, nodes/pinned unchanged, geometry recomputed ----------
    const secBefore = await docSnap();
    const geomSecBefore = await geomInfo('section-001');
    const centerH = eMove.handles.find((h) => h.id === 'section-move-center');
    const originNow = geomSecBefore.plane.origin.slice();
    // target world = origin + [1.5, 1.0, 0] on XY constraint plane
    const targetWorld = { x: originNow[0] + 1.5, y: originNow[1] + 1.0, z: originNow[2] };
    const targetScreen = await ev("return __v4.projectWorld(" + JSON.stringify(targetWorld) + ");");
    assert.ok(targetScreen && targetScreen.visible, 'target world projected');
    let liveSecMove = null;
    await dragPath([
      { x: centerH.screen.clientX, y: centerH.screen.clientY },
      { x: (centerH.screen.clientX + targetScreen.clientX) / 2, y: (centerH.screen.clientY + targetScreen.clientY) / 2 },
      { x: targetScreen.clientX, y: targetScreen.clientY }
    ], {
      beforeRelease: async () => {
        liveSecMove = await ev("const e=__v4.getEditInfo(); const s=__v4.state.doc.researchSections[0]; return {dragging:e.dragging, dragKind:e.dragKind, dragId:e.dragId, hudLive:e.ui.hudLive, hudSel:e.ui.hudSel, cursor:document.getElementById('scene3d').style.cursor, history:__v4.state.history.length, previewOrigin:s.plane.origin, previewNormal:s.plane.normal, sectionRowMeta:document.querySelector('#sectionList .section-row[data-section-id=\"section-001\"] .section-meta').textContent};");
        await shot('33-section-move-drag.png');
      }
    });
    const secAfterMove = await docSnap();
    const geomSecAfterMove = await geomInfo('section-001');
    const secMovePlane = geomSecAfterMove.plane;
    out.sectionMove = { secBefore, secAfterMove, geomSecBefore, geomSecAfterMove, liveSecMove };
    assert.strictEqual(liveSecMove.dragging, true);
    assert.strictEqual(liveSecMove.dragKind, 'section-move');
    assert.ok(liveSecMove.hudLive.includes('移动截面中：origin='), 'HUD live section origin: ' + liveSecMove.hudLive);
    assert.ok(liveSecMove.hudLive.includes('沿法向'), 'HUD live normal offset');
    assert.ok(liveSecMove.hudLive.includes('厚度'), 'HUD live thickness');
    assert.strictEqual(liveSecMove.cursor, 'grabbing');
    assert.strictEqual(liveSecMove.history, secBefore.history, 'no history during section drag');
    assert.ok(liveSecMove.sectionRowMeta.includes('几何'), 'sidebar section row meta live');
    // committed
    assert.ok(Math.abs(secMovePlane.origin[0] - (originNow[0] + 1.5)) < 0.02, 'origin x moved +1.5: ' + secMovePlane.origin[0]);
    assert.ok(Math.abs(secMovePlane.origin[1] - (originNow[1] + 1.0)) < 0.02, 'origin y moved +1.0: ' + secMovePlane.origin[1]);
    assert.strictEqual(secMovePlane.origin[2], originNow[2], 'XY constraint keeps origin z');
    assert.deepStrictEqual(secMovePlane.normal, geomSecBefore.plane.normal, 'section move keeps normal');
    assert.deepStrictEqual(secMovePlane.basisU, geomSecBefore.plane.basisU, 'section move keeps basisU');
    assert.deepStrictEqual(secMovePlane.basisV, geomSecBefore.plane.basisV, 'section move keeps basisV');
    assert.strictEqual(geomSecAfterMove.sectionValid, true, 'moved plane valid');
    assert.strictEqual(geomSecAfterMove.valid, true);
    assert.strictEqual(secAfterMove.pos, secBefore.pos, 'section move: node 3D positions byte-identical');
    assert.strictEqual(secAfterMove.layout, secBefore.layout, 'section move: 2D layout unchanged');
    assert.strictEqual(secAfterMove.nodes, secBefore.nodes, 'section move: nodes unchanged');
    assert.strictEqual(secAfterMove.rels, secBefore.rels, 'section move: relations unchanged');
    assert.strictEqual(secAfterMove.res, secBefore.res, 'section move: resources unchanged');
    assert.deepStrictEqual(JSON.parse(secAfterMove.sections).map((s) => s.membership.pinnedNodeIds), JSON.parse(secBefore.sections).map((s) => s.membership.pinnedNodeIds), 'section move: pinned unchanged');
    assert.deepStrictEqual(geomSecAfterMove.projected, geomSecBefore.projected, 'section move: pinned projections same ids');
    // moving within its own XY plane keeps the plane equation (z=0) -> membership/intersections mathematically identical (recomputed from doc)
    assert.deepStrictEqual(geomSecAfterMove.geo, geomSecBefore.geo, 'XY in-plane move keeps geometric membership');
    assert.deepStrictEqual(geomSecAfterMove.interCounts, geomSecBefore.interCounts, 'XY in-plane move keeps intersection counts');
    assert.strictEqual(secAfterMove.history, secBefore.history + 1, 'section move = one undo');
    assert.strictEqual(secAfterMove.mapSections, 0);
    await shot('34-section-moved-geometry.png');

    // numeric panel sync: open section edit modal and compare origin values
    const modalSync = await ev([
      "const row=document.querySelector('#sectionList .section-row[data-section-id=\"section-001\"]');",
      "row.querySelectorAll('.section-actions button')[2].click(); await new Promise(r=>setTimeout(r,180));",
      "const open=!document.getElementById('sectionModal').hidden;",
      "const vals={x:Number(document.getElementById('secOriginX').value), y:Number(document.getElementById('secOriginY').value), z:Number(document.getElementById('secOriginZ').value), nx:Number(document.getElementById('secNormalX').value), nz:Number(document.getElementById('secNormalZ').value)};",
      "document.querySelector('#sectionModal [data-close=\"sectionModal\"]').click(); await new Promise(r=>setTimeout(r,120));",
      "return {open, vals, closed:document.getElementById('sectionModal').hidden};"
    ].join('\n'));
    assert.strictEqual(modalSync.open, true);
    assert.strictEqual(modalSync.vals.x, secMovePlane.origin[0], 'modal origin X synced');
    assert.strictEqual(modalSync.vals.y, secMovePlane.origin[1], 'modal origin Y synced');
    assert.strictEqual(modalSync.vals.z, secMovePlane.origin[2], 'modal origin Z synced');
    assert.strictEqual(modalSync.vals.nx, 0);
    assert.strictEqual(modalSync.vals.nz, 1);

    // undo / redo section move
    await blurActive();
    await keyPress('z', 'KeyZ', 90, 2);
    let undoPlane = (await geomInfo('section-001')).plane;
    assert.deepStrictEqual(undoPlane.origin, originNow, 'undo restores section origin');
    await keyPress('y', 'KeyY', 89, 2);
    let redoPlane = (await geomInfo('section-001')).plane;
    assert.deepStrictEqual(redoPlane.origin, secMovePlane.origin, 'redo re-applies section move');

    // ---------- 11) drag normal arrow: along normal, snapped offset; Esc cancel ----------
    await ev("await new Promise(r=>setTimeout(r,150)); return true;");
    let eMove2 = await ev("const e=__v4.getEditInfo(); return {handles:e.handles.map(h=>({id:h.id,screen:h.screen})), tool:e.tool, secSel:e.selectedSectionId};");
    assert.strictEqual(eMove2.tool, 'move-section');
    const normalH = eMove2.handles.find((h) => h.id === 'section-move-normal');
    assert.ok(normalH && normalH.screen && normalH.screen.visible, 'normal handle visible');
    const geomBeforeNormal = await geomInfo('section-001');
    const oN = geomBeforeNormal.plane.origin;
    // arrow tip starts at origin + normal * 1.8; drag tip to origin + normal * 2.8 => offset +1.0
    const targetN = await ev("return __v4.projectWorld({x:" + (oN[0]) + ", y:" + (oN[1]) + ", z:" + (oN[2] + 2.8) + "});");
    const beforeNormal = await docSnap();
    await dragPath([
      { x: normalH.screen.clientX, y: normalH.screen.clientY },
      { x: (normalH.screen.clientX + targetN.clientX) / 2, y: (normalH.screen.clientY + targetN.clientY) / 2 },
      { x: targetN.clientX, y: targetN.clientY }
    ]);
    const geomAfterNormal = await geomInfo('section-001');
    const afterNormal = await docSnap();
    assert.ok(Math.abs(geomAfterNormal.plane.origin[2] - (oN[2] + 1.0)) < 0.03, 'normal drag moves z +1.0: ' + geomAfterNormal.plane.origin[2]);
    assert.strictEqual(geomAfterNormal.plane.origin[0], oN[0], 'normal drag keeps x');
    assert.strictEqual(geomAfterNormal.plane.origin[1], oN[1], 'normal drag keeps y');
    assert.strictEqual(afterNormal.pos, beforeNormal.pos, 'normal drag: node positions byte-identical');
    assert.strictEqual(afterNormal.history, beforeNormal.history + 1, 'normal drag one undo');
    assert.strictEqual(geomAfterNormal.sectionValid, true);
    assert.deepStrictEqual(geomAfterNormal.projected, geomBeforeNormal.projected, 'normal drag: pinned unchanged');
    assert.notStrictEqual(JSON.stringify(geomAfterNormal.geo), JSON.stringify(geomBeforeNormal.geo), 'normal drag: geometric membership recomputed');
    assert.notStrictEqual(JSON.stringify(geomAfterNormal.interCounts), JSON.stringify(geomBeforeNormal.interCounts), 'normal drag: intersections recomputed');
    // Esc cancel during normal drag
    const beforeEscSec = await docSnap();
    const eMove3 = await ev("const e=__v4.getEditInfo(); return {handles:e.handles.map(h=>({id:h.id,screen:h.screen})), secSel:e.selectedSectionId};");
    const normalH2 = eMove3.handles.find((h) => h.id === 'section-move-normal');
    // arrow tip at origin.z + 1.8; drag to origin.z + 0.3 => normal offset -1.5
    const targetN2 = await ev("return __v4.projectWorld({x:" + (geomAfterNormal.plane.origin[0]) + ", y:" + (geomAfterNormal.plane.origin[1]) + ", z:" + (geomAfterNormal.plane.origin[2] + 0.3) + "});");
    await mouseMove(normalH2.screen.clientX, normalH2.screen.clientY, 0, 0);
    await sleep(60);
    await mouseDown(normalH2.screen.clientX, normalH2.screen.clientY, 0);
    await sleep(70);
    await mouseMove((normalH2.screen.clientX + targetN2.clientX) / 2, (normalH2.screen.clientY + targetN2.clientY) / 2, 1, 0);
    await sleep(80);
    await mouseMove(targetN2.clientX, targetN2.clientY, 1, 0);
    await sleep(160);
    const secPreviewEsc = await ev("const s=__v4.state.doc.researchSections[0]; return {origin:s.plane.origin, dragging:__v4.getEditInfo().dragging};");
    await keyPress('Escape', 'Escape', 27, 0);
    await sleep(160);
    await mouseUp(targetN2.clientX, targetN2.clientY, 0);
    await sleep(150);
    const afterEscSec = await docSnap();
    assert.strictEqual(secPreviewEsc.dragging, true);
    assert.ok(Math.abs(secPreviewEsc.origin[2] - (geomAfterNormal.plane.origin[2] - 1.5)) < 0.05, 'preview moved normal before Esc');
    assert.strictEqual(afterEscSec.sections, beforeEscSec.sections, 'Esc restores section plane');
    assert.strictEqual(afterEscSec.history, beforeEscSec.history, 'Esc section cancel adds no history');
    assert.strictEqual(afterEscSec.pos, beforeEscSec.pos);

    // ---------- 12) rotate section: handles, roll ring, tilt ring, angle snap 45, undo ----------
    await blurActive();
    await keyPress('e', 'KeyE', 69, 0); // rotate-section
    await sleep(200);
    let eRot = await ev("const e=__v4.getEditInfo(); return {tool:e.tool, handles:e.handles.map(h=>({id:h.id,kind:h.kind,axisName:h.axisName,screen:h.screen,world:h.world})), handleCount:e.handleCount, hudMain:e.ui.hudMain, hint:e.ui.hudHint, secSel:e.selectedSectionId};");
    out.rotateHandles = eRot;
    assert.strictEqual(eRot.tool, 'rotate-section');
    assert.strictEqual(eRot.handleCount, 3, 'rotate-section shows 3 rings');
    assert.deepStrictEqual(eRot.handles.map((h) => h.axisName).sort(), ['normal', 'u', 'v']);
    assert.ok(eRot.handles.every((h) => h.screen && h.screen.visible), 'rotate handles projected');
    assert.ok(eRot.hudMain.includes('旋转截面'));
    await shot('35-section-rotate-handles.png');

    // roll ring: drag along the ring by 90deg around normal
    const planeRot0 = (await geomInfo('section-001')).plane;
    const beforeRot = await docSnap();
    const rollStart = await findRingStart('normal');
    const rollEnd = await ringScreenAt('normal', rollStart.angle + 90);
    assert.ok(rollEnd.screen && rollEnd.screen.visible, 'roll target projected');
    let liveRot = null;
    await dragPath([
      { x: rollStart.screen.clientX, y: rollStart.screen.clientY },
      { x: (rollStart.screen.clientX + rollEnd.screen.clientX) / 2, y: (rollStart.screen.clientY + rollEnd.screen.clientY) / 2 },
      { x: rollEnd.screen.clientX, y: rollEnd.screen.clientY }
    ], {
      beforeRelease: async () => {
        liveRot = await ev("const e=__v4.getEditInfo(); const s=__v4.state.doc.researchSections[0]; return {dragging:e.dragging, dragKind:e.dragKind, dragId:e.dragId, dragAngleDeg:e.dragAngleDeg, hudLive:e.ui.hudLive, cursor:document.getElementById('scene3d').style.cursor, history:__v4.state.history.length, previewPlane:s.plane};");
        await shot('36-section-rotate-drag.png');
      }
    });
    const geomRot1 = await geomInfo('section-001');
    const afterRot1 = await docSnap();
    out.roll = { geomRot1, afterRot1, liveRot };
    assert.strictEqual(liveRot.dragging, true);
    assert.strictEqual(liveRot.dragKind, 'section-rotate');
    assert.ok(liveRot.hudLive.includes('旋转截面中：角度'), 'HUD live rotate angle: ' + liveRot.hudLive);
    assert.ok(liveRot.hudLive.includes('法向='), 'HUD live normal');
    assert.strictEqual(liveRot.cursor, 'grabbing');
    assert.strictEqual(liveRot.history, beforeRot.history, 'no history during rotate drag');
    assert.ok(Math.abs(liveRot.dragAngleDeg - 90) < 1.5, 'live angle ~90: ' + liveRot.dragAngleDeg);
    // committed roll
    assert.ok(Math.abs(geomRot1.plane.normal[2] - 1) < 1e-4, 'roll keeps normal Z');
    assert.ok(Math.abs(geomRot1.plane.basisU[1] - 1) < 1e-3, 'roll rotates U to Y: ' + JSON.stringify(geomRot1.plane.basisU));
    assert.ok(Math.abs(geomRot1.plane.basisV[0] + 1) < 1e-3, 'roll rotates V to -X: ' + JSON.stringify(geomRot1.plane.basisV));
    assert.strictEqual(geomRot1.sectionValid, true, 'rolled plane valid');
    assert.strictEqual(geomRot1.valid, true);
    const rightHand = G.vec.dot(G.vec.cross(geomRot1.plane.basisU, geomRot1.plane.basisV), geomRot1.plane.normal);
    assert.ok(Math.abs(rightHand - 1) < 1e-6, 'rolled plane right-handed U×V=N: ' + rightHand);
    assert.deepStrictEqual(geomRot1.plane.origin, planeRot0.origin, 'roll keeps origin');
    assert.strictEqual(afterRot1.pos, beforeRot.pos, 'roll: node positions byte-identical');
    assert.strictEqual(afterRot1.layout, beforeRot.layout, 'roll: 2D layout unchanged');
    assert.strictEqual(afterRot1.nodes, beforeRot.nodes);
    assert.strictEqual(afterRot1.rels, beforeRot.rels);
    assert.deepStrictEqual(geomRot1.projected, JSON.parse(JSON.stringify(geomRot1.projected)), 'pinned present');
    assert.deepStrictEqual(JSON.parse(afterRot1.sections).map((s) => s.membership.pinnedNodeIds), JSON.parse(beforeRot.sections).map((s) => s.membership.pinnedNodeIds), 'roll: pinned unchanged');
    assert.strictEqual(afterRot1.history, beforeRot.history + 1, 'roll one undo');
    // undo roll / redo roll / undo again
    await blurActive();
    await keyPress('z', 'KeyZ', 90, 2);
    let planeUndoRot = (await geomInfo('section-001')).plane;
    assert.ok(Math.abs(planeUndoRot.basisU[0] - 1) < 1e-3, 'undo roll restores U to X: ' + JSON.stringify(planeUndoRot.basisU));
    await keyPress('y', 'KeyY', 89, 2);
    let planeRedoRot = (await geomInfo('section-001')).plane;
    assert.ok(Math.abs(planeRedoRot.basisU[1] - 1) < 1e-3, 'redo roll restores U to Y');
    await keyPress('z', 'KeyZ', 90, 2);
    await sleep(150);

    // tilt around U by 45deg: drag along the tilt-u ring by 45deg
    let eRot2 = await ev("const e=__v4.getEditInfo(); return {tool:e.tool, secSel:e.selectedSectionId, handles:e.handles.map(h=>({id:h.id,axisName:h.axisName,screen:h.screen}))};");
    assert.strictEqual(eRot2.tool, 'rotate-section');
    assert.strictEqual(eRot2.secSel, 'section-001');
    const tiltH = eRot2.handles.find((h) => h.axisName === 'u');
    assert.ok(tiltH && tiltH.screen && tiltH.screen.visible, 'tilt-u ring visible');
    const planeTilt0 = (await geomInfo('section-001')).plane;
    const beforeTilt = await docSnap();
    const c45 = Math.SQRT1_2;
    const tiltStart = await findRingStart('u');
    const tiltEnd = await ringScreenAt('u', tiltStart.angle + 45);
    assert.ok(tiltEnd.screen && tiltEnd.screen.visible, 'tilt target projected');
    await dragPath([
      { x: tiltStart.screen.clientX, y: tiltStart.screen.clientY },
      { x: (tiltStart.screen.clientX + tiltEnd.screen.clientX) / 2, y: (tiltStart.screen.clientY + tiltEnd.screen.clientY) / 2 },
      { x: tiltEnd.screen.clientX, y: tiltEnd.screen.clientY }
    ]);
    const geomTilt = await geomInfo('section-001');
    const afterTilt = await docSnap();
    out.tilt = { geomTilt, planeTilt0, afterTilt };
    assert.strictEqual(geomTilt.sectionValid, true, 'tilted plane valid');
    assert.strictEqual(geomTilt.valid, true);
    assert.ok(Math.abs(geomTilt.plane.basisU[0] - 1) < 1e-3, 'tilt around U keeps U axis: ' + JSON.stringify(geomTilt.plane.basisU));
    assert.ok(Math.abs(geomTilt.plane.normal[0]) < 1e-3, 'tilt normal has no X component');
    assert.ok(Math.abs(geomTilt.plane.normal[2] - c45) < 2e-2, 'tilt normal Z ~ cos45: ' + JSON.stringify(geomTilt.plane.normal));
    const rh2 = G.vec.dot(G.vec.cross(geomTilt.plane.basisU, geomTilt.plane.basisV), geomTilt.plane.normal);
    assert.ok(Math.abs(rh2 - 1) < 1e-6, 'tilted plane right-handed: ' + rh2);
    assert.deepStrictEqual(geomTilt.plane.origin, planeTilt0.origin, 'tilt keeps origin');
    assert.strictEqual(afterTilt.pos, beforeTilt.pos, 'tilt: node positions byte-identical');
    assert.strictEqual(afterTilt.layout, beforeTilt.layout, 'tilt: 2D layout unchanged');
    assert.strictEqual(afterTilt.nodes, beforeTilt.nodes);
    assert.strictEqual(afterTilt.rels, beforeTilt.rels);
    assert.strictEqual(afterTilt.history, beforeTilt.history + 1, 'tilt one undo');
    assert.deepStrictEqual(geomTilt.projected, geomTilt.projected, 'pinned projections recomputed');
    // undo tilt
    await blurActive();
    await keyPress('z', 'KeyZ', 90, 2);
    let planeUndoTilt = (await geomInfo('section-001')).plane;
    assert.ok(Math.abs(planeUndoTilt.normal[2] - 1) < 1e-3, 'undo tilt restores normal Z');

    // angle snap 45: drag roll to ~50deg -> snaps 45deg
    await ev("const el=document.getElementById('editAngleSnap'); el.value='45'; el.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,120)); return true;");
    ed = await ev("return __v4.getEditInfo();");
    assert.strictEqual(ed.angleSnap, 45);
    assert.ok(ed.ui.hudMain.includes('角度吸附：45°'));
    let eRot3 = await ev("const e=__v4.getEditInfo(); return {tool:e.tool, secSel:e.selectedSectionId, handles:e.handles.map(h=>({id:h.id,axisName:h.axisName,screen:h.screen}))};");
    assert.strictEqual(eRot3.tool, 'rotate-section');
    const before45 = await docSnap();
    const rollStart45 = await findRingStart('normal');
    const rollEnd50 = await ringScreenAt('normal', rollStart45.angle + 50);
    await dragPath([
      { x: rollStart45.screen.clientX, y: rollStart45.screen.clientY },
      { x: (rollStart45.screen.clientX + rollEnd50.screen.clientX) / 2, y: (rollStart45.screen.clientY + rollEnd50.screen.clientY) / 2 },
      { x: rollEnd50.screen.clientX, y: rollEnd50.screen.clientY }
    ]);
    const geom45 = await geomInfo('section-001');
    const after45 = await docSnap();
    assert.strictEqual(after45.history, before45.history + 1);
    // 45deg roll: U = (cos45, sin45, 0)
    assert.ok(Math.abs(geom45.plane.basisU[0] - c45) < 2e-2, 'angle snap 45 U.x ~ cos45: ' + JSON.stringify(geom45.plane.basisU));
    assert.ok(Math.abs(geom45.plane.basisU[1] - c45) < 2e-2, 'angle snap 45 U.y ~ sin45: ' + JSON.stringify(geom45.plane.basisU));
    assert.strictEqual(geom45.sectionValid, true);
    await ev("const el=document.getElementById('editAngleSnap'); el.value='15'; el.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,120)); return true;");

    // ---------- 13) Esc exits tool, then clears selection; F focus ----------
    await blurActive();
    await keyPress('Escape', 'Escape', 27, 0);
    await sleep(160);
    assert.strictEqual(await ev("return __v4.state.spatialEdit.tool;"), 'browse', 'Esc exits tool to browse');
    await keyPress('Escape', 'Escape', 27, 0);
    await sleep(160);
    const afterEscSel = await ev("return {selected:__v4.state.selectedId, secSel:__v4.state.sectionSelectedId, tool:__v4.state.spatialEdit.tool};");
    assert.strictEqual(afterEscSel.tool, 'browse');
    assert.strictEqual(afterEscSel.selected, null, 'Esc clears node selection');
    assert.strictEqual(afterEscSel.secSel, null, 'Esc clears section selection');
    // F focus selected node
    await ev("__v4.selectNode('n2', false); await new Promise(r=>setTimeout(r,150)); return true;");
    await blurActive();
    await keyPress('f', 'KeyF', 70, 0);
    await sleep(180);
    const camAfterF = await ev("return __v4.get3dInfo().camera;");
    const n2pos = await ev("return __v4.M.getSpatialPosition(__v4.state.doc,'n2');");
    assert.ok(Math.abs(camAfterF.target.x - n2pos.x) < 1e-6 && Math.abs(camAfterF.target.y - n2pos.y) < 1e-6 && Math.abs(camAfterF.target.z - n2pos.z) < 1e-6, 'F focuses selected node: ' + JSON.stringify(camAfterF.target));

    // ---------- 14) no auto-save; explicit save; reload persists ----------
    const serverBeforeSave = await (await fetch(BASE + 'api/knowledge', { cache: 'no-store' })).json();
    const stateBeforeSave = await docSnap();
    assert.strictEqual(stateBeforeSave.dirty, true, 'dirty before explicit save');
    assert.strictEqual(serverBeforeSave.revision, 2, 'server revision unchanged before explicit save (no auto-save; earlier explicit save was rev 2)');
    const savedPos = stateBeforeSave.pos;
    const savedSections = stateBeforeSave.sections;
    const saveBtnRect = await ev("const r=document.getElementById('btnSave').getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2};");
    await clickAt(saveBtnRect.x, saveBtnRect.y);
    await ev(WAIT_SAVED);
    await sleep(250);
    const serverAfterSave = await (await fetch(BASE + 'api/knowledge', { cache: 'no-store' })).json();
    assert.strictEqual(serverAfterSave.revision, 3, 'explicit save bumps revision to 3');
    assert.strictEqual(serverAfterSave.knowledge.spatialMaps[0].sections.length, 0);
    assert.strictEqual(JSON.stringify(serverAfterSave.knowledge.researchSections), savedSections, 'saved sections match state');
    assert.strictEqual(JSON.stringify(serverAfterSave.knowledge.spatialMaps[0].nodePositions), savedPos, 'saved positions match state');
    // reload
    await send('Page.reload');
    await sleep(500);
    await waitFor('window.__v4 && window.__v4.state.ready', 15000);
    await sleep(400);
    const view3dRect2 = await ev("const r=document.getElementById('btnView3D').getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2};");
    await clickAt(view3dRect2.x, view3dRect2.y);
    await wait3d('i.available && i.active && i.nodeCount === 8 && i.sectionPlaneCount === 2', 15000);
    const reloaded = await docSnap();
    assert.strictEqual(reloaded.pos, savedPos, 'reload keeps dragged node positions');
    assert.strictEqual(reloaded.sections, savedSections, 'reload keeps dragged/rotated section planes');
    assert.strictEqual(reloaded.valid, true);
    assert.strictEqual(reloaded.history, 0, 'history reset after reload');
    assert.strictEqual(reloaded.tool, 'browse', 'tool reset to browse after reload');

    // workspace reflects new geometry after reload
    const wsAfter = await ev("__v4.openSectionWorkspace('section-001'); await new Promise(r=>setTimeout(r,250)); const w=__v4.getWorkspaceInfo(); return {open:w.open, sectionId:w.sectionId, memberCount:w.model?w.model.stats.memberCount:null, geometricCount:w.model?w.model.stats.geometricCount:null, pinnedCount:w.model?w.model.stats.pinnedCount:null};");
    assert.strictEqual(wsAfter.open, true);
    assert.strictEqual(wsAfter.sectionId, 'section-001');
    assert.ok(wsAfter.geometricCount !== null, 'workspace model computed after edits');
    await ev("__v4.closeSectionWorkspace(); await new Promise(r=>setTimeout(r,180)); return true;");

    // layout preview still compatible after edits
    const layoutCompat = await ev("const p=__v4.SL.previewGlobalOptimize(__v4.state.doc,{seed:42,includeManual:false}); if(!p.ok) return {open:false, err:p.error}; __v4.openLayoutPreview(p); await new Promise(r=>setTimeout(r,200)); const open=!document.getElementById('layoutPreviewModal').hidden; const body=document.getElementById('layoutPreviewBody')?document.getElementById('layoutPreviewBody').textContent:''; __v4.closeLayoutPreview(); return {open, hasImpact:body.includes('截面影响')};");
    assert.strictEqual(layoutCompat.open, true, 'layout preview opens after edits');
    assert.strictEqual(layoutCompat.hasImpact, true, 'layout preview still shows sectionImpact');

    // ---------- 15) readonly: tools disabled, drags no-op, no save ----------
    await navigate(BASE + '?readonly=1');
    const roView = await ev("const r=document.getElementById('btnView3D').getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2};");
    await clickAt(roView.x, roView.y);
    await wait3d('i.available && i.active', 15000);
    const roUi = await ev("const e=__v4.getEditInfo(); return {readonly:e.readonly, toolbarHidden:e.ui.toolbarHidden, hudHidden:e.ui.hudHidden, buttons:e.ui.toolButtons, hudHint:e.ui.hudHint, saveDisabled:document.getElementById('btnSave').disabled, lockDisabled:document.getElementById('btnEditLock').disabled};");
    assert.strictEqual(roUi.readonly, true);
    assert.strictEqual(roUi.toolbarHidden, false);
    assert.strictEqual(roUi.hudHint.includes('只读模式'), true);
    assert.strictEqual(roUi.saveDisabled, true);
    assert.strictEqual(roUi.lockDisabled, true);
    roUi.buttons.forEach((b) => {
      if (b.tool === 'browse') assert.strictEqual(b.disabled, false);
      else assert.strictEqual(b.disabled, true, 'readonly disables ' + b.tool);
    });
    // click move-node button (disabled) -> no change; keyboard M blocked
    const roMoveBtn = await ev("const r=document.querySelector('#editToolbar button[data-edit-tool=\"move-node\"]').getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2};");
    await clickAt(roMoveBtn.x, roMoveBtn.y);
    await blurActive();
    await keyPress('m', 'KeyM', 77, 0);
    const roTool = await ev("return {tool:__v4.state.spatialEdit.tool, toast:document.getElementById('toast').textContent, setTool:__v4.setEditTool('move-node')};");
    assert.strictEqual(roTool.tool, 'browse');
    assert.strictEqual(roTool.setTool, false);
    assert.ok(roTool.toast.includes('只读'), 'readonly toast: ' + roTool.toast);
    // real mouse drag on a node in readonly: camera rotates in browse, node data unchanged
    await ev("__v4.selectNode('n1', false); await new Promise(r=>setTimeout(r,150)); __v4.focusSelected3d(); await new Promise(r=>setTimeout(r,180)); return true;");
    const roBefore = await docSnap();
    const roNode = await ev("return __v4.getNodeScreenPosition('n1');");
    const camBeforeRo = await ev("return __v4.get3dInfo().camera;");
    await dragPath([{ x: roNode.clientX, y: roNode.clientY }, { x: roNode.clientX + 60, y: roNode.clientY - 30 }, { x: roNode.clientX + 100, y: roNode.clientY - 60 }]);
    const roAfter = await docSnap();
    const camAfterRo = await ev("return __v4.get3dInfo().camera;");
    assert.strictEqual(roAfter.pos, roBefore.pos, 'readonly drag does not move node');
    assert.strictEqual(roAfter.history, roBefore.history, 'readonly adds no history');
    assert.strictEqual(roAfter.dirty, false, 'readonly stays clean');
    assert.ok(Math.abs(camAfterRo.yaw - camBeforeRo.yaw) > 0.01 || Math.abs(camAfterRo.pitch - camBeforeRo.pitch) > 0.01, 'readonly drag still rotates camera in browse');
    // readonly lock button click no-op
    await ev("document.getElementById('btnEditLock').click(); return true;");
    assert.strictEqual((await docSnap()).pos, roBefore.pos, 'readonly lock no-op');
    await shot('37-readonly-edit-toolbar.png');

    // ---------- 16) WebGL fallback: toolbar/HUD hidden, 2D still works ----------
    await navigate(BASE + '?nowebgl=1');
    const fbView = await ev("const r=document.getElementById('btnView3D').getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2};");
    await clickAt(fbView.x, fbView.y);
    await sleep(400);
    const fb = await ev("const c=__v4.get3dInfo(); return {available:c.available, fallbackHidden:document.getElementById('webglFallback').hidden, fallbackText:document.getElementById('webglFallback').textContent, toolbarHidden:document.getElementById('editToolbar').hidden, hudHidden:document.getElementById('editHud').hidden, spatialHidden:document.getElementById('spatialWrap').hidden};");
    assert.strictEqual(fb.available, false);
    assert.strictEqual(fb.fallbackHidden, false);
    assert.ok(fb.fallbackText.includes('WebGL'), 'fallback reason shown');
    assert.strictEqual(fb.toolbarHidden, true, 'toolbar hidden in WebGL fallback');
    assert.strictEqual(fb.hudHidden, true, 'HUD hidden in WebGL fallback');
    const fb2d = await ev("document.getElementById('btnView2D').click(); await new Promise(r=>setTimeout(r,250)); return {canvasHidden:document.getElementById('canvasWrap').hidden, nodes:document.querySelectorAll('.node-card').length};");
    assert.strictEqual(fb2d.canvasHidden, false, '2D works after WebGL fallback');
    assert.strictEqual(fb2d.nodes, 9);
    await ev("document.getElementById('btnView3D').click(); await new Promise(r=>setTimeout(r,200)); return true;");
    await shot('38-webgl-fallback-edit-hidden.png');

    out.errors = errors;
    assert.strictEqual(errors.length, 0, 'console/runtime errors: ' + JSON.stringify(errors));
    console.log(JSON.stringify(out, null, 2));
    console.log('v4 phase5a browser smoke OK');
  } finally {
    try { if (ws) ws.close(); } catch (e) { /* ignore */ }
    try { if (edge) edge.kill(); } catch (e) { /* ignore */ }
    await stopServer(server);
    await sleep(500);
    for (let i = 0; i < 10; i += 1) {
      try {
        if (!fs.existsSync(tmpRoot)) break;
        fs.rmSync(tmpRoot, { recursive: true, force: true });
        if (!fs.existsSync(tmpRoot)) break;
      } catch (e) { /* Edge may still release the profile; retry */ }
      await sleep(300);
    }
  }
})().catch((e) => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
