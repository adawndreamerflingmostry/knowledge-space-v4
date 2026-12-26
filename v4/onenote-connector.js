'use strict';
/*
 * Knowledge Space v4 · Phase 5C — optional read-only OneNote connector.
 *
 * Calls the fixed local PowerShell script connectors/onenote.ps1 (OneNote COM
 * GetHierarchy / GetPageContent / NavigateTo only — never any write API).
 * Zero npm dependencies, zero network. Server-side only.
 *
 * Exports: isValidPageId, sanitizeOneNoteHtml, normalizeHierarchy,
 *          parseJsonOutput, createConnector, createMockConnector.
 */
const path = require('path');
const { spawn } = require('child_process');

const VERSION = '5c-1';
const PS1_PATH = path.join(__dirname, 'connectors', 'onenote.ps1');
const DEFAULT_TIMEOUT_MS = 15000;
const MAX_NOTEBOOKS = 200;
const MAX_SECTIONS = 1000;
const MAX_PAGES = 2000;
const MAX_HTML_CHARS = 1500000;
const MAX_TEXT_CHARS = 30000;
const MAX_ID_CHARS = 400;
const MAX_NAME_CHARS = 300;
const PAGE_ID_RE = /^[A-Za-z0-9_{}\-=+!]{1,400}$/;

function isValidPageId(id) {
  if (typeof id !== 'string') return false;
  if (!id || id.length > MAX_ID_CHARS) return false;
  return PAGE_ID_RE.test(id);
}

function cleanText(s, max) {
  let t = String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');
  t = t.replace(/\s+/g, ' ').trim();
  if (max && t.length > max) t = t.slice(0, max - 1) + '…';
  return t;
}

function cleanId(s) {
  if (typeof s !== 'string') return '';
  const t = s.trim();
  if (!t || t.length > MAX_ID_CHARS) return '';
  if (!PAGE_ID_RE.test(t)) return '';
  return t;
}

function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, function (m, body) {
    const lower = body.toLowerCase();
    if (lower === 'nbsp') return ' ';
    if (lower === 'amp') return '&';
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'quot') return '"';
    if (lower === 'apos') return "'";
    if (lower === 'mdash') return '—';
    if (lower === 'ndash') return '–';
    if (lower === 'hellip') return '…';
    if (lower === 'copy') return '©';
    if (lower === 'reg') return '®';
    if (lower === 'trade') return '™';
    if (lower.charAt(0) === '#') {
      const code = lower.charAt(1) === 'x' ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
      if (isFinite(code) && code > 0 && code <= 0x10ffff) {
        try { return String.fromCodePoint(code); } catch (e) { return ''; }
      }
    }
    return m;
  });
}

/*
 * Convert OneNote page HTML into safe plain text.
 * Never returns HTML: scripts/styles/iframes/objects/svg/events/remote images are
 * removed; images become "[图片]"; entities decoded; stray "<"/">" removed.
 * Output is capped to maxTextChars (default 30000).
 */
function sanitizeOneNoteHtml(html, opts) {
  const o = opts || {};
  const maxHtml = typeof o.maxHtml === 'number' ? o.maxHtml : MAX_HTML_CHARS;
  const maxText = typeof o.maxText === 'number' ? o.maxText : MAX_TEXT_CHARS;
  let raw = String(html == null ? '' : html);
  const rawLength = raw.length;
  let truncated = false;
  if (raw.length > maxHtml) { raw = raw.slice(0, maxHtml); truncated = true; }

  // title from <head> before removing head
  let title = '';
  const tm = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(raw);
  if (tm) {
    title = decodeEntities(tm[1].replace(/<[^>]*>/g, ' ')).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
    if (title.length > MAX_NAME_CHARS) title = title.slice(0, MAX_NAME_CHARS - 1) + '…';
  }

  let s = raw;
  // comments / CDATA
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, ' ');
  // dangerous blocks (paired and unclosed)
  const blockTags = ['script', 'style', 'noscript', 'iframe', 'object', 'embed', 'svg', 'template', 'canvas', 'form', 'head'];
  blockTags.forEach(function (tag) {
    const paired = new RegExp('<' + tag + '\\b[^>]*>[\\s\\S]*?<\\/' + tag + '\\s*>', 'gi');
    s = s.replace(paired, ' ');
    const unclosed = new RegExp('<' + tag + '\\b[^>]*>[\\s\\S]*$', 'gi');
    s = s.replace(unclosed, ' ');
    const stray = new RegExp('<\\/?' + tag + '\\b[^>]*>', 'gi');
    s = s.replace(stray, ' ');
  });
  // images -> placeholder (never keep src / remote URLs / event handlers)
  s = s.replace(/<img\b[^>]*>/gi, ' [图片] ');
  // structural line breaks
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<hr\b[^>]*>/gi, '\n---\n');
  s = s.replace(/<li\b[^>]*>/gi, '\n• ');
  s = s.replace(/<(td|th)\b[^>]*>/gi, ' ');
  s = s.replace(/<\/(p|div|li|tr|h[1-6]|section|article|blockquote|pre|table|ul|ol|dl|dt|dd|figure|figcaption)\s*>/gi, '\n');
  // remaining tags (start/end/self-closing/declarations)
  s = s.replace(/<\/?[a-zA-Z][^>]*>/g, ' ');
  s = s.replace(/<![^>]*>/g, ' ');
  // decode entities, then make sure no angle brackets survive (encoded tags too)
  s = decodeEntities(s);
  s = s.replace(/[<>]/g, '');
  // normalize whitespace
  s = s.replace(/\r\n?/g, '\n');
  s = s.replace(/\u00a0/g, ' ');
  s = s.replace(/[ \t]+/g, ' ');
  s = s.split('\n').map(function (line) { return line.replace(/^ +| +$/g, ''); }).join('\n');
  s = s.replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
  if (s.length > maxText) { s = s.slice(0, maxText - 1).trimEnd() + '…'; truncated = true; }

  return { text: s, title: title, truncated: truncated, rawLength: rawLength };
}

function normalizeHierarchy(raw, opts) {
  const o = opts || {};
  const maxNotebooks = typeof o.maxNotebooks === 'number' ? o.maxNotebooks : MAX_NOTEBOOKS;
  const maxSections = typeof o.maxSections === 'number' ? o.maxSections : MAX_SECTIONS;
  const maxPages = typeof o.maxPages === 'number' ? o.maxPages : MAX_PAGES;
  function asArray(v) {
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') return [v];
    return [];
  }
  const src = asArray(Array.isArray(raw) ? raw : (raw ? raw.notebooks : []));
  const out = { notebooks: [], pageCount: 0, truncated: false, filteredRecycleCount: 0 };
  let sectionCount = 0;

  for (let i = 0; i < src.length; i += 1) {
    if (out.notebooks.length >= maxNotebooks) { out.truncated = true; break; }
    const nb = src[i];
    if (!nb || typeof nb !== 'object') continue;
    if (nb.isRecycleBin === true) { out.filteredRecycleCount += 1; continue; }
    const nbId = cleanId(nb.id);
    if (!nbId) continue;
    const nbOut = {
      id: nbId,
      name: cleanText(nb.name, MAX_NAME_CHARS) || '未命名笔记本',
      sections: []
    };
    const secs = asArray(nb.sections);
    for (let j = 0; j < secs.length; j += 1) {
      if (sectionCount >= maxSections) { out.truncated = true; break; }
      const sec = secs[j];
      if (!sec || typeof sec !== 'object') continue;
      if (sec.isRecycleBin === true) { out.filteredRecycleCount += 1; continue; }
      const secId = cleanId(sec.id);
      if (!secId) continue;
      const secOut = {
        id: secId,
        name: cleanText(sec.name, MAX_NAME_CHARS) || '未命名分区',
        pages: []
      };
      sectionCount += 1;
      const pages = asArray(sec.pages);
      for (let k = 0; k < pages.length; k += 1) {
        if (out.pageCount >= maxPages) { out.truncated = true; break; }
        const pg = pages[k];
        if (!pg || typeof pg !== 'object') continue;
        if (pg.isRecycleBin === true) { out.filteredRecycleCount += 1; continue; }
        const pgId = cleanId(pg.id);
        if (!pgId) continue;
        let level = Number(pg.pageLevel);
        if (!isFinite(level)) level = 1;
        level = Math.max(1, Math.min(6, Math.floor(level)));
        const pageOut = {
          id: pgId,
          title: cleanText(pg.title, MAX_NAME_CHARS) || '（无标题页面）',
          pageLevel: level
        };
        if (typeof pg.lastModified === 'string' && pg.lastModified) pageOut.lastModified = cleanText(pg.lastModified, 64);
        secOut.pages.push(pageOut);
        out.pageCount += 1;
      }
      if (out.pageCount >= maxPages) out.truncated = true;
      nbOut.sections.push(secOut);
    }
    out.notebooks.push(nbOut);
  }
  return out;
}

function parseJsonOutput(stdout) {
  const s = String(stdout == null ? '' : stdout).replace(/^\uFEFF/, '').trim();
  if (!s) return null;
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(s.slice(start, end + 1)); } catch (e) { /* try per-line */ }
  }
  const lines = s.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean).reverse();
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].charAt(0) === '{' && lines[i].charAt(lines[i].length - 1) === '}') {
      try { return JSON.parse(lines[i]); } catch (e) { /* next */ }
    }
  }
  return null;
}

function runPowerShell(scriptPath, powershellPath, action, pageId, timeoutMs, maxStdout) {
  return new Promise(function (resolve) {
    const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-Action', action];
    if (pageId) args.push('-PageId', pageId);
    const env = Object.assign({}, process.env, { V4_ONENOTE_PAGE_ID: pageId || '' });
    let settled = false;
    let timer = null;
    function done(r) {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(r);
    }
    let child;
    try {
      child = spawn(powershellPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: env });
    } catch (e) {
      done({ ok: false, error: 'spawn-failed', message: e.message, stdout: '', stderr: '' });
      return;
    }
    const out = [];
    const err = [];
    let outLen = 0;
    let errLen = 0;
    let tooBig = false;
    child.stdout.on('data', function (c) {
      outLen += c.length;
      if (outLen > maxStdout) { tooBig = true; try { child.kill(); } catch (e) { /* ignore */ } return; }
      out.push(c);
    });
    child.stderr.on('data', function (c) {
      if (errLen < 65536) { err.push(c); errLen += c.length; }
    });
    child.on('error', function (e) {
      done({ ok: false, error: e && e.code === 'ENOENT' ? 'powershell-unavailable' : 'spawn-error', message: e.message, stdout: '', stderr: '' });
    });
    child.on('close', function (code) {
      if (tooBig) { done({ ok: false, error: 'output-too-large', message: 'OneNote 连接器输出超过上限', stdout: '', stderr: '' }); return; }
      const stdout = Buffer.concat(out).toString('utf8');
      const stderr = Buffer.concat(err).toString('utf8');
      if (code === 0) { done({ ok: true, code: code, stdout: stdout, stderr: stderr }); return; }
      done({ ok: false, error: 'powershell-exit-' + code, code: code, stdout: stdout, stderr: stderr, message: stderr.trim().slice(0, 400) || ('PowerShell 退出码 ' + code) });
    });
    timer = setTimeout(function () {
      try { child.kill(); } catch (e) { /* ignore */ }
      done({ ok: false, error: 'timeout', timedOut: true, message: 'OneNote 连接器超时（' + timeoutMs + 'ms）', stdout: '', stderr: '' });
    }, timeoutMs);
    if (timer.unref) timer.unref();
  });
}

function createConnector(opts) {
  const o = opts || {};
  const scriptPath = o.scriptPath || PS1_PATH;
  const powershellPath = o.powershellPath || 'powershell.exe';
  const timeoutMs = typeof o.timeoutMs === 'number' && o.timeoutMs > 0 ? o.timeoutMs : DEFAULT_TIMEOUT_MS;
  const maxStdout = typeof o.maxStdout === 'number' && o.maxStdout > 0 ? o.maxStdout : 4 * 1024 * 1024;
  const runner = typeof o.runner === 'function'
    ? o.runner
    : function (action, pageId, timeout) { return runPowerShell(scriptPath, powershellPath, action, pageId, timeout, maxStdout); };

  async function invoke(action, pageId) {
    let r;
    try {
      r = await runner(action, pageId || '', timeoutMs);
    } catch (e) {
      return { transport: { ok: false, error: 'runner-error', message: e.message } };
    }
    if (!r || r.ok === false) {
      return { transport: r || { ok: false, error: 'runner-failed', message: 'OneNote 连接器调用失败' } };
    }
    const parsed = parseJsonOutput(r.stdout);
    if (!parsed || typeof parsed !== 'object') {
      return { transport: { ok: false, error: 'invalid-output', message: 'OneNote 连接器返回了无法解析的输出' } };
    }
    return { parsed: parsed };
  }

  function transportReason(t) {
    if (t.timedOut) return 'timeout';
    return t.error || 'connector-failed';
  }

  return {
    kind: 'powershell',
    scriptPath: scriptPath,
    timeoutMs: timeoutMs,
    async status() {
      const res = await invoke('status');
      if (res.transport) {
        return { available: false, reason: transportReason(res.transport), message: res.transport.message || 'OneNote 连接器不可用' };
      }
      const p = res.parsed;
      if (p.available === false || p.ok === false) {
        return { available: false, reason: p.reason || 'unavailable', message: p.message || '' };
      }
      const out = { available: true };
      if (typeof p.version === 'string' && p.version) out.version = cleanText(p.version, 40);
      return out;
    },
    async hierarchy() {
      const res = await invoke('hierarchy');
      if (res.transport) {
        return { available: false, ok: false, reason: transportReason(res.transport), message: res.transport.message || 'OneNote 连接器不可用' };
      }
      const p = res.parsed;
      if (p.available === false) return { available: false, ok: false, reason: p.reason || 'unavailable', message: p.message || '' };
      if (p.ok === false) return { available: true, ok: false, error: p.error || 'hierarchy-failed', message: p.message || '读取 OneNote 目录失败' };
      const norm = normalizeHierarchy(p);
      return {
        available: true, ok: true, notebooks: norm.notebooks, pageCount: norm.pageCount,
        truncated: norm.truncated, filteredRecycleCount: norm.filteredRecycleCount
      };
    },
    async page(pageId) {
      if (!isValidPageId(pageId)) return { available: true, ok: false, error: 'invalid-page-id', message: 'pageId 非法或缺失' };
      const res = await invoke('page', pageId);
      if (res.transport) {
        return { available: false, ok: false, reason: transportReason(res.transport), message: res.transport.message || 'OneNote 连接器不可用' };
      }
      const p = res.parsed;
      if (p.available === false) return { available: false, ok: false, reason: p.reason || 'unavailable', message: p.message || '' };
      if (p.ok === false) return { available: true, ok: false, error: p.error || 'page-failed', message: p.message || '读取 OneNote 页面失败' };
      const san = sanitizeOneNoteHtml(typeof p.html === 'string' ? p.html : '');
      return {
        available: true, ok: true, pageId: pageId, title: san.title, text: san.text,
        contentFormat: 'plain', truncated: san.truncated, rawLength: san.rawLength
      };
    },
    async open(pageId) {
      if (!isValidPageId(pageId)) return { available: true, ok: false, error: 'invalid-page-id', message: 'pageId 非法或缺失' };
      const res = await invoke('open', pageId);
      if (res.transport) {
        return { available: false, ok: false, reason: transportReason(res.transport), message: res.transport.message || 'OneNote 连接器不可用' };
      }
      const p = res.parsed;
      if (p.available === false) return { available: false, ok: false, reason: p.reason || 'unavailable', message: p.message || '' };
      if (p.ok === false) return { available: true, ok: false, error: p.error || 'open-failed', message: p.message || '无法在 OneNote 中打开页面' };
      return { available: true, ok: true, opened: true, pageId: pageId };
    }
  };
}

/* Deterministic mock connector for tests / smoke (never touches COM). */
function createMockConnector(fixture) {
  const f = fixture && typeof fixture === 'object' ? fixture : {};
  const pages = f.pages && typeof f.pages === 'object' ? f.pages : {};
  const calls = [];
  const unavailable = function () {
    return { available: false, reason: f.reason || 'mock-unavailable', message: f.message || 'mock OneNote 不可用' };
  };
  async function delay() {
    if (typeof f.delayMs === 'number' && f.delayMs > 0) await new Promise(function (r) { setTimeout(r, f.delayMs); });
  }
  return {
    kind: 'mock',
    calls: calls,
    async status() {
      calls.push({ action: 'status' });
      await delay();
      if (f.available === false) return unavailable();
      if (f.failStatus) return { available: false, reason: 'mock-fail-status', message: 'mock status failure' };
      return { available: true, version: f.version || 'mock-16.0' };
    },
    async hierarchy() {
      calls.push({ action: 'hierarchy' });
      await delay();
      if (f.available === false) return Object.assign({ ok: false }, unavailable());
      if (f.failHierarchy) return { available: true, ok: false, error: 'mock-failure', message: 'mock hierarchy failure' };
      const norm = normalizeHierarchy(f);
      return {
        available: true, ok: true, notebooks: norm.notebooks, pageCount: norm.pageCount,
        truncated: norm.truncated, filteredRecycleCount: norm.filteredRecycleCount
      };
    },
    async page(pageId) {
      calls.push({ action: 'page', pageId: pageId });
      await delay();
      if (!isValidPageId(pageId)) return { available: true, ok: false, error: 'invalid-page-id', message: 'pageId 非法或缺失' };
      if (f.available === false) return Object.assign({ ok: false }, unavailable());
      if (f.failPage) return { available: true, ok: false, error: 'mock-failure', message: 'mock page failure' };
      const entry = Object.prototype.hasOwnProperty.call(pages, pageId) ? pages[pageId] : null;
      if (entry === null || entry === undefined) return { available: true, ok: false, error: 'page-not-found', message: 'mock 页面不存在：' + pageId };
      const html = typeof entry === 'string' ? entry : (typeof entry.html === 'string' ? entry.html : '');
      const san = sanitizeOneNoteHtml(html);
      const title = entry && typeof entry === 'object' && typeof entry.title === 'string' ? entry.title : san.title;
      return {
        available: true, ok: true, pageId: pageId, title: title, text: san.text,
        contentFormat: 'plain', truncated: san.truncated, rawLength: san.rawLength
      };
    },
    async open(pageId) {
      calls.push({ action: 'open', pageId: pageId });
      await delay();
      if (!isValidPageId(pageId)) return { available: true, ok: false, error: 'invalid-page-id', message: 'pageId 非法或缺失' };
      if (f.available === false) return Object.assign({ ok: false }, unavailable());
      if (f.failOpen) return { available: true, ok: false, error: 'mock-open-failed', message: 'mock open failure' };
      return { available: true, ok: true, opened: true, pageId: pageId };
    }
  };
}

module.exports = {
  VERSION: VERSION,
  PS1_PATH: PS1_PATH,
  DEFAULT_TIMEOUT_MS: DEFAULT_TIMEOUT_MS,
  MAX_NOTEBOOKS: MAX_NOTEBOOKS,
  MAX_SECTIONS: MAX_SECTIONS,
  MAX_PAGES: MAX_PAGES,
  MAX_TEXT_CHARS: MAX_TEXT_CHARS,
  MAX_HTML_CHARS: MAX_HTML_CHARS,
  isValidPageId: isValidPageId,
  sanitizeOneNoteHtml: sanitizeOneNoteHtml,
  normalizeHierarchy: normalizeHierarchy,
  parseJsonOutput: parseJsonOutput,
  createConnector: createConnector,
  createMockConnector: createMockConnector
};
