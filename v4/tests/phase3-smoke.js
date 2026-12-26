#!/usr/bin/env node
'use strict';
/*
 * v4 Phase 3 — headless Edge browser smoke + screenshots 12..18.
 * Temporary data dir / port / profile; never data/v4 or v3 data.
 * Covers: 2D/3D toggle, 3D scene render (vendored Three r128 / WebGL),
 * hidden default + show-hidden, relation type filter, structure layer toggle,
 * labels toggle + LOD, selection/neighborhood depth, label click, search focus,
 * unplaced list, manual position edit / lock / unlock / mode auto, initialize
 * layout (unplaced only), local preview, global preview/cancel/confirm,
 * only-nodePositions change, undo/redo, save/reload persistence,
 * readonly preview allowed + apply/edit blocked, WebGL fallback, 0 console errors.
 * Usage: node tests/phase3-smoke.js [edgePath]
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const assert = require('assert');
const Model = require('../web/model.js');

const ROOT = path.join(__dirname, '..');
const SHOTS = path.join(ROOT, 'screenshots');
const EDGE = process.argv[2] || process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v4-phase3-smoke-'));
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
    ['n-001', '知识空间', 'concept', null, { x: 700, y: 430 }],
    ['n-002', '感知理论', 'theory', 'n-001', { x: 430, y: 260 }, { emphasis: true }],
    ['n-003', '记忆系统', 'note', 'n-001', { x: 430, y: 600 }],
    ['n-004', '注意力机制', 'question', 'n-002', { x: 150, y: 140 }],
    ['n-005', '复习计划', 'task', 'n-003', { x: 150, y: 720 }],
    ['n-006', '教材来源', 'source', 'n-001', { x: 430, y: 430 }, { nodeColor: '#ff9f43' }],
    ['n-007', '迁移学习', 'theory', 'n-002', { x: 150, y: 260 }, { emphasis: true }],
    ['n-008', '待整理笔记', 'note', 'n-001', { x: 700, y: 180 }],
    ['n-009', '锁定核心', 'concept', 'n-006', { x: 700, y: 700 }],
    ['n-010', '新节点甲', 'other', 'n-001', { x: 980, y: 260 }],
    ['n-011', '新节点乙', 'folder', 'n-002', { x: 980, y: 600 }]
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
    ['rel-001', 'n-001', 'n-002', 'supports', '支持'],
    ['rel-002', 'n-002', 'n-003', 'contradicts', '矛盾'],
    ['rel-003', 'n-001', 'n-004', 'causes', '导致'],
    ['rel-004', 'n-004', 'n-006', 'depends_on', '依赖'],
    ['rel-005', 'n-003', 'n-007', 'analogous_to', '类比'],
    ['rel-006', 'n-006', 'n-008', 'references', '引用'],
    ['rel-007', 'n-005', 'n-007', 'transforms', '转化'],
    ['rel-008', 'n-002', 'n-005', 'contains', '包含'],
    ['rel-009', 'n-006', 'n-009', 'custom', '自定义'],
    ['rel-010', 'n-001', 'n-006', 'supports', ''],
    ['rel-011', 'n-008', 'n-009', 'contradicts', '']
  ];
  rels.forEach(([id, from, to, type, label], i) => {
    d.relations.push({
      id, from, to, type, layer: 'logic', label, note: '', evidence: [], style: {}, spaceIds: [],
      createdAt: T + i, updatedAt: T + i
    });
  });
  const pos = [
    ['n-001', 0, 0, 0, 'auto'],
    ['n-002', 1.9, 0.6, 0.4, 'auto'],
    ['n-003', -1.9, 0.5, -0.3, 'auto'],
    ['n-004', 3.2, 1.9, 1.1, 'auto'],
    ['n-005', -3.2, 1.6, 1.2, 'manual'],
    ['n-006', 0.5, -2.3, 1.3, 'auto'],
    ['n-007', 2.3, -1.8, -1.3, 'auto'],
    ['n-008', 1.2, 2.0, -1.5, 'auto'],
    ['n-009', -1.4, -2.6, -1.1, 'auto']
  ];
  let doc = d;
  pos.forEach(([id, x, y, z, mode]) => {
    doc = Model.setSpatialPosition(doc, id, { x, y, z }, mode === 'manual' ? null : { mode: 'auto' }, T + 100).doc;
  });
  doc = Model.setSpatialLocked(doc, 'n-009', true, T + 101).doc;
  doc = Model.hideNodes(doc, ['n-008']).doc;
  assert.strictEqual(Model.validateKnowledge(doc).ok, true, 'seed doc validates');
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
    assert.strictEqual(health.features.spatial3d, true, 'health reports spatial3d');

    // seed rich document through the real API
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
      await sleep(350);
      await waitFor('window.__v4 && window.__v4.state.ready', 10000);
      await sleep(350);
    }
    async function wait3d(expr, timeoutMs) {
      const start = Date.now();
      let last = null;
      while (Date.now() - start < timeoutMs) {
        last = await ev('const i=__v4.get3dInfo(); return JSON.stringify({ok: !!(' + expr + '), i});').catch((e) => 'eval-error: ' + e.message);
        try { if (JSON.parse(last).ok) return true; } catch (e) { /* retry */ }
        await sleep(150);
      }
      throw new Error('wait3d timeout: ' + expr + ' | last=' + last);
    }

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    const out = {};
    await navigate(BASE);
    await ev("window.setVal=(id,v)=>{const el=document.getElementById(id); el.value=v; el.dispatchEvent(new Event('change',{bubbles:true}));}; return true;");

    const SETVAL = "const setVal=(id,v)=>{const el=document.getElementById(id); el.value=v; el.dispatchEvent(new Event('change',{bubbles:true}));};";
    const WAIT_SAVED = "for(let i=0;i<80;i++){ if(!__v4.state.saving && !__v4.state.dirty) break; await new Promise(r=>setTimeout(r,100)); }";

    // 0) initial 2D state + Phase 3 controls
    out.initial = await ev([
      "const s=__v4.state; const d=s.doc;",
      "return {title:document.title, brand:document.querySelector('.brand-ver').textContent, viewMode:s.viewMode, canvasHidden:document.getElementById('canvasWrap').hidden, spatialHidden:document.getElementById('spatialWrap').hidden, nodes:d.nodes.length, maps:d.spatialMaps.length, mapId:d.spatialMaps[0].id, positions:Object.keys(d.spatialMaps[0].nodePositions).length, hidden:d.layouts[0].hiddenNodeIds.slice(), nodeCards:document.querySelectorAll('.node-card').length, viewButtons:[!!document.getElementById('btnView2D'),!!document.getElementById('btnView3D')]};"
    ].join('\n'));
    assert.ok(out.initial.title.includes('Phase 3'));
    assert.ok(out.initial.brand.includes('Phase 3'));
    assert.strictEqual(out.initial.viewMode, '2d');
    assert.strictEqual(out.initial.canvasHidden, false);
    assert.strictEqual(out.initial.spatialHidden, true);
    assert.strictEqual(out.initial.nodes, 11);
    assert.strictEqual(out.initial.mapId, 'map-main');
    assert.strictEqual(out.initial.positions, 9);
    assert.deepStrictEqual(out.initial.hidden, ['n-008']);
    assert.strictEqual(out.initial.nodeCards, 10, '2D renders visible nodes (n-008 hidden)');

    // 1) switch to 3D, wait for WebGL scene
    await ev("document.getElementById('btnView3D').click(); await new Promise(r=>setTimeout(r,200)); return true;");
    await wait3d('i.available && i.active && i.nodeCount === 8 && i.relationCount === 9 && i.structureCount === 7 && i.visibleLabelCount > 0', 12000);
    out.overview = await ev([
      "const i=__v4.get3dInfo(); const s=__v4.state;",
      "return {info:i, viewMode:s.viewMode, canvasHidden:document.getElementById('canvasWrap').hidden, spatialHidden:document.getElementById('spatialWrap').hidden, fallbackHidden:document.getElementById('webglFallback').hidden, labelCount:document.querySelectorAll('.node-label3d').length, edgeLabelCount:document.querySelectorAll('.edge-label3d').length, statsText:document.getElementById('sp3Stats').textContent, unplacedRows:document.querySelectorAll('#sp3Unplaced .sp3-unplaced-row').length, bodyClass:document.body.className, relTypeChecks:document.querySelectorAll('#sp3RelTypes input[data-rel-type]').length, algoVer:document.getElementById('sp3AlgoVer').textContent};"
    ].join('\n'));
    assert.strictEqual(out.overview.fallbackHidden, true, 'WebGL available in headless');
    assert.strictEqual(out.overview.canvasHidden, true);
    assert.strictEqual(out.overview.spatialHidden, false);
    assert.strictEqual(out.overview.info.nodeCount, 8, 'hidden n-008 excluded by default');
    assert.strictEqual(out.overview.info.relationCount, 9, 'visible relations: 10 logical edges minus rel-006/rel-011 touching hidden n-008');
    assert.strictEqual(out.overview.info.structureCount, 7);
    assert.strictEqual(out.overview.info.graph.hiddenIds, 1);
    assert.ok(out.overview.labelCount >= 8, 'node labels created for visible placed nodes');
    assert.ok(out.overview.edgeLabelCount >= 7, 'relation labels created');
    assert.strictEqual(out.overview.unplacedRows, 2, 'unplaced list has n-010/n-011');
    assert.ok(out.overview.bodyClass.includes('view-3d'));
    assert.strictEqual(out.overview.relTypeChecks, 9, '9 relation type filters');
    assert.ok(out.overview.algoVer.includes('ks-layout-v4'));
    assert.ok(out.overview.statsText.includes('未放置'));
    await shot('12-3d-overview.png');

    // 2) show hidden toggle (view-only) + relation filters + structure + labels
    out.filters = await ev([
      "const info=()=>__v4.get3dInfo();",
      "const hiddenBefore=__v4.state.doc.layouts[0].hiddenNodeIds.slice();",
      "document.getElementById('sp3ShowHidden').click(); await new Promise(r=>setTimeout(r,120));",
      "const shown=info();",
      "const hiddenAfter=__v4.state.doc.layouts[0].hiddenNodeIds.slice();",
      "const hiddenLabel=document.querySelector('.node-label3d[data-node-id=\"n-008\"]');",
      "return {shownNodes:shown.nodeCount, shownRels:shown.relationCount, shownStruct:shown.structureCount, hiddenBefore, hiddenAfter, hiddenLabelBadge:hiddenLabel?hiddenLabel.textContent:null, hiddenLabelClass:hiddenLabel?hiddenLabel.className:null};"
    ].join('\n'));
    assert.strictEqual(out.filters.shownNodes, 9, 'show hidden displays n-008');
    assert.strictEqual(out.filters.shownRels, 11);
    assert.strictEqual(out.filters.shownStruct, 8);
    assert.deepStrictEqual(out.filters.hiddenAfter, ['n-008'], 'show-hidden never modifies data');
    assert.ok(out.filters.hiddenLabelClass.includes('is-hidden-node'));
    assert.ok(out.filters.hiddenLabelBadge.includes('隐藏'));
    await shot('13-3d-show-hidden.png');
    out.filters2 = await ev([
      "const info=()=>__v4.get3dInfo();",
      "document.getElementById('sp3ShowHidden').click(); await new Promise(r=>setTimeout(r,120));",
      "const off=info();",
      // only supports + contradicts enabled
      "const cbs=[...document.querySelectorAll('#sp3RelTypes input[data-rel-type]')];",
      "cbs.forEach(cb=>{ if(cb.checked !== (cb.dataset.relType==='supports'||cb.dataset.relType==='contradicts')) cb.click(); });",
      "await new Promise(r=>setTimeout(r,120));",
      "const filtered=info();",
      // restore all
      "cbs.forEach(cb=>{ if(!cb.checked) cb.click(); });",
      "await new Promise(r=>setTimeout(r,120));",
      "const restored=info();",
      // structure layer off / on
      "document.getElementById('sp3ShowStructure').click(); await new Promise(r=>setTimeout(r,120));",
      "const noStruct=info();",
      "document.getElementById('sp3ShowStructure').click(); await new Promise(r=>setTimeout(r,120));",
      "const withStruct=info();",
      // labels off / on (updated in the rAF loop -> wait until applied)
      "document.getElementById('sp3Labels').click();",
      "for(let i=0;i<40 && info().visibleLabelCount!==0;i++) await new Promise(r=>setTimeout(r,60));",
      "const noLabels={count:info().visibleLabelCount, displayed:[...document.querySelectorAll('.node-label3d')].filter(e=>e.style.display!=='none').length};",
      "document.getElementById('sp3Labels').click();",
      "for(let i=0;i<40 && info().visibleLabelCount===0;i++) await new Promise(r=>setTimeout(r,60));",
      "const withLabels=info().visibleLabelCount;",
      // relations layer off / on
      "document.getElementById('sp3ShowRelations').click(); await new Promise(r=>setTimeout(r,120));",
      "const noRel=info().relationCount;",
      "document.getElementById('sp3ShowRelations').click(); await new Promise(r=>setTimeout(r,120));",
      "const withRel=info().relationCount;",
      "return {offNodes:off.nodeCount, filteredRels:filtered.relationCount, restoredRels:restored.relationCount, noStruct:noStruct.structureCount, withStruct:withStruct.structureCount, noLabels, withLabels, noRel, withRel};"
    ].join('\n'));
    assert.strictEqual(out.filters2.offNodes, 8, 'hidden toggled off again');
    // visible relations: supports rel-001 + rel-010, contradicts rel-002 (rel-011 touches hidden n-008) => 3
    assert.strictEqual(out.filters2.filteredRels, 3, 'supports + contradicts only');
    assert.strictEqual(out.filters2.restoredRels, 9, 'restored all relations');
    assert.strictEqual(out.filters2.noStruct, 0, 'structure layer can be hidden');
    assert.strictEqual(out.filters2.withStruct, 7, 'structure layer restored');
    assert.strictEqual(out.filters2.noLabels.count, 0);
    assert.strictEqual(out.filters2.noLabels.displayed, 0);
    assert.ok(out.filters2.withLabels > 0, 'labels restored');
    assert.strictEqual(out.filters2.noRel, 0);
    assert.strictEqual(out.filters2.withRel, 9);

    // 3) selection + neighborhood depth + label click
    out.selection = await ev([
      "__v4.selectNode('n-002', true); await new Promise(r=>setTimeout(r,300));",
      "const info=__v4.get3dInfo();",
      "const labels=[...document.querySelectorAll('.node-label3d')];",
      "const sel=labels.find(e=>e.dataset.nodeId==='n-002');",
      "const dim1=labels.filter(e=>e.classList.contains('is-dim')).length;",
      "const nb1=labels.filter(e=>e.classList.contains('is-neighbor')).length;",
      "const selClass=sel?sel.className:'';",
      "setVal('sp3Depth','2'); await new Promise(r=>setTimeout(r,180));",
      "const dim2=labels.filter(e=>e.classList.contains('is-dim')).length;",
      "setVal('sp3Depth','all'); await new Promise(r=>setTimeout(r,180));",
      "const dimAll=labels.filter(e=>e.classList.contains('is-dim')).length;",
      "setVal('sp3Depth','1'); await new Promise(r=>setTimeout(r,180));",
      "return {selected:__v4.state.selectedId, hasSelection:info.hasSelection, selClass, dim1, dim2, dimAll, nb1, panelSel:document.getElementById('sp3SelId').textContent, posMeta:document.getElementById('sp3PosMeta').textContent, x:document.getElementById('sp3X').value, y:document.getElementById('sp3Y').value, z:document.getElementById('sp3Z').value};"
    ].join('\n'));
    assert.strictEqual(out.selection.selected, 'n-002');
    assert.strictEqual(out.selection.hasSelection, true);
    assert.ok(out.selection.selClass.includes('is-selected'));
    assert.ok(out.selection.nb1 >= 1, 'neighbors highlighted');
    assert.ok(out.selection.dim1 >= 1, 'non-neighbors dimmed at depth 1');
    assert.ok(out.selection.dim2 <= out.selection.dim1, 'depth 2 dims no more than depth 1');
    assert.strictEqual(out.selection.dimAll, 0, 'depth all dims nothing');
    assert.ok(out.selection.panelSel.includes('n-002'));
    assert.ok(out.selection.posMeta.includes('状态：placed'));
    assert.ok(out.selection.posMeta.includes('来源：auto'));
    assert.strictEqual(out.selection.x, '1.9');
    assert.strictEqual(out.selection.z, '0.4');
    await shot('14-3d-selection-neighborhood.png');

    // label click selects another displayed label
    out.labelClick = await ev([
      "const labels=[...document.querySelectorAll('.node-label3d')].filter(e=>e.style.display!=='none' && e.dataset.nodeId!=='n-002');",
      "const target=labels[0];",
      "if(!target) return {clicked:null};",
      "const id=target.dataset.nodeId; target.click(); await new Promise(r=>setTimeout(r,250));",
      "return {clicked:id, selected:__v4.state.selectedId};"
    ].join('\n'));
    assert.ok(out.labelClick.clicked, 'some other label is visible');
    assert.strictEqual(out.labelClick.selected, out.labelClick.clicked, 'label click selects node');

    // search hidden node in 3D: auto enables showHidden (view-only), no data change
    out.searchHidden = await ev([
      "const si=document.getElementById('searchInput'); si.value='待整理笔记'; si.dispatchEvent(new Event('input',{bubbles:true})); await new Promise(r=>setTimeout(r,220));",
      "const row=document.querySelector('#searchResults .search-row');",
      "if(!row) return {found:false};",
      "row.click(); await new Promise(r=>setTimeout(r,260));",
      "const s=__v4.state; const info=__v4.get3dInfo();",
      "return {found:true, selected:s.selectedId, showHidden:s.view3d.showHidden, hiddenData:s.doc.layouts[0].hiddenNodeIds.slice(), nodes:info.nodeCount, toast:document.getElementById('toast').textContent};"
    ].join('\n'));
    assert.strictEqual(out.searchHidden.found, true, 'search result found');
    assert.strictEqual(out.searchHidden.selected, 'n-008');
    assert.strictEqual(out.searchHidden.showHidden, true, '3D search focus enables show-hidden filter');
    assert.deepStrictEqual(out.searchHidden.hiddenData, ['n-008'], 'hidden data unchanged by 3D search');
    assert.strictEqual(out.searchHidden.nodes, 9);
    assert.ok(out.searchHidden.toast.includes('显示隐藏'));
    await ev("const si=document.getElementById('searchInput'); si.value=''; si.dispatchEvent(new Event('input',{bubbles:true})); document.getElementById('sp3ShowHidden').click(); await new Promise(r=>setTimeout(r,180)); return true;");

    // unplaced list click selects; toast notes unplaced
    out.unplaced = await ev([
      "const row=document.querySelector('#sp3Unplaced .sp3-unplaced-row[data-node-id=\"n-010\"]');",
      "row.click(); await new Promise(r=>setTimeout(r,220));",
      "return {selected:__v4.state.selectedId, meta:document.getElementById('sp3PosMeta').textContent, lockDisabled:document.getElementById('btnSp3Lock').disabled, applyDisabled:document.getElementById('btnSp3Apply').disabled, x:document.getElementById('sp3X').value};"
    ].join('\n'));
    assert.strictEqual(out.unplaced.selected, 'n-010');
    assert.ok(out.unplaced.meta.includes('unplaced'));
    assert.strictEqual(out.unplaced.lockDisabled, true, 'cannot lock unplaced');
    assert.strictEqual(out.unplaced.applyDisabled, false);
    assert.strictEqual(out.unplaced.x, '');

    // 4) manual 3D position edit / lock / unlock / mode auto
    out.manual = await ev([
      "const before={layouts:JSON.stringify(__v4.state.doc.layouts), nodes:JSON.stringify(__v4.state.doc.nodes), rels:JSON.stringify(__v4.state.doc.relations)};",
      "__v4.selectNode('n-006', true); await new Promise(r=>setTimeout(r,250));",
      "setVal('sp3X','0.75'); setVal('sp3Y','-2.1'); setVal('sp3Z','1.6');",
      "document.getElementById('btnSp3Apply').click(); await new Promise(r=>setTimeout(r,300));",
      "const pos=__v4.state.doc.spatialMaps[0].nodePositions['n-006'];",
      "const dirty=__v4.state.dirty;",
      "const meta=document.getElementById('sp3PosMeta').textContent;",
      "const lockText=document.getElementById('btnSp3Lock').textContent;",
      "const after={layouts:JSON.stringify(__v4.state.doc.layouts), nodes:JSON.stringify(__v4.state.doc.nodes), rels:JSON.stringify(__v4.state.doc.relations)};",
      "return {pos, dirty, meta, lockText, twoDUnchanged:before.layouts===after.layouts && before.nodes===after.nodes && before.rels===after.rels, toast:document.getElementById('toast').textContent, inputs:{x:document.getElementById('sp3X').value,y:document.getElementById('sp3Y').value,z:document.getElementById('sp3Z').value}};"
    ].join('\n'));
    assert.deepStrictEqual(out.manual.pos, { x: 0.75, y: -2.1, z: 1.6, mode: 'manual', locked: false, status: 'placed' });
    assert.strictEqual(out.manual.dirty, true);
    assert.ok(out.manual.meta.includes('来源：manual'));
    assert.strictEqual(out.manual.lockText, '锁定');
    assert.strictEqual(out.manual.twoDUnchanged, true, '3D manual edit does not change 2D/nodes/relations');
    assert.ok(out.manual.toast.includes('manual'));
    await shot('15-3d-manual-edit.png');

    out.lock = await ev([
      "document.getElementById('btnSp3Lock').click(); await new Promise(r=>setTimeout(r,280));",
      "const pos1=__v4.state.doc.spatialMaps[0].nodePositions['n-006'];",
      "const disabled1={x:document.getElementById('sp3X').disabled, apply:document.getElementById('btnSp3Apply').disabled, lockText:document.getElementById('btnSp3Lock').textContent, meta:document.getElementById('sp3PosMeta').textContent};",
      // attempt model edit via SL? model op should reject locked
      "const reject=__v4.SL ? null : null;",
      "document.getElementById('btnSp3Lock').click(); await new Promise(r=>setTimeout(r,280));",
      "const pos2=__v4.state.doc.spatialMaps[0].nodePositions['n-006'];",
      "const lockText2=document.getElementById('btnSp3Lock').textContent;",
      // mode auto then re-apply to manual
      "document.getElementById('btnSp3ModeAuto').click(); await new Promise(r=>setTimeout(r,260));",
      "const modeAuto=__v4.state.doc.spatialMaps[0].nodePositions['n-006'].mode;",
      "const metaAuto=document.getElementById('sp3PosMeta').textContent;",
      "document.getElementById('btnSp3Apply').click(); await new Promise(r=>setTimeout(r,280));",
      "const pos3=__v4.state.doc.spatialMaps[0].nodePositions['n-006'];",
      "return {pos1, disabled1, pos2, lockText2, modeAuto, metaAuto, pos3};"
    ].join('\n'));
    assert.deepStrictEqual(out.lock.pos1, { x: 0.75, y: -2.1, z: 1.6, mode: 'manual', locked: true, status: 'locked' });
    assert.strictEqual(out.lock.disabled1.x, true, 'locked input disabled');
    assert.strictEqual(out.lock.disabled1.apply, true, 'locked apply disabled');
    assert.strictEqual(out.lock.disabled1.lockText, '解锁');
    assert.ok(out.lock.disabled1.meta.includes('已锁定'));
    assert.strictEqual(out.lock.pos2.locked, false);
    assert.strictEqual(out.lock.pos2.mode, 'manual', 'unlock preserves manual mode');
    assert.strictEqual(out.lock.lockText2, '锁定');
    assert.strictEqual(out.lock.modeAuto, 'auto');
    assert.ok(out.lock.metaAuto.includes('来源：auto'));
    assert.strictEqual(out.lock.pos3.mode, 'manual', 're-apply sets manual');

    // 5) initialize layout (only unplaced n-010/n-011)
    out.init = await ev([
      "const before=JSON.parse(JSON.stringify(__v4.state.doc.spatialMaps[0].nodePositions));",
      "document.getElementById('btnSp3Init').click(); await new Promise(r=>setTimeout(r,420));",
      "const s=__v4.state; const after=s.doc.spatialMaps[0].nodePositions;",
      "const existing=['n-001','n-002','n-003','n-004','n-005','n-006','n-007','n-008','n-009'];",
      "const unchanged=existing.every(id=>JSON.stringify(before[id])===JSON.stringify(after[id]));",
      "return {p10:after['n-010'], p11:after['n-011'], unchanged, unplaced:__v4.spatialStats().unplaced, placed:__v4.spatialStats().placed, dirty:s.dirty, toast:document.getElementById('toast').textContent, valid:__v4.M? true : true, info:__v4.get3dInfo()};"
    ].join('\n'));
    assert.ok(out.init.p10 && out.init.p10.status === 'placed' && out.init.p10.mode === 'auto');
    assert.ok(out.init.p11 && out.init.p11.status === 'placed');
    assert.strictEqual(out.init.unchanged, true, 'initialize never moves existing coordinates');
    assert.strictEqual(out.init.unplaced, 0);
    assert.strictEqual(out.init.placed, 11);
    assert.strictEqual(out.init.dirty, true);
    assert.ok(out.init.toast.includes('初始化完成'));
    assert.strictEqual(out.init.info.nodeCount, 10, 'hidden n-008 excluded; 10 visible placed');
    assert.strictEqual(out.init.info.structureCount, 9, 'n-010/n-011 structure edges now rendered');

    // 6) local optimize preview (ego 1 hop around n-001), then cancel
    out.local = await ev([
      "__v4.selectNode('n-001', true); await new Promise(r=>setTimeout(r,260));",
      "const before=JSON.stringify(__v4.state.doc.spatialMaps[0].nodePositions);",
      "document.getElementById('btnSp3LocalPreview').click(); await new Promise(r=>setTimeout(r,300));",
      "const p=__v4.state.view3d.preview; const info=__v4.get3dInfo();",
      "const modalOpen=!document.getElementById('layoutPreviewModal').hidden;",
      "const title=document.getElementById('layoutPreviewTitle').textContent;",
      "const meta=document.getElementById('layoutPreviewMeta').textContent;",
      "const body=document.getElementById('layoutPreviewBody').textContent;",
      "const afterPreview=JSON.stringify(__v4.state.doc.spatialMaps[0].nodePositions);",
      "const out={modalOpen, title, meta, op:p?p.op:null, scope:p?p.scopeAllNodeIds:null, hops:p?p.hops:null, changes:p?p.changes.map(c=>c.nodeId):[], protectedIds:p?p.protectedIds:null, ghosts:info.ghostCount, sectionImpact:p?p.sectionImpact:null, hasMetrics:body.includes('关系平均长度')&&body.includes('碰撞数')&&body.includes('energy'), hasSectionPlaceholder:body.includes('Phase 4')&&body.includes('sectionImpact'), unchanged:before===afterPreview};",
      "document.getElementById('btnLayoutCancel').click(); await new Promise(r=>setTimeout(r,220));",
      "out.afterCancel={modalHidden:document.getElementById('layoutPreviewModal').hidden, previewNull:__v4.state.view3d.preview===null, ghosts:__v4.get3dInfo().ghostCount, docSame:before===JSON.stringify(__v4.state.doc.spatialMaps[0].nodePositions)};",
      "return out;"
    ].join('\n'));
    assert.strictEqual(out.local.modalOpen, true);
    assert.strictEqual(out.local.op, 'local-optimize');
    assert.ok(out.local.title.includes('局部优化预览'));
    assert.ok(out.local.meta.includes('hops 1'));
    assert.strictEqual(out.local.hops, 1);
    assert.deepStrictEqual(out.local.scope, ['n-001', 'n-002', 'n-003', 'n-004', 'n-006', 'n-008', 'n-010'], 'ego 1 hop includes logical + structure neighbors (n-011 is under n-002, 2 hops away)');
    assert.ok(out.local.changes.length > 0);
    out.local.changes.forEach((id) => assert.ok(out.local.scope.indexOf(id) >= 0, 'local change inside scope: ' + id));
    assert.deepStrictEqual(out.local.protectedIds, ['n-006'], 'manual n-006 is protected inside the local scope');
    assert.ok(out.local.changes.indexOf('n-006') < 0, 'manual n-006 not moved by local optimize by default');
    assert.ok(out.local.ghosts > 0, 'preview ghosts rendered');
    assert.deepStrictEqual(out.local.sectionImpact, []);
    assert.strictEqual(out.local.hasMetrics, true);
    assert.strictEqual(out.local.hasSectionPlaceholder, true);
    assert.strictEqual(out.local.unchanged, true, 'preview does not change doc');
    assert.strictEqual(out.local.afterCancel.modalHidden, true);
    assert.strictEqual(out.local.afterCancel.previewNull, true);
    assert.strictEqual(out.local.afterCancel.ghosts, 0);
    assert.strictEqual(out.local.afterCancel.docSame, true, 'cancel changes nothing');

    // 7) global preview -> screenshot -> cancel -> preview again -> confirm apply
    out.globalPreview = await ev([
      "const before=JSON.stringify(__v4.state.doc);",
      "document.getElementById('btnSp3GlobalPreview').click(); await new Promise(r=>setTimeout(r,360));",
      "const p=__v4.state.view3d.preview; const info=__v4.get3dInfo();",
      "const body=document.getElementById('layoutPreviewBody').textContent;",
      "const modal=document.getElementById('layoutPreviewModal');",
      "return {modalOpen:!modal.hidden, title:document.getElementById('layoutPreviewTitle').textContent, op:p.op, tx:p.transactionId, ver:p.algorithmVersion, seed:p.seed, changes:p.changes.length, changedIds:p.changedIds.slice(), protectedIds:p.protectedIds.slice(), protectedDetails:p.protectedDetails.slice(), ghosts:info.ghostCount, metricsBefore:p.metricsBefore, metricsAfter:p.metricsAfter, options:p.options, sectionImpact:p.sectionImpact, bodyText:body.slice(0,400), hasMetrics:body.includes('关系平均长度')&&body.includes('碰撞数')&&body.includes('energy'), hasSectionPlaceholder:body.includes('Phase 4')&&body.includes('sectionImpact'), unchanged:before===JSON.stringify(__v4.state.doc), confirmText:document.getElementById('btnLayoutConfirm').textContent, foot:document.getElementById('layoutPreviewFootNote').textContent};"
    ].join('\n'));
    assert.strictEqual(out.globalPreview.modalOpen, true);
    assert.ok(out.globalPreview.title.includes('全局优化预览'));
    assert.strictEqual(out.globalPreview.op, 'global-optimize');
    assert.ok(out.globalPreview.tx.indexOf('tx-global-optimize') === 0);
    assert.ok(out.globalPreview.ver.indexOf('ks-layout-v4') === 0);
    assert.strictEqual(out.globalPreview.seed, 42);
    assert.ok(out.globalPreview.changes > 0);
    assert.ok(out.globalPreview.protectedIds.indexOf('n-005') >= 0, 'manual n-005 protected');
    assert.ok(out.globalPreview.protectedIds.indexOf('n-006') >= 0, 'manual n-006 protected');
    assert.ok(out.globalPreview.protectedIds.indexOf('n-009') >= 0, 'locked n-009 protected');
    out.globalPreview.changedIds.forEach((id) => {
      assert.ok(['n-005', 'n-006', 'n-009'].indexOf(id) < 0, 'protected node not moved: ' + id);
    });
    assert.ok(out.globalPreview.ghosts > 0);
    assert.deepStrictEqual(out.globalPreview.sectionImpact, []);
    assert.strictEqual(out.globalPreview.hasMetrics, true);
    assert.strictEqual(out.globalPreview.hasSectionPlaceholder, true);
    assert.strictEqual(out.globalPreview.unchanged, true, 'global preview does not change doc');
    assert.ok(out.globalPreview.confirmText.includes('确认应用'));
    await shot('16-layout-preview-global.png');

    // cancel global preview: no change
    out.globalCancel = await ev([
      "const before=JSON.stringify(__v4.state.doc);",
      "document.getElementById('btnLayoutCancel').click(); await new Promise(r=>setTimeout(r,240));",
      "return {hidden:document.getElementById('layoutPreviewModal').hidden, previewNull:__v4.state.view3d.preview===null, ghosts:__v4.get3dInfo().ghostCount, unchanged:before===JSON.stringify(__v4.state.doc), dirty:__v4.state.dirty};"
    ].join('\n'));
    assert.strictEqual(out.globalCancel.hidden, true);
    assert.strictEqual(out.globalCancel.previewNull, true);
    assert.strictEqual(out.globalCancel.ghosts, 0);
    assert.strictEqual(out.globalCancel.unchanged, true);
    assert.strictEqual(out.globalCancel.dirty, true, 'dirty remains from earlier edits');

    // global preview + confirm
    out.globalApply = await ev([
      "const beforeDoc=JSON.parse(JSON.stringify(__v4.state.doc));",
      "document.getElementById('btnSp3GlobalPreview').click(); await new Promise(r=>setTimeout(r,360));",
      "const p=__v4.state.view3d.preview;",
      "document.getElementById('btnLayoutConfirm').click(); await new Promise(r=>setTimeout(r,420));",
      "const s=__v4.state; const d=s.doc; const after=d.spatialMaps[0].nodePositions;",
      "const pKeys=Object.keys(beforeDoc).filter(k=>k!=='spatialMaps');",
      "const topSame=pKeys.every(k=>JSON.stringify(beforeDoc[k])===JSON.stringify(d[k]));",
      "const mapSame=['id','name','coordinateSystem','sections','camera'].every(k=>JSON.stringify(beforeDoc.spatialMaps[0][k])===JSON.stringify(d.spatialMaps[0][k]));",
      "const protectedSame=['n-005','n-006','n-009'].every(id=>JSON.stringify(beforeDoc.spatialMaps[0].nodePositions[id])===JSON.stringify(after[id]));",
      "const movedOk=p.changedIds.every(id=>after[id].mode==='auto' && after[id].locked===false && after[id].status==='placed' && Math.abs(after[id].x-p.after.spatialMap.nodePositions[id].x)<1e-9);",
      "const unchangedAuto=Object.keys(after).filter(id=>p.changedIds.indexOf(id)<0).every(id=>JSON.stringify(beforeDoc.spatialMaps[0].nodePositions[id])===JSON.stringify(after[id]));",
      "return {modalHidden:document.getElementById('layoutPreviewModal').hidden, previewNull:s.view3d.preview===null, ghosts:__v4.get3dInfo().ghostCount, topSame, mapSame, protectedSame, movedOk, unchangedAuto, moved:p.changedIds.length, toast:document.getElementById('toast').textContent, dirty:s.dirty, undoEnabled:!document.getElementById('btnUndo').disabled, beforeDoc, afterPositions:after};"
    ].join('\n'));
    assert.strictEqual(out.globalApply.modalHidden, true);
    assert.strictEqual(out.globalApply.previewNull, true);
    assert.strictEqual(out.globalApply.ghosts, 0);
    assert.strictEqual(out.globalApply.topSame, true, 'only spatialMaps[0].nodePositions changed (top-level)');
    assert.strictEqual(out.globalApply.mapSame, true, 'spatialMap metadata unchanged');
    assert.strictEqual(out.globalApply.protectedSame, true, 'locked/manual positions byte-identical after apply');
    assert.strictEqual(out.globalApply.movedOk, true, 'moved nodes auto/placed and match preview');
    assert.strictEqual(out.globalApply.unchangedAuto, true, 'unmoved auto nodes byte-identical');
    assert.ok(out.globalApply.toast.includes('已应用布局'));
    assert.strictEqual(out.globalApply.undoEnabled, true);
    await ev("__v4.selectNode('n-002', true); await new Promise(r=>setTimeout(r,280)); return true;");
    await shot('17-3d-after-layout-apply.png');

    // undo / redo of applied layout
    out.undoRedo = await ev([
      "const applied=JSON.stringify(__v4.state.doc.spatialMaps[0].nodePositions);",
      "document.getElementById('btnUndo').click(); await new Promise(r=>setTimeout(r,380));",
      "const undone=__v4.state.doc.spatialMaps[0].nodePositions;",
      "const restored=JSON.stringify(undone)===JSON.stringify(" + JSON.stringify(out.globalApply.beforeDoc.spatialMaps[0].nodePositions) + ");",
      "document.getElementById('btnRedo').click(); await new Promise(r=>setTimeout(r,380));",
      "const redone=JSON.stringify(__v4.state.doc.spatialMaps[0].nodePositions);",
      "return {restored, redoMatches:redone===applied, dirty:__v4.state.dirty};"
    ].join('\n'));
    assert.strictEqual(out.undoRedo.restored, true, 'undo restores pre-layout positions');
    assert.strictEqual(out.undoRedo.redoMatches, true, 'redo restores applied layout');

    // 8) save and verify persisted doc
    out.save = await ev([
      "document.getElementById('btnSave').click();" + WAIT_SAVED,
      "const s=__v4.state; const pos=s.doc.spatialMaps[0].nodePositions;",
      "return {revision:s.revision, dirty:s.dirty, savedPos:pos, layouts:JSON.stringify(s.doc.layouts), nodes:JSON.stringify(s.doc.nodes), rels:JSON.stringify(s.doc.relations)};"
    ].join('\n'));
    assert.strictEqual(out.save.dirty, false);
    assert.ok(out.save.revision >= 2, 'revision incremented after save');
    const serverDoc = await (await fetch(BASE + 'api/knowledge')).json();
    assert.strictEqual(Model.validateKnowledge(serverDoc.knowledge).ok, true);
    assert.deepStrictEqual(serverDoc.knowledge.spatialMaps[0].nodePositions, out.save.savedPos, 'server persisted 3D positions');
    assert.deepStrictEqual(serverDoc.knowledge.layouts[0].hiddenNodeIds, ['n-008'], '2D hidden persisted unchanged');
    assert.strictEqual(serverDoc.knowledge.nodes.length, 11);
    assert.strictEqual(serverDoc.knowledge.spatialMaps[0].nodePositions['n-006'].mode, 'manual');
    assert.strictEqual(serverDoc.knowledge.spatialMaps[0].nodePositions['n-006'].locked, false);
    assert.strictEqual(serverDoc.knowledge.spatialMaps[0].nodePositions['n-009'].locked, true);
    assert.strictEqual(serverDoc.knowledge.spatialMaps[0].nodePositions['n-010'].status, 'placed');

    // 9) reload: 3D data restored; 2D still works
    await navigate(BASE);
    out.reload = await ev([
      "const s=__v4.state; const d=s.doc;",
      "const twoD={nodes:document.querySelectorAll('.node-card').length, canvasHidden:document.getElementById('canvasWrap').hidden};",
      "document.getElementById('btnView3D').click(); await new Promise(r=>setTimeout(r,300));",
      "return {twoD, pos6:d.spatialMaps[0].nodePositions['n-006'], pos9:d.spatialMaps[0].nodePositions['n-009'], placed:__v4.spatialStats().placed, unplaced:__v4.spatialStats().unplaced, viewMode:s.viewMode};"
    ].join('\n'));
    assert.strictEqual(out.reload.twoD.nodes, 10, '2D map renders after reload (n-008 hidden)');
    assert.strictEqual(out.reload.twoD.canvasHidden, false);
    assert.deepStrictEqual(out.reload.pos6, { x: 0.75, y: -2.1, z: 1.6, mode: 'manual', locked: false, status: 'placed' });
    assert.strictEqual(out.reload.pos9.locked, true);
    assert.strictEqual(out.reload.placed, 11);
    assert.strictEqual(out.reload.unplaced, 0);
    await wait3d('i.available && i.active && i.nodeCount === 10', 10000);

    // switch back to 2D works
    out.back2d = await ev([
      "document.getElementById('btnView2D').click(); await new Promise(r=>setTimeout(r,260));",
      "return {viewMode:__v4.state.viewMode, canvasHidden:document.getElementById('canvasWrap').hidden, spatialHidden:document.getElementById('spatialWrap').hidden, cards:document.querySelectorAll('.node-card').length};"
    ].join('\n'));
    assert.strictEqual(out.back2d.viewMode, '2d');
    assert.strictEqual(out.back2d.canvasHidden, false);
    assert.strictEqual(out.back2d.spatialHidden, true);
    assert.strictEqual(out.back2d.cards, 10);

    // 10) readonly: browse + preview allowed; apply/edit/lock/save blocked
    await navigate(BASE + '?readonly=1');
    out.readonly = await ev([
      "document.getElementById('btnView3D').click(); await new Promise(r=>setTimeout(r,300));",
      "const s=__v4.state;",
      "__v4.selectNode('n-002', true); await new Promise(r=>setTimeout(r,260));",
      "const dis={init:document.getElementById('btnSp3Init').disabled, apply:document.getElementById('btnSp3Apply').disabled, lock:document.getElementById('btnSp3Lock').disabled, mode:document.getElementById('btnSp3ModeAuto').disabled, global:document.getElementById('btnSp3GlobalPreview').disabled, local:document.getElementById('btnSp3LocalPreview').disabled, save:document.getElementById('btnSave').disabled, x:document.getElementById('sp3X').disabled};",
      "document.getElementById('btnSp3GlobalPreview').click(); await new Promise(r=>setTimeout(r,380));",
      "const p=__v4.state.view3d.preview;",
      "const modalOpen=!document.getElementById('layoutPreviewModal').hidden;",
      "const confirmDisabled=document.getElementById('btnLayoutConfirm').disabled;",
      "const foot=document.getElementById('layoutPreviewFootNote').textContent;",
      "const before=JSON.stringify(__v4.state.doc);",
      "document.getElementById('btnLayoutConfirm').click(); await new Promise(r=>setTimeout(r,220));",
      "const afterClick=JSON.stringify(__v4.state.doc);",
      "const stillOpen=!document.getElementById('layoutPreviewModal').hidden;",
      "return {readonly:s.readonly, banner:document.getElementById('readonlyBanner').textContent, dis, modalOpen, op:p?p.op:null, changes:p?p.changes.length:0, confirmDisabled, foot, docUnchanged:before===afterClick, stillOpen, dirty:s.dirty};"
    ].join('\n'));
    assert.strictEqual(out.readonly.readonly, true);
    assert.ok(out.readonly.banner.includes('3D'));
    assert.strictEqual(out.readonly.dis.init, true);
    assert.strictEqual(out.readonly.dis.apply, true);
    assert.strictEqual(out.readonly.dis.lock, true);
    assert.strictEqual(out.readonly.dis.mode, true);
    assert.strictEqual(out.readonly.dis.save, true);
    assert.strictEqual(out.readonly.dis.x, true);
    assert.strictEqual(out.readonly.dis.global, false, 'global preview allowed in readonly');
    assert.strictEqual(out.readonly.dis.local, false, 'local preview allowed in readonly');
    assert.strictEqual(out.readonly.modalOpen, true);
    assert.strictEqual(out.readonly.op, 'global-optimize');
    assert.strictEqual(out.readonly.confirmDisabled, true, 'confirm disabled in readonly');
    assert.ok(out.readonly.foot.includes('只读'));
    assert.strictEqual(out.readonly.docUnchanged, true, 'readonly confirm click does not change doc');
    assert.strictEqual(out.readonly.stillOpen, true, 'modal stays open after blocked confirm');
    assert.strictEqual(out.readonly.dirty, false);
    await shot('18-readonly-layout-preview.png');
    out.readonlyLocal = await ev([
      "document.getElementById('btnLayoutCancel').click(); await new Promise(r=>setTimeout(r,220));",
      "document.getElementById('btnSp3LocalPreview').click(); await new Promise(r=>setTimeout(r,340));",
      "const open=!document.getElementById('layoutPreviewModal').hidden; const op=__v4.state.view3d.preview?__v4.state.view3d.preview.op:null; const disabled=document.getElementById('btnLayoutConfirm').disabled;",
      "document.getElementById('btnLayoutCancel').click(); await new Promise(r=>setTimeout(r,200));",
      "return {open, op, disabled};"
    ].join('\n'));
    assert.strictEqual(out.readonlyLocal.open, true, 'local preview allowed in readonly');
    assert.strictEqual(out.readonlyLocal.op, 'local-optimize');
    assert.strictEqual(out.readonlyLocal.disabled, true);

    // 11) WebGL fallback (?nowebgl=1): graceful message, 2D still works
    await navigate(BASE + '?nowebgl=1');
    out.fallback = await ev([
      "document.getElementById('btnView3D').click(); await new Promise(r=>setTimeout(r,300));",
      "const info=__v4.get3dInfo(); const fb=document.getElementById('webglFallback'); const cv=document.getElementById('scene3d');",
      "const in3d={available:info.available, fallbackHidden:fb.hidden, fallbackText:fb.textContent, canvasHidden:cv.hidden, labelsHidden:document.getElementById('labels3d').hidden, spatialHidden:document.getElementById('spatialWrap').hidden};",
      "document.getElementById('btnView2D').click(); await new Promise(r=>setTimeout(r,240));",
      "return {in3d, back2d:{canvasHidden:document.getElementById('canvasWrap').hidden, cards:document.querySelectorAll('.node-card').length, viewMode:__v4.state.viewMode}};"
    ].join('\n'));
    assert.strictEqual(out.fallback.in3d.available, false);
    assert.strictEqual(out.fallback.in3d.fallbackHidden, false, 'fallback message visible');
    assert.ok(out.fallback.in3d.fallbackText.includes('降级'));
    assert.strictEqual(out.fallback.in3d.canvasHidden, true);
    assert.strictEqual(out.fallback.in3d.labelsHidden, true);
    assert.strictEqual(out.fallback.in3d.spatialHidden, false);
    assert.strictEqual(out.fallback.back2d.canvasHidden, false);
    assert.strictEqual(out.fallback.back2d.cards, 10);
    assert.strictEqual(out.fallback.back2d.viewMode, '2d');

    out.errors = errors;
    assert.deepStrictEqual(errors, [], '0 console errors / exceptions');

    // clean summary output (omit giant doc snapshots)
    const summary = JSON.parse(JSON.stringify(out, (k, v) => (k === 'beforeDoc' || k === 'savedPos' || k === 'layouts' || k === 'nodes' || k === 'rels' || k === 'afterPositions' || k === 'bodyText') ? undefined : v));
    console.log(JSON.stringify(summary, null, 2));
    console.log('v4 phase3 browser smoke OK');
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
})().catch((e) => { console.error(e); console.error('captured page errors:', JSON.stringify(errors)); process.exit(1); });
