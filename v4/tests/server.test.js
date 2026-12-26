#!/usr/bin/env node
'use strict';
/* v4 Phase 1 — server API tests: empty, save, revision conflict, backup, validation, corruption, readonly, restart. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Model = require('../web/model.js');
const { createV4Server } = require('../server.js');

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}
function close(server) { return new Promise((resolve) => server.close(() => resolve())); }
async function json(port, method, url, body, headers) {
  const res = await fetch('http://127.0.0.1:' + port + url, {
    method,
    headers: Object.assign(body !== undefined ? { 'Content-Type': 'application/json' } : {}, headers || {}),
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body))
  });
  let data = null;
  const text = await res.text();
  try { data = JSON.parse(text); } catch (e) { data = { raw: text }; }
  return { status: res.status, data, headers: res.headers };
}

(async function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v4-server-test-'));
  const dataDir = path.join(tmpRoot, 'data-v4');
  const filePath = path.join(dataDir, 'knowledge.json');
  const backupDir = path.join(dataDir, 'backups');
  let server = createV4Server({ dataDir, quiet: true });
  let port = await listen(server);
  try {
    // static frontend
    const idx = await fetch('http://127.0.0.1:' + port + '/');
    assert.strictEqual(idx.status, 200);
    assert.ok((await idx.text()).includes('Knowledge Space v4'));
    const modelJs = await fetch('http://127.0.0.1:' + port + '/model.js');
    assert.strictEqual(modelJs.status, 200);
    const trav = await fetch('http://127.0.0.1:' + port + '/..%2f..%2fserver.js');
    assert.ok(trav.status === 403 || trav.status === 404, 'path traversal blocked');

    // empty library: GET does not create the data file
    let r = await json(port, 'GET', '/api/health');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.ok, true);
    assert.strictEqual(r.data.version, 4);
    assert.strictEqual(r.data.readonly, false);
    assert.strictEqual(r.data.exists, false);
    r = await json(port, 'GET', '/api/knowledge');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.exists, false);
    assert.strictEqual(r.data.knowledge, null);
    assert.strictEqual(r.data.revision, 0);
    assert.strictEqual(fs.existsSync(filePath), false, 'GET /api/knowledge must not create data file');

    // create empty doc via POST
    let doc = Model.createEmptyKnowledge(1000);
    doc = Model.addNode(doc, { title: '根节点', content: '初始内容' }, 1001).doc;
    r = await json(port, 'POST', '/api/knowledge', { knowledge: doc, baseRevision: 0 });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.ok, true);
    assert.strictEqual(r.data.revision, 1);
    assert.ok(typeof r.data.savedAt === 'number');
    assert.strictEqual(fs.existsSync(filePath), true);
    let saved = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    assert.strictEqual(saved.revision, 1);
    assert.strictEqual(saved.nodes.length, 1);
    assert.strictEqual(saved.nodes[0].title, '根节点');

    // reload from server
    r = await json(port, 'GET', '/api/knowledge');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.exists, true);
    assert.strictEqual(r.data.revision, 1);
    assert.strictEqual(r.data.knowledge.nodes[0].title, '根节点');
    assert.strictEqual(fs.existsSync(backupDir), false, 'first save creates no backup directory');

    // stale baseRevision -> 409 and no write
    const beforeBytes = fs.readFileSync(filePath);
    r = await json(port, 'POST', '/api/knowledge', { knowledge: saved, baseRevision: 0 });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.data.error, 'revision-conflict');
    assert.strictEqual(r.data.revision, 1);
    assert.deepStrictEqual(fs.readFileSync(filePath), beforeBytes, 'conflict leaves file untouched');

    // valid second save with baseRevision 1 -> rev 2, pre-write backup contains rev 1
    doc = Model.addNode(saved, { title: '子节点', mapParentId: 'n-001' }, 2000).doc;
    r = await json(port, 'POST', '/api/knowledge', { knowledge: doc, baseRevision: 1 });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.revision, 2);
    assert.ok(r.data.backup, 'second save created backup');
    const backupFiles = fs.readdirSync(backupDir);
    assert.strictEqual(backupFiles.length, 1);
    const backupDoc = JSON.parse(fs.readFileSync(path.join(backupDir, backupFiles[0]), 'utf8'));
    assert.strictEqual(backupDoc.revision, 1, 'backup is the pre-write snapshot');
    assert.strictEqual(backupDoc.nodes.length, 1);

    // invalid doc -> 400, original file untouched, no new backup
    const invalid = Model.clone(doc);
    invalid.relations.push({ id: 'rel-001', from: 'n-001', to: 'missing', type: 'supports' });
    const beforeInvalid = fs.readFileSync(filePath);
    r = await json(port, 'POST', '/api/knowledge', { knowledge: invalid, baseRevision: 2 });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.data.error, 'validation-failed');
    assert.ok(Array.isArray(r.data.errors) && r.data.errors.length > 0);
    assert.deepStrictEqual(fs.readFileSync(filePath), beforeInvalid, 'validation failure leaves file untouched');
    assert.strictEqual(fs.readdirSync(backupDir).length, 1, 'validation failure creates no backup');

    // malformed JSON / missing payload
    r = await json(port, 'POST', '/api/knowledge', '{bad json', { 'Content-Type': 'application/json' });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.data.error, 'invalid-json');
    r = await json(port, 'POST', '/api/knowledge', { baseRevision: 2 });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.data.error, 'invalid-payload');

    // backups listing
    r = await json(port, 'GET', '/api/backups');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.backups.length, 1);
    assert.strictEqual(r.data.backups[0].name, backupFiles[0]);

    // restart loads persisted data
    await close(server);
    server = createV4Server({ dataDir, quiet: true });
    port = await listen(server);
    r = await json(port, 'GET', '/api/knowledge');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.revision, 2);
    assert.strictEqual(r.data.knowledge.nodes.length, 2);
    assert.strictEqual(r.data.knowledge.nodes[1].mapParentId, 'n-001');

    // unknown API route
    r = await json(port, 'GET', '/api/nope');
    assert.strictEqual(r.status, 404);

    // readonly server rejects writes and reports readonly
    const roServer = createV4Server({ dataDir, readonly: true, quiet: true });
    const roPort = await listen(roServer);
    try {
      r = await json(roPort, 'GET', '/api/health');
      assert.strictEqual(r.data.readonly, true);
      r = await json(roPort, 'GET', '/api/knowledge');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.readonly, true);
      const roDoc = Model.addNode(r.data.knowledge, { title: '不应写入' }, 3000).doc;
      const beforeRo = fs.readFileSync(filePath);
      r = await json(roPort, 'POST', '/api/knowledge', { knowledge: roDoc, baseRevision: 2 });
      assert.strictEqual(r.status, 403);
      assert.strictEqual(r.data.error, 'readonly');
      assert.deepStrictEqual(fs.readFileSync(filePath), beforeRo, 'readonly server leaves file untouched');
    } finally {
      await close(roServer);
    }

    // corrupted data file: GET and POST refuse, original bytes preserved
    await close(server);    const corruptDir = path.join(tmpRoot, 'data-corrupt');
    fs.mkdirSync(corruptDir, { recursive: true });
    const corruptFile = path.join(corruptDir, 'knowledge.json');
    fs.writeFileSync(corruptFile, '{ this is not json', 'utf8');
    const cServer = createV4Server({ dataDir: corruptDir, quiet: true });
    const cPort = await listen(cServer);
    try {
      r = await json(cPort, 'GET', '/api/knowledge');
      assert.strictEqual(r.status, 500);
      assert.strictEqual(r.data.error, 'corrupted-data');
      assert.strictEqual(fs.readFileSync(corruptFile, 'utf8'), '{ this is not json');
      const validDoc = Model.createEmptyKnowledge(4000);
      r = await json(cPort, 'POST', '/api/knowledge', { knowledge: validDoc, baseRevision: 0 });
      assert.strictEqual(r.status, 500);
      assert.strictEqual(r.data.error, 'corrupted-data');
      assert.strictEqual(fs.readFileSync(corruptFile, 'utf8'), '{ this is not json', 'corrupted file is never overwritten');
      assert.strictEqual(fs.existsSync(path.join(corruptDir, 'backups')), false);
    } finally {
      await close(cServer);
    }
    // invalid-but-parseable v4 doc on disk is also treated as corrupted
    const invalidDir = path.join(tmpRoot, 'data-invalid');
    fs.mkdirSync(invalidDir, { recursive: true });
    const badDoc = Model.createEmptyKnowledge(5000);
    badDoc.nodes.push({ id: 'n-001', type: 'concept', title: 'A', content: '', contentFormat: 'markdown', mapParentId: 'n-999', mapOrder: 0, metadata: {}, createdAt: 1, updatedAt: 1 });
    fs.writeFileSync(path.join(invalidDir, 'knowledge.json'), JSON.stringify(badDoc), 'utf8');
    const iServer = createV4Server({ dataDir: invalidDir, quiet: true });
    const iPort = await listen(iServer);
    try {
      r = await json(iPort, 'GET', '/api/knowledge');
      assert.strictEqual(r.status, 500);
      assert.strictEqual(r.data.error, 'corrupted-data');
      assert.ok(r.data.errors.some((e) => e.includes('dangling')));
    } finally {
      await close(iServer);
    }

    console.log('v4 server tests OK');
  } finally {
    try { await close(server); } catch (e) { /* ignore */ }
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
})().catch((e) => { console.error(e); process.exit(1); });
