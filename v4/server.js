#!/usr/bin/env node
'use strict';
/*
 * Knowledge Space v4 · Phase 1+2 — local Node server (zero npm dependencies).
 * - Static frontend from v4/web
 * - Knowledge API: data/v4/knowledge.json with revision check, pre-write backup,
 *   atomic write, validation, read-only mode and corrupted-file protection.
 * - Phase 2 file resource APIs: pick-file, managed copy, status, preview, open,
 *   pending-cleanup cleanup. Only saved knowledge is resolved; only 127.0.0.1.
 * - No OneNote, no v3 data access, no external network, no npm packages.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const Model = require('./web/model.js');
const TextIndex = require('./web/text-index.js');
const OnenoteConnector = require('./onenote-connector.js');

const DEFAULT_PORT = 48830;
const DEFAULT_HOST = '127.0.0.1';
const MAX_BODY = 10 * 1024 * 1024;
const WEB_DIR = path.join(__dirname, 'web');
const DEFAULT_DATA_DIR = path.join(__dirname, '..', 'data', 'v4');
const DEFAULT_MAX_MANAGED_BYTES = 50 * 1024 * 1024;
const DEFAULT_MAX_PREVIEW_TEXT = 512 * 1024;
const DEFAULT_MAX_PREVIEW_IMAGE = 10 * 1024 * 1024;
const DEFAULT_MAX_PDF_BYTES = 100 * 1024 * 1024;
const MAX_INDEX_BODY = 50 * 1024 * 1024;
const MAX_THUMBNAIL_BODY = 4 * 1024 * 1024;
const MAX_THUMBNAIL_PNG_BYTES = 2 * 1024 * 1024;
const MAX_THUMBNAIL_DIM = 2048;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.pdf': 'application/pdf',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};
const IMAGE_EXT_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp' };
const FILE_KINDS = ['pdf', 'txt', 'markdown', 'image', 'file', 'folder'];
const TEXT_KINDS = ['txt', 'markdown'];

function pad(n, w) { return String(n).padStart(w || 2, '0'); }
function stamp(d) {
  return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()) + '-' + pad(d.getMilliseconds(), 3);
}
function mimeOfPath(p) {
  return MIME[path.extname(p || '').toLowerCase()] || 'application/octet-stream';
}
function isInside(root, target) {
  const rootResolved = path.resolve(root);
  const targetResolved = path.resolve(target);
  if (targetResolved === rootResolved) return true;
  const sep = rootResolved.endsWith(path.sep) ? rootResolved : rootResolved + path.sep;
  return targetResolved.indexOf(sep) === 0;
}
function sanitizeFileName(name) {
  let base = String(name || '').replace(/^.*[\\/]/, '').trim();
  base = base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '').replace(/\.+$/, '').trim();
  if (base.length > 120) {
    const ext = path.extname(base).slice(0, 16);
    base = base.slice(0, 120 - ext.length) + ext;
  }
  if (!base) base = 'file';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(base)) base = '_' + base;
  return base;
}

function createV4Server(opts) {
  const options = opts || {};
  const dataDir = path.resolve(options.dataDir || DEFAULT_DATA_DIR);
  const filePath = path.join(dataDir, 'knowledge.json');
  const backupDir = path.join(dataDir, 'backups');
  const filesDir = path.resolve(options.filesDir || path.join(dataDir, 'files'));
  const readonly = !!options.readonly;
  const disablePicker = !!options.disablePicker;
  const dryOpen = !!options.dryOpen;
  const maxManagedBytes = typeof options.maxManagedBytes === 'number' ? options.maxManagedBytes : DEFAULT_MAX_MANAGED_BYTES;
  const maxPreviewTextBytes = typeof options.maxPreviewTextBytes === 'number' ? options.maxPreviewTextBytes : DEFAULT_MAX_PREVIEW_TEXT;
  const maxPreviewImageBytes = typeof options.maxPreviewImageBytes === 'number' ? options.maxPreviewImageBytes : DEFAULT_MAX_PREVIEW_IMAGE;
  const maxPdfBytes = typeof options.maxPdfBytes === 'number' ? options.maxPdfBytes : DEFAULT_MAX_PDF_BYTES;
  const maxIndexBody = typeof options.maxIndexBody === 'number' ? options.maxIndexBody : MAX_INDEX_BODY;
  const maxThumbnailBody = typeof options.maxThumbnailBody === 'number' ? options.maxThumbnailBody : MAX_THUMBNAIL_BODY;
  const indexDir = path.join(dataDir, 'index');
  const indexFile = path.join(indexDir, 'text-index.json');
  const cacheDir = path.join(dataDir, 'cache');
  const thumbDir = path.join(cacheDir, 'thumbnails');
  const log = options.quiet ? function () {} : function () { console.log.apply(console, arguments); };

  /* ---------------- Phase 5C: optional read-only OneNote connector ---------------- */
  const disableOneNote = !!options.disableOneNote;
  const onenoteStatusCacheMs = typeof options.onenoteStatusCacheMs === 'number' ? options.onenoteStatusCacheMs : 15000;
  let onenoteConnector = null;
  if (!disableOneNote) {
    if (options.onenoteConnector && typeof options.onenoteConnector.status === 'function') onenoteConnector = options.onenoteConnector;
    else if (options.onenoteMock && typeof options.onenoteMock === 'object') onenoteConnector = OnenoteConnector.createMockConnector(options.onenoteMock);
    else onenoteConnector = OnenoteConnector.createConnector({
      timeoutMs: typeof options.onenoteTimeoutMs === 'number' && options.onenoteTimeoutMs > 0 ? options.onenoteTimeoutMs : undefined
    });
  }
  let onenoteStatusCache = null;

  function readState() {
    let raw;
    try {
      raw = fs.readFileSync(filePath);
    } catch (e) {
      if (e && e.code === 'ENOENT') return { exists: false, corrupted: false, knowledge: null, revision: 0, raw: null };
      return { exists: true, corrupted: true, knowledge: null, revision: 0, errors: ['read failed: ' + e.message] };
    }
    let doc;
    try {
      doc = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, ''));
    } catch (e) {
      return { exists: true, corrupted: true, knowledge: null, revision: 0, errors: ['invalid JSON: ' + e.message], raw };
    }
    const v = Model.validateKnowledge(doc);
    if (!v.ok) return { exists: true, corrupted: true, knowledge: null, revision: 0, errors: v.errors, raw };
    return { exists: true, corrupted: false, knowledge: doc, revision: doc.revision, raw };
  }

  function listBackups() {
    try {
      return fs.readdirSync(backupDir).filter(function (f) { return /^knowledge-.*\.json$/.test(f); }).map(function (name) {
        const st = fs.statSync(path.join(backupDir, name));
        return { name: name, size: st.size, mtime: st.mtimeMs };
      }).sort(function (a, b) { return b.mtime - a.mtime; });
    } catch (e) {
      return [];
    }
  }

  function makeBackup(raw) {
    fs.mkdirSync(backupDir, { recursive: true });
    let base = 'knowledge-' + stamp(new Date());
    let name = base + '.json';
    let n = 1;
    while (fs.existsSync(path.join(backupDir, name))) { name = base + '-' + n + '.json'; n += 1; }
    fs.writeFileSync(path.join(backupDir, name), raw);
    return name;
  }

  function atomicWrite(doc) {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = path.join(dataDir, 'knowledge.json.tmp-' + process.pid + '-' + Date.now() + '-' + Math.floor(Math.random() * 1e6));
    const text = JSON.stringify(doc, null, 2) + '\n';
    try {
      fs.writeFileSync(tmp, text, 'utf8');
      fs.renameSync(tmp, filePath);
    } catch (e) {
      try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
      throw e;
    }
  }

  function sendJson(res, status, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(body);
  }

  function readBody(req, limit) {
    const max = typeof limit === 'number' ? limit : MAX_BODY;
    return new Promise(function (resolve, reject) {
      const chunks = [];
      let size = 0;
      let settled = false;
      req.on('data', function (chunk) {
        if (settled) return;
        size += chunk.length;
        if (size > max) {
          settled = true;
          reject(Object.assign(new Error('body too large'), { status: 413 }));
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', function () {
        if (settled) return;
        settled = true;
        resolve(Buffer.concat(chunks).toString('utf8'));
      });
      req.on('error', function (e) { if (!settled) { settled = true; reject(e); } });
    });
  }

  /* ---------------- Phase 5B cache/index helpers (all under dataDir) ---------------- */
  function ensureInsideDataDir(dir) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(dir, { recursive: true });
    const dataReal = fs.realpathSync(dataDir);
    const dirReal = fs.realpathSync(dir);
    return isInside(dataReal, dirReal);
  }

  function atomicWriteFile(target, data) {
    const dir = path.dirname(target);
    const tmp = path.join(dir, path.basename(target) + '.tmp-' + process.pid + '-' + Date.now() + '-' + Math.floor(Math.random() * 1e6));
    try {
      fs.writeFileSync(tmp, data);
      fs.renameSync(tmp, target);
    } catch (e) {
      try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
      throw e;
    }
  }

  function readTextIndex() {
    let raw;
    try {
      raw = fs.readFileSync(indexFile);
    } catch (e) {
      if (e && e.code === 'ENOENT') return { exists: false, corrupted: false, index: null, size: 0 };
      return { exists: true, corrupted: true, index: null, size: 0, errors: ['read failed: ' + e.message] };
    }
    let doc;
    try {
      doc = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, ''));
    } catch (e) {
      return { exists: true, corrupted: true, index: null, size: raw.length, errors: ['invalid JSON: ' + e.message] };
    }
    const v = TextIndex.validateIndex(doc);
    if (!v.ok) return { exists: true, corrupted: true, index: null, size: raw.length, errors: v.errors };
    return { exists: true, corrupted: false, index: v.doc, size: raw.length };
  }

  function findSavedResource(id) {
    const st = readState();
    if (st.corrupted) return { error: 'corrupted-data', status: 500, payload: { ok: false, error: 'corrupted-data', errors: st.errors || [] } };
    if (!st.exists) return { error: 'no-knowledge', status: 404, payload: { ok: false, error: 'no-knowledge', message: '尚无已保存的数据' } };
    const resObj = (st.knowledge.resources || []).find(function (x) { return x.id === id; });
    if (!resObj) return { error: 'resource-not-found', status: 404, payload: { ok: false, error: 'resource-not-found', message: '资源不存在于已保存数据中' } };
    return { resource: resObj };
  }

  function resourceLocatorKey(res) {
    const loc = (res && res.locator) || {};
    return (res && res.storage ? res.storage : 'linked') + ':' + (typeof loc.path === 'string' ? loc.path : '');
  }

  function thumbnailPaths(id) {
    return { png: path.join(thumbDir, id + '.png'), meta: path.join(thumbDir, id + '.json') };
  }

  function parsePngHeader(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 33) return null;
    if (!buf.subarray(0, 8).equals(PNG_MAGIC)) return null;
    if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width < 1 || height < 1 || width > MAX_THUMBNAIL_DIM || height > MAX_THUMBNAIL_DIM) return null;
    return { width: width, height: height };
  }

  /* Stream/return a saved PDF binary for the in-app offline reader. */
  function serveResourcePdf(resHttp, resourceId, headOnly) {
    const found = findSavedResource(resourceId);
    if (!found.resource) return sendJson(resHttp, found.status, found.payload);
    const res = found.resource;
    if (res.kind !== 'pdf') return sendJson(resHttp, 415, { ok: false, error: 'not-pdf', message: '该资源不是 PDF。' });
    const r = resolveResourceFile(res);
    if (!r.ok) return sendJson(resHttp, r.error === 'invalid-managed-path' || r.error === 'invalid-path' ? 400 : 404, { ok: false, error: r.error, message: r.message });
    let st;
    try { st = fs.statSync(r.path); } catch (e) {
      if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return sendJson(resHttp, 404, { ok: false, error: 'missing', message: 'PDF 文件缺失，请重新定位。' });
      return sendJson(resHttp, 500, { ok: false, error: 'stat-failed', message: e.message });
    }
    if (st.isDirectory()) return sendJson(resHttp, 400, { ok: false, error: 'not-a-file', message: '资源路径是文件夹，无法阅读。' });
    if (st.size > maxPdfBytes) {
      return sendJson(resHttp, 413, { ok: false, error: 'too-large', message: 'PDF 超过应用内阅读上限（' + TextIndex.formatBytes(maxPdfBytes) + '），请用系统程序打开。', size: st.size, limit: maxPdfBytes });
    }
    let buf;
    try { buf = fs.readFileSync(r.path); } catch (e) {
      return sendJson(resHttp, 500, { ok: false, error: 'read-failed', message: e.message });
    }
    resHttp.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Length': buf.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline'
    });
    if (headOnly) { resHttp.end(); return; }
    resHttp.end(buf);
  }

  function serveThumbnail(resHttp, id) {
    if (!TextIndex.isValidId(id)) return sendJson(resHttp, 400, { ok: false, error: 'invalid-id', message: '资源 ID 不合法' });
    const found = findSavedResource(id);
    if (!found.resource) return sendJson(resHttp, found.status, found.payload);
    const res = found.resource;
    if (res.kind !== 'pdf') return sendJson(resHttp, 415, { ok: false, error: 'not-supported', message: '仅 PDF 资源有缩略图缓存。' });
    const r = resolveResourceFile(res);
    if (!r.ok) return sendJson(resHttp, 404, { ok: false, error: r.error, message: r.message });
    let st;
    try { st = fs.statSync(r.path); } catch (e) { return sendJson(resHttp, 404, { ok: false, error: 'missing', message: '文件缺失，无法校验缩略图。' }); }
    if (st.isDirectory()) return sendJson(resHttp, 400, { ok: false, error: 'not-a-file', message: '资源路径是文件夹。' });
    const paths = thumbnailPaths(id);
    let meta = null;
    try { meta = JSON.parse(fs.readFileSync(paths.meta, 'utf8')); } catch (e) { meta = null; }
    if (!meta) return sendJson(resHttp, 404, { ok: false, error: 'not-cached', message: '尚无缩略图缓存' });
    const stale = TextIndex.isThumbnailStale(meta, { exists: true, size: st.size, mtime: st.mtimeMs }, resourceLocatorKey(res));
    if (stale.stale) return sendJson(resHttp, 404, { ok: false, error: 'stale', reason: stale.reason, message: '缩略图缓存已过期，需要重新生成' });
    let png;
    try { png = fs.readFileSync(paths.png); } catch (e) { return sendJson(resHttp, 404, { ok: false, error: 'not-cached', message: '尚无缩略图缓存' }); }
    const hdr = parsePngHeader(png);
    if (!hdr || png.length > MAX_THUMBNAIL_PNG_BYTES) return sendJson(resHttp, 404, { ok: false, error: 'invalid-cache', message: '缩略图缓存无效，需要重新生成' });
    resHttp.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Length': png.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Thumbnail-Width': String(hdr.width),
      'X-Thumbnail-Height': String(hdr.height)
    });
    resHttp.end(png);
  }

  function saveThumbnail(body) {
    if (!body || typeof body !== 'object') return { status: 400, payload: { ok: false, error: 'invalid-payload', message: '需要 { id, png }' } };
    const id = body.id;
    if (!TextIndex.isValidId(id)) return { status: 400, payload: { ok: false, error: 'invalid-id', message: '资源 ID 不合法' } };
    const found = findSavedResource(id);
    if (!found.resource) return { status: found.status, payload: found.payload };
    const res = found.resource;
    if (res.kind !== 'pdf') return { status: 415, payload: { ok: false, error: 'not-supported', message: '仅 PDF 资源可缓存缩略图。' } };
    const r = resolveResourceFile(res);
    if (!r.ok) return { status: 400, payload: { ok: false, error: r.error, message: r.message } };
    let st;
    try { st = fs.statSync(r.path); } catch (e) { return { status: 404, payload: { ok: false, error: 'missing', message: '文件缺失，不生成缩略图。' } }; }
    if (st.isDirectory()) return { status: 400, payload: { ok: false, error: 'not-a-file', message: '资源路径是文件夹。' } };
    let data = typeof body.png === 'string' ? body.png : '';
    const m = /^data:image\/png;base64,(.*)$/i.exec(data);
    if (m) data = m[1];
    data = data.replace(/\s+/g, '');
    if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return { status: 400, payload: { ok: false, error: 'invalid-png', message: '需要 base64 编码的 PNG 数据' } };
    let png;
    try { png = Buffer.from(data, 'base64'); } catch (e) { return { status: 400, payload: { ok: false, error: 'invalid-png', message: 'base64 解码失败' } }; }
    if (png.length > MAX_THUMBNAIL_PNG_BYTES) return { status: 413, payload: { ok: false, error: 'too-large', message: '缩略图超过大小上限（' + MAX_THUMBNAIL_PNG_BYTES + ' 字节）' } };
    const hdr = parsePngHeader(png);
    if (!hdr) return { status: 400, payload: { ok: false, error: 'invalid-png', message: '不是有效的 PNG 或尺寸超限（≤ ' + MAX_THUMBNAIL_DIM + 'px）' } };
    try {
      if (!ensureInsideDataDir(thumbDir)) return { status: 500, payload: { ok: false, error: 'invalid-cache-dir', message: '缓存目录越界' } };
      const paths = thumbnailPaths(id);
      atomicWriteFile(paths.png, png);
      const meta = { resourceId: id, size: st.size, mtime: st.mtimeMs, locatorPath: resourceLocatorKey(res), width: hdr.width, height: hdr.height, bytes: png.length, createdAt: Date.now() };
      atomicWriteFile(paths.meta, JSON.stringify(meta));
      return { status: 200, payload: { ok: true, id: id, bytes: png.length, width: hdr.width, height: hdr.height } };
    } catch (e) {
      return { status: 500, payload: { ok: false, error: 'write-failed', message: '写入缩略图缓存失败：' + e.message } };
    }
  }

  function clearThumbnails() {
    let removed = 0;
    try {
      if (!fs.existsSync(thumbDir)) return { ok: true, removed: 0 };
      if (!ensureInsideDataDir(thumbDir)) return { ok: false, error: 'invalid-cache-dir' };
      const names = fs.readdirSync(thumbDir);
      for (let i = 0; i < names.length; i += 1) {
        const n = names[i];
        if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.(png|json)$/.test(n)) continue;
        try { fs.unlinkSync(path.join(thumbDir, n)); removed += 1; } catch (_) { /* ignore */ }
      }
      return { ok: true, removed: removed };
    } catch (e) {
      return { ok: false, error: 'clear-failed', message: e.message };
    }
  }

  /* ---------------- Phase 2 path helpers ---------------- */
  function resolveManagedTarget(relativePath) {
    if (!Model.isSafeRelativePath(relativePath)) return null;
    const target = path.resolve(filesDir, relativePath);
    if (!isInside(filesDir, target) || target === filesDir) return null;
    return target;
  }

  /*
   * Resolve a saved file resource to a local path.
   * managed: relative path inside filesDir; linked: absolute path.
   * Returns {ok:true, path, managed, storage} or {ok:false, error, message}.
   */
  function resolveResourceFile(res) {
    const loc = (res && res.locator) || {};
    if (res.storage === 'managed') {
      if (typeof loc.path !== 'string' || !loc.path) return { ok: false, error: 'missing-path', message: '托管资源缺少相对路径' };
      if (!Model.isSafeRelativePath(loc.path)) return { ok: false, error: 'invalid-managed-path', message: '托管相对路径不合法' };
      const target = resolveManagedTarget(loc.path);
      if (!target) return { ok: false, error: 'invalid-managed-path', message: '托管路径越界' };
      return { ok: true, path: target, managed: true, storage: 'managed' };
    }
    if (typeof loc.path !== 'string' || !loc.path.trim()) return { ok: false, error: 'missing-path', message: '资源未填写路径' };
    if (!path.isAbsolute(loc.path)) return { ok: false, error: 'invalid-path', message: 'linked 资源需要绝对路径' };
    return { ok: true, path: path.resolve(loc.path), managed: false, storage: 'linked' };
  }

  function statResourceFile(res) {
    const r = resolveResourceFile(res);
    if (!r.ok) return { exists: false, missing: true, error: r.error, message: r.message, storage: res.storage || 'linked' };
    try {
      const st = fs.statSync(r.path);
      return {
        exists: true,
        missing: false,
        kind: st.isDirectory() ? 'folder' : 'file',
        size: st.isDirectory() ? null : st.size,
        mtime: st.mtimeMs,
        storage: res.storage || 'linked'
      };
    } catch (e) {
      if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return { exists: false, missing: true, storage: res.storage || 'linked' };
      return { exists: false, missing: true, error: e && e.code === 'EACCES' || e && e.code === 'EPERM' ? 'permission-denied' : 'stat-failed', message: e.message, storage: res.storage || 'linked' };
    }
  }

  function computeSha256(file) {
    const hash = crypto.createHash('sha256');
    hash.update(fs.readFileSync(file));
    return 'sha256:' + hash.digest('hex');
  }

  /* ---------------- Phase 2 operations ---------------- */
  async function runPicker() {
    if (typeof options.picker === 'function') {
      try {
        const picked = await options.picker();
        if (!picked || picked.cancelled || !picked.path) return { ok: false, error: 'cancelled', message: '已取消选择' };
        return describePickedFile(picked.path);
      } catch (e) {
        return { ok: false, error: 'picker-unavailable', message: e.message };
      }
    }
    if (disablePicker || process.platform !== 'win32') {
      return { ok: false, error: 'picker-unavailable', message: '当前环境不可用系统文件选择，请手动填写路径。' };
    }
    const ps = "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Title = 'Select a local file'; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.FileName) }";
    return await new Promise(function (resolve) {
      let child;
      let settled = false;
      let timer = null;
      let out = '';
      function done(v) { if (settled) return; settled = true; if (timer) clearTimeout(timer); resolve(v); }
      try {
        child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', ps], { windowsHide: false, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (e) {
        return done({ ok: false, error: 'picker-unavailable', message: e.message });
      }
      timer = setTimeout(function () { try { child.kill(); } catch (e) { /* ignore */ } done({ ok: false, error: 'picker-timeout', message: '文件选择超时' }); }, 180000);
      child.stdout.on('data', function (d) { out += d.toString('utf8'); });
      child.on('error', function (e) { done({ ok: false, error: 'picker-unavailable', message: e.message }); });
      child.on('close', function (code) {
        const p = out.trim();
        if (code === 0 && p) return done(describePickedFile(p));
        if (code === 0 && !p) return done({ ok: false, error: 'cancelled', message: '已取消选择' });
        done({ ok: false, error: 'picker-unavailable', message: '无法打开系统文件选择对话框（退出码 ' + code + '）' });
      });
    });
  }

  function describePickedFile(p) {
    try {
      const full = path.resolve(String(p));
      const st = fs.statSync(full);
      if (!st.isFile()) return { ok: false, error: 'not-a-file', message: '选择的不是文件' };
      return { ok: true, path: full, name: path.basename(full), size: st.size, mime: mimeOfPath(full) };
    } catch (e) {
      return { ok: false, error: 'picker-failed', message: e.message };
    }
  }

  function copyToManaged(body) {
    const resourceId = body && body.resourceId;
    const sourcePath = body && body.sourcePath;
    const fileName = body && body.fileName;
    if (typeof resourceId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(resourceId)) {
      return { status: 400, payload: { ok: false, error: 'invalid-resource-id', message: 'resourceId 只能包含字母/数字/下划线/连字符' } };
    }
    if (typeof sourcePath !== 'string' || !sourcePath.trim() || !path.isAbsolute(sourcePath)) {
      return { status: 400, payload: { ok: false, error: 'invalid-source-path', message: 'sourcePath 必须是绝对路径' } };
    }
    const src = path.resolve(sourcePath);
    let st;
    try { st = fs.statSync(src); } catch (e) {
      return { status: 404, payload: { ok: false, error: e.code === 'ENOENT' ? 'source-missing' : 'source-unreadable', message: '源文件不可读：' + e.message } };
    }
    if (!st.isFile()) return { status: 400, payload: { ok: false, error: 'source-not-file', message: '源路径不是文件' } };
    if (st.size > maxManagedBytes) {
      return { status: 413, payload: { ok: false, error: 'too-large', message: '文件超过托管大小上限（' + maxManagedBytes + ' 字节）' } };
    }
    const originalName = path.basename(src);
    const safeName = sanitizeFileName(fileName ? fileName : originalName);
    const dir = path.join(filesDir, resourceId);
    let tmp = null;
    try {
      fs.mkdirSync(dir, { recursive: true });
      const rootReal = fs.realpathSync(filesDir);
      const dirReal = fs.realpathSync(dir);
      if (!isInside(rootReal, dirReal)) return { status: 400, payload: { ok: false, error: 'invalid-target', message: '托管目标越界' } };
      let target = path.join(dir, safeName);
      if (fs.existsSync(target)) {
        const ext = path.extname(safeName);
        const stem = safeName.slice(0, safeName.length - ext.length);
        let n = 1;
        while (fs.existsSync(path.join(dir, stem + '-' + n + ext)) && n < 1000) n += 1;
        target = path.join(dir, stem + '-' + n + ext);
      }
      if (!isInside(dirReal, target)) return { status: 400, payload: { ok: false, error: 'invalid-target', message: '托管目标越界' } };
      tmp = target + '.tmp-' + process.pid + '-' + Date.now() + '-' + Math.floor(Math.random() * 1e6);
      fs.copyFileSync(src, tmp);
      const hash = computeSha256(tmp);
      fs.renameSync(tmp, target);
      tmp = null;
      const relativePath = path.relative(filesDir, target).split(path.sep).join('/');
      return {
        status: 200,
        payload: {
          ok: true,
          resourceId: resourceId,
          relativePath: relativePath,
          size: st.size,
          mime: mimeOfPath(originalName),
          hash: hash,
          originalName: originalName,
          originalPath: src,
          managedAt: Date.now()
        }
      };
    } catch (e) {
      try { if (tmp && fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
      return { status: 500, payload: { ok: false, error: 'copy-failed', message: '复制到托管目录失败：' + e.message } };
    }
  }

  function defaultOpen(kind, target) {
    let cmd;
    let args;
    if (kind === 'url') { cmd = 'rundll32.exe'; args = ['url.dll,FileProtocolHandler', target]; }
    else { cmd = 'explorer.exe'; args = [target]; }
    return new Promise(function (resolve, reject) {
      try {
        const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
        child.once('error', reject);
        child.unref();
        resolve({ ok: true, dryRun: false });
      } catch (e) { reject(e); }
    });
  }

  async function openResource(res, body) {
    const kind = res.kind;
    let target = null;
    let openKind = kind;
    if (kind === 'url') {
      let u;
      try { u = new URL(res.locator && res.locator.url); } catch (e) { return { status: 400, payload: { ok: false, error: 'invalid-url', message: 'URL 不合法' } }; }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return { status: 400, payload: { ok: false, error: 'invalid-url', message: '只允许打开 http/https 链接' } };
      target = u.href;
      openKind = 'url';
    } else if (kind === 'onenote-page' || kind === 'onenote-section') {
      return { status: 415, payload: { ok: false, error: 'not-supported', message: 'OneNote 仅手动引用；Phase 2 不自动打开 OneNote。' } };
    } else if (FILE_KINDS.indexOf(kind) >= 0) {
      const r = resolveResourceFile(res);
      if (!r.ok) return { status: 400, payload: { ok: false, error: r.error, message: r.message } };
      let st;
      try { st = fs.statSync(r.path); } catch (e) {
        return { status: 404, payload: { ok: false, error: 'missing', message: '文件缺失，请重新定位。', path: r.path } };
      }
      if (kind === 'folder' && !st.isDirectory()) return { status: 400, payload: { ok: false, error: 'not-a-folder', message: '资源路径不是文件夹' } };
      if (kind !== 'folder' && st.isDirectory()) return { status: 400, payload: { ok: false, error: 'not-a-file', message: '资源路径是文件夹' } };
      target = r.path;
      openKind = kind === 'folder' ? 'folder' : 'file';
    } else {
      return { status: 415, payload: { ok: false, error: 'not-supported', message: '该资源类型不支持打开' } };
    }
    if (dryOpen) return { status: 200, payload: { ok: true, opened: true, dryRun: true, kind: openKind } };
    try {
      if (typeof options.opener === 'function') {
        const r = await options.opener(openKind, target, res, body);
        return { status: 200, payload: Object.assign({ ok: true, opened: true, dryRun: false, kind: openKind }, r || {}) };
      }
      await defaultOpen(openKind, target);
      return { status: 200, payload: { ok: true, opened: true, dryRun: false, kind: openKind } };
    } catch (e) {
      return { status: 500, payload: { ok: false, error: 'open-failed', message: '无法调用系统程序：' + e.message } };
    }
  }

  function cleanupEntries(body) {
    if (!body || body.confirm !== true) {
      return { status: 400, payload: { ok: false, error: 'confirmation-required', message: '清理托管文件需要明确确认（confirm:true）。' } };
    }
    const st = readState();
    if (st.corrupted) return { status: 500, payload: { ok: false, error: 'corrupted-data', errors: st.errors || [] } };
    if (!st.exists) return { status: 404, payload: { ok: false, error: 'no-knowledge' } };
    const list = Array.isArray(st.knowledge.pendingCleanup) ? st.knowledge.pendingCleanup : [];
    let ids;
    if (Array.isArray(body.entryIds) && body.entryIds.length) ids = body.entryIds;
    else if (typeof body.entryId === 'string' && body.entryId) ids = [body.entryId];
    else return { status: 400, payload: { ok: false, error: 'invalid-payload', message: '需要 entryId 或 entryIds' } };
    const results = [];
    let anyInvalid = false;
    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i];
      const entry = list.find(function (e) { return e.id === id; });
      if (!entry) return { status: 404, payload: { ok: false, error: 'entry-not-found', entryId: id } };
      const target = resolveManagedTarget(entry.relativePath);
      if (!target) { anyInvalid = true; results.push({ entryId: id, ok: false, error: 'invalid-path' }); continue; }
      let lst;
      try { lst = fs.lstatSync(target); } catch (e) {
        if (e && e.code === 'ENOENT') { results.push({ entryId: id, ok: true, removed: false, alreadyMissing: true }); continue; }
        anyInvalid = true; results.push({ entryId: id, ok: false, error: 'stat-failed' }); continue;
      }
      if (lst.isSymbolicLink() || !lst.isFile()) { anyInvalid = true; results.push({ entryId: id, ok: false, error: 'invalid-target' }); continue; }
      try {
        const rootReal = fs.realpathSync(filesDir);
        const targetReal = fs.realpathSync(target);
        if (!isInside(rootReal, targetReal) || targetReal === rootReal) { anyInvalid = true; results.push({ entryId: id, ok: false, error: 'invalid-path' }); continue; }
        fs.unlinkSync(targetReal);
        results.push({ entryId: id, ok: true, removed: true, relativePath: entry.relativePath });
      } catch (e) {
        anyInvalid = true; results.push({ entryId: id, ok: false, error: 'delete-failed' });
      }
    }
    if (anyInvalid) return { status: 400, payload: { ok: false, error: 'cleanup-failed', results: results } };
    return { status: 200, payload: { ok: true, results: results, removedCount: results.filter(function (r) { return r.removed; }).length } };
  }

  function previewResource(res, resHttp) {
    const kind = res.kind;
    if (kind === 'url' || kind === 'onenote-page' || kind === 'onenote-section') {
      return sendJson(resHttp, 415, { ok: false, error: 'not-previewable', message: '该资源类型没有本地文件预览（仅引用/链接）。' });
    }
    if (kind === 'pdf') {
      return sendJson(resHttp, 415, { ok: false, error: 'not-previewable', message: 'PDF 不内嵌预览，请使用系统默认程序打开。', action: 'open' });
    }
    if (TEXT_KINDS.indexOf(kind) < 0 && kind !== 'image') {
      return sendJson(resHttp, 415, { ok: false, error: 'not-previewable', message: '该类型请使用系统默认程序打开。', action: 'open' });
    }
    const r = resolveResourceFile(res);
    if (!r.ok) return sendJson(resHttp, r.error === 'invalid-managed-path' || r.error === 'invalid-path' ? 400 : 404, { ok: false, error: r.error, message: r.message });
    let st;
    try { st = fs.statSync(r.path); } catch (e) {
      if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return sendJson(resHttp, 404, { ok: false, error: 'missing', message: '文件缺失，请重新定位。' });
      return sendJson(resHttp, 500, { ok: false, error: 'stat-failed', message: e.message });
    }
    if (st.isDirectory()) return sendJson(resHttp, 400, { ok: false, error: 'not-a-file', message: '资源路径是文件夹，无法预览。' });
    if (TEXT_KINDS.indexOf(kind) >= 0) {
      const truncated = st.size > maxPreviewTextBytes;
      const len = Math.min(st.size, maxPreviewTextBytes);
      const buf = Buffer.alloc(len);
      let fd;
      try {
        fd = fs.openSync(r.path, 'r');
        if (len > 0) fs.readSync(fd, buf, 0, len, 0);
      } catch (e) {
        return sendJson(resHttp, 500, { ok: false, error: 'read-failed', message: e.message });
      } finally {
        try { if (fd !== undefined) fs.closeSync(fd); } catch (_) { /* ignore */ }
      }
      if (buf.indexOf(0) >= 0) return sendJson(resHttp, 415, { ok: false, error: 'binary-not-text', message: '文件看起来是二进制内容，无法作为文本预览。' });
      let text = buf.toString('utf8');
      if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
      return sendJson(resHttp, 200, { ok: true, id: res.id, kind: kind, text: text, truncated: truncated, size: st.size, mtime: st.mtimeMs });
    }
    // image
    const ext = path.extname(r.path).toLowerCase();
    const mime = IMAGE_EXT_MIME[ext];
    if (!mime) return sendJson(resHttp, 415, { ok: false, error: 'unsupported-image', message: '仅支持 png/jpg/jpeg/gif/webp/bmp 位图预览（SVG 不内嵌）。' });
    if (st.size > maxPreviewImageBytes) return sendJson(resHttp, 413, { ok: false, error: 'too-large', message: '图片超过预览大小上限（' + maxPreviewImageBytes + ' 字节）' });
    let buf;
    try { buf = fs.readFileSync(r.path); } catch (e) { return sendJson(resHttp, 500, { ok: false, error: 'read-failed', message: e.message }); }
    resHttp.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': buf.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    resHttp.end(buf);
  }

  /* ---------------- HTTP routing ---------------- */
  async function handleApi(req, res, pathname, query) {
    if (req.method === 'GET' && pathname === '/api/health') {
      const st = readState();
      return sendJson(res, 200, {
        ok: true,
        name: 'knowledge-space-v4',
        version: Model.VERSION,
        phase: 2,
        readonly: readonly,
        exists: st.exists,
        corrupted: st.corrupted,
        features: { preview: true, open: true, managed: true, cleanup: true, picker: !disablePicker && process.platform === 'win32', spatial3d: true, layoutEngine: true, researchSections: true, sectionWorkspace: true, sectionImpact: true, pdf: true, textIndex: true, thumbnails: true, onenote: !disableOneNote, relationFilter: true, pathExplorer: true, readonly: readonly }
      });
    }
    if (req.method === 'GET' && pathname === '/api/knowledge') {
      const st = readState();
      if (st.corrupted) {
        return sendJson(res, 500, {
          ok: false,
          error: 'corrupted-data',
          errors: st.errors || [],
          message: '数据文件损坏或不符合 v4 协议；服务未修改原文件，请从 data/v4/backups 恢复。'
        });
      }
      if (!st.exists) {
        return sendJson(res, 200, { ok: true, exists: false, knowledge: null, revision: 0, readonly: readonly });
      }
      return sendJson(res, 200, { ok: true, exists: true, knowledge: st.knowledge, revision: st.revision, readonly: readonly });
    }
    if (req.method === 'GET' && pathname === '/api/backups') {
      return sendJson(res, 200, { ok: true, backups: listBackups() });
    }
    if (req.method === 'POST' && pathname === '/api/knowledge') {
      if (readonly) {
        return sendJson(res, 403, { ok: false, error: 'readonly', message: '服务以只读模式运行，禁止写入。' });
      }
      let body;
      try {
        const raw = await readBody(req);
        body = JSON.parse(raw);
      } catch (e) {
        return sendJson(res, e && e.status === 413 ? 413 : 400, { ok: false, error: 'invalid-json', message: e.message });
      }
      if (!body || typeof body !== 'object' || !body.knowledge || typeof body.knowledge !== 'object') {
        return sendJson(res, 400, { ok: false, error: 'invalid-payload', message: '请求需要 { knowledge, baseRevision }。' });
      }
      const st = readState();
      if (st.corrupted) {
        return sendJson(res, 500, {
          ok: false,
          error: 'corrupted-data',
          errors: st.errors || [],
          message: '数据文件损坏，拒绝覆盖；原文件保持不变，请从备份恢复。'
        });
      }
      const baseRevision = body.baseRevision;
      if (!st.exists) {
        if (!(baseRevision === 0 || baseRevision === null || baseRevision === undefined)) {
          return sendJson(res, 409, { ok: false, error: 'revision-conflict', revision: 0, message: '服务器尚无数据文件，baseRevision 应为 0。' });
        }
      } else if (baseRevision !== st.revision) {
        return sendJson(res, 409, {
          ok: false,
          error: 'revision-conflict',
          revision: st.revision,
          message: '数据已在别处更新（服务器 revision=' + st.revision + '，请求 baseRevision=' + baseRevision + '），请重新加载。'
        });
      }
      const v = Model.validateKnowledge(body.knowledge);
      if (!v.ok) {
        return sendJson(res, 400, { ok: false, error: 'validation-failed', errors: v.errors, message: '数据校验失败，未写入。' });
      }
      const next = Model.clone(body.knowledge);
      next.revision = (st.exists ? st.revision : 0) + 1;
      next.savedAt = Date.now();
      next.updatedAt = next.savedAt;
      const v2 = Model.validateKnowledge(next);
      if (!v2.ok) {
        return sendJson(res, 400, { ok: false, error: 'validation-failed', errors: v2.errors, message: '写入前校验失败，未写入。' });
      }
      let backupName = null;
      try {
        if (st.exists && st.raw) backupName = makeBackup(st.raw);
        atomicWrite(next);
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: 'write-failed', message: '写入失败，原数据保持不变：' + e.message });
      }
      log('[v4] saved revision ' + next.revision + (backupName ? ' (backup ' + backupName + ')' : '') + ' -> ' + filePath);
      return sendJson(res, 200, { ok: true, revision: next.revision, savedAt: next.savedAt, backup: backupName, knowledge: next });
    }

    /* ---- Phase 2 file APIs ---- */
    if (req.method === 'POST' && pathname === '/api/fs/pick-file') {
      const r = await runPicker();
      if (r.ok) return sendJson(res, 200, r);
      const status = r.error === 'cancelled' ? 200 : (r.error === 'picker-timeout' ? 504 : 501);
      return sendJson(res, status, Object.assign({ ok: false }, r));
    }
    if (req.method === 'POST' && pathname === '/api/files/managed') {
      if (readonly) return sendJson(res, 403, { ok: false, error: 'readonly', message: '只读模式禁止复制到托管目录。' });
      let body;
      try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { ok: false, error: 'invalid-json', message: e.message }); }
      const r = copyToManaged(body);
      return sendJson(res, r.status, r.payload);
    }
    if (req.method === 'GET' && pathname === '/api/resources/status') {
      const st = readState();
      if (st.corrupted) return sendJson(res, 500, { ok: false, error: 'corrupted-data', errors: st.errors || [] });
      const status = {};
      if (st.exists) {
        (st.knowledge.resources || []).forEach(function (res) {
          if (FILE_KINDS.indexOf(res.kind) >= 0) status[res.id] = statResourceFile(res);
          else status[res.id] = { exists: null, missing: false, kind: 'reference', storage: res.storage || 'linked' };
        });
      }
      return sendJson(res, 200, { ok: true, status: status });
    }
    if (req.method === 'GET' && pathname === '/api/resources/preview') {
      const id = query.get('id');
      if (!id) return sendJson(res, 400, { ok: false, error: 'missing-id', message: '需要 id 参数' });
      const st = readState();
      if (st.corrupted) return sendJson(res, 500, { ok: false, error: 'corrupted-data', errors: st.errors || [] });
      if (!st.exists) return sendJson(res, 404, { ok: false, error: 'no-knowledge', message: '尚无已保存的数据' });
      const resObj = (st.knowledge.resources || []).find(function (x) { return x.id === id; });
      if (!resObj) return sendJson(res, 404, { ok: false, error: 'resource-not-found', message: '资源不存在于已保存数据中' });
      return previewResource(resObj, res);
    }
    /* ---- Phase 5B: offline PDF / text index / thumbnail cache ---- */
    if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/api/resources/pdf') {
      const id = query.get('id');
      if (!id) return sendJson(res, 400, { ok: false, error: 'missing-id', message: '需要 id 参数' });
      return serveResourcePdf(res, id, req.method === 'HEAD');
    }
    if (req.method === 'GET' && pathname === '/api/resources/thumbnail') {
      return serveThumbnail(res, query.get('id') || '');
    }
    if (req.method === 'POST' && pathname === '/api/resources/thumbnail') {
      if (readonly) return sendJson(res, 403, { ok: false, error: 'readonly', message: '只读模式禁止写入缩略图缓存。' });
      let body;
      try { body = JSON.parse(await readBody(req, maxThumbnailBody)); } catch (e) {
        const tooBig = !!(e && e.status === 413);
        return sendJson(res, tooBig ? 413 : 400, { ok: false, error: tooBig ? 'body-too-large' : 'invalid-json', message: e.message });
      }
      const r = saveThumbnail(body);
      return sendJson(res, r.status, r.payload);
    }
    if (req.method === 'POST' && pathname === '/api/cache/thumbnails/clear') {
      if (readonly) return sendJson(res, 403, { ok: false, error: 'readonly', message: '只读模式禁止清理缓存。' });
      const r = clearThumbnails();
      return sendJson(res, r.ok ? 200 : 500, r.ok ? { ok: true, removed: r.removed } : { ok: false, error: r.error, message: r.message || '清理失败' });
    }
    if (req.method === 'GET' && pathname === '/api/text-index') {
      const r = readTextIndex();
      return sendJson(res, 200, { ok: true, exists: r.exists, corrupted: r.corrupted, index: r.index, errors: r.errors || [], size: r.size || 0, readonly: readonly });
    }
    if (req.method === 'POST' && pathname === '/api/text-index') {
      if (readonly) return sendJson(res, 403, { ok: false, error: 'readonly', message: '只读模式禁止写入内容索引。' });
      let body;
      try { body = JSON.parse(await readBody(req, maxIndexBody)); } catch (e) {
        const tooBig = !!(e && e.status === 413);
        return sendJson(res, tooBig ? 413 : 400, { ok: false, error: tooBig ? 'body-too-large' : 'invalid-json', message: e.message });
      }
      const doc = body && typeof body === 'object' && body.index !== undefined ? body.index : body;
      const v = TextIndex.validateIndex(doc);
      if (!v.ok) return sendJson(res, 400, { ok: false, error: 'validation-failed', errors: v.errors, message: '内容索引校验失败，未写入。' });
      const next = v.doc;
      next.updatedAt = Date.now();
      let buf;
      try { buf = Buffer.from(JSON.stringify(next), 'utf8'); } catch (e) { return sendJson(res, 400, { ok: false, error: 'invalid-index', message: e.message }); }
      if (buf.length > maxIndexBody) return sendJson(res, 413, { ok: false, error: 'too-large', message: '内容索引超过大小上限（' + TextIndex.formatBytes(maxIndexBody) + '）。' });
      try {
        if (!ensureInsideDataDir(indexDir)) return sendJson(res, 500, { ok: false, error: 'invalid-index-dir', message: '索引目录越界' });
        atomicWriteFile(indexFile, buf);
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: 'write-failed', message: '写入内容索引失败：' + e.message });
      }
      log('[v4] text-index saved (' + Object.keys(next.resources).length + ' resources, ' + buf.length + ' bytes)');
      return sendJson(res, 200, { ok: true, updatedAt: next.updatedAt, resources: Object.keys(next.resources).length, size: buf.length });
    }
    if (req.method === 'POST' && pathname === '/api/text-index/clear') {
      if (readonly) return sendJson(res, 403, { ok: false, error: 'readonly', message: '只读模式禁止清空内容索引。' });
      let removed = false;
      try {
        if (fs.existsSync(indexFile)) {
          if (!ensureInsideDataDir(indexDir)) return sendJson(res, 500, { ok: false, error: 'invalid-index-dir', message: '索引目录越界' });
          fs.unlinkSync(indexFile);
          removed = true;
        }
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: 'clear-failed', message: e.message });
      }
      return sendJson(res, 200, { ok: true, removed: removed });
    }
    if (req.method === 'POST' && pathname === '/api/resources/open') {
      let body;
      try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { ok: false, error: 'invalid-json', message: e.message }); }
      const id = body && body.id;
      if (typeof id !== 'string' || !id) return sendJson(res, 400, { ok: false, error: 'missing-id', message: '需要 id' });
      const st = readState();
      if (st.corrupted) return sendJson(res, 500, { ok: false, error: 'corrupted-data', errors: st.errors || [] });
      if (!st.exists) return sendJson(res, 404, { ok: false, error: 'no-knowledge', message: '尚无已保存的数据' });
      const resObj = (st.knowledge.resources || []).find(function (x) { return x.id === id; });
      if (!resObj) return sendJson(res, 404, { ok: false, error: 'resource-not-found', message: '资源不存在于已保存数据中' });
      const r = await openResource(resObj, body);
      return sendJson(res, r.status, r.payload);
    }
    if (req.method === 'POST' && pathname === '/api/cleanup') {
      if (readonly) return sendJson(res, 403, { ok: false, error: 'readonly', message: '只读模式禁止清理托管文件。' });
      let body;
      try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { ok: false, error: 'invalid-json', message: e.message }); }
      const r = cleanupEntries(body);
      return sendJson(res, r.status, r.payload);
    }
    /* ---- Phase 5C: optional read-only OneNote connector (never writes knowledge) ---- */
    if (req.method === 'GET' && pathname === '/api/onenote/status') {
      const now = Date.now();
      if (onenoteStatusCache && onenoteStatusCacheMs > 0 && now - onenoteStatusCache.at < onenoteStatusCacheMs) {
        return sendJson(res, 200, onenoteStatusCache.value);
      }
      let out;
      if (disableOneNote) {
        out = { ok: true, available: false, disabled: true, reason: 'disabled', message: 'OneNote 连接器已禁用（--disable-onenote）' };
      } else {
        try {
          const r = await onenoteConnector.status();
          out = { ok: true, available: !!(r && r.available), disabled: false };
          if (r && r.version) out.version = r.version;
          if (!r || !r.available) {
            out.reason = (r && r.reason) || 'unavailable';
            out.message = (r && r.message) || '未检测到 OneNote 或连接器不可用';
          }
        } catch (e) {
          out = { ok: true, available: false, disabled: false, reason: 'connector-error', message: e.message };
        }
      }
      onenoteStatusCache = { at: now, value: out };
      return sendJson(res, 200, out);
    }
    if (req.method === 'GET' && pathname === '/api/onenote/hierarchy') {
      if (disableOneNote) {
        return sendJson(res, 200, { ok: true, available: false, disabled: true, reason: 'disabled', message: 'OneNote 连接器已禁用（--disable-onenote）', notebooks: [], pageCount: 0, truncated: false });
      }
      try {
        const r = await onenoteConnector.hierarchy();
        if (!r || r.available === false) {
          return sendJson(res, 200, { ok: true, available: false, disabled: false, reason: (r && r.reason) || 'unavailable', message: (r && r.message) || '未检测到 OneNote 或连接器不可用', notebooks: [], pageCount: 0, truncated: false });
        }
        if (r.ok === false) {
          return sendJson(res, 502, { ok: false, available: true, error: r.error || 'hierarchy-failed', message: r.message || '读取 OneNote 目录失败', notebooks: [], pageCount: 0, truncated: false });
        }
        return sendJson(res, 200, {
          ok: true, available: true, disabled: false,
          notebooks: Array.isArray(r.notebooks) ? r.notebooks : [],
          pageCount: r.pageCount || 0,
          truncated: !!r.truncated,
          filteredRecycleCount: r.filteredRecycleCount || 0
        });
      } catch (e) {
        return sendJson(res, 502, { ok: false, available: true, error: 'hierarchy-failed', message: e.message });
      }
    }
    if (req.method === 'GET' && pathname === '/api/onenote/page') {
      const pageId = query.get('id') || query.get('pageId') || '';
      if (!OnenoteConnector.isValidPageId(pageId)) {
        return sendJson(res, 400, { ok: false, error: 'invalid-page-id', message: 'pageId 非法或缺失' });
      }
      if (disableOneNote) {
        return sendJson(res, 200, { ok: false, available: false, disabled: true, error: 'unavailable', reason: 'disabled', message: 'OneNote 连接器已禁用（--disable-onenote）' });
      }
      try {
        const r = await onenoteConnector.page(pageId);
        if (!r || r.available === false) {
          return sendJson(res, 200, { ok: false, available: false, disabled: false, error: 'unavailable', reason: (r && r.reason) || 'unavailable', message: (r && r.message) || '未检测到 OneNote 或连接器不可用' });
        }
        if (r.ok === false) {
          return sendJson(res, r.error === 'page-not-found' ? 404 : 502, { ok: false, available: true, error: r.error || 'page-failed', message: r.message || '读取 OneNote 页面失败' });
        }
        return sendJson(res, 200, {
          ok: true, available: true, pageId: pageId,
          title: r.title || '', text: r.text || '', contentFormat: 'plain',
          truncated: !!r.truncated, rawLength: r.rawLength || 0
        });
      } catch (e) {
        return sendJson(res, 502, { ok: false, available: true, error: 'page-failed', message: e.message });
      }
    }
    if (req.method === 'POST' && pathname === '/api/onenote/open') {
      let body;
      try { body = JSON.parse(await readBody(req, 64 * 1024)); } catch (e) { return sendJson(res, 400, { ok: false, error: 'invalid-json', message: e.message }); }
      const pageId = body && (body.pageId || body.id);
      if (!OnenoteConnector.isValidPageId(pageId)) {
        return sendJson(res, 400, { ok: false, error: 'invalid-page-id', message: 'pageId 非法或缺失' });
      }
      if (disableOneNote) {
        return sendJson(res, 503, { ok: false, available: false, disabled: true, error: 'unavailable', reason: 'disabled', message: 'OneNote 连接器已禁用（--disable-onenote）' });
      }
      try {
        const r = await onenoteConnector.open(pageId);
        if (!r || r.available === false) {
          return sendJson(res, 503, { ok: false, available: false, disabled: false, error: 'unavailable', reason: (r && r.reason) || 'unavailable', message: (r && r.message) || 'OneNote 不可用' });
        }
        if (r.ok === false) {
          return sendJson(res, 502, { ok: false, available: true, error: r.error || 'open-failed', message: r.message || '无法在 OneNote 中打开页面' });
        }
        return sendJson(res, 200, { ok: true, available: true, opened: true, pageId: pageId });
      } catch (e) {
        return sendJson(res, 502, { ok: false, available: true, error: 'open-failed', message: e.message });
      }
    }
    if (pathname.indexOf('/api/') === 0) {
      return sendJson(res, req.method === 'GET' ? 404 : 405, { ok: false, error: req.method === 'GET' ? 'not-found' : 'method-not-allowed' });
    }
    return false;
  }

  function serveStatic(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }
    let rel;
    try { rel = decodeURIComponent(pathname); } catch (e) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }
    if (rel === '/') rel = '/index.html';
    const file = path.resolve(WEB_DIR, '.' + rel);
    if (!isInside(WEB_DIR, file) || file === path.resolve(WEB_DIR)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }
    let stat;
    try { stat = fs.statSync(file); } catch (e) { stat = null; }
    if (!stat || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(file).pipe(res);
  }

  const server = http.createServer(function (req, res) {
    let pathname;
    let query;
    try {
      const u = new URL(req.url, 'http://127.0.0.1');
      pathname = u.pathname;
      query = u.searchParams;
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }
    if (pathname.indexOf('/api/') === 0) {
      handleApi(req, res, pathname, query).catch(function (e) {
        if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'server-error', message: e.message });
      });
      return;
    }
    serveStatic(req, res, pathname);
  });
  server.dataDir = dataDir;
  server.filePath = filePath;
  server.backupDir = backupDir;
  server.filesDir = filesDir;
  server.indexFile = indexFile;
  server.indexDir = indexDir;
  server.thumbDir = thumbDir;
  server.onenoteConnector = onenoteConnector;
  server.disableOneNote = disableOneNote;
  return server;
}

function parseArgs(argv) {
  const out = {
    port: Number(process.env.V4_PORT) || DEFAULT_PORT,
    host: process.env.V4_HOST || DEFAULT_HOST,
    dataDir: process.env.V4_DATA_DIR || DEFAULT_DATA_DIR,
    readonly: process.env.V4_READONLY === '1',
    disablePicker: process.env.V4_DISABLE_PICKER === '1',
    dryOpen: process.env.V4_DRY_OPEN === '1',
    maxPdfBytes: process.env.V4_MAX_PDF_BYTES ? Number(process.env.V4_MAX_PDF_BYTES) : undefined,
    disableOneNote: process.env.V4_DISABLE_ONENOTE === '1',
    onenoteMock: process.env.V4_ONENOTE_MOCK || null
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--port' && argv[i + 1]) { out.port = Number(argv[++i]); }
    else if (a === '--data' && argv[i + 1]) { out.dataDir = argv[++i]; }
    else if (a === '--host' && argv[i + 1]) { out.host = argv[++i]; }
    else if (a === '--max-pdf-bytes' && argv[i + 1]) { out.maxPdfBytes = Number(argv[++i]); }
    else if (a === '--readonly') { out.readonly = true; }
    else if (a === '--disable-picker' || a === '--no-picker') { out.disablePicker = true; }
    else if (a === '--dry-open') { out.dryOpen = true; }
    else if (a === '--disable-onenote' || a === '--no-onenote') { out.disableOneNote = true; }
    else if (a === '--onenote-mock' && argv[i + 1]) { out.onenoteMock = argv[++i]; }
    else if (a === '--help' || a === '-h') { out.help = true; }
  }
  return out;
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node v4/server.js [--port 48830] [--host 127.0.0.1] [--data <dir>] [--readonly] [--disable-picker] [--dry-open] [--max-pdf-bytes <n>] [--disable-onenote] [--onenote-mock <file>]');
    process.exit(0);
  }
  if (!Number.isInteger(args.port) || args.port < 1 || args.port > 65535) {
    console.error('Invalid port: ' + args.port);
    process.exit(2);
  }
  let onenoteMock = null;
  if (args.onenoteMock && !args.disableOneNote) {
    try { onenoteMock = JSON.parse(fs.readFileSync(path.resolve(String(args.onenoteMock)), 'utf8').replace(/^\uFEFF/, '')); } catch (e) {
      console.error('[v4] failed to read --onenote-mock fixture: ' + e.message);
      process.exit(2);
    }
  }
  const server = createV4Server({ dataDir: args.dataDir, readonly: args.readonly, disablePicker: args.disablePicker, dryOpen: args.dryOpen, maxPdfBytes: typeof args.maxPdfBytes === 'number' && isFinite(args.maxPdfBytes) && args.maxPdfBytes > 0 ? args.maxPdfBytes : undefined, disableOneNote: args.disableOneNote, onenoteMock: onenoteMock });
  server.on('error', function (e) {
    console.error('[v4] server error: ' + e.message);
    process.exit(1);
  });
  server.listen(args.port, args.host, function () {
    console.log('Knowledge Space v4 · Phase 3');
    console.log('  URL:      http://' + args.host + ':' + args.port + '/');
    console.log('  Data:     ' + server.filePath);
    console.log('  Backups:  ' + server.backupDir);
    console.log('  Files:    ' + server.filesDir + ' (managed copies)');
    console.log('  Index:    ' + server.indexFile + ' (text index cache)');
    console.log('  Thumbs:   ' + server.thumbDir + ' (thumbnail cache)');
    console.log('  Readonly: ' + (args.readonly ? 'yes' : 'no') + '  (append ?readonly=1 to the URL for client-side readonly)');
    console.log('  OneNote:  ' + (args.disableOneNote ? 'disabled' : (onenoteMock ? 'mock fixture' : 'optional read-only connector (COM only on demand)')));
  });
  function shutdown() { server.close(function () { process.exit(0); }); setTimeout(function () { process.exit(0); }, 800).unref(); }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createV4Server: createV4Server, parseArgs: parseArgs, DEFAULT_PORT: DEFAULT_PORT, DEFAULT_DATA_DIR: DEFAULT_DATA_DIR, sanitizeFileName: sanitizeFileName };
