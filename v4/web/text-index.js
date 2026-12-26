/*
 * Knowledge Space v4 · Phase 5B — local text index / content search pure helpers.
 * No DOM, no network, no regex/eval on user input. Used by the browser app and
 * by server.js (index validation) via UMD-style export.
 *
 * Index format (cache only, never part of knowledge.json):
 * {
 *   format: 'ks-text-index', version: 1, updatedAt: 1234567890,
 *   resources: {
 *     '<resourceId>': {
 *       kind: 'pdf' | 'txt' | 'markdown', title: '...', hash: '...' | null,
 *       size: number | null, mtime: number | null, indexedAt: number,
 *       status: 'ok' | 'partial' | 'error' | 'missing' | 'unsupported',
 *       pages: [ { page: 1, text: '...' } ],
 *       chars: number, pageCount: number, truncated: boolean,
 *       error: string | null, errorCode: string | null
 *     }
 *   }
 * }
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.V4TextIndex = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var FORMAT = 'ks-text-index';
  var VERSION = 1;
  var INDEXABLE_KINDS = ['pdf', 'txt', 'markdown'];
  var STATUSES = ['ok', 'partial', 'error', 'missing', 'unsupported'];
  var MAX_PAGES = 500;
  var MAX_PAGE_CHARS = 120000;
  var MAX_TOTAL_CHARS = 2000000;
  var MAX_RESOURCES = 2000;
  var MAX_TITLE_CHARS = 500;
  var MAX_ERROR_CHARS = 500;
  var MAX_QUERY_CHARS = 200;
  var MAX_TERMS = 8;
  var MAX_RESULTS = 50;
  var SNIPPET_RADIUS = 64;

  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function isFiniteNum(v) { return typeof v === 'number' && isFinite(v); }

  function isValidId(id) {
    return typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id);
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeText(s) {
    var t = String(s == null ? '' : s);
    if (t.charCodeAt(0) === 0xFEFF) t = t.slice(1);
    t = t.replace(/\r\n?/g, '\n');
    t = t.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
    t = t.replace(/[ \t]+\n/g, '\n');
    t = t.replace(/[ \t]{2,}/g, ' ');
    t = t.replace(/\n{3,}/g, '\n\n');
    return t.trim();
  }

  /* Readable text from Markdown: drop markers/HTML, keep prose, links -> text, images -> alt. */
  function stripMarkdown(md) {
    var t = String(md == null ? '' : md).replace(/\r\n?/g, '\n');
    if (t.charCodeAt(0) === 0xFEFF) t = t.slice(1);
    t = t.replace(/^---\n[\s\S]*?\n---\n/, '');
    t = t.replace(/```[^\n]*\n([\s\S]*?)```/g, function (m, code) { return code; });
    t = t.replace(/`([^`\n]+)`/g, '$1');
    t = t.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
    t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    t = t.replace(/<[^>]*>/g, ' ');
    t = t.replace(/^\s{0,3}#{1,6}\s+/gm, '');
    t = t.replace(/^\s{0,3}>\s?/gm, '');
    t = t.replace(/^\s{0,3}([-*+]|\d+\.)\s+/gm, '');
    t = t.replace(/^\s*([-*_])\1{2,}\s*$/gm, '');
    t = t.replace(/(\*\*|__)(.*?)\1/g, '$2');
    t = t.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1$2');
    t = t.replace(/(^|[^_])_([^_\n]+)_(?!_)/g, '$1$2');
    t = t.replace(/~~([^~\n]+)~~/g, '$1');
    return normalizeText(t);
  }

  function createEmptyIndex(now) {
    return { format: FORMAT, version: VERSION, updatedAt: isFiniteNum(now) ? now : 0, resources: {} };
  }

  function cloneJson(v) { return JSON.parse(JSON.stringify(v)); }

  function sanitizeEntry(id, raw, errors, label) {
    var where = label || ('resources.' + id);
    if (!isValidId(id)) { errors.push(where + ': invalid resource id'); return null; }
    if (!isObj(raw)) { errors.push(where + ': entry must be an object'); return null; }
    if (INDEXABLE_KINDS.indexOf(raw.kind) < 0) { errors.push(where + ': invalid kind'); return null; }
    if (STATUSES.indexOf(raw.status) < 0) { errors.push(where + ': invalid status'); return null; }
    var title = typeof raw.title === 'string' ? raw.title.slice(0, MAX_TITLE_CHARS) : '';
    var hash = typeof raw.hash === 'string' ? raw.hash.slice(0, 200) : null;
    var size = isFiniteNum(raw.size) && raw.size >= 0 ? raw.size : null;
    var mtime = isFiniteNum(raw.mtime) ? raw.mtime : null;
    var indexedAt = isFiniteNum(raw.indexedAt) ? raw.indexedAt : 0;
    var error = raw.error == null ? null : String(raw.error).slice(0, MAX_ERROR_CHARS);
    var errorCode = typeof raw.errorCode === 'string' ? raw.errorCode.slice(0, 80) : null;
    var rawPages = raw.pages;
    if (rawPages === undefined || rawPages === null) rawPages = [];
    if (!Array.isArray(rawPages)) { errors.push(where + ': pages must be an array'); return null; }
    if (rawPages.length > MAX_PAGES) { errors.push(where + ': too many pages (' + rawPages.length + ' > ' + MAX_PAGES + ')'); return null; }
    var pages = [];
    var total = 0;
    for (var i = 0; i < rawPages.length; i += 1) {
      var p = rawPages[i];
      if (!isObj(p)) { errors.push(where + '.pages[' + i + ']: must be an object'); return null; }
      if (!isFiniteNum(p.page) || p.page < 1 || Math.floor(p.page) !== p.page) { errors.push(where + '.pages[' + i + ']: invalid page number'); return null; }
      if (typeof p.text !== 'string') { errors.push(where + '.pages[' + i + ']: text must be a string'); return null; }
      if (p.text.length > MAX_PAGE_CHARS) { errors.push(where + '.pages[' + i + ']: text too long'); return null; }
      total += p.text.length;
      if (total > MAX_TOTAL_CHARS) { errors.push(where + ': total text too long'); return null; }
      pages.push({ page: p.page, text: p.text });
    }
    var truncated = !!raw.truncated;
    var chars = isFiniteNum(raw.chars) && raw.chars >= 0 ? Math.floor(raw.chars) : total;
    if (chars > MAX_TOTAL_CHARS) { errors.push(where + ': chars out of range'); return null; }
    return {
      kind: raw.kind,
      title: title,
      hash: hash,
      size: size,
      mtime: mtime,
      indexedAt: indexedAt,
      status: raw.status,
      pages: pages,
      chars: chars,
      pageCount: pages.length,
      truncated: truncated,
      error: error,
      errorCode: errorCode
    };
  }

  /*
   * Strict validation + sanitisation. Returns { ok, errors, doc } where doc is a
   * clean clone containing only known fields. Unknown extra fields are dropped.
   */
  function validateIndex(doc) {
    var errors = [];
    if (!isObj(doc)) return { ok: false, errors: ['index must be an object'], doc: null };
    if (doc.format !== FORMAT) errors.push('format must be "' + FORMAT + '"');
    if (doc.version !== VERSION) errors.push('unsupported version (expected ' + VERSION + ')');
    if (doc.updatedAt !== undefined && !isFiniteNum(doc.updatedAt)) errors.push('updatedAt must be a number');
    if (!isObj(doc.resources)) errors.push('resources must be an object');
    if (errors.length) return { ok: false, errors: errors, doc: null };
    var ids = Object.keys(doc.resources);
    if (ids.length > MAX_RESOURCES) return { ok: false, errors: ['too many resources (' + ids.length + ' > ' + MAX_RESOURCES + ')'], doc: null };
    var out = { format: FORMAT, version: VERSION, updatedAt: isFiniteNum(doc.updatedAt) ? doc.updatedAt : 0, resources: {} };
    for (var i = 0; i < ids.length; i += 1) {
      var id = ids[i];
      var entry = sanitizeEntry(id, doc.resources[id], errors);
      if (entry) out.resources[id] = entry;
      if (errors.length > 20) break;
    }
    if (errors.length) return { ok: false, errors: errors.slice(0, 20), doc: null };
    return { ok: true, errors: [], doc: out };
  }

  function capPages(pages, opts) {
    var o = opts || {};
    var maxPages = isFiniteNum(o.maxPages) ? o.maxPages : MAX_PAGES;
    var maxPageChars = isFiniteNum(o.maxPageChars) ? o.maxPageChars : MAX_PAGE_CHARS;
    var maxTotalChars = isFiniteNum(o.maxTotalChars) ? o.maxTotalChars : MAX_TOTAL_CHARS;
    var out = [];
    var total = 0;
    var truncated = false;
    var src = Array.isArray(pages) ? pages : [];
    if (src.length > maxPages) truncated = true;
    for (var i = 0; i < src.length && out.length < maxPages; i += 1) {
      var p = src[i] || {};
      var text = normalizeText(p.text);
      if (text.length > maxPageChars) { text = text.slice(0, maxPageChars); truncated = true; }
      if (total + text.length > maxTotalChars) {
        var room = maxTotalChars - total;
        if (room > 0) { text = text.slice(0, room); }
        else text = '';
        truncated = true;
      }
      total += text.length;
      out.push({ page: isFiniteNum(p.page) && p.page >= 1 ? Math.floor(p.page) : (out.length + 1), text: text });
      if (truncated && total >= maxTotalChars) break;
    }
    return { pages: out, truncated: truncated, chars: total };
  }

  /*
   * Build a normalised index entry.
   * opts: { resourceId, kind, title, pages|text, size, mtime, hash, status,
   *         error, errorCode, truncated, now, maxPages, maxPageChars, maxTotalChars }
   */
  function createEntry(opts) {
    var o = opts || {};
    var kind = o.kind;
    var status = STATUSES.indexOf(o.status) >= 0 ? o.status : (o.error ? 'error' : 'ok');
    var pagesInput;
    if (Array.isArray(o.pages)) pagesInput = o.pages;
    else if (status === 'missing' || status === 'unsupported' || status === 'error') pagesInput = [];
    else pagesInput = [{ page: 1, text: o.text == null ? '' : o.text }];
    var capped = capPages(pagesInput, o);
    if (capped.truncated && (status === 'ok')) status = 'partial';
    if (o.error && status === 'ok') status = 'error';
    return {
      kind: kind,
      title: String(o.title == null ? '' : o.title).slice(0, MAX_TITLE_CHARS),
      hash: typeof o.hash === 'string' ? o.hash.slice(0, 200) : null,
      size: isFiniteNum(o.size) && o.size >= 0 ? o.size : null,
      mtime: isFiniteNum(o.mtime) ? o.mtime : null,
      indexedAt: isFiniteNum(o.now) ? o.now : Date.now(),
      status: status,
      pages: capped.pages,
      chars: capped.chars,
      pageCount: capped.pages.length,
      truncated: !!capped.truncated,
      error: o.error == null ? null : String(o.error).slice(0, MAX_ERROR_CHARS),
      errorCode: typeof o.errorCode === 'string' ? o.errorCode.slice(0, 80) : null
    };
  }

  function setEntry(index, resourceId, entry, now) {
    var base = index && isObj(index.resources) ? cloneJson(index) : createEmptyIndex();
    base.resources[resourceId] = entry;
    base.updatedAt = isFiniteNum(now) ? now : Date.now();
    return base;
  }

  function removeEntry(index, resourceId, now) {
    var base = index && isObj(index.resources) ? cloneJson(index) : createEmptyIndex();
    delete base.resources[resourceId];
    base.updatedAt = isFiniteNum(now) ? now : Date.now();
    return base;
  }

  /* Remove entries whose resource no longer exists in saved knowledge. */
  function pruneResources(index, resourceIds, now) {
    var base = index && isObj(index.resources) ? cloneJson(index) : createEmptyIndex();
    var keep = {};
    (resourceIds || []).forEach(function (id) { keep[id] = true; });
    var removed = [];
    Object.keys(base.resources).forEach(function (id) {
      if (!keep[id]) { delete base.resources[id]; removed.push(id); }
    });
    if (removed.length) base.updatedAt = isFiniteNum(now) ? now : Date.now();
    return { index: base, removed: removed };
  }

  /*
   * Staleness: compares saved file stat (size/mtime) and kind with the indexed entry.
   * stat = { exists, size, mtime } from /api/resources/status.
   */
  function isEntryStale(entry, resource, stat) {
    if (!entry) return { stale: true, reason: 'not-indexed' };
    if (resource && entry.kind !== resource.kind) return { stale: true, reason: 'kind-changed' };
    if (!stat) return { stale: false, reason: 'no-stat' };
    if (stat.exists === false) {
      if (entry.status === 'missing') return { stale: false, reason: 'still-missing' };
      return { stale: true, reason: 'file-missing' };
    }
    if (entry.status === 'missing') return { stale: true, reason: 'file-restored' };
    if (entry.status === 'error' || entry.status === 'unsupported') {
      if (entry.size === stat.size && entry.mtime === stat.mtime) return { stale: false, reason: 'unchanged-error' };
      return { stale: true, reason: 'file-changed' };
    }
    if (entry.size !== stat.size || entry.mtime !== stat.mtime) return { stale: true, reason: 'file-changed' };
    return { stale: false, reason: 'unchanged' };
  }

  function parseQuery(q) {
    var raw = String(q == null ? '' : q);
    raw = raw.replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
    if (!raw) return { valid: false, reason: 'empty', raw: '', terms: [] };
    if (raw.length > MAX_QUERY_CHARS) return { valid: false, reason: 'query-too-long', raw: raw.slice(0, MAX_QUERY_CHARS), terms: [] };
    var parts = raw.split(/\s+/);
    var terms = [];
    var seen = {};
    for (var i = 0; i < parts.length; i += 1) {
      var t = parts[i];
      if (!t) continue;
      var low = t.toLowerCase();
      if (seen[low]) continue;
      seen[low] = true;
      terms.push(low);
      if (terms.length >= MAX_TERMS) break;
    }
    if (!terms.length) return { valid: false, reason: 'empty', raw: raw, terms: [] };
    return { valid: true, reason: null, raw: raw, terms: terms };
  }

  /* Literal, case-insensitive substring ranges for all terms; merged and sorted. */
  function findMatches(text, terms) {
    var src = String(text == null ? '' : text);
    var lower = src.toLowerCase();
    var ranges = [];
    for (var i = 0; i < terms.length; i += 1) {
      var t = terms[i];
      if (!t) continue;
      var from = 0;
      var count = 0;
      while (count < 100) {
        var idx = lower.indexOf(t, from);
        if (idx < 0) break;
        ranges.push({ start: idx, end: idx + t.length });
        from = idx + Math.max(1, t.length);
        count += 1;
      }
    }
    ranges.sort(function (a, b) { return a.start - b.start || b.end - a.end; });
    var merged = [];
    ranges.forEach(function (r) {
      var last = merged[merged.length - 1];
      if (last && r.start <= last.end) {
        if (r.end > last.end) last.end = r.end;
      } else {
        merged.push({ start: r.start, end: r.end });
      }
    });
    return merged;
  }

  function makeSnippet(text, terms, radius) {
    var src = String(text == null ? '' : text);
    var lower = src.toLowerCase();
    var pos = -1;
    var hitLen = 0;
    for (var i = 0; i < terms.length; i += 1) {
      var idx = lower.indexOf(terms[i]);
      if (idx >= 0 && (pos < 0 || idx < pos)) { pos = idx; hitLen = terms[i].length; }
    }
    if (pos < 0) {
      var plain = src.replace(/\s+/g, ' ').trim().slice(0, radius * 2);
      return { text: plain, ranges: [], prefix: false, suffix: src.length > plain.length };
    }
    var rad = isFiniteNum(radius) ? radius : SNIPPET_RADIUS;
    var start = Math.max(0, pos - rad);
    var end = Math.min(src.length, pos + Math.max(hitLen, 1) + rad);
    var slice = src.slice(start, end).replace(/\s+/g, ' ').trim();
    return {
      text: slice,
      ranges: findMatches(slice, terms),
      prefix: start > 0,
      suffix: end < src.length
    };
  }

  function renderSnippetHtml(snippet, terms) {
    var text = snippet && typeof snippet === 'object' ? snippet.text : String(snippet == null ? '' : snippet);
    var ranges = snippet && typeof snippet === 'object' && Array.isArray(snippet.ranges)
      ? snippet.ranges
      : findMatches(text, terms || []);
    var out = '';
    var cursor = 0;
    for (var i = 0; i < ranges.length; i += 1) {
      var r = ranges[i];
      if (r.start < cursor || r.start >= text.length) continue;
      out += escapeHtml(text.slice(cursor, r.start));
      out += '<mark>' + escapeHtml(text.slice(r.start, Math.min(r.end, text.length))) + '</mark>';
      cursor = Math.min(r.end, text.length);
    }
    out += escapeHtml(text.slice(cursor));
    return out;
  }

  function entryHasAllTerms(entry, terms) {
    if (!entry || !Array.isArray(entry.pages) || !entry.pages.length) return false;
    if (entry.status === 'missing' || entry.status === 'unsupported' || entry.status === 'error') return false;
    for (var i = 0; i < terms.length; i += 1) {
      var found = false;
      for (var p = 0; p < entry.pages.length; p += 1) {
        var txt = entry.pages[p].text || '';
        if (txt.toLowerCase().indexOf(terms[i]) >= 0) { found = true; break; }
      }
      if (!found) return false;
    }
    return true;
  }

  /*
   * Search indexed content. All whitespace-separated terms must appear in the same
   * page (case-insensitive literal substring; Chinese works as substring).
   * Returns { hits, total, truncated, terms, query, reason }.
   */
  function searchIndex(index, resources, query, opts) {
    var o = opts || {};
    var parsed = parseQuery(query);
    if (!parsed.valid) return { hits: [], total: 0, truncated: false, terms: [], query: parsed.raw, reason: parsed.reason };
    if (!index || !isObj(index.resources)) return { hits: [], total: 0, truncated: false, terms: parsed.terms, query: parsed.raw, reason: 'no-index' };
    var limit = isFiniteNum(o.limit) ? Math.max(1, Math.min(200, Math.floor(o.limit))) : MAX_RESULTS;
    var resMap = {};
    if (Array.isArray(resources)) resources.forEach(function (r) { if (r && r.id) resMap[r.id] = r; });
    else if (isObj(resources)) resMap = resources;
    var hits = [];
    var total = 0;
    var ids = Object.keys(index.resources);
    for (var i = 0; i < ids.length; i += 1) {
      var id = ids[i];
      var entry = index.resources[id];
      var resource = resMap[id];
      if (!resource) continue;
      if (!entryHasAllTerms(entry, parsed.terms)) continue;
      var pages = entry.pages.slice().sort(function (a, b) { return a.page - b.page; });
      for (var p = 0; p < pages.length; p += 1) {
        var page = pages[p];
        var lower = (page.text || '').toLowerCase();
        var all = true;
        for (var t = 0; t < parsed.terms.length; t += 1) {
          if (lower.indexOf(parsed.terms[t]) < 0) { all = false; break; }
        }
        if (!all) continue;
        total += 1;
        if (hits.length >= limit) continue;
        var snip = makeSnippet(page.text, parsed.terms, o.snippetRadius);
        hits.push({
          resourceId: id,
          resourceTitle: resource.title || entry.title || id,
          resourceKind: resource.kind,
          entryKind: entry.kind,
          page: page.page,
          pageCount: entry.pageCount || pages.length,
          snippet: snip.text,
          ranges: snip.ranges,
          prefix: snip.prefix,
          suffix: snip.suffix,
          snippetHtml: renderSnippetHtml(snip, parsed.terms),
          titleHtml: escapeHtml(resource.title || entry.title || id),
          status: entry.status,
          truncated: !!entry.truncated
        });
      }
    }
    hits.sort(function (a, b) {
      var ta = String(a.resourceTitle).toLowerCase();
      var tb = String(b.resourceTitle).toLowerCase();
      if (ta < tb) return -1;
      if (ta > tb) return 1;
      if (a.resourceId < b.resourceId) return -1;
      if (a.resourceId > b.resourceId) return 1;
      return a.page - b.page;
    });
    return { hits: hits, total: total, truncated: total > hits.length, terms: parsed.terms, query: parsed.raw, reason: null };
  }

  function indexStats(index) {
    var stats = { resources: 0, ok: 0, partial: 0, error: 0, missing: 0, unsupported: 0, chars: 0, pages: 0, updatedAt: 0, sizeBytes: 0, kinds: { pdf: 0, txt: 0, markdown: 0 } };
    if (!index || !isObj(index.resources)) return stats;
    stats.updatedAt = isFiniteNum(index.updatedAt) ? index.updatedAt : 0;
    try { stats.sizeBytes = JSON.stringify(index).length; } catch (e) { stats.sizeBytes = 0; }
    Object.keys(index.resources).forEach(function (id) {
      var e = index.resources[id];
      if (!e) return;
      stats.resources += 1;
      if (stats[e.status] !== undefined) stats[e.status] += 1;
      if (stats.kinds[e.kind] !== undefined) stats.kinds[e.kind] += 1;
      stats.chars += isFiniteNum(e.chars) ? e.chars : 0;
      stats.pages += isFiniteNum(e.pageCount) ? e.pageCount : (Array.isArray(e.pages) ? e.pages.length : 0);
    });
    return stats;
  }

  /* Indexable resources that are not indexed or whose file changed. */
  function staleResources(index, resources, statuses) {
    var out = [];
    (resources || []).forEach(function (res) {
      if (!res || INDEXABLE_KINDS.indexOf(res.kind) < 0) return;
      var entry = index && index.resources ? index.resources[res.id] : null;
      var st = statuses ? statuses[res.id] : null;
      var chk = isEntryStale(entry, res, st);
      if (chk.stale) out.push({ resourceId: res.id, reason: chk.reason });
    });
    return out;
  }

  /* Thumbnail cache staleness: compares stored meta with current file stat + locator path. */
  function isThumbnailStale(meta, stat, locatorPath) {
    if (!meta || !isObj(meta)) return { stale: true, reason: 'no-meta' };
    if (!stat || stat.exists === false) return { stale: true, reason: 'file-missing' };
    if (meta.size !== stat.size || meta.mtime !== stat.mtime) return { stale: true, reason: 'file-changed' };
    if (locatorPath !== undefined && meta.locatorPath !== locatorPath) return { stale: true, reason: 'relocated' };
    return { stale: false, reason: 'fresh' };
  }

  function formatBytes(n) {
    if (!isFiniteNum(n) || n < 0) return '—';
    if (n < 1024) return Math.floor(n) + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(2) + ' MB';
  }

  return {
    FORMAT: FORMAT, VERSION: VERSION, INDEXABLE_KINDS: INDEXABLE_KINDS, STATUSES: STATUSES,
    MAX_PAGES: MAX_PAGES, MAX_PAGE_CHARS: MAX_PAGE_CHARS, MAX_TOTAL_CHARS: MAX_TOTAL_CHARS,
    MAX_RESOURCES: MAX_RESOURCES, MAX_QUERY_CHARS: MAX_QUERY_CHARS, MAX_TERMS: MAX_TERMS,
    MAX_RESULTS: MAX_RESULTS, SNIPPET_RADIUS: SNIPPET_RADIUS,
    isValidId: isValidId, escapeHtml: escapeHtml, normalizeText: normalizeText, stripMarkdown: stripMarkdown,
    createEmptyIndex: createEmptyIndex, validateIndex: validateIndex, createEntry: createEntry,
    setEntry: setEntry, removeEntry: removeEntry, pruneResources: pruneResources,
    isEntryStale: isEntryStale, parseQuery: parseQuery, findMatches: findMatches,
    makeSnippet: makeSnippet, renderSnippetHtml: renderSnippetHtml,
    searchIndex: searchIndex, indexStats: indexStats, staleResources: staleResources,
    isThumbnailStale: isThumbnailStale, formatBytes: formatBytes
  };
});
