#!/usr/bin/env node
'use strict';
/* v4 Phase 2 — server file APIs: picker, managed copy, status, preview, open, cleanup, readonly, safety. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const Model = require('../web/model.js');
const { createV4Server, sanitizeFileName } = require('../server.js');

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}
function close(server) { return new Promise((resolve) => server.close(() => resolve())); }
async function json(port, method, url, body) {
  const res = await fetch('http://127.0.0.1:' + port + url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body))
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) { data = { raw: text }; }
  return { status: res.status, data, headers: res.headers };
}

(async function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v4-phase2-server-'));
  const dataDir = path.join(tmpRoot, 'data');
  const srcDir = path.join(tmpRoot, 'src');
  const outsideDir = path.join(tmpRoot, 'outside');
  fs.mkdirSync(srcDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  const fTxt = path.join(srcDir, 'note.txt');
  fs.writeFileSync(fTxt, '\uFEFF感知是认识的起点。\n第二行。', 'utf8');
  const fMd = path.join(srcDir, 'doc.md');
  fs.writeFileSync(fMd, '# 标题\n\n<script>window.__xss=1</script>\n\n**粗体** [ok](https://example.test) [bad](javascript:alert(1))\n', 'utf8');
  const pngBytes = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4, 5, 6, 7, 8]);
  const fPng = path.join(srcDir, 'pic.png');
  fs.writeFileSync(fPng, pngBytes);
  const fBigPng = path.join(srcDir, 'big.png');
  fs.writeFileSync(fBigPng, Buffer.concat([pngBytes, Buffer.alloc(200, 1)]));
  const fPdf = path.join(srcDir, 'paper.pdf');
  fs.writeFileSync(fPdf, '%PDF-1.4 fake', 'utf8');
  const fBinary = path.join(srcDir, 'bin.txt');
  fs.writeFileSync(fBinary, Buffer.from([0x41, 0x00, 0x42, 0x00]));
  const fBigTxt = path.join(srcDir, 'big.txt');
  fs.writeFileSync(fBigTxt, 'A'.repeat(200), 'utf8');
  const fHuge = path.join(srcDir, 'huge.txt');
  fs.writeFileSync(fHuge, 'H'.repeat(2000), 'utf8');
  const fEmpty = path.join(srcDir, 'empty.txt');
  fs.writeFileSync(fEmpty, '', 'utf8');
  const fSvg = path.join(srcDir, 'vector.svg');
  fs.writeFileSync(fSvg, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'utf8');
  const fOutside = path.join(outsideDir, 'outside.txt');
  fs.writeFileSync(fOutside, 'OUTSIDE-KEEP', 'utf8');
  const fMissing = path.join(srcDir, 'does-not-exist.txt');

  let openerCalls = [];
  const mockOpener = async (kind, target) => { openerCalls.push({ kind, target }); return { mocked: true }; };
  const mockPicker = async () => ({ path: fTxt });
  let pickerCalls = 0;
  const cancelPicker = async () => { pickerCalls += 1; return { cancelled: true }; };

  function buildDoc() {
    let d = Model.createEmptyKnowledge(1000);
    d = Model.addNode(d, { title: '资源节点' }, 1001).doc;
    const add = (kind, title, locator, extra) => {
      d = Model.addResource(d, Object.assign({ kind, title, locator }, extra || {}), 1002).doc;
      const id = d.resources[d.resources.length - 1].id;
      d = Model.linkResource(d, { nodeId: 'n-001', resourceId: id, role: 'source', isPrimary: false }, 1003).doc;
      return id;
    };
    const ids = {};
    ids.txt = add('txt', '文本', { path: fTxt });
    ids.md = add('markdown', 'Markdown', { path: fMd });
    ids.png = add('image', '图片', { path: fPng });
    ids.pdf = add('pdf', 'PDF', { path: fPdf });
    ids.url = add('url', '链接', { url: 'https://example.test/page' });
    ids.onenote = add('onenote-page', 'OneNote 引用', { pageId: 'pn-1', sectionId: 'sec-1', notebookId: 'nb-1' });
    ids.missing = add('txt', '缺失文本', { path: fMissing });
    ids.folder = add('folder', '文件夹', { path: srcDir });
    ids.binary = add('txt', '二进制伪装', { path: fBinary });
    ids.big = add('txt', '大文本', { path: fBigTxt });
    ids.empty = add('txt', '空文本', { path: fEmpty });
    ids.svg = add('image', 'SVG', { path: fSvg });
    ids.bigpng = add('image', '大图片', { path: fBigPng });
    ids.relative = add('txt', '相对路径', { path: 'relative.txt' });
    ids.badurl = add('url', '非HTTP', { url: 'javascript:alert(1)' });
    return { doc: d, ids };
  }

  let server = createV4Server({ dataDir, quiet: true, disablePicker: true, maxPreviewTextBytes: 64, maxPreviewImageBytes: 64, maxManagedBytes: 1024, opener: mockOpener });
  let port = await listen(server);
  try {
    // health reports phase 2 and features
    let r = await json(port, 'GET', '/api/health');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.phase, 2);
    assert.strictEqual(r.data.features.preview, true);
    assert.strictEqual(r.data.features.picker, false, 'disablePicker reflected');

    // picker disabled -> structured error, no write
    r = await json(port, 'POST', '/api/fs/pick-file', {});
    assert.strictEqual(r.status, 501);
    assert.strictEqual(r.data.ok, false);
    assert.strictEqual(r.data.error, 'picker-unavailable');
    assert.strictEqual(fs.existsSync(path.join(dataDir, 'knowledge.json')), false);

    // save phase-1-compatible doc (with pendingCleanup) + check old doc compat later
    const built = buildDoc();
    let doc = built.doc;
    const ids = built.ids;
    r = await json(port, 'POST', '/api/knowledge', { knowledge: doc, baseRevision: 0 });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.revision, 1);
    doc = r.data.knowledge;

    // old Phase 1 document without pendingCleanup can be saved and loaded
    const oldDoc = Model.clone(doc);
    delete oldDoc.pendingCleanup;
    r = await json(port, 'POST', '/api/knowledge', { knowledge: oldDoc, baseRevision: 1 });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.revision, 2);
    assert.strictEqual(r.data.knowledge.pendingCleanup, undefined);
    r = await json(port, 'GET', '/api/knowledge');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.revision, 2);
    assert.strictEqual(r.data.knowledge.nodes.length, 1);

    // status: exists/missing/folder/reference/relative; does not write
    const beforeStatusBytes = fs.readFileSync(path.join(dataDir, 'knowledge.json'));
    r = await json(port, 'GET', '/api/resources/status');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.ok, true);
    const st = r.data.status;
    assert.strictEqual(st[ids.txt].exists, true);
    assert.strictEqual(st[ids.txt].missing, false);
    assert.strictEqual(st[ids.txt].size, fs.statSync(fTxt).size);
    assert.strictEqual(st[ids.txt].kind, 'file');
    assert.strictEqual(st[ids.missing].exists, false);
    assert.strictEqual(st[ids.missing].missing, true);
    assert.strictEqual(st[ids.folder].exists, true);
    assert.strictEqual(st[ids.folder].kind, 'folder');
    assert.strictEqual(st[ids.url].exists, null);
    assert.strictEqual(st[ids.url].missing, false);
    assert.strictEqual(st[ids.onenote].missing, false);
    assert.strictEqual(st[ids.relative].missing, true);
    assert.strictEqual(st[ids.relative].error, 'invalid-path');
    assert.deepStrictEqual(fs.readFileSync(path.join(dataDir, 'knowledge.json')), beforeStatusBytes, 'status does not write knowledge');

    // preview: txt with BOM, no BOM in output
    r = await json(port, 'GET', '/api/resources/preview?id=' + ids.txt);
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.ok, true);
    assert.strictEqual(r.data.kind, 'txt');
    assert.strictEqual(r.data.text.charCodeAt(0) === 0xFEFF, false, 'BOM stripped');
    assert.ok(r.data.text.includes('感知是认识的起点'));
    assert.strictEqual(r.data.truncated, false);

    // preview: markdown raw text (front-end renders safely)
    r = await json(port, 'GET', '/api/resources/preview?id=' + ids.md);
    assert.strictEqual(r.status, 200);
    assert.ok(r.data.text.includes('<script>window.__xss=1</script>'));

    // preview: empty text
    r = await json(port, 'GET', '/api/resources/preview?id=' + ids.empty);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.text, '');
    assert.strictEqual(r.data.truncated, false);

    // preview: truncated at maxPreviewTextBytes=64
    r = await json(port, 'GET', '/api/resources/preview?id=' + ids.big);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.truncated, true);
    assert.strictEqual(r.data.text.length, 64);
    assert.strictEqual(r.data.size, 200);

    // preview: binary text rejected
    r = await json(port, 'GET', '/api/resources/preview?id=' + ids.binary);
    assert.strictEqual(r.status, 415);
    assert.strictEqual(r.data.error, 'binary-not-text');

    // preview: image binary + content type
    const imgResp = await fetch('http://127.0.0.1:' + port + '/api/resources/preview?id=' + ids.png);
    assert.strictEqual(imgResp.status, 200);
    assert.strictEqual(imgResp.headers.get('content-type'), 'image/png');
    assert.strictEqual(imgResp.headers.get('x-content-type-options'), 'nosniff');
    assert.deepStrictEqual(Buffer.from(await imgResp.arrayBuffer()), pngBytes);
    // image too large
    r = await json(port, 'GET', '/api/resources/preview?id=' + ids.bigpng);
    assert.strictEqual(r.status, 413);
    assert.strictEqual(r.data.error, 'too-large');
    // svg not embedded
    r = await json(port, 'GET', '/api/resources/preview?id=' + ids.svg);
    assert.strictEqual(r.status, 415);
    assert.strictEqual(r.data.error, 'unsupported-image');
    // pdf -> open hint
    r = await json(port, 'GET', '/api/resources/preview?id=' + ids.pdf);
    assert.strictEqual(r.status, 415);
    assert.strictEqual(r.data.error, 'not-previewable');
    assert.strictEqual(r.data.action, 'open');
    // url / onenote -> not previewable
    for (const k of ['url', 'onenote']) {
      r = await json(port, 'GET', '/api/resources/preview?id=' + ids[k]);
      assert.strictEqual(r.status, 415);
      assert.strictEqual(r.data.error, 'not-previewable');
    }
    // missing file -> 404 missing
    r = await json(port, 'GET', '/api/resources/preview?id=' + ids.missing);
    assert.strictEqual(r.status, 404);
    assert.strictEqual(r.data.error, 'missing');
    // relative linked path -> 400 invalid-path
    r = await json(port, 'GET', '/api/resources/preview?id=' + ids.relative);
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.data.error, 'invalid-path');
    // unknown/missing id
    r = await json(port, 'GET', '/api/resources/preview?id=res-999');
    assert.strictEqual(r.status, 404);
    assert.strictEqual(r.data.error, 'resource-not-found');
    r = await json(port, 'GET', '/api/resources/preview');
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.data.error, 'missing-id');
    // arbitrary path param is ignored (only saved resource id is resolved)
    r = await json(port, 'GET', '/api/resources/preview?id=' + ids.txt + '&path=' + encodeURIComponent(fOutside));
    assert.strictEqual(r.status, 200);
    assert.ok(r.data.text.includes('感知'));

    // open: file / url / folder via injected opener; no real program launched
    openerCalls = [];
    r = await json(port, 'POST', '/api/resources/open', { id: ids.txt });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.opened, true);
    assert.strictEqual(r.data.kind, 'file');
    assert.strictEqual(openerCalls.length, 1);
    assert.strictEqual(openerCalls[0].kind, 'file');
    assert.strictEqual(path.resolve(openerCalls[0].target), path.resolve(fTxt));
    r = await json(port, 'POST', '/api/resources/open', { id: ids.url });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(openerCalls[1].kind, 'url');
    assert.strictEqual(openerCalls[1].target, 'https://example.test/page');
    r = await json(port, 'POST', '/api/resources/open', { id: ids.folder });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(openerCalls[2].kind, 'folder');
    assert.strictEqual(path.resolve(openerCalls[2].target), path.resolve(srcDir));
    // missing -> 404, opener not called
    const callsBefore = openerCalls.length;
    r = await json(port, 'POST', '/api/resources/open', { id: ids.missing });
    assert.strictEqual(r.status, 404);
    assert.strictEqual(r.data.error, 'missing');
    assert.strictEqual(openerCalls.length, callsBefore);
    // onenote not supported
    r = await json(port, 'POST', '/api/resources/open', { id: ids.onenote });
    assert.strictEqual(r.status, 415);
    assert.strictEqual(r.data.error, 'not-supported');
    // javascript URL rejected
    r = await json(port, 'POST', '/api/resources/open', { id: ids.badurl });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.data.error, 'invalid-url');
    // bad payload / unknown resource
    r = await json(port, 'POST', '/api/resources/open', {});
    assert.strictEqual(r.status, 400);
    r = await json(port, 'POST', '/api/resources/open', { id: 'res-999' });
    assert.strictEqual(r.status, 404);
    // open does not write knowledge
    assert.deepStrictEqual(fs.readFileSync(path.join(dataDir, 'knowledge.json')), beforeStatusBytes, 'open does not write knowledge');

    // managed copy
    r = await json(port, 'POST', '/api/files/managed', { resourceId: 'res-900', sourcePath: fTxt });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.ok, true);
    assert.strictEqual(r.data.relativePath, 'res-900/note.txt');
    assert.strictEqual(r.data.originalName, 'note.txt');
    assert.strictEqual(r.data.size, fs.statSync(fTxt).size);
    assert.strictEqual(r.data.mime, 'text/plain; charset=utf-8');
    const expectedHash = 'sha256:' + crypto.createHash('sha256').update(fs.readFileSync(fTxt)).digest('hex');
    assert.strictEqual(r.data.hash, expectedHash);
    const copied1 = path.join(dataDir, 'files', 'res-900', 'note.txt');
    assert.strictEqual(fs.existsSync(copied1), true);
    assert.deepStrictEqual(fs.readFileSync(copied1), fs.readFileSync(fTxt));
    assert.strictEqual(fs.existsSync(fTxt), true, 'source file kept');
    // duplicate copy does not overwrite, adds suffix
    r = await json(port, 'POST', '/api/files/managed', { resourceId: 'res-900', sourcePath: fTxt });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.relativePath, 'res-900/note-1.txt');
    assert.strictEqual(fs.existsSync(copied1), true);
    assert.strictEqual(fs.existsSync(path.join(dataDir, 'files', 'res-900', 'note-1.txt')), true);
    // filename sanitize / traversal stripped
    r = await json(port, 'POST', '/api/files/managed', { resourceId: 'res-901', sourcePath: fTxt, fileName: '../../evil\\name?.txt' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.relativePath.indexOf('res-901/'), 0);
    assert.strictEqual(r.data.relativePath.includes('..'), false);
    assert.strictEqual(fs.existsSync(path.join(dataDir, 'files', 'res-901')), true);
    assert.strictEqual(fs.existsSync(path.join(dataDir, 'evil.txt')), false);
    assert.strictEqual(sanitizeFileName('CON.txt'), '_CON.txt');
    assert.strictEqual(sanitizeFileName('..'), 'file');
    // invalid ids / paths / missing / folder / too large
    r = await json(port, 'POST', '/api/files/managed', { resourceId: '../escape', sourcePath: fTxt });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.data.error, 'invalid-resource-id');
    r = await json(port, 'POST', '/api/files/managed', { resourceId: 'res-902', sourcePath: 'relative.txt' });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.data.error, 'invalid-source-path');
    r = await json(port, 'POST', '/api/files/managed', { resourceId: 'res-902', sourcePath: fMissing });
    assert.strictEqual(r.status, 404);
    assert.strictEqual(r.data.error, 'source-missing');
    r = await json(port, 'POST', '/api/files/managed', { resourceId: 'res-902', sourcePath: srcDir });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.data.error, 'source-not-file');
    r = await json(port, 'POST', '/api/files/managed', { resourceId: 'res-902', sourcePath: fHuge });
    assert.strictEqual(r.status, 413);
    assert.strictEqual(r.data.error, 'too-large');
    assert.strictEqual(fs.existsSync(path.join(dataDir, 'files', 'res-902')), false, 'too-large leaves no target dir');
    // failure rollback: target dir path blocked by a file -> 500 and no tmp left
    fs.mkdirSync(path.join(dataDir, 'files'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'files', 'res-903'), 'blocker', 'utf8');
    r = await json(port, 'POST', '/api/files/managed', { resourceId: 'res-903', sourcePath: fTxt });
    assert.strictEqual(r.status, 500);
    assert.strictEqual(r.data.error, 'copy-failed');
    const leftovers903 = fs.readdirSync(path.join(dataDir, 'files')).filter((f) => f.includes('res-903') && f.includes('.tmp-'));
    assert.strictEqual(leftovers903.length, 0, 'no temp leftovers on failure');
    fs.unlinkSync(path.join(dataDir, 'files', 'res-903'));

    // ---- cleanup tests: create managed resources + pendingCleanup in knowledge ----
    // add managed resources to doc and save as revision 3 (need baseRevision 2)
    let d3 = Model.clone(doc);
    d3 = Model.addResource(d3, { kind: 'txt', title: '托管1', locator: { path: fTxt } }, 2000).doc;
    d3 = Model.addResource(d3, { kind: 'txt', title: '托管2', locator: { path: fTxt } }, 2001).doc;
    const m1 = d3.resources[d3.resources.length - 2].id; // res-001? no existing ids: res-001..res-015 used; so res-016
    const m2 = d3.resources[d3.resources.length - 1].id;
    // copy files for m1/m2
    r = await json(port, 'POST', '/api/files/managed', { resourceId: m1, sourcePath: fTxt });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    d3 = Model.setResourceManaged(d3, m1, { relativePath: r.data.relativePath, originalPath: fTxt, size: r.data.size, hash: r.data.hash, mime: r.data.mime, originalName: r.data.originalName, managedAt: r.data.managedAt }, 2002).doc;
    r = await json(port, 'POST', '/api/files/managed', { resourceId: m2, sourcePath: fTxt });
    assert.strictEqual(r.status, 200);
    d3 = Model.setResourceManaged(d3, m2, { relativePath: r.data.relativePath, originalPath: fTxt, size: r.data.size, hash: r.data.hash, mime: r.data.mime, originalName: r.data.originalName, managedAt: r.data.managedAt }, 2003).doc;
    d3 = Model.deleteResource(d3, m1, 2004).doc;
    d3 = Model.deleteResource(d3, m2, 2005).doc;
    assert.strictEqual(d3.pendingCleanup.length, 2);
    r = await json(port, 'POST', '/api/knowledge', { knowledge: d3, baseRevision: 2 });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.revision, 3);
    doc = r.data.knowledge;
    const cln1 = doc.pendingCleanup[0];
    const cln2 = doc.pendingCleanup[1];
    const file1 = path.join(dataDir, 'files', cln1.relativePath);
    const file2 = path.join(dataDir, 'files', cln2.relativePath);
    assert.strictEqual(fs.existsSync(file1), true, 'managed copy still exists after deleteResource');
    assert.strictEqual(fs.existsSync(file2), true);

    // confirm required
    r = await json(port, 'POST', '/api/cleanup', { entryId: cln1.id });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.data.error, 'confirmation-required');
    assert.strictEqual(fs.existsSync(file1), true);
    r = await json(port, 'POST', '/api/cleanup', { entryId: cln1.id, confirm: false });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(fs.existsSync(file1), true);
    // unknown entry
    r = await json(port, 'POST', '/api/cleanup', { entryId: 'cln-999', confirm: true });
    assert.strictEqual(r.status, 404);
    assert.strictEqual(r.data.error, 'entry-not-found');
    // cleanup one (confirmed)
    r = await json(port, 'POST', '/api/cleanup', { entryId: cln1.id, confirm: true });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.ok, true);
    assert.strictEqual(r.data.results[0].removed, true);
    assert.strictEqual(fs.existsSync(file1), false, 'managed copy deleted after confirmed cleanup');
    assert.strictEqual(fs.existsSync(fTxt), true, 'external source never deleted');
    assert.strictEqual(fs.existsSync(fOutside), true);
    assert.strictEqual(fs.existsSync(file2), true, 'other entry untouched');
    // knowledge still has entries until client saves removal
    r = await json(port, 'GET', '/api/knowledge');
    assert.strictEqual(r.data.knowledge.pendingCleanup.length, 2);
    // cleanup again -> alreadyMissing
    r = await json(port, 'POST', '/api/cleanup', { entryId: cln1.id, confirm: true });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.results[0].removed, false);
    assert.strictEqual(r.data.results[0].alreadyMissing, true);
    // remove entry in doc and save rev4
    let d4 = Model.clone(doc);
    d4 = Model.removePendingCleanup(d4, cln1.id).doc;
    r = await json(port, 'POST', '/api/knowledge', { knowledge: d4, baseRevision: 3 });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.revision, 4);
    assert.strictEqual(r.data.knowledge.pendingCleanup.length, 1);
    doc = r.data.knowledge;

    // symlink/directory target safety (if symlink creation is permitted)
    let symlinkTested = false;
    const symDir = path.join(dataDir, 'files', 'res-sym');
    fs.mkdirSync(symDir, { recursive: true });
    const symTarget = path.join(symDir, 'link.txt');
    try {
      fs.symlinkSync(fOutside, symTarget, 'file');
      symlinkTested = true;
    } catch (e) { symlinkTested = false; }
    if (symlinkTested) {
      let ds = Model.clone(doc);
      ds.pendingCleanup.push({ id: 'cln-901', resourceId: 'res-sym', title: 'symlink', relativePath: 'res-sym/link.txt', size: 1, deletedAt: 3000 });
      r = await json(port, 'POST', '/api/knowledge', { knowledge: ds, baseRevision: 4 });
      assert.strictEqual(r.status, 200, JSON.stringify(r.data));
      doc = r.data.knowledge;
      r = await json(port, 'POST', '/api/cleanup', { entryId: 'cln-901', confirm: true });
      assert.strictEqual(r.status, 400);
      assert.strictEqual(r.data.error, 'cleanup-failed');
      assert.strictEqual(fs.readFileSync(fOutside, 'utf8'), 'OUTSIDE-KEEP', 'symlink target outside files root is never deleted');
      assert.strictEqual(fs.lstatSync(symTarget).isSymbolicLink(), true);
      // remove symlink entry and clean up manually
      let ds2 = Model.clone(doc);
      ds2 = Model.removePendingCleanup(ds2, 'cln-901').doc;
      r = await json(port, 'POST', '/api/knowledge', { knowledge: ds2, baseRevision: doc.revision });
      assert.strictEqual(r.status, 200);
      doc = r.data.knowledge;
      fs.unlinkSync(symTarget);
    }
    // directory target is not deleted
    const dirTarget = path.join(dataDir, 'files', 'res-dir', 'sub');
    fs.mkdirSync(dirTarget, { recursive: true });
    let dd = Model.clone(doc);
    dd.pendingCleanup.push({ id: 'cln-902', resourceId: 'res-dir', title: 'dir', relativePath: 'res-dir/sub', size: null, deletedAt: 3100 });
    r = await json(port, 'POST', '/api/knowledge', { knowledge: dd, baseRevision: doc.revision });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    doc = r.data.knowledge;
    r = await json(port, 'POST', '/api/cleanup', { entryId: 'cln-902', confirm: true });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.data.error, 'cleanup-failed');
    assert.strictEqual(fs.existsSync(dirTarget), true, 'directory is never deleted by cleanup');

    // remove last pending entry via API? keep cleanup-failed entries; not needed.
    // readonly server: read-only APIs still work, managed copy/cleanup/knowledge write rejected
    const roServer = createV4Server({ dataDir, readonly: true, quiet: true, disablePicker: true, maxPreviewTextBytes: 64, maxPreviewImageBytes: 64 });
    const roPort = await listen(roServer);
    try {
      r = await json(roPort, 'GET', '/api/resources/status');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.status[ids.txt].exists, true);
      r = await json(roPort, 'GET', '/api/resources/preview?id=' + ids.txt);
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.ok, true);
      r = await json(roPort, 'POST', '/api/files/managed', { resourceId: 'res-950', sourcePath: fTxt });
      assert.strictEqual(r.status, 403);
      assert.strictEqual(r.data.error, 'readonly');
      r = await json(roPort, 'POST', '/api/cleanup', { entryId: cln2.id, confirm: true });
      assert.strictEqual(r.status, 403);
      assert.strictEqual(fs.existsSync(file2), true, 'readonly cleanup does not delete');
      r = await json(roPort, 'POST', '/api/resources/open', { id: ids.txt });
      assert.strictEqual(r.status, 200, 'open allowed in readonly server');
      r = await json(roPort, 'POST', '/api/knowledge', { knowledge: doc, baseRevision: 0 });
      assert.strictEqual(r.status, 403);
    } finally { await close(roServer); }

    // picker with injected mock (success + cancel)
    const pickServer = createV4Server({ dataDir: path.join(tmpRoot, 'pick-data'), quiet: true, picker: mockPicker });
    const pickPort = await listen(pickServer);
    try {
      r = await json(pickPort, 'POST', '/api/fs/pick-file', {});
      assert.strictEqual(r.status, 200, JSON.stringify(r.data));
      assert.strictEqual(r.data.ok, true);
      assert.strictEqual(r.data.name, 'note.txt');
      assert.strictEqual(r.data.path, path.resolve(fTxt));
      assert.strictEqual(r.data.size, fs.statSync(fTxt).size);
      assert.strictEqual(r.data.mime, 'text/plain; charset=utf-8');
      assert.strictEqual(fs.existsSync(path.join(tmpRoot, 'pick-data', 'knowledge.json')), false, 'picker does not write data');
    } finally { await close(pickServer); }
    const cancelServer = createV4Server({ dataDir: path.join(tmpRoot, 'pick-data'), quiet: true, picker: cancelPicker });
    const cancelPort = await listen(cancelServer);
    try {
      r = await json(cancelPort, 'POST', '/api/fs/pick-file', {});
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.ok, false);
      assert.strictEqual(r.data.error, 'cancelled');
      assert.strictEqual(pickerCalls, 1);
    } finally { await close(cancelServer); }

    // dry-open mode does not call system programs
    const dryServer = createV4Server({ dataDir, quiet: true, dryOpen: true });
    const dryPort = await listen(dryServer);
    try {
      r = await json(dryPort, 'POST', '/api/resources/open', { id: ids.txt });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.opened, true);
      assert.strictEqual(r.data.dryRun, true);
    } finally { await close(dryServer); }

    // unknown API / wrong method
    r = await json(port, 'GET', '/api/nope');
    assert.strictEqual(r.status, 404);
    r = await json(port, 'GET', '/api/cleanup');
    assert.strictEqual(r.status, 404);
    r = await json(port, 'POST', '/api/resources/preview?id=' + ids.txt, {});
    assert.strictEqual(r.status, 405);

    console.log('v4 phase2 server tests OK' + (symlinkTested ? ' (symlink safety tested)' : ' (symlink test skipped on this host)'));
  } finally {
    try { await close(server); } catch (e) { /* ignore */ }
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
})().catch((e) => { console.error(e); process.exit(1); });
