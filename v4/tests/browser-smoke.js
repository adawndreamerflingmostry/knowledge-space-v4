#!/usr/bin/env node
'use strict';
/*
 * v4 Phase 1 — headless Edge smoke test + screenshots.
 * Spawns v4/server.js against a temporary data directory (never data/v4 or v3 data),
 * drives the UI through CDP, verifies persistence/backup/readonly/restart, saves PNGs
 * into v4/screenshots/, then cleans up server, browser, profile and temp data.
 * Usage: node tests/browser-smoke.js [edgePath]
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SHOTS = path.join(ROOT, 'screenshots');
const EDGE = process.argv[2] || process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CDP_PORT = 9231;
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v4-smoke-'));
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
    try {
      const r = await fetch(base + 'api/health');
      if (r.ok) return await r.json();
    } catch (e) { /* retry */ }
    await sleep(150);
  }
  throw new Error('server did not become healthy');
}

function startServer(port) {
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js'), '--port', String(port), '--data', dataDir], { stdio: ['ignore', 'pipe', 'pipe'] });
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

(async function main() {
  let server = null;
  let edge = null;
  let ws = null;
  const errors = [];
  try {
    const port = await freePort();
    const BASE = 'http://127.0.0.1:' + port + '/';
    server = startServer(port);
    const health = await waitHealth(BASE, 10000);
    if (health.version !== 4 || health.readonly !== false) throw new Error('unexpected health: ' + JSON.stringify(health));

    edge = spawn(EDGE, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars',
      '--window-size=1440,900', '--remote-debugging-port=' + CDP_PORT,
      '--user-data-dir=' + profile, 'about:blank'
    ], { stdio: 'ignore' });
    let wsUrl = null;
    for (let i = 0; i < 80 && !wsUrl; i += 1) {
      try {
        const list = await (await fetch('http://127.0.0.1:' + CDP_PORT + '/json/list')).json();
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
    async function navigate(url, waitExpr) {
      await send('Page.navigate', { url });
      await sleep(300);
      await waitFor(waitExpr || 'window.__v4 && window.__v4.state.ready', 10000);
      await sleep(250);
    }

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    const out = {};
    await navigate(BASE);
    out.empty = await ev("const s=__v4.state; return {ready:s.ready, exists:s.exists, revision:s.revision, nodes:s.doc.nodes.length, cards:document.querySelectorAll('.node-card').length, emptyVisible:!document.getElementById('emptyState').hidden, status:document.getElementById('saveStatus').textContent};");
    await shot('01-empty.png');

    // 1) create nodes: root -> child -> grandchild, sibling, second root
    out.create = await ev([
      "const setVal=(id,v)=>{const el=document.getElementById(id); el.value=v; el.dispatchEvent(new Event('change',{bubbles:true}));};",
      "document.getElementById('btnNewRoot').click(); await new Promise(r=>setTimeout(r,60));",
      "setVal('nodeTitle','认知科学'); setVal('nodeContent','研究心智与认知的基础节点');",
      "document.getElementById('nodeType').value='concept'; document.getElementById('nodeType').dispatchEvent(new Event('change',{bubbles:true}));",
      "document.querySelector('#palette .swatch[data-color=\"#5b8cff\"]').click();",
      "document.getElementById('btnNewChild').click(); await new Promise(r=>setTimeout(r,60));",
      "setVal('nodeTitle','感知'); setVal('nodeContent','认识的起点');",
      "document.getElementById('btnNewChild').click(); await new Promise(r=>setTimeout(r,60));",
      "setVal('nodeTitle','记忆'); setVal('nodeContent','经验的保持与提取');",
      "document.getElementById('nodeType').value='theory'; document.getElementById('nodeType').dispatchEvent(new Event('change',{bubbles:true}));",
      "const cards=[...document.querySelectorAll('.node-card')]; const byId=Object.fromEntries(cards.map(c=>[c.dataset.id,c.querySelector('.node-title').textContent]));",
      "const s=__v4.state; return {nodes:s.doc.nodes.map(n=>({id:n.id,title:n.title,parent:n.mapParentId,type:n.type,order:n.mapOrder})), cards:byId, selected:s.selectedId};"
    ].join('\n'));

    out.moreNodes = await ev([
      "const setVal=(id,v)=>{const el=document.getElementById(id); el.value=v; el.dispatchEvent(new Event('change',{bubbles:true}));};",
      "__v4.selectNode('n-002'); await new Promise(r=>setTimeout(r,50));",
      "document.getElementById('btnNewSibling').click(); await new Promise(r=>setTimeout(r,60));",
      "setVal('nodeTitle','神经可塑性'); setVal('nodeContent','大脑随经验改变结构');",
      "document.getElementById('btnEmphasis').click();",
      "document.getElementById('btnNewRoot').click(); await new Promise(r=>setTimeout(r,60));",
      "setVal('nodeTitle','意识难题'); setVal('nodeContent','主观体验如何产生？');",
      "document.getElementById('nodeType').value='question'; document.getElementById('nodeType').dispatchEvent(new Event('change',{bubbles:true}));",
      "const s=__v4.state; return {nodes:s.doc.nodes.map(n=>({id:n.id,title:n.title,parent:n.mapParentId,order:n.mapOrder,emphasis:!!n.metadata.emphasis})), cards:document.querySelectorAll('.node-card').length};"
    ].join('\n'));

    // 2) drag free move + drag-to-reparent + cycle guard + collapse/expand
    out.drag = await ev([
      "__v4.fitView(); await new Promise(r=>setTimeout(r,120));",
      "function pt(el){const r=el.getBoundingClientRect(); return {x:r.left+r.width/2, y:r.top+r.height/2};}",
      "const card=document.querySelector('.node-card[data-id=\"n-004\"]'); const target=document.querySelector('.node-card[data-id=\"n-003\"]');",
      "const a=pt(card), b=pt(target);",
      "card.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,clientX:a.x,clientY:a.y,pointerId:7}));",
      "window.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:b.x,clientY:b.y,pointerId:7}));",
      "window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,button:0,clientX:b.x,clientY:b.y,pointerId:7}));",
      "await new Promise(r=>setTimeout(r,120));",
      "const parentAfter=__v4.state.doc.nodes.find(n=>n.id==='n-004').mapParentId;",
      "const pos4=__v4.nodeCenter('n-004');",
      "const card5=document.querySelector('.node-card[data-id=\"n-005\"]'); const p5a=__v4.nodeCenter('n-005'); const c5=pt(card5);",
      "card5.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,clientX:c5.x,clientY:c5.y,pointerId:8}));",
      "window.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:c5.x+50,clientY:c5.y+35,pointerId:8}));",
      "window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,button:0,clientX:c5.x+50,clientY:c5.y+35,pointerId:8}));",
      "await new Promise(r=>setTimeout(r,120));",
      "const p5b=__v4.nodeCenter('n-005');",
      "const cyc=__v4.M.changeParent(__v4.state.doc,'n-002','n-003');",
      "const tog=document.querySelector('.node-card[data-id=\"n-002\"] .collapse-toggle');",
      "tog.click(); await new Promise(r=>setTimeout(r,80)); const collapsedVisible=!!document.querySelector('.node-card[data-id=\"n-003\"]');",
      "document.querySelector('.node-card[data-id=\"n-002\"] .collapse-toggle').click(); await new Promise(r=>setTimeout(r,80));",
      "const expandedVisible=!!document.querySelector('.node-card[data-id=\"n-003\"]');",
      "return {parentAfter, pos4, moved:{from:p5a,to:p5b}, cycleRejected:cyc.ok===false, collapsedVisible, expandedVisible};"
    ].join('\n'));

    // 3) relations
    out.relations = await ev([
      "const setVal=(id,v)=>{const el=document.getElementById(id); el.value=v; el.dispatchEvent(new Event('change',{bubbles:true}));};",
      "__v4.selectNode('n-002'); await new Promise(r=>setTimeout(r,60));",
      "setVal('relTo','n-003'); setVal('relType','supports'); setVal('relLabel','基础'); setVal('relNote','感知支撑记忆');",
      "document.getElementById('btnAddRelation').click(); await new Promise(r=>setTimeout(r,80));",
      "__v4.selectNode('n-004'); await new Promise(r=>setTimeout(r,60));",
      "setVal('relTo','n-002'); setVal('relType','analogous_to'); setVal('relLabel','映射');",
      "document.getElementById('btnAddRelation').click(); await new Promise(r=>setTimeout(r,80));",
      "const rows=document.querySelectorAll('#nodeRelations .item');",
      "const s=__v4.state; return {count:s.doc.relations.length, relations:s.doc.relations.map(r=>({id:r.id,from:r.from,to:r.to,type:r.type,label:r.label})), rows:rows.length, paths:document.querySelectorAll('#edges path[data-rel-id]').length};"
    ].join('\n'));

    // edit relation via sidebar row
    out.relationEdit = await ev([
      "__v4.selectNode('n-002'); await new Promise(r=>setTimeout(r,60));",
      "const row=document.querySelector('#nodeRelations .item[data-rel-id=\"rel-001\"]');",
      "const sel=row.querySelector('.rel-edit-type'); sel.value='contradicts'; sel.dispatchEvent(new Event('change',{bubbles:true}));",
      "const lbl=row.querySelector('.rel-edit-label'); lbl.value='张力';",
      "row.querySelector('.item-actions .btn:not(.danger)').click(); await new Promise(r=>setTimeout(r,80));",
      "const r=__v4.state.doc.relations.find(x=>x.id==='rel-001'); return {type:r.type,label:r.label};"
    ].join('\n'));

    // 4) resources: url + pdf + onenote-page, multi-node reuse, primary uniqueness
    out.resources = await ev([
      "const setVal=(id,v)=>{const el=document.getElementById(id); el.value=v; el.dispatchEvent(new Event('change',{bubbles:true}));};",
      // new url resource linked to n-001 primary
      "__v4.selectNode('n-001'); await new Promise(r=>setTimeout(r,60));",
      "document.getElementById('btnNewResource').click(); await new Promise(r=>setTimeout(r,80));",
      "document.getElementById('resKind').value='url'; document.getElementById('resKind').dispatchEvent(new Event('change',{bubbles:true}));",
      "document.getElementById('resTitle').value='认知科学百科'; document.getElementById('locUrl').value='https://example.test/cognition';",
      "document.getElementById('resLinkRole').value='source'; document.getElementById('resLinkPrimary').checked=true;",
      "document.getElementById('btnResSave').click(); await new Promise(r=>setTimeout(r,100));",
      // new pdf resource linked to n-001 primary -> takes over primary
      "document.getElementById('btnNewResource').click(); await new Promise(r=>setTimeout(r,80));",
      "document.getElementById('resKind').value='pdf'; document.getElementById('resKind').dispatchEvent(new Event('change',{bubbles:true}));",
      "document.getElementById('resTitle').value='认知科学论文'; document.getElementById('locPath').value='E:\\\\docs\\\\cognition.pdf'; document.getElementById('resMime').value='application/pdf'; document.getElementById('resSize').value='204800';",
      "document.getElementById('resLinkRole').value='evidence'; document.getElementById('resLinkPrimary').checked=true;",
      "document.getElementById('btnResSave').click(); await new Promise(r=>setTimeout(r,100));",
      // new onenote-page resource linked to n-003 primary
      "__v4.selectNode('n-003'); await new Promise(r=>setTimeout(r,60));",
      "document.getElementById('btnNewResource').click(); await new Promise(r=>setTimeout(r,80));",
      "document.getElementById('resKind').value='onenote-page'; document.getElementById('resKind').dispatchEvent(new Event('change',{bubbles:true}));",
      "document.getElementById('resTitle').value='OneNote 草稿：记忆笔记'; document.getElementById('locPageId').value='pn-001'; document.getElementById('locSectionId').value='sec-001'; document.getElementById('locNotebookId').value='nb-001';",
      "document.getElementById('resLinkRole').value='draft'; document.getElementById('resLinkPrimary').checked=true;",
      "document.getElementById('btnResSave').click(); await new Promise(r=>setTimeout(r,100));",
      // link existing res-001 to n-004 as primary
      "__v4.selectNode('n-004'); await new Promise(r=>setTimeout(r,60));",
      "const sel=document.getElementById('linkResourceSelect'); const opt=[...sel.options].find(o=>o.value==='res-001'); sel.value=opt.value; document.getElementById('linkRoleSelect').value='reference'; document.getElementById('linkPrimary').checked=true;",
      "document.getElementById('btnLinkExisting').click(); await new Promise(r=>setTimeout(r,100));",
      "const s=__v4.state; return {resources:s.doc.resources.map(r=>({id:r.id,kind:r.kind,title:r.title,locator:r.locator,storage:r.storage,size:r.size})), links:s.doc.nodeResourceLinks.map(l=>({id:l.id,nodeId:l.nodeId,resourceId:l.resourceId,role:l.role,primary:l.isPrimary})), modalHidden:document.getElementById('resourceModal').hidden};"
    ].join('\n'));

    // primary switch via star button then back
    out.primary = await ev([
      "__v4.selectNode('n-001'); await new Promise(r=>setTimeout(r,60));",
      "const items=[...document.querySelectorAll('#nodeLinks .item')];",
      "const urlItem=items.find(i=>i.dataset.resourceId==='res-001');",
      "urlItem.querySelectorAll('.btn')[0].click(); await new Promise(r=>setTimeout(r,80));", // star: set primary
      "const afterUrl=__v4.state.doc.nodeResourceLinks.filter(l=>l.nodeId==='n-001').map(l=>({res:l.resourceId,primary:l.isPrimary}));",
      "const pdfItem=[...document.querySelectorAll('#nodeLinks .item')].find(i=>i.dataset.resourceId==='res-002');",
      "pdfItem.querySelectorAll('.btn')[0].click(); await new Promise(r=>setTimeout(r,80));", // star: set pdf primary
      "const afterPdf=__v4.state.doc.nodeResourceLinks.filter(l=>l.nodeId==='n-001').map(l=>({res:l.resourceId,primary:l.isPrimary}));",
      "return {afterUrl, afterPdf};"
    ].join('\n'));

    // 5) hide / restore, search, undo/redo
    out.hideRestore = await ev([
      "__v4.selectNode('n-005'); await new Promise(r=>setTimeout(r,60));",
      "document.getElementById('btnHideNode').click(); await new Promise(r=>setTimeout(r,100));",
      "const hiddenGone=!document.querySelector('.node-card[data-id=\"n-005\"]');",
      "document.getElementById('btnHidden').click(); await new Promise(r=>setTimeout(r,80));",
      "const hiddenRows=document.querySelectorAll('#hiddenList .item').length;",
      "document.querySelector('#hiddenList .item .btn').click(); await new Promise(r=>setTimeout(r,100));",
      "document.querySelector('#hiddenModal [data-close=\"hiddenModal\"]').click();",
      "const restored=!!document.querySelector('.node-card[data-id=\"n-005\"]');",
      "return {hiddenGone, hiddenRows, restored, hiddenIds:__v4.M.defaultLayout(__v4.state.doc).hiddenNodeIds};"
    ].join('\n'));

    out.search = await ev([
      "const si=document.getElementById('searchInput'); si.value='神经'; si.dispatchEvent(new Event('input',{bubbles:true})); await new Promise(r=>setTimeout(r,80));",
      "const rows=[...document.querySelectorAll('#searchResults .search-row')].map(r=>({kind:r.dataset.kind,id:r.dataset.id,text:r.textContent}));",
      "const nodeRow=document.querySelector('#searchResults .search-row[data-kind=\"node\"]'); nodeRow.click(); await new Promise(r=>setTimeout(r,120));",
      "const selected=__v4.state.selectedId;",
      "const si2=document.getElementById('searchInput'); si2.value='论文'; si2.dispatchEvent(new Event('input',{bubbles:true})); await new Promise(r=>setTimeout(r,80));",
      "const resRows=[...document.querySelectorAll('#searchResults .search-row[data-kind=\"resource\"]')].map(r=>r.dataset.id);",
      "si2.value=''; si2.dispatchEvent(new Event('input',{bubbles:true}));",
      "return {rows, selected, resRows};"
    ].join('\n'));

    out.undoRedo = await ev([
      "__v4.selectNode('n-002'); await new Promise(r=>setTimeout(r,60));",
      "const before=__v4.state.doc.nodes.find(n=>n.id==='n-002').metadata.emphasis;",
      "document.getElementById('btnEmphasis').click(); await new Promise(r=>setTimeout(r,80));",
      "const after=__v4.state.doc.nodes.find(n=>n.id==='n-002').metadata.emphasis;",
      "document.getElementById('btnUndo').click(); await new Promise(r=>setTimeout(r,80));",
      "const undone=__v4.state.doc.nodes.find(n=>n.id==='n-002').metadata.emphasis;",
      "document.getElementById('btnRedo').click(); await new Promise(r=>setTimeout(r,80));",
      "const redone=__v4.state.doc.nodes.find(n=>n.id==='n-002').metadata.emphasis;",
      "document.getElementById('btnUndo').click(); await new Promise(r=>setTimeout(r,80));",
      "return {before, after, undone, redone};"
    ].join('\n'));

    // 6) save twice: revision 1, then modify + save -> revision 2 + backup of rev 1
    out.save1 = await ev([
      "document.getElementById('btnSave').click();",
      "for(let i=0;i<60;i++){ if(!__v4.state.saving && !__v4.state.dirty) break; await new Promise(r=>setTimeout(r,100)); }",
      "const s=__v4.state; return {revision:s.revision, exists:s.exists, dirty:s.dirty, status:document.getElementById('saveStatus').textContent};"
    ].join('\n'));
    const file1 = path.join(dataDir, 'knowledge.json');
    out.serverFile1 = { exists: fs.existsSync(file1), backups: fs.existsSync(path.join(dataDir, 'backups')) ? fs.readdirSync(path.join(dataDir, 'backups')).length : 0 };
    out.save2 = await ev([
      "__v4.selectNode('n-005'); await new Promise(r=>setTimeout(r,60));",
      "const t=document.getElementById('nodeTitle'); t.value='意识难题（更新）'; t.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,80));",
      "document.getElementById('btnSave').click();",
      "for(let i=0;i<60;i++){ if(!__v4.state.saving && !__v4.state.dirty) break; await new Promise(r=>setTimeout(r,100)); }",
      "const s=__v4.state; return {revision:s.revision, dirty:s.dirty, status:document.getElementById('saveStatus').textContent};"
    ].join('\n'));
    const backupDir = path.join(dataDir, 'backups');
    const backups = fs.existsSync(backupDir) ? fs.readdirSync(backupDir) : [];
    const backupDoc = backups.length ? JSON.parse(fs.readFileSync(path.join(backupDir, backups[0]), 'utf8')) : null;
    const savedDoc = JSON.parse(fs.readFileSync(file1, 'utf8'));
    out.disk = {
      backupCount: backups.length,
      backupRevision: backupDoc ? backupDoc.revision : null,
      savedRevision: savedDoc.revision,
      savedNodes: savedDoc.nodes.length,
      savedRelations: savedDoc.relations.length,
      savedResources: savedDoc.resources.length,
      savedLinks: savedDoc.nodeResourceLinks.length
    };

    // screenshots: mindmap, resource library, resource modal
    await ev("__v4.selectNode('n-001'); __v4.fitView(); await new Promise(r=>setTimeout(r,200)); return true;");
    await shot('02-mindmap.png');
    await ev("document.getElementById('btnResources').click(); await new Promise(r=>setTimeout(r,150)); return true;");
    await shot('03-resource-library.png');
    await ev("document.querySelector('#resourceLibraryModal [data-close=\"resourceLibraryModal\"]').click(); __v4.selectNode('n-003'); document.getElementById('btnNewResource').click(); await new Promise(r=>setTimeout(r,150)); return true;");
    await shot('04-resource-modal.png');
    await ev("document.querySelector('#resourceModal [data-close=\"resourceModal\"]').click(); __v4.selectNode('n-001'); __v4.fitView(); await new Promise(r=>setTimeout(r,80)); return true;");

    // 8) reload page -> persisted
    await navigate(BASE + '?reload=1');
    out.reload = await ev("const s=__v4.state; return {exists:s.exists, revision:s.revision, dirty:s.dirty, nodes:s.doc.nodes.map(n=>n.title), relations:s.doc.relations.length, resources:s.doc.resources.length, links:s.doc.nodeResourceLinks.length, cards:document.querySelectorAll('.node-card').length, status:document.getElementById('saveStatus').textContent};");

    // 9) restart server -> persisted
    await stopServer(server);
    server = startServer(port);
    await waitHealth(BASE, 10000);
    await navigate(BASE + '?reload=2');
    out.restart = await ev("const s=__v4.state; return {exists:s.exists, revision:s.revision, nodes:s.doc.nodes.length, relations:s.doc.relations.length, resources:s.doc.resources.length, links:s.doc.nodeResourceLinks.length, title5:s.doc.nodes.find(n=>n.id==='n-005').title};");

    // 10) readonly query mode
    await navigate(BASE + '?readonly=1');
    out.readonly = await ev([
      "const s=__v4.state;",
      "__v4.selectNode('n-001'); await new Promise(r=>setTimeout(r,100));",
      "const before=s.doc.nodes.length;",
      "const saveDisabled=document.getElementById('btnSave').disabled; const titleDisabled=document.getElementById('nodeTitle').disabled;",
      "__v4.addRoot(); await new Promise(r=>setTimeout(r,80));",
      "const after=s.doc.nodes.length;",
      "return {readonly:s.readonly, badgeVisible:!document.getElementById('readonlyBadge').hidden, bannerVisible:!document.getElementById('readonlyBanner').hidden, saveDisabled, titleDisabled, before, after, status:document.getElementById('saveStatus').textContent};"
    ].join('\n'));
    await ev("__v4.selectNode('n-001'); await new Promise(r=>setTimeout(r,100)); return true;");
    await shot('05-readonly.png');

    out.errors = errors;
    if (errors.length) throw new Error('browser errors: ' + JSON.stringify(errors));
    // assertions
    const assert = require('assert');
    assert.strictEqual(out.empty.nodes, 0);
    assert.strictEqual(out.empty.emptyVisible, true);
    assert.strictEqual(out.create.nodes.length, 3);
    assert.strictEqual(out.create.nodes[1].parent, 'n-001');
    assert.strictEqual(out.create.nodes[2].parent, 'n-002');
    assert.strictEqual(out.moreNodes.nodes.length, 5);
    assert.strictEqual(out.moreNodes.nodes.find((n) => n.id === 'n-004').parent, 'n-001');
    assert.strictEqual(out.moreNodes.nodes.find((n) => n.id === 'n-004').emphasis, true);
    assert.strictEqual(out.moreNodes.nodes.find((n) => n.id === 'n-005').parent, null);
    assert.strictEqual(out.drag.parentAfter, 'n-003', 'drag onto another node reparents');
    assert.ok(Math.abs(out.drag.pos4.x - 260) < 1 && Math.abs(out.drag.pos4.y - 100) < 1, 'drop reparent keeps position');
    assert.ok(out.drag.moved.to.x > out.drag.moved.from.x && out.drag.moved.to.y > out.drag.moved.from.y, 'free drag moved node');
    assert.strictEqual(out.drag.cycleRejected, true);
    assert.strictEqual(out.drag.collapsedVisible, false);
    assert.strictEqual(out.drag.expandedVisible, true);
    assert.strictEqual(out.relations.count, 2);
    assert.strictEqual(out.relations.paths, 2);
    assert.strictEqual(out.relationEdit.type, 'contradicts');
    assert.strictEqual(out.relationEdit.label, '张力');
    assert.strictEqual(out.resources.resources.length, 3);
    assert.strictEqual(out.resources.resources.find((r) => r.id === 'res-003').kind, 'onenote-page');
    assert.strictEqual(out.resources.links.length, 4);
    assert.strictEqual(out.resources.links.filter((l) => l.nodeId === 'n-001').length, 2);
    assert.strictEqual(out.resources.links.filter((l) => l.resourceId === 'res-001').length, 2, 'same resource linked to two nodes');
    assert.strictEqual(out.resources.modalHidden, true);
    assert.deepStrictEqual(out.primary.afterUrl.find((l) => l.primary).res, 'res-001');
    assert.deepStrictEqual(out.primary.afterPdf.find((l) => l.primary).res, 'res-002');
    assert.strictEqual(out.hideRestore.hiddenGone, true);
    assert.strictEqual(out.hideRestore.hiddenRows, 1);
    assert.strictEqual(out.hideRestore.restored, true);
    assert.deepStrictEqual(out.hideRestore.hiddenIds, []);
    assert.strictEqual(out.search.selected, 'n-004');
    assert.deepStrictEqual(out.search.resRows, ['res-002']);
    assert.strictEqual(out.undoRedo.before, false);
    assert.strictEqual(out.undoRedo.after, true);
    assert.strictEqual(out.undoRedo.undone, false);
    assert.strictEqual(out.undoRedo.redone, true);
    assert.strictEqual(out.save1.revision, 1);
    assert.strictEqual(out.save1.exists, true);
    assert.strictEqual(out.serverFile1.exists, true);
    assert.strictEqual(out.serverFile1.backups, 0);
    assert.strictEqual(out.save2.revision, 2);
    assert.strictEqual(out.disk.backupCount, 1);
    assert.strictEqual(out.disk.backupRevision, 1);
    assert.strictEqual(out.disk.savedRevision, 2);
    assert.strictEqual(out.disk.savedNodes, 5);
    assert.strictEqual(out.disk.savedRelations, 2);
    assert.strictEqual(out.disk.savedResources, 3);
    assert.strictEqual(out.disk.savedLinks, 4);
    assert.strictEqual(out.reload.revision, 2);
    assert.strictEqual(out.reload.cards, 5);
    assert.strictEqual(out.reload.links, 4);
    assert.strictEqual(out.restart.revision, 2);
    assert.strictEqual(out.restart.nodes, 5);
    assert.strictEqual(out.restart.title5, '意识难题（更新）');
    assert.strictEqual(out.readonly.readonly, true);
    assert.strictEqual(out.readonly.badgeVisible, true);
    assert.strictEqual(out.readonly.bannerVisible, true);
    assert.strictEqual(out.readonly.saveDisabled, true);
    assert.strictEqual(out.readonly.titleDisabled, true);
    assert.strictEqual(out.readonly.before, out.readonly.after, 'readonly blocks node creation');

    console.log(JSON.stringify(out, null, 2));
    console.log('v4 browser smoke OK');
  } finally {
    try { if (ws) ws.close(); } catch (e) { /* ignore */ }
    try { if (edge) edge.kill(); } catch (e) { /* ignore */ }
    await stopServer(server);
    await sleep(300);
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
})().catch((e) => { console.error(e); process.exit(1); });
