#!/usr/bin/env node
'use strict';
/*
 * v4 Phase 5B — headless Edge browser smoke (offline PDF reader / text extraction /
 * content index + search / thumbnail cache / readonly), screenshots 39..53.
 * Temp data dir + temp PDF/TXT/MD fixtures + random ports + temp profile.
 * Never touches real data/v4, old v3, the user's 48830 service, or real PDFs.
 * Usage: node tests/phase5b-smoke.js [edgePath]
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
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v4-phase5b-smoke-'));
const dataDir = path.join(tmpRoot, 'data');
const srcDir = path.join(tmpRoot, 'src');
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

/* ---------------- synthetic fixtures ---------------- */
function buildPdf(pagesText) {
  const objs = [];
  objs.push('<< /Type /Catalog /Pages 2 0 R >>');
  const kids = pagesText.map((_, i) => (3 + i * 2) + ' 0 R').join(' ');
  objs.push('<< /Type /Pages /Kids [' + kids + '] /Count ' + pagesText.length + ' >>');
  const fontObjNum = 3 + pagesText.length * 2;
  pagesText.forEach((text, i) => {
    const contentNum = 4 + i * 2;
    objs.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ' + fontObjNum + ' 0 R >> >> /Contents ' + contentNum + ' 0 R >>');
    const esc = String(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    const stream = text === null ? 'q Q\n' : ('BT /F1 18 Tf 72 720 Td (' + esc + ') Tj ET\n');
    objs.push('<< /Length ' + Buffer.byteLength(stream, 'latin1') + ' >>\nstream\n' + stream + 'endstream');
  });
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets = [0];
  objs.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += (i + 1) + ' 0 obj\n' + body + '\nendobj\n';
  });
  const xrefPos = Buffer.byteLength(out, 'latin1');
  out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n';
  for (let i = 1; i <= objs.length; i += 1) out += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  out += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF\n';
  return Buffer.from(out, 'latin1');
}
function makePng(width, height) {
  const sig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  const len = Buffer.alloc(4); len.writeUInt32BE(13, 0);
  const type = Buffer.from('IHDR', 'ascii');
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0); data.writeUInt32BE(height, 4);
  data[8] = 8; data[9] = 2;
  return Buffer.concat([sig, len, type, data, Buffer.alloc(4), Buffer.alloc(4), Buffer.from('IEND', 'ascii'), Buffer.alloc(4)]);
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
  let roServer = null;
  let ro2Server = null;
  let edge = null;
  let ws = null;
  const errors = [];
  const networkUrls = [];
  const realBefore = snapshotRealData();
  try {
    fs.mkdirSync(srcDir, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    /* ---------- fixtures ---------- */
    const pdfPages = [
      'Introduction to Knowledge Space offline PDF reading 101',
      'Chapter Two photon experiment results 42',
      'Appendix Delta reference list 303'
    ];
    const pdfBuf = buildPdf(pdfPages);
    const scanBuf = buildPdf([null, null]);
    const corruptBuf = Buffer.from('%PDF-1.4 broken body not a pdf', 'latin1');
    const bigBuf = Buffer.concat([buildPdf(['Big file page one']), Buffer.from('\n% ' + 'x'.repeat(25000) + '\n', 'latin1')]);
    const fPdf = path.join(srcDir, 'paper.pdf');
    const fScan = path.join(srcDir, 'scan.pdf');
    const fCorrupt = path.join(srcDir, 'broken.pdf');
    const fBig = path.join(srcDir, 'big.pdf');
    const fTxt = path.join(srcDir, 'note.txt');
    const fMd = path.join(srcDir, 'doc.md');
    const fImg = path.join(srcDir, 'pic.png');
    const fMissing = path.join(srcDir, 'missing.pdf');
    fs.writeFileSync(fPdf, pdfBuf);
    fs.writeFileSync(fScan, scanBuf);
    fs.writeFileSync(fCorrupt, corruptBuf);
    fs.writeFileSync(fBig, bigBuf);
    fs.writeFileSync(fTxt, '知识空间 本地全文检索 Alpha beta\n第二行 photon experiment in text\nXSS test <script>window.__xss=1</script> & <img src=x onerror=1>\n', 'utf8');
    fs.writeFileSync(fMd, '# 标题 Markdown Notes\n\nThis **markdown** mentions entanglement and 知识管理。\n\n- item photon\n', 'utf8');
    fs.writeFileSync(fImg, makePng(4, 4));

    /* ---------- seed knowledge ---------- */
    const T = 1766707200000;
    let doc = Model.createEmptyKnowledge(T);
    doc = Model.addNode(doc, { id: 'n-001', title: '知识空间总览', type: 'concept', content: 'Phase 5B 演示节点' }, T + 1).doc;
    doc = Model.addNode(doc, { id: 'n-002', title: 'Photon 实验记录', type: 'note', content: 'photon 实验摘要' }, T + 2).doc;
    const addRes = (input, linkNode) => {
      const r = Model.addResource(doc, input, T + 3);
      assert.strictEqual(r.ok, true, 'addResource ' + input.id + ': ' + JSON.stringify(r.errors || r.error));
      doc = r.doc;
      if (linkNode) {
        const l = Model.linkResource(doc, { nodeId: linkNode, resourceId: input.id, role: 'source', isPrimary: true }, T + 4);
        assert.strictEqual(l.ok, true, 'linkResource ' + input.id + ': ' + JSON.stringify(l.errors || l.error));
        doc = l.doc;
      }
    };
    addRes({ id: 'r-pdf', kind: 'pdf', title: 'Paper PDF', storage: 'linked', locator: { path: fPdf }, size: pdfBuf.length }, 'n-001');
    addRes({ id: 'r-scan', kind: 'pdf', title: 'Scan PDF', storage: 'linked', locator: { path: fScan }, size: scanBuf.length });
    addRes({ id: 'r-corrupt', kind: 'pdf', title: 'Broken PDF', storage: 'linked', locator: { path: fCorrupt }, size: corruptBuf.length });
    addRes({ id: 'r-big', kind: 'pdf', title: 'Big PDF', storage: 'linked', locator: { path: fBig }, size: bigBuf.length });
    addRes({ id: 'r-txt', kind: 'txt', title: 'Text Note', storage: 'linked', locator: { path: fTxt }, size: fs.statSync(fTxt).size }, 'n-001');
    addRes({ id: 'r-md', kind: 'markdown', title: 'Markdown Doc', storage: 'linked', locator: { path: fMd }, size: fs.statSync(fMd).size }, 'n-002');
    addRes({ id: 'r-img', kind: 'image', title: 'Picture', storage: 'linked', locator: { path: fImg }, size: fs.statSync(fImg).size });
    addRes({ id: 'r-url', kind: 'url', title: 'Site', storage: 'linked', locator: { url: 'https://example.test' } });
    addRes({ id: 'r-missing', kind: 'pdf', title: 'Missing PDF', storage: 'linked', locator: { path: fMissing } }, 'n-001');
    assert.strictEqual(Model.validateKnowledge(doc).ok, true, 'seed doc valid: ' + JSON.stringify(Model.validateKnowledge(doc).errors));

    const port = await freePort();
    const cdpPort = await freePort();
    const BASE = 'http://127.0.0.1:' + port + '/';
    server = startServer(port, dataDir, ['--max-pdf-bytes', '20000']);
    const health = await waitHealth(BASE, 10000);
    assert.strictEqual(health.features.pdf, true);
    assert.strictEqual(health.features.textIndex, true);
    assert.strictEqual(health.features.thumbnails, true);
    const seedResp = await fetch(BASE + 'api/knowledge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ knowledge: doc, baseRevision: 0 }) });
    assert.strictEqual(seedResp.status, 200, 'seed save');
    const knowledgePath = path.join(dataDir, 'knowledge.json');
    const backupsDir = path.join(dataDir, 'backups');
    const seedHash = sha256File(knowledgePath);
    const indexFile = path.join(dataDir, 'index', 'text-index.json');
    const thumbDir = path.join(dataDir, 'cache', 'thumbnails');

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
      await sleep(450);
      await waitFor('window.__v4 && window.__v4.state.ready', 15000, 'page ready');
      await waitFor('window.__v4.state.textIndex && window.__v4.state.textIndex.loaded', 10000, 'index loaded');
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
      await sleep(170);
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
    async function setSearch(q) {
      await ev("const i=document.getElementById('searchInput'); i.value=" + JSON.stringify(q) + "; i.dispatchEvent(new Event('input',{bubbles:true})); return true;");
      await sleep(180);
    }
    async function readerState() { return ev('return __v4.getPdfReaderState();'); }
    async function waitReader(expr, timeoutMs, label) {
      const start = Date.now();
      let last = null;
      while (Date.now() - start < (timeoutMs || 12000)) {
        last = await readerState().catch(() => null);
        if (last) {
          try { if (new Function('s', 'return !!(' + expr + ')')(last)) return last; } catch (e) { /* retry */ }
        }
        await sleep(140);
      }
      throw new Error('waitReader timeout: ' + (label || expr) + ' | last=' + JSON.stringify(last));
    }
    async function canvasInk() {
      return ev([
        "const c=document.getElementById('pdfCanvas'); if(!c||!c.width||!c.height) return {ok:false};",
        "const ctx=c.getContext('2d'); const w=Math.min(c.width,700), h=Math.min(c.height,500);",
        "const d=ctx.getImageData(0,0,w,h).data; let dark=0, sum=0;",
        "for(let i=0;i<d.length;i+=4){ if(d[i]<180&&d[i+1]<180&&d[i+2]<180) dark++; sum=(sum + d[i]*3 + d[i+1]*5 + d[i+2]*7) % 1000000007; }",
        "return {ok:true,w:c.width,h:c.height,cssW:c.style.width,cssH:c.style.height,dark:dark,sum:sum};"
      ].join('\n'));
    }
    async function getThumbNode(id) {
      const r = await fetch(BASE + 'api/resources/thumbnail?id=' + encodeURIComponent(id));
      return { status: r.status, ct: r.headers.get('content-type') || '', buf: r.status === 200 ? Buffer.from(await r.arrayBuffer()) : null, data: r.status === 200 ? null : await r.json().catch(() => null) };
    }
    async function waitNode(exprFn, timeoutMs, label) {
      const start = Date.now();
      while (Date.now() - start < (timeoutMs || 12000)) {
        try { const v = await exprFn(); if (v) return v; } catch (e) { /* retry */ }
        await sleep(180);
      }
      throw new Error('waitNode timeout: ' + (label || ''));
    }
    async function waitIndexIdle(prevSummary, timeoutMs) {
      const start = Date.now();
      while (Date.now() - start < (timeoutMs || 40000)) {
        const s = await ev("return {building:__v4.state.textIndex.building, summary:__v4.state.textIndex.lastSummary};");
        if (!s.building && s.summary && s.summary !== prevSummary) return s.summary;
        await sleep(180);
      }
      throw new Error('waitIndexIdle timeout');
    }

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Network.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    await navigate(BASE);
    const out = {};

    /* ---------- 0) initial state ---------- */
    out.initial = await ev("return {title:document.title, brand:document.querySelector('.brand-ver').textContent, indexStats:document.getElementById('indexStats').textContent, scripts:Array.from(document.scripts).map(s=>s.getAttribute('src')), readonly:__v4.state.readonly};");
    assert.ok(out.initial.title.includes('Phase 3+4+5A+5B'), 'title has phase marker');
    assert.ok(out.initial.brand.includes('5B'));
    assert.ok(out.initial.indexStats.includes('尚无内容索引'), 'index panel shows empty state: ' + out.initial.indexStats);
    assert.ok(out.initial.scripts.includes('/text-index.js') && out.initial.scripts.includes('/pdf-reader.js'));
    assert.ok(!out.initial.scripts.some((s) => s && s.indexOf('pdf.min.js') >= 0), 'PDF.js is lazy-loaded, not on initial page');
    assert.strictEqual(fs.existsSync(indexFile), false, 'no index file before user clicks');
    assert.strictEqual(sha256File(knowledgePath), seedHash, 'knowledge untouched before index');

    /* ---------- 1) search before index: title hits preserved + build hint ---------- */
    await setSearch('photon');
    out.beforeIndex = await ev("return {nodeRows:document.querySelectorAll('.search-row[data-kind=\"node\"]').length, contentRows:document.querySelectorAll('.search-row.search-hit').length, hint:document.querySelector('.search-hint')?document.querySelector('.search-hint').textContent:'', hintBtn:document.querySelector('.search-hint button')?document.querySelector('.search-hint button').textContent:null};");
    assert.ok(out.beforeIndex.nodeRows >= 1, 'node title hit preserved');
    assert.strictEqual(out.beforeIndex.contentRows, 0);
    assert.ok(out.beforeIndex.hint.includes('未建立内容索引') || out.beforeIndex.hint.includes('尚未建立内容索引'), 'index hint: ' + out.beforeIndex.hint);
    assert.strictEqual(out.beforeIndex.hintBtn, '建立索引');
    assert.strictEqual(fs.existsSync(indexFile), false, 'searching does not auto-write index');
    await setSearch('');

    /* ---------- 2) resource library: PDF actions + placeholder thumbnail ---------- */
    await clickSel('#btnResources');
    await waitFor("!document.getElementById('resourceLibraryModal').hidden", 5000, 'library open');
    await sleep(300);
    out.library = await ev("const it=document.querySelector('#resourceLibraryList .item[data-resource-id=\"r-pdf\"]'); return {placeholderVisible:!!(it&&it.querySelector('.res-thumb-ph')&&!it.querySelector('.res-thumb-ph').hidden), thumbCount:document.querySelectorAll('#resourceLibraryList .item[data-resource-id=\"r-pdf\"] .res-thumb').length, actions:Array.from(it.querySelectorAll('button[data-action]')).map(b=>b.dataset.action), labels:Array.from(it.querySelectorAll('.item-actions button')).map(b=>b.textContent)};");
    assert.strictEqual(out.library.placeholderVisible, true, 'placeholder shown when no cache');
    assert.strictEqual(out.library.thumbCount, 0);
    ['preview', 'read', 'thumb'].forEach((a) => assert.ok(out.library.actions.includes(a), 'pdf action ' + a));
    ['预览', '阅读', '生成缩略图', '打开', '重新定位…', '编辑'].forEach((t) => assert.ok(out.library.labels.includes(t), 'pdf button ' + t + ' in ' + JSON.stringify(out.library.labels)));
    await shot('39-resource-library.png');

    /* ---------- 3) preview modal for PDF -> 在应用内阅读 / 用系统程序打开 ---------- */
    await clickSel('#resourceLibraryList .item[data-resource-id="r-pdf"] button[data-action="preview"]');
    await waitFor("!document.getElementById('previewModal').hidden", 5000, 'preview open');
    await sleep(250);
    out.previewPdf = await ev("return {readHidden:document.getElementById('btnPreviewRead').hidden, openHidden:document.getElementById('btnPreviewOpen').hidden, msg:document.querySelector('#previewBody .preview-message')?document.querySelector('#previewBody .preview-message').textContent:'', inlineBtn:!!document.querySelector('#previewBody .preview-pdf-actions button')};");
    assert.strictEqual(out.previewPdf.readHidden, false, 'preview has in-app read button');
    assert.strictEqual(out.previewPdf.openHidden, false, 'preview keeps system open button');
    assert.ok(out.previewPdf.msg.includes('在应用内阅读'));
    assert.strictEqual(out.previewPdf.inlineBtn, true);
    await shot('40-pdf-preview-modal.png');

    /* ---------- 4) open reader from preview -> page 1 rendered by local PDF.js ---------- */
    await clickSel('#btnPreviewRead');
    const st1 = await waitReader("s.open && s.rendered && !s.rendering && s.pageCount === 3 && s.page === 1 && !s.error", 20000, 'reader page1');
    assert.strictEqual(st1.modalHidden, false);
    const ink1 = await canvasInk();
    assert.strictEqual(ink1.ok, true);
    assert.ok(ink1.w > 300 && ink1.h > 300, 'canvas sized: ' + JSON.stringify(ink1));
    assert.ok(ink1.dark > 80, 'page 1 actually rendered text pixels: dark=' + ink1.dark);
    out.pdfjsVersion = await ev("const lib = await window.V4PdfReader.loadPdfJs(); return {version: lib.version, workerSrc: lib.GlobalWorkerOptions.workerSrc};");
    assert.strictEqual(out.pdfjsVersion.version, '3.11.174');
    assert.strictEqual(out.pdfjsVersion.workerSrc, '/vendor/pdfjs/pdf.worker.min.js');
    // auto thumbnail cache generated from page 1 after first render
    const thumb1 = await waitNode(async () => { const t = await getThumbNode('r-pdf'); return t.status === 200 ? t : null; }, 15000, 'auto thumbnail cache');
    assert.strictEqual(thumb1.ct, 'image/png');
    assert.ok(thumb1.buf.length > 500 && thumb1.buf[0] === 0x89 && thumb1.buf[1] === 0x50, 'cached PNG valid');
    assert.strictEqual(fs.existsSync(path.join(thumbDir, 'r-pdf.png')), true);
    assert.strictEqual(fs.existsSync(path.join(thumbDir, 'r-pdf.json')), true);
    const meta1 = JSON.parse(fs.readFileSync(path.join(thumbDir, 'r-pdf.json'), 'utf8'));
    assert.strictEqual(meta1.size, pdfBuf.length);
    out.readerPage1 = { state: st1, ink: ink1, thumbBytes: thumb1.buf.length, meta: meta1 };
    await shot('41-pdf-reader-page1.png');

    /* ---------- 5) next page / fit page / zoom / fit width / jump ---------- */
    await clickSel('#pdfNext');
    const st2 = await waitReader("s.page === 2 && s.rendered && !s.rendering", 12000, 'page 2');
    const ink2 = await canvasInk();
    assert.ok(ink2.dark > 50, 'page 2 rendered pixels: ' + ink2.dark);
    assert.notStrictEqual(ink2.sum, ink1.sum, 'page 2 differs from page 1');
    await clickSel('#pdfFitPage');
    const stFit = await waitReader("s.zoomMode === 'fit-page' && s.rendered && !s.rendering", 12000, 'fit page');
    const fitInfo = await ev("const c=document.getElementById('pdfCanvas'); const w=document.getElementById('pdfCanvasWrap'); return {cssH:parseFloat(c.style.height), cssW:parseFloat(c.style.width), wrapH:w.clientHeight-24, wrapW:w.clientWidth-24};");
    assert.ok(fitInfo.cssH <= fitInfo.wrapH + 4 && fitInfo.cssW <= fitInfo.wrapW + 4, 'fit-page fits stage: ' + JSON.stringify(fitInfo));
    await shot('42-pdf-reader-page2-fitpage.png');
    const zoomBefore = stFit.zoom;
    await clickSel('#pdfZoomIn');
    const stZoom = await waitReader("s.zoomMode === 'manual' && s.rendered && !s.rendering && s.zoom > " + zoomBefore, 12000, 'zoom in');
    assert.ok(stZoom.zoom > zoomBefore * 1.1, 'zoom increased');
    await clickSel('#pdfFitWidth');
    await waitReader("s.zoomMode === 'fit-width' && s.rendered && !s.rendering", 12000, 'fit width');
    // jump via page input
    await ev("const i=document.getElementById('pdfPageInput'); i.value='3'; i.dispatchEvent(new Event('change',{bubbles:true})); return true;");
    const st3 = await waitReader("s.page === 3 && s.rendered && !s.rendering", 12000, 'jump page 3');
    const ink3 = await canvasInk();
    assert.ok(ink3.dark > 30, 'page 3 rendered pixels');
    assert.notStrictEqual(ink3.sum, ink2.sum, 'page 3 differs from page 2');

    /* ---------- 6) page thumbnail sidebar ---------- */
    await clickSel('#pdfToggleThumbs');
    await waitReader("s.thumbsOpen && s.pageThumbCount >= 2", 20000, 'sidebar thumbs');
    const sideInfo = await ev("const items=document.querySelectorAll('.pdf-thumb-item'); return {count:items.length, active:Array.from(items).filter(x=>x.classList.contains('active')).map(x=>x.dataset.page), imgs:Array.from(document.querySelectorAll('.pdf-thumb-img')).filter(i=>!i.hidden&&i.naturalWidth>0).length, sideHidden:document.getElementById('pdfThumbSide').hidden};");
    assert.strictEqual(sideInfo.count, 3);
    assert.deepStrictEqual(sideInfo.active, ['3']);
    assert.ok(sideInfo.imgs >= 2, 'page thumbnails rendered: ' + sideInfo.imgs);
    assert.strictEqual(sideInfo.sideHidden, false);
    await shot('43-pdf-reader-thumbs-sidebar.png');
    await clickSel('.pdf-thumb-item[data-page="1"]');
    await waitReader("s.page === 1 && s.rendered && !s.rendering", 12000, 'thumb jump page 1');
    await clickSel('#pdfToggleThumbs');
    await waitReader("!s.thumbsOpen", 5000, 'sidebar close');

    /* ---------- 7) system open kept (dry-run) + Esc close ---------- */
    await clickSel('#pdfSystemOpen');
    await waitFor("document.getElementById('toast').textContent.includes('dry-run')", 5000, 'dry-run toast');
    out.systemOpen = await ev("return {toast:document.getElementById('toast').textContent, stillOpen:__v4.getPdfReaderState().open};");
    assert.strictEqual(out.systemOpen.stillOpen, true, 'system open does not close reader');
    await keyPress('Escape', 'Escape', 27, 0);
    await waitReader("!s.open && s.modalHidden === true", 6000, 'Esc closes reader');
    out.escClosed = true;

    /* ---------- 8) error states: corrupt / missing / scanned / too large ---------- */
    await clickSel('#resourceLibraryList .item[data-resource-id="r-corrupt"] button[data-action="read"]');
    const stCorrupt = await waitReader("s.open && !!s.error", 15000, 'corrupt error');
    assert.ok(['invalid-pdf', 'parse-failed'].includes(stCorrupt.errorCode), 'corrupt code: ' + stCorrupt.errorCode);
    out.corruptError = await ev("return {title:document.getElementById('pdfErrorTitle').textContent, msg:document.getElementById('pdfErrorMessage').textContent, retryHidden:document.getElementById('pdfErrorRetry').hidden, sysHidden:document.getElementById('pdfErrorSystemOpen').hidden, overlayHidden:document.getElementById('pdfError').hidden};");
    assert.strictEqual(out.corruptError.overlayHidden, false);
    assert.strictEqual(out.corruptError.sysHidden, false);
    assert.ok(out.corruptError.msg.length > 0, 'corrupt error message shown');
    await shot('44-pdf-reader-error-corrupt.png');
    await clickSel('#pdfErrorClose');
    await waitReader("!s.open", 6000, 'close corrupt');

    await clickSel('#resourceLibraryList .item[data-resource-id="r-missing"] button[data-action="read"]');
    const stMissing = await waitReader("s.open && s.errorCode === 'missing'", 10000, 'missing error');
    out.missingError = await ev("return {title:document.getElementById('pdfErrorTitle').textContent, msg:document.getElementById('pdfErrorMessage').textContent, relocateHidden:document.getElementById('pdfErrorRelocate').hidden, sysHidden:document.getElementById('pdfErrorSystemOpen').hidden};");
    assert.strictEqual(out.missingError.relocateHidden, false, 'missing offers relocate');
    assert.ok(out.missingError.msg.includes('缺失'));
    await shot('45-pdf-reader-missing.png');
    await clickSel('#pdfErrorClose');
    await waitReader("!s.open", 6000, 'close missing');

    await clickSel('#resourceLibraryList .item[data-resource-id="r-scan"] button[data-action="read"]');
    const stScan = await waitReader("s.open && s.rendered && !s.rendering && s.pageCount === 2 && s.noTextLayer === true", 15000, 'scanned pdf');
    out.scanNotice = await ev("return {noticeHidden:document.getElementById('pdfNotice').hidden, notice:document.getElementById('pdfNotice').textContent, page:__v4.getPdfReaderState().page};");
    assert.strictEqual(out.scanNotice.noticeHidden, false);
    assert.ok(out.scanNotice.notice.includes('扫描件'));
    await shot('46-pdf-reader-scanned-notice.png');
    await keyPress('Escape', 'Escape', 27, 0);
    await waitReader("!s.open", 6000, 'close scanned');

    await clickSel('#resourceLibraryList .item[data-resource-id="r-big"] button[data-action="read"]');
    const stBig = await waitReader("s.open && s.errorCode === 'too-large'", 10000, 'too large error');
    out.bigError = await ev("return {title:document.getElementById('pdfErrorTitle').textContent, msg:document.getElementById('pdfErrorMessage').textContent, retryHidden:document.getElementById('pdfErrorRetry').hidden, sysHidden:document.getElementById('pdfErrorSystemOpen').hidden};");
    assert.ok(out.bigError.msg.includes('上限'));
    assert.strictEqual(out.bigError.retryHidden, true);
    await shot('47-pdf-reader-too-large.png');
    await clickSel('#pdfErrorClose');
    await waitReader("!s.open", 6000, 'close big');
    await keyPress('Escape', 'Escape', 27, 0);
    await waitFor("document.getElementById('resourceLibraryModal').hidden", 5000, 'library closed');

    /* ---------- 9) build content index (update) ---------- */
    await clickSel('#btnIndexUpdate');
    const sum1 = await waitIndexIdle(null, 45000);
    out.indexUpdate = sum1;
    assert.strictEqual(sum1.mode, 'update');
    assert.strictEqual(sum1.total, 7, 'indexable resources planned: ' + JSON.stringify(sum1));
    assert.strictEqual(sum1.done, 7);
    assert.strictEqual(sum1.saved, true);
    assert.strictEqual(sum1.cancelled, false);
    const idxResp = await (await fetch(BASE + 'api/text-index')).json();
    assert.strictEqual(idxResp.ok, true);
    assert.strictEqual(idxResp.exists, true);
    const idx = idxResp.index;
    assert.strictEqual(idx.format, 'ks-text-index');
    assert.strictEqual(Object.keys(idx.resources).length, 7);
    const ePdf = idx.resources['r-pdf'];
    assert.strictEqual(ePdf.status, 'ok');
    assert.strictEqual(ePdf.pageCount, 3);
    assert.ok(ePdf.pages[0].text.includes('Knowledge Space'));
    assert.ok(ePdf.pages[1].text.includes('photon') && ePdf.pages[1].text.includes('42'), 'pdf page2 text: ' + ePdf.pages[1].text);
    assert.ok(ePdf.pages[2].text.includes('Appendix'));
    const eTxt = idx.resources['r-txt'];
    assert.strictEqual(eTxt.status, 'ok');
    assert.ok(eTxt.pages[0].text.includes('知识空间') && eTxt.pages[0].text.includes('photon'));
    const eMd = idx.resources['r-md'];
    assert.strictEqual(eMd.status, 'ok');
    assert.ok(eMd.pages[0].text.includes('Markdown Notes') && eMd.pages[0].text.includes('知识管理') && eMd.pages[0].text.includes('entanglement'));
    assert.ok(!eMd.pages[0].text.includes('**'), 'markdown markers stripped');
    const eScan = idx.resources['r-scan'];
    assert.strictEqual(eScan.status, 'ok');
    assert.strictEqual(eScan.chars, 0, 'scanned pdf has no text');
    assert.strictEqual(eScan.pageCount, 2);
    assert.strictEqual(idx.resources['r-corrupt'].status, 'error');
    assert.ok(['invalid-pdf', 'parse-failed'].includes(idx.resources['r-corrupt'].errorCode));
    assert.strictEqual(idx.resources['r-big'].status, 'error');
    assert.strictEqual(idx.resources['r-big'].errorCode, 'too-large');
    assert.strictEqual(idx.resources['r-missing'].status, 'missing');
    assert.strictEqual(idx.resources['r-img'], undefined);
    assert.strictEqual(idx.resources['r-url'], undefined);
    assert.strictEqual(fs.existsSync(indexFile), true, 'index persisted under temp data dir');
    assert.ok(fs.existsSync(path.join(dataDir, 'index')));
    assert.strictEqual(sha256File(knowledgePath), seedHash, 'index write does not touch knowledge.json');
    assert.ok(!fs.existsSync(backupsDir) || fs.readdirSync(backupsDir).length === 0, 'no knowledge backup from index write');
    out.indexPanel = await ev("return {stats:document.getElementById('indexStats').textContent, errors:Array.from(document.querySelectorAll('.index-error-line')).map(x=>x.textContent)};");
    assert.ok(out.indexPanel.stats.includes('已索引 7 个资源'));
    assert.ok(out.indexPanel.errors.some((x) => x.includes('Broken PDF')));
    assert.ok(out.indexPanel.errors.some((x) => x.includes('Big PDF')));
    assert.ok(out.indexPanel.errors.some((x) => x.includes('Missing PDF')));
    await shot('48-index-built-status.png');

    /* ---------- 10) incremental update skips unchanged ---------- */
    const prevSummary = sum1;
    await clickSel('#btnIndexUpdate');
    const sum2 = await waitIndexIdle(prevSummary, 15000);
    out.indexNoop = sum2;
    assert.strictEqual(sum2.total, 0);
    assert.strictEqual(sum2.done, 0);
    assert.strictEqual(sum2.skipped, 7);
    assert.strictEqual(sum2.saved, false);
    assert.ok((await ev("return document.getElementById('toast').textContent;")).includes('索引已是最新'));

    /* ---------- 11) file change -> stale -> incremental reindex only that file ---------- */
    fs.appendFileSync(fTxt, '\n追加内容 zeta 999 photon\n', 'utf8');
    const prev2 = sum2;
    await clickSel('#btnIndexUpdate');
    const sum3 = await waitIndexIdle(prev2, 20000);
    out.indexStale = sum3;
    assert.strictEqual(sum3.total, 1, 'only changed txt reindexed: ' + JSON.stringify(sum3));
    assert.strictEqual(sum3.done, 1);
    assert.strictEqual(sum3.skipped, 6);
    const idx2 = (await (await fetch(BASE + 'api/text-index')).json()).index;
    assert.ok(idx2.resources['r-txt'].pages[0].text.includes('zeta'), 'reindexed txt has new text');

    /* ---------- 12) rebuild ---------- */
    const prev3 = sum3;
    await clickSel('#btnIndexRebuild');
    const sum4 = await waitIndexIdle(prev3, 45000);
    out.indexRebuild = sum4;
    assert.strictEqual(sum4.mode, 'rebuild');
    assert.strictEqual(sum4.total, 7);
    assert.strictEqual(sum4.done, 7);
    assert.strictEqual(sum4.saved, true);

    /* ---------- 13) reload page: index persisted, searchable ---------- */
    await navigate(BASE);
    out.afterReload = await ev("return {exists:__v4.state.textIndex.exists, count:Object.keys(__v4.state.textIndex.index.resources).length, stats:document.getElementById('indexStats').textContent};");
    assert.strictEqual(out.afterReload.exists, true);
    assert.strictEqual(out.afterReload.count, 7);
    assert.ok(out.afterReload.stats.includes('已索引 7 个资源'));

    /* ---------- 14) content search: grouped hits, page + snippet + highlight ---------- */
    await setSearch('photon');
    out.searchPhoton = await ev([
      "const rows=Array.from(document.querySelectorAll('.search-row.search-hit'));",
      "return {nodeRows:document.querySelectorAll('.search-row[data-kind=\"node\"]').length,",
      " groups:Array.from(document.querySelectorAll('.search-group-title')).map(x=>x.textContent),",
      " hits:rows.map(r=>({rid:r.dataset.resourceId,page:Number(r.dataset.page),loc:r.querySelector('.search-hit-loc').textContent,title:r.querySelector('.search-hit-title').textContent,snippet:r.querySelector('.search-snippet').textContent,html:r.querySelector('.search-snippet').innerHTML}))};"
    ].join('\n'));
    assert.ok(out.searchPhoton.nodeRows >= 1, 'node title hits still present');
    assert.ok(out.searchPhoton.groups.some((g) => g.indexOf('内容命中') === 0));
    assert.strictEqual(out.searchPhoton.hits.length, 3, 'photon hits in pdf/txt/md: ' + JSON.stringify(out.searchPhoton.hits));
    const hitPdf = out.searchPhoton.hits.find((h) => h.rid === 'r-pdf');
    assert.ok(hitPdf && hitPdf.page === 2, 'pdf hit on page 2');
    assert.strictEqual(hitPdf.loc, '第 2 页');
    assert.ok(hitPdf.snippet.includes('photon') && hitPdf.html.includes('<mark>photon</mark>'));
    await shot('49-content-search-hits.png');

    /* ---------- 15) multi-word AND / Chinese substring / special / empty / long / no result ---------- */
    await setSearch('photon 42');
    out.searchAnd = await ev("return Array.from(document.querySelectorAll('.search-row.search-hit')).map(r=>({rid:r.dataset.resourceId,page:Number(r.dataset.page)}));");
    assert.deepStrictEqual(out.searchAnd, [{ rid: 'r-pdf', page: 2 }], 'AND across words within one page');
    await setSearch('知识空间');
    out.searchZh = await ev("return {hits:Array.from(document.querySelectorAll('.search-row.search-hit')).map(r=>({rid:r.dataset.resourceId,html:r.querySelector('.search-snippet').innerHTML})), nodes:Array.from(document.querySelectorAll('.search-row[data-kind=\"node\"]')).map(r=>r.dataset.id)};");
    assert.ok(out.searchZh.nodes.includes('n-001'), 'node Chinese title hit');
    assert.strictEqual(out.searchZh.hits.length, 1, 'Chinese substring hit only in txt: ' + JSON.stringify(out.searchZh.hits));
    assert.strictEqual(out.searchZh.hits[0].rid, 'r-txt');
    assert.ok(out.searchZh.hits[0].html.includes('<mark>知识空间</mark>'));
    await setSearch('a.*+?[]()');
    out.searchSpecial = await ev("return {hits:document.querySelectorAll('.search-row.search-hit').length, empty:!!document.querySelector('.search-empty')};");
    assert.strictEqual(out.searchSpecial.hits, 0);
    await setSearch('.*');
    assert.strictEqual(await ev("return document.querySelectorAll('.search-row.search-hit').length;"), 0, 'regex metacharacters are literal');
    await setSearch('   ');
    assert.strictEqual(await ev("return document.getElementById('searchResults').innerHTML;"), '', 'empty query clears results');
    await setSearch('x'.repeat(201));
    out.searchLong = await ev("return {hint:document.querySelector('.search-hint')?document.querySelector('.search-hint').textContent:'', empty:!!document.querySelector('.search-empty')};");
    assert.ok(out.searchLong.hint.includes('查询过长'));
    await setSearch('zzzz-no-such-term');
    assert.ok((await ev("return document.querySelector('.search-empty').textContent;")).includes('没有匹配'));

    /* ---------- 16) XSS safety in snippets ---------- */
    await setSearch('xss');
    out.xss = await ev("return {hits:document.querySelectorAll('.search-row.search-hit').length, scriptEls:document.querySelectorAll('.search-snippet script, .search-snippet img').length, scripts:Array.from(document.querySelectorAll('.search-snippet')).map(s=>s.innerHTML), xssVar:typeof window.__xss};");
    assert.ok(out.xss.hits >= 1, 'xss term hits raw txt');
    assert.strictEqual(out.xss.scriptEls, 0, 'no injected script/img elements');
    assert.strictEqual(out.xss.xssVar, 'undefined', 'no script executed');
    assert.ok(out.xss.scripts.some((h) => h.includes('&lt;script&gt;')), 'raw script escaped in snippet: ' + JSON.stringify(out.xss.scripts));
    assert.ok(!out.xss.scripts.some((h) => /<script/i.test(h) || /<img/i.test(h)));

    /* ---------- 17) click PDF content hit -> reader jumps to page ---------- */
    await setSearch('photon 42');
    await clickSel('.search-hit[data-resource-id="r-pdf"][data-page="2"]');
    const stJump = await waitReader("s.open && s.rendered && !s.rendering && s.page === 2 && s.resourceId === 'r-pdf'", 20000, 'search jump page 2');
    assert.strictEqual(stJump.page, 2);
    await shot('50-search-jump-page2.png');
    await keyPress('Escape', 'Escape', 27, 0);
    await waitReader("!s.open", 6000, 'close after jump');

    /* ---------- 18) missing file from content hit -> relocate prompt ---------- */
    const bakPath = fPdf + '.bak';
    fs.renameSync(fPdf, bakPath);
    try {
      await clickSel('.search-hit[data-resource-id="r-pdf"][data-page="2"]');
      const stMissHit = await waitReader("s.open && s.errorCode === 'missing'", 15000, 'missing from hit');
      out.missingFromHit = await ev("return {relocateHidden:document.getElementById('pdfErrorRelocate').hidden, msg:document.getElementById('pdfErrorMessage').textContent};");
      assert.strictEqual(stMissHit.errorCode, 'missing');
      assert.strictEqual(out.missingFromHit.relocateHidden, false);
      await clickSel('#pdfErrorClose');
      await waitReader("!s.open", 6000, 'close missing hit');
    } finally {
      fs.renameSync(bakPath, fPdf);
    }

    /* ---------- 19) click TXT / MD content hit -> preview with highlighted terms ---------- */
    await setSearch('photon');
    await clickSel('.search-hit[data-resource-id="r-txt"]');
    await waitFor("!document.getElementById('previewModal').hidden && document.querySelectorAll('#previewBody mark.search-hit-mark').length >= 1", 10000, 'txt preview highlight');
    out.txtPreview = await ev("return {marks:document.querySelectorAll('#previewBody mark.search-hit-mark').length, text:document.getElementById('previewBody').textContent.slice(0,160)};");
    assert.ok(out.txtPreview.marks >= 2, 'photon highlighted in txt preview: ' + out.txtPreview.marks);
    assert.ok(out.txtPreview.text.includes('photon'));
    await shot('51-txt-preview-highlight.png');
    await keyPress('Escape', 'Escape', 27, 0);
    await waitFor("document.getElementById('previewModal').hidden", 5000, 'preview closed');

    await setSearch('知识管理');
    await clickSel('.search-hit[data-resource-id="r-md"]');
    await waitFor("!document.getElementById('previewModal').hidden && document.querySelectorAll('#previewBody mark.search-hit-mark').length >= 1", 10000, 'md preview highlight');
    out.mdPreview = await ev("return {marks:document.querySelectorAll('#previewBody .md-body mark.search-hit-mark').length, mdBody:!!document.querySelector('#previewBody .md-body')};");
    assert.ok(out.mdPreview.marks >= 1 && out.mdPreview.mdBody);
    await keyPress('Escape', 'Escape', 27, 0);
    await waitFor("document.getElementById('previewModal').hidden", 5000, 'preview closed 2');

    /* ---------- 20) node/resource search behaviors preserved ---------- */
    await setSearch('知识空间总览');
    await clickSel('.search-row[data-kind="node"][data-id="n-001"]');
    out.nodeClick = await ev("return {selected:__v4.state.selectedId, detailTitle:document.getElementById('nodeTitle').value};");
    assert.strictEqual(out.nodeClick.selected, 'n-001');
    await setSearch('Text Note');
    await clickSel('.search-row[data-kind="resource"][data-id="r-txt"]');
    await waitFor("!document.getElementById('resourceModal').hidden", 5000, 'resource modal open');
    out.resourceClick = await ev("return {title:document.getElementById('resourceModalTitle').textContent};");
    assert.ok(out.resourceClick.title.includes('r-txt'));
    await keyPress('Escape', 'Escape', 27, 0);
    await waitFor("document.getElementById('resourceModal').hidden", 5000, 'resource modal closed');
    await setSearch('');

    /* ---------- 21) thumbnail in library + invalidation + regenerate + clear ---------- */
    await clickSel('#btnResources');
    await waitFor("!document.getElementById('resourceLibraryModal').hidden", 5000, 'library open 2');
    await waitFor("const it=document.querySelector('#resourceLibraryList .item[data-resource-id=\"r-pdf\"]'); const img=it&&it.querySelector('.res-thumb'); return !!(img && !img.hidden && img.naturalWidth>0);", 10000, 'library thumbnail visible');
    out.libraryThumb = await ev("const it=document.querySelector('#resourceLibraryList .item[data-resource-id=\"r-pdf\"]'); const img=it.querySelector('.res-thumb'); return {w:img.naturalWidth,h:img.naturalHeight,phHidden:it.querySelector('.res-thumb-ph').hidden};");
    assert.ok(out.libraryThumb.w >= 150 && out.libraryThumb.h >= 200, 'thumbnail dimensions: ' + JSON.stringify(out.libraryThumb));
    assert.strictEqual(out.libraryThumb.phHidden, true);
    await shot('52-thumbnail-library.png');
    // invalidate by changing the PDF file
    const pdfBefore = fs.readFileSync(fPdf);
    fs.appendFileSync(fPdf, '\n% thumbnail invalidation change\n', 'latin1');
    const staleThumb = await getThumbNode('r-pdf');
    assert.strictEqual(staleThumb.status, 404);
    assert.strictEqual(staleThumb.data.error, 'stale');
    await keyPress('Escape', 'Escape', 27, 0);
    await waitFor("document.getElementById('resourceLibraryModal').hidden", 5000, 'library closed 2');
    await clickSel('#btnResources');
    await waitFor("!document.getElementById('resourceLibraryModal').hidden", 5000, 'library open 3');
    await sleep(500);
    out.staleLibrary = await ev("const it=document.querySelector('#resourceLibraryList .item[data-resource-id=\"r-pdf\"]'); return {thumbVisible:Array.from(it.querySelectorAll('.res-thumb')).some(i=>!i.hidden&&i.naturalWidth>0), phVisible:!!(it.querySelector('.res-thumb-ph')&&!it.querySelector('.res-thumb-ph').hidden)};");
    assert.strictEqual(out.staleLibrary.thumbVisible, false, 'stale thumbnail not shown');
    assert.strictEqual(out.staleLibrary.phVisible, true);
    // regenerate via button
    await clickSel('#resourceLibraryList .item[data-resource-id="r-pdf"] button[data-action="thumb"]');
    const thumb2 = await waitNode(async () => { const t = await getThumbNode('r-pdf'); return t.status === 200 ? t : null; }, 15000, 'regenerated thumbnail');
    assert.strictEqual(thumb2.status, 200);
    const meta2 = JSON.parse(fs.readFileSync(path.join(thumbDir, 'r-pdf.json'), 'utf8'));
    assert.strictEqual(meta2.size, fs.statSync(fPdf).size, 'thumbnail meta tracks new size');
    await waitFor("const it=document.querySelector('#resourceLibraryList .item[data-resource-id=\"r-pdf\"]'); const img=it&&it.querySelector('.res-thumb'); return !!(img && !img.hidden && img.naturalWidth>0);", 10000, 'regenerated thumbnail visible');
    // clear thumbnails via confirm
    await clickSel('#btnClearThumbs');
    await waitFor("!document.getElementById('confirmModal').hidden", 5000, 'confirm open');
    await clickSel('#btnConfirmOk');
    await waitNode(async () => !fs.existsSync(path.join(thumbDir, 'r-pdf.png')) && !fs.existsSync(path.join(thumbDir, 'r-pdf.json')), 10000, 'thumbnails cleared');
    out.cleared = await ev("return {toast:document.getElementById('toast').textContent};");
    assert.ok(out.cleared.toast.includes('已清理'));
    await keyPress('Escape', 'Escape', 27, 0);
    await waitFor("document.getElementById('resourceLibraryModal').hidden", 5000, 'library closed 3');
    // restore original pdf bytes for readonly test (mtime/size change makes index/thumbnail stale, that's fine)
    fs.writeFileSync(fPdf, pdfBefore);
    assert.strictEqual(fs.existsSync(path.join(thumbDir, 'r-pdf.png')), false, 'no thumbnail for r-pdf before readonly test');

    /* ---------- 22) readonly server: read + search existing index; no writes/cache ---------- */
    const roPort = await freePort();
    const RO_BASE = 'http://127.0.0.1:' + roPort + '/';
    roServer = startServer(roPort, dataDir, ['--readonly']);
    const roHealth = await waitHealth(RO_BASE, 10000);
    assert.strictEqual(roHealth.readonly, true);
    await navigate(RO_BASE);
    out.readonly = await ev("return {readonly:__v4.state.readonly, serverReadonly:__v4.state.serverReadonly, badgeHidden:document.getElementById('readonlyBadge').hidden, bannerHidden:document.getElementById('readonlyBanner').hidden, idxDisabled:['btnIndexUpdate','btnIndexRebuild','btnIndexClear'].map(id=>document.getElementById(id).disabled), indexExists:__v4.state.textIndex.exists, count:Object.keys(__v4.state.textIndex.index.resources).length};");
    assert.strictEqual(out.readonly.readonly, true);
    assert.strictEqual(out.readonly.badgeHidden, false);
    assert.strictEqual(out.readonly.bannerHidden, false);
    assert.deepStrictEqual(out.readonly.idxDisabled, [true, true, true], 'index buttons disabled in readonly');
    assert.strictEqual(out.readonly.indexExists, true);
    assert.strictEqual(out.readonly.count, 7);
    await setSearch('photon');
    out.readonlySearch = await ev("return {hits:Array.from(document.querySelectorAll('.search-row.search-hit')).map(r=>r.dataset.resourceId), hint:!!document.querySelector('.search-hint')};");
    assert.strictEqual(out.readonlySearch.hits.length, 3, 'existing index searchable in readonly');
    assert.strictEqual(out.readonlySearch.hint, false);
    // open reader from search hit in readonly
    await clickSel('.search-hit[data-resource-id="r-pdf"][data-page="2"]');
    const stRo = await waitReader("s.open && s.rendered && !s.rendering && s.page === 2", 20000, 'readonly reader');
    assert.strictEqual(stRo.page, 2);
    await sleep(900);
    assert.strictEqual(fs.existsSync(path.join(thumbDir, 'r-pdf.png')), false, 'readonly does not write thumbnail cache');
    assert.strictEqual(fs.existsSync(path.join(thumbDir, 'r-pdf.json')), false, 'readonly does not write thumbnail meta');
    const roThumb = await getThumbNode('r-pdf');
    assert.strictEqual(roThumb.status, 404);
    await keyPress('Escape', 'Escape', 27, 0);
    await waitReader("!s.open", 6000, 'readonly reader close');
    // readonly write attempts through the page API
    out.readonlyWrites = await ev([
      "const r1=await fetch('/api/text-index',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({index:__v4.state.textIndex.index})});",
      "const r2=await fetch('/api/resources/thumbnail',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'r-pdf',png:'AAAA'})});",
      "const r3=await fetch('/api/text-index/clear',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});",
      "const r4=await fetch('/api/cache/thumbnails/clear',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});",
      "return [r1.status,r2.status,r3.status,r4.status];"
    ].join('\n'));
    assert.deepStrictEqual(out.readonlyWrites, [403, 403, 403, 403]);
    // library buttons disabled in readonly
    await clickSel('#btnResources');
    await waitFor("!document.getElementById('resourceLibraryModal').hidden", 5000, 'ro library open');
    await sleep(350);
    out.roLibrary = await ev("const it=document.querySelector('#resourceLibraryList .item[data-resource-id=\"r-pdf\"]'); return {thumbDisabled:it.querySelector('button[data-action=\"thumb\"]').disabled, clearDisabled:document.getElementById('btnClearThumbs').disabled, readDisabled:it.querySelector('button[data-action=\"read\"]').disabled};");
    assert.strictEqual(out.roLibrary.thumbDisabled, true);
    assert.strictEqual(out.roLibrary.clearDisabled, true);
    assert.strictEqual(out.roLibrary.readDisabled, false, 'readonly can still read');
    await keyPress('Escape', 'Escape', 27, 0);
    await waitFor("document.getElementById('resourceLibraryModal').hidden", 5000, 'ro library closed');
    await shot('53-readonly-pdf-search.png');
    assert.strictEqual(sha256File(knowledgePath), seedHash, 'readonly leaves knowledge untouched');

    /* ---------- 23) readonly + no index: hint, no in-memory build button ---------- */
    const ro2Dir = path.join(tmpRoot, 'data-ro2');
    fs.mkdirSync(ro2Dir, { recursive: true });
    fs.copyFileSync(knowledgePath, path.join(ro2Dir, 'knowledge.json'));
    const ro2Port = await freePort();
    const RO2_BASE = 'http://127.0.0.1:' + ro2Port + '/';
    ro2Server = startServer(ro2Port, ro2Dir, ['--readonly']);
    await waitHealth(RO2_BASE, 10000);
    await navigate(RO2_BASE);
    await setSearch('photon');
    out.ro2 = await ev("return {hint:document.querySelector('.search-hint')?document.querySelector('.search-hint').textContent:'', hintBtn:document.querySelector('.search-hint button')?document.querySelector('.search-hint button').textContent:null, indexExists:__v4.state.textIndex.exists, nodeRows:document.querySelectorAll('.search-row[data-kind=\"node\"]').length};");
    assert.ok(out.ro2.hint.includes('只读模式') && out.ro2.hint.includes('不能建立索引'), 'readonly no-index hint: ' + out.ro2.hint);
    assert.strictEqual(out.ro2.hintBtn, null, 'no build button in readonly');
    assert.strictEqual(out.ro2.indexExists, false);
    assert.ok(out.ro2.nodeRows >= 1, 'title search still works in readonly without index');
    assert.strictEqual(fs.existsSync(path.join(ro2Dir, 'index')), false, 'readonly never creates index dir');

    /* ---------- 24) offline/no-external-request + data isolation ---------- */
    const allowed = [BASE, RO_BASE, RO2_BASE];
    const external = networkUrls.filter((u) => {
      if (!u || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('about:')) return false;
      return !allowed.some((b) => u.startsWith(b));
    });
    assert.deepStrictEqual(external, [], 'no external network requests: ' + JSON.stringify(external.slice(0, 5)));
    const vendorReqs = networkUrls.filter((u) => u.indexOf('/vendor/pdfjs/') >= 0);
    assert.ok(vendorReqs.some((u) => u.endsWith('/vendor/pdfjs/pdf.min.js')), 'PDF.js loaded from local vendor');
    out.network = { total: networkUrls.length, vendor: Array.from(new Set(vendorReqs.map((u) => u.replace(/^https?:\/\/[^/]+/, '')))), external: external.length };
    const realAfter = snapshotRealData();
    assert.deepStrictEqual(realAfter, realBefore, 'real data/v4 and old v3 untouched');
    out.realDataIsolation = { v4Files: realBefore.v4 ? Object.keys(realBefore.v4).length : 0, v3Hash: realBefore.v3 ? realBefore.v3.hash.slice(0, 16) : null, unchanged: true };
    out.errors = errors;
    assert.strictEqual(errors.length, 0, 'console/runtime errors: ' + JSON.stringify(errors));
    console.log(JSON.stringify(out, null, 2));
    console.log('v4 phase5b browser smoke OK');
  } finally {
    try { if (ws) ws.close(); } catch (e) { /* ignore */ }
    try { if (edge) edge.kill(); } catch (e) { /* ignore */ }
    await stopServer(ro2Server);
    await stopServer(roServer);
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
