'use strict';
/*
 * v4 Phase 5C — headless Edge browser smoke:
 *   - OneNote optional read-only connector panel (mock fixture; never real COM)
 *   - shared 2D/3D relation filter (type + layer), view-only
 *   - path exploration (2D + 3D highlight, filter respect, ignore filter, structure, directed/undirected)
 *   - readonly client (import/ref disabled; filter/path/open still usable)
 *   - --disable-onenote unavailable state + hierarchy failure error state
 *   - screenshots 54..62; temp data dir + random ports + temp Edge profile
 * Never touches real data/v4, old v3, the user's 48830 service, real OneNote or real PDFs.
 * Usage: node tests/phase5c-smoke.js [edgePath]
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
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v4-phase5c-smoke-'));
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
    try { const r = await fetch(base + 'api/health'); if (r.ok) return await r.json(); } catch (e) { /* retry */ }
    await sleep(150);
  }
  throw new Error('server did not become healthy: ' + base);
}
function startServer(port, dir, extraArgs) {
  const args = [path.join(ROOT, 'server.js'), '--port', String(port), '--data', dir, '--disable-picker', '--dry-open'].concat(extraArgs || []);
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

(async function main() {
  let server = null;
  let disServer = null;
  let failServer = null;
  let edge = null;
  let ws = null;
  const errors = [];
  const networkUrls = [];
  const realBefore = snapshotRealData();
  const out = {};
  try {
    fs.mkdirSync(dataDir, { recursive: true });

    /* ---------- mock OneNote fixture (never real COM) ---------- */
    const fixture = {
      available: true, version: 'mock-16.0',
      notebooks: [
        { id: 'nb-1', name: 'Work Notebook', sections: [
          { id: 'sec-1', name: 'Ideas', pages: [
            { id: 'pg-1', title: 'Snapshot Page', pageLevel: 1, lastModified: '2026-12-26T10:00:00Z' },
            { id: 'pg-2', title: 'Second Page', pageLevel: 2 }
          ] }
        ] },
        { id: 'nb-rb', name: 'Recycle Bin', isRecycleBin: true, sections: [] }
      ],
      pages: {
        'pg-1': { title: 'Snapshot Page', html: '<html><head><title>Snapshot Page</title></head><body><h1>Heading One</h1><p>Hello <b>OneNote</b> snapshot body.</p><script>window.__bad=1</script><img src="http://evil.test/x.png" onerror="alert(1)"><ul><li>Point A</li><li>Point B</li></ul></body></html>' },
        'pg-2': { title: 'Second Page', html: '<p>Second body text.</p>' }
      }
    };
    const fixturePath = path.join(tmpRoot, 'onenote-fixture.json');
    fs.writeFileSync(fixturePath, JSON.stringify(fixture), 'utf8');
    const failFixturePath = path.join(tmpRoot, 'onenote-fail.json');
    fs.writeFileSync(failFixturePath, JSON.stringify({ available: true, failHierarchy: true, pages: {} }), 'utf8');

    /* ---------- seed knowledge ---------- */
    const T = 1766707200000;
    let doc = Model.createEmptyKnowledge(T);
    const addNode = (input) => { const r = Model.addNode(doc, input, T + 1); assert.strictEqual(r.ok, true, 'addNode ' + input.id + ': ' + (r.error || '')); doc = r.doc; };
    const addRel = (input) => { const r = Model.addRelation(doc, input, T + 2); assert.strictEqual(r.ok, true, 'addRelation ' + input.id + ': ' + (r.error || JSON.stringify(r.errors || ''))); doc = r.doc; };
    addNode({ id: 'n-a', title: '起点 A', type: 'concept', content: 'A node' });
    addNode({ id: 'n-b', title: '中间 B', type: 'note', content: 'B node', mapParentId: 'n-a' });
    addNode({ id: 'n-c', title: '终点 C', type: 'theory', content: 'C node', mapParentId: 'n-b' });
    addNode({ id: 'n-d', title: '旁支 D', type: 'note', content: 'D node' });
    addNode({ id: 'n-e', title: '独立 E', type: 'question', content: 'E node' });
    addRel({ from: 'n-a', to: 'n-b', type: 'supports', label: '支撑' });
    addRel({ from: 'n-b', to: 'n-c', type: 'causes', label: '导致' });
    addRel({ from: 'n-a', to: 'n-c', type: 'references', label: '引用' });
    addRel({ from: 'n-c', to: 'n-d', type: 'depends_on', label: '依赖' });
    addRel({ from: 'n-d', to: 'n-a', type: 'contradicts', label: '矛盾' });
    addRel({ from: 'n-a', to: 'n-d', type: 'analogous_to', label: '类比', layer: 'custom' });
    const positions = { 'n-a': [0, 0, 0], 'n-b': [2, 0, 0], 'n-c': [4, 0, 1], 'n-d': [0, 3, 0], 'n-e': [-3, 0, 0] };
    Object.keys(positions).forEach((id) => {
      const r = Model.setSpatialPosition(doc, id, { x: positions[id][0], y: positions[id][1], z: positions[id][2] }, {}, T + 3);
      assert.strictEqual(r.ok, true, 'setSpatialPosition ' + id + ': ' + (r.error || ''));
      doc = r.doc;
    });
    assert.strictEqual(Model.validateKnowledge(doc).ok, true, 'seed valid: ' + JSON.stringify(Model.validateKnowledge(doc).errors));
    assert.strictEqual(doc.relations.length, 6);

    const port = await freePort();
    const cdpPort = await freePort();
    const BASE = 'http://127.0.0.1:' + port + '/';
    server = startServer(port, dataDir, ['--onenote-mock', fixturePath]);
    const health = await waitHealth(BASE, 10000);
    assert.strictEqual(health.features.onenote, true);
    assert.strictEqual(health.features.relationFilter, true);
    assert.strictEqual(health.features.pathExplorer, true);
    const seedResp = await fetch(BASE + 'api/knowledge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ knowledge: doc, baseRevision: 0 }) });
    assert.strictEqual(seedResp.status, 200, 'seed save');
    const knowledgePath = path.join(dataDir, 'knowledge.json');
    const seedHash = sha256File(knowledgePath);

    /* ---------- headless Edge + CDP ---------- */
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
    let sendRef = null;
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
    sendRef = send;
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    const ev = async (code) => {
      const r = await send('Runtime.evaluate', { expression: '(async()=>{' + code + '})()', awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || ''));
      return r.result.value;
    };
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
      await sleep(500);
      await waitFor('window.__v4 && window.__v4.state.ready', 15000, 'page ready');
      await sleep(450);
    }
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
      await sleep(180);
    }
    async function keyPress(key, code, vk, modifiers) {
      const mod = modifiers || 0;
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mod });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mod });
      await sleep(160);
    }
    async function clickSel(selector) {
      await ev("if (window.__v4 && window.__v4.ensureSidebarForSelector) window.__v4.ensureSidebarForSelector(" + JSON.stringify(selector) + "); return true;"); await sleep(90);
      const p = await ev("const el=document.querySelector(" + JSON.stringify(selector) + "); if(!el) return null; el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height,disabled:!!el.disabled};");
      if (!p) throw new Error('element not found: ' + selector);
      await clickAt(p.x, p.y);
      return p;
    }
    async function clickDom(selector) {
      const ok = await ev("const el=document.querySelector(" + JSON.stringify(selector) + "); if(!el||el.disabled) return false; el.click(); return true;");
      if (!ok) throw new Error('clickDom failed: ' + selector);
      await sleep(200);
    }
    async function setSelect(id, value) {
      await ev("const el=document.getElementById(" + JSON.stringify(id) + "); el.value=" + JSON.stringify(value) + "; el.dispatchEvent(new Event('change',{bubbles:true})); return el.value;");
      await sleep(200);
    }
    async function setInput(id, value) {
      await ev("const el=document.getElementById(" + JSON.stringify(id) + "); el.value=" + JSON.stringify(value) + "; el.dispatchEvent(new Event('input',{bubbles:true})); return el.value;");
      await sleep(220);
    }
    async function setCheck(selector, checked) {
      await ev("const el=document.querySelector(" + JSON.stringify(selector) + "); if(!el) return false; if(el.checked !== " + (checked ? 'true' : 'false') + ") el.click(); return el.checked;");
      await sleep(240);
    }
    async function toggleRelType(type) {
      await ev("const el=document.querySelector('#relFilterTypes input[data-rel-filter-type=" + JSON.stringify(type) + "]'); el.click(); return el.checked;");
      await sleep(260);
    }
    async function pathInfo() {
      return ev([
        "const items=[...document.querySelectorAll('#pathResults .path-item')].map(b=>({idx:Number(b.dataset.pathIndex),hops:Number(b.dataset.hops),active:b.classList.contains('active'),text:b.textContent}));",
        "const cards=[...document.querySelectorAll('.node-card')];",
        "return {items, summary:document.getElementById('pathSummary').textContent, nodes:cards.filter(c=>c.classList.contains('path-node')).map(c=>c.dataset.id).sort(), dim:cards.filter(c=>c.classList.contains('path-dim')).length,",
        " rels:[...document.querySelectorAll('#edges path.path-edge')].map(p=>p.dataset.relId).sort(), structs:[...document.querySelectorAll('#edges path.path-structure-edge')].map(p=>p.dataset.structId).sort(),",
        " empty:(document.querySelector('#pathResults .path-empty')||{}).textContent||'', none:!!document.querySelector('#pathResults .path-none')};"
      ].join('\n'));
    }
    async function relationEdgeCount() {
      return ev("return document.querySelectorAll('#edges path[data-rel-id]').length;");
    }
    async function findPathsAndWait() {
      await clickSel('#btnFindPaths');
      await waitFor("!__v4.state.pathExplore.loading", 5000, 'path search done');
      await sleep(200);
    }

    /* ================= 1) initial 2D + relation filter ================= */
    await navigate(BASE);
    out.initial = await ev("return {title:document.title, brand:document.querySelector('.brand-ver').textContent, nodes:document.querySelectorAll('.node-card').length, rels:document.querySelectorAll('#edges path[data-rel-id]').length, filterTypes:document.querySelectorAll('#relFilterTypes input[data-rel-filter-type]').length, sp3Types:document.querySelectorAll('#sp3RelTypes input[data-rel-type]').length, status:document.getElementById('relFilterStatus').textContent, layerWrapHidden:document.getElementById('relFilterLayersWrap').hidden, layers:[...document.querySelectorAll('#relFilterLayers input[data-rel-filter-layer]')].map(c=>c.dataset.relFilterLayer), pathEmpty:(document.querySelector('#pathResults .path-empty')||{}).textContent||'', dirty:__v4.state.dirty};");
    assert.ok(out.initial.title.includes('Phase 3+4+5A+5B+5C'), 'title has 5C marker: ' + out.initial.title);
    assert.ok(out.initial.brand.includes('5C'));
    assert.strictEqual(out.initial.nodes, 5);
    assert.strictEqual(out.initial.rels, 6);
    assert.strictEqual(out.initial.filterTypes, 9);
    assert.strictEqual(out.initial.sp3Types, 9);
    assert.ok(out.initial.status.includes('显示 6 / 共 6 条关系'), 'status: ' + out.initial.status);
    assert.strictEqual(out.initial.layerWrapHidden, false, 'layer filter visible when custom layer exists');
    assert.deepStrictEqual(out.initial.layers, ['custom', 'logic']);
    assert.ok(out.initial.pathEmpty.includes('选择起点和终点'), 'path hint');
    assert.strictEqual(out.initial.dirty, false);
    // no OneNote API called during load (COM only on demand)
    assert.strictEqual(networkUrls.filter((u) => u.indexOf('/api/onenote/') >= 0).length, 0, 'no OneNote calls on startup/load');
    await shot('60-polish-2d-overview.png');

    // hide references (type filter)
    await toggleRelType('references');
    out.filterHideRef = await ev("return {rels:document.querySelectorAll('#edges path[data-rel-id]').length, status:document.getElementById('relFilterStatus').textContent, dirty:__v4.state.dirty, nodes:document.querySelectorAll('.node-card').length};");
    assert.strictEqual(out.filterHideRef.rels, 5);
    assert.strictEqual(out.filterHideRef.nodes, 5, 'filter hides relations only, nodes remain');
    assert.ok(out.filterHideRef.status.includes('显示 5 / 共 6'), out.filterHideRef.status);
    assert.ok(out.filterHideRef.status.includes('已隐藏'), out.filterHideRef.status);
    assert.strictEqual(out.filterHideRef.dirty, false, 'filter is view state, never dirty');
    assert.strictEqual(sha256File(knowledgePath), seedHash, 'filter does not write knowledge');
    await ev("document.getElementById('relationFilterPanel').scrollIntoView({block:'start'}); return true;");
    await shot('57-relation-filter-2d.png');

    // 3D shares filter state
    await clickSel('#btnView3D');
    await waitFor("__v4.state.viewMode==='3d' && __v4.get3dInfo()", 8000, '3D active');
    await sleep(600);
    out.filter3d = await ev("return {viewMode:__v4.state.viewMode, info:__v4.get3dInfo(), sp3RefChecked:document.querySelector('#sp3RelTypes input[data-rel-type=\"references\"]').checked, relChecked:document.querySelector('#relFilterTypes input[data-rel-filter-type=\"references\"]').checked};");
    assert.strictEqual(out.filter3d.info.available, true, 'WebGL/3D available in headless Edge: ' + JSON.stringify(out.filter3d.info.fallbackReason || ''));
    assert.strictEqual(out.filter3d.info.graph.relations, 5, '3D uses shared type filter');
    assert.strictEqual(out.filter3d.sp3RefChecked, false, '3D checkbox synced');
    assert.strictEqual(out.filter3d.relChecked, false);
    await shot('61-polish-3d-overview.png');
    // toggle back from 3D side panel checkbox -> 2D shared
    await ev("document.querySelector('#sp3RelTypes input[data-rel-type=\"references\"]').click(); return true;");
    await sleep(300);
    out.filter3dRestore = await ev("return {rels3d:__v4.get3dInfo().graph.relations, relChecked:document.querySelector('#relFilterTypes input[data-rel-filter-type=\"references\"]').checked};");
    assert.strictEqual(out.filter3dRestore.rels3d, 6);
    assert.strictEqual(out.filter3dRestore.relChecked, true);
    await clickSel('#btnView2D');
    await waitFor("__v4.state.viewMode==='2d'", 6000, 'back to 2D');
    await sleep(300);
    assert.strictEqual(await relationEdgeCount(), 6);

    // layer filter: custom off -> 4 relations (analogous_to hidden)
    await setCheck('#relFilterLayers input[data-rel-filter-layer="custom"]', false);
    out.filterLayer = await ev("return {rels:document.querySelectorAll('#edges path[data-rel-id]').length, status:document.getElementById('relFilterStatus').textContent};");
    assert.strictEqual(out.filterLayer.rels, 5);
    assert.ok(out.filterLayer.status.includes('显示 5 / 共 6'), out.filterLayer.status);
    assert.ok(out.filterLayer.status.includes('layer 1'), out.filterLayer.status);
    await setCheck('#relFilterLayers input[data-rel-filter-layer="custom"]', true);
    assert.strictEqual(await relationEdgeCount(), 6);

    // all / none / default
    await clickSel('#btnRelFilterNone');
    await sleep(250);
    assert.strictEqual(await relationEdgeCount(), 0);
    out.filterNone = await ev("return document.getElementById('relFilterStatus').textContent;");
    assert.ok(out.filterNone.includes('显示 0 / 共 6'), out.filterNone);
    await clickSel('#btnRelFilterDefault');
    await sleep(250);
    assert.strictEqual(await relationEdgeCount(), 6);
    // logical layer switch (shared)
    await setCheck('#relFilterShowLogical', false);
    assert.strictEqual(await relationEdgeCount(), 0);
    out.showLogical = await ev("return {sp3Checked:document.getElementById('sp3ShowRelations').checked, status:document.getElementById('relFilterStatus').textContent};");
    assert.strictEqual(out.showLogical.sp3Checked, false);
    assert.ok(out.showLogical.status.includes('逻辑关系层已关闭'), out.showLogical.status);
    await setCheck('#relFilterShowLogical', true);
    assert.strictEqual(await relationEdgeCount(), 6);
    assert.strictEqual(sha256File(knowledgePath), seedHash, 'filter changes never write knowledge');

    /* ================= 2) path exploration ================= */
    await setSelect('pathStart', 'n-a');
    await setSelect('pathEnd', 'n-c');
    await findPathsAndWait();
    await waitFor("document.querySelectorAll('#pathResults .path-item').length>0", 5000, 'paths found');
    out.pathsAC = await pathInfo();
    assert.strictEqual(out.pathsAC.items.length, 2, 'A->C: 1-hop + 2-hop');
    assert.deepStrictEqual(out.pathsAC.items.map((i) => i.hops), [1, 2]);
    assert.strictEqual(out.pathsAC.items[0].active, true, 'first path auto-active');
    assert.ok(out.pathsAC.items[0].text.includes('引用'), out.pathsAC.items[0].text);
    assert.ok(out.pathsAC.items[1].text.includes('支持') && out.pathsAC.items[1].text.includes('导致'), out.pathsAC.items[1].text);
    assert.deepStrictEqual(out.pathsAC.nodes, ['n-a', 'n-c']);
    assert.strictEqual(out.pathsAC.dim, 3);
    assert.deepStrictEqual(out.pathsAC.rels, ['rel-003']);
    assert.ok(out.pathsAC.summary.includes('找到 2 条路径'), out.pathsAC.summary);
    assert.strictEqual(await ev("return __v4.state.dirty;"), false, 'path search never dirty');
    assert.strictEqual(sha256File(knowledgePath), seedHash, 'path search never writes');
    await ev("document.getElementById('pathPanel').scrollIntoView({block:'start'}); return true;");
    await shot('56-path-explore-2d.png');

    // click second path -> A-B-C highlighted
    await clickSel('#pathResults .path-item[data-path-index="1"]');
    await sleep(300);
    out.path2 = await pathInfo();
    assert.strictEqual(out.path2.items[1].active, true);
    assert.deepStrictEqual(out.path2.nodes, ['n-a', 'n-b', 'n-c']);
    assert.deepStrictEqual(out.path2.rels, ['rel-001', 'rel-002']);

    // structure edges
    await setCheck('#pathIncludeStructure', true);
    await findPathsAndWait();
    await waitFor("document.querySelectorAll('#pathResults .path-item').length>=3", 5000, 'structure paths');
    out.structList = await ev("return [...document.querySelectorAll('#pathResults .path-item')].map(b=>({idx:Number(b.dataset.pathIndex),hops:Number(b.dataset.hops),text:b.textContent}));");
    const structIdx = out.structList.findIndex((x) => x.text.includes('父子 → 父子'));
    assert.ok(structIdx >= 0, 'structure-only path listed: ' + JSON.stringify(out.structList.map((x) => x.text)));
    await clickSel('#pathResults .path-item[data-path-index="' + structIdx + '"]');
    await sleep(300);
    out.structPath = await pathInfo();
    assert.deepStrictEqual(out.structPath.structs, ['struct:n-b', 'struct:n-c']);
    assert.deepStrictEqual(out.structPath.nodes, ['n-a', 'n-b', 'n-c']);
    await setCheck('#pathIncludeStructure', false);

    // no path
    await setSelect('pathEnd', 'n-e');
    await findPathsAndWait();
    await waitFor("document.querySelector('#pathResults .path-none')", 5000, 'no path notice');
    out.noPath = await pathInfo();
    assert.ok(out.noPath.empty.includes('未找到路径'), out.noPath.empty);
    assert.strictEqual(out.noPath.nodes.length, 0);
    assert.strictEqual(out.noPath.rels.length, 0);

    // filter impact: hide references -> only 2-hop path; hide supports+causes too -> no path
    await setSelect('pathEnd', 'n-c');
    await toggleRelType('references');
    out.filterClearsPath = await ev("return {empty:(document.querySelector('#pathResults .path-empty')||{}).textContent||'', nodes:document.querySelectorAll('.node-card.path-node').length};");
    assert.ok(out.filterClearsPath.empty.includes('关系过滤已变化'), out.filterClearsPath.empty);
    assert.strictEqual(out.filterClearsPath.nodes, 0, 'filter change clears highlight');
    await findPathsAndWait();
    await waitFor("document.querySelectorAll('#pathResults .path-item').length===1", 5000, 'filtered path');
    out.filteredPath = await pathInfo();
    assert.strictEqual(out.filteredPath.items[0].hops, 2);
    assert.deepStrictEqual(out.filteredPath.rels, ['rel-001', 'rel-002']);
    await toggleRelType('supports');
    await toggleRelType('causes');
    await findPathsAndWait();
    await waitFor("document.querySelector('#pathResults .path-none')", 5000, 'filtered no path');
    out.filteredNoPath = await pathInfo();
    assert.ok(out.filteredNoPath.empty.includes('未找到路径'), out.filteredNoPath.empty);

    // ignore filter brings back direct reference path
    await setCheck('#pathIgnoreFilter', true);
    await findPathsAndWait();
    await waitFor("document.querySelectorAll('#pathResults .path-item').length===2", 5000, 'ignore filter paths');
    out.ignoreFilter = await pathInfo();
    assert.strictEqual(out.ignoreFilter.items[0].hops, 1);
    assert.deepStrictEqual(out.ignoreFilter.rels, ['rel-003']);
    await setCheck('#pathIgnoreFilter', false);
    await clickSel('#btnRelFilterDefault');
    await sleep(300);

    // directed vs undirected: C->A
    await setSelect('pathStart', 'n-c');
    await setSelect('pathEnd', 'n-a');
    await findPathsAndWait();
    await waitFor("document.querySelectorAll('#pathResults .path-item').length>0", 5000, 'C->A directed');
    out.directed = await pathInfo();
    assert.strictEqual(out.directed.items[0].hops, 2);
    assert.deepStrictEqual(out.directed.rels, ['rel-004', 'rel-005']);
    await setCheck('#pathDirected', false);
    await findPathsAndWait();
    await waitFor("document.querySelectorAll('#pathResults .path-item').length>0", 5000, 'C->A undirected');
    out.undirected = await pathInfo();
    assert.strictEqual(out.undirected.items[0].hops, 1, 'undirected allows reverse reference edge');
    assert.ok(out.undirected.rels.includes('rel-003'));
    await setCheck('#pathDirected', true);

    // swap / clear / set-from-selection
    await clickSel('#btnSwapPath');
    await sleep(250);
    out.swapped = await ev("return {start:document.getElementById('pathStart').value, end:document.getElementById('pathEnd').value};");
    assert.strictEqual(out.swapped.start, 'n-a');
    assert.strictEqual(out.swapped.end, 'n-c');
    await clickSel('#btnClearPath');
    await sleep(250);
    out.cleared = await ev("return {nodes:document.querySelectorAll('.node-card.path-node').length, empty:(document.querySelector('#pathResults .path-empty')||{}).textContent||'', toast:document.getElementById('toast').textContent};");
    assert.strictEqual(out.cleared.nodes, 0);
    assert.ok(out.cleared.empty.includes('选择起点和终点'));
    assert.ok(out.cleared.toast.includes('已清除'));

    await ev("__v4.selectNode('n-a', false); return true;");
    await sleep(200);
    await clickSel('#btnPathStartSel');
    await ev("__v4.selectNode('n-c', false); return true;");
    await sleep(200);
    await clickSel('#btnPathEndSel');
    await sleep(200);
    out.selEndpoints = await ev("return {start:document.getElementById('pathStart').value, end:document.getElementById('pathEnd').value};");
    assert.strictEqual(out.selEndpoints.start, 'n-a');
    assert.strictEqual(out.selEndpoints.end, 'n-c');
    await findPathsAndWait();
    await waitFor("document.querySelectorAll('#pathResults .path-item').length===2", 5000, 'paths from selected endpoints');
    assert.deepStrictEqual((await pathInfo()).nodes, ['n-a', 'n-c']);

    // 3D path highlight
    await clickSel('#btnView3D');
    await waitFor("__v4.state.viewMode==='3d' && __v4.get3dInfo()", 8000, '3D path view');
    await sleep(700);
    out.path3d = await ev("return {ph:__v4.get3dInfo().pathHighlight, labelsPath:[...document.querySelectorAll('.node-label3d.is-path')].map(e=>e.dataset.nodeId).sort(), labelsDim:document.querySelectorAll('.node-label3d.is-dim').length};");
    assert.strictEqual(out.path3d.ph.active, true);
    assert.deepStrictEqual(out.path3d.ph.relationIds, ['rel-003']);
    assert.ok(out.path3d.ph.nodeIds.includes('n-a') && out.path3d.ph.nodeIds.includes('n-c'));
    assert.ok(out.path3d.labelsPath.length >= 2, '3D labels marked is-path: ' + JSON.stringify(out.path3d.labelsPath));
    await shot('58-path-explore-3d.png');
    await clickSel('#btnView2D');
    await waitFor("__v4.state.viewMode==='2d'", 6000, 'back 2D');
    await sleep(300);
    await clickSel('#btnClearPath');
    await sleep(300);
    await clickSel('#btnView3D');
    await waitFor("__v4.state.viewMode==='3d' && __v4.get3dInfo()", 8000, '3D after clear');
    await sleep(500);
    out.path3dCleared = await ev("return __v4.get3dInfo().pathHighlight;");
    assert.strictEqual(out.path3dCleared.active, false);
    await clickSel('#btnView2D');
    await waitFor("__v4.state.viewMode==='2d'", 6000, 'back 2D final');
    await sleep(250);

    /* ================= 3) OneNote panel (mock) ================= */
    await clickSel('#btnOneNote');
    await waitFor("!document.getElementById('onenoteModal').hidden", 5000, 'OneNote modal open');
    await waitFor("document.getElementById('onenoteStatus').textContent.includes('OneNote 可用')", 8000, 'OneNote available status');
    await waitFor("document.querySelectorAll('#onenoteTree .on-page').length===2", 8000, 'OneNote tree pages');
    out.onenoteOpen = await ev("return {status:document.getElementById('onenoteStatus').textContent, available:document.getElementById('onenoteStatus').dataset.available, notebooks:document.querySelectorAll('#onenoteTree .on-nb-row').length, sections:document.querySelectorAll('#onenoteTree .on-sec-row').length, pages:document.querySelectorAll('#onenoteTree .on-page').length, counts:document.getElementById('onenoteCounts').textContent, recycleShown:document.querySelector('#onenoteTree').textContent.includes('Recycle Bin'), previewText:document.getElementById('onenotePreview').textContent};");
    assert.strictEqual(out.onenoteOpen.available, 'true');
    assert.strictEqual(out.onenoteOpen.notebooks, 1);
    assert.strictEqual(out.onenoteOpen.sections, 1);
    assert.strictEqual(out.onenoteOpen.pages, 2);
    assert.ok(out.onenoteOpen.counts.includes('显示 2 / 共 2 页'), out.onenoteOpen.counts);
    assert.strictEqual(out.onenoteOpen.recycleShown, false, 'recycle bin filtered');
    assert.ok(out.onenoteOpen.previewText.includes('点击目录中的「预览」'));

    // search filter
    await setInput('onenoteSearch', 'Second');
    await waitFor("document.querySelectorAll('#onenoteTree .on-page').length===1", 5000, 'OneNote search filter');
    out.onenoteSearch = await ev("return {page:document.querySelector('#onenoteTree .on-page').dataset.pageId, title:document.querySelector('#onenoteTree .on-page-title').textContent, counts:document.getElementById('onenoteCounts').textContent};");
    assert.strictEqual(out.onenoteSearch.page, 'pg-2');
    assert.ok(out.onenoteSearch.title.includes('Second Page'));
    assert.ok(out.onenoteSearch.counts.includes('显示 1 / 共 2 页'));
    await setInput('onenoteSearch', 'zzz-no-match');
    await waitFor("document.querySelectorAll('#onenoteTree .on-page').length===0 && document.getElementById('onenoteTree').textContent.includes('没有匹配')", 5000, 'OneNote search no match');
    await setInput('onenoteSearch', '');
    await waitFor("document.querySelectorAll('#onenoteTree .on-page').length===2", 5000, 'OneNote search cleared');

    // refresh
    await clickSel('#btnOneNoteRefresh');
    await waitFor("!document.getElementById('btnOneNoteRefresh').disabled && document.querySelectorAll('#onenoteTree .on-page').length===2", 8000, 'OneNote refresh');

    // preview pg-1 (on demand)
    await clickDom('.on-page[data-page-id="pg-1"] button[data-on-action="preview"]');
    await waitFor("document.querySelector('.onenote-preview-title') && document.querySelector('.onenote-preview-title').textContent.includes('Snapshot Page')", 8000, 'OneNote preview');
    out.onenotePreview = await ev("const pv=document.getElementById('onenotePreview'); return {title:pv.querySelector('.onenote-preview-title').textContent, text:pv.querySelector('.onenote-preview-text').textContent, scripts:pv.querySelectorAll('script').length, imgCount:pv.querySelectorAll('img').length, importDisabled:document.getElementById('btnOneNoteImportPreview').disabled, refDisabled:document.getElementById('btnOneNoteRefPreview').disabled, openDisabled:document.getElementById('btnOneNoteOpenPreview').disabled};");
    assert.strictEqual(out.onenotePreview.title, 'Snapshot Page');
    assert.ok(out.onenotePreview.text.includes('Hello OneNote snapshot body.'), out.onenotePreview.text);
    assert.ok(out.onenotePreview.text.includes('Point A'));
    assert.strictEqual(out.onenotePreview.text.indexOf('window.__bad'), -1);
    assert.strictEqual(out.onenotePreview.text.indexOf('evil.test'), -1);
    assert.strictEqual(out.onenotePreview.scripts, 0);
    assert.strictEqual(out.onenotePreview.imgCount, 0);
    assert.strictEqual(out.onenotePreview.importDisabled, false);
    assert.strictEqual(out.onenotePreview.refDisabled, false);
    assert.strictEqual(out.onenotePreview.openDisabled, false);
    await shot('54-onenote-panel.png');

    // open in OneNote (mock; UI navigation only)
    await clickDom('.on-page[data-page-id="pg-1"] button[data-on-action="open"]');
    await waitFor("document.getElementById('toast').textContent.includes('已请求在 OneNote 中打开')", 5000, 'OneNote open toast');

    // import as new node
    const beforeImport = await ev("return {nodes:__v4.state.doc.nodes.length, resources:__v4.state.doc.resources.length, links:__v4.state.doc.nodeResourceLinks.length, history:__v4.state.history.length, hash:null};");
    await clickDom('.on-page[data-page-id="pg-1"] button[data-on-action="import"]');
    await waitFor("__v4.state.doc.nodes.length===6 && !__v4.state.onenote.importing", 8000, 'OneNote import node');
    await sleep(400);
    out.imported = await ev([
      "const d=__v4.state.doc;",
      "const n=d.nodes.find(x=>x.title==='Snapshot Page');",
      "const r=d.resources.find(x=>x.kind==='onenote-page'&&x.locator&&x.locator.pageId==='pg-1');",
      "const l=r?d.nodeResourceLinks.find(x=>x.resourceId===r.id&&x.nodeId===(n&&n.id)):null;",
      "return {node:n?{id:n.id,title:n.title,content:n.content,contentFormat:n.contentFormat,type:n.type,mapParentId:n.mapParentId}:null,",
      " resource:r?{id:r.id,kind:r.kind,storage:r.storage,pageId:r.locator.pageId,sectionId:r.locator.sectionId,notebookId:r.locator.notebookId,imported:r.meta&&r.meta.imported}:null,",
      " link:l?{role:l.role,isPrimary:l.isPrimary}:null, nodes:d.nodes.length, dirty:__v4.state.dirty, selected:__v4.state.selectedId, history:__v4.state.history.length,",
      " parents:d.nodes.filter(x=>['n-a','n-b','n-c','n-d','n-e'].includes(x.id)).map(x=>x.id+':'+(x.mapParentId||'')).join(','),",
      " toast:document.getElementById('toast').textContent, markerImported:!!document.querySelector('.on-page[data-page-id=\"pg-1\"] .on-badge.imported')};"
    ].join('\n'));
    assert.ok(out.imported.node, 'new node created');
    assert.strictEqual(out.imported.node.title, 'Snapshot Page');
    assert.ok(out.imported.node.content.includes('Hello OneNote snapshot body.'));
    assert.strictEqual(out.imported.node.contentFormat, 'plain');
    assert.strictEqual(out.imported.node.type, 'note');
    assert.strictEqual(out.imported.node.mapParentId, null, 'imported node is top-level, no automatic reparent');
    assert.ok(out.imported.resource, 'onenote-page resource created');
    assert.strictEqual(out.imported.resource.kind, 'onenote-page');
    assert.strictEqual(out.imported.resource.storage, 'linked');
    assert.strictEqual(out.imported.resource.pageId, 'pg-1');
    assert.strictEqual(out.imported.resource.sectionId, 'sec-1');
    assert.strictEqual(out.imported.resource.notebookId, 'nb-1');
    assert.strictEqual(out.imported.resource.imported, true);
    assert.strictEqual(out.imported.link.role, 'source');
    assert.strictEqual(out.imported.link.isPrimary, true);
    assert.strictEqual(out.imported.nodes, 6);
    assert.strictEqual(out.imported.dirty, true, 'import is unsaved in-memory change');
    assert.strictEqual(out.imported.selected, out.imported.node.id);
    assert.strictEqual(out.imported.history, beforeImport.history + 1, 'one undo entry');
    assert.strictEqual(out.imported.parents, 'n-a:,n-b:n-a,n-c:n-b,n-d:,n-e:', 'existing parents untouched');
    assert.ok(out.imported.toast.includes('未自动保存') || out.imported.toast.includes('Ctrl+S'));
    assert.strictEqual(out.imported.markerImported, true, 'tree marker shows 已导入');
    assert.strictEqual(sha256File(knowledgePath), seedHash, 'import is not auto-saved');
    await shot('55-onenote-import.png');

    // undo / redo through existing history stack (DOM click while modal open)
    await ev("document.getElementById('btnUndo').click(); return true;");
    await sleep(350);
    out.undoImport = await ev("return {nodes:__v4.state.doc.nodes.length, resources:__v4.state.doc.resources.length};");
    assert.strictEqual(out.undoImport.nodes, 5);
    assert.strictEqual(out.undoImport.resources, beforeImport.resources);
    await ev("document.getElementById('btnRedo').click(); return true;");
    await sleep(350);
    out.redoImport = await ev("return {nodes:__v4.state.doc.nodes.length};");
    assert.strictEqual(out.redoImport.nodes, 6);

    // reference to selected node (n-d) without new node
    await ev("__v4.selectNode('n-d', false); return true;");
    await sleep(300);
    const beforeRef = await ev("return {nodes:__v4.state.doc.nodes.length, resources:__v4.state.doc.resources.length, links:__v4.state.doc.nodeResourceLinks.length};");
    await clickDom('.on-page[data-page-id="pg-2"] button[data-on-action="ref"]');
    await waitFor("const d=__v4.state.doc; const r=d.resources.find(x=>x.kind==='onenote-page'&&x.locator&&x.locator.pageId==='pg-2'); return !!(r && d.nodeResourceLinks.some(l=>l.nodeId==='n-d'&&l.resourceId===r.id));", 6000, 'OneNote reference linked');
    await sleep(350);
    out.referenced = await ev([
      "const d=__v4.state.doc; const r=d.resources.find(x=>x.kind==='onenote-page'&&x.locator&&x.locator.pageId==='pg-2');",
      "const l=d.nodeResourceLinks.find(x=>x.nodeId==='n-d'&&x.resourceId===r.id); const n=d.nodes.find(x=>x.id==='n-d');",
      "return {nodes:d.nodes.length, resources:d.resources.length, links:d.nodeResourceLinks.length, role:l.role, isPrimary:l.isPrimary, storage:r.storage, parent:n.mapParentId, content:n.content, dirty:__v4.state.dirty, marker:!!document.querySelector('.on-page[data-page-id=\"pg-2\"] .on-badge.referenced'), toast:document.getElementById('toast').textContent};"
    ].join('\n'));
    assert.strictEqual(out.referenced.nodes, beforeRef.nodes, 'reference does not create node');
    assert.strictEqual(out.referenced.resources, beforeRef.resources + 1);
    assert.strictEqual(out.referenced.links, beforeRef.links + 1);
    assert.strictEqual(out.referenced.role, 'reference');
    assert.strictEqual(out.referenced.isPrimary, false);
    assert.strictEqual(out.referenced.storage, 'linked');
    assert.strictEqual(out.referenced.parent, null, 'parent unchanged');
    assert.strictEqual(out.referenced.content, 'D node', 'content unchanged');
    assert.strictEqual(out.referenced.dirty, true);
    assert.strictEqual(out.referenced.marker, true, 'tree marker shows 已引用');

    // reference without selection -> prompt, no change
    const beforeNoSel = await ev("return {nodes:__v4.state.doc.nodes.length, links:__v4.state.doc.nodeResourceLinks.length};");
    await ev("__v4.state.selectedId=null; __v4.renderAll(); return true;");
    await sleep(250);
    await clickDom('.on-page[data-page-id="pg-2"] button[data-on-action="ref"]');
    await sleep(350);
    out.refNoSel = await ev("return {toast:document.getElementById('toast').textContent, nodes:__v4.state.doc.nodes.length, links:__v4.state.doc.nodeResourceLinks.length};");
    assert.ok(out.refNoSel.toast.includes('请先'), out.refNoSel.toast);
    assert.strictEqual(out.refNoSel.nodes, beforeNoSel.nodes);
    assert.strictEqual(out.refNoSel.links, beforeNoSel.links);

    await keyPress('Escape', 'Escape', 27, 0);
    await waitFor("document.getElementById('onenoteModal').hidden", 5000, 'OneNote modal closed');

    /* ================= 4) readonly client (?readonly=1) ================= */
    await navigate(BASE + '?readonly=1');
    out.readonlyInit = await ev("return {readonly:__v4.state.readonly, badgeHidden:document.getElementById('readonlyBadge').hidden};");
    assert.strictEqual(out.readonlyInit.readonly, true);
    assert.strictEqual(out.readonlyInit.badgeHidden, false);
    // filter works in readonly
    await toggleRelType('references');
    assert.strictEqual(await relationEdgeCount(), 5);
    await clickSel('#btnRelFilterDefault');
    await sleep(250);
    assert.strictEqual(await relationEdgeCount(), 6);
    // path works in readonly
    await setSelect('pathStart', 'n-a');
    await setSelect('pathEnd', 'n-c');
    await findPathsAndWait();
    await waitFor("document.querySelectorAll('#pathResults .path-item').length===2", 5000, 'readonly paths');
    out.readonlyPath = await ev("return {nodes:document.querySelectorAll('.node-card.path-node').length, dirty:__v4.state.dirty};");
    assert.strictEqual(out.readonlyPath.nodes, 2);
    assert.strictEqual(out.readonlyPath.dirty, false);
    await clickSel('#btnClearPath');
    await sleep(250);
    // OneNote panel in readonly: browse/preview/open allowed; import/ref disabled
    await clickSel('#btnOneNote');
    await waitFor("!document.getElementById('onenoteModal').hidden", 5000, 'ro OneNote open');
    await waitFor("document.querySelectorAll('#onenoteTree .on-page').length===2", 8000, 'ro OneNote tree');
    out.roTree = await ev("return {importDisabled:document.querySelector('.on-page[data-page-id=\"pg-1\"] button[data-on-action=\"import\"]').disabled, refDisabled:document.querySelector('.on-page[data-page-id=\"pg-1\"] button[data-on-action=\"ref\"]').disabled, previewDisabled:document.querySelector('.on-page[data-page-id=\"pg-1\"] button[data-on-action=\"preview\"]').disabled, openDisabled:document.querySelector('.on-page[data-page-id=\"pg-1\"] button[data-on-action=\"open\"]').disabled};");
    assert.strictEqual(out.roTree.importDisabled, true);
    assert.strictEqual(out.roTree.refDisabled, true);
    assert.strictEqual(out.roTree.previewDisabled, false);
    assert.strictEqual(out.roTree.openDisabled, false);
    await clickDom('.on-page[data-page-id="pg-1"] button[data-on-action="preview"]');
    await waitFor("document.querySelector('.onenote-preview-title')", 8000, 'ro OneNote preview');
    out.roPreview = await ev("return {importDisabled:document.getElementById('btnOneNoteImportPreview').disabled, refDisabled:document.getElementById('btnOneNoteRefPreview').disabled, openDisabled:document.getElementById('btnOneNoteOpenPreview').disabled, title:document.querySelector('.onenote-preview-title').textContent};");
    assert.strictEqual(out.roPreview.importDisabled, true);
    assert.strictEqual(out.roPreview.refDisabled, true);
    assert.strictEqual(out.roPreview.openDisabled, false);
    assert.strictEqual(out.roPreview.title, 'Snapshot Page');
    await clickDom('.on-page[data-page-id="pg-1"] button[data-on-action="open"]');
    await waitFor("document.getElementById('toast').textContent.includes('已请求在 OneNote 中打开')", 5000, 'ro open toast');
    await shot('59-readonly-onenote.png');
    await keyPress('Escape', 'Escape', 27, 0);
    await waitFor("document.getElementById('onenoteModal').hidden", 5000, 'ro OneNote closed');
    assert.strictEqual(sha256File(knowledgePath), seedHash, 'readonly client leaves knowledge untouched');

    /* ================= 5) --disable-onenote unavailable state ================= */
    const disPort = await freePort();
    const DIS_BASE = 'http://127.0.0.1:' + disPort + '/';
    disServer = startServer(disPort, dataDir, ['--disable-onenote']);
    const disHealth = await waitHealth(DIS_BASE, 10000);
    assert.strictEqual(disHealth.features.onenote, false);
    await navigate(DIS_BASE);
    await clickSel('#btnOneNote');
    await waitFor("!document.getElementById('onenoteModal').hidden", 5000, 'disabled OneNote open');
    await waitFor("document.getElementById('onenoteStatus').textContent.includes('已禁用')", 8000, 'disabled status');
    out.disabled = await ev("return {status:document.getElementById('onenoteStatus').textContent, available:document.getElementById('onenoteStatus').dataset.available, empty:document.getElementById('onenoteTree').textContent, refreshDisabled:document.getElementById('btnOneNoteRefresh').disabled};");
    assert.strictEqual(out.disabled.available, 'false');
    assert.ok(out.disabled.status.includes('应用其它功能不受影响'), out.disabled.status);
    assert.ok(out.disabled.empty.includes('应用其它功能不受影响'), out.disabled.empty);
    assert.strictEqual(out.disabled.refreshDisabled, false);
    await shot('62-onenote-unavailable.png');
    await keyPress('Escape', 'Escape', 27, 0);
    await waitFor("document.getElementById('onenoteModal').hidden", 5000, 'disabled OneNote closed');

    /* ================= 6) hierarchy error state ================= */
    const failPort = await freePort();
    const FAIL_BASE = 'http://127.0.0.1:' + failPort + '/';
    failServer = startServer(failPort, dataDir, ['--onenote-mock', failFixturePath]);
    await waitHealth(FAIL_BASE, 10000);
    await navigate(FAIL_BASE);
    await clickSel('#btnOneNote');
    await waitFor("!document.getElementById('onenoteModal').hidden", 5000, 'fail OneNote open');
    await waitFor("document.querySelector('#onenoteTree .onenote-empty.path-error')", 8000, 'fail hierarchy error');
    out.failState = await ev("return {status:document.getElementById('onenoteStatus').textContent, err:document.querySelector('#onenoteTree .onenote-empty.path-error').textContent};");
    assert.ok(out.failState.status.includes('OneNote 可用'));
    assert.ok(out.failState.err.includes('mock hierarchy failure'), out.failState.err);
    await keyPress('Escape', 'Escape', 27, 0);
    await waitFor("document.getElementById('onenoteModal').hidden", 5000, 'fail OneNote closed');

    /* ================= 7) offline + isolation + cleanup checks ================= */
    const allowed = [BASE, DIS_BASE, FAIL_BASE];
    const external = networkUrls.filter((u) => {
      if (!u || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('about:')) return false;
      return !allowed.some((b) => u.startsWith(b));
    });
    assert.deepStrictEqual(external, [], 'no external network requests: ' + JSON.stringify(external.slice(0, 5)));
    out.network = {
      total: networkUrls.length,
      onenote: networkUrls.filter((u) => u.indexOf('/api/onenote/') >= 0).length,
      pathUtils: networkUrls.some((u) => u.endsWith('/path-utils.js')),
      external: external.length
    };
    assert.ok(out.network.pathUtils, 'path-utils.js loaded locally');
    assert.ok(out.network.onenote >= 6, 'OneNote APIs called only after opening panel');
    const realAfter = snapshotRealData();
    assert.deepStrictEqual(realAfter, realBefore, 'real data/v4 and old v3 untouched');
    out.realDataIsolation = { v4Files: realBefore.v4 ? Object.keys(realBefore.v4).length : 0, v3Hash: realBefore.v3 ? realBefore.v3.hash.slice(0, 16) : null, unchanged: true };
    out.errors = errors;
    assert.strictEqual(errors.length, 0, 'console/runtime errors: ' + JSON.stringify(errors));
    console.log(JSON.stringify(out, null, 2));
    console.log('v4 phase5c browser smoke OK');
  } finally {
    try { if (ws) ws.close(); } catch (e) { /* ignore */ }
    try { if (edge) edge.kill(); } catch (e) { /* ignore */ }
    await stopServer(failServer);
    await stopServer(disServer);
    await stopServer(server);
    await sleep(800);
    for (let i = 0; i < 25; i += 1) {
      try {
        if (!fs.existsSync(tmpRoot)) break;
        fs.rmSync(tmpRoot, { recursive: true, force: true });
        if (!fs.existsSync(tmpRoot)) break;
      } catch (e) { /* Edge may still release the profile; retry */ }
      await sleep(400);
    }
  }
})().catch((e) => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
