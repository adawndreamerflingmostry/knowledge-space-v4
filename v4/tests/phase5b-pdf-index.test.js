#!/usr/bin/env node
'use strict';
/*
 * v4 Phase 5B — Node tests: text-index/search pure module + server APIs
 * (offline PDF binary, text-index GET/POST/clear, thumbnail cache GET/POST/clear,
 * readonly 403, path/size guards, corruption, atomic write, data isolation).
 * All data lives in a temp dir under %TEMP%; real data/v4 and old v3 are never touched.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const Model = require('../web/model.js');
const TI = require('../web/text-index.js');
const { createV4Server } = require('../server.js');

let passed = 0;
const failures = [];
function check(name, fn) {
  try { fn(); passed += 1; } catch (e) { failures.push({ name, error: e }); console.error('FAIL ' + name + ': ' + (e && e.message)); }
}
async function checkAsync(name, fn) {
  try { await fn(); passed += 1; } catch (e) { failures.push({ name, error: e }); console.error('FAIL ' + name + ': ' + (e && e.message)); }
}
function sha256File(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }

/* ---------------- synthetic fixtures ---------------- */
function buildPdf(pagesText) {
  const objs = [];
  objs.push('<< /Type /Catalog /Pages 2 0 R >>');
  const kids = pagesText.map(function (_, i) { return (3 + i * 2) + ' 0 R'; }).join(' ');
  objs.push('<< /Type /Pages /Kids [' + kids + '] /Count ' + pagesText.length + ' >>');
  const fontObjNum = 3 + pagesText.length * 2;
  pagesText.forEach(function (text, i) {
    const contentNum = 4 + i * 2;
    objs.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ' + fontObjNum + ' 0 R >> >> /Contents ' + contentNum + ' 0 R >>');
    const esc = String(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    const stream = text === null ? 'q Q\n' : ('BT /F1 18 Tf 72 720 Td (' + esc + ') Tj ET\n');
    objs.push('<< /Length ' + Buffer.byteLength(stream, 'latin1') + ' >>\nstream\n' + stream + 'endstream');
  });
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets = [0];
  objs.forEach(function (body, i) {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += (i + 1) + ' 0 obj\n' + body + '\nendobj\n';
  });
  const xrefPos = Buffer.byteLength(out, 'latin1');
  out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n';
  for (let i = 1; i <= objs.length; i += 1) out += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  out += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF\n';
  return Buffer.from(out, 'latin1');
}
function makePng(width, height, extra) {
  const sig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  const len = Buffer.alloc(4); len.writeUInt32BE(13, 0);
  const type = Buffer.from('IHDR', 'ascii');
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0); data.writeUInt32BE(height, 4);
  data[8] = 8; data[9] = 2;
  const crc = Buffer.alloc(4);
  const iendLen = Buffer.alloc(4);
  const iendType = Buffer.from('IEND', 'ascii');
  const iendCrc = Buffer.alloc(4);
  return Buffer.concat([sig, len, type, data, crc, iendLen, iendType, iendCrc, extra || Buffer.alloc(0)]);
}

/* ---------------- pure module tests ---------------- */
function runPureTests() {
  check('validateIndex: empty index ok', function () {
    const v = TI.validateIndex(TI.createEmptyIndex(5));
    assert.strictEqual(v.ok, true);
    assert.strictEqual(v.doc.format, 'ks-text-index');
    assert.strictEqual(v.doc.version, 1);
  });
  check('validateIndex: rejects bad format/version/resources', function () {
    assert.strictEqual(TI.validateIndex(null).ok, false);
    assert.strictEqual(TI.validateIndex({ format: 'x', version: 1, resources: {} }).ok, false);
    assert.strictEqual(TI.validateIndex({ format: 'ks-text-index', version: 2, resources: {} }).ok, false);
    assert.strictEqual(TI.validateIndex({ format: 'ks-text-index', version: 1, resources: [] }).ok, false);
    assert.strictEqual(TI.validateIndex({ format: 'ks-text-index', version: 1, resources: {}, updatedAt: 'x' }).ok, false);
  });
  check('validateIndex: rejects bad entry fields', function () {
    const base = function (entry) { return { format: 'ks-text-index', version: 1, updatedAt: 1, resources: { 'res-1': entry } }; };
    const good = { kind: 'txt', title: 'T', status: 'ok', pages: [{ page: 1, text: 'abc' }], chars: 3, pageCount: 1, truncated: false };
    assert.strictEqual(TI.validateIndex(base(good)).ok, true);
    assert.strictEqual(TI.validateIndex(base(Object.assign({}, good, { kind: 'image' }))).ok, false);
    assert.strictEqual(TI.validateIndex(base(Object.assign({}, good, { status: 'weird' }))).ok, false);
    assert.strictEqual(TI.validateIndex(base(Object.assign({}, good, { pages: 'x' }))).ok, false);
    assert.strictEqual(TI.validateIndex(base(Object.assign({}, good, { pages: [{ page: 0, text: 'x' }] }))).ok, false);
    assert.strictEqual(TI.validateIndex(base(Object.assign({}, good, { pages: [{ page: 1, text: 5 }] }))).ok, false);
    assert.strictEqual(TI.validateIndex(base(Object.assign({}, good, { pages: [{ page: 1, text: 'x'.repeat(TI.MAX_PAGE_CHARS + 1) }] }))).ok, false);
    assert.strictEqual(TI.validateIndex(base(Object.assign({}, good, { chars: TI.MAX_TOTAL_CHARS + 1 }))).ok, false);
    assert.strictEqual(TI.validateIndex({ format: 'ks-text-index', version: 1, updatedAt: 1, resources: { '../evil': good } }).ok, false);
    const tooMany = { format: 'ks-text-index', version: 1, resources: {} };
    for (let i = 0; i < TI.MAX_RESOURCES + 1; i += 1) tooMany.resources['res-' + i] = good;
    assert.strictEqual(TI.validateIndex(tooMany).ok, false);
  });
  check('validateIndex: strips unknown fields and clamps strings', function () {
    const v = TI.validateIndex({ format: 'ks-text-index', version: 1, updatedAt: 9, extra: 'drop', resources: { 'res-1': { kind: 'pdf', title: 'A', status: 'ok', pages: [{ page: 1, text: 'hi', junk: 1 }], chars: 2, pageCount: 1, truncated: false, junk: true } } });
    assert.strictEqual(v.ok, true);
    assert.strictEqual(v.doc.extra, undefined);
    assert.strictEqual(v.doc.resources['res-1'].junk, undefined);
    assert.strictEqual(v.doc.resources['res-1'].pages[0].junk, undefined);
  });
  check('isValidId: rejects traversal / unsafe ids', function () {
    assert.strictEqual(TI.isValidId('res-1'), true);
    assert.strictEqual(TI.isValidId('res_2'), true);
    ['', '../x', 'a/b', 'a\\b', '.hidden', 'res 1', 'res.1', 'a'.repeat(65), 'a\0b'].forEach(function (bad) {
      assert.strictEqual(TI.isValidId(bad), false, 'should reject ' + JSON.stringify(bad));
    });
  });
  check('normalizeText / stripMarkdown', function () {
    assert.strictEqual(TI.normalizeText('\uFEFFa\r\nb\t\tc\u0001'), 'a\nb c');
    const md = '# 标题\n\n**粗体** 和 *斜体* [链接文字](https://example.test) ![图注](a.png)\n\n- 列表项\n> 引用\n\n```\ncode line\n```\n<script>alert(1)</script>\n';
    const plain = TI.stripMarkdown(md);
    assert.ok(plain.indexOf('标题') >= 0);
    assert.ok(plain.indexOf('粗体') >= 0);
    assert.ok(plain.indexOf('链接文字') >= 0);
    assert.ok(plain.indexOf('https://example.test') < 0);
    assert.ok(plain.indexOf('图注') >= 0);
    assert.ok(plain.indexOf('列表项') >= 0);
    assert.ok(plain.indexOf('引用') >= 0);
    assert.ok(plain.indexOf('code line') >= 0);
    assert.ok(plain.indexOf('<script>') < 0);
    assert.ok(plain.indexOf('alert(1)') >= 0);
  });
  check('createEntry: txt/md/pdf caps and truncated -> partial', function () {
    const e1 = TI.createEntry({ kind: 'txt', title: 'T', text: '  hello\r\n\r\n\r\nworld  ', size: 20, mtime: 10, now: 100 });
    assert.strictEqual(e1.status, 'ok');
    assert.strictEqual(e1.pages.length, 1);
    assert.strictEqual(e1.pages[0].text, 'hello\n\nworld');
    assert.strictEqual(e1.chars, e1.pages[0].text.length);
    assert.strictEqual(e1.pageCount, 1);
    const e2 = TI.createEntry({ kind: 'txt', title: 'T', text: 'abcdefghij', maxPageChars: 4, now: 1 });
    assert.strictEqual(e2.truncated, true);
    assert.strictEqual(e2.status, 'partial');
    assert.strictEqual(e2.pages[0].text, 'abcd');
    const e3 = TI.createEntry({ kind: 'pdf', title: 'P', pages: [{ page: 1, text: 'one' }, { page: 2, text: 'two' }, { page: 3, text: 'three' }], maxPages: 2, now: 1 });
    assert.strictEqual(e3.pageCount, 2);
    assert.strictEqual(e3.truncated, true);
    assert.strictEqual(e3.status, 'partial');
    const e4 = TI.createEntry({ kind: 'pdf', title: 'P', status: 'missing', error: '文件缺失', errorCode: 'missing', size: 10, mtime: 5, now: 1 });
    assert.strictEqual(e4.status, 'missing');
    assert.strictEqual(e4.pages.length, 0);
    const e5 = TI.createEntry({ kind: 'pdf', title: 'P', status: 'error', error: '加密', errorCode: 'password', now: 1 });
    assert.strictEqual(e5.status, 'error');
  });
  check('setEntry / removeEntry / pruneResources', function () {
    const e = TI.createEntry({ kind: 'txt', title: 'A', text: 'x', now: 1 });
    let idx = TI.setEntry(TI.createEmptyIndex(0), 'res-1', e, 5);
    assert.strictEqual(idx.updatedAt, 5);
    assert.ok(idx.resources['res-1']);
    const p = TI.pruneResources(idx, ['res-2'], 7);
    assert.deepStrictEqual(p.removed, ['res-1']);
    assert.strictEqual(Object.keys(p.index.resources).length, 0);
    const r = TI.removeEntry(idx, 'res-1', 8);
    assert.strictEqual(Object.keys(r.resources).length, 0);
    assert.ok(idx.resources['res-1'], 'original index not mutated');
  });
  check('isEntryStale rules', function () {
    const res = { id: 'res-1', kind: 'pdf' };
    const entry = TI.createEntry({ kind: 'pdf', title: 'P', pages: [{ page: 1, text: 'a' }], size: 100, mtime: 200, now: 1 });
    assert.strictEqual(TI.isEntryStale(null, res, { exists: true, size: 100, mtime: 200 }).reason, 'not-indexed');
    assert.strictEqual(TI.isEntryStale(entry, res, { exists: true, size: 100, mtime: 200 }).stale, false);
    assert.strictEqual(TI.isEntryStale(entry, { id: 'res-1', kind: 'txt' }, { exists: true, size: 100, mtime: 200 }).reason, 'kind-changed');
    assert.strictEqual(TI.isEntryStale(entry, res, { exists: true, size: 101, mtime: 200 }).reason, 'file-changed');
    assert.strictEqual(TI.isEntryStale(entry, res, { exists: true, size: 100, mtime: 201 }).reason, 'file-changed');
    assert.strictEqual(TI.isEntryStale(entry, res, { exists: false }).reason, 'file-missing');
    const miss = TI.createEntry({ kind: 'pdf', title: 'P', status: 'missing', now: 1 });
    assert.strictEqual(TI.isEntryStale(miss, res, { exists: false }).stale, false);
    assert.strictEqual(TI.isEntryStale(miss, res, { exists: true, size: 1, mtime: 1 }).reason, 'file-restored');
    const err = TI.createEntry({ kind: 'pdf', title: 'P', status: 'error', error: 'bad', size: 100, mtime: 200, now: 1 });
    assert.strictEqual(TI.isEntryStale(err, res, { exists: true, size: 100, mtime: 200 }).stale, false);
    assert.strictEqual(TI.isEntryStale(err, res, { exists: true, size: 100, mtime: 201 }).stale, true);
  });
  check('parseQuery rules', function () {
    assert.strictEqual(TI.parseQuery('').valid, false);
    assert.strictEqual(TI.parseQuery('   ').valid, false);
    assert.strictEqual(TI.parseQuery('\u0001\t').reason, 'empty');
    assert.strictEqual(TI.parseQuery('a'.repeat(TI.MAX_QUERY_CHARS + 1)).reason, 'query-too-long');
    const q = TI.parseQuery('  Hello  世界 hello  PDF ');
    assert.strictEqual(q.valid, true);
    assert.deepStrictEqual(q.terms, ['hello', '世界', 'pdf']);
    const many = TI.parseQuery('a b c d e f g h i j k');
    assert.strictEqual(many.terms.length, TI.MAX_TERMS);
    const special = TI.parseQuery('a.*+?[]()^$|\\');
    assert.strictEqual(special.valid, true);
    assert.deepStrictEqual(special.terms, ['a.*+?[]()^$|\\']);
  });
  check('findMatches / makeSnippet / renderSnippetHtml escape XSS', function () {
    const text = 'Alpha beta ALPHA gamma alpha';
    const m = TI.findMatches(text, ['alpha']);
    assert.strictEqual(m.length, 3);
    assert.strictEqual(text.slice(m[0].start, m[0].end), 'Alpha');
    const snip = TI.makeSnippet('x'.repeat(100) + ' Needle in haystack ' + 'y'.repeat(100), ['needle'], 12);
    assert.strictEqual(snip.prefix, true);
    assert.strictEqual(snip.suffix, true);
    assert.ok(snip.text.indexOf('Needle') >= 0);
    assert.ok(snip.ranges.length >= 1);
    const xss = TI.makeSnippet('<script>alert("x")</script> needle <img src=x onerror=1>', ['needle'], 80);
    const html = TI.renderSnippetHtml(xss, ['needle']);
    assert.ok(html.indexOf('<script>') < 0);
    assert.ok(html.indexOf('<img') < 0);
    assert.ok(html.indexOf('&lt;script&gt;') >= 0);
    assert.ok(html.indexOf('<mark>needle</mark>') >= 0);
    assert.strictEqual(TI.escapeHtml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  });
  check('searchIndex: case-insensitive, Chinese substring, multi-word AND, page hits, snippet', function () {
    let idx = TI.createEmptyIndex(0);
    const pdfEntry = TI.createEntry({
      kind: 'pdf', title: 'Paper <b>One</b>', size: 10, mtime: 1, now: 1,
      pages: [
        { page: 1, text: 'Introduction to Neural Networks and deep learning.' },
        { page: 2, text: 'Results: neural networks improve accuracy by 12.5%.' },
        { page: 3, text: 'Appendix only mentions learning rates.' }
      ]
    });
    const txtEntry = TI.createEntry({ kind: 'txt', title: '中文笔记', text: '知识空间支持本地全文检索；PDF 文本抽取按页保存。', size: 5, mtime: 2, now: 2 });
    const mdEntry = TI.createEntry({ kind: 'markdown', title: 'Doc', text: 'Special chars a.*+?[]() and XSS <script>alert(1)</script> here', size: 6, mtime: 3, now: 3 });
    idx = TI.setEntry(idx, 'res-1', pdfEntry, 1);
    idx = TI.setEntry(idx, 'res-2', txtEntry, 2);
    idx = TI.setEntry(idx, 'res-3', mdEntry, 3);
    const resources = [
      { id: 'res-1', title: 'Paper <b>One</b>', kind: 'pdf' },
      { id: 'res-2', title: '中文笔记', kind: 'txt' },
      { id: 'res-3', title: 'Doc <img src=x>', kind: 'markdown' }
    ];
    const r1 = TI.searchIndex(idx, resources, 'NEURAL networks');
    assert.strictEqual(r1.reason, null);
    assert.strictEqual(r1.total, 2);
    assert.deepStrictEqual(r1.hits.map(function (h) { return h.page; }), [1, 2]);
    assert.strictEqual(r1.hits[0].resourceId, 'res-1');
    assert.ok(r1.hits[0].snippet.indexOf('Neural') >= 0 || r1.hits[0].snippet.indexOf('neural') >= 0);
    assert.ok(r1.hits[0].snippetHtml.indexOf('<mark>') >= 0);
    // multi-word AND must be within the same page: "introduction" only page 1, "accuracy" only page 2
    const r2 = TI.searchIndex(idx, resources, 'introduction accuracy');
    assert.strictEqual(r2.total, 0);
    const r3 = TI.searchIndex(idx, resources, '知识');
    assert.strictEqual(r3.total, 1);
    assert.strictEqual(r3.hits[0].resourceId, 'res-2');
    assert.strictEqual(r3.hits[0].page, 1);
    assert.strictEqual(r3.hits[0].snippetHtml, '<mark>知识</mark>空间支持本地全文检索；PDF 文本抽取按页保存。');
    // literal special chars: regex metacharacters are not interpreted
    const r4 = TI.searchIndex(idx, resources, 'a.*+?[]()');
    assert.strictEqual(r4.total, 1);
    assert.strictEqual(r4.hits[0].resourceId, 'res-3');
    assert.strictEqual(TI.searchIndex(idx, resources, '.*').total, 1);
    assert.strictEqual(TI.searchIndex(idx, resources, 'a+b').total, 0);
    // XSS: titleHtml + snippetHtml escaped
    const r5 = TI.searchIndex(idx, resources, 'xss');
    assert.strictEqual(r5.total, 1);
    assert.ok(r5.hits[0].snippetHtml.indexOf('<script>') < 0);
    assert.ok(r5.hits[0].snippetHtml.indexOf('&lt;script&gt;') >= 0);
    assert.ok(r5.hits[0].titleHtml.indexOf('<img') < 0);
    assert.ok(r5.hits[0].titleHtml.indexOf('&lt;img') >= 0);
    // invalid queries
    assert.strictEqual(TI.searchIndex(idx, resources, '   ').reason, 'empty');
    assert.strictEqual(TI.searchIndex(idx, resources, 'x'.repeat(500)).reason, 'query-too-long');
    assert.strictEqual(TI.searchIndex(null, resources, 'x').reason, 'no-index');
    assert.strictEqual(TI.searchIndex(idx, resources, 'zzz-nomatch').total, 0);
  });
  check('searchIndex: limit/truncated, skip error/missing/unsupported, skip deleted resource, sort', function () {
    let idx = TI.createEmptyIndex(0);
    for (let i = 1; i <= 5; i += 1) {
      idx = TI.setEntry(idx, 'res-' + i, TI.createEntry({ kind: 'txt', title: 'T' + i, text: 'common term page ' + i, size: i, mtime: i, now: i }), i);
    }
    idx = TI.setEntry(idx, 'res-err', TI.createEntry({ kind: 'pdf', title: 'Err', status: 'error', error: 'bad', now: 1 }), 1);
    idx = TI.setEntry(idx, 'res-miss', TI.createEntry({ kind: 'pdf', title: 'Miss', status: 'missing', error: 'gone', now: 1 }), 1);
    idx = TI.setEntry(idx, 'res-del', TI.createEntry({ kind: 'txt', title: 'Deleted', text: 'common term', now: 1 }), 1);
    const resources = [];
    for (let i = 5; i >= 1; i -= 1) resources.push({ id: 'res-' + i, title: 'T' + i, kind: 'txt' });
    resources.push({ id: 'res-err', title: 'Err', kind: 'pdf' });
    resources.push({ id: 'res-miss', title: 'Miss', kind: 'pdf' });
    const r = TI.searchIndex(idx, resources, 'common', { limit: 3 });
    assert.strictEqual(r.total, 5);
    assert.strictEqual(r.hits.length, 3);
    assert.strictEqual(r.truncated, true);
    assert.deepStrictEqual(r.hits.map(function (h) { return h.resourceId; }), ['res-1', 'res-2', 'res-3']);
    const all = TI.searchIndex(idx, resources, 'common', { limit: 50 });
    assert.strictEqual(all.hits.length, 5);
    assert.strictEqual(all.truncated, false);
    assert.ok(!all.hits.some(function (h) { return h.resourceId === 'res-del' || h.resourceId === 'res-err' || h.resourceId === 'res-miss'; }));
  });
  check('indexStats / staleResources / isThumbnailStale / formatBytes', function () {
    let idx = TI.createEmptyIndex(10);
    idx = TI.setEntry(idx, 'res-1', TI.createEntry({ kind: 'pdf', title: 'A', pages: [{ page: 1, text: '12345' }, { page: 2, text: '678' }], size: 10, mtime: 20, now: 1 }), 1);
    idx = TI.setEntry(idx, 'res-2', TI.createEntry({ kind: 'txt', title: 'B', status: 'missing', error: 'gone', now: 1 }), 1);
    const st = TI.indexStats(idx);
    assert.strictEqual(st.resources, 2);
    assert.strictEqual(st.ok, 1);
    assert.strictEqual(st.missing, 1);
    assert.strictEqual(st.pages, 2);
    assert.strictEqual(st.chars, 8);
    assert.strictEqual(st.kinds.pdf, 1);
    assert.ok(st.sizeBytes > 0);
    const stale = TI.staleResources(idx, [
      { id: 'res-1', kind: 'pdf' },
      { id: 'res-2', kind: 'txt' },
      { id: 'res-3', kind: 'pdf' },
      { id: 'res-4', kind: 'image' }
    ], { 'res-1': { exists: true, size: 10, mtime: 20 }, 'res-2': { exists: false }, 'res-3': { exists: true, size: 1, mtime: 1 } });
    assert.deepStrictEqual(stale.map(function (s) { return s.resourceId; }), ['res-3']);
    assert.strictEqual(TI.isThumbnailStale(null, { exists: true, size: 1, mtime: 1 }, 'linked:a').reason, 'no-meta');
    const meta = { size: 10, mtime: 20, locatorPath: 'linked:a.pdf' };
    assert.strictEqual(TI.isThumbnailStale(meta, { exists: true, size: 10, mtime: 20 }, 'linked:a.pdf').stale, false);
    assert.strictEqual(TI.isThumbnailStale(meta, { exists: true, size: 11, mtime: 20 }, 'linked:a.pdf').reason, 'file-changed');
    assert.strictEqual(TI.isThumbnailStale(meta, { exists: false }, 'linked:a.pdf').reason, 'file-missing');
    assert.strictEqual(TI.isThumbnailStale(meta, { exists: true, size: 10, mtime: 20 }, 'linked:b.pdf').reason, 'relocated');
    assert.strictEqual(TI.formatBytes(512), '512 B');
    assert.strictEqual(TI.formatBytes(2048), '2.0 KB');
    assert.strictEqual(TI.formatBytes(1048576 * 2), '2.00 MB');
  });
}

/* ---------------- server tests ---------------- */
async function runServerTests() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v4-phase5b-test-'));
  const dataDir = path.join(tmpRoot, 'data');
  const srcDir = path.join(tmpRoot, 'src');
  fs.mkdirSync(srcDir, { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'files', 'res-managed'), { recursive: true });

  const pdf2 = buildPdf(['Page one alpha beta 123', 'Page two gamma delta 456']);
  const pdfScan = buildPdf([null, null]);
  const pdfCorrupt = Buffer.from('%PDF-1.4 this is not a valid pdf body', 'latin1');
  const fPdf = path.join(srcDir, 'paper.pdf');
  fs.writeFileSync(fPdf, pdf2);
  const fPdfScan = path.join(srcDir, 'scan.pdf');
  fs.writeFileSync(fPdfScan, pdfScan);
  const fPdfCorrupt = path.join(srcDir, 'broken.pdf');
  fs.writeFileSync(fPdfCorrupt, pdfCorrupt);
  const fPdfBig = path.join(srcDir, 'big.pdf');
  fs.writeFileSync(fPdfBig, Buffer.concat([pdf2, Buffer.alloc(5000, 0x20)]));
  const fManaged = path.join(dataDir, 'files', 'res-managed', 'managed.pdf');
  fs.writeFileSync(fManaged, pdf2);
  const fTxt = path.join(srcDir, 'note.txt');
  fs.writeFileSync(fTxt, '\uFEFF知识空间 Alpha beta\n第二行 alpha', 'utf8');
  const fMd = path.join(srcDir, 'doc.md');
  fs.writeFileSync(fMd, '# 标题 Alpha\n\n**粗体** [链接](https://example.test) `code`\n\n- 条目 beta\n', 'utf8');
  const fPng = path.join(srcDir, 'pic.png');
  fs.writeFileSync(fPng, makePng(8, 8));
  const fMissing = path.join(srcDir, 'missing.pdf');

  function seedKnowledge() {
    const T = 1766707200000;
    let d = Model.createEmptyKnowledge(T);
    d = Model.addNode(d, { title: '资料节点' }, T + 1).doc;
    const add = function (kind, title, locator, extra) {
      d = Model.addResource(d, Object.assign({ kind: kind, title: title, locator: locator }, extra || {}), T + 2).doc;
      return d.resources[d.resources.length - 1].id;
    };
    const ids = {};
    ids.pdf = add('pdf', 'Paper Two Page', { path: fPdf }, { size: pdf2.length, hash: 'sha256:test' });
    ids.scan = add('pdf', 'Scanned Paper', { path: fPdfScan });
    ids.corrupt = add('pdf', 'Broken Paper', { path: fPdfCorrupt });
    ids.big = add('pdf', 'Big Paper', { path: fPdfBig });
    ids.managed = add('pdf', 'Managed Paper', { path: 'res-managed/managed.pdf' }, { storage: 'managed' });
    ids.missing = add('pdf', 'Missing Paper', { path: fMissing });
    ids.txt = add('txt', 'Text Note', { path: fTxt });
    ids.md = add('markdown', 'Markdown Doc', { path: fMd });
    ids.image = add('image', 'Picture', { path: fPng });
    ids.url = add('url', 'Site', { url: 'https://example.test' });
    // linked relative path (model allows; server must reject non-absolute linked paths)
    const relRes = Model.addResource(d, { kind: 'pdf', title: 'Relative Linked', storage: 'linked', locator: { path: 'relative.pdf' } }, T + 4);
    assert.strictEqual(relRes.ok, true, 'relative linked resource added');
    d = relRes.doc;
    ids.rel = d.resources[d.resources.length - 1].id;
    return { doc: d, ids: ids };
  }
  const seeded = seedKnowledge();
  assert.strictEqual(Model.validateKnowledge(seeded.doc).ok, true, 'seed doc valid');
  const ids = seeded.ids;

  const server = createV4Server({ dataDir: dataDir, quiet: true, dryOpen: true, disablePicker: true, maxPdfBytes: 4000 });
  const port = await new Promise(function (resolve, reject) {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', function () { resolve(server.address().port); });
  });
  const base = 'http://127.0.0.1:' + port;
  async function req(method, url, body, rawBody) {
    const headers = {};
    let payload;
    if (rawBody !== undefined) payload = rawBody;
    else if (body !== undefined) { payload = JSON.stringify(body); headers['Content-Type'] = 'application/json'; }
    const r = await fetch(base + url, { method: method, headers: headers, body: payload });
    const ct = r.headers.get('content-type') || '';
    if (ct.indexOf('application/json') >= 0) {
      const data = await r.json().catch(function () { return null; });
      return { status: r.status, data: data, headers: r.headers };
    }
    const buf = Buffer.from(await r.arrayBuffer());
    return { status: r.status, buf: buf, headers: r.headers };
  }

  try {
    // seed knowledge
    const saveRes = await req('POST', '/api/knowledge', { knowledge: seeded.doc, baseRevision: 0 });
    assert.strictEqual(saveRes.status, 200, 'seed save ok');
    const knowledgePath = path.join(dataDir, 'knowledge.json');
    const hashAfterSeed = sha256File(knowledgePath);
    const backupsDir = path.join(dataDir, 'backups');

    await checkAsync('health advertises Phase 5B features', async function () {
      const r = await req('GET', '/api/health');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.features.pdf, true);
      assert.strictEqual(r.data.features.textIndex, true);
      assert.strictEqual(r.data.features.thumbnails, true);
    });

    await checkAsync('server dirs stay inside dataDir', async function () {
      assert.ok(server.indexFile.indexOf(path.resolve(dataDir)) === 0);
      assert.ok(server.thumbDir.indexOf(path.resolve(dataDir)) === 0);
    });

    await checkAsync('GET /api/resources/pdf: linked + managed binary', async function () {
      const r1 = await req('GET', '/api/resources/pdf?id=' + ids.pdf);
      assert.strictEqual(r1.status, 200);
      assert.strictEqual(r1.headers.get('content-type'), 'application/pdf');
      assert.strictEqual(r1.headers.get('x-content-type-options'), 'nosniff');
      assert.ok(r1.buf.equals(pdf2), 'pdf bytes match fixture');
      const r2 = await req('GET', '/api/resources/pdf?id=' + ids.managed);
      assert.strictEqual(r2.status, 200);
      assert.ok(r2.buf.equals(pdf2), 'managed pdf bytes match');
      const head = await req('HEAD', '/api/resources/pdf?id=' + ids.pdf);
      assert.strictEqual(head.status, 200);
      assert.strictEqual(Number(head.headers.get('content-length')), pdf2.length);
    });

    await checkAsync('GET /api/resources/pdf: error cases', async function () {
      assert.strictEqual((await req('GET', '/api/resources/pdf')).status, 400);
      assert.strictEqual((await req('GET', '/api/resources/pdf?id=res-nope')).status, 404);
      assert.strictEqual((await req('GET', '/api/resources/pdf?id=' + ids.txt)).status, 415);
      const miss = await req('GET', '/api/resources/pdf?id=' + ids.missing);
      assert.strictEqual(miss.status, 404);
      assert.strictEqual(miss.data.error, 'missing');
      const big = await req('GET', '/api/resources/pdf?id=' + ids.big);
      assert.strictEqual(big.status, 413);
      assert.strictEqual(big.data.error, 'too-large');
      const rel = await req('GET', '/api/resources/pdf?id=' + ids.rel);
      assert.strictEqual(rel.status, 400);
      assert.strictEqual(rel.data.error, 'invalid-path');
      // arbitrary path params are ignored (id lookup only)
      const trav = await req('GET', '/api/resources/pdf?id=' + encodeURIComponent('../../knowledge.json'));
      assert.strictEqual(trav.status, 404);
      // legacy preview endpoint keeps Phase 2 behavior for PDF
      const prev = await req('GET', '/api/resources/preview?id=' + ids.pdf);
      assert.strictEqual(prev.status, 415);
      assert.strictEqual(prev.data.action, 'open');
    });

    await checkAsync('GET /api/text-index: missing initially', async function () {
      const r = await req('GET', '/api/text-index');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.ok, true);
      assert.strictEqual(r.data.exists, false);
      assert.strictEqual(r.data.index, null);
      assert.strictEqual(r.data.readonly, false);
    });

    let goodIndex;
    await checkAsync('POST /api/text-index: validation + atomic write + GET roundtrip', async function () {
      // invalid JSON
      const badJson = await req('POST', '/api/text-index', undefined, '{not json');
      assert.strictEqual(badJson.status, 400);
      // invalid payloads
      assert.strictEqual((await req('POST', '/api/text-index', { index: { format: 'x', version: 1, resources: {} } })).status, 400);
      assert.strictEqual((await req('POST', '/api/text-index', { index: { format: 'ks-text-index', version: 2, resources: {} } })).status, 400);
      assert.strictEqual((await req('POST', '/api/text-index', { index: { format: 'ks-text-index', version: 1, resources: { '../evil': {} } } })).status, 400);
      assert.strictEqual(fs.existsSync(server.indexFile), false, 'invalid payload does not write');
      // valid
      goodIndex = TI.createEmptyIndex(1);
      goodIndex = TI.setEntry(goodIndex, ids.pdf, TI.createEntry({
        kind: 'pdf', title: 'Paper Two Page', size: pdf2.length, mtime: fs.statSync(fPdf).mtimeMs,
        pages: [{ page: 1, text: 'Page one alpha beta 123' }, { page: 2, text: 'Page two gamma delta 456' }], now: 100
      }), 100);
      goodIndex = TI.setEntry(goodIndex, ids.txt, TI.createEntry({ kind: 'txt', title: 'Text Note', size: fs.statSync(fTxt).size, mtime: fs.statSync(fTxt).mtimeMs, text: '知识空间 Alpha beta 第二行 alpha', now: 100 }), 100);
      const r = await req('POST', '/api/text-index', { index: goodIndex, path: '../../evil.json' });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.ok, true);
      assert.strictEqual(r.data.resources, 2);
      assert.ok(r.data.updatedAt > 0);
      assert.strictEqual(fs.existsSync(server.indexFile), true, 'index file written under dataDir/index');
      assert.ok(server.indexFile.indexOf(path.resolve(dataDir)) === 0);
      const leftovers = fs.readdirSync(path.dirname(server.indexFile)).filter(function (f) { return f.indexOf('.tmp-') >= 0; });
      assert.strictEqual(leftovers.length, 0, 'no tmp leftovers after atomic write');
      const g = await req('GET', '/api/text-index');
      assert.strictEqual(g.data.exists, true);
      assert.strictEqual(g.data.corrupted, false);
      assert.strictEqual(g.data.index.format, 'ks-text-index');
      assert.strictEqual(Object.keys(g.data.index.resources).length, 2);
      assert.strictEqual(g.data.index.resources[ids.pdf].pages[1].text, 'Page two gamma delta 456');
      assert.ok(g.data.size > 0);
      // direct index body (without {index}) also accepted
      const r2 = await req('POST', '/api/text-index', goodIndex);
      assert.strictEqual(r2.status, 200);
      // knowledge untouched, no backup created by index writes
      assert.strictEqual(sha256File(knowledgePath), hashAfterSeed, 'knowledge.json untouched by index writes');
      assert.strictEqual(fs.existsSync(backupsDir), false, 'no knowledge backup created by index writes');
    });

    await checkAsync('text-index: body size limit 413', async function () {
      const small = createV4Server({ dataDir: path.join(tmpRoot, 'data-small'), quiet: true, dryOpen: true, disablePicker: true, maxIndexBody: 300 });
      const p = await new Promise(function (resolve) { small.listen(0, '127.0.0.1', function () { resolve(small.address().port); }); });
      const r = await fetch('http://127.0.0.1:' + p + '/api/text-index', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ index: { format: 'ks-text-index', version: 1, resources: { 'res-1': { kind: 'txt', title: 'x', status: 'ok', pages: [{ page: 1, text: 'y'.repeat(600) }], chars: 600, pageCount: 1, truncated: false } } } }) });
      assert.strictEqual(r.status, 413);
      const d = await r.json();
      assert.strictEqual(d.error, 'body-too-large');
      await new Promise(function (resolve) { small.close(resolve); });
    });

    await checkAsync('text-index: corrupted file is reported and rebuildable', async function () {
      fs.writeFileSync(server.indexFile, '{broken json', 'utf8');
      const g = await req('GET', '/api/text-index');
      assert.strictEqual(g.status, 200);
      assert.strictEqual(g.data.exists, true);
      assert.strictEqual(g.data.corrupted, true);
      assert.strictEqual(g.data.index, null);
      assert.ok(g.data.errors.length > 0);
      const r = await req('POST', '/api/text-index', { index: goodIndex });
      assert.strictEqual(r.status, 200);
      const g2 = await req('GET', '/api/text-index');
      assert.strictEqual(g2.data.corrupted, false);
      assert.strictEqual(Object.keys(g2.data.index.resources).length, 2);
      // structurally invalid but valid JSON
      fs.writeFileSync(server.indexFile, JSON.stringify({ format: 'ks-text-index', version: 1, resources: { 'res-1': { kind: 'bad' } } }), 'utf8');
      const g3 = await req('GET', '/api/text-index');
      assert.strictEqual(g3.data.corrupted, true);
      assert.strictEqual((await req('POST', '/api/text-index', { index: goodIndex })).status, 200);
    });

    await checkAsync('text-index clear', async function () {
      const r = await req('POST', '/api/text-index/clear', {});
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.removed, true);
      assert.strictEqual(fs.existsSync(server.indexFile), false);
      const r2 = await req('POST', '/api/text-index/clear', {});
      assert.strictEqual(r2.data.removed, false);
      const g = await req('GET', '/api/text-index');
      assert.strictEqual(g.data.exists, false);
    });

    const pngA = makePng(220, 300, Buffer.from('thumb-a'));
    const pngB = makePng(220, 300, Buffer.from('thumb-b'));
    await checkAsync('thumbnail: GET/POST/cache/stale/errors', async function () {
      const none = await req('GET', '/api/resources/thumbnail?id=' + ids.pdf);
      assert.strictEqual(none.status, 404);
      assert.strictEqual(none.data.error, 'not-cached');
      // invalid ids / traversal
      assert.strictEqual((await req('GET', '/api/resources/thumbnail')).status, 400);
      assert.strictEqual((await req('GET', '/api/resources/thumbnail?id=' + encodeURIComponent('../knowledge.json'))).status, 400);
      assert.strictEqual((await req('GET', '/api/resources/thumbnail?id=res-nope')).status, 404);
      assert.strictEqual((await req('GET', '/api/resources/thumbnail?id=' + ids.txt)).status, 415);
      const missing = await req('GET', '/api/resources/thumbnail?id=' + ids.missing);
      assert.strictEqual(missing.status, 404);
      // POST validation
      assert.strictEqual((await req('POST', '/api/resources/thumbnail', { id: '../evil', png: pngA.toString('base64') })).status, 400);
      assert.strictEqual((await req('POST', '/api/resources/thumbnail', { id: ids.pdf, png: 'not-base64!!' })).status, 400);
      assert.strictEqual((await req('POST', '/api/resources/thumbnail', { id: ids.pdf, png: Buffer.from('GIF89a....').toString('base64') })).status, 400);
      assert.strictEqual((await req('POST', '/api/resources/thumbnail', { id: ids.pdf, png: makePng(4000, 10).toString('base64') })).status, 400);
      assert.strictEqual((await req('POST', '/api/resources/thumbnail', { id: ids.txt, png: pngA.toString('base64') })).status, 415);
      assert.strictEqual((await req('POST', '/api/resources/thumbnail', { id: ids.missing, png: pngA.toString('base64') })).status, 404);
      assert.strictEqual((await req('POST', '/api/resources/thumbnail', { id: ids.pdf, png: makePng(220, 300, Buffer.alloc(2 * 1024 * 1024)).toString('base64') })).status, 413);
      // valid save with data URL prefix
      const save = await req('POST', '/api/resources/thumbnail', { id: ids.pdf, png: 'data:image/png;base64,' + pngA.toString('base64') });
      assert.strictEqual(save.status, 200);
      assert.strictEqual(save.data.width, 220);
      assert.strictEqual(save.data.height, 300);
      assert.strictEqual(fs.existsSync(path.join(server.thumbDir, ids.pdf + '.png')), true);
      assert.strictEqual(fs.existsSync(path.join(server.thumbDir, ids.pdf + '.json')), true);
      const got = await req('GET', '/api/resources/thumbnail?id=' + ids.pdf);
      assert.strictEqual(got.status, 200);
      assert.strictEqual(got.headers.get('content-type'), 'image/png');
      assert.ok(got.buf.equals(pngA), 'served png matches saved bytes');
      const meta = JSON.parse(fs.readFileSync(path.join(server.thumbDir, ids.pdf + '.json'), 'utf8'));
      assert.strictEqual(meta.size, pdf2.length);
      assert.strictEqual(meta.locatorPath, 'linked:' + fPdf);
      // modify file -> stale
      const orig = fs.readFileSync(fPdf);
      const st0 = fs.statSync(fPdf);
      fs.writeFileSync(fPdf, Buffer.concat([orig, Buffer.from('% comment\n')]));
      const stale = await req('GET', '/api/resources/thumbnail?id=' + ids.pdf);
      assert.strictEqual(stale.status, 404);
      assert.strictEqual(stale.data.error, 'stale');
      // regenerate after change
      const save2 = await req('POST', '/api/resources/thumbnail', { id: ids.pdf, png: pngB.toString('base64') });
      assert.strictEqual(save2.status, 200);
      const got2 = await req('GET', '/api/resources/thumbnail?id=' + ids.pdf);
      assert.strictEqual(got2.status, 200);
      assert.ok(got2.buf.equals(pngB));
      // restore original file; thumbnail now stale again (size changed back)
      fs.writeFileSync(fPdf, orig);
      try { fs.utimesSync(fPdf, st0.atime, st0.mtime); } catch (e) { /* ignore */ }
      const got3 = await req('GET', '/api/resources/thumbnail?id=' + ids.pdf);
      // size is same as meta2? meta2 recorded bigger size -> stale
      assert.strictEqual(got3.status, 404);
      // managed thumbnail works too
      assert.strictEqual((await req('POST', '/api/resources/thumbnail', { id: ids.managed, png: pngA.toString('base64') })).status, 200);
      assert.strictEqual((await req('GET', '/api/resources/thumbnail?id=' + ids.managed)).status, 200);
      // clearing cache removes only valid cache files
      fs.writeFileSync(path.join(server.thumbDir, 'keep.txt'), 'keep');
      const clear = await req('POST', '/api/cache/thumbnails/clear', {});
      assert.strictEqual(clear.status, 200);
      assert.ok(clear.data.removed >= 4);
      assert.strictEqual(fs.existsSync(path.join(server.thumbDir, 'keep.txt')), true);
      assert.strictEqual((await req('GET', '/api/resources/thumbnail?id=' + ids.pdf)).data.error, 'not-cached');
      fs.unlinkSync(path.join(server.thumbDir, 'keep.txt'));
    });

    await checkAsync('thumbnail: body size limit 413', async function () {
      const small = createV4Server({ dataDir: path.join(tmpRoot, 'data-small2'), quiet: true, dryOpen: true, disablePicker: true, maxThumbnailBody: 60 });
      const p = await new Promise(function (resolve) { small.listen(0, '127.0.0.1', function () { resolve(small.address().port); }); });
      const r = await fetch('http://127.0.0.1:' + p + '/api/resources/thumbnail', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'res-1', png: makePng(10, 10).toString('base64') }) });
      assert.strictEqual(r.status, 413);
      const d = await r.json();
      assert.strictEqual(d.error, 'body-too-large');
      await new Promise(function (resolve) { small.close(resolve); });
    });

    await checkAsync('readonly server: reads allowed, cache/index writes 403', async function () {
      const roDir = path.join(tmpRoot, 'data-ro');
      fs.mkdirSync(roDir, { recursive: true });
      fs.copyFileSync(knowledgePath, path.join(roDir, 'knowledge.json'));
      fs.mkdirSync(path.join(roDir, 'index'), { recursive: true });
      fs.writeFileSync(path.join(roDir, 'index', 'text-index.json'), JSON.stringify(goodIndex), 'utf8');
      fs.mkdirSync(path.join(roDir, 'cache', 'thumbnails'), { recursive: true });
      const st = fs.statSync(fPdf);
      fs.writeFileSync(path.join(roDir, 'cache', 'thumbnails', ids.pdf + '.png'), pngA);
      fs.writeFileSync(path.join(roDir, 'cache', 'thumbnails', ids.pdf + '.json'), JSON.stringify({ resourceId: ids.pdf, size: pdf2.length, mtime: st.mtimeMs, locatorPath: 'linked:' + fPdf, width: 220, height: 300 }));
      const roServer = createV4Server({ dataDir: roDir, quiet: true, dryOpen: true, disablePicker: true, readonly: true });
      const p = await new Promise(function (resolve) { roServer.listen(0, '127.0.0.1', function () { resolve(roServer.address().port); }); });
      const rb = 'http://127.0.0.1:' + p;
      const jreq = async function (method, url, body) {
        const r = await fetch(rb + url, { method: method, headers: body !== undefined ? { 'Content-Type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
        const ct = r.headers.get('content-type') || '';
        return { status: r.status, data: ct.indexOf('json') >= 0 ? await r.json() : null, headers: r.headers, buf: ct.indexOf('json') < 0 ? Buffer.from(await r.arrayBuffer()) : null };
      };
      const h = await jreq('GET', '/api/health');
      assert.strictEqual(h.data.readonly, true);
      const pdf = await jreq('GET', '/api/resources/pdf?id=' + ids.pdf);
      assert.strictEqual(pdf.status, 200);
      assert.ok(pdf.buf.equals(pdf2));
      const idx = await jreq('GET', '/api/text-index');
      assert.strictEqual(idx.data.exists, true);
      assert.strictEqual(idx.data.readonly, true);
      assert.strictEqual(Object.keys(idx.data.index.resources).length, 2);
      const thumb = await jreq('GET', '/api/resources/thumbnail?id=' + ids.pdf);
      assert.strictEqual(thumb.status, 200);
      assert.ok(thumb.buf.equals(pngA));
      // writes rejected
      assert.strictEqual((await jreq('POST', '/api/text-index', { index: goodIndex })).status, 403);
      assert.strictEqual((await jreq('POST', '/api/text-index/clear', {})).status, 403);
      assert.strictEqual((await jreq('POST', '/api/resources/thumbnail', { id: ids.pdf, png: pngA.toString('base64') })).status, 403);
      assert.strictEqual((await jreq('POST', '/api/cache/thumbnails/clear', {})).status, 403);
      // files unchanged
      assert.strictEqual(fs.existsSync(path.join(roDir, 'cache', 'thumbnails', ids.pdf + '.png')), true);
      assert.strictEqual(fs.existsSync(path.join(roDir, 'index', 'text-index.json')), true);
      assert.strictEqual(sha256File(path.join(roDir, 'knowledge.json')), hashAfterSeed);
      await new Promise(function (resolve) { roServer.close(resolve); });
    });

    await checkAsync('data isolation: knowledge/backups untouched, only index/cache dirs added', async function () {
      assert.strictEqual(sha256File(knowledgePath), hashAfterSeed);
      assert.strictEqual(fs.existsSync(backupsDir), false);
      const dataEntries = fs.readdirSync(dataDir).sort();
      assert.ok(dataEntries.indexOf('index') >= 0);
      assert.ok(dataEntries.indexOf('cache') >= 0);
      assert.ok(dataEntries.indexOf('knowledge.json') >= 0);
      // no stray files outside dataDir from index/cache APIs
      const outsideFiles = fs.readdirSync(tmpRoot).filter(function (f) { return /evil|text-index|\.png$/i.test(f); });
      assert.deepStrictEqual(outsideFiles, []);
    });

    await checkAsync('synthetic PDF fixtures are structurally valid', async function () {
      const s = pdf2.toString('latin1');
      assert.ok(s.indexOf('%PDF-1.4') === 0);
      assert.ok(s.indexOf('xref') > 0);
      assert.ok(s.indexOf('startxref') > 0);
      assert.ok(s.indexOf('/Count 2') > 0);
      assert.ok(pdfScan.indexOf('/Count 2') > 0);
      // verify startxref offset points at 'xref'
      const m = /startxref\n(\d+)\n%%EOF/.exec(s);
      assert.ok(m);
      assert.strictEqual(s.slice(Number(m[1]), Number(m[1]) + 4), 'xref');
    });
  } finally {
    await new Promise(function (resolve) { server.close(resolve); });
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
}

(async function main() {
  runPureTests();
  await runServerTests();
  console.log('\nPhase 5B Node tests: ' + passed + ' passed, ' + failures.length + ' failed');
  if (failures.length) {
    failures.forEach(function (f) { console.error('  FAILED: ' + f.name + ' -> ' + (f.error && f.error.stack || f.error)); });
    process.exit(1);
  }
})().catch(function (e) {
  console.error('FATAL: ' + (e && e.stack || e));
  process.exit(1);
});
