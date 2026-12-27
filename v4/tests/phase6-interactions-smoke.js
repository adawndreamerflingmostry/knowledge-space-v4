#!/usr/bin/env node
'use strict';
/*
 * Phase 6 interaction smoke (independent of WorkBuddy):
 * multi-select, selection bar, group drag, duplicate, context menu,
 * edge-click relation editor, Del shortcut. Temp data + random port.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const assert = require('assert');
const M = require('../web/model.js');

const ROOT = path.join(__dirname, '..');
const EDGE = process.argv[2] || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v4-p6-smoke-'));
const dataDir = path.join(tmpRoot, 'data');
const profile = path.join(tmpRoot, 'edge-profile');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function freePort() { return new Promise((resolve, reject) => { const s = net.createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); }); }
async function waitHealth(base, ms) { const t = Date.now(); while (Date.now() - t < ms) { try { const r = await fetch(base + 'api/health'); if (r.ok) return; } catch (e) {} await sleep(120); } throw new Error('no health'); }
function seed() {
  const now = 1700000000000;
  let d = M.createEmptyKnowledge(now);
  const nodes = [['n1', '节点一', null, 420, 300], ['n2', '节点二', 'n1', 700, 300], ['n3', '节点三', 'n1', 700, 430], ['n4', '节点四', 'n2', 960, 300]];
  for (const [id, title, parent, x, y] of nodes) { const r = M.addNode(d, { id, title, content: title + ' 内容', type: 'concept', mapParentId: parent, x, y }, now); if (!r.ok) throw new Error(r.error); d = r.doc; }
  for (const rel of [{ id: 'rel1', from: 'n1', to: 'n2', type: 'supports', label: '支持' }, { id: 'rel2', from: 'n2', to: 'n3', type: 'causes', label: '导致' }, { id: 'rel3', from: 'n1', to: 'n4', type: 'references', label: '引用' }]) {
    const r = M.addRelation(d, rel, now); if (!r.ok) throw new Error(r.error); d = r.doc;
  }
  return d;
}

(async () => {
  let server, edge, ws;
  try {
    const port = await freePort(), cdpPort = await freePort();
    const base = 'http://127.0.0.1:' + port + '/';
    server = spawn(process.execPath, [path.join(ROOT, 'server.js'), '--port', String(port), '--data', dataDir, '--disable-picker', '--dry-open'], { stdio: ['ignore', 'pipe', 'pipe'] });
    server.stdout.on('data', () => {}); server.stderr.on('data', (d) => process.stderr.write('[srv] ' + d));
    await waitHealth(base, 10000);
    const doc = seed();
    const save = await fetch(base + 'api/knowledge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ knowledge: doc, baseRevision: 0 }) });
    assert.strictEqual(save.status, 200, 'seed save');

    edge = spawn(EDGE, ['--headless=new', '--no-first-run', '--hide-scrollbars', '--window-size=1440,900', '--remote-debugging-port=' + cdpPort, '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
    let wsUrl = null;
    for (let i = 0; i < 80 && !wsUrl; i += 1) {
      try { const list = await (await fetch('http://127.0.0.1:' + cdpPort + '/json/list')).json(); const p = list.find((x) => x.type === 'page'); if (p) wsUrl = p.webSocketDebuggerUrl; } catch (e) {}
      if (!wsUrl) await sleep(250);
    }
    if (!wsUrl) throw new Error('no CDP');
    ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let seq = 1; const pending = new Map(); const errors = [];
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; } if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; errors.push('exception: ' + d.text + ' ' + ((d.exception && d.exception.description) || '')); } if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('console.error: ' + m.params.args.map((a) => a.value || a.description).join(' ')); };
    const send = (method, params) => new Promise((res, rej) => { const id = seq++; pending.set(id, (m) => m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)); ws.send(JSON.stringify({ id, method, params: params || {} })); });
    const ev = async (code) => { const r = await send('Runtime.evaluate', { expression: '(async()=>{' + code + '})()', awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || '')); return r.result.value; };
    async function waitFor(expr, ms) { const t = Date.now(); while (Date.now() - t < ms) { if (await ev('return !!(' + expr + ');').catch(() => false)) return true; await sleep(120); } throw new Error('waitFor timeout: ' + expr); }
    async function rectOf(sel) { return ev('const e=document.querySelector(' + JSON.stringify(sel) + '); if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height};'); }
    async function mouse(type, x, y, button, buttons, modifiers) { await send('Input.dispatchMouseEvent', { type, x, y, button: button || 'left', buttons: buttons || 0, clickCount: type === 'mouseMoved' ? 0 : 1, modifiers: modifiers || 0 }); }
    async function clickAt(x, y, modifiers) { await mouse('mouseMoved', x, y, 'none', 0, modifiers || 0); await mouse('mousePressed', x, y, 'left', 1, modifiers || 0); await mouse('mouseReleased', x, y, 'left', 0, modifiers || 0); await sleep(180); }
    async function clickSel(sel, modifiers) { const r = await rectOf(sel); assert(r, 'rect ' + sel); await clickAt(r.x, r.y, modifiers); }
    async function rightClickSel(sel) { const r = await rectOf(sel); assert(r, 'rect ' + sel); await mouse('mouseMoved', r.x, r.y); await mouse('mousePressed', r.x, r.y, 'right', 2); await mouse('mouseReleased', r.x, r.y, 'right', 0); await sleep(200); }
    async function key(key, code, vk, modifiers) { await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: modifiers || 0 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: modifiers || 0 }); await sleep(220); }

    await send('Runtime.enable'); await send('Page.enable'); await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: base });
    await waitFor('window.__v4 && window.__v4.state.ready', 15000);
    await sleep(500);
    assert.strictEqual(await ev('return document.querySelectorAll("#nodesLayer .node-card").length;'), 4, '4 seed nodes');

    // multi-select n1 + shift-click n2
    await clickSel('.node-card[data-id="n1"]');
    await clickSel('.node-card[data-id="n2"]', 8);
    assert.strictEqual(await ev('return __v4.state.selectedIds.size;'), 2, '2 selected');
    assert.strictEqual(await ev('return !document.getElementById("selectionBar").hidden;'), true, 'selection bar visible');
    assert.strictEqual(await ev('return document.querySelectorAll(".node-card.selected").length;'), 2, '2 selected cards');
    // group drag n2 by +30,+20 (n1 also moves)
    await ev('window.__posBefore = {n1: JSON.parse(JSON.stringify(__v4.state.doc.layouts[0].nodes.n1)), n2: JSON.parse(JSON.stringify(__v4.state.doc.layouts[0].nodes.n2))}; return true;');
    const r2 = await rectOf('.node-card[data-id="n2"]');
    await mouse('mouseMoved', r2.x, r2.y); await mouse('mousePressed', r2.x, r2.y, 'left', 1); await mouse('mouseMoved', r2.x + 30, r2.y + 20, 'left', 1); await mouse('mouseMoved', r2.x + 42, r2.y + 28, 'left', 1); await mouse('mouseReleased', r2.x + 42, r2.y + 28, 'left', 0); await sleep(300);
    assert.strictEqual(await ev('const a=__v4.state.doc.layouts[0].nodes; return a.n1.x !== __posBefore.n1.x && a.n2.x !== __posBefore.n2.x;'), true, 'group drag moved both nodes');

    // duplicate selected via selection bar
    await ev('document.getElementById("btnSelDuplicate").click(); return true;'); await sleep(400);
    assert.strictEqual(await ev('return __v4.state.doc.nodes.length;'), 6, 'duplicated 2 nodes');
    assert.strictEqual(await ev('return __v4.state.doc.relations.length;'), 4, 'copied internal relation only');
    assert.strictEqual(await ev('return __v4.state.selectedIds.size;'), 2, 'new copies selected');
    assert.ok(await ev('return __v4.state.doc.nodes.filter(n=>n.title.endsWith(" 副本")).length;') === 2, 'copy titles');

    // right-click node: context menu + relation list + duplicate option
    await clickSel('.node-card[data-id="n3"]');
    await rightClickSel('.node-card[data-id="n3"]');
    assert.strictEqual(await ev('return !document.getElementById("contextMenu").hidden;'), true, 'context menu open');
    assert.strictEqual(await ev('return !!document.querySelector("#contextMenu [data-cm=duplicate]");'), true, 'duplicate option');
    assert.ok(await ev('return document.querySelectorAll("#cmRelationList button[data-cm=editrel]").length;') >= 1, 'existing relation options');
    await ev('document.querySelector("#contextMenu [data-cm=relation]").click(); return true;'); await sleep(250);
    assert.strictEqual(await ev('return !!__v4.state.relationPick && __v4.state.relationPick.fromId === "n3";'), true, 'pick mode starts at n3');
    assert.strictEqual(await ev('return !document.getElementById("relationPickHint").hidden;'), true, 'pick hint visible');
    await clickSel('.node-card[data-id="n1"]'); await sleep(250);
    assert.strictEqual(await ev('return !document.getElementById("relationModal").hidden && !__v4.state.relationModal.relationId;'), true, 'click target opens create relation modal');
    assert.strictEqual(await ev('return __v4.state.relationModal.fromId === "n3" && __v4.state.relationModal.toId === "n1";'), true, 'picked endpoints prefilled');
    await ev('document.querySelector("#relationModal .modal-close").click(); return true;'); await sleep(200);

    // change parent by right-click -> pick target node (no dropdown)
    await rightClickSel('.node-card[data-id="n3"]');
    await ev('document.querySelector("#contextMenu [data-cm=parent]").click(); return true;'); await sleep(200);
    assert.strictEqual(await ev('return !!__v4.state.parentPick && __v4.state.parentPick.fromId === "n3";'), true, 'parent pick mode starts');
    await clickSel('.node-card[data-id="n2"]'); await sleep(250);
    assert.strictEqual(await ev('return __v4.state.doc.nodes.find(n=>n.id==="n3").mapParentId;'), 'n2', 'parent changed by clicking target');
    assert.strictEqual(await ev('return __v4.state.parentPick;'), null, 'parent pick cleared');

    // real mouse click on a relation edge -> editor; change type and label
    const edgePoint = await ev('const p=document.querySelector("#edges path[data-rel-id=\\"rel1\\"]"); if(!p) return null; const pt=p.getPointAtLength(p.getTotalLength()*0.5); const sp=document.getElementById("edges").createSVGPoint(); sp.x=pt.x; sp.y=pt.y+5; const q=sp.matrixTransform(p.getScreenCTM()); return {x:q.x,y:q.y};');
    assert(edgePoint, 'relation edge point exists');
    await clickAt(edgePoint.x, edgePoint.y);
    await sleep(250);
    assert.strictEqual(await ev('return !document.getElementById("relationModal").hidden;'), true, 'edge click opens relation modal');
    const rid = await ev('return __v4.state.relationModal.relationId;');
    assert.strictEqual(rid, 'rel1', 'click selects the relation under the mouse');
    await ev('document.getElementById("relModalType").value="contradicts"; document.getElementById("relModalLabel").value="改标签"; document.getElementById("btnRelModalSave").click(); return true;'); await sleep(300);
    assert.strictEqual(await ev('return __v4.state.doc.relations.find(r=>r.id===' + JSON.stringify(rid) + ').type;'), 'contradicts', 'relation type updated');
    assert.strictEqual(await ev('return document.getElementById("relationModal").hidden;'), true, 'relation modal closed after save');

    // Delete key -> confirm -> removes n4
    await clickSel('.node-card[data-id="n4"]');
    await key('Delete', 'Delete', 46, 0);
    assert.strictEqual(await ev('return !document.getElementById("confirmModal").hidden;'), true, 'Del confirms');
    await ev('document.getElementById("btnConfirmOk").click(); return true;'); await sleep(350);
    assert.strictEqual(await ev('return !!__v4.state.doc.nodes.find(n=>n.id==="n4");'), false, 'n4 deleted');
    assert.strictEqual(await ev('return __v4.state.selectedIds.size;'), 0, 'selection cleared');

    // Ctrl+A selects visible nodes; Escape clears
    await ev('document.body.focus(); return true;');
    await key('a', 'KeyA', 65, 2);
    assert.strictEqual(await ev('return __v4.state.selectedIds.size;'), await ev('return __v4.state.doc.nodes.length;'), 'Ctrl+A selects all');
    await key('Escape', 'Escape', 27, 0);
    assert.strictEqual(await ev('return __v4.state.selectedIds.size;'), 0, 'Esc clears selection');

    assert.deepStrictEqual(errors, [], 'no console errors: ' + errors.join(' | '));
    console.log('Phase 6 interaction smoke PASSED');
    console.log(JSON.stringify({ nodes: await ev('return __v4.state.doc.nodes.length;'), relations: await ev('return __v4.state.doc.relations.length;'), errors }, null, 2));
  } catch (e) {
    console.error('Phase 6 interaction smoke FAILED:', e && e.stack || e);
    process.exitCode = 1;
  } finally {
    try { if (ws) ws.close(); } catch (e) {}
    try { if (edge) edge.kill(); } catch (e) {}
    if (server) await new Promise((res) => { if (server.exitCode !== null) return res(); server.once('exit', res); server.kill(); setTimeout(res, 1500); });
    await sleep(300);
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
})();
