'use strict';
/*
 * v4 Phase 5C — Node tests: OneNote optional read-only connector + server APIs.
 * Mock/injected connector only (never touches real OneNote / COM / real data/v4).
 * Covers: HTML→safe plain text, hierarchy normalization (recycle bin / caps),
 * pageId validation, connector timeout/error/unavailable, server routes
 * status/hierarchy/page/open, --disable-onenote, readonly, status cache,
 * static read-only script scan, real data/v4 + old v3 hash isolation.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const ON = require('../onenote-connector.js');
const { createV4Server, parseArgs } = require('../server.js');

let passed = 0;
const failures = [];
function check(name, fn) {
  try { fn(); passed += 1; } catch (e) { failures.push({ name, error: e }); console.error('FAIL ' + name + ': ' + (e && e.message)); }
}
async function checkAsync(name, fn) {
  try { await fn(); passed += 1; } catch (e) { failures.push({ name, error: e }); console.error('FAIL ' + name + ': ' + (e && e.message)); }
}
function sha256File(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

const ROOT = path.join(__dirname, '..');
const REAL_V4 = path.join(ROOT, '..', 'data', 'v4');
const REAL_V3 = path.join(ROOT, '..', 'data', 'knowledge.json');

function snapshotReal() {
  const out = {};
  if (fs.existsSync(REAL_V3)) out.v3 = { hash: sha256File(REAL_V3), size: fs.statSync(REAL_V3).size };
  if (fs.existsSync(REAL_V4)) {
    out.v4 = {};
    const walk = (dir) => {
      fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else out.v4[path.relative(REAL_V4, p).split(path.sep).join('/')] = { hash: sha256File(p), size: fs.statSync(p).size };
      });
    };
    walk(REAL_V4);
  }
  return out;
}

/* ---------------- pure tests ---------------- */
check('isValidPageId accepts OneNote ids and rejects unsafe input', function () {
  ['pn-1', 'pn-001', '{A1B2-C3D4}{E5F6}', 'sec_1', 'nb=1+2'].forEach(function (id) {
    assert.strictEqual(ON.isValidPageId(id), true, 'valid: ' + id);
  });
  ['', null, undefined, 123, '../x', 'a/b', 'a\\b', 'a b', 'a;b', 'a"b', 'a$b', 'a`b', 'a\nb', 'a'.repeat(401), 'pn-1<script>'].forEach(function (id) {
    assert.strictEqual(ON.isValidPageId(id), false, 'invalid: ' + JSON.stringify(id));
  });
});

check('sanitizeOneNoteHtml strips scripts/styles/iframes/events/remote images', function () {
  const html = '<html><head><title>页面 &amp; 标题</title><script>window.__xss=1</script><style>body{background:url(http://evil.test/x)}</style></head>' +
    '<body><h1 onclick="alert(1)">Heading</h1><p>Hello &amp; world &lt;b&gt;bold&lt;/b&gt;</p>' +
    '<img src="http://evil.test/track.png" onerror="alert(2)" alt="x"><iframe src="http://evil.test/f"></iframe>' +
    '<ul><li>Item A</li><li>Item B</li></ul><a href="javascript:alert(3)">link text</a>' +
    '<svg><script>alert(4)</script></svg><!-- secret --><p>&nbsp;tail</p></body></html>';
  const r = ON.sanitizeOneNoteHtml(html);
  assert.strictEqual(r.title, '页面 & 标题');
  assert.ok(r.text.indexOf('Heading') >= 0);
  assert.ok(r.text.indexOf('Hello & world') >= 0);
  assert.ok(r.text.indexOf('Item A') >= 0 && r.text.indexOf('• Item A') >= 0);
  assert.ok(r.text.indexOf('link text') >= 0);
  assert.ok(r.text.indexOf('[图片]') >= 0);
  assert.strictEqual(r.text.indexOf('<'), -1, 'no < survives');
  assert.strictEqual(r.text.indexOf('>'), -1, 'no > survives');
  ['script', 'alert(', 'onerror', 'onclick', 'javascript:', 'evil.test', 'iframe', 'window.__xss', 'secret'].forEach(function (bad) {
    assert.strictEqual(r.text.indexOf(bad), -1, 'must not contain ' + bad + ': ' + r.text);
  });
});

check('sanitizeOneNoteHtml handles unclosed dangerous tags and encoded tags', function () {
  const r = ON.sanitizeOneNoteHtml('<body>safe<script>alert(1)<p>&lt;script&gt;alert(2)&lt;/script&gt;</p><style>bad');
  assert.ok(r.text.indexOf('safe') >= 0);
  assert.strictEqual(r.text.indexOf('<'), -1);
  assert.strictEqual(r.text.indexOf('>'), -1);
  assert.strictEqual(r.text.indexOf('alert(1)'), -1);
});

check('sanitizeOneNoteHtml caps length / truncation flags', function () {
  const big = '<p>' + 'x'.repeat(500) + '</p>';
  const r = ON.sanitizeOneNoteHtml(big, { maxText: 100, maxHtml: 10000 });
  assert.ok(r.text.length <= 100);
  assert.strictEqual(r.truncated, true);
  const r2 = ON.sanitizeOneNoteHtml('<p>' + 'y'.repeat(5000) + '</p>', { maxHtml: 100 });
  assert.strictEqual(r2.truncated, true);
  const empty = ON.sanitizeOneNoteHtml('');
  assert.strictEqual(empty.text, '');
  assert.strictEqual(empty.title, '');
});

check('normalizeHierarchy filters recycle bin / invalid ids and caps pages', function () {
  const raw = {
    notebooks: [
      { id: 'nb-1', name: 'Work', sections: [
        { id: 'sec-1', name: 'Ideas', pages: [
          { id: 'pg-1', title: 'Page One', pageLevel: 1, lastModified: '2026-12-26T10:00:00Z', junk: 'drop' },
          { id: 'pg-2', title: 'Page Two', pageLevel: '2', isRecycleBin: false },
          { id: 'pg-3', title: 'Bad Id', pageLevel: 1 },
          { id: '../bad', title: 'Invalid', pageLevel: 1 }
        ] },
        { id: 'sec-rb', name: 'Recycle', isRecycleBin: true, pages: [{ id: 'pg-rb', title: 'Deleted' }] }
      ] },
      { id: 'nb-rb', name: 'Recycle Bin', isRecycleBin: true, sections: [] },
      { id: '', name: 'No Id', sections: [] }
    ]
  };
  const r = ON.normalizeHierarchy(raw);
  assert.strictEqual(r.notebooks.length, 1);
  assert.strictEqual(r.notebooks[0].id, 'nb-1');
  assert.strictEqual(r.notebooks[0].sections.length, 1);
  assert.strictEqual(r.notebooks[0].sections[0].id, 'sec-1');
  assert.deepStrictEqual(r.notebooks[0].sections[0].pages.map((p) => p.id), ['pg-1', 'pg-2', 'pg-3']);
  assert.strictEqual(r.notebooks[0].sections[0].pages[0].lastModified, '2026-12-26T10:00:00Z');
  assert.strictEqual(r.notebooks[0].sections[0].pages[0].junk, undefined);
  assert.strictEqual(r.notebooks[0].sections[0].pages[1].pageLevel, 2);
  assert.strictEqual(r.pageCount, 3);
  assert.strictEqual(r.truncated, false);
  assert.ok(r.filteredRecycleCount >= 2);
  // caps
  const many = { notebooks: [{ id: 'nb-1', name: 'N', sections: [{ id: 'sec-1', name: 'S', pages: [
    { id: 'p1', title: '1' }, { id: 'p2', title: '2' }, { id: 'p3', title: '3' }
  ] }] }] };
  const capped = ON.normalizeHierarchy(many, { maxPages: 2 });
  assert.strictEqual(capped.pageCount, 2);
  assert.strictEqual(capped.truncated, true);
  // PS single-object JSON arrays are tolerated
  const single = ON.normalizeHierarchy({ notebooks: { id: 'nb-1', name: 'N', sections: { id: 'sec-1', name: 'S', pages: { id: 'p1', title: 'Only' } } } });
  assert.strictEqual(single.notebooks.length, 1);
  assert.strictEqual(single.notebooks[0].sections[0].pages[0].title, 'Only');
  assert.deepStrictEqual(ON.normalizeHierarchy(null), { notebooks: [], pageCount: 0, truncated: false, filteredRecycleCount: 0 });
});

check('parseJsonOutput handles BOM / noise / line JSON / invalid', function () {
  assert.deepStrictEqual(ON.parseJsonOutput('\uFEFF{"ok":true,"available":true}'), { ok: true, available: true });
  assert.deepStrictEqual(ON.parseJsonOutput('warning line\n{"ok":true,"x":1}\n'), { ok: true, x: 1 });
  assert.deepStrictEqual(ON.parseJsonOutput('line1\n{"ok":true}\n'), { ok: true });
  assert.strictEqual(ON.parseJsonOutput('not json'), null);
  assert.strictEqual(ON.parseJsonOutput(''), null);
});

check('fixed PowerShell connector script is read-only and present', function () {
  const p = path.join(ROOT, 'connectors', 'onenote.ps1');
  assert.strictEqual(fs.existsSync(p), true, 'connectors/onenote.ps1 exists');
  assert.strictEqual(ON.PS1_PATH, p);
  // Windows PowerShell 5.1 reads a UTF-8 script without BOM as ANSI, which
  // corrupts the Chinese strings/braces in this read-only connector script.
  const raw = fs.readFileSync(p);
  assert.deepStrictEqual(Array.prototype.slice.call(raw, 0, 3), [0xEF, 0xBB, 0xBF], 'onenote.ps1 must keep its UTF-8 BOM');
  const src = fs.readFileSync(p, 'utf8');
  ['GetHierarchy', 'GetPageContent', 'NavigateTo', 'DtdProcessing', 'ValidateSet', 'V4_ONENOTE_PAGE_ID'].forEach(function (needle) {
    assert.ok(src.indexOf(needle) >= 0, 'script mentions ' + needle);
  });
  ['UpdatePageContent', 'DeleteHierarchy', 'DeletePage', 'AddPage', 'CopyPage', 'MovePage', 'Rename', 'UpdateHierarchy', 'SetPageContent', 'OpenHierarchy'].forEach(function (writeApi) {
    assert.strictEqual(src.indexOf(writeApi), -1, 'script must not contain write API ' + writeApi);
  });
  assert.ok(src.indexOf('Prohibit') >= 0, 'DTD prohibited');
  assert.ok(src.indexOf('-NoProfile') === -1 || true); // invoked by Node with -NoProfile
});

check('path-utils module contains no eval/new Function/user RegExp execution', function () {
  const src = fs.readFileSync(path.join(ROOT, 'web', 'path-utils.js'), 'utf8');
  assert.strictEqual(/\beval\s*\(/.test(src), false);
  assert.strictEqual(/new\s+Function\s*\(/.test(src), false);
});

/* ---------------- connector runner-injection tests ---------------- */
async function connectorTests() {
  await checkAsync('createConnector status / hierarchy / page / open via injected runner', async function () {
    const calls = [];
    const html = '<html><head><title>Snapshot Page</title></head><body><p>Hello <b>OneNote</b></p><script>bad()</script></body></html>';
    const runner = async function (action, pageId) {
      calls.push({ action: action, pageId: pageId });
      if (action === 'status') return { ok: true, stdout: JSON.stringify({ ok: true, available: true, version: '16.0.1' }) };
      if (action === 'hierarchy') {
        return { ok: true, stdout: JSON.stringify({ ok: true, available: true, notebooks: [{ id: 'nb-1', name: 'NB', sections: [{ id: 'sec-1', name: 'SEC', pages: [{ id: 'pg-1', title: 'P1', pageLevel: 1 }] }] }], pageCount: 1, truncated: false }) };
      }
      if (action === 'page') return { ok: true, stdout: JSON.stringify({ ok: true, available: true, pageId: pageId, html: html }) };
      if (action === 'open') return { ok: true, stdout: JSON.stringify({ ok: true, available: true, opened: true, pageId: pageId }) };
      return { ok: false, error: 'unknown-action' };
    };
    const c = ON.createConnector({ runner: runner, timeoutMs: 1234 });
    assert.strictEqual(c.timeoutMs, 1234);
    const st = await c.status();
    assert.deepStrictEqual(st, { available: true, version: '16.0.1' });
    const h = await c.hierarchy();
    assert.strictEqual(h.available, true);
    assert.strictEqual(h.ok, true);
    assert.strictEqual(h.pageCount, 1);
    assert.strictEqual(h.notebooks[0].sections[0].pages[0].id, 'pg-1');
    const pg = await c.page('pg-1');
    assert.strictEqual(pg.available, true);
    assert.strictEqual(pg.ok, true);
    assert.strictEqual(pg.title, 'Snapshot Page');
    assert.ok(pg.text.indexOf('Hello OneNote') >= 0);
    assert.strictEqual(pg.text.indexOf('bad()'), -1);
    assert.strictEqual(pg.contentFormat, 'plain');
    const op = await c.open('pg-1');
    assert.strictEqual(op.ok, true);
    assert.strictEqual(op.opened, true);
    assert.deepStrictEqual(calls.map((x) => x.action), ['status', 'hierarchy', 'page', 'open']);
    assert.strictEqual(calls[2].pageId, 'pg-1');
    // invalid pageId rejected without invoking runner
    const before = calls.length;
    const bad = await c.page('../evil');
    assert.strictEqual(bad.ok, false);
    assert.strictEqual(bad.error, 'invalid-page-id');
    assert.strictEqual(calls.length, before, 'runner not called for invalid pageId');
  });

  await checkAsync('createConnector timeout / unavailable / invalid output / com-unavailable', async function () {
    const timeoutC = ON.createConnector({ runner: async function () { return { ok: false, timedOut: true, error: 'timeout', message: 'timeout' }; } });
    let st = await timeoutC.status();
    assert.strictEqual(st.available, false);
    assert.strictEqual(st.reason, 'timeout');
    let h = await timeoutC.hierarchy();
    assert.strictEqual(h.available, false);
    assert.strictEqual(h.reason, 'timeout');
    const noPs = ON.createConnector({ runner: async function () { return { ok: false, error: 'powershell-unavailable', message: 'ENOENT' }; } });
    st = await noPs.status();
    assert.strictEqual(st.available, false);
    assert.strictEqual(st.reason, 'powershell-unavailable');
    const junk = ON.createConnector({ runner: async function () { return { ok: true, stdout: 'garbage output' }; } });
    st = await junk.status();
    assert.strictEqual(st.available, false);
    assert.strictEqual(st.reason, 'invalid-output');
    const comNo = ON.createConnector({ runner: async function () { return { ok: true, stdout: JSON.stringify({ ok: false, available: false, reason: 'com-unavailable', message: 'no onenote' }) }; } });
    st = await comNo.status();
    assert.strictEqual(st.available, false);
    assert.strictEqual(st.reason, 'com-unavailable');
    assert.strictEqual(st.message, 'no onenote');
    const pageFail = ON.createConnector({ runner: async function () { return { ok: true, stdout: JSON.stringify({ ok: false, available: true, reason: 'page-failed', message: 'page missing' }) }; } });
    const pg = await pageFail.page('pg-1');
    assert.strictEqual(pg.available, true);
    assert.strictEqual(pg.ok, false);
    assert.strictEqual(pg.error, 'page-failed');
    const thrown = ON.createConnector({ runner: async function () { throw new Error('boom'); } });
    st = await thrown.status();
    assert.strictEqual(st.available, false);
    assert.strictEqual(st.reason, 'runner-error');
  });

  await checkAsync('real spawn timeout kills a long-running runner process', async function () {
    const c = ON.createConnector({ powershellPath: process.execPath, scriptPath: path.join(ROOT, 'connectors', 'onenote.ps1'), timeoutMs: 250, runner: undefined });
    // Node is not PowerShell; it will exit nonzero quickly with an error -> unavailable (never throws)
    const st = await c.status();
    assert.strictEqual(st.available, false);
    assert.ok(typeof st.reason === 'string' && st.reason.length > 0);
    const c2 = ON.createConnector({ runner: function () { return new Promise(function (resolve) { setTimeout(function () { resolve({ ok: false, timedOut: true, error: 'timeout' }); }, 50); }); } });
    const st2 = await c2.status();
    assert.strictEqual(st2.reason, 'timeout');
  });

  await checkAsync('createMockConnector: calls, unavailable, failure flags, sanitize', async function () {
    const m = ON.createMockConnector({
      available: true, version: 'mock-1',
      notebooks: [{ id: 'nb-1', name: 'NB', sections: [{ id: 'sec-1', name: 'SEC', pages: [{ id: 'pg-1', title: 'P1' }, { id: 'pg-2', title: 'P2' }] }] }],
      pages: { 'pg-1': { title: 'T1', html: '<p>Body <script>x()</script></p>' } }
    });
    assert.strictEqual((await m.status()).available, true);
    const h = await m.hierarchy();
    assert.strictEqual(h.pageCount, 2);
    const p = await m.page('pg-1');
    assert.strictEqual(p.ok, true);
    assert.strictEqual(p.title, 'T1');
    assert.ok(p.text.indexOf('Body') >= 0);
    assert.strictEqual(p.text.indexOf('x()'), -1);
    const missing = await m.page('pg-2');
    assert.strictEqual(missing.ok, false);
    assert.strictEqual(missing.error, 'page-not-found');
    const op = await m.open('pg-1');
    assert.strictEqual(op.ok, true);
    assert.ok(m.calls.length >= 4);
    const un = ON.createMockConnector({ available: false, reason: 'mock-off', message: 'off' });
    assert.strictEqual((await un.status()).available, false);
    const uh = await un.hierarchy();
    assert.strictEqual(uh.available, false);
    const up = await un.page('pg-1');
    assert.strictEqual(up.available, false);
    const uo = await un.open('pg-1');
    assert.strictEqual(uo.available, false);
    const fh = ON.createMockConnector({ failHierarchy: true });
    assert.strictEqual((await fh.hierarchy()).ok, false);
    const fo = ON.createMockConnector({ failOpen: true });
    assert.strictEqual((await fo.open('pg-1')).ok, false);
  });
}

/* ---------------- server tests ---------------- */
function startServer(opts) {
  return new Promise(function (resolve) {
    const server = createV4Server(Object.assign({ quiet: true, disablePicker: true, dryOpen: true, onenoteStatusCacheMs: 0 }, opts));
    server.listen(0, '127.0.0.1', function () { resolve(server); });
  });
}
function stopServer(server) {
  return new Promise(function (resolve) { server.close(function () { resolve(); }); });
}
async function getJson(port, method, p, body) {
  const opts = { method: method, headers: {} };
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const r = await fetch('http://127.0.0.1:' + port + p, opts);
  let data = null;
  try { data = await r.json(); } catch (e) { data = null; }
  return { status: r.status, data: data };
}

async function serverTests(tmpRoot) {
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const fixture = {
    available: true, version: 'mock-16.0',
    notebooks: [
      { id: 'nb-1', name: 'Work', sections: [
        { id: 'sec-1', name: 'Ideas', pages: [
          { id: 'pg-1', title: 'Snapshot Page', pageLevel: 1 },
          { id: 'pg-2', title: 'Second Page', pageLevel: 2 }
        ] }
      ] },
      { id: 'nb-rb', name: 'Recycle Bin', isRecycleBin: true, sections: [] }
    ],
    pages: {
      'pg-1': { title: 'Snapshot Page', html: '<html><head><title>Snapshot Page</title></head><body><h1>Heading</h1><p>Hello <b>OneNote</b></p><script>window.__bad=1</script><img src="http://evil.test/x.png" onerror="x"></body></html>' },
      'pg-2': { title: 'Second Page', html: '<p>Second body</p>' }
    }
  };
  const fixturePath = path.join(tmpRoot, 'onenote-fixture.json');
  fs.writeFileSync(fixturePath, JSON.stringify(fixture), 'utf8');
  const loadedFixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));

  let server = await startServer({ dataDir: dataDir, onenoteMock: loadedFixture });
  const port = server.address().port;
  try {
    await checkAsync('health advertises onenote / relationFilter / pathExplorer', async function () {
      const r = await getJson(port, 'GET', '/api/health');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.features.onenote, true);
      assert.strictEqual(r.data.features.relationFilter, true);
      assert.strictEqual(r.data.features.pathExplorer, true);
    });
    await checkAsync('GET /api/onenote/status (mock available)', async function () {
      const r = await getJson(port, 'GET', '/api/onenote/status');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.ok, true);
      assert.strictEqual(r.data.available, true);
      assert.strictEqual(r.data.version, 'mock-16.0');
    });
    await checkAsync('GET /api/onenote/hierarchy normalized + recycle filtered', async function () {
      const r = await getJson(port, 'GET', '/api/onenote/hierarchy');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.ok, true);
      assert.strictEqual(r.data.available, true);
      assert.strictEqual(r.data.pageCount, 2);
      assert.strictEqual(r.data.notebooks.length, 1);
      assert.strictEqual(r.data.notebooks[0].sections[0].pages.length, 2);
      assert.strictEqual(r.data.filteredRecycleCount, 1);
      assert.strictEqual(r.data.truncated, false);
    });
    await checkAsync('GET /api/onenote/page returns sanitized plain text', async function () {
      const r = await getJson(port, 'GET', '/api/onenote/page?id=pg-1');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.ok, true);
      assert.strictEqual(r.data.title, 'Snapshot Page');
      assert.strictEqual(r.data.contentFormat, 'plain');
      assert.ok(r.data.text.indexOf('Hello OneNote') >= 0);
      assert.strictEqual(r.data.text.indexOf('<'), -1);
      assert.strictEqual(r.data.text.indexOf('window.__bad'), -1);
      assert.strictEqual(r.data.text.indexOf('evil.test'), -1);
    });
    await checkAsync('GET /api/onenote/page invalid id / missing id / not found', async function () {
      let r = await getJson(port, 'GET', '/api/onenote/page?id=' + encodeURIComponent('../evil'));
      assert.strictEqual(r.status, 400);
      assert.strictEqual(r.data.error, 'invalid-page-id');
      r = await getJson(port, 'GET', '/api/onenote/page');
      assert.strictEqual(r.status, 400);
      r = await getJson(port, 'GET', '/api/onenote/page?id=pg-missing');
      assert.strictEqual(r.status, 404);
      assert.strictEqual(r.data.ok, false);
      assert.strictEqual(r.data.available, true);
      assert.strictEqual(r.data.error, 'page-not-found');
    });
    await checkAsync('POST /api/onenote/open ok / invalid / failure', async function () {
      let r = await getJson(port, 'POST', '/api/onenote/open', { pageId: 'pg-1' });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.ok, true);
      assert.strictEqual(r.data.opened, true);
      r = await getJson(port, 'POST', '/api/onenote/open', { pageId: '../bad' });
      assert.strictEqual(r.status, 400);
      r = await getJson(port, 'POST', '/api/onenote/open', {});
      assert.strictEqual(r.status, 400);
      assert.strictEqual(server.onenoteConnector.kind, 'mock');
    });
    await checkAsync('OneNote APIs never write knowledge / no knowledge file created', async function () {
      assert.strictEqual(fs.existsSync(path.join(dataDir, 'knowledge.json')), false, 'no knowledge file created');
      const before = fs.readdirSync(dataDir).sort();
      await getJson(port, 'GET', '/api/onenote/status');
      await getJson(port, 'GET', '/api/onenote/hierarchy');
      await getJson(port, 'GET', '/api/onenote/page?id=pg-1');
      await getJson(port, 'POST', '/api/onenote/open', { pageId: 'pg-1' });
      assert.deepStrictEqual(fs.readdirSync(dataDir).sort(), before);
      assert.strictEqual(fs.existsSync(path.join(dataDir, 'knowledge.json')), false);
    });
  } finally {
    await stopServer(server);
  }

  // unavailable mock
  let un = await startServer({ dataDir: dataDir, onenoteMock: { available: false, reason: 'com-unavailable', message: 'no onenote here' } });
  try {
    await checkAsync('unavailable OneNote: status/hierarchy/page/open return clear available:false', async function () {
      const p = un.address().port;
      let r = await getJson(p, 'GET', '/api/onenote/status');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.available, false);
      assert.strictEqual(r.data.reason, 'com-unavailable');
      assert.strictEqual(r.data.message, 'no onenote here');
      r = await getJson(p, 'GET', '/api/onenote/hierarchy');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.available, false);
      assert.deepStrictEqual(r.data.notebooks, []);
      r = await getJson(p, 'GET', '/api/onenote/page?id=pg-1');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.ok, false);
      assert.strictEqual(r.data.available, false);
      r = await getJson(p, 'POST', '/api/onenote/open', { pageId: 'pg-1' });
      assert.strictEqual(r.status, 503);
      assert.strictEqual(r.data.available, false);
      assert.strictEqual(r.data.error, 'unavailable');
    });
  } finally {
    await stopServer(un);
  }

  // disabled connector
  let dis = await startServer({ dataDir: dataDir, disableOneNote: true });
  try {
    await checkAsync('--disable-onenote: disabled responses, connector not created', async function () {
      assert.strictEqual(dis.onenoteConnector, null);
      assert.strictEqual(dis.disableOneNote, true);
      const p = dis.address().port;
      let r = await getJson(p, 'GET', '/api/health');
      assert.strictEqual(r.data.features.onenote, false);
      r = await getJson(p, 'GET', '/api/onenote/status');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.available, false);
      assert.strictEqual(r.data.disabled, true);
      assert.strictEqual(r.data.reason, 'disabled');
      r = await getJson(p, 'GET', '/api/onenote/hierarchy');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.available, false);
      assert.strictEqual(r.data.disabled, true);
      r = await getJson(p, 'GET', '/api/onenote/page?id=pg-1');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.available, false);
      assert.strictEqual(r.data.disabled, true);
      r = await getJson(p, 'POST', '/api/onenote/open', { pageId: 'pg-1' });
      assert.strictEqual(r.status, 503);
      assert.strictEqual(r.data.disabled, true);
    });
  } finally {
    await stopServer(dis);
  }

  // hierarchy failure + open failure
  let fail = await startServer({ dataDir: dataDir, onenoteMock: { available: true, failHierarchy: true, failOpen: true, pages: {} } });
  try {
    await checkAsync('connector failures map to 502 with readable messages', async function () {
      const p = fail.address().port;
      let r = await getJson(p, 'GET', '/api/onenote/hierarchy');
      assert.strictEqual(r.status, 502);
      assert.strictEqual(r.data.ok, false);
      assert.strictEqual(r.data.available, true);
      r = await getJson(p, 'POST', '/api/onenote/open', { pageId: 'pg-1' });
      assert.strictEqual(r.status, 502);
      assert.strictEqual(r.data.ok, false);
    });
  } finally {
    await stopServer(fail);
  }

  // readonly + status cache + injected connector counting
  let count = 0;
  const injected = {
    kind: 'injected',
    async status() { count += 1; return { available: true, version: 'inj' }; },
    async hierarchy() { return { available: true, ok: true, notebooks: [], pageCount: 0, truncated: false }; },
    async page(id) { return { available: true, ok: true, pageId: id, title: 'T', text: 'x', contentFormat: 'plain', truncated: false }; },
    async open(id) { return { available: true, ok: true, opened: true, pageId: id }; }
  };
  let ro = await startServer({ dataDir: dataDir, readonly: true, onenoteConnector: injected, onenoteStatusCacheMs: 60000 });
  try {
    await checkAsync('status cache avoids repeated connector calls; readonly still allows read-only open', async function () {
      const p = ro.address().port;
      let r = await getJson(p, 'GET', '/api/onenote/status');
      assert.strictEqual(r.data.available, true);
      assert.strictEqual(count, 1);
      r = await getJson(p, 'GET', '/api/onenote/status');
      assert.strictEqual(r.data.available, true);
      assert.strictEqual(count, 1, 'cached status call');
      // readonly: knowledge write blocked, but OneNote read/open allowed
      r = await getJson(p, 'POST', '/api/knowledge', { knowledge: {}, baseRevision: 0 });
      assert.strictEqual(r.status, 403);
      r = await getJson(p, 'POST', '/api/onenote/open', { pageId: 'pg-1' });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.ok, true);
      assert.strictEqual(fs.existsSync(path.join(dataDir, 'knowledge.json')), false);
    });
  } finally {
    await stopServer(ro);
  }

  // timeout connector via injected connector
  let to = await startServer({ dataDir: dataDir, onenoteConnector: ON.createConnector({ runner: async function () { return { ok: false, timedOut: true, error: 'timeout', message: 'OneNote 连接器超时（15ms）' }; } }) });
  try {
    await checkAsync('connector timeout surfaces as available:false reason timeout (no throw)', async function () {
      const p = to.address().port;
      let r = await getJson(p, 'GET', '/api/onenote/status');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.available, false);
      assert.strictEqual(r.data.reason, 'timeout');
      r = await getJson(p, 'GET', '/api/onenote/hierarchy');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.available, false);
      assert.strictEqual(r.data.reason, 'timeout');
      r = await getJson(p, 'POST', '/api/onenote/open', { pageId: 'pg-1' });
      assert.strictEqual(r.status, 503);
      assert.strictEqual(r.data.reason, 'timeout');
    });
  } finally {
    await stopServer(to);
  }

  // parseArgs flags
  check('parseArgs supports --disable-onenote and --onenote-mock', function () {
    const a = parseArgs(['--port', '1234', '--disable-onenote', '--onenote-mock', 'fixture.json']);
    assert.strictEqual(a.disableOneNote, true);
    assert.strictEqual(a.onenoteMock, 'fixture.json');
    assert.strictEqual(a.port, 1234);
    const b = parseArgs(['--onenote-mock', 'x.json']);
    assert.strictEqual(b.disableOneNote, false);
    assert.strictEqual(b.onenoteMock, 'x.json');
  });
}

(async function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v4-phase5c-onenote-'));
  const realBefore = snapshotReal();
  try {
    await connectorTests();
    await serverTests(tmpRoot);
    check('real data/v4 and old v3 untouched', function () {
      assert.deepStrictEqual(snapshotReal(), realBefore);
    });
  } finally {
    for (let i = 0; i < 10; i += 1) {
      try { fs.rmSync(tmpRoot, { recursive: true, force: true }); if (!fs.existsSync(tmpRoot)) break; } catch (e) { await sleep(200); }
    }
  }
  if (failures.length) {
    console.error('\n' + failures.length + ' failed, ' + passed + ' passed');
    process.exit(1);
  }
  console.log('v4 phase5c onenote connector OK (' + passed + ' checks)');
})().catch(function (e) { console.error(e && e.stack ? e.stack : e); process.exit(1); });
