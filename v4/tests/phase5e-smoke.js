/*
 * v4 Phase 5E — headless Edge browser smoke: multiple SpatialMaps / views.
 * Covers: map selector/list/management (new/rename/duplicate/delete/undo), active map
 * switching (view-only, no dirty/write), per-map positions/camera/sections/process anchors,
 * empty map overlay + explicit initialize (no auto-init), section modal mapId default/edit,
 * workspace scoped to active map, layout preview/apply map isolation + safe cancel on switch,
 * save/reload persistence (active resets to first map), readonly, single-map guard, screenshots 71+.
 * Temp data dirs + random ports + temp Edge profile only; never touches real data/v4 or old v3.
 * Usage: node tests/phase5e-smoke.js [edgePath]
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
const SHOTS = path.join(ROOT, 'screenshots');
const REAL_DATA = path.join(ROOT, '..', 'data', 'v4');
const V3_DATA = path.join(ROOT, '..', 'data', 'knowledge.json');
const EDGE = process.argv[2] || process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v4-phase5e-smoke-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const clone = (v) => JSON.parse(JSON.stringify(v));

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
    try { const r = await fetch(base + 'api/health'); if (r.ok) return await r.json(); } catch (e) { /* retry */ }
    await sleep(150);
  }
  throw new Error('server did not become healthy: ' + base);
}
function startServer(port, dir) {
  const args = [path.join(ROOT, 'server.js'), '--port', String(port), '--data', dir, '--disable-picker', '--dry-open'];
  const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {});
  child.stderr.on('data', (d) => process.stderr.write('[server] ' + d));
  return child;
}
function stopServer(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill();
    setTimeout(() => { try { child.kill('SIGKILL'); } catch (e) { /* ignore */ } resolve(); }, 1500);
  });
}
async function seedDoc(base, doc) {
  const r = await fetch(base + 'api/knowledge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ knowledge: doc, baseRevision: 0 }) });
  assert.strictEqual(r.status, 200, 'seed save status ' + r.status);
}

const P_XY = { origin: [0, 0, 0], normal: [0, 0, 1], basisU: [1, 0, 0], basisV: [0, 1, 0], thickness: 0.2, extent: { u: 8, v: 6 } };
const P_XY_5 = { origin: [0, 0, 5], normal: [0, 0, 1], basisU: [1, 0, 0], basisV: [0, 1, 0], thickness: 0.2, extent: { u: 8, v: 6 } };

function buildSeedDoc() {
  const T = 1766800000000;
  let doc = Model.createEmptyKnowledge(T);
  const addNode = (input) => { const r = Model.addNode(doc, input, T + 1); assert.strictEqual(r.ok, true, 'addNode: ' + (r.error || '')); doc = r.doc; };
  addNode({ id: 'n-a', title: '节点 A', type: 'concept', content: 'A' });
  addNode({ id: 'n-b', title: '节点 B', type: 'note', content: 'B', mapParentId: 'n-a' });
  addNode({ id: 'n-c', title: '节点 C', type: 'theory', content: 'C', mapParentId: 'n-b' });
  addNode({ id: 'n-d', title: '节点 D', type: 'question', content: 'D' });
  addNode({ id: 'n-e', title: '节点 E', type: 'note', content: 'E' });
  addNode({ id: 'n-f', title: '节点 F', type: 'source', content: 'F' });
  addNode({ id: 'n-g', title: '未放置 G', type: 'task', content: 'G' });
  const pos2d = { 'n-a': [80, 120], 'n-b': [330, 120], 'n-c': [580, 340], 'n-d': [80, 380], 'n-e': [330, 400], 'n-f': [580, 120], 'n-g': [830, 240] };
  Object.keys(pos2d).forEach((id) => { const r = Model.setNodePosition(doc, id, pos2d[id][0], pos2d[id][1]); assert.strictEqual(r.ok, true); doc = r.doc; });
  const addRel = (input) => { const r = Model.addRelation(doc, input, T + 2); assert.strictEqual(r.ok, true, 'addRel: ' + (r.error || '')); doc = r.doc; };
  addRel({ from: 'n-a', to: 'n-b', type: 'supports', label: '支撑' });
  addRel({ from: 'n-b', to: 'n-c', type: 'causes', label: '导致' });
  addRel({ from: 'n-a', to: 'n-c', type: 'references', label: '引用' });
  addRel({ from: 'n-c', to: 'n-d', type: 'depends_on', label: '依赖' });
  const posMain = { 'n-a': [0, 0, 0], 'n-b': [2, 0, 0], 'n-c': [4, 0, 1], 'n-d': [0, 3, 0], 'n-e': [2, 3, 0], 'n-f': [-3, 0, 0] };
  Object.keys(posMain).forEach((id) => {
    const r = Model.setSpatialPosition(doc, id, { x: posMain[id][0], y: posMain[id][1], z: posMain[id][2] }, {}, T + 3);
    assert.strictEqual(r.ok, true); doc = r.doc;
  });
  doc = clone(doc);
  doc.spatialMaps[0].name = '主空间';
  doc.spatialMaps[0].camera = { target: { x: 1, y: 0, z: 0 }, radius: 9, yaw: 0.4, pitch: 0.2 };

  let r = Model.createSpatialMap(doc, { id: 'map-002', name: '第二空间' }, T + 10);
  assert.strictEqual(r.ok, true, r.error); doc = r.doc;
  const pos2 = { 'n-a': [0, 0, 5], 'n-b': [2, 0, 5], 'n-c': [4, 0, 6] };
  Object.keys(pos2).forEach((id) => {
    const rr = Model.setSpatialPosition(doc, id, { x: pos2[id][0], y: pos2[id][1], z: pos2[id][2] }, { mapId: 'map-002' }, T + 11);
    assert.strictEqual(rr.ok, true, rr.error); doc = rr.doc;
  });
  doc = clone(doc);
  doc.spatialMaps[1].camera = { target: { x: 2, y: 0, z: 5 }, radius: 11, yaw: 0.9, pitch: 0.3 };

  r = Model.createSpatialMap(doc, { id: 'map-003', name: '空空间' }, T + 12);
  assert.strictEqual(r.ok, true, r.error); doc = r.doc;

  r = Model.addResearchSection(doc, { id: 'sec-main', name: '主空间截面', mapId: 'map-main', plane: P_XY, membership: { mode: 'hybrid', pinnedNodeIds: [] } }, T + 20);
  assert.strictEqual(r.ok, true, r.error); doc = r.doc;
  r = Model.addResearchSection(doc, { id: 'sec-2', name: '二空间截面', mapId: 'map-002', plane: P_XY_5, membership: { mode: 'hybrid', pinnedNodeIds: [] } }, T + 21);
  assert.strictEqual(r.ok, true, r.error); doc = r.doc;

  r = Model.addProcess(doc, { id: 'proc-001', name: '推导 A+B → C', type: 'deduction', status: 'active', inputs: [{ nodeId: 'n-a', role: '前提' }, { nodeId: 'n-b', role: '前提' }], outputs: [{ nodeId: 'n-c', role: '结论' }] }, T + 30);
  assert.strictEqual(r.ok, true, r.error); doc = r.doc;
  r = Model.addProcess(doc, { id: 'proc-002', name: '实验：未放置样本', type: 'experiment', status: 'draft', inputs: [{ nodeId: 'n-g', role: '样本' }], outputs: [] }, T + 31);
  assert.strictEqual(r.ok, true, r.error); doc = r.doc;
  const v = Model.validateKnowledge(doc);
  assert.strictEqual(v.ok, true, 'seed valid: ' + JSON.stringify(v.errors));
  return doc;
}

(async function main() {
  const servers = [];
  let edge = null;
  let ws = null;
  let evRef = null;
  const errors = [];
  const networkUrls = [];
  const realBefore = snapshotRealData();
  const out = {};
  try {
    const doc = buildSeedDoc();

    /* ---------- server 1: small multi-map doc ---------- */
    const dir1 = path.join(tmpRoot, 'data1');
    fs.mkdirSync(dir1, { recursive: true });
    const port1 = await freePort();
    const cdpPort = await freePort();
    const BASE1 = 'http://127.0.0.1:' + port1 + '/';
    const s1 = startServer(port1, dir1); servers.push(s1);
    await waitHealth(BASE1, 10000);
    await seedDoc(BASE1, doc);
    const kp1 = path.join(dir1, 'knowledge.json');

    /* ---------- headless Edge + CDP ---------- */
    const profile = path.join(tmpRoot, 'edge-profile');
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
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    const ev = async (code) => {
      const r = await send('Runtime.evaluate', { expression: '(async()=>{' + code + '})()', awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || ''));
      return r.result.value;
    };
    evRef = ev;
    async function shot(name) {
      await sleep(450);
      const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
      fs.mkdirSync(SHOTS, { recursive: true });
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, 'base64'));
    }
    async function waitFor(expr, timeoutMs, label) {
      const start = Date.now();
      const isCode = /(^|[\s;])(const|let|return)\s/.test(expr);
      while (Date.now() - start < timeoutMs) {
        let ok = false;
        try { ok = await ev(isCode ? expr : ('return !!(' + expr + ');')); } catch (e) { ok = false; }
        if (ok) return true;
        await sleep(150);
      }
      throw new Error('waitFor timeout: ' + (label || expr));
    }
    async function navigate(url) {
      await send('Page.navigate', { url });
      await sleep(400);
      await waitFor('window.__v4 && window.__v4.state.ready', 25000, 'page ready');
      await sleep(350);
    }
    async function clickSel(selector) {
      await ev("if (window.__v4 && window.__v4.ensureSidebarForSelector) window.__v4.ensureSidebarForSelector(" + JSON.stringify(selector) + "); return true;"); await sleep(90);
      const p = await ev("const el=document.querySelector(" + JSON.stringify(selector) + "); if(!el) return null; el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height,disabled:!!el.disabled};");
      if (!p) throw new Error('element not found: ' + selector);
      if (p.disabled) throw new Error('element disabled: ' + selector);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, button: 'none', buttons: 0 });
      await sleep(40);
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1 });
      await sleep(40);
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1 });
      await sleep(200);
      return p;
    }
    async function clickDom(selector) {
      const ok = await ev("const el=document.querySelector(" + JSON.stringify(selector) + "); if(!el||el.disabled) return false; el.click(); return true;");
      if (!ok) throw new Error('clickDom failed: ' + selector);
      await sleep(220);
    }
    async function clickRowBtn(sectionId, label) {
      const ok = await ev("const row=document.querySelector('.section-row[data-section-id=" + JSON.stringify(sectionId) + "]'); if(!row) return false; const b=[...row.querySelectorAll('.section-actions button')].find(x=>x.textContent.includes(" + JSON.stringify(label) + ")); if(!b||b.disabled) return false; b.click(); return true;");
      if (!ok) throw new Error('clickRowBtn failed: ' + sectionId + ' / ' + label);
      await sleep(260);
    }
    async function setSelect(id, value) {
      await ev("const el=document.getElementById(" + JSON.stringify(id) + "); el.value=" + JSON.stringify(value) + "; el.dispatchEvent(new Event('change',{bubbles:true})); return el.value;");
      await sleep(180);
    }
    async function setInput(id, value) {
      await ev("const el=document.getElementById(" + JSON.stringify(id) + "); el.value=" + JSON.stringify(value) + "; el.dispatchEvent(new Event('input',{bubbles:true})); return el.value;");
      await sleep(120);
    }
    async function mapState() {
      return ev([
        "const maps=__v4.state.doc.spatialMaps||[];",
        "const cur=__v4.state.activeMapId;",
        "const m=maps.find(x=>x.id===cur);",
        "const sel=document.getElementById('mapSelect');",
        "return {",
        " active:cur, count:maps.length, ids:maps.map(x=>x.id), names:maps.map(x=>x.name),",
        " selectValue: sel?sel.value:null, selectOptions: sel?sel.options.length:0,",
        " listRows: document.querySelectorAll('#mapList .map-row').length,",
        " listActive: [...document.querySelectorAll('#mapList .map-row.active')].map(r=>r.dataset.mapId),",
        " summary: document.getElementById('mapSummary')?document.getElementById('mapSummary').textContent:'',",
        " activePosCount: m?Object.keys(m.nodePositions).length:0,",
        " mainPos: JSON.stringify((maps.find(x=>x.id==='map-main')||{}).nodePositions||{}),",
        " map2Pos: JSON.stringify((maps.find(x=>x.id==='map-002')||{}).nodePositions||{}),",
        " map3Pos: JSON.stringify((maps.find(x=>x.id==='map-003')||{}).nodePositions||{}),",
        " sections: (__v4.state.doc.researchSections||[]).map(s=>({id:s.id,name:s.name,mapId:s.mapId})),",
        " sectionRows: [...document.querySelectorAll('#sectionList .section-row')].map(r=>r.dataset.sectionId),",
        " emptyHidden: document.getElementById('sp3MapEmpty')?document.getElementById('sp3MapEmpty').hidden:null,",
        " emptyText: document.getElementById('sp3MapEmptyText')?document.getElementById('sp3MapEmptyText').textContent:'',",
        " modalHidden: document.getElementById('mapModal').hidden,",
        " dirty: __v4.state.dirty, history: __v4.state.history.length, future: __v4.state.future.length,",
        " docNodes: __v4.state.doc.nodes.length, docRels: __v4.state.doc.relations.length, docProcs: (__v4.state.doc.processes||[]).length,",
        " cards: document.querySelectorAll('.node-card').length, procCards: document.querySelectorAll('.process-card').length,",
        " procEdges: document.querySelectorAll('#edges path.process-edge').length",
        "};"
      ].join('\n'));
    }
    async function info() { return ev("return __v4.get3dInfo();"); }
    async function scrollMapBlock() {
      await ev("const b=document.getElementById('mapBlock'); if(b&&b.scrollIntoView) b.scrollIntoView({block:'center'}); return true;");
      await sleep(200);
    }
    async function wait3d(mapId, nodeCount) {
      await waitFor("__v4.get3dInfo() && __v4.get3dInfo().available && __v4.get3dInfo().mapId===" + JSON.stringify(mapId) + " && __v4.get3dInfo().nodeCount===" + nodeCount + " && __v4.state.viewMode==='3d'", 25000, '3d ' + mapId + ' nodes ' + nodeCount);
      await sleep(350);
    }

    /* ================= 1) load: 2D unchanged, active map-main ================= */
    await navigate(BASE1);
    out.initial = await ev("return {title:document.title, brand:document.querySelector('.brand-ver').textContent, active:__v4.state.activeMapId, viewMode:__v4.state.viewMode, dirty:__v4.state.dirty};");
    assert.ok(out.initial.title.includes('Phase 3+4+5A+5B+5C+5D+5E'), out.initial.title);
    assert.ok(out.initial.brand.includes('5E'));
    assert.strictEqual(out.initial.active, 'map-main');
    assert.strictEqual(out.initial.viewMode, '2d');
    assert.strictEqual(out.initial.dirty, false);
    out.init2d = await ev("return {cards:document.querySelectorAll('.node-card').length, procCards:document.querySelectorAll('.process-card').length, procEdges:document.querySelectorAll('#edges path.process-edge').length, dirty:__v4.state.dirty};");
    assert.strictEqual(out.init2d.cards, 7);
    assert.strictEqual(out.init2d.procCards, 2);
    assert.strictEqual(out.init2d.procEdges, 4);
    assert.strictEqual(out.init2d.dirty, false);

    /* ================= 2) enter 3D on map-main ================= */
    await clickDom('#btnView3D');
    await wait3d('map-main', 6);
    out.main3d = await ev([
      "const i=__v4.get3dInfo(); const ms=__v4.state.doc.spatialMaps;",
      "return {mapId:i.mapId, nodes:i.nodeCount, rels:i.relationCount, struct:i.structureCount, secLabels:i.sectionLabelCount, secPlanes:i.sectionPlaneCount, procMarkers:i.processMarkerCount, procLinks:i.processLinkCount, camera:i.camera,",
      " secLabelIds:[...document.querySelectorAll('.section-label3d')].map(e=>e.dataset.sectionId),",
      " active:__v4.state.activeMapId, dirty:__v4.state.dirty, mainPos:JSON.stringify(ms.find(m=>m.id==='map-main').nodePositions)};"
    ].join('\n'));
    assert.strictEqual(out.main3d.nodes, 6);
    assert.strictEqual(out.main3d.rels, 4);
    assert.strictEqual(out.main3d.procMarkers, 1, 'only proc-001 anchored in map-main (proc-002 n-g unplaced)');
    assert.strictEqual(out.main3d.procLinks, 3);
    assert.strictEqual(out.main3d.secLabels, 1);
    assert.deepStrictEqual(out.main3d.secLabelIds, ['sec-main']);
    assert.strictEqual(out.main3d.camera.target.x, 1);
    assert.strictEqual(out.main3d.camera.radius, 9);
    assert.strictEqual(out.main3d.camera.yaw, 0.4);
    assert.strictEqual(out.main3d.camera.pitch, 0.2);
    assert.strictEqual(out.main3d.dirty, false);
    const mainPosBefore = out.main3d.mainPos;
    out.quickBar = await ev("const q=document.getElementById('sp3QuickMap'); const m=document.getElementById('mapSelect'); return {quickOptions:q.options.length, quickValue:q.value, mapValue:m.value, active:__v4.state.activeMapId};");
    assert.strictEqual(out.quickBar.quickOptions, 3);
    assert.strictEqual(out.quickBar.quickValue, 'map-main');
    assert.strictEqual(out.quickBar.mapValue, 'map-main');
    await scrollMapBlock();
    await shot('71-multimap-3d-main.png');

    /* ================= 3) switch to map-002 via quick selector ================= */
    await setSelect('sp3QuickMap', 'map-002');
    await wait3d('map-002', 3);
    out.map2 = await ev([
      "const i=__v4.get3dInfo();",
      "return {active:__v4.state.activeMapId, mapId:i.mapId, nodes:i.nodeCount, rels:i.relationCount, struct:i.structureCount, secLabels:i.sectionLabelCount, procMarkers:i.processMarkerCount, procLinks:i.processLinkCount, camera:i.camera,",
      " secLabelIds:[...document.querySelectorAll('.section-label3d')].map(e=>e.dataset.sectionId), sectionRows:[...document.querySelectorAll('#sectionList .section-row')].map(r=>r.dataset.sectionId),",
      " dirty:__v4.state.dirty, cards:document.querySelectorAll('.node-card').length, procCards:document.querySelectorAll('.process-card').length, procEdges:document.querySelectorAll('#edges path.process-edge').length, mainPos:JSON.stringify(__v4.state.doc.spatialMaps.find(m=>m.id==='map-main').nodePositions)};"
    ].join('\n'));
    assert.strictEqual(out.map2.active, 'map-002');
    assert.strictEqual(out.map2.mapId, 'map-002');
    assert.strictEqual(out.map2.nodes, 3);
    assert.strictEqual(out.map2.rels, 3, 'a-b, b-c, a-c placed in map-002; c-d drops (n-d unplaced)');
    assert.strictEqual(out.map2.procMarkers, 1);
    assert.strictEqual(out.map2.procLinks, 3);
    assert.deepStrictEqual(out.map2.secLabelIds, ['sec-2']);
    assert.deepStrictEqual(out.map2.sectionRows, ['sec-2']);
    assert.strictEqual(out.map2.camera.target.x, 2);
    assert.strictEqual(out.map2.camera.target.z, 5);
    assert.strictEqual(out.map2.camera.radius, 11);
    assert.strictEqual(out.map2.camera.yaw, 0.9);
    assert.strictEqual(out.map2.dirty, false, 'switching map never dirties');
    assert.strictEqual(out.map2.mainPos, mainPosBefore, 'map-main positions untouched by switch');
    assert.strictEqual(out.map2.procCards, 2);
    assert.strictEqual(out.map2.procEdges, 4);
    out.map2SelectSync = await ev("return {mapValue:document.getElementById('mapSelect').value, quickValue:document.getElementById('sp3QuickMap').value};");
    assert.strictEqual(out.map2SelectSync.mapValue, 'map-002');
    assert.strictEqual(out.map2SelectSync.quickValue, 'map-002');
    await scrollMapBlock();
    await shot('72-multimap-3d-second.png');

    /* ================= 4) empty map-003 overlay + explicit init + save/reload ================= */
    await setSelect('mapSelect', 'map-003');
    await waitFor("__v4.state.activeMapId==='map-003' && __v4.get3dInfo().nodeCount===0", 20000, 'empty map 3d');
    await sleep(350);
    out.empty = await mapState();
    assert.strictEqual(out.empty.active, 'map-003');
    assert.strictEqual(out.empty.count, 3);
    assert.strictEqual(out.empty.activePosCount, 0, 'empty map must not be auto-initialized on switch');
    assert.strictEqual(out.empty.emptyHidden, false, 'empty overlay visible');
    assert.ok(out.empty.emptyText.includes('空空间') && out.empty.emptyText.includes('未放置 7'), out.empty.emptyText);
    assert.strictEqual(out.empty.dirty, false);
    const empty3d = await info();
    assert.strictEqual(empty3d.nodeCount, 0);
    assert.strictEqual(empty3d.processMarkerCount, 0);
    assert.strictEqual(empty3d.sectionLabelCount, 0);
    await scrollMapBlock();
    await shot('73-multimap-empty-map.png');
    // explicit init current map
    await clickDom('#btnMapEmptyInit');
    await waitFor("__v4.get3dInfo().nodeCount===7 && __v4.state.doc.spatialMaps.find(m=>m.id==='map-003').nodePositions && Object.keys(__v4.state.doc.spatialMaps.find(m=>m.id==='map-003').nodePositions).length===7", 25000, 'map-003 initialized');
    await sleep(350);
    out.initMap3 = await ev([
      "const ms=__v4.state.doc.spatialMaps; const i=__v4.get3dInfo();",
      "return {dirty:__v4.state.dirty, history:__v4.state.history.length, nodes:i.nodeCount, rels:i.relationCount, procMarkers:i.processMarkerCount, procLinks:i.processLinkCount, emptyHidden:document.getElementById('sp3MapEmpty').hidden,",
      " map3Pos:JSON.stringify(ms.find(m=>m.id==='map-003').nodePositions), mainPos:JSON.stringify(ms.find(m=>m.id==='map-main').nodePositions), map2Pos:JSON.stringify(ms.find(m=>m.id==='map-002').nodePositions)};"
    ].join('\n'));
    assert.strictEqual(out.initMap3.dirty, true);
    assert.strictEqual(out.initMap3.nodes, 7);
    assert.strictEqual(out.initMap3.rels, 4);
    assert.strictEqual(out.initMap3.procMarkers, 2, 'proc-001 + proc-002 anchored after init');
    assert.strictEqual(out.initMap3.procLinks, 4);
    assert.strictEqual(out.initMap3.emptyHidden, true);
    assert.strictEqual(out.initMap3.mainPos, mainPosBefore, 'init map-003 leaves map-main positions untouched');
    assert.strictEqual(out.initMap3.map2Pos, out.empty.map2Pos, 'init map-003 leaves map-002 positions untouched');
    // save + verify server file + reload (active resets to first map; maps/positions persisted)
    await clickDom('#btnSave');
    await waitFor("!__v4.state.dirty && !__v4.state.saving", 15000, 'saved');
    const saved1 = JSON.parse(fs.readFileSync(kp1, 'utf8'));
    out.saved1 = { maps: saved1.spatialMaps.map((m) => ({ id: m.id, name: m.name, placed: Object.keys(m.nodePositions).length })), sections: saved1.researchSections.map((s) => s.mapId), nodes: saved1.nodes.length, rels: saved1.relations.length, procs: saved1.processes.length };
    assert.strictEqual(saved1.spatialMaps.length, 3);
    assert.strictEqual(Object.keys(saved1.spatialMaps.find((m) => m.id === 'map-003').nodePositions).length, 7);
    assert.strictEqual(JSON.stringify(saved1.spatialMaps.find((m) => m.id === 'map-main').nodePositions), mainPosBefore);
    assert.strictEqual(saved1.researchSections.length, 2);
    await navigate(BASE1);
    out.reloaded = await ev("return {active:__v4.state.activeMapId, maps:(__v4.state.doc.spatialMaps||[]).map(m=>({id:m.id,name:m.name,placed:Object.keys(m.nodePositions).length})), cards:document.querySelectorAll('.node-card').length, procCards:document.querySelectorAll('.process-card').length, dirty:__v4.state.dirty};");
    assert.strictEqual(out.reloaded.active, 'map-main', 'refresh defaults to first map');
    assert.deepStrictEqual(out.reloaded.maps, [{ id: 'map-main', name: '主空间', placed: 6 }, { id: 'map-002', name: '第二空间', placed: 3 }, { id: 'map-003', name: '空空间', placed: 7 }]);
    assert.strictEqual(out.reloaded.cards, 7);
    assert.strictEqual(out.reloaded.dirty, false);
    await clickDom('#btnView3D');
    await wait3d('map-main', 6);
    await setSelect('mapSelect', 'map-003');
    await wait3d('map-003', 7);
    out.map3Reloaded = await ev("return {active:__v4.state.activeMapId, emptyHidden:document.getElementById('sp3MapEmpty').hidden, nodes:__v4.get3dInfo().nodeCount, dirty:__v4.state.dirty};");
    assert.strictEqual(out.map3Reloaded.nodes, 7);
    assert.strictEqual(out.map3Reloaded.emptyHidden, true);

    /* ================= 5) new map modal (validation) + rename ================= */
    await clickDom('#btnMapNew');
    await waitFor("!document.getElementById('mapModal').hidden", 5000, 'map modal');
    await setInput('mapNameInput', '   ');
    await clickDom('#btnMapSave');
    out.newInvalid = await ev("return {modalHidden:document.getElementById('mapModal').hidden, err:document.getElementById('mapFormErrors').textContent, count:__v4.state.doc.spatialMaps.length, dirty:__v4.state.dirty};");
    assert.strictEqual(out.newInvalid.modalHidden, false);
    assert.ok(out.newInvalid.err.includes('名称'), out.newInvalid.err);
    assert.strictEqual(out.newInvalid.count, 3);
    assert.strictEqual(out.newInvalid.dirty, false);
    await shot('74-multimap-new-modal.png');
    await setInput('mapNameInput', '第三空间');
    await clickDom('#btnMapSave');
    await waitFor("__v4.state.doc.spatialMaps.length===4 && __v4.state.activeMapId==='map-004' && document.getElementById('mapModal').hidden", 15000, 'new map created');
    await sleep(350);
    out.created = await mapState();
    assert.strictEqual(out.created.count, 4);
    assert.strictEqual(out.created.active, 'map-004');
    assert.strictEqual(out.created.names[3], '第三空间');
    assert.strictEqual(out.created.activePosCount, 0);
    assert.strictEqual(out.created.emptyHidden, false);
    assert.strictEqual(out.created.dirty, true);
    assert.strictEqual(out.created.docNodes, 7);
    assert.strictEqual(out.created.docRels, 4);
    assert.strictEqual(out.created.mainPos, mainPosBefore);
    // rename
    await clickDom('#btnMapRename');
    await waitFor("!document.getElementById('mapModal').hidden", 5000, 'rename modal');
    assert.strictEqual(await ev("return document.getElementById('mapNameInput').value;"), '第三空间');
    await setInput('mapNameInput', '第三空间·改名');
    await clickDom('#btnMapSave');
    await waitFor("document.getElementById('mapModal').hidden && __v4.state.doc.spatialMaps.find(m=>m.id==='map-004').name==='第三空间·改名'", 8000, 'renamed');
    out.renamed = await ev("const m=__v4.state.doc.spatialMaps.find(x=>x.id==='map-004'); return {name:m.name, active:__v4.state.activeMapId, posCount:Object.keys(m.nodePositions).length, dirty:__v4.state.dirty};");
    assert.strictEqual(out.renamed.name, '第三空间·改名');
    assert.strictEqual(out.renamed.active, 'map-004');
    assert.strictEqual(out.renamed.posCount, 0);
    assert.strictEqual(out.renamed.dirty, true);

    /* ================= 6) duplicate map-main (positions/camera/sections), edit duplicate only ================= */
    await setSelect('mapSelect', 'map-main');
    await wait3d('map-main', 6);
    await clickDom('#btnMapDuplicate');
    await waitFor("!document.getElementById('mapModal').hidden", 5000, 'duplicate modal');
    assert.ok((await ev("return document.getElementById('mapNameInput').value;")).includes('主空间'));
    await setInput('mapNameInput', '主空间副本');
    await clickDom('#btnMapSave');
    await waitFor("__v4.state.doc.spatialMaps.length===5 && __v4.state.activeMapId==='map-005' && document.getElementById('mapModal').hidden", 15000, 'duplicated map active');
    await wait3d('map-005', 6);
    out.dup = await ev([
      "const ms=__v4.state.doc.spatialMaps; const dup=ms.find(m=>m.id==='map-005'); const i=__v4.get3dInfo();",
      "return {active:__v4.state.activeMapId, nodes:i.nodeCount, rels:i.relationCount, procMarkers:i.processMarkerCount, procLinks:i.processLinkCount, secLabels:i.sectionLabelCount, secLabelIds:[...document.querySelectorAll('.section-label3d')].map(e=>e.dataset.sectionId),",
      " dupPos:JSON.stringify(dup.nodePositions), mainPos:JSON.stringify(ms.find(m=>m.id==='map-main').nodePositions), dupCamera:dup.camera, camera:i.camera,",
      " sections:(__v4.state.doc.researchSections||[]).map(s=>({id:s.id,mapId:s.mapId})), dirty:__v4.state.dirty, history:__v4.state.history.length};"
    ].join('\n'));
    assert.strictEqual(out.dup.active, 'map-005');
    assert.strictEqual(out.dup.nodes, 6);
    assert.strictEqual(out.dup.procMarkers, 1);
    assert.strictEqual(out.dup.secLabels, 1);
    assert.strictEqual(out.dup.secLabelIds.length, 1);
    assert.ok(out.dup.secLabelIds[0] !== 'sec-main' && out.dup.secLabelIds[0] !== 'sec-2', 'duplicate section gets a new id');
    assert.strictEqual(out.dup.dupPos, mainPosBefore, 'duplicate copies positions');
    assert.strictEqual(out.dup.mainPos, mainPosBefore);
    assert.strictEqual(out.dup.camera.target.x, 1);
    assert.strictEqual(out.dup.camera.radius, 9);
    const dupSec = out.dup.sections.filter((s) => s.mapId === 'map-005');
    assert.strictEqual(dupSec.length, 1);
    assert.strictEqual(out.dup.sections.filter((s) => s.mapId === 'map-main').length, 1);
    await scrollMapBlock();
    await shot('75-multimap-duplicated.png');
    // edit position in duplicate only
    await ev("__v4.selectNode('n-a', false); return true;");
    await sleep(300);
    await setInput('sp3X', '7');
    await setInput('sp3Y', '1');
    await setInput('sp3Z', '2');
    await clickDom('#btnSp3Apply');
    await sleep(350);
    out.dupEdit = await ev("const ms=__v4.state.doc.spatialMaps; return {dupA:ms.find(m=>m.id==='map-005').nodePositions['n-a'], mainA:ms.find(m=>m.id==='map-main').nodePositions['n-a'], map2A:ms.find(m=>m.id==='map-002').nodePositions['n-a'], dirty:__v4.state.dirty};");
    assert.strictEqual(out.dupEdit.dupA.x, 7);
    assert.strictEqual(out.dupEdit.dupA.y, 1);
    assert.strictEqual(out.dupEdit.dupA.z, 2);
    assert.strictEqual(out.dupEdit.mainA.x, 0, 'editing duplicate never changes map-main');
    assert.strictEqual(out.dupEdit.map2A.z, 5);
    assert.strictEqual(out.dupEdit.dirty, true);
    await clickDom('#btnUndo');
    await sleep(400);
    out.dupUndo = await ev("const ms=__v4.state.doc.spatialMaps; return {dupA:ms.find(m=>m.id==='map-005').nodePositions['n-a'], mainA:ms.find(m=>m.id==='map-main').nodePositions['n-a'], active:__v4.state.activeMapId};");
    assert.strictEqual(out.dupUndo.dupA.x, 0);
    assert.strictEqual(out.dupUndo.mainA.x, 0);
    assert.strictEqual(out.dupUndo.active, 'map-005');

    /* ================= 7) delete active map + bound sections; undo restores ================= */
    const secCountBeforeDelete = await ev("return __v4.state.doc.researchSections.length;");
    await clickDom('#btnMapDelete');
    await waitFor("!document.getElementById('confirmModal').hidden", 5000, 'delete confirm');
    await clickDom('#btnConfirmOk');
    await waitFor("__v4.state.doc.spatialMaps.length===4 && !__v4.state.doc.spatialMaps.some(m=>m.id==='map-005')", 10000, 'map deleted');
    await sleep(400);
    out.deleted = await ev("return {count:__v4.state.doc.spatialMaps.length, active:__v4.state.activeMapId, sections:(__v4.state.doc.researchSections||[]).map(s=>({id:s.id,mapId:s.mapId})), nodes:__v4.state.doc.nodes.length, rels:__v4.state.doc.relations.length, procs:__v4.state.doc.processes.length, dirty:__v4.state.dirty};");
    assert.strictEqual(out.deleted.count, 4);
    assert.strictEqual(out.deleted.active, 'map-main', 'falls back to first remaining map');
    assert.strictEqual(out.deleted.sections.length, secCountBeforeDelete - 1, 'duplicate bound section deleted');
    assert.strictEqual(out.deleted.sections.filter((s) => s.mapId === 'map-main').length, 1, 'original section kept');
    assert.strictEqual(out.deleted.sections.filter((s) => s.mapId === 'map-005').length, 0);
    assert.strictEqual(out.deleted.nodes, 7);
    assert.strictEqual(out.deleted.rels, 4);
    assert.strictEqual(out.deleted.procs, 2);
    await wait3d('map-main', 6);
    await clickDom('#btnUndo');
    await waitFor("__v4.state.doc.spatialMaps.length===5 && __v4.state.doc.spatialMaps.some(m=>m.id==='map-005')", 10000, 'undo delete map');
    out.undoDelete = await ev("const ms=__v4.state.doc.spatialMaps; return {count:ms.length, active:__v4.state.activeMapId, sections:(__v4.state.doc.researchSections||[]).map(s=>({id:s.id,mapId:s.mapId})), dupPlaced:Object.keys(ms.find(m=>m.id==='map-005').nodePositions).length, mainPos:JSON.stringify(ms.find(m=>m.id==='map-main').nodePositions)};");
    assert.strictEqual(out.undoDelete.count, 5);
    assert.strictEqual(out.undoDelete.active, 'map-main');
    assert.strictEqual(out.undoDelete.sections.filter((s) => s.mapId === 'map-005').length, 1);
    assert.strictEqual(out.undoDelete.dupPlaced, 6);
    assert.strictEqual(out.undoDelete.mainPos, mainPosBefore);

    /* ================= 8) section modal default mapId + edit mapId ================= */
    await setSelect('mapSelect', 'map-002');
    await wait3d('map-002', 3);
    await clickDom('#btnSecNew');
    await waitFor("!document.getElementById('sectionModal').hidden", 5000, 'section modal');
    out.secNewDefault = await ev("return {mapValue:document.getElementById('secMapId').value, options:[...document.getElementById('secMapId').options].map(o=>o.value), active:__v4.state.activeMapId};");
    assert.strictEqual(out.secNewDefault.mapValue, 'map-002', 'new section defaults to active map');
    assert.strictEqual(out.secNewDefault.options.length, 5);
    await setInput('secName', '二空间新截面');
    await clickDom('#btnSecSave');
    await waitFor("document.getElementById('sectionModal').hidden && __v4.state.doc.researchSections.some(s=>s.name==='二空间新截面')", 10000, 'new section saved');
    await sleep(400);
    out.newSec = await ev("const s=__v4.state.doc.researchSections.find(x=>x.name==='二空间新截面'); return {id:s.id, mapId:s.mapId, rows:[...document.querySelectorAll('#sectionList .section-row')].map(r=>r.dataset.sectionId), secLabels:__v4.get3dInfo().sectionLabelCount, dirty:__v4.state.dirty};");
    assert.strictEqual(out.newSec.mapId, 'map-002');
    assert.strictEqual(out.newSec.rows.length, 2);
    assert.strictEqual(out.newSec.secLabels, 2);
    const newSecId = out.newSec.id;
    // edit: move section to map-003
    await clickRowBtn(newSecId, '编辑');
    await waitFor("!document.getElementById('sectionModal').hidden", 5000, 'edit section modal');
    assert.strictEqual(await ev("return document.getElementById('secMapId').value;"), 'map-002');
    await setSelect('secMapId', 'map-003');
    await clickDom('#btnSecSave');
    await waitFor("document.getElementById('sectionModal').hidden && __v4.state.doc.researchSections.find(s=>s.id===" + JSON.stringify(newSecId) + ").mapId==='map-003'", 10000, 'section moved map');
    await sleep(400);
    out.movedSec = await ev("return {rows:[...document.querySelectorAll('#sectionList .section-row')].map(r=>r.dataset.sectionId), secLabels:__v4.get3dInfo().sectionLabelCount, active:__v4.state.activeMapId};");
    assert.strictEqual(out.movedSec.rows.length, 1);
    assert.strictEqual(out.movedSec.secLabels, 1);
    await setSelect('mapSelect', 'map-003');
    await wait3d('map-003', 7);
    await sleep(350);
    out.map3Sec = await ev("return {rows:[...document.querySelectorAll('#sectionList .section-row')].map(r=>r.dataset.sectionId), secLabels:__v4.get3dInfo().sectionLabelCount};");
    assert.deepStrictEqual(out.map3Sec.rows, [newSecId]);
    assert.strictEqual(out.map3Sec.secLabels, 1);

    /* ================= 9) workspace scoped to active map + switch closes it ================= */
    await setSelect('mapSelect', 'map-main');
    await wait3d('map-main', 6);
    await clickRowBtn('sec-main', '进入 Workspace');
    await waitFor("!document.getElementById('workspaceWrap').hidden && __v4.state.workspace.open", 10000, 'workspace open main');
    out.wsMain = await ev("return {sectionId:__v4.state.workspace.sectionId, options:[...document.querySelectorAll('#wsSectionSelect option')].map(o=>o.value), stats:document.getElementById('wsStats').textContent};");
    assert.strictEqual(out.wsMain.sectionId, 'sec-main');
    assert.deepStrictEqual(out.wsMain.options, ['sec-main']);
    // switching active map while workspace open safely closes workspace and returns to 3D of new map
    await ev("__v4.setActiveMap('map-002'); return true;");
    await waitFor("!__v4.state.workspace.open && __v4.state.viewMode==='3d' && __v4.state.activeMapId==='map-002'", 15000, 'workspace closed by map switch');
    await wait3d('map-002', 3);
    out.wsClosed = await ev("return {open:__v4.state.workspace.open, viewMode:__v4.state.viewMode, active:__v4.state.activeMapId, sectionSelected:__v4.state.sectionSelectedId, wsHidden:document.getElementById('workspaceWrap').hidden, dirty:__v4.state.dirty};");
    assert.strictEqual(out.wsClosed.open, false);
    assert.strictEqual(out.wsClosed.viewMode, '3d');
    assert.strictEqual(out.wsClosed.active, 'map-002');
    assert.strictEqual(out.wsClosed.sectionSelected, null);
    assert.strictEqual(out.wsClosed.wsHidden, true);
    // open workspace for sec-2 on map-002
    await clickRowBtn('sec-2', '进入 Workspace');
    await waitFor("!document.getElementById('workspaceWrap').hidden && __v4.state.workspace.open && __v4.state.workspace.sectionId==='sec-2'", 10000, 'workspace open map-002');
    out.wsMap2 = await ev("return {sectionId:__v4.state.workspace.sectionId, options:[...document.querySelectorAll('#wsSectionSelect option')].map(o=>o.value), stats:document.getElementById('wsStats').textContent};");
    assert.strictEqual(out.wsMap2.sectionId, 'sec-2');
    assert.deepStrictEqual(out.wsMap2.options, ['sec-2']);
    await shot('76-multimap-section-workspace.png');
    await clickDom('#btnWsBack');
    await waitFor("!__v4.state.workspace.open", 8000, 'workspace back');
    await wait3d('map-002', 3);

    /* ================= 10) layout preview/apply isolation + cancel on map switch ================= */
    await clickDom('#btnSp3GlobalPreview');
    await waitFor("!document.getElementById('layoutPreviewModal').hidden && !!__v4.state.view3d.preview", 20000, 'global preview map-002');
    out.preview2 = await ev("const p=__v4.state.view3d.preview; return {mapId:p.mapId, beforeMap:p.before.spatialMap.id, afterMap:p.after.spatialMap.id, changes:p.changes.length, impactSections:(p.sectionImpact||[]).map(e=>e.sectionId), meta:document.getElementById('layoutPreviewMeta').textContent, mainPos:JSON.stringify(__v4.state.doc.spatialMaps.find(m=>m.id==='map-main').nodePositions)};");
    assert.strictEqual(out.preview2.mapId, 'map-002');
    assert.strictEqual(out.preview2.beforeMap, 'map-002');
    assert.strictEqual(out.preview2.afterMap, 'map-002');
    assert.ok(out.preview2.meta.includes('第二空间'));
    assert.ok(out.preview2.impactSections.every((id) => id === 'sec-2'), JSON.stringify(out.preview2.impactSections));
    assert.strictEqual(out.preview2.mainPos, mainPosBefore);
    // switching map while preview open cancels preview safely
    await ev("__v4.setActiveMap('map-003'); return true;");
    await waitFor("!__v4.state.view3d.preview && document.getElementById('layoutPreviewModal').hidden && __v4.state.activeMapId==='map-003'", 15000, 'preview cancelled on switch');
    await wait3d('map-003', 7);
    out.previewCancelled = await ev("return {preview:__v4.state.view3d.preview, modalHidden:document.getElementById('layoutPreviewModal').hidden, active:__v4.state.activeMapId, map2Pos:JSON.stringify(__v4.state.doc.spatialMaps.find(m=>m.id==='map-002').nodePositions)};");
    assert.strictEqual(out.previewCancelled.preview, null);
    assert.strictEqual(out.previewCancelled.active, 'map-003');
    // apply on map-003 (7 nodes, section moved there): only map-003 positions change
    await wait3d('map-003', 7);
    const map2BeforeApply = await ev("return JSON.stringify(__v4.state.doc.spatialMaps.find(m=>m.id==='map-002').nodePositions);");
    const map3BeforeApply = await ev("return JSON.stringify(__v4.state.doc.spatialMaps.find(m=>m.id==='map-003').nodePositions);");
    await clickDom('#btnSp3GlobalPreview');
    await waitFor("!document.getElementById('layoutPreviewModal').hidden && !!__v4.state.view3d.preview", 20000, 'global preview again');
    out.preview3 = await ev("const p=__v4.state.view3d.preview; return {mapId:p.mapId, changes:p.changes.length, impactSections:(p.sectionImpact||[]).map(e=>e.sectionId)};");
    assert.strictEqual(out.preview3.mapId, 'map-003');
    assert.ok(out.preview3.changes > 0, 'map-003 preview has changes: ' + out.preview3.changes);
    assert.ok(out.preview3.impactSections.every((id) => id === newSecId), JSON.stringify(out.preview3.impactSections));
    await clickDom('#btnLayoutConfirm');
    await waitFor("document.getElementById('layoutPreviewModal').hidden && !__v4.state.view3d.preview", 12000, 'preview applied');
    await sleep(500);
    out.applied = await ev("const ms=__v4.state.doc.spatialMaps; return {active:__v4.state.activeMapId, map2Pos:JSON.stringify(ms.find(m=>m.id==='map-002').nodePositions), mainPos:JSON.stringify(ms.find(m=>m.id==='map-main').nodePositions), map3Pos:JSON.stringify(ms.find(m=>m.id==='map-003').nodePositions), sections:__v4.state.doc.researchSections.length, dirty:__v4.state.dirty};");
    assert.strictEqual(out.applied.active, 'map-003');
    assert.notStrictEqual(out.applied.map3Pos, map3BeforeApply, 'apply writes target map');
    assert.strictEqual(out.applied.mainPos, mainPosBefore, 'apply leaves map-main untouched');
    assert.strictEqual(out.applied.map2Pos, map2BeforeApply, 'apply leaves map-002 untouched');
    assert.strictEqual(out.applied.sections, 4, 'sec-main + sec-2 + newSec + restored duplicate section');
    await clickDom('#btnUndo');
    await sleep(500);
    out.appliedUndo = await ev("const ms=__v4.state.doc.spatialMaps; return {map2Pos:JSON.stringify(ms.find(m=>m.id==='map-002').nodePositions), mainPos:JSON.stringify(ms.find(m=>m.id==='map-main').nodePositions), map3Pos:JSON.stringify(ms.find(m=>m.id==='map-003').nodePositions), active:__v4.state.activeMapId};");
    assert.strictEqual(out.appliedUndo.map3Pos, map3BeforeApply, 'undo restores target map only');
    assert.strictEqual(out.appliedUndo.map2Pos, map2BeforeApply);
    assert.strictEqual(out.appliedUndo.mainPos, mainPosBefore);

    /* ================= 11) section modal closed on map switch ================= */
    await setSelect('mapSelect', 'map-main');
    await wait3d('map-main', 6);
    await clickDom('#btnSecNew');
    await waitFor("!document.getElementById('sectionModal').hidden", 5000, 'section modal open before switch');
    await ev("__v4.setActiveMap('map-002'); return true;");
    await waitFor("__v4.state.activeMapId==='map-002' && document.getElementById('sectionModal').hidden && __v4.state.sectionModal===null", 15000, 'section modal closed on switch');
    await wait3d('map-002', 3);
    out.modalCancelled = await ev("return {modalHidden:document.getElementById('sectionModal').hidden, sectionModal:__v4.state.sectionModal, active:__v4.state.activeMapId};");
    assert.strictEqual(out.modalCancelled.modalHidden, true);
    assert.strictEqual(out.modalCancelled.sectionModal, null);

    /* ================= 12) readonly: switch allowed, management disabled, no write ================= */
    const hashBeforeRo = sha256File(kp1);
    await navigate(BASE1 + '?readonly=1');
    out.ro0 = await ev("return {readonly:__v4.state.readonly, active:__v4.state.activeMapId, dirty:__v4.state.dirty};");
    assert.strictEqual(out.ro0.readonly, true);
    assert.strictEqual(out.ro0.active, 'map-main');
    await clickDom('#btnView3D');
    await wait3d('map-main', 6);
    out.roBtns = await ev("return {newD:document.getElementById('btnMapNew').disabled, renameD:document.getElementById('btnMapRename').disabled, dupD:document.getElementById('btnMapDuplicate').disabled, delD:document.getElementById('btnMapDelete').disabled, initD:document.getElementById('btnSp3Init').disabled, selectD:document.getElementById('mapSelect').disabled};");
    assert.strictEqual(out.roBtns.newD, true);
    assert.strictEqual(out.roBtns.renameD, true);
    assert.strictEqual(out.roBtns.dupD, true);
    assert.strictEqual(out.roBtns.delD, true);
    assert.strictEqual(out.roBtns.initD, true);
    assert.strictEqual(out.roBtns.selectD, false, 'readonly can switch active map (view only)');
    await setSelect('mapSelect', 'map-003');
    await wait3d('map-003', 7);
    await sleep(300);
    out.roSwitch = await ev("return {active:__v4.state.activeMapId, nodes:__v4.get3dInfo().nodeCount, dirty:__v4.state.dirty, emptyInitD:document.getElementById('btnMapEmptyInit')?document.getElementById('btnMapEmptyInit').disabled:null};");
    assert.strictEqual(out.roSwitch.active, 'map-003');
    assert.strictEqual(out.roSwitch.nodes, 7);
    assert.strictEqual(out.roSwitch.dirty, false);
    // clicking list row switches in readonly
    await ev("const row=[...document.querySelectorAll('#mapList .map-row')].find(r=>r.dataset.mapId==='map-002'); if(row) row.click(); return true;");
    await wait3d('map-002', 3);
    out.roRowSwitch = await ev("return {active:__v4.state.activeMapId, dirty:__v4.state.dirty};");
    assert.strictEqual(out.roRowSwitch.active, 'map-002');
    assert.strictEqual(out.roRowSwitch.dirty, false);
    await ev("__v4.openMapModal('new'); return true;");
    await sleep(250);
    out.roModal = await ev("return {modalHidden:document.getElementById('mapModal').hidden, count:__v4.state.doc.spatialMaps.length};");
    assert.strictEqual(out.roModal.modalHidden, true, 'readonly cannot open map modal');
    assert.strictEqual(out.roModal.count, 3, 'server persisted 3 maps (later map ops were unsaved memory-only)');
    assert.strictEqual(sha256File(kp1), hashBeforeRo, 'readonly session writes nothing');
    await scrollMapBlock();
    await shot('77-multimap-readonly.png');

    /* ================= 13) single-map doc: delete disabled ================= */
    const singleDoc = clone(doc);
    singleDoc.spatialMaps = singleDoc.spatialMaps.filter((m) => m.id === 'map-main');
    singleDoc.researchSections = singleDoc.researchSections.filter((s) => s.mapId === 'map-main');
    assert.strictEqual(Model.validateKnowledge(singleDoc).ok, true, JSON.stringify(Model.validateKnowledge(singleDoc).errors));
    const dir2 = path.join(tmpRoot, 'data2');
    fs.mkdirSync(dir2, { recursive: true });
    const port2 = await freePort();
    const BASE2 = 'http://127.0.0.1:' + port2 + '/';
    const s2 = startServer(port2, dir2); servers.push(s2);
    await waitHealth(BASE2, 10000);
    await seedDoc(BASE2, singleDoc);
    await navigate(BASE2);
    await clickDom('#btnView3D');
    await wait3d('map-main', 6);
    out.single = await ev("return {count:__v4.state.doc.spatialMaps.length, options:document.getElementById('mapSelect').options.length, rows:document.querySelectorAll('#mapList .map-row').length, delD:document.getElementById('btnMapDelete').disabled, newD:document.getElementById('btnMapNew').disabled, renameD:document.getElementById('btnMapRename').disabled};");
    assert.strictEqual(out.single.count, 1);
    assert.strictEqual(out.single.options, 1);
    assert.strictEqual(out.single.rows, 1);
    assert.strictEqual(out.single.delD, true, 'cannot delete the last map');
    assert.strictEqual(out.single.newD, false);
    assert.strictEqual(out.single.renameD, false);
    await scrollMapBlock();
    await shot('78-multimap-single.png');

    /* ================= final checks ================= */
    const external = networkUrls.filter((u) => !/^(http:\/\/(127\.0\.0\.1|localhost)[:/]|about:|data:|blob:|chrome)/.test(u));
    out.networkExternal = external;
    out.errors = errors.slice();
    assert.strictEqual(external.length, 0, 'no external network requests: ' + JSON.stringify(external.slice(0, 5)));
    assert.strictEqual(errors.length, 0, 'no console.error/exception: ' + errors.slice(0, 5).join(' | '));
    const realAfter = snapshotRealData();
    assert.deepStrictEqual(realAfter, realBefore, 'real data/v4 and old v3 untouched (hash snapshot)');
    out.realData = { v4Files: Object.keys(realBefore.v4 || {}).length, v4Hash: (realBefore.v4 || {})['knowledge.json'], v3Hash: realBefore.v3, unchanged: true };
    out.ok = true;
    console.log(JSON.stringify(out, null, 2));
    console.log('\nPhase 5E smoke PASSED');
  } catch (e) {
    console.error('\nPhase 5E smoke FAILED:', e && e.stack || e);
    try {
      if (evRef) {
        const st = await evRef("const i=__v4.get3dInfo(); return {viewMode:__v4.state.viewMode, active:__v4.state.activeMapId, info:i?{available:i.available,active:i.active,mapId:i.mapId,nodeCount:i.nodeCount,relCount:i.relationCount,secLabels:i.sectionLabelCount,fallbackReason:i.fallbackReason}:null, bodyClass:document.body.className};");
        console.error('debug state:', JSON.stringify(st));
      }
    } catch (de) { console.error('debug state failed:', de.message); }
    if (errors.length) console.error('captured errors:', errors.slice(0, 10));
    process.exitCode = 1;
  } finally {
    try { if (ws && ws.readyState === 1) ws.close(); } catch (e) { /* ignore */ }
    for (const s of servers) { try { await stopServer(s); } catch (e) { /* ignore */ } }
    try { if (edge && edge.exitCode === null) edge.kill(); } catch (e) { /* ignore */ }
    await sleep(500);
    try { if (edge && edge.exitCode === null) edge.kill('SIGKILL'); } catch (e) { /* ignore */ }
    await sleep(300);
    try { fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 }); } catch (e) { /* ignore */ }
    process.exit(process.exitCode || 0);
  }
})();
