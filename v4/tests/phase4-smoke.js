#!/usr/bin/env node
'use strict';
/*
 * v4 Phase 4 — headless Edge browser smoke + screenshots 19..28.
 * Temporary data dir / random port / temp profile; never touches data/v4 or v3 data.
 * Covers: section CRUD via modal (preset, validation error, normalize basis),
 * two truly intersecting sections in 3D (planes/markers/pinned projections/
 * intersections), moving section does not move nodes + undo, pinned association
 * via node panel (n3/n4/n5/n10), Section Workspace (geometric/pinned projections,
 * in-section relations, external ports click + locate in 3D, intersection badges,
 * section switch, hidden rule, neighborhood sync, search locate, empty state,
 * unplaced pinned), section delete keeps nodes/positions/relations, layout
 * sectionImpact preview/cancel/tamper/confirm/undo/redo, initialize with sections,
 * save/reload persistence, readonly (browse allowed, edits/apply rejected), 0 console errors.
 * Usage: node tests/phase4-smoke.js [edgePath]
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const assert = require('assert');
const Model = require('../web/model.js');
const G = require('../web/section-geometry.js');

const ROOT = path.join(__dirname, '..');
const SHOTS = path.join(ROOT, 'screenshots');
const EDGE = process.argv[2] || process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v4-phase4-smoke-'));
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
    ['n1', '命题甲', 'concept', null, { x: 600, y: 420 }],
    ['n2', '命题乙', 'theory', 'n1', { x: 360, y: 280 }, { emphasis: true }],
    ['n3', '命题丙', 'note', 'n1', { x: 360, y: 560 }],
    ['n4', '方法丁', 'question', 'n1', { x: 120, y: 180 }],
    ['n5', '方法戊', 'task', 'n1', { x: 120, y: 660 }],
    ['n6', '隐藏成员己', 'source', 'n2', { x: 600, y: 180 }],
    ['n7', '外部目标庚', 'theory', 'n1', { x: 840, y: 300 }],
    ['n8', '内部辛', 'note', 'n2', { x: 840, y: 540 }],
    ['n9', '外部目标壬', 'concept', 'n7', { x: 1080, y: 420 }],
    ['n10', '未放置关联癸', 'other', 'n1', { x: 1080, y: 660 }]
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
    ['r1', 'n1', 'n2', 'supports', '支持'],
    ['r2', 'n2', 'n8', 'causes', '导致'],
    ['r3', 'n1', 'n7', 'depends_on', '向外依赖'],
    ['r4', 'n7', 'n2', 'references', '外部引用'],
    ['r5', 'n4', 'n7', 'contradicts', '方法矛盾'],
    ['r6', 'n2', 'n9', 'transforms', '转化'],
    ['r7', 'n1', 'n10', 'analogous_to', '未放置类比'],
    ['r8', 'n7', 'n9', 'custom', '外部之间'],
    ['r9', 'n3', 'n8', 'references', '内部引用'],
    ['r10', 'n4', 'n5', 'supports', '关联之间'],
    ['r11', 'n2', 'n6', 'contains', '隐藏成员']
  ];
  rels.forEach(([id, from, to, type, label], i) => {
    d.relations.push({
      id, from, to, type, layer: 'logic', label, note: '', evidence: [], style: {}, spaceIds: [],
      createdAt: T + i, updatedAt: T + i
    });
  });
  const positions = {
    n1: [0, 0, 0],
    n2: [2, 0, 0.05],
    n3: [4, 1, 0.05],
    n4: [5.5, 2.5, 1.2],
    n5: [6.5, 3.2, 1.5],
    n6: [-2.5, 0.6, 0.04],
    n7: [-4, 3, 2],
    n8: [1.2, -3, 0.06],
    n9: [5, -2, 2]
  };
  let doc = d;
  Object.keys(positions).forEach((id, i) => {
    const p = positions[id];
    doc = Model.setSpatialPosition(doc, id, { x: p[0], y: p[1], z: p[2] }, { mode: 'auto' }, T + 200 + i).doc;
  });
  doc = Model.hideNodes(doc, ['n6']).doc;
  assert.strictEqual(Model.validateKnowledge(doc).ok, true, 'seed doc validates: ' + JSON.stringify(Model.validateKnowledge(doc).errors));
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
    assert.strictEqual(health.features.researchSections, true, 'health reports researchSections');
    assert.strictEqual(health.features.sectionWorkspace, true, 'health reports sectionWorkspace');
    assert.strictEqual(health.features.sectionImpact, true, 'health reports sectionImpact');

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
      await sleep(400);
      await waitFor('window.__v4 && window.__v4.state.ready', 15000);
      await sleep(400);
    }
    async function wait3d(expr, timeoutMs) {
      const start = Date.now();
      let last = null;
      while (Date.now() - start < timeoutMs) {
        last = await ev('const i=__v4.get3dInfo(); return JSON.stringify({ok: !!(' + expr + '), i});').catch((e) => 'eval-error: ' + e.message);
        try { if (JSON.parse(last).ok) return JSON.parse(last).i; } catch (e) { /* retry */ }
        await sleep(150);
      }
      throw new Error('wait3d timeout: ' + expr + ' | last=' + last);
    }

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    await navigate(BASE);
    const out = {};
    const TICK = "await new Promise(r=>setTimeout(r,120));";
    const WAIT_SAVED = "for(let i=0;i<300;i++){ if(!__v4.state.saving && !__v4.state.dirty) break; await new Promise(r=>setTimeout(r,100)); }";

    // ---------- 0) initial ----------
    out.initial = await ev([
      "const s=__v4.state; const d=s.doc;",
      "return {title:document.title, brand:document.querySelector('.brand-ver').textContent, viewMode:s.viewMode, nodes:d.nodes.length, sections:d.researchSections.length, mapSections:d.spatialMaps[0].sections.length, nodeCards:document.querySelectorAll('.node-card').length, positions:Object.keys(d.spatialMaps[0].nodePositions).length, sectionListText:document.getElementById('sectionList').textContent.slice(0,80), modalHidden:document.getElementById('sectionModal').hidden, wsHidden:document.getElementById('workspaceWrap').hidden};"
    ].join('\n'));
    assert.ok(out.initial.title.includes('Phase 3+4'));
    assert.ok(out.initial.brand.includes('Phase 4') || out.initial.brand.includes('3+4'));
    assert.strictEqual(out.initial.sections, 0);
    assert.strictEqual(out.initial.mapSections, 0);
    assert.strictEqual(out.initial.nodeCards, 9, '2D hides n6');
    assert.strictEqual(out.initial.positions, 9, 'n10 unplaced');
    assert.ok(out.initial.sectionListText.includes('暂无研究截面'));

    // switch to 3D
    await ev("document.getElementById('btnView3D').click(); await new Promise(r=>setTimeout(r,250)); return true;");
    let info3d = await wait3d('i.available && i.active && i.nodeCount === 8 && i.sectionPlaneCount === 0', 15000);
    assert.strictEqual(info3d.available, true, 'WebGL available');
    assert.strictEqual(info3d.sectionPlaneCount, 0);

    // ---------- 1) create Section A via modal (preset XY) ----------
    out.createA = await ev([
      "const setVal=(id,v)=>{const el=document.getElementById(id); el.value=v; el.dispatchEvent(new Event('change',{bubbles:true}));};",
      "const posBefore=JSON.stringify(__v4.state.doc.spatialMaps[0].nodePositions);",
      "const layoutBefore=JSON.stringify(__v4.state.doc.layouts);",
      "document.getElementById('btnSecNew').click(); " + TICK,
      "const opened=!document.getElementById('sectionModal').hidden;",
      "document.getElementById('secName').value='XY 认识论截面';",
      "document.getElementById('secColor').value='#5b8cff';",
      "setVal('secPlanePreset','xy');",
      "document.getElementById('secThickness').value='0.2';",
      "document.getElementById('secExtentU').value='6'; document.getElementById('secExtentV').value='4.4';",
      "document.getElementById('btnSecSave').click(); " + TICK,
      "const d=__v4.state.doc; const sec=d.researchSections[0];",
      "return {opened, modalHidden:document.getElementById('sectionModal').hidden, sections:d.researchSections.length, sec:sec?{id:sec.id,name:sec.name,color:sec.color,plane:sec.plane,membership:sec.membership,visible:sec.visible}:null, valid:window.V4Model.validateKnowledge(d).ok, positionsSame:JSON.stringify(d.spatialMaps[0].nodePositions)===posBefore, layoutSame:JSON.stringify(d.layouts)===layoutBefore, mapSections:d.spatialMaps[0].sections.length, rowCount:document.querySelectorAll('#sectionList .section-row').length, rowMeta:document.querySelector('#sectionList .section-row .section-meta')?document.querySelector('#sectionList .section-row .section-meta').textContent:null};"
    ].join('\n'));
    assert.strictEqual(out.createA.opened, true);
    assert.strictEqual(out.createA.modalHidden, true);
    assert.strictEqual(out.createA.sections, 1);
    assert.strictEqual(out.createA.sec.id, 'section-001');
    assert.strictEqual(out.createA.sec.name, 'XY 认识论截面');
    assert.deepStrictEqual(out.createA.sec.plane.origin, [0, 0, 0]);
    assert.deepStrictEqual(out.createA.sec.plane.normal, [0, 0, 1]);
    assert.deepStrictEqual(out.createA.sec.plane.basisU, [1, 0, 0]);
    assert.deepStrictEqual(out.createA.sec.plane.basisV, [0, 1, 0]);
    assert.strictEqual(out.createA.sec.plane.thickness, 0.2);
    assert.deepStrictEqual(out.createA.sec.plane.extent, { u: 6, v: 4.4 });
    assert.deepStrictEqual(out.createA.sec.membership, { mode: 'hybrid', pinnedNodeIds: [] });
    assert.strictEqual(out.createA.valid, true);
    assert.strictEqual(out.createA.positionsSame, true, 'creating section never moves nodes');
    assert.strictEqual(out.createA.layoutSame, true, 'creating section never changes 2D layout');
    assert.strictEqual(out.createA.mapSections, 0, 'spatialMaps[0].sections stays []');
    assert.strictEqual(out.createA.rowCount, 1);
    assert.ok(out.createA.rowMeta.includes('几何 5'), 'section A has 5 geometric members (incl. hidden n6): ' + out.createA.rowMeta);
    info3d = await wait3d('i.sectionPlaneCount === 1 && i.sectionLabelCount === 1 && i.sectionMarkerCount === 4', 8000);
    out.threeA = info3d;
    await shot('19-3d-section-plane-a.png');

    // ---------- 2) modal validation error + normalize basis ----------
    out.validation = await ev([
      "const setVal=(id,v)=>{const el=document.getElementById(id); el.value=v; el.dispatchEvent(new Event('change',{bubbles:true}));};",
      "document.getElementById('btnSecNew').click(); " + TICK,
      "document.getElementById('secName').value='坏截面';",
      "document.getElementById('secNormalX').value='1'; document.getElementById('secNormalY').value='0'; document.getElementById('secNormalZ').value='2';",
      "document.getElementById('btnSecSave').click(); " + TICK,
      "const errBox=document.getElementById('secFormErrors');",
      "const errShown=!errBox.hidden; const errText=errBox.textContent; const countAfterBad=__v4.state.doc.researchSections.length;",
      "const modalStill=!document.getElementById('sectionModal').hidden;",
      "document.getElementById('btnSecNormalize').click(); " + TICK,
      "const plane={origin:[Number(secOriginX.value),Number(secOriginY.value),Number(secOriginZ.value)],normal:[Number(secNormalX.value),Number(secNormalY.value),Number(secNormalZ.value)],basisU:[Number(secUX.value),Number(secUY.value),Number(secUZ.value)],basisV:[Number(secVX.value),Number(secVY.value),Number(secVZ.value)],thickness:0.2};",
      "const vp=__v4.SG.validatePlane(plane);",
      "document.querySelector('#sectionModal [data-close=\"sectionModal\"]').click(); " + TICK,
      "return {errShown, errText, countAfterBad, modalStill, normalizedValid:vp.ok, normalizedErrors:vp.errors, plane, modalClosed:document.getElementById('sectionModal').hidden, countAfterCancel:__v4.state.doc.researchSections.length};"
    ].join('\n'));
    assert.strictEqual(out.validation.errShown, true);
    assert.ok(/normal must be a unit vector/.test(out.validation.errText), 'validation error shown: ' + out.validation.errText);
    assert.strictEqual(out.validation.countAfterBad, 1, 'invalid section not saved');
    assert.strictEqual(out.validation.modalStill, true, 'modal stays open on invalid');
    assert.strictEqual(out.validation.normalizedValid, true, 'normalize button produces valid right-handed basis: ' + JSON.stringify(out.validation.normalizedErrors));
    assert.strictEqual(out.validation.modalClosed, true);
    assert.strictEqual(out.validation.countAfterCancel, 1);

    // ---------- 3) create Section B via modal (preset XZ) ----------
    out.createB = await ev([
      "const setVal=(id,v)=>{const el=document.getElementById(id); el.value=v; el.dispatchEvent(new Event('change',{bubbles:true}));};",
      "document.getElementById('btnSecNew').click(); " + TICK,
      "document.getElementById('secName').value='XZ 方法截面';",
      "document.getElementById('secColor').value='#4cc9f0';",
      "setVal('secPlanePreset','xz');",
      "document.getElementById('secThickness').value='0.2';",
      "document.getElementById('secExtentU').value='6'; document.getElementById('secExtentV').value='4.4';",
      "document.getElementById('btnSecSave').click(); " + TICK,
      "const d=__v4.state.doc; const b=d.researchSections[1];",
      "const inter=__v4.SG.analyzeIntersections(d);",
      "return {sections:d.researchSections.length, b:{id:b.id,name:b.name,plane:b.plane,color:b.color}, planeInter:__v4.SG.planeIntersection(d.researchSections[0],b).kind, interCounts:inter.counts, geoIds:inter.geometric.map(e=>e.nodeId), assocIds:inter.associated.map(e=>e.nodeId), valid:window.V4Model.validateKnowledge(d).ok, rows:document.querySelectorAll('#sectionList .section-row').length};"
    ].join('\n'));
    assert.strictEqual(out.createB.sections, 2);
    assert.strictEqual(out.createB.b.id, 'section-002');
    assert.strictEqual(out.createB.planeInter, 'intersecting', 'two sections truly intersect');
    assert.deepStrictEqual(out.createB.interCounts, { geometric: 2, associated: 0 });
    assert.deepStrictEqual(out.createB.geoIds, ['n1', 'n2']);
    assert.strictEqual(out.createB.valid, true);
    assert.strictEqual(out.createB.rows, 2);
    await wait3d('i.sectionPlaneCount === 2 && i.sectionLabelCount === 2 && i.sectionMarkerCount === 6', 8000);

    // ---------- 4) edit Section A origin z=2: no node moves, membership recomputes; undo restores ----------
    out.moveSection = await ev([
      "const row=document.querySelector('#sectionList .section-row[data-section-id=\"section-001\"]');",
      "const posBefore=JSON.stringify(__v4.state.doc.spatialMaps[0].nodePositions);",
      "row.querySelectorAll('.section-actions button')[2].click(); " + TICK,
      "const modalOpen=!document.getElementById('sectionModal').hidden;",
      "document.getElementById('secOriginZ').value='2';",
      "document.getElementById('btnSecSave').click(); " + TICK,
      "const d=__v4.state.doc; const a=d.researchSections[0];",
      "const mem=__v4.SG.sectionMembership(a,d); const inter=__v4.SG.analyzeIntersections(d);",
      "return {modalOpen, origin:a.plane.origin, posSame:JSON.stringify(d.spatialMaps[0].nodePositions)===posBefore, geo:mem.geometric, interCounts:inter.counts, dirty:__v4.state.dirty};"
    ].join('\n'));
    assert.strictEqual(out.moveSection.modalOpen, true);
    assert.deepStrictEqual(out.moveSection.origin, [0, 0, 2]);
    assert.strictEqual(out.moveSection.posSame, true, 'moving section plane does not move nodes');
    assert.deepStrictEqual(out.moveSection.geo, ['n7', 'n9'], 'membership recomputed after plane move (n7/n9 at z=2 enter plane A)');
    assert.deepStrictEqual(out.moveSection.interCounts, { geometric: 0, associated: 0 });
    out.moveSectionUndo = await ev([
      "__v4.undo(); await new Promise(r=>setTimeout(r,150));",
      "const d=__v4.state.doc; const a=d.researchSections[0]; const mem=__v4.SG.sectionMembership(a,d); const inter=__v4.SG.analyzeIntersections(d);",
      "return {origin:a.plane.origin, geoCount:mem.counts.geometric, interCounts:inter.counts, geo:mem.geometric};"
    ].join('\n'));
    assert.deepStrictEqual(out.moveSectionUndo.origin, [0, 0, 0], 'undo restores plane origin');
    assert.strictEqual(out.moveSectionUndo.geoCount, 5);
    assert.deepStrictEqual(out.moveSectionUndo.interCounts, { geometric: 2, associated: 0 });

    // ---------- 5) pinned associations via node panel ----------
    out.pins = await ev([
      "const pin=async(nodeId, sectionName)=>{",
      "  __v4.selectNode(nodeId, true); await new Promise(r=>setTimeout(r,140));",
      "  const rows=[...document.querySelectorAll('#sp3NodeSections .node-sec-row')];",
      "  const row=rows.find(r=>r.textContent.includes(sectionName)); if(!row) return 'no-row:'+sectionName;",
      "  const btn=row.querySelector('button'); btn.click(); await new Promise(r=>setTimeout(r,150)); return 'ok';",
      "};",
      "const posBefore=JSON.stringify(__v4.state.doc.spatialMaps[0].nodePositions);",
      "const r3=await pin('n3','XZ 方法截面');",
      "const r4a=await pin('n4','XY 认识论截面');",
      "const r4b=await pin('n4','XZ 方法截面');",
      "const r5=await pin('n5','XY 认识论截面');",
      "const r10=await pin('n10','XY 认识论截面');",
      "const d=__v4.state.doc;",
      "const a=d.researchSections[0], b=d.researchSections[1];",
      "const inter=__v4.SG.analyzeIntersections(d);",
      "const cls3=__v4.SG.classifyNode('n3',d), cls4=__v4.SG.classifyNode('n4',d);",
      "__v4.selectNode('n3', true); await new Promise(r=>setTimeout(r,160));",
      "const label3=document.querySelector('.node-label3d[data-node-id=\"n3\"]');",
      "return {r3,r4a,r4b,r5,r10, posSame:JSON.stringify(d.spatialMaps[0].nodePositions)===posBefore, aPinned:a.membership.pinnedNodeIds, bPinned:b.membership.pinnedNodeIds, geoIds:inter.geometric.map(e=>e.nodeId), assocIds:inter.associated.map(e=>e.nodeId), n3Kind:cls3.intersection&&cls3.intersection.kind, n4Kind:cls4.intersection&&cls4.intersection.kind, n10pos:window.V4Model.getSpatialPosition(d,'n10'), label3:label3?label3.textContent:null, panel3:document.getElementById('sp3NodeSections').textContent.slice(0,200), dirty:__v4.state.dirty, valid:window.V4Model.validateKnowledge(d).ok};"
    ].join('\n'));
    assert.strictEqual(out.pins.r3, 'ok');
    assert.strictEqual(out.pins.r4a, 'ok');
    assert.strictEqual(out.pins.r4b, 'ok');
    assert.strictEqual(out.pins.r5, 'ok');
    assert.strictEqual(out.pins.r10, 'ok');
    assert.strictEqual(out.pins.posSame, true, 'pinning never moves node 3D positions');
    assert.deepStrictEqual(out.pins.aPinned, ['n4', 'n5', 'n10']);
    assert.deepStrictEqual(out.pins.bPinned, ['n3', 'n4']);
    assert.deepStrictEqual(out.pins.geoIds, ['n1', 'n2']);
    assert.deepStrictEqual(out.pins.assocIds, ['n3', 'n4']);
    assert.strictEqual(out.pins.n3Kind, 'associated');
    assert.strictEqual(out.pins.n4Kind, 'associated');
    assert.strictEqual(out.pins.n10pos, null, 'unplaced pinned node stays unplaced');
    assert.ok(out.pins.label3 && out.pins.label3.includes('关联') && out.pins.label3.includes('关联交点'), 'n3 label badges: ' + out.pins.label3);
    assert.ok(out.pins.panel3.includes('关联交点'), 'node panel shows associated intersection');
    assert.strictEqual(out.pins.valid, true);
    info3d = await wait3d('i.sectionPlaneCount === 2 && i.pinnedProjectionCount === 4 && i.intersectionMarkerCount === 4 && i.sectionMarkerCount === 10', 8000);
    out.threePins = info3d;
    await shot('20-3d-sections-pinned-intersections.png');

    // section modal with pinned list (edit A)
    await ev("document.querySelectorAll('#sectionList .section-row[data-section-id=\"section-001\"] .section-actions button')[2].click(); await new Promise(r=>setTimeout(r,200)); return true;");
    await shot('21-section-modal-edit-pinned.png');
    out.modalPinned = await ev([
      "const rows=[...document.querySelectorAll('#secPinnedList .pinned-row')];",
      "const checked=rows.filter(r=>r.querySelector('input').checked).map(r=>r.querySelector('input').dataset.nodeId);",
      "const unplacedText=rows.find(r=>r.querySelector('input').dataset.nodeId==='n10').textContent;",
      "document.querySelector('#sectionModal [data-close=\"sectionModal\"]').click(); await new Promise(r=>setTimeout(r,120));",
      "return {rowCount:rows.length, checked, unplacedText, modalClosed:document.getElementById('sectionModal').hidden};"
    ].join('\n'));
    assert.strictEqual(out.modalPinned.rowCount, 10);
    assert.deepStrictEqual(out.modalPinned.checked.slice().sort(), ['n10', 'n4', 'n5']);
    assert.ok(out.modalPinned.unplacedText.includes('未放置'));
    assert.strictEqual(out.modalPinned.modalClosed, true);

    // ---------- 6) Section Workspace A ----------
    out.wsA = await ev([
      "const row=document.querySelector('#sectionList .section-row[data-section-id=\"section-001\"]');",
      "row.querySelectorAll('.section-actions button')[0].click(); " + TICK,
      "const wi=__v4.getWorkspaceInfo(); const m=wi.model;",
      "return {open:wi.open, sectionId:wi.sectionId, wsHidden:document.getElementById('workspaceWrap').hidden, canvasHidden:document.getElementById('canvasWrap').hidden, spatialHidden:document.getElementById('spatialWrap').hidden, stats:m?m.stats:null, members:m?m.members.map(x=>({id:x.nodeId,geo:x.geometric,assoc:x.associated,inter:x.intersectionKind,uv:x.uv})):null, internal:m?m.internalRelationIds:null, ports:m?m.portNodes:null, unplaced:m?m.unplacedPinned:null, hitNodes:wi.hitNodes.length, hitPorts:wi.hitPorts.length, canvas:wi.canvas, emptyHidden:document.getElementById('wsEmpty').hidden, statsText:document.getElementById('wsStats').textContent.slice(0,300), rule:document.getElementById('wsRule').textContent.slice(0,80), wsSelect:document.getElementById('wsSectionSelect').value, optCount:document.getElementById('wsSectionSelect').options.length, bodyClass:document.body.className};"
    ].join('\n'));
    assert.strictEqual(out.wsA.open, true);
    assert.strictEqual(out.wsA.sectionId, 'section-001');
    assert.strictEqual(out.wsA.wsHidden, false);
    assert.strictEqual(out.wsA.canvasHidden, true);
    assert.strictEqual(out.wsA.spatialHidden, true);
    assert.strictEqual(out.wsA.stats.memberCount, 7);
    assert.strictEqual(out.wsA.stats.geometricCount, 5);
    assert.strictEqual(out.wsA.stats.associatedCount, 2);
    assert.strictEqual(out.wsA.stats.unplacedPinnedCount, 1);
    assert.strictEqual(out.wsA.stats.hiddenMemberCount, 1);
    assert.strictEqual(out.wsA.stats.visibleMemberCount, 7, 'default shows all members incl. hidden');
    assert.strictEqual(out.wsA.stats.internalRelationCount, 5);
    assert.strictEqual(out.wsA.stats.externalRelationCount, 5);
    assert.strictEqual(out.wsA.stats.externalPortCount, 3);
    assert.strictEqual(out.wsA.stats.portItemCount, 5);
    assert.strictEqual(out.wsA.stats.geometricIntersectionCount, 2);
    assert.strictEqual(out.wsA.stats.associatedIntersectionCount, 2);
    assert.deepStrictEqual(out.wsA.internal.slice().sort(), ['r1', 'r10', 'r11', 'r2', 'r9']);
    assert.deepStrictEqual(out.wsA.unplaced, ['n10']);
    assert.strictEqual(out.wsA.hitNodes, 7);
    assert.ok(out.wsA.hitPorts >= 8, '5 port spikes + 3 count pills');
    assert.ok(out.wsA.canvas && out.wsA.canvas.width > 300 && out.wsA.canvas.height > 200, 'workspace canvas sized');
    assert.strictEqual(out.wsA.emptyHidden, true);
    assert.strictEqual(out.wsA.wsSelect, 'section-001');
    assert.strictEqual(out.wsA.optCount, 2);
    assert.ok(out.wsA.rule.includes('全量节点'));
    const mN3 = out.wsA.members.find((x) => x.id === 'n3');
    assert.ok(mN3.geo && mN3.inter === 'associated', 'n3 geometric + associated intersection in workspace');
    const mN4 = out.wsA.members.find((x) => x.id === 'n4');
    assert.ok(mN4.assoc && !mN4.geo && mN4.inter === 'associated', 'n4 pinned projection');
    assert.deepStrictEqual(mN4.uv, { u: 5.5, v: 2.5 }, 'pinned n4 projected foot on plane A');
    await shot('22-workspace-a-members-ports.png');

    // hidden filter is view-only
    out.wsHide = await ev([
      "document.getElementById('wsHideHidden').click(); await new Promise(r=>setTimeout(r,180));",
      "const m=__v4.getWorkspaceInfo().model;",
      "const after={stats:m.stats, hitNodes:__v4.getWorkspaceInfo().hitNodes.length, internal:m.internalRelationIds};",
      "document.getElementById('wsHideHidden').click(); await new Promise(r=>setTimeout(r,180));",
      "return {after, restored:__v4.getWorkspaceInfo().model.stats.visibleMemberCount};"
    ].join('\n'));
    assert.strictEqual(out.wsHide.after.stats.memberCount, 7, 'hidden filter does not change membership');
    assert.strictEqual(out.wsHide.after.stats.geometricCount, 5);
    assert.strictEqual(out.wsHide.after.stats.hiddenMemberCount, 1);
    assert.strictEqual(out.wsHide.after.stats.visibleMemberCount, 6);
    assert.strictEqual(out.wsHide.after.internal.indexOf('r11') < 0, true, 'internal relation touching hidden n6 filtered from drawing');
    assert.strictEqual(out.wsHide.after.internal.length, 4);
    assert.strictEqual(out.wsHide.after.hitNodes, 6);
    assert.strictEqual(out.wsHide.restored, 7);

    // click port n1/r3 -> port info -> locate target in 3D
    out.portClick = await ev([
      "const wi=__v4.getWorkspaceInfo(); const hp=wi.hitPorts.find(h=>h.nodeId==='n1'&&h.relationId==='r3');",
      "const canvas=document.getElementById('wsCanvas'); const rect=canvas.getBoundingClientRect();",
      "canvas.dispatchEvent(new PointerEvent('pointerdown',{clientX:rect.left+hp.x, clientY:rect.top+hp.y, button:0, bubbles:true, pointerId:1}));",
      "canvas.dispatchEvent(new PointerEvent('pointerup',{clientX:rect.left+hp.x, clientY:rect.top+hp.y, button:0, bubbles:true, pointerId:1}));",
      "await new Promise(r=>setTimeout(r,160));",
      "const text=document.getElementById('wsPortInfo').textContent;",
      "return {hit:hp, portInfo:__v4.getWorkspaceInfo().portInfo, text, hasLocate:!!document.querySelector('#wsPortInfo button[data-ws-locate=\"n7\"]'), selected:__v4.state.selectedId};"
    ].join('\n'));
    assert.ok(out.portClick.hit, 'port hit area for n1/r3');
    assert.deepStrictEqual(out.portClick.portInfo, { nodeId: 'n1', relationId: 'r3' });
    assert.ok(out.portClick.text.includes('向外') && out.portClick.text.includes('外部目标庚') && out.portClick.text.includes('目标所属截面'), 'port info shows direction/target/sections: ' + out.portClick.text.slice(0, 200));
    assert.strictEqual(out.portClick.hasLocate, true);
    await shot('23-workspace-port-info.png');
    out.locate = await ev([
      "document.querySelector('#wsPortInfo button[data-ws-locate=\"n7\"]').click(); await new Promise(r=>setTimeout(r,350));",
      "return {wsOpen:__v4.state.workspace.open, wsHidden:document.getElementById('workspaceWrap').hidden, viewMode:__v4.state.viewMode, selected:__v4.state.selectedId, spatialHidden:document.getElementById('spatialWrap').hidden, toast:document.getElementById('toast').textContent};"
    ].join('\n'));
    assert.strictEqual(out.locate.wsOpen, false);
    assert.strictEqual(out.locate.wsHidden, true);
    assert.strictEqual(out.locate.viewMode, '3d');
    assert.strictEqual(out.locate.selected, 'n7', 'locate target in 3D selects target');
    assert.strictEqual(out.locate.spatialHidden, false);
    assert.ok(out.locate.toast.includes('3D 中定位目标'));

    // reopen workspace A, click node, neighborhood depth sync, search locate
    out.wsNeighbor = await ev([
      "document.querySelector('#sectionList .section-row[data-section-id=\"section-001\"] .section-actions button').click(); await new Promise(r=>setTimeout(r,220));",
      "const wi=__v4.getWorkspaceInfo(); const hn=wi.hitNodes.find(h=>h.nodeId==='n2');",
      "const canvas=document.getElementById('wsCanvas'); const rect=canvas.getBoundingClientRect();",
      "canvas.dispatchEvent(new PointerEvent('pointerdown',{clientX:rect.left+hn.x, clientY:rect.top+hn.y, button:0, bubbles:true, pointerId:2}));",
      "canvas.dispatchEvent(new PointerEvent('pointerup',{clientX:rect.left+hn.x, clientY:rect.top+hn.y, button:0, bubbles:true, pointerId:2}));",
      "await new Promise(r=>setTimeout(r,180));",
      "const d1={selected:__v4.state.selectedId, nb:__v4.getWorkspaceModel().neighborhood.nodeIds.slice(), depth:__v4.state.view3d.neighborDepth};",
      "const sel=document.getElementById('wsDepth'); sel.value='2'; sel.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,180));",
      "const d2={nb:__v4.getWorkspaceModel().neighborhood.nodeIds.slice(), depth:__v4.state.view3d.neighborDepth, sp3Depth:document.getElementById('sp3Depth').value};",
      "sel.value='all'; sel.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,180));",
      "const dAll={nb:__v4.getWorkspaceModel().neighborhood.nodeIds.slice(), depth:__v4.state.view3d.neighborDepth};",
      "sel.value='1'; sel.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,180));",
      "return {d1,d2,dAll};"
    ].join('\n'));
    assert.strictEqual(out.wsNeighbor.d1.selected, 'n2', 'workspace click selects node synced with 3D state');
    assert.ok(out.wsNeighbor.d1.nb.includes('n2') && out.wsNeighbor.d1.nb.includes('n1') && out.wsNeighbor.d1.nb.includes('n8') && out.wsNeighbor.d1.nb.includes('n7') && out.wsNeighbor.d1.nb.includes('n9'), 'depth 1 neighborhood: ' + JSON.stringify(out.wsNeighbor.d1.nb));
    assert.ok(!out.wsNeighbor.d1.nb.includes('n3'), 'depth 1 excludes n3');
    assert.ok(out.wsNeighbor.d2.nb.includes('n3') && out.wsNeighbor.d2.nb.includes('n4') && out.wsNeighbor.d2.nb.includes('n10'), 'depth 2 expands: ' + JSON.stringify(out.wsNeighbor.d2.nb));
    assert.strictEqual(out.wsNeighbor.d2.depth, 2);
    assert.strictEqual(out.wsNeighbor.d2.sp3Depth, '2', '3D depth select synced');
    assert.strictEqual(out.wsNeighbor.dAll.depth, 'all');
    assert.ok(out.wsNeighbor.dAll.nb.length >= out.wsNeighbor.d2.nb.length);

    out.wsSearch = await ev([
      "const inp=document.getElementById('wsSearch'); inp.value='内部辛'; document.getElementById('btnWsSearch').click(); await new Promise(r=>setTimeout(r,220));",
      "const found={selected:__v4.state.selectedId, toast:document.getElementById('toast').textContent};",
      "inp.value='不存在的节点xyz'; document.getElementById('btnWsSearch').click(); await new Promise(r=>setTimeout(r,180));",
      "const missing={selected:__v4.state.selectedId, toast:document.getElementById('toast').textContent};",
      "return {found, missing};"
    ].join('\n'));
    assert.strictEqual(out.wsSearch.found.selected, 'n8');
    assert.ok(out.wsSearch.found.toast.includes('已定位成员'));
    assert.ok(out.wsSearch.missing.toast.includes('未找到匹配节点'));

    // switch to Section B
    out.wsB = await ev([
      "const sel=document.getElementById('wsSectionSelect'); sel.value='section-002'; sel.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,250));",
      "const wi=__v4.getWorkspaceInfo(); const m=wi.model;",
      "return {sectionId:wi.sectionId, stats:m.stats, internal:m.internalRelationIds, ports:m.portNodes, geoInter:__v4.getWorkspaceModel().intersections.geometricIds, assocInter:__v4.getWorkspaceModel().intersections.associatedIds, members:m.members.map(x=>({id:x.nodeId,geo:x.geometric,assoc:x.associated,inter:x.intersectionKind}))};"
    ].join('\n'));
    assert.strictEqual(out.wsB.sectionId, 'section-002');
    assert.strictEqual(out.wsB.stats.memberCount, 4);
    assert.strictEqual(out.wsB.stats.geometricCount, 2);
    assert.strictEqual(out.wsB.stats.associatedCount, 2);
    assert.deepStrictEqual(out.wsB.internal, ['r1']);
    assert.strictEqual(out.wsB.stats.externalRelationCount, 9);
    assert.strictEqual(out.wsB.stats.externalPortCount, 4);
    assert.strictEqual(out.wsB.stats.portItemCount, 9);
    assert.deepStrictEqual(out.wsB.geoInter, ['n1', 'n2']);
    assert.deepStrictEqual(out.wsB.assocInter, ['n3', 'n4']);
    const bN3 = out.wsB.members.find((x) => x.id === 'n3');
    assert.ok(!bN3.geo && bN3.assoc && bN3.inter === 'associated', 'n3 pinned projection in B + associated intersection');
    await shot('24-workspace-b-pinned-assoc.png');

    // back to A, include structure edges
    out.wsStructure = await ev([
      "const sel=document.getElementById('wsSectionSelect'); sel.value='section-001'; sel.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,200));",
      "document.getElementById('wsIncludeStructure').click(); await new Promise(r=>setTimeout(r,220));",
      "const m=__v4.getWorkspaceInfo().model;",
      "const withStruct={stats:m.stats, structureCount:m.stats.structureEdgeCount};",
      "document.getElementById('wsIncludeStructure').click(); await new Promise(r=>setTimeout(r,180));",
      "return {withStruct, defaultCount:__v4.getWorkspaceInfo().model.stats.structureEdgeCount};"
    ].join('\n'));
    assert.ok(out.wsStructure.withStruct.structureCount >= 2, 'structure edges shown when enabled: ' + JSON.stringify(out.wsStructure));
    assert.strictEqual(out.wsStructure.defaultCount, 0);

    // close workspace
    out.wsClose = await ev([
      "document.getElementById('btnWsBack').click(); await new Promise(r=>setTimeout(r,250));",
      "return {open:__v4.state.workspace.open, wsHidden:document.getElementById('workspaceWrap').hidden, viewMode:__v4.state.viewMode, spatialHidden:document.getElementById('spatialWrap').hidden, bodyClass:document.body.className};"
    ].join('\n'));
    assert.strictEqual(out.wsClose.open, false);
    assert.strictEqual(out.wsClose.wsHidden, true);
    assert.strictEqual(out.wsClose.spatialHidden, false);
    await sleep(200);

    // ---------- 7) empty section C + empty workspace + delete section keeps data ----------
    out.emptySection = await ev([
      "const setVal=(id,v)=>{const el=document.getElementById(id); el.value=v; el.dispatchEvent(new Event('change',{bubbles:true}));};",
      "document.getElementById('btnSecNew').click(); " + TICK,
      "document.getElementById('secName').value='远处空截面';",
      "document.getElementById('secColor').value='#ff9f43';",
      "setVal('secPlanePreset','xy');",
      "document.getElementById('secOriginZ').value='100';",
      "document.getElementById('secThickness').value='0.1';",
      "document.getElementById('secExtentU').value='6'; document.getElementById('secExtentV').value='4.4';",
      "document.getElementById('btnSecSave').click(); " + TICK,
      "const d=__v4.state.doc; const c=d.researchSections[2];",
      "return {sections:d.researchSections.length, id:c.id, origin:c.plane.origin};"
    ].join('\n'));
    assert.strictEqual(out.emptySection.sections, 3);
    assert.strictEqual(out.emptySection.id, 'section-003');
    assert.deepStrictEqual(out.emptySection.origin, [0, 0, 100]);
    out.wsEmpty = await ev([
      "const row=document.querySelector('#sectionList .section-row[data-section-id=\"section-003\"]');",
      "row.querySelectorAll('.section-actions button')[0].click(); await new Promise(r=>setTimeout(r,250));",
      "const wi=__v4.getWorkspaceInfo(); const empty=document.getElementById('wsEmpty');",
      "return {open:wi.open, stats:wi.model.stats, emptyHidden:empty.hidden, emptyText:empty.textContent, hitNodes:wi.hitNodes.length, hitPorts:wi.hitPorts.length};"
    ].join('\n'));
    assert.strictEqual(out.wsEmpty.open, true);
    assert.strictEqual(out.wsEmpty.stats.memberCount, 0);
    assert.strictEqual(out.wsEmpty.emptyHidden, false);
    assert.ok(out.wsEmpty.emptyText.includes('暂无已放置的几何成员或关联成员'));
    assert.strictEqual(out.wsEmpty.hitNodes, 0);
    await shot('25-workspace-empty-state.png');
    out.deleteSection = await ev([
      "const nodesBefore=JSON.stringify(__v4.state.doc.nodes); const posBefore=JSON.stringify(__v4.state.doc.spatialMaps[0].nodePositions); const relsBefore=JSON.stringify(__v4.state.doc.relations); const layoutsBefore=JSON.stringify(__v4.state.doc.layouts);",
      "document.getElementById('btnWsBack').click(); await new Promise(r=>setTimeout(r,220));",
      "const row=document.querySelector('#sectionList .section-row[data-section-id=\"section-003\"]');",
      "row.querySelectorAll('.section-actions button')[3].click(); await new Promise(r=>setTimeout(r,150));",
      "const confirmOpen=!document.getElementById('confirmModal').hidden; const confirmText=document.getElementById('confirmModal').textContent;",
      "document.getElementById('btnConfirmOk').click(); await new Promise(r=>setTimeout(r,250));",
      "const d=__v4.state.doc;",
      "return {confirmOpen, confirmText:confirmText.slice(0,160), sections:d.researchSections.length, nodesSame:JSON.stringify(d.nodes)===nodesBefore, posSame:JSON.stringify(d.spatialMaps[0].nodePositions)===posBefore, relsSame:JSON.stringify(d.relations)===relsBefore, layoutSame:JSON.stringify(d.layouts)===layoutsBefore, rows:document.querySelectorAll('#sectionList .section-row').length, valid:window.V4Model.validateKnowledge(d).ok};"
    ].join('\n'));
    assert.strictEqual(out.deleteSection.confirmOpen, true);
    assert.ok(out.deleteSection.confirmText.includes('只删除截面定义'));
    assert.strictEqual(out.deleteSection.sections, 2);
    assert.strictEqual(out.deleteSection.nodesSame, true);
    assert.strictEqual(out.deleteSection.posSame, true, 'section delete keeps 3D positions');
    assert.strictEqual(out.deleteSection.relsSame, true, 'section delete keeps relations');
    assert.strictEqual(out.deleteSection.layoutSame, true, 'section delete keeps 2D layout');
    assert.strictEqual(out.deleteSection.rows, 2);
    assert.strictEqual(out.deleteSection.valid, true);

    // visibility toggle only view (does not change membership)
    out.visibility = await ev([
      "const row=document.querySelector('#sectionList .section-row[data-section-id=\"section-001\"]');",
      "const geoBefore=__v4.SG.sectionMembership(__v4.state.doc.researchSections[0],__v4.state.doc).counts.geometric;",
      "row.querySelector('.section-row-top input[type=checkbox]').click(); await new Promise(r=>setTimeout(r,200));",
      "const infoOff=__v4.get3dInfo();",
      "const row2=document.querySelector('#sectionList .section-row[data-section-id=\"section-001\"]'); row2.querySelector('.section-row-top input[type=checkbox]').click(); await new Promise(r=>setTimeout(r,220));",
      "const infoOn=__v4.get3dInfo();",
      "return {visibleAfterOff:__v4.state.doc.researchSections[0].visible, planesOff:infoOff.sectionPlaneCount, planesOn:infoOn.sectionPlaneCount, geoBefore, geoAfter:__v4.SG.sectionMembership(__v4.state.doc.researchSections[0],__v4.state.doc).counts.geometric};"
    ].join('\n'));
    assert.strictEqual(out.visibility.planesOff, 1);
    assert.strictEqual(out.visibility.planesOn, 2);
    assert.strictEqual(out.visibility.geoBefore, out.visibility.geoAfter, 'section.visible does not change membership');

    // ---------- 8) layout preview sectionImpact ----------
    out.layoutPreview = await ev([
      "const doc=__v4.state.doc; const before={pos:JSON.stringify(doc.spatialMaps[0].nodePositions), sec:JSON.stringify(doc.researchSections), layout:JSON.stringify(doc.layouts)};",
      "window.__layoutBefore=JSON.parse(JSON.stringify(doc));",
      "document.getElementById('btnSp3GlobalPreview').click();",
      "for(let i=0;i<80 && !__v4.state.view3d.preview;i++) await new Promise(r=>setTimeout(r,120));",
      "await new Promise(r=>setTimeout(r,250));",
      "const p=__v4.state.view3d.preview; const modal=document.getElementById('layoutPreviewModal');",
      "const body=document.getElementById('layoutPreviewBody').textContent;",
      "const impact=p?p.sectionImpact:null;",
      "const sum=__v4.SG.summarizeSectionImpact(impact);",
      "return {previewOk:!!p, modalOpen:!modal.hidden, changes:p?p.changes.length:0, impactLen:impact?impact.length:0, impact, sum, bodyHasTitle:body.includes('截面影响（Section Impact）'), bodyHasWarning:body.includes('将改变'), bodyHasPinned:body.includes('pinned 成员：不变'), confirmText:document.getElementById('btnLayoutConfirm').textContent, docSame:before.pos===JSON.stringify(__v4.state.doc.spatialMaps[0].nodePositions), secSame:before.sec===JSON.stringify(__v4.state.doc.researchSections), layoutSame:before.layout===JSON.stringify(__v4.state.doc.layouts), op:p?p.op:null};"
    ].join('\n'));
    assert.strictEqual(out.layoutPreview.previewOk, true, 'global preview created');
    assert.strictEqual(out.layoutPreview.modalOpen, true);
    assert.ok(out.layoutPreview.changes > 0, 'global preview moves nodes');
    assert.ok(out.layoutPreview.impactLen >= 1, 'sectionImpact non-empty for layout changing members');
    assert.ok(out.layoutPreview.sum.changedGeometricMemberCount > 0, 'changed geometric members counted');
    assert.strictEqual(out.layoutPreview.bodyHasTitle, true);
    assert.strictEqual(out.layoutPreview.bodyHasWarning, true);
    assert.strictEqual(out.layoutPreview.bodyHasPinned, true);
    assert.ok(out.layoutPreview.confirmText.includes('截面影响'), 'confirm button shows section impact');
    assert.strictEqual(out.layoutPreview.docSame, true, 'preview does not mutate doc');
    assert.strictEqual(out.layoutPreview.secSame, true);
    assert.strictEqual(out.layoutPreview.layoutSame, true);
    await ev("const el=document.querySelector('#layoutPreviewBody .si-warning'); if(el) el.scrollIntoView({block:'start'}); await new Promise(r=>setTimeout(r,250)); return true;");
    await shot('26-layout-preview-section-impact.png');

    // cancel -> unchanged
    out.layoutCancel = await ev([
      "document.getElementById('btnLayoutCancel').click(); await new Promise(r=>setTimeout(r,220));",
      "const doc=__v4.state.doc;",
      "return {modalHidden:document.getElementById('layoutPreviewModal').hidden, previewNull:__v4.state.view3d.preview===null, posSame:JSON.stringify(doc.spatialMaps[0].nodePositions)===JSON.stringify(window.__layoutBefore.spatialMaps[0].nodePositions), secSame:JSON.stringify(doc.researchSections)===JSON.stringify(window.__layoutBefore.researchSections)};"
    ].join('\n'));
    assert.strictEqual(out.layoutCancel.modalHidden, true);
    assert.strictEqual(out.layoutCancel.previewNull, true);
    assert.strictEqual(out.layoutCancel.posSame, true);
    assert.strictEqual(out.layoutCancel.secSame, true);

    // tamper rejected
    out.layoutTamper = await ev([
      "document.getElementById('btnSp3GlobalPreview').click();",
      "for(let i=0;i<80 && !__v4.state.view3d.preview;i++) await new Promise(r=>setTimeout(r,120));",
      "await new Promise(r=>setTimeout(r,200));",
      "const p=__v4.state.view3d.preview; const posBefore=JSON.stringify(__v4.state.doc.spatialMaps[0].nodePositions);",
      "p.sectionImpact[0].addedGeometricIds.push('fake-node');",
      "const v=window.V4SpatialLayout.validatePreview(__v4.state.doc,p);",
      "__v4.confirmLayoutPreview(); await new Promise(r=>setTimeout(r,220));",
      "return {validOk:v.ok, errors:v.errors, modalHidden:document.getElementById('layoutPreviewModal').hidden, posSame:JSON.stringify(__v4.state.doc.spatialMaps[0].nodePositions)===posBefore, toast:document.getElementById('toast').textContent, secSame:JSON.stringify(__v4.state.doc.researchSections)===JSON.stringify(window.__layoutBefore.researchSections)};"
    ].join('\n'));
    assert.strictEqual(out.layoutTamper.validOk, false);
    assert.ok(out.layoutTamper.errors.some((e) => /sectionImpact/.test(e)), 'tamper error mentions sectionImpact: ' + JSON.stringify(out.layoutTamper.errors));
    assert.strictEqual(out.layoutTamper.posSame, true, 'tampered preview not applied');
    assert.ok(out.layoutTamper.toast.includes('已回滚'), 'tamper rollback toast');
    assert.strictEqual(out.layoutTamper.secSame, true);

    // fresh preview -> confirm apply
    out.layoutApply = await ev([
      "document.getElementById('btnSp3GlobalPreview').click();",
      "for(let i=0;i<80 && !__v4.state.view3d.preview;i++) await new Promise(r=>setTimeout(r,120));",
      "await new Promise(r=>setTimeout(r,200));",
      "const p=__v4.state.view3d.preview; window.__previewImpact=JSON.parse(JSON.stringify(p.sectionImpact)); window.__previewChanges=p.changes.length;",
      "document.getElementById('btnLayoutConfirm').click(); await new Promise(r=>setTimeout(r,300));",
      "const d=__v4.state.doc; const before=window.__layoutBefore;",
      "const a=JSON.parse(JSON.stringify(d)); const b=JSON.parse(JSON.stringify(before)); a.spatialMaps[0].nodePositions={}; b.spatialMaps[0].nodePositions={};",
      "const recomputed=__v4.SG.computeSectionImpact(before,d);",
      "const secA=d.researchSections[0], secB=d.researchSections[1];",
      "return {modalHidden:document.getElementById('layoutPreviewModal').hidden, previewNull:__v4.state.view3d.preview===null, posChanged:JSON.stringify(d.spatialMaps[0].nodePositions)!==JSON.stringify(before.spatialMaps[0].nodePositions), secSame:JSON.stringify(d.researchSections)===JSON.stringify(before.researchSections), layoutSame:JSON.stringify(d.layouts)===JSON.stringify(before.layouts), nodesSame:JSON.stringify(d.nodes)===JSON.stringify(before.nodes), relsSame:JSON.stringify(d.relations)===JSON.stringify(before.relations), onlyPositions:JSON.stringify(a)===JSON.stringify(b), impactMatches:JSON.stringify(recomputed)===JSON.stringify(window.__previewImpact), pinnedA:d.researchSections[0].membership.pinnedNodeIds, pinnedB:d.researchSections[1].membership.pinnedNodeIds, toast:document.getElementById('toast').textContent, dirty:__v4.state.dirty, valid:window.V4Model.validateKnowledge(d).ok};"
    ].join('\n'));
    assert.strictEqual(out.layoutApply.modalHidden, true);
    assert.strictEqual(out.layoutApply.posChanged, true);
    assert.strictEqual(out.layoutApply.secSame, true, 'sections byte-identical after layout apply');
    assert.strictEqual(out.layoutApply.layoutSame, true, '2D layout untouched');
    assert.strictEqual(out.layoutApply.nodesSame, true);
    assert.strictEqual(out.layoutApply.relsSame, true);
    assert.strictEqual(out.layoutApply.onlyPositions, true, 'only SpatialMap.nodePositions changed');
    assert.strictEqual(out.layoutApply.impactMatches, true, 'recomputed impact matches preview');
    assert.deepStrictEqual(out.layoutApply.pinnedA, ['n4', 'n5', 'n10'], 'pinned unchanged');
    assert.deepStrictEqual(out.layoutApply.pinnedB, ['n3', 'n4'], 'pinned unchanged');
    assert.strictEqual(out.layoutApply.dirty, true);
    assert.strictEqual(out.layoutApply.valid, true);
    await sleep(400);
    await shot('27-3d-after-layout-section-changes.png');

    // undo -> positions & memberships restored; redo -> applied again
    out.layoutUndo = await ev([
      "__v4.undo(); await new Promise(r=>setTimeout(r,220));",
      "const d=__v4.state.doc; const before=window.__layoutBefore;",
      "const a=d.researchSections[0], b=d.researchSections[1];",
      "return {posRestored:JSON.stringify(d.spatialMaps[0].nodePositions)===JSON.stringify(before.spatialMaps[0].nodePositions), secSame:JSON.stringify(d.researchSections)===JSON.stringify(before.researchSections), geoA:__v4.SG.sectionMembership(a,d).counts.geometric, geoB:__v4.SG.sectionMembership(b,d).counts.geometric, inter:__v4.SG.analyzeIntersections(d).counts};"
    ].join('\n'));
    assert.strictEqual(out.layoutUndo.posRestored, true, 'undo restores 3D positions');
    assert.strictEqual(out.layoutUndo.secSame, true);
    assert.strictEqual(out.layoutUndo.geoA, 5);
    assert.strictEqual(out.layoutUndo.geoB, 2);
    assert.deepStrictEqual(out.layoutUndo.inter, { geometric: 2, associated: 2 });
    out.layoutRedo = await ev([
      "__v4.redo(); await new Promise(r=>setTimeout(r,220));",
      "const d=__v4.state.doc; return {posApplied:JSON.stringify(d.spatialMaps[0].nodePositions)!==JSON.stringify(window.__layoutBefore.spatialMaps[0].nodePositions), secSame:JSON.stringify(d.researchSections)===JSON.stringify(window.__layoutBefore.researchSections)};"
    ].join('\n'));
    assert.strictEqual(out.layoutRedo.posApplied, true);
    assert.strictEqual(out.layoutRedo.secSame, true);

    // local preview with sections
    out.localPreview = await ev([
      "__v4.selectNode('n2', true); await new Promise(r=>setTimeout(r,160));",
      "document.getElementById('btnSp3LocalPreview').click();",
      "for(let i=0;i<80 && !__v4.state.view3d.preview;i++) await new Promise(r=>setTimeout(r,120));",
      "await new Promise(r=>setTimeout(r,220));",
      "const p=__v4.state.view3d.preview; const body=document.getElementById('layoutPreviewBody').textContent;",
      "const v=window.V4SpatialLayout.validatePreview(__v4.state.doc,p);",
      "const res={op:p?p.op:null, impactArray:Array.isArray(p?p.sectionImpact:null), impactLen:p?p.sectionImpact.length:0, valid:v.ok, bodyHasImpact:body.includes('截面影响（Section Impact）'), modalOpen:!document.getElementById('layoutPreviewModal').hidden};",
      "document.getElementById('btnLayoutCancel').click(); await new Promise(r=>setTimeout(r,180));",
      "return res;"
    ].join('\n'));
    assert.strictEqual(out.localPreview.op, 'local-optimize');
    assert.strictEqual(out.localPreview.impactArray, true);
    assert.strictEqual(out.localPreview.valid, true);
    assert.strictEqual(out.localPreview.bodyHasImpact, true);
    assert.strictEqual(out.localPreview.modalOpen, true);

    // initialize with sections (places unplaced n10 only; sections untouched)
    out.init = await ev([
      "const d0=__v4.state.doc; const pos0=JSON.stringify(d0.spatialMaps[0].nodePositions); const sec0=JSON.stringify(d0.researchSections);",
      "document.getElementById('btnSp3Init').click(); await new Promise(r=>setTimeout(r,350));",
      "const d=__v4.state.doc;",
      "const placedIds=Object.keys(d.spatialMaps[0].nodePositions).filter(id=>{const p=d.spatialMaps[0].nodePositions[id];return p&&p.status!=='unplaced';});",
      "const oldPlaced=JSON.parse(pos0); let oldSame=true; Object.keys(oldPlaced).forEach(id=>{ if(JSON.stringify(d.spatialMaps[0].nodePositions[id])!==JSON.stringify(oldPlaced[id])) oldSame=false; });",
      "return {n10:d.spatialMaps[0].nodePositions.n10, placedCount:placedIds.length, oldSame, secSame:JSON.stringify(d.researchSections)===sec0, pinnedA:d.researchSections[0].membership.pinnedNodeIds, toast:document.getElementById('toast').textContent, dirty:__v4.state.dirty, valid:window.V4Model.validateKnowledge(d).ok};"
    ].join('\n'));
    assert.ok(out.init.n10 && out.init.n10.status !== 'unplaced', 'initialize places unplaced n10');
    assert.strictEqual(out.init.placedCount, 10);
    assert.strictEqual(out.init.oldSame, true, 'initialize never moves existing placed nodes');
    assert.strictEqual(out.init.secSame, true, 'initialize keeps sections byte-identical');
    assert.deepStrictEqual(out.init.pinnedA, ['n4', 'n5', 'n10']);
    assert.ok(out.init.toast.includes('初始化完成'));
    assert.strictEqual(out.init.valid, true);

    // save + reload persistence
    out.save = await ev([
      "document.getElementById('btnSave').click(); " + WAIT_SAVED,
      "return {revision:__v4.state.revision, dirty:__v4.state.dirty, secCount:__v4.state.doc.researchSections.length, toast:document.getElementById('toast').textContent};"
    ].join('\n'));
    assert.strictEqual(out.save.revision, 2, 'save revision: ' + JSON.stringify(out.save));
    assert.strictEqual(out.save.dirty, false);
    assert.strictEqual(out.save.secCount, 2);
    await navigate(BASE);
    out.reload = await ev([
      "const d=__v4.state.doc; const a=d.researchSections[0], b=d.researchSections[1];",
      "return {sections:d.researchSections.length, names:d.researchSections.map(s=>s.name), pinnedA:a.membership.pinnedNodeIds, pinnedB:b.membership.pinnedNodeIds, planes:a.plane, n10:d.spatialMaps[0].nodePositions.n10, geoA:__v4.SG.sectionMembership(a,d).counts.geometric, geoB:__v4.SG.sectionMembership(b,d).counts.geometric, inter:__v4.SG.analyzeIntersections(d).counts, mapSections:d.spatialMaps[0].sections.length, rows:document.querySelectorAll('#sectionList .section-row').length, valid:window.V4Model.validateKnowledge(d).ok, revision:__v4.state.revision};"
    ].join('\n'));
    assert.strictEqual(out.reload.sections, 2);
    assert.deepStrictEqual(out.reload.names, ['XY 认识论截面', 'XZ 方法截面']);
    assert.deepStrictEqual(out.reload.pinnedA, ['n4', 'n5', 'n10']);
    assert.deepStrictEqual(out.reload.pinnedB, ['n3', 'n4']);
    assert.ok(out.reload.n10 && out.reload.n10.status !== 'unplaced', 'n10 placement persisted');
    assert.strictEqual(out.reload.mapSections, 0);
    assert.strictEqual(out.reload.rows, 2);
    assert.strictEqual(out.reload.valid, true);
    assert.strictEqual(out.reload.revision, 2);

    // ---------- 9) readonly: browse/preview allowed; edits/apply rejected ----------
    await navigate(BASE + '?readonly=1');
    await ev("document.getElementById('btnView3D').click(); await new Promise(r=>setTimeout(r,300)); return true;");
    await wait3d('i.available && i.active && i.sectionPlaneCount === 2', 12000);
    out.readonly = await ev([
      "const s=__v4.state;",
      "const roRows=[...document.querySelectorAll('#sectionList .section-row')];",
      "const editDis=roRows.map(r=>r.querySelectorAll('.section-actions button')[2].disabled);",
      "const delDis=roRows.map(r=>r.querySelectorAll('.section-actions button')[3].disabled);",
      "const newDis=document.getElementById('btnSecNew').disabled;",
      "const secBefore=JSON.stringify(s.doc.researchSections); const posBefore=JSON.stringify(s.doc.spatialMaps[0].nodePositions);",
      "__v4.openSectionModal('edit','section-001'); await new Promise(r=>setTimeout(r,120));",
      "const modalBlocked=document.getElementById('sectionModal').hidden && document.getElementById('toast').textContent.includes('只读模式');",
      "const enterBtn=roRows[0].querySelectorAll('.section-actions button')[0]; enterBtn.click(); await new Promise(r=>setTimeout(r,260));",
      "const wi=__v4.getWorkspaceInfo(); const wsOk=wi.open && wi.model && wi.model.stats.memberCount>=0;",
      "const wsHitPorts=wi.hitPorts.length;",
      "document.getElementById('btnWsBack').click(); await new Promise(r=>setTimeout(r,220));",
      "document.getElementById('btnSp3GlobalPreview').click();",
      "for(let i=0;i<80 && !s.view3d.preview;i++) await new Promise(r=>setTimeout(r,120));",
      "await new Promise(r=>setTimeout(r,220));",
      "const p=s.view3d.preview; const body=document.getElementById('layoutPreviewBody').textContent;",
      "const confirmDis=document.getElementById('btnLayoutConfirm').disabled;",
      "const impactLen=p?p.sectionImpact.length:0;",
      "__v4.confirmLayoutPreview(); await new Promise(r=>setTimeout(r,200));",
      "const toast=document.getElementById('toast').textContent;",
      "return {readonly:s.readonly, bannerHidden:document.getElementById('readonlyBanner').hidden, editDis, delDis, newDis, modalBlocked, wsOk, wsHitPorts, previewOpen:!!p, impactLen, bodyHasImpact:body.includes('截面影响（Section Impact）'), confirmDis, toast, secSame:JSON.stringify(s.doc.researchSections)===secBefore, posSame:JSON.stringify(s.doc.spatialMaps[0].nodePositions)===posBefore, dirty:s.dirty};"
    ].join('\n'));
    assert.strictEqual(out.readonly.readonly, true);
    assert.strictEqual(out.readonly.bannerHidden, false);
    assert.deepStrictEqual(out.readonly.editDis, [true, true]);
    assert.deepStrictEqual(out.readonly.delDis, [true, true]);
    assert.strictEqual(out.readonly.newDis, true);
    assert.strictEqual(out.readonly.modalBlocked, true);
    assert.strictEqual(out.readonly.wsOk, true, 'workspace browsing allowed in readonly');
    assert.ok(out.readonly.wsHitPorts > 0, 'ports visible in readonly workspace');
    assert.strictEqual(out.readonly.previewOpen, true, 'layout preview allowed in readonly');
    assert.ok(out.readonly.impactLen >= 0);
    assert.strictEqual(out.readonly.bodyHasImpact, true);
    assert.strictEqual(out.readonly.confirmDis, true);
    assert.ok(out.readonly.toast.includes('只读模式'), 'readonly apply rejected: ' + out.readonly.toast);
    assert.strictEqual(out.readonly.secSame, true);
    assert.strictEqual(out.readonly.posSame, true);
    assert.strictEqual(out.readonly.dirty, false);
    await ev("const el=document.querySelector('#layoutPreviewBody .si-warning'); if(el) el.scrollIntoView({block:'start'}); await new Promise(r=>setTimeout(r,250)); return true;");
    await shot('28-readonly-preview-section-impact.png');

    out.errors = errors;
    assert.deepStrictEqual(errors, [], 'no console errors / exceptions');
    console.log(JSON.stringify(out, null, 2));
    console.log('v4 phase4 browser smoke OK');
  } finally {
    try { if (ws) ws.close(); } catch (e) { /* ignore */ }
    try { if (edge && edge.exitCode === null) edge.kill(); } catch (e) { /* ignore */ }
    await stopServer(server);
    await sleep(400);
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
})().catch((err) => { console.error(err); process.exit(1); });
