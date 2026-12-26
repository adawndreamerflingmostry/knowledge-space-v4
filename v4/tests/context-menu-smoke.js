#!/usr/bin/env node
'use strict';
/*
 * v4 regression: right-click must not open Chromium's native page context menu.
 * - 2D background / 3D canvas / 3D side panel: defaultPrevented = true
 * - 2D node card: defaultPrevented = true + custom #contextMenu opens
 * - input/textarea: native editing menu stays allowed (defaultPrevented = false)
 * Temporary data dir / random port / temp profile; never touches data/v4 or v3.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const EDGE = process.argv[2] || process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v4-ctx-smoke-'));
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

(async () => {
  let server = null;
  let edge = null;
  let ws = null;
  let cdpPort = null;
  try {
    const port = await freePort();
    cdpPort = await freePort();
    const BASE = 'http://127.0.0.1:' + port + '/';
    server = startServer(port);
    await waitHealth(BASE, 10000);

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
    const errors = [];
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
      if (m.method === 'Runtime.exceptionThrown') errors.push('exception: ' + m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('console.error: ' + m.params.args.map((a) => a.value || a.description).join(' '));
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
    async function waitFor(expr, timeoutMs) {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (await ev('return !!(' + expr + ');').catch(() => false)) return true;
        await sleep(120);
      }
      throw new Error('waitFor timeout: ' + expr);
    }
    async function rightClick(x, y) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'right', buttons: 2, clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'right', buttons: 0, clickCount: 1 });
      await sleep(220);
    }
    async function rectOf(selector) {
      return ev('const el=document.querySelector(' + JSON.stringify(selector) + '); if(!el) return null; const r=el.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height};');
    }
    async function lastEvent() {
      return ev('const a=window.__ctxEvents||[]; return a.length?a[a.length-1]:null;');
    }

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: BASE });
    await waitFor('window.__v4 && window.__v4.state.ready', 15000);
    await ev(`
      window.__ctxEvents = [];
      document.addEventListener('contextmenu', function (e) {
        window.__ctxEvents.push({ defaultPrevented: e.defaultPrevented, tag: e.target && e.target.tagName, id: e.target && e.target.id, cls: (e.target && e.target.className) || '' });
      });
      return true;
    `);

    // Create a root node via the real toolbar button; wait for the card.
    await ev('document.getElementById("btnNewRoot").click(); return true;');
    await waitFor('document.querySelector("#nodesLayer .node-card")', 8000);
    await sleep(300);

    // 1) 2D background right-click: prevented, no custom menu.
    await ev('document.getElementById("contextMenu").hidden = true; return true;');
    await rightClick(800, 760);
    let e = await lastEvent();
    assert(e && e.defaultPrevented === true, '2D background contextmenu should be prevented: ' + JSON.stringify(e));
    assert.strictEqual(await ev('return document.getElementById("contextMenu").hidden;'), true, '2D background should not open custom menu');

    // 2) 2D node card right-click: prevented + custom menu open.
    const card = await rectOf('#nodesLayer .node-card');
    assert(card, 'node card exists');
    await rightClick(card.x, card.y);
    e = await lastEvent();
    assert(e && e.defaultPrevented === true, 'node card contextmenu should be prevented: ' + JSON.stringify(e));
    assert.strictEqual(await ev('return document.getElementById("contextMenu").hidden;'), false, 'node card should open custom menu');
    await ev('document.getElementById("contextMenu").hidden = true; return true;');

    // 3) Input right-click: native editing menu stays allowed.
    const titleRect = await rectOf('#nodeTitle');
    assert(titleRect, 'title input exists');
    await rightClick(titleRect.x, titleRect.y);
    e = await lastEvent();
    assert(e && e.defaultPrevented === false, 'input contextmenu should allow native menu: ' + JSON.stringify(e));

    // 4) 3D canvas right-click: prevented.
    await ev('document.getElementById("btnView3D").click(); return true;');
    await waitFor('window.__v4.get3dInfo && window.__v4.get3dInfo().ready', 12000).catch(() => {});
    await sleep(600);
    await rightClick(520, 420);
    e = await lastEvent();
    assert(e && e.defaultPrevented === true, '3D canvas contextmenu should be prevented: ' + JSON.stringify(e));

    // 5) 3D side panel right-click: prevented (page-level, not just canvas).
    const panel = await rectOf('#spatialPanel');
    assert(panel, '3D spatial panel exists');
    await rightClick(panel.x, Math.min(panel.y, 700));
    e = await lastEvent();
    assert(e && e.defaultPrevented === true, '3D side panel contextmenu should be prevented: ' + JSON.stringify(e));

    // 6) Textarea right-click: native editing menu stays allowed.
    await ev('document.getElementById("btnView2D").click(); return true;');
    await sleep(300);
    const contentRect = await rectOf('#nodeContent');
    assert(contentRect, 'content textarea exists');
    await rightClick(contentRect.x, contentRect.y);
    e = await lastEvent();
    assert(e && e.defaultPrevented === false, 'textarea contextmenu should allow native menu: ' + JSON.stringify(e));

    assert.deepStrictEqual(errors, [], 'no runtime/console errors: ' + errors.join(' | '));
    console.log('v4 context-menu smoke OK');
    console.log(JSON.stringify({ events: await ev('return window.__ctxEvents.length;'), errors }, null, 2));
  } catch (err) {
    console.error('v4 context-menu smoke FAILED:', err && err.stack || err);
    process.exitCode = 1;
  } finally {
    try { if (ws) ws.close(); } catch (e) {}
    try { if (edge) edge.kill(); } catch (e) {}
    await stopServer(server);
    await sleep(400);
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
})();
