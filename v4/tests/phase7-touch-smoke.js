#!/usr/bin/env node
'use strict';
/*
 * v4 Phase 7 — touch control smoke (headless Edge + CDP Input.dispatchTouchEvent).
 * Real touch input only (pointerType === 'touch'); no JS writes to state.view/camera.
 * Covers: 2D single pan, node/process drag + undo, two-finger pinch+pan anchored midpoint,
 * pinch cancel drag, residual single-finger pan, tap select/blank clear, long-press node
 * context menu (open/move cancel/cancel event), touch button tap, 3D browse rotate/pinch,
 * 3D tap select, edit-drag cancel on pinch, readonly touch navigation, WebGL fallback,
 * zero console errors, temp data/ports/profile only, real data hash unchanged.
 * Usage: node tests/phase7-touch-smoke.js [edgePath]
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const Model = require('../web/model.js');

const ROOT = path.join(__dirname, '..');
const REAL_DATA = path.join(ROOT, '..', 'data', 'v4');
const V3_DATA = path.join(ROOT, '..', 'data', 'knowledge.json');
const EDGE = process.argv[2] || process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v4-phase7-touch-'));
const dataDir = path.join(tmpRoot, 'data');
const profile = path.join(tmpRoot, 'edge-profile');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function snapshotRealData() {
  const out = {};
  if (fs.existsSync(V3_DATA)) out.v3 = { hash: sha256File(V3_DATA), size: fs.statSync(V3_DATA).size };
  if (fs.existsSync(REAL_DATA)) {
    out.v4 = {};
    const walk = (dir) => {
      fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else out.v4[path.relative(REAL_DATA, p).split(path.sep).join('/')] = { hash: sha256File(p), size: fs.statSync(p).size };
      });
    };
    walk(REAL_DATA);
  }
  return out;
}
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
    try { const r = await fetch(base + 'api/health'); if (r.ok) return; } catch (e) { /* retry */ }
    await sleep(150);
  }
  throw new Error('server did not become healthy: ' + base);
}
const P_XY_5 = { origin: [0, 0, 5], normal: [0, 0, 1], basisU: [1, 0, 0], basisV: [0, 1, 0], thickness: 0.2, extent: { u: 8, v: 6 } };
function buildSeedDoc() {
  const T = 1766800000000;
  let doc = Model.createEmptyKnowledge(T);
  const addNode = (input) => { const r = Model.addNode(doc, input, T + 1); assert.strictEqual(r.ok, true, 'addNode: ' + (r.error || '')); doc = r.doc; };
  addNode({ id: 'n1', title: '节点一', type: 'concept', content: '节点一 内容' });
  addNode({ id: 'n2', title: '节点二', type: 'note', content: '节点二 内容', mapParentId: 'n1' });
  addNode({ id: 'n3', title: '节点三', type: 'theory', content: '节点三 内容', mapParentId: 'n1' });
  addNode({ id: 'n4', title: '节点四', type: 'question', content: '节点四 内容', mapParentId: 'n2' });
  const pos2d = { n1: [420, 300], n2: [700, 300], n3: [700, 430], n4: [960, 300] };
  Object.keys(pos2d).forEach((id) => { const r = Model.setNodePosition(doc, id, pos2d[id][0], pos2d[id][1]); assert.strictEqual(r.ok, true); doc = r.doc; });
  const addRel = (input) => { const r = Model.addRelation(doc, input, T + 2); assert.strictEqual(r.ok, true, 'addRel: ' + (r.error || '')); doc = r.doc; };
  addRel({ id: 'rel1', from: 'n1', to: 'n2', type: 'supports', label: '支持' });
  addRel({ id: 'rel2', from: 'n2', to: 'n3', type: 'causes', label: '导致' });
  const pos3d = { n1: [0, 0, 0], n2: [2, 0, 0], n3: [4, 0, 1], n4: [0, 3, 0] };
  Object.keys(pos3d).forEach((id) => {
    const r = Model.setSpatialPosition(doc, id, { x: pos3d[id][0], y: pos3d[id][1], z: pos3d[id][2] }, {}, T + 3);
    assert.strictEqual(r.ok, true); doc = r.doc;
  });
  doc = JSON.parse(JSON.stringify(doc));
  doc.spatialMaps[0].camera = { target: { x: 1, y: 0, z: 0 }, radius: 9, yaw: 0.4, pitch: 0.2 };
  let r = Model.addResearchSection(doc, { id: 'sec-1', name: '主截面', mapId: 'map-main', plane: P_XY_5, membership: { mode: 'hybrid', pinnedNodeIds: [] } }, T + 20);
  assert.strictEqual(r.ok, true, r.error); doc = r.doc;
  r = Model.addProcess(doc, { id: 'proc-1', name: '推导一', type: 'deduction', status: 'active', inputs: [{ nodeId: 'n1', role: '前提' }, { nodeId: 'n2', role: '前提' }], outputs: [{ nodeId: 'n3', role: '结论' }] }, T + 30);
  assert.strictEqual(r.ok, true, r.error); doc = r.doc;
  r = Model.setProcessPosition(doc, 'proc-1', 420, 520);
  assert.strictEqual(r.ok, true, r.error); doc = r.doc;
  const v = Model.validateKnowledge(doc);
  assert.strictEqual(v.ok, true, 'seed valid: ' + JSON.stringify(v.errors));
  return doc;
}

(async () => {
  let server, edge, ws;
  const errors = [];
  const networkUrls = [];
  const realBefore = snapshotRealData();
  const out = {};
  try {
    const doc = buildSeedDoc();
    const port = await freePort();
    const cdpPort = await freePort();
    const base = 'http://127.0.0.1:' + port + '/';
    server = spawn(process.execPath, [path.join(ROOT, 'server.js'), '--port', String(port), '--data', dataDir, '--disable-picker', '--dry-open'], { stdio: ['ignore', 'pipe', 'pipe'] });
    server.stdout.on('data', () => {});
    server.stderr.on('data', (d) => process.stderr.write('[srv] ' + d));
    await waitHealth(base, 10000);
    const save = await fetch(base + 'api/knowledge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ knowledge: doc, baseRevision: 0 }) });
    assert.strictEqual(save.status, 200, 'seed save');

    edge = spawn(EDGE, [
      '--headless=new', '--no-first-run', '--hide-scrollbars', '--window-size=1440,900',
      '--remote-debugging-port=' + cdpPort, '--touch-events=enabled',
      '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist',
      '--user-data-dir=' + profile, 'about:blank'
    ], { stdio: 'ignore' });
    let wsUrl = null;
    for (let i = 0; i < 100 && !wsUrl; i += 1) {
      try { const list = await (await fetch('http://127.0.0.1:' + cdpPort + '/json/list')).json(); const p = list.find((x) => x.type === 'page'); if (p) wsUrl = p.webSocketDebuggerUrl; } catch (e) { /* retry */ }
      if (!wsUrl) await sleep(250);
    }
    if (!wsUrl) throw new Error('no CDP');
    ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let seq = 1;
    const pending = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
      if (m.method === 'Network.requestWillBeSent' && m.params && m.params.request) networkUrls.push(m.params.request.url);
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
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Network.enable');
    const ev = async (code) => {
      const r = await send('Runtime.evaluate', { expression: '(async()=>{' + code + '})()', awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || ''));
      if (r.result && r.result.subtype === 'error') throw new Error(r.result.description);
      return r.result.value;
    };
    async function waitFor(expr, ms, label) {
      const t = Date.now();
      while (Date.now() - t < ms) {
        if (await ev('return !!(' + expr + ');').catch(() => false)) return true;
        await sleep(120);
      }
      throw new Error('waitFor timeout: ' + (label || expr));
    }
    async function navigate(url) {
      await send('Page.navigate', { url });
      await sleep(400);
      await waitFor('window.__v4 && window.__v4.state.ready', 25000, 'ready');
      await sleep(450);
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });

    /* ---- CDP real touch helpers (touchPoints id identifies each finger) ---- */
    function normPoints(points) {
      return (points || []).map((p, i) => ({ x: Math.round(p.x), y: Math.round(p.y), id: p.id || (i + 1), radiusX: 2, radiusY: 2, force: 1 }));
    }
    async function touch(type, points) {
      await send('Input.dispatchTouchEvent', { type, touchPoints: normPoints(points) });
    }
    async function touchStart(points) { await touch('touchStart', points); await sleep(35); }
    async function touchMove(points) { await touch('touchMove', points); await sleep(35); }
    async function touchEnd(points) { await touch('touchEnd', points || []); await sleep(60); }
    async function touchCancel(points) { await touch('touchCancel', points || []); await sleep(80); }
    /* Queue a full gesture in order without round-trip gaps (avoids slow-input timing races). */
    async function touchSeq(events) {
      const ps = events.map((ev) => touch(ev[0], ev[1]));
      await Promise.all(ps);
    }
    async function tapTouch(x, y) { await touchStart([{ x, y, id: 1 }]); await touchEnd([]); await sleep(220); }
    async function rectOf(sel) {
      return ev('const e=document.querySelector(' + JSON.stringify(sel) + '); if(!e) return null; const r=e.getBoundingClientRect(); return {left:r.left,top:r.top,width:r.width,height:r.height,x:r.left+r.width/2,y:r.top+r.height/2};');
    }
    async function blank2d() {
      return ev([
        "const wrap=document.getElementById('canvasWrap'); const r=wrap.getBoundingClientRect();",
        "const blank=(x,y)=>{const el=document.elementFromPoint(x,y); return !!(el && wrap.contains(el) && !el.closest('.node-card,.process-card,#canvasHint,#selectionBar,#contextMenu,#emptyState,button,input,select,textarea'));};",
        "for (const fy of [0.78,0.65,0.52,0.38,0.25]) for (const fx of [0.78,0.62,0.46,0.3,0.16]) {",
        " const x=r.left+r.width*fx, y=r.top+r.height*fy;",
        " if (blank(x,y) && blank(x-48,y) && blank(x+48,y) && blank(x,y-40) && blank(x,y+40)) return {x,y};",
        "}",
        "return {x:r.left+r.width*0.8,y:r.top+r.height*0.75};"
      ].join('\n'));
    }
    async function blank3d() {
      return ev([
        "const c=document.getElementById('scene3d'); const r=c.getBoundingClientRect();",
        "const ok=(x,y)=>{const el=document.elementFromPoint(x,y); return !!(el && !el.closest('.node-label3d,.section-label3d,.process-label3d,#editToolbar,#editHud,#sp3QuickMapBar,#sp3MapEmpty,.spatial-legend,button,input,select,textarea,label'));};",
        "for (const fy of [0.76,0.62,0.48,0.34]) for (const fx of [0.5,0.34,0.66,0.22,0.78]) {",
        " const x=r.left+r.width*fx, y=r.top+r.height*fy;",
        " if (ok(x,y) && ok(x-42,y) && ok(x+42,y) && ok(x,y-30) && ok(x,y+30)) return {x,y};",
        "}",
        "return {x:r.left+r.width*0.5,y:r.top+r.height*0.76};"
      ].join('\n'));
    }
    const getView = () => ev('return JSON.parse(JSON.stringify(__v4.state.view));');
    const docJson = () => ev('return JSON.stringify(__v4.state.doc);');
    const dirty = () => ev('return __v4.state.dirty === true;');
    const undoLen = () => ev('return (__v4.state.history || []).length;');
    const touchInfo = () => ev('return __v4.getTouchInfo();');
    const cam = () => ev('const i=__v4.get3dInfo(); return i && i.camera ? JSON.parse(JSON.stringify(i.camera)) : null;');

    await navigate(base);
    assert.strictEqual(await ev('return document.querySelectorAll("#nodesLayer .node-card").length;'), 4, '4 seed nodes');
    assert.strictEqual(await ev('return !!document.querySelector(".process-card[data-id=\\"proc-1\\"]");'), true, 'process card rendered');
    // record real pointerType === 'touch' proof
    await ev('window.__touchLog=[]; ["pointerdown","pointermove","pointerup"].forEach(t=>window.addEventListener(t,e=>{ if(e.pointerType==="touch") window.__touchLog.push(t+":"+e.pointerId); },true)); return true;');

    /* ---------- CSS touch-action ---------- */
    const cssInfo = await ev('const g=(s)=>{const e=document.querySelector(s); return e?getComputedStyle(e).touchAction:null;}; return {canvasWrap:g("#canvasWrap"), nodesLayer:g("#nodesLayer"), processLayer:g("#processLayer"), spatialWrap:g("#spatialWrap"), scene3d:g("#scene3d"), sidebar:g("#sidebar"), modal:g("#confirmModal")};');
    assert.strictEqual(cssInfo.canvasWrap, 'none', 'canvasWrap touch-action none');
    assert.strictEqual(cssInfo.nodesLayer, 'none', 'nodesLayer touch-action none');
    assert.strictEqual(cssInfo.processLayer, 'none', 'processLayer touch-action none');
    assert.strictEqual(cssInfo.spatialWrap, 'none', 'spatialWrap touch-action none');
    assert.strictEqual(cssInfo.scene3d, 'none', 'scene3d touch-action none');
    assert.notStrictEqual(cssInfo.sidebar, 'none', 'sidebar not touch-action none');
    assert.notStrictEqual(cssInfo.modal, 'none', 'modal not touch-action none');

    /* ---------- 2D single-finger pan on blank ---------- */
    let v0 = await getView(), d0 = await docJson(), dirty0 = await dirty(), u0 = await undoLen();
    let bp = await blank2d();
    await touchStart([{ x: bp.x, y: bp.y, id: 1 }]);
    await touchMove([{ x: bp.x + 30, y: bp.y + 20, id: 1 }]);
    await touchMove([{ x: bp.x + 60, y: bp.y + 40, id: 1 }]);
    await touchEnd([]);
    let v1 = await getView();
    assert(Math.abs((v1.panX - v0.panX) - 60) <= 3, '2D touch pan X delta ~60: ' + (v1.panX - v0.panX));
    assert(Math.abs((v1.panY - v0.panY) - 40) <= 3, '2D touch pan Y delta ~40: ' + (v1.panY - v0.panY));
    assert(Math.abs(v1.zoom - v0.zoom) < 1e-6, '2D touch pan does not change zoom');
    assert.strictEqual(await docJson(), d0, '2D pan does not change doc');
    assert.strictEqual(await dirty(), dirty0, '2D pan does not dirty');
    assert.strictEqual(await undoLen(), u0, '2D pan no undo entry');
    assert.strictEqual((await touchInfo()).activePoints, 0, '2D pan cleans touch points');
    const touchLogSample = await ev('return (window.__touchLog || []).slice(0, 12);');
    assert.ok(touchLogSample.some((x) => x.startsWith('pointerdown:')), 'real touch pointer events observed');
    out.touchLogSample = touchLogSample;

    /* ---------- 2D tap select / blank clear ---------- */
    await sleep(260);
    let n1r = await rectOf('.node-card[data-id="n1"]');
    await tapTouch(n1r.x, n1r.y);
    assert.strictEqual(await ev('return __v4.state.selectedIds.has("n1");'), true, 'touch tap selects node n1');
    bp = await blank2d();
    await tapTouch(bp.x, bp.y);
    assert.strictEqual(await ev('return __v4.state.selectedIds.size;'), 0, 'touch tap blank clears selection');
    assert.strictEqual(await docJson(), d0, 'tap select/clear does not change doc');

    /* ---------- 2D two-finger pinch + pan (midpoint world anchored) ---------- */
    await ev('__v4.fitView(); return true;'); await sleep(220);
    v0 = await getView(); d0 = await docJson(); dirty0 = await dirty(); u0 = await undoLen();
    bp = await blank2d();
    const cw = await rectOf('#canvasWrap');
    const startMid = { x: bp.x, y: bp.y };
    const p1 = { x: startMid.x - 40, y: startMid.y, id: 1 };
    const p2 = { x: startMid.x + 40, y: startMid.y, id: 2 };
    await touchStart([p1, p2]);
    const midDx = 30, midDy = 20;
    const p1b = { x: p1.x - 30 + midDx, y: p1.y + midDy, id: 1 };
    const p2b = { x: p2.x + 30 + midDx, y: p2.y + midDy, id: 2 };
    await touchMove([p1b, p2b]);
    const tiPinch = await touchInfo();
    assert.strictEqual(tiPinch.pinch, true, 'pinch active during two-finger move');
    v1 = await getView();
    const ratioExpected = 140 / 80;
    assert(Math.abs(v1.zoom - Math.min(2.5, v0.zoom * ratioExpected)) < 0.08, 'pinch zoom ~2x: ' + v1.zoom);
    const startMidRel = { x: startMid.x - cw.left, y: startMid.y - cw.top };
    const endMidRel = { x: startMid.x + midDx - cw.left, y: startMid.y + midDy - cw.top };
    const wx0 = (startMidRel.x - v0.panX) / v0.zoom, wy0 = (startMidRel.y - v0.panY) / v0.zoom;
    const wx1 = (endMidRel.x - v1.panX) / v1.zoom, wy1 = (endMidRel.y - v1.panY) / v1.zoom;
    assert(Math.abs(wx1 - wx0) < 2 && Math.abs(wy1 - wy0) < 2, 'pinch midpoint world anchored: ' + wx0.toFixed(2) + '->' + wx1.toFixed(2) + ', ' + wy0.toFixed(2) + '->' + wy1.toFixed(2));
    assert.strictEqual(await docJson(), d0, 'pinch does not change doc');
    assert.strictEqual(await dirty(), dirty0, 'pinch does not dirty');
    assert.strictEqual(await undoLen(), u0, 'pinch no undo entry');
    await touchEnd([]);
    assert.strictEqual((await touchInfo()).activePoints, 0, 'pinch end cleans points');
    assert.strictEqual(await docJson(), d0, 'pinch end does not change doc');
    assert.strictEqual(await ev('return __v4.state.selectedIds.size;'), 0, 'pinch end does not select');

    /* ---------- 2D pinch then residual single-finger pan (no jump) ---------- */
    await ev('__v4.fitView(); return true;'); await sleep(220);
    bp = await blank2d();
    const r1 = { x: bp.x - 40, y: bp.y, id: 1 }, r2 = { x: bp.x + 40, y: bp.y, id: 2 };
    await touchStart([r1, r2]);
    const r1b = { x: bp.x - 70, y: bp.y, id: 1 }, r2b = { x: bp.x + 70, y: bp.y, id: 2 };
    await touchMove([r1b, r2b]);
    const vAfterPinch = await getView();
    await touchEnd([r1b]); // lift finger 1, keep finger 2
    await sleep(80);
    const vAfterLift = await getView();
    assert(Math.abs(vAfterLift.panX - vAfterPinch.panX) < 0.5 && Math.abs(vAfterLift.panY - vAfterPinch.panY) < 0.5 && Math.abs(vAfterLift.zoom - vAfterPinch.zoom) < 1e-6, 'lift one finger no jump');
    const tiRes = await touchInfo();
    assert.strictEqual(tiRes.activePoints, 1, 'one finger remains');
    assert.strictEqual(tiRes.singlePan, true, 'residual single-finger pan active');
    const r2c = { x: r2b.x + 40, y: r2b.y + 25, id: 2 };
    await touchMove([r2c]);
    const vAfterRes = await getView();
    assert(Math.abs((vAfterRes.panX - vAfterLift.panX) - 40) <= 3, 'residual finger pan X ~40: ' + (vAfterRes.panX - vAfterLift.panX));
    assert(Math.abs((vAfterRes.panY - vAfterLift.panY) - 25) <= 3, 'residual finger pan Y ~25: ' + (vAfterRes.panY - vAfterLift.panY));
    assert(Math.abs(vAfterRes.zoom - vAfterLift.zoom) < 1e-6, 'residual pan keeps zoom');
    await touchEnd([r2c]);
    assert.strictEqual((await touchInfo()).activePoints, 0, 'residual pan end cleans points');

    /* ---------- 2D pinch cancels current node drag (no write, card restored) ---------- */
    await ev('__v4.fitView(); return true;'); await sleep(220);
    d0 = await docJson(); dirty0 = await dirty(); u0 = await undoLen();
    const n3r = await rectOf('.node-card[data-id="n3"]');
    const n3Before = await ev('const c=document.querySelector(".node-card[data-id=\\"n3\\"]"); return {left:c.style.left, top:c.style.top, pos:JSON.parse(JSON.stringify(__v4.state.doc.layouts[0].nodes.n3))};');
    await touchSeq([['touchStart', [{ x: n3r.x, y: n3r.y, id: 1 }]], ['touchMove', [{ x: n3r.x + 22, y: n3r.y + 12, id: 1 }]]]);
    await sleep(40);
    assert.strictEqual(await ev('return !!(__v4.state.drag && __v4.state.drag.moved);'), true, 'single touch drag node active');
    // second finger arrives -> pinch starts and cancels drag
    await touchStart([{ x: n3r.x + 22, y: n3r.y + 12, id: 1 }, { x: n3r.x + 122, y: n3r.y + 12, id: 2 }]);
    assert.strictEqual((await touchInfo()).pinch, true, 'second finger starts pinch');
    await touchMove([{ x: n3r.x + 2, y: n3r.y + 12, id: 1 }, { x: n3r.x + 142, y: n3r.y + 12, id: 2 }]);
    assert.strictEqual(await ev('return __v4.state.drag === null;'), true, 'pinch cancels node drag state');
    await touchEnd([]);
    await sleep(120);
    assert.strictEqual(await docJson(), d0, 'cancelled node drag does not change doc');
    assert.strictEqual(await undoLen(), u0, 'cancelled node drag no undo entry');
    const n3After = await ev('const c=document.querySelector(".node-card[data-id=\\"n3\\"]"); return {left:c.style.left, top:c.style.top, pos:JSON.parse(JSON.stringify(__v4.state.doc.layouts[0].nodes.n3))};');
    assert.deepStrictEqual(n3After.pos, n3Before.pos, 'node position unchanged after pinch cancel');
    assert.strictEqual(n3After.left, n3Before.left, 'node card left restored after pinch cancel');
    assert.strictEqual(n3After.top, n3Before.top, 'node card top restored after pinch cancel');
    assert.strictEqual(await dirty(), dirty0, 'pinch cancel drag does not dirty');
    assert.strictEqual(await ev('return __v4.state.selectedIds.size;'), 0, 'pinch cancel drag does not mis-select');

    /* ---------- tap still selects after pinch ---------- */
    await sleep(450);
    n1r = await rectOf('.node-card[data-id="n1"]');
    await tapTouch(n1r.x, n1r.y);
    assert.strictEqual(await ev('return __v4.state.selectedIds.has("n1");'), true, 'tap still selects after pinch');
    bp = await blank2d();
    await tapTouch(bp.x, bp.y);
    assert.strictEqual(await ev('return __v4.state.selectedIds.size;'), 0, 'tap blank clears after pinch');

    /* ---------- 2D long-press node context menu ---------- */
    const n2r = await rectOf('.node-card[data-id="n2"]');
    await touchStart([{ x: n2r.x, y: n2r.y, id: 1 }]);
    await waitFor('!document.getElementById("contextMenu").hidden', 2200, 'long press menu');
    assert.strictEqual(await ev('return !document.getElementById("contextMenu").hidden;'), true, 'long press opens context menu');
    assert.strictEqual(await ev('return __v4.state.contextNodeId;'), 'n2', 'context menu targets pressed node');
    assert.ok(await ev('return document.querySelectorAll("#contextMenu [data-cm]").length;') >= 3, 'context menu items exist');
    assert.strictEqual((await touchInfo()).longFired, true, 'long press flag set');
    await touchEnd([]);
    await sleep(180);
    assert.strictEqual(await ev('return !document.getElementById("contextMenu").hidden;'), true, 'menu stays open after lift');
    assert.strictEqual(await ev('return __v4.state.selectedIds.size === 1 && __v4.state.selectedIds.has("n2");'), true, 'long press menu selects only target node (no stray tap action)');
    // tap a menu item with touch (menu is not captured by canvas touch tracking)
    const relItem = await rectOf('#contextMenu [data-cm="relation"]');
    assert(relItem, 'relation menu item rect');
    await tapTouch(relItem.x, relItem.y);
    await sleep(250);
    assert.strictEqual(await ev('return !!__v4.state.relationPick && __v4.state.relationPick.fromId === "n2";'), true, 'touch tap on context menu item works');
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await sleep(220);
    assert.strictEqual(await ev('return __v4.state.relationPick;'), null, 'Escape cancels relation pick');
    await ev('document.getElementById("contextMenu").hidden=true; __v4.state.contextNodeId=null; return true;');

    // long press then move: timer cancels, no menu; release drags node (undo restores)
    const n2r2 = await rectOf('.node-card[data-id="n2"]');
    d0 = await docJson();
    await touchSeq([['touchStart', [{ x: n2r2.x, y: n2r2.y, id: 1 }]], ['touchMove', [{ x: n2r2.x + 16, y: n2r2.y + 12, id: 1 }]]]);
    await sleep(750);
    assert.strictEqual(await ev('return document.getElementById("contextMenu").hidden;'), true, 'long press cancelled by movement');
    await touchEnd([]);
    await sleep(200);
    assert.strictEqual(await ev('return document.getElementById("contextMenu").hidden;'), true, 'no menu after move release');
    assert.notStrictEqual(await docJson(), d0, 'movement drag still moved node');
    await ev('__v4.undo(); return true;'); await sleep(250);
    assert.strictEqual(await docJson(), d0, 'undo restores node after long-press-move drag');
    assert.strictEqual((await touchInfo()).activePoints, 0, 'touch points clean after long-press move');

    // long press then touchCancel: no menu
    const n4r = await rectOf('.node-card[data-id="n4"]');
    await touchSeq([['touchStart', [{ x: n4r.x, y: n4r.y, id: 1 }]], ['touchCancel', []]]);
    await sleep(750);
    assert.strictEqual(await ev('return document.getElementById("contextMenu").hidden;'), true, 'long press cancelled by touchCancel');
    assert.strictEqual((await touchInfo()).activePoints, 0, 'touch points clean after touchCancel');

    /* ---------- touch button inside canvasWrap not intercepted ---------- */
    n1r = await rectOf('.node-card[data-id="n1"]');
    await tapTouch(n1r.x, n1r.y);
    assert.strictEqual(await ev('return !document.getElementById("selectionBar").hidden;'), true, 'selection bar visible');
    const btnRect = await rectOf('#btnSelClear');
    await tapTouch(btnRect.x, btnRect.y);
    assert.strictEqual(await ev('return __v4.state.selectedIds.size;'), 0, 'touch tap selection bar button works');
    assert.strictEqual((await touchInfo()).activePoints, 0, 'button tap not captured as canvas touch');

    /* ---------- 2D single touch drag node -> commit -> undo ---------- */
    await ev('__v4.fitView(); return true;'); await sleep(220);
    const dragBase = await ev('return JSON.parse(JSON.stringify(__v4.state.doc.layouts[0].nodes.n2));');
    const uDrag = await undoLen();
    const n2r3 = await rectOf('.node-card[data-id="n2"]');
    await touchSeq([
      ['touchStart', [{ x: n2r3.x, y: n2r3.y, id: 1 }]],
      ['touchMove', [{ x: n2r3.x + 20, y: n2r3.y - 20, id: 1 }]],
      ['touchMove', [{ x: n2r3.x + 44, y: n2r3.y - 38, id: 1 }]],
      ['touchEnd', []]
    ]);
    await sleep(350);
    const n2AfterDrag = await ev('return JSON.parse(JSON.stringify(__v4.state.doc.layouts[0].nodes.n2));');
    assert(n2AfterDrag.x !== dragBase.x || n2AfterDrag.y !== dragBase.y, 'touch drag node changed position: base=' + JSON.stringify(dragBase) + ' after=' + JSON.stringify(n2AfterDrag));
    assert.strictEqual(await ev('return __v4.state.doc.nodes.find(n=>n.id==="n2").mapParentId;'), 'n1', 'touch drag did not change parent');
    assert.strictEqual(await undoLen(), uDrag + 1, 'touch node drag adds one undo entry');
    await ev('__v4.undo(); return true;'); await sleep(260);
    const n2Undone = await ev('return JSON.parse(JSON.stringify(__v4.state.doc.layouts[0].nodes.n2));');
    assert.deepStrictEqual({ x: n2Undone.x, y: n2Undone.y }, { x: dragBase.x, y: dragBase.y }, 'undo restores node position');

    /* ---------- 2D single touch drag process -> commit -> undo ---------- */
    const procRect = await rectOf('.process-card[data-id="proc-1"]');
    assert(procRect && procRect.width > 0 && procRect.height > 0, 'process card visible for touch drag');
    const procBase = await ev('return JSON.parse(JSON.stringify(__v4.state.doc.layouts[0].processes["proc-1"]));');
    const uProc = await undoLen();
    await touchStart([{ x: procRect.x, y: procRect.y, id: 1 }]);
    await touchMove([{ x: procRect.x + 20, y: procRect.y + 16, id: 1 }]);
    await touchMove([{ x: procRect.x + 42, y: procRect.y + 32, id: 1 }]);
    await touchEnd([]);
    await sleep(350);
    const procAfter = await ev('return JSON.parse(JSON.stringify(__v4.state.doc.layouts[0].processes["proc-1"]));');
    assert(procAfter.x !== procBase.x || procAfter.y !== procBase.y, 'touch drag process changed position');
    assert.strictEqual(await undoLen(), uProc + 1, 'touch process drag adds one undo entry');
    await ev('__v4.undo(); return true;'); await sleep(260);
    const procUndone = await ev('return JSON.parse(JSON.stringify(__v4.state.doc.layouts[0].processes["proc-1"]));');
    assert.deepStrictEqual(procUndone, procBase, 'undo restores process position');

    /* ---------- switch to 3D via touch tap on button ---------- */
    const btn3d = await rectOf('#btnView3D');
    await tapTouch(btn3d.x, btn3d.y);
    await waitFor('window.__v4.state.viewMode === "3d"', 6000, '3d view');
    await waitFor('!!(__v4.get3dInfo() && __v4.get3dInfo().available)', 12000, '3d available');
    await sleep(900);
    assert.strictEqual(await ev('return __v4.get3dInfo().available;'), true, 'WebGL available in 3D smoke');
    d0 = await docJson(); dirty0 = await dirty();
    const doc3Base = d0;

    /* ---------- 3D single-finger rotate ---------- */
    let c0 = await cam();
    let bp3 = await blank3d();
    await touchStart([{ x: bp3.x, y: bp3.y, id: 1 }]);
    await touchMove([{ x: bp3.x + 30, y: bp3.y + 10, id: 1 }]);
    await touchMove([{ x: bp3.x + 60, y: bp3.y + 20, id: 1 }]);
    await touchEnd([]);
    await sleep(200);
    let c1 = await cam();
    assert(Math.abs((c1.yaw - c0.yaw) - (-60 * 0.006)) < 0.04, '3D touch rotate yaw changed ~ -0.36: ' + (c1.yaw - c0.yaw));
    assert(Math.abs((c1.pitch - c0.pitch) - (20 * 0.005)) < 0.04, '3D touch rotate pitch changed ~ +0.10: ' + (c1.pitch - c0.pitch));
    assert.strictEqual(await docJson(), doc3Base, '3D rotate does not change doc');
    assert.strictEqual(await dirty(), dirty0, '3D rotate does not dirty');
    assert.strictEqual(await ev('return __v4.activeMapId();'), 'map-main', '3D rotate keeps active map');

    /* ---------- 3D tap node label still selects ---------- */
    const labelR = await rectOf('.node-label3d[data-node-id="n1"]');
    assert(labelR && labelR.width > 0, '3D node label visible');
    await tapTouch(labelR.x, labelR.y);
    await sleep(220);
    assert.strictEqual(await ev('return __v4.state.selectedIds.has("n1");'), true, '3D touch tap selects node label');
    assert.strictEqual(await docJson(), doc3Base, '3D tap does not change doc');

    /* ---------- 3D two-finger pinch zoom + target pan, no doc writes ---------- */
    c0 = await cam();
    const mapBefore = await ev('return __v4.activeMapId();');
    const sectionsBefore = await ev('return JSON.stringify(__v4.state.doc.researchSections || []);');
    const selBefore3dPinch = await ev('return JSON.stringify(Array.from(__v4.state.selectedIds || []).sort());');
    bp3 = await blank3d();
    const q1 = { x: bp3.x - 40, y: bp3.y, id: 1 }, q2 = { x: bp3.x + 40, y: bp3.y, id: 2 };
    await touchStart([q1, q2]);
    const q1b = { x: q1.x - 30 + 25, y: q1.y + 15, id: 1 }, q2b = { x: q2.x + 30 + 25, y: q2.y + 15, id: 2 };
    await touchMove([q1b, q2b]);
    c1 = await cam();
    assert(Math.abs(c1.radius - c0.radius) > 1, '3D pinch changes camera radius: ' + c0.radius + ' -> ' + c1.radius);
    assert(c1.radius >= 2.5 && c1.radius <= 90, '3D pinch radius within 2.5..90: ' + c1.radius);
    assert(Math.abs(c1.yaw - c0.yaw) < 0.02 && Math.abs(c1.pitch - c0.pitch) < 0.02, '3D pinch does not rotate camera');
    const targetMoved = Math.abs(c1.target.x - c0.target.x) + Math.abs(c1.target.y - c0.target.y) + Math.abs(c1.target.z - c0.target.z);
    assert(targetMoved > 0.01, '3D pinch pans camera target: ' + targetMoved);
    assert.strictEqual(await docJson(), doc3Base, '3D pinch does not write nodePositions/sections/doc');
    assert.strictEqual(await dirty(), dirty0, '3D pinch does not dirty');
    assert.strictEqual(await ev('return __v4.activeMapId();'), mapBefore, '3D pinch keeps active map');
    assert.strictEqual(await ev('return JSON.stringify(__v4.state.doc.researchSections || []);'), sectionsBefore, '3D pinch keeps sections');
    await touchEnd([]);
    await sleep(200);
    const cAfter = await cam();
    assert(Math.abs(cAfter.radius - c1.radius) < 0.01, '3D pinch radius stable after end');
    assert.strictEqual(await docJson(), doc3Base, '3D pinch end does not change doc');
    assert.strictEqual(await ev('return JSON.stringify(Array.from(__v4.state.selectedIds || []).sort());'), selBefore3dPinch, '3D pinch end does not mis-select');

    /* ---------- 3D pinch cancels browse drag and suppresses tap ---------- */
    await sleep(450);
    c0 = await cam();
    bp3 = await blank3d();
    await touchStart([{ x: bp3.x, y: bp3.y, id: 1 }]);
    await touchMove([{ x: bp3.x + 20, y: bp3.y + 8, id: 1 }]);
    const cDrag = await cam();
    assert(Math.abs(cDrag.yaw - c0.yaw) > 0.02, '3D single touch started rotate drag');
    await touchStart([{ x: bp3.x + 20, y: bp3.y + 8, id: 1 }, { x: bp3.x + 120, y: bp3.y + 8, id: 2 }]);
    await touchMove([{ x: bp3.x + 30, y: bp3.y + 18, id: 1 }, { x: bp3.x + 160, y: bp3.y + 18, id: 2 }]);
    const cPinch = await cam();
    assert(Math.abs(cPinch.yaw - cDrag.yaw) < 0.02, '3D pinch stops browse rotate');
    assert(Math.abs(cPinch.radius - cDrag.radius) > 0.5, '3D pinch after drag changes radius');
    await touchEnd([]);
    await sleep(200);
    assert.strictEqual(await ev('return __v4.get3dInfo().editDragging;'), false, '3D no lingering edit drag');
    assert.strictEqual(await docJson(), doc3Base, '3D pinch-after-drag no doc write');

    /* ---------- 3D edit tool touch: pinch cancels edit drag, no write ---------- */
    await ev('__v4.setEditTool("move-node"); return true;'); await sleep(300);
    const labelR2 = await rectOf('.node-label3d[data-node-id="n2"]');
    if (labelR2 && labelR2.width > 0) {
      await touchStart([{ x: labelR2.x, y: labelR2.y, id: 1 }]);
      await touchMove([{ x: labelR2.x + 18, y: labelR2.y + 10, id: 1 }]);
      await touchStart([{ x: labelR2.x + 18, y: labelR2.y + 10, id: 1 }, { x: labelR2.x + 118, y: labelR2.y + 10, id: 2 }]);
      await touchMove([{ x: labelR2.x + 4, y: labelR2.y + 10, id: 1 }, { x: labelR2.x + 150, y: labelR2.y + 10, id: 2 }]);
      await touchEnd([]);
      await sleep(200);
      assert.strictEqual(await ev('return __v4.get3dInfo().editDragging;'), false, '3D edit drag cancelled by pinch');
      assert.strictEqual(await docJson(), doc3Base, '3D edit touch/pinch does not write doc');
    }
    await ev('__v4.setEditTool("browse"); return true;'); await sleep(200);

    /* ---------- readonly: touch navigation/selection only, no writes ---------- */
    await navigate(base + '?readonly=1');
    assert.strictEqual(await ev('return __v4.state.readonly === true;'), true, 'readonly page');
    const roDoc = await docJson();
    const roUndo = await undoLen();
    const roView0 = await getView();
    bp = await blank2d();
    await touchStart([{ x: bp.x, y: bp.y, id: 1 }]);
    await touchMove([{ x: bp.x + 50, y: bp.y + 30, id: 1 }]);
    await touchEnd([]);
    const roView1 = await getView();
    assert(Math.abs((roView1.panX - roView0.panX) - 50) <= 3, 'readonly 2D touch pan works');
    // readonly pinch
    bp = await blank2d();
    const s1 = { x: bp.x - 40, y: bp.y, id: 1 }, s2 = { x: bp.x + 40, y: bp.y, id: 2 };
    await touchStart([s1, s2]);
    await touchMove([{ x: bp.x - 70, y: bp.y, id: 1 }, { x: bp.x + 70, y: bp.y, id: 2 }]);
    await touchEnd([]);
    assert(Math.abs((await getView()).zoom - roView1.zoom) > 0.2, 'readonly 2D touch pinch works');
    await sleep(480);
    // readonly tap select
    await ev('__v4.fitView(); return true;'); await sleep(200);
    n1r = await rectOf('.node-card[data-id="n1"]');
    await tapTouch(n1r.x, n1r.y);
    assert.strictEqual(await ev('return __v4.state.selectedIds.has("n1");'), true, 'readonly touch tap selects');
    // readonly drag attempt does not write
    const roN1 = await rectOf('.node-card[data-id="n1"]');
    await touchStart([{ x: roN1.x, y: roN1.y, id: 1 }]);
    await touchMove([{ x: roN1.x + 50, y: roN1.y + 30, id: 1 }]);
    await touchEnd([]);
    await sleep(200);
    assert.strictEqual(await docJson(), roDoc, 'readonly 2D node drag does not write');
    assert.strictEqual(await undoLen(), roUndo, 'readonly 2D node drag no undo');
    // readonly 3D pinch camera only
    await ev('__v4.switchView("3d"); return true;');
    await waitFor('window.__v4.state.viewMode === "3d"', 6000, 'ro 3d');
    await waitFor('!!(__v4.get3dInfo() && __v4.get3dInfo().available)', 12000, 'ro 3d available');
    await sleep(700);
    const roCam0 = await cam();
    bp3 = await blank3d();
    await touchStart([{ x: bp3.x - 40, y: bp3.y, id: 1 }, { x: bp3.x + 40, y: bp3.y, id: 2 }]);
    await touchMove([{ x: bp3.x - 70, y: bp3.y, id: 1 }, { x: bp3.x + 70, y: bp3.y, id: 2 }]);
    await touchEnd([]);
    const roCam1 = await cam();
    assert(Math.abs(roCam1.radius - roCam0.radius) > 0.5, 'readonly 3D pinch changes camera');
    assert.strictEqual(await docJson(), roDoc, 'readonly 3D pinch does not write');
    assert.strictEqual(await undoLen(), roUndo, 'readonly 3D pinch no undo');

    /* ---------- WebGL fallback: 2D touch still works, 3D no errors ---------- */
    await navigate(base + '?nowebgl=1');
    const fbInfo = await ev('const i=__v4.get3dInfo(); return i ? {available:i.available} : null;');
    assert(fbInfo && fbInfo.available === false, 'nowebgl controller unavailable');
    const fbDoc = await docJson();
    const fbView0 = await getView();
    bp = await blank2d();
    await touchStart([{ x: bp.x, y: bp.y, id: 1 }]);
    await touchMove([{ x: bp.x + 40, y: bp.y + 20, id: 1 }]);
    await touchEnd([]);
    const fbView1 = await getView();
    assert(Math.abs((fbView1.panX - fbView0.panX) - 40) <= 3, 'fallback 2D touch pan works');
    bp = await blank2d();
    await touchStart([{ x: bp.x - 40, y: bp.y, id: 1 }, { x: bp.x + 40, y: bp.y, id: 2 }]);
    await touchMove([{ x: bp.x - 70, y: bp.y, id: 1 }, { x: bp.x + 70, y: bp.y, id: 2 }]);
    await touchEnd([]);
    assert(Math.abs((await getView()).zoom - fbView1.zoom) > 0.2, 'fallback 2D touch pinch works');
    assert.strictEqual(await docJson(), fbDoc, 'fallback 2D touch no doc write');
    const btn3df = await rectOf('#btnView3D');
    await tapTouch(btn3df.x, btn3df.y);
    await sleep(500);
    assert.strictEqual(await ev('return __v4.state.viewMode === "3d";'), true, 'fallback can switch to 3D');
    assert.strictEqual(await ev('return document.getElementById("webglFallback").hidden === false;'), true, 'fallback notice visible');
    // touch pinch on fallback 3D surface must not throw
    const fbScene = await rectOf('#spatialWrap');
    await touchStart([{ x: fbScene.x - 30, y: fbScene.y, id: 1 }, { x: fbScene.x + 30, y: fbScene.y, id: 2 }]);
    await touchMove([{ x: fbScene.x - 60, y: fbScene.y, id: 1 }, { x: fbScene.x + 60, y: fbScene.y, id: 2 }]);
    await touchEnd([]);
    await sleep(200);
    assert.strictEqual(await docJson(), fbDoc, 'fallback 3D touch no doc write');
    // touch tap back to 2D button
    const btn2d = await rectOf('#btnView2D');
    await tapTouch(btn2d.x, btn2d.y);
    await sleep(250);
    assert.strictEqual(await ev('return __v4.state.viewMode === "2d";'), true, 'touch button switches back to 2D');

    /* ---------- hygiene ---------- */
    assert.deepStrictEqual(errors, [], 'no console errors/exceptions: ' + errors.join(' | '));
    const external = networkUrls.filter((u) => /^https?:\/\//.test(u) && !u.startsWith(base));
    assert.deepStrictEqual(external, [], 'no external network requests: ' + external.join(', '));
    const realAfter = snapshotRealData();
    assert.deepStrictEqual(realAfter, realBefore, 'real data / old v3 hashes unchanged');
    out.realDataHashes = { before: realBefore, after: realAfter };
    out.css = cssInfo;
    out.final = {
      viewMode: await ev('return __v4.state.viewMode;'),
      errors,
      externalRequests: external,
      tempDataDir: dataDir
    };
    console.log('Phase 7 touch smoke PASSED');
    console.log(JSON.stringify(out, null, 2));
  } catch (e) {
    console.error('Phase 7 touch smoke FAILED:', (e && e.stack) || e);
    process.exitCode = 1;
  } finally {
    try { if (ws) ws.close(); } catch (e) { /* ignore */ }
    try { if (edge) edge.kill(); } catch (e) { /* ignore */ }
    if (server) await new Promise((res) => { if (server.exitCode !== null) return res(); server.once('exit', res); server.kill(); setTimeout(res, 1500); });
    await sleep(350);
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    setTimeout(() => process.exit(process.exitCode || 0), 100);
  }
})();
