#!/usr/bin/env node
'use strict';
/* v4 Phase 3 — server: SpatialMap save/load/validation, old-doc compatibility, readonly, static assets. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const M = require('../web/model.js');
const { createV4Server } = require('../server.js');

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}
function close(server) { return new Promise((resolve) => server.close(() => resolve())); }
async function req(port, method, url, body, raw) {
  const res = await fetch('http://127.0.0.1:' + port + url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body === undefined ? undefined : (raw ? body : JSON.stringify(body))
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) { data = { raw: text }; }
  return { status: res.status, data, headers: res.headers };
}
function sha(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }

(async function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v4-phase3-server-'));
  const dataDir = path.join(tmpRoot, 'data');
  let server = createV4Server({ dataDir, quiet: true, disablePicker: true });
  let port = await listen(server);
  try {
    // health keeps phase 2 for existing tests and reports Phase 3 features
    let r = await req(port, 'GET', '/api/health');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.phase, 2, 'existing Phase 2 smoke expects health.phase === 2');
    assert.strictEqual(r.data.features.spatial3d, true);
    assert.strictEqual(r.data.features.layoutEngine, true);

    // static Phase 3 assets are served locally (no CDN)
    for (const asset of ['/vendor/three.min.js', '/spatial-layout.js', '/spatial-scene.js', '/spatial3d.js', '/spatial3d.js']) {
      r = await req(port, 'GET', asset);
      assert.strictEqual(r.status, 200, asset + ' should be served');
      assert.ok(r.data.raw.length > 100, asset + ' should have content');
    }
    r = await req(port, 'GET', '/spatial-layout.js');
    assert.ok(/javascript/.test(r.headers.get('content-type') || ''), 'JS content-type');
    r = await req(port, 'GET', '/vendor/three.min.js');
    assert.ok(/three/i.test(r.data.raw), 'three.js content');

    // build a doc with SpatialMap positions
    let doc = M.createEmptyKnowledge(1000);
    doc = M.addNode(doc, { id: 'n-001', title: '根', type: 'concept' }, 1001).doc;
    doc = M.addNode(doc, { id: 'n-002', title: '子', type: 'theory', mapParentId: 'n-001' }, 1002).doc;
    doc = M.addNode(doc, { id: 'n-003', title: '手动', type: 'note' }, 1003).doc;
    doc = M.addRelation(doc, { id: 'rel-001', from: 'n-001', to: 'n-002', type: 'supports' }, 1004).doc;
    doc = M.setSpatialPosition(doc, 'n-001', { x: 1, y: 2, z: 3 }, { mode: 'auto' }, 1005).doc;
    doc = M.setSpatialPosition(doc, 'n-002', { x: -1.5, y: 0.25, z: 4 }, { mode: 'auto' }, 1006).doc;
    doc = M.setSpatialLocked(doc, 'n-002', true, 1007).doc;
    doc = M.setSpatialPosition(doc, 'n-003', { x: 9, y: 8, z: 7 }, null, 1008).doc;
    assert.strictEqual(M.validateKnowledge(doc).ok, true);

    // save + reload preserves SpatialMap
    r = await req(port, 'POST', '/api/knowledge', { knowledge: doc, baseRevision: 0 });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.revision, 1);
    assert.strictEqual(r.data.knowledge.spatialMaps.length, 1);
    assert.deepStrictEqual(r.data.knowledge.spatialMaps[0].nodePositions['n-002'], { x: -1.5, y: 0.25, z: 4, mode: 'auto', locked: true, status: 'locked' });
    r = await req(port, 'GET', '/api/knowledge');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.revision, 1);
    assert.deepStrictEqual(r.data.knowledge.spatialMaps, doc.spatialMaps);
    assert.strictEqual(M.validateKnowledge(r.data.knowledge).ok, true);
    const savedPath = path.join(dataDir, 'knowledge.json');
    const rev1Hash = sha(savedPath);

    // old Phase 2 doc without spatialMaps is accepted and preserved as-is
    const oldNoMap = M.clone(doc);
    delete oldNoMap.spatialMaps;
    assert.strictEqual(M.validateKnowledge(oldNoMap).ok, true);
    r = await req(port, 'POST', '/api/knowledge', { knowledge: oldNoMap, baseRevision: 1 });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.knowledge.spatialMaps, undefined, 'server does not inject spatialMaps into old doc');
    r = await req(port, 'GET', '/api/knowledge');
    assert.strictEqual(r.data.knowledge.spatialMaps, undefined);
    assert.strictEqual(r.data.revision, 2);
    const rev2Hash = sha(savedPath);
    // backup written before overwriting an existing file
    const backups = fs.readdirSync(path.join(dataDir, 'backups')).filter((f) => f.startsWith('knowledge-') && f.endsWith('.json'));
    assert.ok(backups.length >= 1, 'backup created on overwrite');

    // old doc with spatialMaps: [] also accepted
    const oldEmpty = M.clone(oldNoMap);
    oldEmpty.spatialMaps = [];
    r = await req(port, 'POST', '/api/knowledge', { knowledge: oldEmpty, baseRevision: 2 });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.deepStrictEqual(r.data.knowledge.spatialMaps, []);

    // app-style save: ensureSpatialMap writes default map for old doc
    const ensured = M.ensureSpatialMap(oldNoMap);
    assert.strictEqual(ensured.spatialMaps[0].id, 'map-main');
    r = await req(port, 'POST', '/api/knowledge', { knowledge: ensured, baseRevision: 3 });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.knowledge.spatialMaps[0].id, 'map-main');
    assert.strictEqual(M.validateKnowledge(r.data.knowledge).ok, true);
    const rev4 = r.data.revision;
    const rev4Hash = sha(savedPath);

    // invalid SpatialMap payloads are rejected and never overwrite the file
    const badCases = [
      ['orphan position', (d) => { d.spatialMaps[0].nodePositions['n-999'] = { x: 1, y: 2, z: 3, mode: 'auto', locked: false, status: 'placed' }; }],
      ['unknown status', (d) => { d.spatialMaps[0].nodePositions['n-001'].status = 'weird'; }],
      ['unknown mode', (d) => { d.spatialMaps[0].nodePositions['n-001'].mode = 'robot'; }],
      ['locked type', (d) => { d.spatialMaps[0].nodePositions['n-001'].locked = 'no'; }],
      ['locked inconsistency', (d) => { d.spatialMaps[0].nodePositions['n-001'].locked = true; }],
      ['status locked inconsistency', (d) => { d.spatialMaps[0].nodePositions['n-001'].status = 'locked'; }],
      ['missing mode', (d) => { delete d.spatialMaps[0].nodePositions['n-001'].mode; }],
      ['missing locked', (d) => { delete d.spatialMaps[0].nodePositions['n-001'].locked; }],
      ['missing z', (d) => { delete d.spatialMaps[0].nodePositions['n-001'].z; }],
      ['nodePositions array', (d) => { d.spatialMaps[0].nodePositions = []; }],
      ['duplicate map id', (d) => { d.spatialMaps.push(M.createDefaultSpatialMap()); }],
      ['bad coordinateSystem', (d) => { d.spatialMaps[0].coordinateSystem = 'polar'; }],
      ['sections not array', (d) => { d.spatialMaps[0].sections = {}; }],
      ['camera not object', (d) => { d.spatialMaps[0].camera = []; }],
      ['spatialMaps not array', (d) => { d.spatialMaps = {}; }]
    ];
    let rev = rev4;
    for (const [label, mut] of badCases) {
      const bad = M.clone(doc);
      mut(bad);
      r = await req(port, 'POST', '/api/knowledge', { knowledge: bad, baseRevision: rev });
      assert.ok(r.status === 400 || r.status === 422, label + ' should be rejected, got ' + r.status + ' ' + JSON.stringify(r.data));
      assert.strictEqual(r.data.ok, false, label);
      assert.strictEqual(sha(savedPath), rev4Hash, label + ': file must stay unchanged');
      r = await req(port, 'GET', '/api/knowledge');
      assert.strictEqual(r.data.revision, rev, label + ': revision unchanged');
    }
    // non-finite coordinate (raw JSON 1e999 -> Infinity) rejected
    const rawBad = JSON.stringify({ knowledge: doc, baseRevision: rev }).replace('"x":1,', '"x":1e999,');
    assert.ok(rawBad.indexOf('1e999') > 0, 'raw payload contains 1e999');
    r = await req(port, 'POST', '/api/knowledge', rawBad, true);
    assert.ok(r.status === 400 || r.status === 422, 'non-finite coordinate rejected, got ' + r.status + ' ' + JSON.stringify(r.data));
    assert.strictEqual(sha(savedPath), rev4Hash, 'non-finite rejected: file unchanged');

    // revision conflict still works with spatial doc
    r = await req(port, 'POST', '/api/knowledge', { knowledge: doc, baseRevision: rev - 1 });
    assert.strictEqual(r.status, 409, 'revision conflict');
    assert.strictEqual(sha(savedPath), rev4Hash);

    // readonly server: GET works, POST rejected (no write)
    const roServer = createV4Server({ dataDir, quiet: true, readonly: true, disablePicker: true });
    const roPort = await listen(roServer);
    try {
      r = await req(roPort, 'GET', '/api/health');
      assert.strictEqual(r.data.readonly, true);
      r = await req(roPort, 'GET', '/api/knowledge');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.knowledge.spatialMaps[0].id, 'map-main');
      r = await req(roPort, 'POST', '/api/knowledge', { knowledge: doc, baseRevision: rev });
      assert.strictEqual(r.status, 403, 'readonly save rejected');
      assert.strictEqual(sha(savedPath), rev4Hash, 'readonly save does not write');
      r = await req(roPort, 'GET', '/vendor/three.min.js');
      assert.strictEqual(r.status, 200, 'static assets still served in readonly');
    } finally {
      await close(roServer);
    }

    // cleanup: keep rev2Hash referenced to avoid unused warning
    assert.ok(rev1Hash && rev2Hash);
  } finally {
    await close(server);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
  console.log('v4 phase3 server tests OK');
})().catch((err) => { console.error(err); process.exit(1); });
