/*
 * v4 Phase 5D — headless Edge browser smoke:
 *   - Processes: 2D cards/derived edges, create/edit modal (ports/roles/type/status/evidence),
 *     validation, drag -> layouts[0].processes, undo/redo, delete, node deletion cleanup,
 *     readonly mode; 3D markers/links/layer toggle/selection/no-anchor panel; edit tools ignore processes
 *   - relation filter / path isolation from process derived edges
 *   - 500-node synthetic graph: 2D first interactive, selection, filter, path, 3D first frame, orbit, 3D filter
 *   - 1000-node stress: opens in compact performance mode without crash/blank/data loss
 *   - screenshots 63..70; temp data dirs + random ports + temp Edge profile
 * Never touches real data/v4, old v3, the user's 48830 service, real OneNote or real PDFs.
 * Usage: node tests/phase5d-smoke.js [edgePath]
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const Model = require('../web/model.js');
const { makeSyntheticDoc } = require('./phase5d-fixture.js');

const ROOT = path.join(__dirname, '..');
const SHOTS = path.join(ROOT, 'screenshots');
const REAL_DATA = path.join(ROOT, '..', 'data', 'v4');
const V3_DATA = path.join(ROOT, '..', 'data', 'knowledge.json');
const EDGE = process.argv[2] || process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v4-phase5d-smoke-'));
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

(async function main() {
  const servers = [];
  let edge = null;
  let ws = null;
  const errors = [];
  const networkUrls = [];
  const realBefore = snapshotRealData();
  const out = {};
  try {
    /* ---------- small seed doc ---------- */
    const T = 1766707200000;
    let doc = Model.createEmptyKnowledge(T);
    const addNode = (input) => { const r = Model.addNode(doc, input, T + 1); assert.strictEqual(r.ok, true, 'addNode ' + input.id + ': ' + (r.error || '')); doc = r.doc; };
    const addRel = (input) => { const r = Model.addRelation(doc, input, T + 2); assert.strictEqual(r.ok, true, 'addRelation: ' + (r.error || '')); doc = r.doc; };
    addNode({ id: 'n-a', title: '前提 A', type: 'concept', content: 'A node' });
    addNode({ id: 'n-b', title: '前提 B', type: 'note', content: 'B node', mapParentId: 'n-a' });
    addNode({ id: 'n-c', title: '结论 C', type: 'theory', content: 'C node', mapParentId: 'n-b' });
    addNode({ id: 'n-d', title: '样本 D', type: 'question', content: 'D node' });
    addNode({ id: 'n-e', title: '结果 E', type: 'note', content: 'E node' });
    addNode({ id: 'n-f', title: '对照 F', type: 'source', content: 'F node' });
    addNode({ id: 'n-g', title: '未放置 G', type: 'task', content: 'G node' });
    const pos2d = { 'n-a': [80, 120], 'n-b': [330, 120], 'n-c': [580, 340], 'n-d': [80, 380], 'n-e': [330, 400], 'n-f': [580, 120], 'n-g': [830, 240] };
    Object.keys(pos2d).forEach((id) => { const r = Model.setNodePosition(doc, id, pos2d[id][0], pos2d[id][1]); assert.strictEqual(r.ok, true); doc = r.doc; });
    addRel({ from: 'n-a', to: 'n-b', type: 'supports', label: '支撑' });
    addRel({ from: 'n-b', to: 'n-c', type: 'causes', label: '导致' });
    addRel({ from: 'n-a', to: 'n-c', type: 'references', label: '引用' });
    addRel({ from: 'n-c', to: 'n-d', type: 'depends_on', label: '依赖' });
    const pos3d = { 'n-a': [0, 0, 0], 'n-b': [2, 0, 0], 'n-c': [4, 0, 1], 'n-d': [0, 3, 0], 'n-e': [2, 3, 0], 'n-f': [-3, 0, 0] };
    Object.keys(pos3d).forEach((id) => { const r = Model.setSpatialPosition(doc, id, { x: pos3d[id][0], y: pos3d[id][1], z: pos3d[id][2] }, {}, T + 3); assert.strictEqual(r.ok, true); doc = r.doc; });
    let r = Model.addProcess(doc, { id: 'proc-001', name: '推导：A+B → C', type: 'deduction', status: 'active', inputs: [{ nodeId: 'n-a', role: '前提' }, { nodeId: 'n-b', role: '前提' }], outputs: [{ nodeId: 'n-c', role: '结论' }], note: '经典推导', evidence: ['观察 1'] }, T + 4);
    assert.strictEqual(r.ok, true, r.error); doc = r.doc;
    r = Model.addProcess(doc, { id: 'proc-002', name: '实验：未放置样本', type: 'experiment', status: 'draft', inputs: [{ nodeId: 'n-g', role: '样本' }], outputs: [], note: '仅未放置节点' }, T + 4);
    assert.strictEqual(r.ok, true, r.error); doc = r.doc;
    r = Model.addProcess(doc, { id: 'proc-003', name: '空端口过程', type: 'other', status: 'archived', inputs: [{ nodeId: 'n-d' }], outputs: [] }, T + 4);
    assert.strictEqual(r.ok, true, r.error); doc = r.doc;
    r = Model.updateProcess(doc, 'proc-003', { inputs: [], outputs: [] }, T + 5);
    assert.strictEqual(r.ok, true, r.error); doc = r.doc;
    assert.strictEqual(Model.validateKnowledge(doc).ok, true, 'seed valid: ' + JSON.stringify(Model.validateKnowledge(doc).errors));
    assert.strictEqual(doc.processes.length, 3);
    assert.strictEqual(doc.relations.length, 4);

    /* ---------- server 1: small doc ---------- */
    const dir1 = path.join(tmpRoot, 'data1');
    fs.mkdirSync(dir1, { recursive: true });
    const port1 = await freePort();
    const cdpPort = await freePort();
    const BASE1 = 'http://127.0.0.1:' + port1 + '/';
    const s1 = startServer(port1, dir1); servers.push(s1);
    await waitHealth(BASE1, 10000);
    await seedDoc(BASE1, doc);
    const kp1 = path.join(dir1, 'knowledge.json');
    const hash1 = sha256File(kp1);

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
      await waitFor('window.__v4 && window.__v4.state.ready', 20000, 'page ready');
      await sleep(350);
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
      await sleep(200);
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
      await sleep(220);
    }
    async function setSelect(id, value) {
      await ev("const el=document.getElementById(" + JSON.stringify(id) + "); el.value=" + JSON.stringify(value) + "; el.dispatchEvent(new Event('change',{bubbles:true})); return el.value;");
      await sleep(160);
    }
    async function setInput(id, value) {
      await ev("const el=document.getElementById(" + JSON.stringify(id) + "); el.value=" + JSON.stringify(value) + "; el.dispatchEvent(new Event('input',{bubbles:true})); return el.value;");
      await sleep(160);
    }
    async function setCheck(selector, checked) {
      await ev("const el=document.querySelector(" + JSON.stringify(selector) + "); if(!el) return false; if(el.checked !== " + (checked ? 'true' : 'false') + ") el.click(); return el.checked;");
      await sleep(260);
    }
    async function dragBy(selector, dx, dy) {
      const p = await ev("const el=document.querySelector(" + JSON.stringify(selector) + "); if(!el) return null; el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2};");
      if (!p) throw new Error('drag target missing: ' + selector);
      await mouseMove(p.x, p.y, 0, 0);
      await sleep(60);
      await mouseDown(p.x, p.y, 0);
      await sleep(70);
      const steps = 6;
      for (let i = 1; i <= steps; i += 1) {
        await mouseMove(p.x + (dx * i) / steps, p.y + (dy * i) / steps, 1, 0);
        await sleep(35);
      }
      await mouseUp(p.x + dx, p.y + dy, 0);
      await sleep(280);
    }
    async function procState() {
      return ev([
        "const cards=[...document.querySelectorAll('.process-card')];",
        "const edges=[...document.querySelectorAll('#edges path.process-edge')];",
        "return {",
        " cards: cards.length, cardsSel: cards.filter(c=>c.classList.contains('selected')).map(c=>c.dataset.id),",
        " edges: edges.length, edgesIn: edges.filter(e=>e.dataset.procEdge==='in').length, edgesOut: edges.filter(e=>e.dataset.procEdge==='out').length,",
        " edgesSel: edges.filter(e=>e.classList.contains('selected')).length,",
        " procCount: __v4.state.doc.processes.length, relCount: __v4.state.doc.relations.length,",
        " relPaths: document.querySelectorAll('#edges path[data-rel-id]').length,",
        " portCards: document.querySelectorAll('.node-card.process-port').length,",
        " selectedId: __v4.state.selectedId, procSelected: __v4.state.processes.selectedId,",
        " detailHidden: document.getElementById('procDetail').hidden, detailText: document.getElementById('procDetail').textContent,",
        " listItems: document.querySelectorAll('#procList .proc-item').length,",
        " layoutProcesses: JSON.stringify(((__v4.state.doc.layouts[0]||{}).processes)||{}),",
        " dirty: __v4.state.dirty, history: __v4.state.history.length, future: __v4.state.future.length,",
        " modalHidden: document.getElementById('processModal').hidden,",
        " errors: document.getElementById('procFormErrors').hidden ? '' : document.getElementById('procFormErrors').textContent",
        "};"
      ].join('\n'));
    }

    /* ================= 1) initial 2D ================= */
    await navigate(BASE1);
    out.initial = await ev("return {title:document.title, brand:document.querySelector('.brand-ver').textContent, perfBadge:document.getElementById('perfBadge').textContent, perfHidden:document.getElementById('perfBadge').hidden, perfMode:__v4.state.perf.effective, readonly:__v4.state.readonly, btnNewDisabled:document.getElementById('btnProcNew').disabled};");
    assert.ok(out.initial.title.includes('Phase 3+4+5A+5B+5C+5D'), out.initial.title);
    assert.ok(out.initial.brand.includes('5D'));
    assert.strictEqual(out.initial.perfMode, 'full');
    assert.strictEqual(out.initial.perfHidden, false);
    assert.strictEqual(out.initial.readonly, false);
    assert.strictEqual(out.initial.btnNewDisabled, false);
    out.initProc = await procState();
    assert.strictEqual(out.initProc.cards, 3, '3 seeded process cards');
    assert.strictEqual(out.initProc.listItems, 3, '3 process list items');
    assert.strictEqual(out.initProc.edges, 4, 'derived edges: proc-001 3 + proc-002 1 (empty proc-003 none)');
    assert.strictEqual(out.initProc.edgesIn, 3);
    assert.strictEqual(out.initProc.edgesOut, 1);
    assert.strictEqual(out.initProc.relPaths, 4, 'logical relation paths unchanged');
    assert.strictEqual(out.initProc.relCount, 4, 'no relations auto-created');
    assert.strictEqual(out.initProc.dirty, false);
    assert.ok(out.initProc.detailHidden, 'no process detail before selection');
    await shot('63-process-2d.png');

    /* ================= 2) select node then process; jump to port ================= */
    await clickSel('.node-card[data-id="n-d"]');
    await clickSel('.process-card[data-id="proc-001"]');
    out.selectProc = await procState();
    assert.strictEqual(out.selectProc.procSelected, 'proc-001');
    assert.strictEqual(out.selectProc.selectedId, 'n-d', 'selecting a process does not change node selection');
    assert.deepStrictEqual(out.selectProc.cardsSel, ['proc-001']);
    assert.strictEqual(out.selectProc.portCards, 3, '3 port nodes highlighted');
    assert.strictEqual(out.selectProc.edgesSel, 3, '3 derived edges highlighted');
    assert.strictEqual(out.selectProc.detailHidden, false);
    assert.ok(out.selectProc.detailText.includes('推导：A+B → C'));
    assert.ok(out.selectProc.detailText.includes('前提'));
    assert.strictEqual(out.selectProc.dirty, false, 'selection never dirties');
    await shot('63b-process-2d-selected.png');
    await clickDom('#procDetail [data-proc-jump-node="n-c"]');
    out.jump = await ev("return {selected:__v4.state.selectedId, procSelected:__v4.state.processes.selectedId};");
    assert.strictEqual(out.jump.selected, 'n-c');
    assert.strictEqual(out.jump.procSelected, 'proc-001', 'jumping to port keeps process selected');

    /* ================= 3) relation filter / path do not affect derived process edges ================= */
    await clickDom('#btnRelFilterNone');
    out.filterNone = await procState();
    assert.strictEqual(out.filterNone.relPaths, 0, 'all logical relations hidden');
    assert.strictEqual(out.filterNone.edges, 4, 'process derived edges unaffected by relation filter');
    assert.strictEqual(out.filterNone.cards, 3);
    assert.strictEqual(out.filterNone.dirty, false);
    await clickDom('#btnRelFilterDefault');
    out.filterDefault = await procState();
    assert.strictEqual(out.filterDefault.relPaths, 4);
    // path search uses logical relations/structure only
    await setSelect('pathStart', 'n-a');
    await setSelect('pathEnd', 'n-c');
    await clickDom('#btnFindPaths');
    await waitFor("!__v4.state.pathExplore.loading", 6000, 'path search');
    await sleep(250);
    out.path = await ev("return {items:document.querySelectorAll('#pathResults .path-item').length, pathRels:[...document.querySelectorAll('#edges path.path-edge')].map(p=>p.dataset.relId), procEdges:document.querySelectorAll('#edges path.process-edge').length, procSelected:__v4.state.processes.selectedId, dirty:__v4.state.dirty};");
    assert.ok(out.path.items >= 1, 'path found via logical relations');
    assert.ok(out.path.pathRels.every((id) => id.indexOf('rel-') === 0), 'path edges are logical relations only');
    assert.strictEqual(out.path.procEdges, 4, 'process edges remain visible with path highlight');
    assert.strictEqual(out.path.dirty, false);

    /* ================= 4) create process modal + validation ================= */
    await clickSel('#btnProcNew');
    await waitFor("!document.getElementById('processModal').hidden", 4000, 'new process modal open');
    await setInput('procName', '实验：D → E');
    await setSelect('procType', 'experiment');
    await setSelect('procStatus', 'active');
    await setInput('procNote', '对照实验');
    await setInput('procEvidence', '样本记录\n{"ref":"lab-1"}');
    await setSelect('procNodeSelect', 'n-d');
    await setInput('procRoleInput', '样本');
    await clickDom('#btnProcAddInput');
    await setSelect('procNodeSelect', 'n-e');
    await setInput('procRoleInput', '结果');
    await clickDom('#btnProcAddOutput');
    out.modalFill = await ev("return {inRows:document.querySelectorAll('#procInputsList .proc-port-row').length, outRows:document.querySelectorAll('#procOutputsList .proc-port-row').length, inCount:document.getElementById('procInputCount').textContent, outCount:document.getElementById('procOutputCount').textContent};");
    assert.strictEqual(out.modalFill.inRows, 1);
    assert.strictEqual(out.modalFill.outRows, 1);
    await shot('64-process-modal.png');
    await clickDom('#btnProcSave');
    await waitFor("document.getElementById('processModal').hidden", 4000, 'modal closed after save');
    out.afterCreate = await procState();
    assert.strictEqual(out.afterCreate.procCount, 4);
    assert.strictEqual(out.afterCreate.cards, 4);
    assert.strictEqual(out.afterCreate.edges, 6, 'new process adds 2 derived edges');
    assert.strictEqual(out.afterCreate.relCount, 4, 'no relations created');
    assert.strictEqual(out.afterCreate.procSelected, 'proc-004');
    assert.strictEqual(out.afterCreate.dirty, true);
    assert.strictEqual(out.afterCreate.history, 1);
    out.created = await ev("const p=__v4.state.doc.processes.find(x=>x.id==='proc-004'); return {p, layoutNodes:JSON.stringify(__v4.state.doc.layouts[0].nodes), layoutProc:JSON.stringify(__v4.state.doc.layouts[0].processes||{}), maps:JSON.stringify(__v4.state.doc.spatialMaps), nodes:__v4.state.doc.nodes.length, nodeParents:__v4.state.doc.nodes.map(n=>n.mapParentId)};");
    assert.strictEqual(out.created.p.name, '实验：D → E');
    assert.strictEqual(out.created.p.type, 'experiment');
    assert.strictEqual(out.created.p.status, 'active');
    assert.strictEqual(out.created.p.note, '对照实验');
    assert.deepStrictEqual(out.created.p.inputs, [{ nodeId: 'n-d', role: '样本' }]);
    assert.deepStrictEqual(out.created.p.outputs, [{ nodeId: 'n-e', role: '结果' }]);
    assert.deepStrictEqual(out.created.p.evidence, ['样本记录', { ref: 'lab-1' }]);
    assert.strictEqual(out.created.p.createdAt, out.created.p.updatedAt);
    assert.deepStrictEqual(out.created.nodeParents, [null, 'n-a', 'n-b', null, null, null, null], 'mapParentId untouched');
    assert.strictEqual(out.created.layoutNodes, JSON.stringify(doc.layouts[0].nodes), '2D node layout untouched');
    assert.strictEqual(out.created.maps, JSON.stringify(doc.spatialMaps), '3D positions untouched');
    assert.strictEqual(sha256File(kp1), hash1, 'no autosave to knowledge file before Ctrl+S');

    // validation error stays in modal, cancel writes nothing
    await clickSel('#btnProcNew');
    await waitFor("!document.getElementById('processModal').hidden", 4000, 'modal open for validation');
    await setInput('procName', '');
    await clickDom('#btnProcSave');
    out.validation = await ev("return {modalHidden:document.getElementById('processModal').hidden, errs:document.getElementById('procFormErrors').hidden ? '' : document.getElementById('procFormErrors').textContent, procCount:__v4.state.doc.processes.length, history:__v4.state.history.length};");
    assert.strictEqual(out.validation.modalHidden, false, 'modal stays open on validation error');
    assert.ok(out.validation.errs.includes('name'), 'readable name error: ' + out.validation.errs);
    assert.strictEqual(out.validation.procCount, 4);
    assert.strictEqual(out.validation.history, 1, 'failed save does not push history');
    await clickDom('#processModal .modal-close');
    await waitFor("document.getElementById('processModal').hidden", 3000, 'modal cancelled');
    out.afterCancel = await procState();
    assert.strictEqual(out.afterCancel.procCount, 4);
    assert.strictEqual(out.afterCancel.history, 1);

    /* ================= 5) edit modal: rename/status/swap/add input ================= */
    await clickDom('#procList .proc-item[data-proc-id="proc-004"]');
    await clickSel('#btnProcEdit');
    await waitFor("!document.getElementById('processModal').hidden", 4000, 'edit modal open');
    out.editOpen = await ev("return {name:document.getElementById('procName').value, type:document.getElementById('procType').value, status:document.getElementById('procStatus').value, inRows:document.querySelectorAll('#procInputsList .proc-port-row').length, outRows:document.querySelectorAll('#procOutputsList .proc-port-row').length, delHidden:document.getElementById('btnProcDeleteInModal').hidden};");
    assert.strictEqual(out.editOpen.name, '实验：D → E');
    assert.strictEqual(out.editOpen.type, 'experiment');
    assert.strictEqual(out.editOpen.status, 'active');
    assert.strictEqual(out.editOpen.delHidden, false);
    await setInput('procName', '实验：D → E（修订）');
    await setSelect('procStatus', 'supported');
    await clickDom('#procInputsList .proc-port-row [data-proc-port-action="swap"]');
    out.afterSwap = await ev("return {inRows:document.querySelectorAll('#procInputsList .proc-port-row').length, outRows:document.querySelectorAll('#procOutputsList .proc-port-row').length};");
    assert.strictEqual(out.afterSwap.inRows, 0, 'swapped input to outputs');
    assert.strictEqual(out.afterSwap.outRows, 2);
    await setSelect('procNodeSelect', 'n-f');
    await setInput('procRoleInput', '对照');
    await clickDom('#btnProcAddInput');
    await clickDom('#btnProcSave');
    await waitFor("document.getElementById('processModal').hidden", 4000, 'edit modal closed');
    out.edited = await ev("const p=__v4.state.doc.processes.find(x=>x.id==='proc-004'); return {p, history:__v4.state.history.length, relCount:__v4.state.doc.relations.length, selectedId:__v4.state.selectedId, procSelected:__v4.state.processes.selectedId};");
    assert.strictEqual(out.edited.p.name, '实验：D → E（修订）');
    assert.strictEqual(out.edited.p.status, 'supported');
    assert.deepStrictEqual(out.edited.p.inputs, [{ nodeId: 'n-f', role: '对照' }]);
    assert.deepStrictEqual(out.edited.p.outputs, [{ nodeId: 'n-e', role: '结果' }, { nodeId: 'n-d', role: '样本' }]);
    assert.ok(out.edited.p.updatedAt > out.edited.p.createdAt);
    assert.strictEqual(out.edited.history, 2);
    assert.strictEqual(out.edited.relCount, 4);
    assert.strictEqual(out.edited.procSelected, 'proc-004');
    out.afterEdit = await procState();
    assert.strictEqual(out.afterEdit.edges, 7, 'proc-004 now has 3 derived edges (1 in + 2 out)');

    /* ================= 6) drag process card -> layouts[0].processes, undo/redo ================= */
    await dragBy('.process-card[data-id="proc-004"]', 90, 55);
    out.afterDrag = await ev("const p=(__v4.state.doc.layouts[0].processes||{})['proc-004']; return {p, layoutNodes:JSON.stringify(__v4.state.doc.layouts[0].nodes), maps:JSON.stringify(__v4.state.doc.spatialMaps), history:__v4.state.history.length, dirty:__v4.state.dirty, nodeCount:__v4.state.doc.nodes.length, relCount:__v4.state.doc.relations.length};");
    assert.ok(out.afterDrag.p && typeof out.afterDrag.p.x === 'number' && typeof out.afterDrag.p.y === 'number', 'dragged position written: ' + JSON.stringify(out.afterDrag.p));
    assert.strictEqual(out.afterDrag.layoutNodes, JSON.stringify(doc.layouts[0].nodes), 'node layout untouched by process drag');
    assert.strictEqual(out.afterDrag.maps, JSON.stringify(doc.spatialMaps), '3D positions untouched by process drag');
    assert.strictEqual(out.afterDrag.history, 3, 'one undo entry per drag');
    await ev("__v4.undo(); return true;");
    await sleep(250);
    out.afterUndo = await ev("const p=(__v4.state.doc.layouts[0].processes||{})['proc-004']; return {p: p||null, history:__v4.state.history.length, future:__v4.state.future.length, cards:document.querySelectorAll('.process-card').length};");
    assert.strictEqual(out.afterUndo.p, null, 'undo removes process position');
    assert.strictEqual(out.afterUndo.history, 2);
    assert.strictEqual(out.afterUndo.future, 1);
    await ev("__v4.redo(); return true;");
    await sleep(250);
    out.afterRedo = await ev("const p=(__v4.state.doc.layouts[0].processes||{})['proc-004']; return {p: p||null, history:__v4.state.history.length};");
    assert.ok(out.afterRedo.p && out.afterRedo.p.x === out.afterDrag.p.x && out.afterRedo.p.y === out.afterDrag.p.y, 'redo restores process position');
    assert.strictEqual(out.afterRedo.history, 3);

    /* ================= 7) delete process (confirm) + undo restores position ================= */
    await clickDom('#procList .proc-item[data-proc-id="proc-004"]');
    await clickSel('#btnProcDelete');
    await waitFor("!document.getElementById('confirmModal').hidden", 3000, 'confirm modal for process delete');
    await clickDom('#btnConfirmOk');
    await waitFor("document.getElementById('confirmModal').hidden", 3000, 'confirm closed');
    await sleep(220);
    out.afterDelete = await procState();
    assert.strictEqual(out.afterDelete.procCount, 3);
    assert.strictEqual(out.afterDelete.cards, 3);
    assert.strictEqual(out.afterDelete.edges, 4);
    assert.strictEqual(out.afterDelete.relCount, 4);
    assert.strictEqual(out.afterDelete.procSelected, null);
    assert.strictEqual(JSON.parse(out.afterDelete.layoutProcesses)['proc-004'], undefined, 'delete cleans layout.processes');
    await ev("__v4.undo(); return true;");
    await sleep(280);
    out.afterDeleteUndo = await ev("const p=__v4.state.doc.processes.find(x=>x.id==='proc-004'); const pos=(__v4.state.doc.layouts[0].processes||{})['proc-004']; return {hasProc:!!p, pos:pos||null, cards:document.querySelectorAll('.process-card').length, edges:document.querySelectorAll('#edges path.process-edge').length};");
    assert.strictEqual(out.afterDeleteUndo.hasProc, true, 'undo restores process');
    assert.ok(out.afterDeleteUndo.pos && out.afterDeleteUndo.pos.x === out.afterDrag.p.x, 'undo restores process 2D position');
    assert.strictEqual(out.afterDeleteUndo.cards, 4);
    assert.strictEqual(out.afterDeleteUndo.edges, 7);

    /* ================= 8) delete node cleans process ports; undo restores ================= */
    await ev("__v4.selectNode('n-b', false); return true;");
    await sleep(200);
    await clickSel('#btnDeleteNode');
    await waitFor("!document.getElementById('confirmModal').hidden", 3000, 'confirm node delete');
    await clickDom('#btnConfirmOk');
    await waitFor("document.getElementById('confirmModal').hidden", 3000, 'confirm closed 2');
    await sleep(250);
    out.nodeDelete = await ev("const p=__v4.state.doc.processes.find(x=>x.id==='proc-001'); return {inputs:p.inputs, outputs:p.outputs, procCount:__v4.state.doc.processes.length, nodes:__v4.state.doc.nodes.length, rels:__v4.state.doc.relations.length, cards:document.querySelectorAll('.process-card').length, edges:document.querySelectorAll('#edges path.process-edge').length};");
    assert.deepStrictEqual(out.nodeDelete.inputs, [{ nodeId: 'n-a', role: '前提' }], 'deleted node removed from process inputs');
    assert.deepStrictEqual(out.nodeDelete.outputs, [{ nodeId: 'n-c', role: '结论' }], 'outputs kept');
    assert.strictEqual(out.nodeDelete.procCount, 4, 'empty/partial processes kept, not auto-deleted');
    assert.strictEqual(out.nodeDelete.nodes, 6);
    assert.strictEqual(out.nodeDelete.edges, 6, 'one derived edge removed with node');
    await ev("__v4.undo(); return true;");
    await sleep(280);
    out.nodeDeleteUndo = await ev("const p=__v4.state.doc.processes.find(x=>x.id==='proc-001'); return {inputs:p.inputs, nodes:__v4.state.doc.nodes.length, edges:document.querySelectorAll('#edges path.process-edge').length};");
    assert.deepStrictEqual(out.nodeDeleteUndo.inputs, [{ nodeId: 'n-a', role: '前提' }, { nodeId: 'n-b', role: '前提' }], 'undo restores port');
    assert.strictEqual(out.nodeDeleteUndo.nodes, 7);
    assert.strictEqual(out.nodeDeleteUndo.edges, 7);

    /* ================= 9) 3D processes ================= */
    await ev("__v4.selectNode('n-a', false); return true;");
    await clickSel('#btnView3D');
    await waitFor("__v4.state.viewMode==='3d' && __v4.get3dInfo() && __v4.get3dInfo().active", 12000, '3D active');
    await waitFor("document.querySelectorAll('.process-label3d').length===2", 6000, '3D process labels');
    await sleep(450);
    out.info3d = await ev("return {info:__v4.get3dInfo(), labels:document.querySelectorAll('.process-label3d').length, nodeLabels:document.querySelectorAll('.node-label3d').length, selectedId:__v4.state.selectedId, procSelected:__v4.state.processes.selectedId};");
    assert.strictEqual(out.info3d.info.nodeCount, 6, '6 placed nodes');
    assert.strictEqual(out.info3d.info.relationCount, 4);
    assert.strictEqual(out.info3d.info.processMarkerCount, 2, 'proc-001 and restored proc-004 have placed visible ports');
    assert.strictEqual(out.info3d.info.processLinkCount, 6, '3 + 3 derived 3D links');
    assert.strictEqual(out.info3d.info.processLabelCount, 2);
    assert.strictEqual(out.info3d.info.processAnchoredCount, 2);
    assert.deepStrictEqual(out.info3d.info.processUnanchoredIds.slice().sort(), ['proc-002', 'proc-003']);
    assert.strictEqual(out.info3d.labels, 2);
    assert.strictEqual(out.info3d.info.perfMode, 'full');
    await shot('65-process-3d.png');
    // click marker (raycast) -> process selected, node selection preserved.
    // Hide DOM labels first so the marker itself is clicked (labels overlay the canvas).
    await setCheck('#sp3Labels', false);
    const p3 = await ev("return __v4.getProcessScreenPosition('proc-004');");
    assert.ok(p3 && p3.clientX != null, 'process screen position available');
    await clickAt(p3.clientX, p3.clientY);
    await sleep(250);
    out.pick3d = await ev("const el=document.elementFromPoint(" + p3.clientX + "," + p3.clientY + "); return {procSelected:__v4.state.processes.selectedId, selectedId:__v4.state.selectedId, info:__v4.get3dInfo(), selLabels:document.querySelectorAll('.process-label3d.is-selected').length, portNodeLabels:document.querySelectorAll('.node-label3d.is-process-port').length, elAt: el ? (el.id || el.className) : null};");
    assert.strictEqual(out.pick3d.procSelected, 'proc-004', 'raycast picks process marker: ' + JSON.stringify({ p3, selectedId: out.pick3d.selectedId, elAt: out.pick3d.elAt, cam: out.info3d.info.camera }));
    assert.strictEqual(out.pick3d.selectedId, 'n-a', 'node selection preserved');
    assert.strictEqual(out.pick3d.selLabels, 1);
    assert.ok(out.pick3d.portNodeLabels >= 1, 'port node labels highlighted');
    await setCheck('#sp3Labels', true);
    // label click selects proc-001 (and highlights its 3 ports)
    await clickDom('.process-label3d[data-process-id="proc-001"]');
    out.labelPick = await ev("return {procSelected:__v4.state.processes.selectedId, selLabels:document.querySelectorAll('.process-label3d.is-selected').length, portNodeLabels:document.querySelectorAll('.node-label3d.is-process-port').length, selTitle:(document.querySelector('.process-label3d.is-selected')||{}).textContent||''};");
    assert.strictEqual(out.labelPick.procSelected, 'proc-001');
    assert.strictEqual(out.labelPick.selLabels, 1);
    assert.strictEqual(out.labelPick.portNodeLabels, 3, 'proc-001 three port node labels highlighted');
    await shot('66-process-3d-selected.png');
    // unanchored process detail hint (select via sidebar list in 3D)
    await clickDom('#procList .proc-item[data-proc-id="proc-002"]');
    out.unanchored = await ev("return {detail:document.getElementById('procDetail').textContent, procSelected:__v4.state.processes.selectedId, markers:__v4.get3dInfo().processMarkerCount};");
    assert.ok(out.unanchored.detail.includes('无 3D 锚点'), 'panel explains no 3D anchor: ' + out.unanchored.detail.slice(0, 200));
    assert.strictEqual(out.unanchored.markers, 2, 'no marker for unanchored process');
    // layer toggle
    await setCheck('#sp3ShowProcesses', false);
    out.layerOff = await ev("return {info:__v4.get3dInfo(), labels:document.querySelectorAll('.process-label3d').length};");
    assert.strictEqual(out.layerOff.info.processMarkerCount, 0);
    assert.strictEqual(out.layerOff.info.processLinkCount, 0);
    assert.strictEqual(out.layerOff.labels, 0);
    await setCheck('#sp3ShowProcesses', true);
    out.layerOn = await ev("return {info:__v4.get3dInfo(), labels:document.querySelectorAll('.process-label3d').length};");
    assert.strictEqual(out.layerOn.info.processMarkerCount, 2);
    assert.strictEqual(out.layerOn.labels, 2);
    // 3D edit tool must not drag process marker or write positions
    await setCheck('#sp3Labels', false);
    await ev("__v4.setEditTool('move-node'); return true;");
    await sleep(250);
    const beforeEdit = await ev("return JSON.stringify(__v4.state.doc.spatialMaps);");
    const p3b = await ev("return __v4.getProcessScreenPosition('proc-004');");
    await mouseMove(p3b.clientX, p3b.clientY, 0, 0);
    await mouseDown(p3b.clientX, p3b.clientY, 0);
    await sleep(60);
    for (let i = 1; i <= 5; i += 1) { await mouseMove(p3b.clientX + i * 12, p3b.clientY + i * 8, 1, 0); await sleep(35); }
    await mouseUp(p3b.clientX + 60, p3b.clientY + 40, 0);
    await sleep(300);
    out.editIgnore = await ev("return {maps:JSON.stringify(__v4.state.doc.spatialMaps), dirty:__v4.state.dirty, info:__v4.get3dInfo(), procSelected:__v4.state.processes.selectedId};");
    assert.strictEqual(out.editIgnore.maps, beforeEdit, '3D edit tool never moves/writes process or node positions');
    assert.ok(!('processPositions' in out.editIgnore.info), 'no processPositions in 3D info/model');
    await ev("__v4.setEditTool('browse'); return true;");
    await sleep(200);
    await setCheck('#sp3Labels', true);
    // relation filter independence in 3D
    const dirtyBeforeFilter = await ev("return __v4.state.dirty;");
    await ev("const el=document.querySelector('#relFilterTypes input[data-rel-filter-type=\"references\"]'); if(el && el.checked) el.click(); return true;");
    await sleep(400);
    out.filter3d = await ev("return {rels:__v4.get3dInfo().relationCount, procMarkers:__v4.get3dInfo().processMarkerCount, procLinks:__v4.get3dInfo().processLinkCount, dirty:__v4.state.dirty};");
    assert.strictEqual(out.filter3d.rels, 3);
    assert.strictEqual(out.filter3d.procMarkers, 2, 'process layer independent of relation filter');
    assert.strictEqual(out.filter3d.procLinks, 6);
    assert.strictEqual(out.filter3d.dirty, dirtyBeforeFilter, '3D filter is view-only (dirty unchanged)');
    await ev("const el=document.querySelector('#relFilterTypes input[data-rel-filter-type=\"references\"]'); if(el && !el.checked) el.click(); return true;");
    await sleep(300);

    /* ================= 10) readonly client ================= */
    await navigate(BASE1 + '?readonly=1');
    out.readonly = await ev("return {readonly:__v4.state.readonly, newDisabled:document.getElementById('btnProcNew').disabled, editDisabled:document.getElementById('btnProcEdit').disabled, delDisabled:document.getElementById('btnProcDelete').disabled, cards:document.querySelectorAll('.process-card').length, edges:document.querySelectorAll('#edges path.process-edge').length, detail:document.getElementById('procDetail').textContent, history:__v4.state.history.length};");
    assert.strictEqual(out.readonly.readonly, true);
    assert.strictEqual(out.readonly.newDisabled, true);
    assert.strictEqual(out.readonly.editDisabled, true);
    assert.strictEqual(out.readonly.delDisabled, true);
    assert.strictEqual(out.readonly.cards, 3, 'readonly reloads saved seed (3 processes); unsaved edits were never written');
    assert.strictEqual(out.readonly.edges, 4);
    // drag is ignored in readonly
    await dragBy('.process-card[data-id="proc-001"]', 80, 40);
    out.readonlyDrag = await ev("return {layout:JSON.stringify((__v4.state.doc.layouts[0]||{}).processes||{}), history:__v4.state.history.length, dirty:__v4.state.dirty, modalHidden:document.getElementById('processModal').hidden, procSelected:__v4.state.processes.selectedId};");
    assert.strictEqual(out.readonlyDrag.layout, '{}', 'readonly drag does not write layout.processes');
    assert.strictEqual(out.readonlyDrag.history, 0);
    assert.strictEqual(out.readonlyDrag.dirty, false);
    await clickDom('#procList .proc-item[data-proc-id="proc-001"]');
    out.readonlySel = await ev("return {detail:document.getElementById('procDetail').textContent, editDisabled:document.getElementById('btnProcEdit').disabled, delDisabled:document.getElementById('btnProcDelete').disabled};");
    assert.ok(out.readonlySel.detail.includes('只读模式'));
    assert.strictEqual(out.readonlySel.editDisabled, true);
    assert.strictEqual(out.readonlySel.delDisabled, true);
    await shot('67-process-readonly.png');
    assert.strictEqual(sha256File(kp1), hash1, 'small-doc knowledge file unchanged (no autosave)');

    /* ================= 11) 500-node synthetic performance ================= */
    const doc500 = makeSyntheticDoc({ nodes: 500, relations: 1000, processes: 8, sections: 2 });
    assert.strictEqual(Model.validateKnowledge(doc500).ok, true);
    const dir2 = path.join(tmpRoot, 'data2');
    fs.mkdirSync(dir2, { recursive: true });
    const port2 = await freePort();
    const BASE2 = 'http://127.0.0.1:' + port2 + '/';
    const s2 = startServer(port2, dir2); servers.push(s2);
    await waitHealth(BASE2, 10000);
    await seedDoc(BASE2, doc500);
    const tLoad0 = Date.now();
    await send('Page.navigate', { url: BASE2 });
    await waitFor('window.__v4 && window.__v4.state.ready', 40000, '500 doc ready');
    const wallReady = Date.now() - tLoad0;
    await waitFor("document.querySelectorAll('.node-card').length===500", 15000, '500 node cards');
    const wallCards = Date.now() - tLoad0;
    await sleep(500);
    out.p500 = await ev("return {loadMs:__v4.state.perf.loadMs, first2dMs:__v4.state.perf.first2dMs, perf:__v4.state.perf.info, bodyClass:document.body.className, badge:document.getElementById('perfBadge').textContent, badgeHidden:document.getElementById('perfBadge').hidden, cards:document.querySelectorAll('.node-card').length, subs:document.querySelectorAll('.node-sub').length, badges:document.querySelectorAll('.node-badges').length, relPaths:document.querySelectorAll('#edges path[data-rel-id]').length, relLabels:document.querySelectorAll('#edges text[data-rel-label]').length, structPaths:document.querySelectorAll('#edges path[data-struct-id]').length, procCards:document.querySelectorAll('.process-card').length, procEdges:document.querySelectorAll('#edges path.process-edge').length, perfStats:document.getElementById('perfStats').textContent, dirty:__v4.state.dirty};");
    out.p500.wallReadyMs = wallReady;
    out.p500.wallCardsMs = wallCards;
    assert.strictEqual(out.p500.cards, 500);
    assert.strictEqual(out.p500.perf.effective, 'compact');
    assert.ok(out.p500.bodyClass.includes('perf-compact'));
    assert.strictEqual(out.p500.badgeHidden, false);
    assert.ok(out.p500.badge.includes('性能模式'));
    assert.strictEqual(out.p500.subs, 0, 'compact mode omits node summaries');
    assert.strictEqual(out.p500.badges, 0, 'compact mode omits node badges');
    assert.strictEqual(out.p500.relPaths, 1000);
    assert.strictEqual(out.p500.relLabels, 0, 'compact mode omits relation labels');
    assert.ok(out.p500.structPaths > 400, 'structure edges drawn: ' + out.p500.structPaths);
    assert.strictEqual(out.p500.procCards, 9);
    assert.strictEqual(out.p500.procEdges, 22);
    assert.strictEqual(out.p500.dirty, false);
    assert.ok(out.p500.loadMs != null && out.p500.loadMs <= 5000, '500-node 2D first interactive <= 5s target: ' + out.p500.loadMs + 'ms');
    await shot('68-perf-500-2d.png');
    // selection timing (cache reuse; no full DOM rebuild)
    out.sel500 = await ev("const t0=performance.now(); __v4.selectNode('n-0001', false); const dt=performance.now()-t0; return {ms:dt, selected:__v4.state.selectedId, selCards:document.querySelectorAll('.node-card.selected').length, cards:document.querySelectorAll('.node-card').length};");
    assert.strictEqual(out.sel500.selected, 'n-0001');
    assert.strictEqual(out.sel500.selCards, 1);
    assert.ok(out.sel500.ms < 1500, '500-node selection < 1500ms: ' + out.sel500.ms);
    // filter toggle timing (references hidden => 875 relations)
    out.filter500 = await ev("const el=document.querySelector('#relFilterTypes input[data-rel-filter-type=\"references\"]'); const t0=performance.now(); el.click(); const dt=performance.now()-t0; return {ms:dt, rels:document.querySelectorAll('#edges path[data-rel-id]').length, procEdges:document.querySelectorAll('#edges path.process-edge').length, dirty:__v4.state.dirty, status:document.getElementById('relFilterStatus').textContent};");
    assert.strictEqual(out.filter500.rels, 875);
    assert.strictEqual(out.filter500.procEdges, 22);
    assert.strictEqual(out.filter500.dirty, false);
    assert.ok(out.filter500.ms < 2500, '500-node filter toggle < 2500ms: ' + out.filter500.ms);
    // path search on 500 nodes
    await ev("const a=document.getElementById('pathStart'), b=document.getElementById('pathEnd'); a.value='n-0001'; a.dispatchEvent(new Event('change',{bubbles:true})); b.value='n-0018'; b.dispatchEvent(new Event('change',{bubbles:true})); return true;");
    await sleep(200);
    out.path500 = await ev("const t0=performance.now(); document.getElementById('btnFindPaths').click(); const start=performance.now(); while(__v4.state.pathExplore.loading && performance.now()-start<8000){ await new Promise(r=>setTimeout(r,10)); } return {ms:performance.now()-t0, items:document.querySelectorAll('#pathResults .path-item').length, pathRels:document.querySelectorAll('#edges path.path-edge').length, pathNodes:document.querySelectorAll('.node-card.path-node').length, procEdges:document.querySelectorAll('#edges path.process-edge').length, dirty:__v4.state.dirty};");
    assert.ok(out.path500.items >= 1, '500-node path found');
    assert.ok(out.path500.pathRels >= 1);
    assert.strictEqual(out.path500.procEdges, 22);
    assert.strictEqual(out.path500.dirty, false);
    assert.ok(out.path500.ms < 4000, '500-node path search UI < 4000ms: ' + out.path500.ms);
    // restore references filter before 3D
    await ev("const el=document.querySelector('#relFilterTypes input[data-rel-filter-type=\"references\"]'); if(el && !el.checked) el.click(); return true;");
    await sleep(350);
    // switch to 3D and measure first frame
    const t3d0 = Date.now();
    await clickSel('#btnView3D');
    const t3dClick = Date.now() - t3d0;
    await waitFor("__v4.state.viewMode==='3d' && __v4.get3dInfo() && __v4.get3dInfo().active", 30000, '500 3D active');
    const wall3d = Date.now() - t3d0;
    const t3dActive = Date.now() - t3d0;
    await waitFor("__v4.state.perf.first3dMs != null", 15000, '500 3D first frame timing');
    const t3dTiming = Date.now() - t3d0;
    await waitFor("document.querySelectorAll('.process-label3d').length===8", 8000, '500 3D process labels');
    const t3dLabels = Date.now() - t3d0;
    await sleep(500);
    const t3dSettled = Date.now() - t3d0;
    out.p500_3d = await ev("return {info:__v4.get3dInfo(), first3dMs:__v4.state.perf.first3dMs, last3dMs:__v4.state.perf.last3dMs, perfStats:document.getElementById('perfStats').textContent, procLabels:document.querySelectorAll('.process-label3d').length, edgeLabels:document.querySelectorAll('.edge-label3d').length, nodeLabels:document.querySelectorAll('.node-label3d').length};");
    out.p500_3d.wallMs = wall3d;
    assert.strictEqual(out.p500_3d.info.nodeCount, 497, '497 placed nodes (3 unplaced)');
    assert.strictEqual(out.p500_3d.info.relationCount, 988, 'relations with both endpoints placed (1000 - 12 touching unplaced nodes)');
    assert.strictEqual(out.p500_3d.info.processMarkerCount, 8, '8 anchored processes; proc-noanchor skipped');
    assert.strictEqual(out.p500_3d.info.processLinkCount, 20, '20 derived 3D links');
    assert.strictEqual(out.p500_3d.info.processLabelCount, 8);
    assert.deepStrictEqual(out.p500_3d.info.processUnanchoredIds, ['proc-noanchor']);
    assert.strictEqual(out.p500_3d.info.perfMode, 'compact');
    assert.strictEqual(out.p500_3d.edgeLabels, 0, 'compact 3D omits relation labels');
    assert.ok(out.p500_3d.info.nodeCount === 497 && out.p500_3d.info.relationCount === 988);
    out.p500_3d.wallTiming = { clickMs: t3dClick, activeMs: t3dActive, timingMs: t3dTiming, labelsMs: t3dLabels, settledMs: t3dSettled };
    out.p500_3d.switchTiming = await ev("return __v4.state.perf.switchTiming || null;");
    out.p500_3d.renderAllBreakdown = await ev("return __v4.state.perf.lastRenderAll || null;");
    // App-side first frame = switch renderAll (incl. scene build) + first WebGL render submission.
    // In headless SwiftShader the compositor additionally delays rAF/compositing by several seconds
    // (same baseline on a tiny document), so the acceptance target uses app-side first frame and
    // reports the headless rAF wait separately.
    out.p500_3d.appFirstFrameMs = (out.p500_3d.switchTiming ? out.p500_3d.switchTiming.renderAllMs : 0) + (out.p500_3d.info.firstRenderMs || 0);
    out.p500_3d.headlessRafWaitMs = out.p500_3d.switchTiming ? out.p500_3d.switchTiming.rafWaitMs : null;
    assert.ok(out.p500_3d.appFirstFrameMs <= 8000, '500-node 3D app first frame <= 8s target: ' + out.p500_3d.appFirstFrameMs + 'ms (renderAll=' + (out.p500_3d.switchTiming || {}).renderAllMs + ', firstRender=' + out.p500_3d.info.firstRenderMs + ', build=' + out.p500_3d.info.buildMs + ')');
    await shot('69-perf-500-3d.png');
    // orbit (drag inside the 3D canvas, away from labels)
    out.orbit = await ev("return __v4.get3dInfo().camera;");
    const cr = await ev("const c=document.querySelector('#spatialWrap canvas'); const r=c.getBoundingClientRect(); return {x:r.left+r.width*0.72, y:r.top+r.height*0.78};");
    await mouseMove(cr.x, cr.y, 0, 0);
    await mouseDown(cr.x, cr.y, 0);
    for (let i = 1; i <= 8; i += 1) { await mouseMove(cr.x + i * 14, cr.y - i * 4, 1, 0); await sleep(30); }
    await mouseUp(cr.x + 112, cr.y - 32, 0);
    await sleep(400);
    out.orbitAfter = await ev("return __v4.get3dInfo().camera;");
    assert.notStrictEqual(out.orbitAfter.yaw, out.orbit.yaw, 'camera orbit changes yaw');
    // 3D selection timing
    out.sel500_3d = await ev("const t0=performance.now(); __v4.selectNode('n-0001', false); const dt=performance.now()-t0; return {ms:dt, selected:__v4.state.selectedId, info:__v4.get3dInfo().nodeCount};");
    assert.strictEqual(out.sel500_3d.selected, 'n-0001');
    assert.ok(out.sel500_3d.ms < 1500, '500-node 3D selection < 1500ms: ' + out.sel500_3d.ms);
    // 3D filter toggle timing (rebuild compact scene)
    out.filter500_3d = await ev("const el=document.querySelector('#relFilterTypes input[data-rel-filter-type=\"references\"]'); const t0=performance.now(); el.click(); const dt=performance.now()-t0; return {ms:dt, rels:__v4.get3dInfo().relationCount, procMarkers:__v4.get3dInfo().processMarkerCount, dirty:__v4.state.dirty};");
    assert.strictEqual(out.filter500_3d.rels, 864, '988 drawn - 124 drawn references relations');
    assert.strictEqual(out.filter500_3d.procMarkers, 8);
    assert.strictEqual(out.filter500_3d.dirty, false);
    assert.ok(out.filter500_3d.ms < 6000, '500-node 3D filter toggle < 6000ms: ' + out.filter500_3d.ms);
    await ev("const el=document.querySelector('#relFilterTypes input[data-rel-filter-type=\"references\"]'); if(el && !el.checked) el.click(); return true;");
    await sleep(400);

    /* ================= 12) 1000-node stress / degrade ================= */
    const doc1000 = makeSyntheticDoc({ nodes: 1000, relations: 2000, processes: 12, sections: 2 });
    assert.strictEqual(Model.validateKnowledge(doc1000).ok, true);
    const dir3 = path.join(tmpRoot, 'data3');
    fs.mkdirSync(dir3, { recursive: true });
    const port3 = await freePort();
    const BASE3 = 'http://127.0.0.1:' + port3 + '/';
    const s3 = startServer(port3, dir3); servers.push(s3);
    await waitHealth(BASE3, 10000);
    await seedDoc(BASE3, doc1000);
    const t1000 = Date.now();
    await send('Page.navigate', { url: BASE3 });
    await waitFor('window.__v4 && window.__v4.state.ready', 60000, '1000 doc ready');
    const wall1000Ready = Date.now() - t1000;
    await waitFor("document.querySelectorAll('.node-card').length===1000", 30000, '1000 node cards');
    const wall1000Cards = Date.now() - t1000;
    await sleep(600);
    out.p1000 = await ev("return {loadMs:__v4.state.perf.loadMs, perf:__v4.state.perf.info, bodyClass:document.body.className, badge:document.getElementById('perfBadge').textContent, badgeHidden:document.getElementById('perfBadge').hidden, cards:document.querySelectorAll('.node-card').length, relPaths:document.querySelectorAll('#edges path[data-rel-id]').length, relLabels:document.querySelectorAll('#edges text[data-rel-label]').length, procCards:document.querySelectorAll('.process-card').length, procEdges:document.querySelectorAll('#edges path.process-edge').length, stats:__v4.state.perf.info.nodeCount+'/'+__v4.state.perf.info.relationCount, dirty:__v4.state.dirty, readonly:__v4.state.readonly, docNodes:__v4.state.doc.nodes.length, docRels:__v4.state.doc.relations.length};");
    out.p1000.wallReadyMs = wall1000Ready;
    out.p1000.wallCardsMs = wall1000Cards;
    assert.strictEqual(out.p1000.cards, 1000, '1000 nodes rendered');
    assert.strictEqual(out.p1000.perf.effective, 'compact');
    assert.ok(out.p1000.bodyClass.includes('perf-compact'));
    assert.ok(out.p1000.badge.includes('性能模式'));
    assert.strictEqual(out.p1000.relPaths, 2000);
    assert.strictEqual(out.p1000.relLabels, 0);
    assert.strictEqual(out.p1000.procCards, 13);
    assert.strictEqual(out.p1000.docNodes, 1000, 'no data loss');
    assert.strictEqual(out.p1000.docRels, 2000, 'no data loss');
    assert.strictEqual(out.p1000.dirty, false);
    assert.ok(out.p1000.loadMs != null && out.p1000.loadMs <= 12000, '1000-node compact 2D opens (degrade) <= 12s: ' + out.p1000.loadMs + 'ms');
    await shot('70-perf-1000-2d.png');
    // manual switch to full still works (view-only) and back to auto
    out.perfManual = await ev("const sel=document.getElementById('perfMode'); const t0=performance.now(); sel.value='full'; sel.dispatchEvent(new Event('change',{bubbles:true})); const dt=performance.now()-t0; return {ms:dt, mode:__v4.state.perf.effective, subs:document.querySelectorAll('.node-sub').length, labels:document.querySelectorAll('#edges text[data-rel-label]').length, dirty:__v4.state.dirty};");
    assert.strictEqual(out.perfManual.mode, 'full');
    assert.ok(out.perfManual.subs === 1000, 'manual full mode restores summaries');
    assert.ok(out.perfManual.labels === 2000, 'manual full mode restores relation labels');
    assert.strictEqual(out.perfManual.dirty, false);
    await ev("const sel=document.getElementById('perfMode'); sel.value='auto'; sel.dispatchEvent(new Event('change',{bubbles:true})); return true;");
    await sleep(300);
    out.perfBack = await ev("return {mode:__v4.state.perf.effective, dirty:__v4.state.dirty};");
    assert.strictEqual(out.perfBack.mode, 'compact');
    assert.strictEqual(out.perfBack.dirty, false);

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
    console.log('\nPhase 5D smoke PASSED');
  } catch (e) {
    console.error('\nPhase 5D smoke FAILED:', e && e.stack || e);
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
