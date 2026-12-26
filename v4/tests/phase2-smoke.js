#!/usr/bin/env node
'use strict';
/*
 * v4 Phase 2 — headless Edge smoke test + screenshots.
 * Uses a temporary data directory and temporary source files (never data/v4 or v3 data),
 * starts server with --disable-picker --dry-open (no real dialog / no real program launch),
 * drives the UI through CDP and verifies preview / safe markdown / image / pdf hint /
 * missing + relocate / linked <-> managed / pendingCleanup + cleanup / readonly.
 * Saves 5+ new PNGs into v4/screenshots/ (06..11), cleans up server/browser/profile/temp.
 * Usage: node tests/phase2-smoke.js [edgePath]
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const zlib = require('zlib');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const SHOTS = path.join(ROOT, 'screenshots');
const EDGE = process.argv[2] || process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v4-phase2-smoke-'));
const dataDir = path.join(tmpRoot, 'data');
const srcDir = path.join(tmpRoot, 'src');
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
/* tiny PNG encoder (RGB, no external deps) */
function crc32(buf) {
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n += 1) {
    let c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function makePng(w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y += 1) {
    const off = y * (w * 3 + 1);
    raw[off] = 0;
    for (let x = 0; x < w; x += 1) {
      const p = off + 1 + x * 3;
      raw[p] = Math.floor(60 + 180 * x / w);
      raw[p + 1] = Math.floor(70 + 150 * y / h);
      raw[p + 2] = 190;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))
  ]);
}

(async function main() {
  fs.mkdirSync(srcDir, { recursive: true });
  const notePath = path.join(srcDir, 'note.txt');
  fs.writeFileSync(notePath, '\uFEFF感知是认识的起点。\n第二行：linked 文本预览。', 'utf8');
  const mdPath = path.join(srcDir, 'doc.md');
  fs.writeFileSync(mdPath, [
    '# 安全渲染测试',
    '',
    '段落 **粗体** 与 *斜体* 以及 `code`。',
    '',
    '- 项一',
    '- 项二',
    '',
    '> 引用块',
    '',
    '<script>window.__xss = 1;</script>',
    '',
    '<img src=x onerror="window.__xss = 2;">',
    '',
    '[安全链接](https://example.test/ok) [危险链接](javascript:alert(1))'
  ].join('\n'), 'utf8');
  const imgPath = path.join(srcDir, 'pic.png');
  fs.writeFileSync(imgPath, makePng(320, 200));
  const pdfPath = path.join(srcDir, 'paper.pdf');
  fs.writeFileSync(pdfPath, '%PDF-1.4\n% fake pdf for smoke\n', 'utf8');
  const managedSrcPath = path.join(srcDir, 'managed-source.txt');
  fs.writeFileSync(managedSrcPath, '这是新建并复制到托管目录的文本。', 'utf8');
  const relocatedPath = path.join(srcDir, 'relocated.txt');
  fs.writeFileSync(relocatedPath, '重新定位后的文本。\n第二行。', 'utf8');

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
    assert.strictEqual(health.phase, 2, 'health phase 2');
    assert.strictEqual(health.features.picker, false, 'picker disabled via CLI');

    edge = spawn(EDGE, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars',
      '--window-size=1440,900', '--remote-debugging-port=' + cdpPort,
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
      await sleep(400);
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
      await sleep(300);
      await waitFor('window.__v4 && window.__v4.state.ready', 10000);
      await sleep(300);
    }

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    const out = {};
    await navigate(BASE);

    // helpers injected per-eval (page context)
    const SETVAL = "const setVal=(id,v)=>{const el=document.getElementById(id); el.value=v; el.dispatchEvent(new Event('change',{bubbles:true}));};";
    const WAIT_SAVED = "for(let i=0;i<80;i++){ if(!__v4.state.saving && !__v4.state.dirty) break; await new Promise(r=>setTimeout(r,100)); }";
    const OPEN_NEW_RES = "document.getElementById('btnNewResource').click(); await new Promise(r=>setTimeout(r,90));";

    // 1) root node + linked txt / markdown / image / pdf resources
    out.setup = await ev([
      SETVAL,
      "document.getElementById('btnNewRoot').click(); await new Promise(r=>setTimeout(r,80));",
      "setVal('nodeTitle','资源节点');",
      "__v4.selectNode('n-001'); await new Promise(r=>setTimeout(r,60));",
      // txt linked
      OPEN_NEW_RES,
      "setVal('resKind','txt');",
      "const txtPathFieldVisible=!document.querySelector('#resourceModal [data-loc=\"path\"]').hidden;",
      "const managedRowVisible=!document.getElementById('resManagedField').hidden; const storageRowHidden=document.getElementById('resStorageField').hidden;",
      "document.getElementById('resTitle').value='链接文本'; document.getElementById('locPath').value=" + JSON.stringify(notePath) + ";",
      "document.getElementById('btnResSave').click(); await new Promise(r=>setTimeout(r,180));",
      // markdown linked
      OPEN_NEW_RES,
      "setVal('resKind','markdown'); document.getElementById('resTitle').value='安全 Markdown'; document.getElementById('locPath').value=" + JSON.stringify(mdPath) + ";",
      "document.getElementById('btnResSave').click(); await new Promise(r=>setTimeout(r,180));",
      // image linked
      OPEN_NEW_RES,
      "setVal('resKind','image'); document.getElementById('resTitle').value='渐变图片'; document.getElementById('locPath').value=" + JSON.stringify(imgPath) + ";",
      "document.getElementById('btnResSave').click(); await new Promise(r=>setTimeout(r,180));",
      // pdf linked
      OPEN_NEW_RES,
      "setVal('resKind','pdf'); document.getElementById('resTitle').value='示例论文 PDF'; document.getElementById('locPath').value=" + JSON.stringify(pdfPath) + ";",
      "document.getElementById('btnResSave').click(); await new Promise(r=>setTimeout(r,180));",
      "document.getElementById('btnSave').click();" + WAIT_SAVED,
      "await __v4.refreshStatuses(); await new Promise(r=>setTimeout(r,150));",
      "const s=__v4.state; return {txtPathFieldVisible, managedRowVisible, storageRowHidden, resources:s.doc.resources.map(r=>({id:r.id,kind:r.kind,title:r.title,storage:r.storage,path:r.locator.path})), links:s.doc.nodeResourceLinks.length, revision:s.revision, statuses:Object.fromEntries(Object.entries(s.resourceStatus).map(([k,v])=>[k,{exists:v.exists,missing:v.missing,kind:v.kind}]))};"
    ].join('\n'));
    assert.strictEqual(out.setup.txtPathFieldVisible, true);
    assert.strictEqual(out.setup.managedRowVisible, true);
    assert.strictEqual(out.setup.storageRowHidden, true);
    assert.strictEqual(out.setup.resources.length, 4);
    assert.ok(out.setup.resources.every((r) => r.storage === 'linked'), 'all created as linked');
    assert.strictEqual(out.setup.statuses['res-001'].exists, true);
    assert.strictEqual(out.setup.statuses['res-001'].missing, false);
    assert.strictEqual(out.setup.statuses['res-003'].kind, 'file');
    assert.strictEqual(out.setup.statuses['res-004'].exists, true);

    // 2) TXT preview
    out.previewTxt = await ev([
      "await __v4.openPreview('res-001'); await new Promise(r=>setTimeout(r,120));",
      "const pre=document.querySelector('#previewBody .preview-pre');",
      "const r={open:!document.getElementById('previewModal').hidden, title:document.getElementById('previewTitle').textContent, text:pre?pre.textContent:null, firstCode:pre?pre.textContent.charCodeAt(0):null, hasNotice:!!document.querySelector('#previewBody .preview-notice')};",
      "return r;"
    ].join('\n'));
    assert.strictEqual(out.previewTxt.open, true);
    assert.ok(out.previewTxt.text.includes('感知是认识的起点'));
    assert.notStrictEqual(out.previewTxt.firstCode, 0xFEFF, 'BOM stripped by server');
    assert.strictEqual(out.previewTxt.hasNotice, false);
    await shot('06-preview-txt.png');
    await ev("__v4.closePreview(); return true;");

    // 3) Markdown safe rendering (XSS / raw HTML / links)
    out.previewMd = await ev([
      "await __v4.openPreview('res-002'); await new Promise(r=>setTimeout(r,150));",
      "const md=document.querySelector('#previewBody .md-body');",
      "const anchors=[...md.querySelectorAll('a')].map(a=>({href:a.getAttribute('href'),target:a.getAttribute('target'),rel:a.getAttribute('rel'),text:a.textContent}));",
      "return {h1:md.querySelector('h1')?md.querySelector('h1').textContent:null, strong:md.querySelector('strong')?md.querySelector('strong').textContent:null, em:md.querySelector('em')?md.querySelector('em').textContent:null, code:md.querySelector('code')?md.querySelector('code').textContent:null, li:[...md.querySelectorAll('li')].map(x=>x.textContent), blockquote:md.querySelector('blockquote')?md.querySelector('blockquote').textContent:null, xss:window.__xss===undefined?null:window.__xss, dangerousTags:md.querySelectorAll('script,img,iframe,svg,style').length, anchors, html:md.innerHTML};"
    ].join('\n'));
    assert.strictEqual(out.previewMd.h1, '安全渲染测试');
    assert.strictEqual(out.previewMd.strong, '粗体');
    assert.strictEqual(out.previewMd.em, '斜体');
    assert.strictEqual(out.previewMd.code, 'code');
    assert.deepStrictEqual(out.previewMd.li, ['项一', '项二']);
    assert.strictEqual(out.previewMd.blockquote, '引用块');
    assert.strictEqual(out.previewMd.xss, null, 'script in markdown must not execute');
    assert.strictEqual(out.previewMd.dangerousTags, 0, 'no script/img/iframe/svg/style elements');
    assert.strictEqual(out.previewMd.anchors.length, 1, 'only http/https link becomes anchor');
    assert.strictEqual(out.previewMd.anchors[0].href, 'https://example.test/ok');
    assert.strictEqual(out.previewMd.anchors[0].target, '_blank');
    assert.ok(out.previewMd.anchors[0].rel.includes('noopener'));
    assert.ok(out.previewMd.html.includes('&lt;script&gt;'), 'raw script escaped');
    assert.ok(out.previewMd.html.includes('危险链接 (javascript:alert(1))'), 'unsafe link rendered as text');
    await shot('07-preview-markdown.png');
    await ev("__v4.closePreview(); return true;");

    // 4) Image preview
    out.previewImg = await ev([
      "await __v4.openPreview('res-003');",
      "for(let i=0;i<40;i++){ const im=document.querySelector('#previewBody .preview-image'); if(im && im.complete && im.naturalWidth>0) break; await new Promise(r=>setTimeout(r,80)); }",
      "const im=document.querySelector('#previewBody .preview-image');",
      "return {open:!document.getElementById('previewModal').hidden, hasImg:!!im, w:im?im.naturalWidth:0, h:im?im.naturalHeight:0, blobSrc:im?im.src.startsWith('blob:'):false};"
    ].join('\n'));
    assert.strictEqual(out.previewImg.hasImg, true);
    assert.strictEqual(out.previewImg.w, 320);
    assert.strictEqual(out.previewImg.h, 200);
    assert.strictEqual(out.previewImg.blobSrc, true);
    await shot('08-preview-image.png');
    await ev("__v4.closePreview(); return true;");

    // 5) PDF hint + open button (dry-open, no real launch)
    out.previewPdf = await ev([
      "await __v4.openPreview('res-004'); await new Promise(r=>setTimeout(r,120));",
      "const msg=document.querySelector('#previewBody .preview-message');",
      "const openBtn=document.getElementById('btnPreviewOpen'); const btnVisible=!openBtn.hidden;",
      "openBtn.click(); await new Promise(r=>setTimeout(r,220));",
      "const toastEl=document.getElementById('toast');",
      "return {msg:msg?msg.textContent:null, btnVisible, toast:toastEl?toastEl.textContent:'', modalStillOpen:!document.getElementById('previewModal').hidden};"
    ].join('\n'));
    assert.ok(out.previewPdf.msg.includes('PDF 不内嵌预览'), 'pdf preview shows open hint');
    assert.strictEqual(out.previewPdf.btnVisible, true);
    assert.ok(out.previewPdf.toast.includes('dry-run'), 'open used dry-run mode: ' + out.previewPdf.toast);
    await ev("__v4.closePreview(); return true;");

    // 6) missing -> status badge -> preview error -> relocate -> preview new content
    fs.unlinkSync(notePath);
    out.missing = await ev([
      "document.getElementById('btnRefreshStatus').click();",
      "for(let i=0;i<30;i++){ const st=__v4.state.resourceStatus['res-001']; if(st && st.missing) break; await new Promise(r=>setTimeout(r,100)); }",
      "const st=__v4.state.resourceStatus['res-001'];",
      "const nodeCard=document.querySelector('.node-card[data-id=\"n-001\"]');",
      "const badge=nodeCard?nodeCard.querySelector('.badge.missing'):null;",
      "document.getElementById('btnResources').click(); await new Promise(r=>setTimeout(r,180));",
      "const libItem=document.querySelector('#resourceLibraryList .item[data-resource-id=\"res-001\"]');",
      "const libTag=libItem?libItem.querySelector('.status-tag.missing'):null;",
      "document.querySelector('#resourceLibraryModal [data-close=\"resourceLibraryModal\"]').click();",
      "await __v4.openPreview('res-001'); await new Promise(r=>setTimeout(r,180));",
      "const err=document.querySelector('#previewBody .preview-error'); const relocBtn=err?err.querySelector('.btn'):null;",
      "return {missing:st.missing, exists:st.exists, nodeBadge:badge?badge.textContent:null, libTag:libTag?libTag.textContent:null, errText:err?err.textContent:null, hasRelocBtn:!!relocBtn};"
    ].join('\n'));
    assert.strictEqual(out.missing.missing, true);
    assert.strictEqual(out.missing.exists, false);
    assert.ok(out.missing.nodeBadge && out.missing.nodeBadge.includes('缺失'), 'node shows missing badge');
    assert.ok(out.missing.libTag && out.missing.libTag.includes('缺失'), 'library shows missing tag');
    assert.ok(out.missing.errText && out.missing.errText.includes('缺失'), 'preview shows missing error');
    assert.strictEqual(out.missing.hasRelocBtn, true, 'preview error offers relocate');
    out.relocateOpen = await ev([
      "document.querySelector('#previewBody .preview-error .btn').click(); await new Promise(r=>setTimeout(r,180));",
      "return {opened:!document.getElementById('relocateModal').hidden, current:document.getElementById('relocateCurrent').textContent, previewHidden:document.getElementById('previewModal').hidden};"
    ].join('\n'));
    assert.strictEqual(out.relocateOpen.opened, true, 'preview error relocate button opens modal');
    assert.strictEqual(out.relocateOpen.previewHidden, true);
    assert.ok(out.relocateOpen.current.includes('文件缺失') || out.relocateOpen.current.includes(notePath), 'relocate shows current state');
    await shot('09-missing-relocate.png');
    out.relocate = await ev([
      "document.getElementById('relocatePath').value=" + JSON.stringify(relocatedPath) + ";",
      "await __v4.saveRelocateModal(); await new Promise(r=>setTimeout(r,250));",
      "const s=__v4.state; const res=s.doc.resources.find(r=>r.id==='res-001');",
      "return {modalHidden:document.getElementById('relocateModal').hidden, dirty:s.dirty, path:res.locator.path, storage:res.storage, status:s.resourceStatus['res-001'], revision:s.revision};"
    ].join('\n'));
    assert.strictEqual(out.relocate.path, relocatedPath);
    assert.strictEqual(out.relocate.storage, 'linked');
    assert.strictEqual(out.relocate.dirty, false, 'relocate auto-saved');
    assert.strictEqual(out.relocate.status.missing, false);
    assert.strictEqual(out.relocate.status.exists, true);
    out.previewAfterRelocate = await ev([
      "await __v4.openPreview('res-001'); await new Promise(r=>setTimeout(r,150));",
      "const pre=document.querySelector('#previewBody .preview-pre'); const t=pre?pre.textContent:'';",
      "__v4.closePreview(); return {text:t};"
    ].join('\n'));
    assert.ok(out.previewAfterRelocate.text.includes('重新定位后的文本'));

    // 7) convert existing linked -> managed (row/API path), source preserved
    out.convert = await ev([
      "await __v4.convertToManaged('res-001'); await new Promise(r=>setTimeout(r,300));",
      "const s=__v4.state; const res=s.doc.resources.find(r=>r.id==='res-001');",
      "await __v4.openPreview('res-001'); await new Promise(r=>setTimeout(r,150));",
      "const pre=document.querySelector('#previewBody .preview-pre'); const t=pre?pre.textContent:'';",
      "__v4.closePreview();",
      "return {storage:res.storage, locator:res.locator, size:res.size, hash:res.hash, dirty:s.dirty, previewText:t};"
    ].join('\n'));
    assert.strictEqual(out.convert.storage, 'managed');
    assert.ok(/^res-001\//.test(out.convert.locator.path), 'managed relative path: ' + out.convert.locator.path);
    assert.strictEqual(out.convert.locator.originalPath, relocatedPath);
    assert.ok(out.convert.hash && out.convert.hash.startsWith('sha256:'), 'hash computed');
    assert.strictEqual(out.convert.dirty, false, 'convert auto-saved');
    assert.ok(out.convert.previewText.includes('重新定位后的文本'));
    const managedRel = out.convert.locator.path;
    assert.strictEqual(fs.existsSync(path.join(dataDir, 'files', managedRel)), true, 'managed copy exists in files/');
    assert.strictEqual(fs.existsSync(relocatedPath), true, 'original external file preserved after managed copy');

    // 8) new managed resource via modal (copy before save) + delete -> pendingCleanup -> cancel -> confirm
    out.newManaged = await ev([
      SETVAL,
      "__v4.selectNode('n-001'); await new Promise(r=>setTimeout(r,60));",
      OPEN_NEW_RES,
      "setVal('resKind','txt'); document.getElementById('resTitle').value='托管草稿'; document.getElementById('locPath').value=" + JSON.stringify(managedSrcPath) + ";",
      "const cb=document.getElementById('resManagedCopy'); cb.checked=true; cb.dispatchEvent(new Event('change',{bubbles:true}));",
      "document.getElementById('btnResSave').click();",
      "for(let i=0;i<60;i++){ if(document.getElementById('resourceModal').hidden && __v4.state.doc.resources.length===5) break; await new Promise(r=>setTimeout(r,100)); }",
      "document.getElementById('btnSave').click();" + WAIT_SAVED,
      "await __v4.refreshStatuses(); await new Promise(r=>setTimeout(r,150));",
      "const s=__v4.state; const res=s.doc.resources[s.doc.resources.length-1];",
      "return {id:res.id, storage:res.storage, locator:res.locator, originalName:res.meta&&res.meta.originalName, modalHidden:document.getElementById('resourceModal').hidden, revision:s.revision};"
    ].join('\n'));
    assert.strictEqual(out.newManaged.storage, 'managed');
    assert.strictEqual(out.newManaged.originalName, 'managed-source.txt');
    assert.ok(out.newManaged.locator.path.startsWith(out.newManaged.id + '/'));
    assert.strictEqual(out.newManaged.modalHidden, true);
    const newManagedFile = path.join(dataDir, 'files', out.newManaged.locator.path);
    assert.strictEqual(fs.existsSync(newManagedFile), true, 'new managed file copied to files/');
    assert.strictEqual(fs.existsSync(managedSrcPath), true, 'source file kept');
    const newManagedId = out.newManaged.id;

    // delete managed resource through library UI -> pendingCleanup entry, file still on disk
    out.deleteManaged = await ev([
      "document.getElementById('btnResources').click(); await new Promise(r=>setTimeout(r,180));",
      "const item=document.querySelector('#resourceLibraryList .item[data-resource-id=\"" + newManagedId + "\"]');",
      "const delBtn=[...item.querySelectorAll('.btn')].find(b=>b.textContent.includes('删除资源')); delBtn.click();",
      "for(let i=0;i<40;i++){ if(!document.getElementById('confirmModal').hidden) break; await new Promise(r=>setTimeout(r,50)); }",
      "const confirmText=document.getElementById('confirmText').textContent;",
      "document.getElementById('btnConfirmOk').click();",
      "for(let i=0;i<40;i++){ if(!__v4.state.doc.resources.find(r=>r.id===\"" + newManagedId + "\")) break; await new Promise(r=>setTimeout(r,50)); }",
      "document.getElementById('btnSave').click();" + WAIT_SAVED,
      "for(let i=0;i<40;i++){ if(__v4.state.doc.pendingCleanup.length===1 && document.querySelectorAll('#pendingCleanupList .item').length===1) break; await new Promise(r=>setTimeout(r,50)); }",
      "const s=__v4.state; return {confirmText, resources:s.doc.resources.map(r=>r.id), pending:s.doc.pendingCleanup, pendingCount:document.getElementById('pendingCount').textContent, pendingRows:document.querySelectorAll('#pendingCleanupList .item').length, dirty:s.dirty};"
    ].join('\n'));
    assert.ok(out.deleteManaged.confirmText.includes('待清理'), 'delete confirm explains pendingCleanup');
    assert.strictEqual(out.deleteManaged.resources.includes(newManagedId), false);
    assert.strictEqual(out.deleteManaged.pending.length, 1);
    assert.strictEqual(out.deleteManaged.pending[0].relativePath, out.newManaged.locator.path);
    assert.strictEqual(fs.existsSync(newManagedFile), true, 'managed file NOT deleted on resource delete');
    assert.strictEqual(out.deleteManaged.pendingRows, 1);
    assert.strictEqual(out.deleteManaged.pendingCount, '(1)');
    await shot('10-managed-cleanup.png');

    // cancel cleanup -> file kept, pending kept
    out.cleanupCancel = await ev([
      "const entryId=__v4.state.doc.pendingCleanup[0].id;",
      "const p=__v4.confirmCleanup(entryId); await new Promise(r=>setTimeout(r,150));",
      "const confirmText=document.getElementById('confirmText').textContent;",
      "document.getElementById('btnConfirmCancel').click(); await p; await new Promise(r=>setTimeout(r,150));",
      "return {confirmText, pending:__v4.state.doc.pendingCleanup.length, pendingCount:document.getElementById('pendingCount').textContent};"
    ].join('\n'));
    assert.ok(out.cleanupCancel.confirmText.includes('不可撤销'), 'cleanup confirm warns irreversible');
    assert.strictEqual(out.cleanupCancel.pending, 1);
    assert.strictEqual(fs.existsSync(newManagedFile), true, 'cancel cleanup keeps file');

    // confirm cleanup -> file removed, pending removed, auto-saved
    out.cleanupConfirm = await ev([
      "const entryId=__v4.state.doc.pendingCleanup[0].id;",
      "const p=__v4.confirmCleanup(entryId); await new Promise(r=>setTimeout(r,150));",
      "document.getElementById('btnConfirmOk').click(); await p; await new Promise(r=>setTimeout(r,220));",
      "const s=__v4.state; return {pending:s.doc.pendingCleanup.length, pendingCount:document.getElementById('pendingCount').textContent, pendingRows:document.querySelectorAll('#pendingCleanupList .item').length, dirty:s.dirty, revision:s.revision};"
    ].join('\n'));
    assert.strictEqual(out.cleanupConfirm.pending, 0);
    assert.strictEqual(out.cleanupConfirm.pendingCount, '(0)');
    assert.strictEqual(out.cleanupConfirm.pendingRows, 0);
    assert.strictEqual(out.cleanupConfirm.dirty, false, 'cleanup auto-saved');
    assert.strictEqual(fs.existsSync(newManagedFile), false, 'cleanup deleted managed file');
    assert.strictEqual(fs.existsSync(managedSrcPath), true, 'cleanup never touches source file');

    // delete linked PDF resource -> external file kept, no pendingCleanup entry
    out.deleteLinked = await ev([
      "const item=document.querySelector('#resourceLibraryList .item[data-resource-id=\"res-004\"]');",
      "const delBtn=[...item.querySelectorAll('.btn')].find(b=>b.textContent.includes('删除资源')); delBtn.click(); await new Promise(r=>setTimeout(r,160));",
      "const confirmText=document.getElementById('confirmText').textContent;",
      "document.getElementById('btnConfirmOk').click(); await new Promise(r=>setTimeout(r,260));",
      "document.getElementById('btnSave').click();" + WAIT_SAVED,
      "const s=__v4.state; return {confirmText, hasRes4:!!s.doc.resources.find(r=>r.id==='res-004'), pending:s.doc.pendingCleanup.length};"
    ].join('\n'));
    assert.ok(out.deleteLinked.confirmText.includes('不会删除任何外部文件'), 'linked delete confirm');
    assert.strictEqual(out.deleteLinked.hasRes4, false);
    assert.strictEqual(out.deleteLinked.pending, 0);
    assert.strictEqual(fs.existsSync(pdfPath), true, 'linked external file preserved after resource delete');

    // 9) second managed resource -> delete -> cleanup all via button
    out.cleanupAll = await ev([
      SETVAL,
      "document.querySelector('#resourceLibraryModal [data-close=\"resourceLibraryModal\"]').click();",
      "__v4.selectNode('n-001'); await new Promise(r=>setTimeout(r,60));",
      OPEN_NEW_RES,
      "setVal('resKind','txt'); document.getElementById('resTitle').value='托管草稿二'; document.getElementById('locPath').value=" + JSON.stringify(managedSrcPath) + ";",
      "const cb=document.getElementById('resManagedCopy'); cb.checked=true; cb.dispatchEvent(new Event('change',{bubbles:true}));",
      "document.getElementById('btnResSave').click();",
      "for(let i=0;i<60;i++){ if(document.getElementById('resourceModal').hidden && __v4.state.doc.resources.length===4) break; await new Promise(r=>setTimeout(r,100)); }",
      "document.getElementById('btnSave').click();" + WAIT_SAVED,
      "const added=__v4.state.doc.resources[__v4.state.doc.resources.length-1];",
      "document.getElementById('btnResources').click(); await new Promise(r=>setTimeout(r,160));",
      "const item=document.querySelector('#resourceLibraryList .item[data-resource-id=\"'+added.id+'\"]');",
      "const delBtn=[...item.querySelectorAll('.btn')].find(b=>b.textContent.includes('删除资源')); delBtn.click();",
      "for(let i=0;i<40;i++){ if(!document.getElementById('confirmModal').hidden) break; await new Promise(r=>setTimeout(r,50)); }",
      "document.getElementById('btnConfirmOk').click();",
      "for(let i=0;i<40;i++){ if(!__v4.state.doc.resources.find(r=>r.id===added.id)) break; await new Promise(r=>setTimeout(r,50)); }",
      "document.getElementById('btnSave').click();" + WAIT_SAVED,
      "for(let i=0;i<40;i++){ if(__v4.state.doc.pendingCleanup.length===1) break; await new Promise(r=>setTimeout(r,50)); }",
      "const p=__v4.confirmCleanupAll(); await new Promise(r=>setTimeout(r,80));",
      "const confirmText=document.getElementById('confirmText').textContent;",
      "document.getElementById('btnConfirmOk').click(); await p; await new Promise(r=>setTimeout(r,240));",
      "const s=__v4.state; return {addedId:added.id, addedPath:added.locator.path, addedStorage:added.storage, confirmText, pending:s.doc.pendingCleanup.length, pendingCount:document.getElementById('pendingCount').textContent, dirty:s.dirty};"
    ].join('\n'));
    assert.ok(out.cleanupAll.confirmText.includes('清理全部'), 'cleanup-all confirm text');
    assert.strictEqual(out.cleanupAll.pending, 0);
    assert.strictEqual(out.cleanupAll.pendingCount, '(0)');
    assert.strictEqual(out.cleanupAll.dirty, false);
    assert.strictEqual(fs.existsSync(path.join(dataDir, 'files', out.cleanupAll.addedPath)), false, 'cleanup-all removed file');
    assert.strictEqual(fs.existsSync(managedSrcPath), true, 'cleanup-all never touches source');

    // 10) screenshot relocate modal? reopen relocate modal state for managed res-001 to document it
    // (already verified relocate flow); close library, take readonly screenshot below.

    // verify disk state before readonly
    const savedDoc = JSON.parse(fs.readFileSync(path.join(dataDir, 'knowledge.json'), 'utf8'));
    out.disk = {
      revision: savedDoc.revision,
      resources: savedDoc.resources.map((r) => ({ id: r.id, kind: r.kind, storage: r.storage, path: r.locator.path })),
      pendingCleanup: savedDoc.pendingCleanup,
      filesDirExists: fs.existsSync(path.join(dataDir, 'files'))
    };
    assert.strictEqual(savedDoc.pendingCleanup.length, 0);
    assert.strictEqual(savedDoc.resources.find((r) => r.id === 'res-001').storage, 'managed');

    // 11) readonly: preview/open/status allowed; edit/copy/relocate/cleanup blocked
    await navigate(BASE + '?readonly=1');
    await waitFor('Object.keys(window.__v4.state.resourceStatus).length > 0', 5000);
    out.readonly = await ev([
      "const s=__v4.state;",
      "await __v4.openPreview('res-002'); await new Promise(r=>setTimeout(r,180));",
      "const md=document.querySelector('#previewBody .md-body'); const previewOk=!!md && md.textContent.includes('安全渲染测试');",
      "await new Promise(r=>setTimeout(r,80));",
      "return {readonly:s.readonly, banner:document.getElementById('readonlyBanner').textContent, previewOk, xss:window.__xss===undefined?null:window.__xss};"
    ].join('\n'));
    assert.strictEqual(out.readonly.readonly, true);
    assert.ok(out.readonly.banner.includes('预览'), 'readonly banner mentions preview allowed');
    assert.strictEqual(out.readonly.previewOk, true, 'preview works in readonly');
    assert.strictEqual(out.readonly.xss, null);
    await shot('11-readonly-preview.png');
    out.readonlyActions = await ev([
      "__v4.closePreview();",
      "await __v4.openPreview('res-001'); await new Promise(r=>setTimeout(r,160));",
      "const pre=document.querySelector('#previewBody .preview-pre'); const managedPreview=pre?pre.textContent.includes('重新定位后的文本'):false;",
      "__v4.closePreview();",
      "document.getElementById('btnResources').click(); await new Promise(r=>setTimeout(r,180));",
      "const mdItem=document.querySelector('#resourceLibraryList .item[data-resource-id=\"res-002\"]');",
      "const mdBtns=[...mdItem.querySelectorAll('.btn')].map(b=>({t:b.textContent,disabled:b.disabled}));",
      "const refreshDisabled=document.getElementById('btnRefreshStatus').disabled;",
      "document.querySelector('#resourceLibraryModal [data-close=\"resourceLibraryModal\"]').click();",
      "await __v4.convertToManaged('res-002'); await new Promise(r=>setTimeout(r,180));",
      "const res2=__v4.state.doc.resources.find(r=>r.id==='res-002');",
      "__v4.openRelocateModal('res-002'); await new Promise(r=>setTimeout(r,80));",
      "const relocHidden=document.getElementById('relocateModal').hidden;",
      "await __v4.openResource('res-001'); await new Promise(r=>setTimeout(r,200));",
      "const toastEl=document.getElementById('toast'); const openToast=toastEl?toastEl.textContent:'';",
      "return {managedPreview, mdBtns, refreshDisabled, storageAfterAttempt:res2.storage, relocHidden, openToast};"
    ].join('\n'));
    assert.strictEqual(out.readonlyActions.managedPreview, true, 'managed preview works in readonly');
    assert.strictEqual(out.readonlyActions.refreshDisabled, false, 'status refresh allowed in readonly');
    const btnMap = Object.fromEntries(out.readonlyActions.mdBtns.map((b) => [b.t, b.disabled]));
    assert.strictEqual(btnMap['预览'], false, 'preview button enabled in readonly');
    assert.strictEqual(btnMap['打开'], false, 'open button enabled in readonly');
    assert.strictEqual(btnMap['重新定位…'], true, 'relocate disabled in readonly');
    assert.strictEqual(btnMap['复制到托管目录'], true, 'copy-managed disabled in readonly');
    assert.strictEqual(btnMap['编辑'], true, 'edit disabled in readonly');
    assert.strictEqual(out.readonlyActions.storageAfterAttempt, 'linked', 'convert blocked in readonly');
    assert.strictEqual(out.readonlyActions.relocHidden, true, 'relocate modal blocked in readonly');
    assert.ok(out.readonlyActions.openToast.includes('dry-run'), 'open still allowed in readonly (dry-run)');

    // 12) back to normal for a relocate-modal screenshot? We already have 5 new shots (06..11 = 6).
    out.errors = errors;
    assert.deepStrictEqual(errors, [], '0 console errors / exceptions');

    console.log(JSON.stringify(out, null, 2));
    console.log('v4 phase2 browser smoke OK');
  } finally {
    try { if (ws) ws.close(); } catch (e) { /* ignore */ }
    let edgeExit = null;
    try {
      if (edge && edge.exitCode === null) {
        edgeExit = new Promise((res) => { edge.once('exit', res); setTimeout(res, 2500); });
        edge.kill();
      }
    } catch (e) { /* ignore */ }
    if (edgeExit) await edgeExit;
    await stopServer(server);
    await sleep(400);
    for (let i = 0; i < 8; i += 1) {
      try { if (fs.existsSync(tmpRoot)) fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch (e) { /* retry */ }
      if (!fs.existsSync(tmpRoot)) break;
      await sleep(400);
    }
  }
})().catch((e) => { console.error(e); process.exit(1); });
