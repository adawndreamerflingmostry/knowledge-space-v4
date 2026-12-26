#!/usr/bin/env node
'use strict';
/* v4 Phase 4 — server: Research Section save/load/validation, old-doc compatibility, readonly, static assets. */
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

const P_XY = { origin: [0, 0, 0], normal: [0, 0, 1], basisU: [1, 0, 0], basisV: [0, 1, 0], thickness: 0.2, extent: { u: 6, v: 4.4 } };

(async function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v4-phase4-server-'));
  const dataDir = path.join(tmpRoot, 'data');
  let server = createV4Server({ dataDir, quiet: true, disablePicker: true });
  let port = await listen(server);
  try {
    let r = await req(port, 'GET', '/api/health');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.phase, 2, 'existing tests expect health.phase === 2');
    assert.strictEqual(r.data.features.researchSections, true);
    assert.strictEqual(r.data.features.sectionWorkspace, true);
    assert.strictEqual(r.data.features.sectionImpact, true);

    for (const asset of ['/section-geometry.js', '/section-workspace.js', '/index.html']) {
      r = await req(port, 'GET', asset);
      assert.strictEqual(r.status, 200, asset + ' should be served');
      assert.ok(r.data.raw.length > 100, asset + ' should have content');
    }
    r = await req(port, 'GET', '/section-geometry.js');
    assert.ok(/javascript/.test(r.headers.get('content-type') || ''), 'JS content-type');
    r = await req(port, 'GET', '/index.html');
    assert.ok(r.data.raw.indexOf('workspaceWrap') >= 0 && r.data.raw.indexOf('sectionModal') >= 0, 'index includes Phase 4 UI');
    assert.ok(r.data.raw.indexOf('/section-geometry.js') >= 0 && r.data.raw.indexOf('/section-workspace.js') >= 0, 'index loads Phase 4 scripts');

    let doc = M.createEmptyKnowledge(1000);
    doc = M.addNode(doc, { id: 'n-001', title: '根', type: 'concept' }, 1001).doc;
    doc = M.addNode(doc, { id: 'n-002', title: '子', type: 'theory', mapParentId: 'n-001' }, 1002).doc;
    doc = M.addNode(doc, { id: 'n-003', title: '远', type: 'note' }, 1003).doc;
    doc = M.addRelation(doc, { id: 'rel-001', from: 'n-001', to: 'n-002', type: 'supports' }, 1004).doc;
    doc = M.addRelation(doc, { id: 'rel-002', from: 'n-001', to: 'n-003', type: 'references' }, 1005).doc;
    doc = M.setSpatialPosition(doc, 'n-001', { x: 0, y: 0, z: 0 }, { mode: 'auto' }, 1006).doc;
    doc = M.setSpatialPosition(doc, 'n-002', { x: 1, y: 0, z: 0.05 }, { mode: 'auto' }, 1007).doc;
    doc = M.setSpatialPosition(doc, 'n-003', { x: 5, y: 5, z: 5 }, { mode: 'auto' }, 1008).doc;
    doc = M.addResearchSection(doc, {
      id: 'section-001', name: '认识论截面', plane: P_XY,
      membership: { mode: 'hybrid', pinnedNodeIds: ['n-002', 'n-003'] },
      color: '#5b8cff'
    }, 1009).doc;
    doc = M.addResearchSection(doc, {
      id: 'section-002', name: 'XZ 截面',
      plane: { origin: [0, 0, 0], normal: [0, 1, 0], basisU: [1, 0, 0], basisV: [0, 0, -1], thickness: 0.2 }
    }, 1010).doc;
    assert.strictEqual(M.validateKnowledge(doc).ok, true, JSON.stringify(M.validateKnowledge(doc).errors));

    // save + reload preserves researchSections byte-for-byte
    r = await req(port, 'POST', '/api/knowledge', { knowledge: doc, baseRevision: 0 });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.revision, 1);
    assert.deepStrictEqual(r.data.knowledge.researchSections, doc.researchSections);
    assert.deepStrictEqual(r.data.knowledge.spatialMaps[0].sections, []);
    r = await req(port, 'GET', '/api/knowledge');
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.data.knowledge.researchSections, doc.researchSections);
    assert.strictEqual(M.validateKnowledge(r.data.knowledge).ok, true);
    const savedPath = path.join(dataDir, 'knowledge.json');
    const rev1Hash = sha(savedPath);

    // old doc without researchSections accepted and preserved as-is
    const oldDoc = M.clone(doc);
    delete oldDoc.researchSections;
    r = await req(port, 'POST', '/api/knowledge', { knowledge: oldDoc, baseRevision: 1 });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.knowledge.researchSections, undefined, 'server does not inject researchSections');
    const rev2 = r.data.revision;
    const rev2Hash = sha(savedPath);

    // old doc with researchSections: [] accepted
    const emptyDoc = M.clone(oldDoc);
    emptyDoc.researchSections = [];
    r = await req(port, 'POST', '/api/knowledge', { knowledge: emptyDoc, baseRevision: rev2 });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.deepStrictEqual(r.data.knowledge.researchSections, []);
    const rev3 = r.data.revision;
    const rev3Hash = sha(savedPath);

    // invalid section payloads rejected, file never overwritten
    const badCases = [
      ['non-unit normal', (d) => { d.researchSections[0].plane.normal = [0, 0, 2]; }],
      ['non-orthogonal basis', (d) => { d.researchSections[0].plane.basisV = [1, 0, 0]; }],
      ['left-handed basis', (d) => { d.researchSections[0].plane.basisU = [0, 1, 0]; d.researchSections[0].plane.basisV = [1, 0, 0]; }],
      ['thickness 0', (d) => { d.researchSections[0].plane.thickness = 0; }],
      ['negative thickness', (d) => { d.researchSections[0].plane.thickness = -1; }],
      ['non-finite origin', (d) => { d.researchSections[0].plane.origin = [0, null, 0]; }],
      ['bad extent', (d) => { d.researchSections[0].plane.extent = { u: -1, v: 2 }; }],
      ['missing pinned node', (d) => { d.researchSections[0].membership.pinnedNodeIds = ['n-999']; }],
      ['duplicate pinned', (d) => { d.researchSections[0].membership.pinnedNodeIds = ['n-002', 'n-002']; }],
      ['non-hybrid membership', (d) => { d.researchSections[0].membership.mode = 'manual'; }],
      ['bad color', (d) => { d.researchSections[0].color = 'blue'; }],
      ['visible non-bool', (d) => { d.researchSections[0].visible = 'yes'; }],
      ['missing createdAt', (d) => { delete d.researchSections[0].createdAt; }],
      ['duplicate section id', (d) => { d.researchSections[1].id = 'section-001'; }],
      ['missing mapId', (d) => { d.researchSections[0].mapId = 'map-x'; }],
      ['dual source map.sections non-empty', (d) => { d.spatialMaps[0].sections = [M.clone(d.researchSections[0])]; }],
      ['researchSections not array', (d) => { d.researchSections = {}; }],
      ['researchSections item not object', (d) => { d.researchSections.push('x'); }]
    ];
    let rev = rev3;
    for (const [label, mut] of badCases) {
      const bad = M.clone(doc);
      mut(bad);
      r = await req(port, 'POST', '/api/knowledge', { knowledge: bad, baseRevision: rev });
      assert.ok(r.status === 400 || r.status === 422, label + ' should be rejected, got ' + r.status + ' ' + JSON.stringify(r.data));
      assert.strictEqual(r.data.ok, false, label);
      assert.strictEqual(sha(savedPath), rev3Hash, label + ': file must stay unchanged');
      r = await req(port, 'GET', '/api/knowledge');
      assert.strictEqual(r.data.revision, rev, label + ': revision unchanged');
    }
    // raw non-finite thickness rejected
    const rawBad = JSON.stringify({ knowledge: doc, baseRevision: rev }).replace('"thickness":0.2', '"thickness":1e999');
    assert.ok(rawBad.indexOf('1e999') > 0, 'raw payload contains 1e999');
    r = await req(port, 'POST', '/api/knowledge', rawBad, true);
    assert.ok(r.status === 400 || r.status === 422, 'non-finite thickness rejected, got ' + r.status);
    assert.strictEqual(sha(savedPath), rev3Hash, 'non-finite rejected: file unchanged');

    // revision conflict
    r = await req(port, 'POST', '/api/knowledge', { knowledge: doc, baseRevision: rev - 1 });
    assert.strictEqual(r.status, 409, 'revision conflict');

    // section delete save: nodes/positions/relations unchanged in payload
    const delDoc = M.deleteResearchSection(doc, 'section-002', 2000).doc;
    r = await req(port, 'POST', '/api/knowledge', { knowledge: delDoc, baseRevision: rev });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.knowledge.researchSections.length, 1);
    assert.deepStrictEqual(r.data.knowledge.spatialMaps[0].nodePositions, doc.spatialMaps[0].nodePositions);
    assert.deepStrictEqual(r.data.knowledge.nodes, doc.nodes);
    assert.deepStrictEqual(r.data.knowledge.relations, doc.relations);
    const revDel = r.data.revision;
    const revDelHash = sha(savedPath);

    // readonly server: GET works, POST rejected (no write), static assets served
    const roServer = createV4Server({ dataDir, quiet: true, readonly: true, disablePicker: true });
    const roPort = await listen(roServer);
    try {
      r = await req(roPort, 'GET', '/api/health');
      assert.strictEqual(r.data.readonly, true);
      r = await req(roPort, 'GET', '/api/knowledge');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.knowledge.researchSections.length, 1);
      r = await req(roPort, 'POST', '/api/knowledge', { knowledge: doc, baseRevision: revDel });
      assert.strictEqual(r.status, 403, 'readonly save rejected');
      assert.strictEqual(sha(savedPath), revDelHash, 'readonly save does not write');
      r = await req(roPort, 'GET', '/section-geometry.js');
      assert.strictEqual(r.status, 200, 'static assets served in readonly');
    } finally {
      await close(roServer);
    }
    assert.ok(rev1Hash && rev2Hash);
  } finally {
    await close(server);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
  console.log('v4 phase4 server tests OK');
})().catch((err) => { console.error(err); process.exit(1); });
