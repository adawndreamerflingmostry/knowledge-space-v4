/*
 * Knowledge Space v4 · Phase 5B — offline PDF reader (local PDF.js legacy UMD).
 * - Loads /vendor/pdfjs/pdf.min.js + pdf.worker.min.js lazily (no CDN / no network).
 * - isEvalSupported:false; no annotation layer -> links/embedded actions never run.
 * - Renders one page at a time on a DPR-aware canvas with zoom / fit / jump / prev-next.
 * - Destroys document + worker on close. Pure browser module (no app state access).
 */
(function (root) {
  'use strict';

  var PDFJS_MAIN = '/vendor/pdfjs/pdf.min.js';
  var PDFJS_WORKER = '/vendor/pdfjs/pdf.worker.min.js';
  var CMAP_URL = '/vendor/pdfjs/cmaps/';
  var STD_FONTS_URL = '/vendor/pdfjs/standard_fonts/';
  var MAX_PAGES = 500;
  var MAX_BYTES = 100 * 1024 * 1024;
  var MAX_DPR = 2;
  var RENDER_TIMEOUT_MS = 20000;
  var THUMB_WIDTH = 220;
  var SIDEBAR_THUMB_LIMIT = 40;

  function $(id) { return document.getElementById(id); }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  var pdfjsPromise = null;
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (pdfjsPromise) return pdfjsPromise;
    pdfjsPromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = PDFJS_MAIN;
      s.async = true;
      s.onload = function () {
        var lib = window.pdfjsLib;
        if (!lib) { pdfjsPromise = null; reject(new Error('本地 PDF.js 未导出 pdfjsLib')); return; }
        try { lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; } catch (e) { /* ignore */ }
        resolve(lib);
      };
      s.onerror = function () { pdfjsPromise = null; reject(new Error('无法加载本地 PDF.js（' + PDFJS_MAIN + '）')); };
      document.head.appendChild(s);
    });
    return pdfjsPromise;
  }

  function createReader() {
    var state = {
      open: false,
      resourceId: null,
      title: '',
      page: 1,
      pageCount: 0,
      zoom: 1,
      zoomMode: 'fit-width',
      loading: false,
      rendering: false,
      rendered: false,
      error: null,
      errorCode: null,
      noTextLayer: false,
      thumbsOpen: false,
      pageThumbCount: 0,
      canvasWidth: 0,
      canvasHeight: 0,
      canvasPixels: 0,
      generation: 0
    };
    var doc = null;
    var loadingTask = null;
    var renderTask = null;
    var renderTimer = null;
    var pageCache = {};
    var thumbCache = {};
    var handlers = {};
    var resizeTimer = null;
    var sidebarToken = 0;
    var wired = false;

    function ui() {
      return {
        modal: $('pdfReaderModal'),
        title: $('pdfReaderTitle'),
        meta: $('pdfReaderMeta'),
        pageInput: $('pdfPageInput'),
        pageTotal: $('pdfPageTotal'),
        prev: $('pdfPrev'),
        next: $('pdfNext'),
        zoomOut: $('pdfZoomOut'),
        zoomIn: $('pdfZoomIn'),
        zoomLabel: $('pdfZoomLabel'),
        fitWidth: $('pdfFitWidth'),
        fitPage: $('pdfFitPage'),
        toggleThumbs: $('pdfToggleThumbs'),
        systemOpen: $('pdfSystemOpen'),
        status: $('pdfReaderStatus'),
        loading: $('pdfLoading'),
        loadingText: $('pdfLoadingText'),
        loadingCancel: $('pdfLoadingCancel'),
        error: $('pdfError'),
        errorTitle: $('pdfErrorTitle'),
        errorMessage: $('pdfErrorMessage'),
        errorRetry: $('pdfErrorRetry'),
        errorSystemOpen: $('pdfErrorSystemOpen'),
        errorRelocate: $('pdfErrorRelocate'),
        errorClose: $('pdfErrorClose'),
        notice: $('pdfNotice'),
        canvasWrap: $('pdfCanvasWrap'),
        canvas: $('pdfCanvas'),
        thumbSide: $('pdfThumbSide'),
        thumbList: $('pdfThumbList')
      };
    }

    function updateToolbar() {
      var u = ui();
      if (!u.modal) return;
      u.pageInput.value = state.page || 1;
      u.pageInput.max = String(Math.max(1, state.pageCount));
      u.pageTotal.textContent = state.pageCount ? String(state.pageCount) : '–';
      u.prev.disabled = state.loading || !state.pageCount || state.page <= 1;
      u.next.disabled = state.loading || !state.pageCount || state.page >= state.pageCount;
      u.pageInput.disabled = state.loading || !state.pageCount;
      u.zoomOut.disabled = state.loading || !state.pageCount;
      u.zoomIn.disabled = state.loading || !state.pageCount;
      u.fitWidth.disabled = state.loading || !state.pageCount;
      u.fitPage.disabled = state.loading || !state.pageCount;
      u.fitWidth.classList.toggle('active', state.zoomMode === 'fit-width');
      u.fitPage.classList.toggle('active', state.zoomMode === 'fit-page');
      u.toggleThumbs.classList.toggle('active', state.thumbsOpen);
      u.toggleThumbs.disabled = !state.pageCount;
      u.zoomLabel.textContent = Math.round(state.zoom * 100) + '%';
      u.status.textContent = state.loading ? '加载中…' : (state.rendering ? '渲染中…' : (state.pageCount ? ('第 ' + state.page + ' / ' + state.pageCount + ' 页 · 本地 PDF.js') : ''));
    }

    function setNotice(text) {
      var u = ui();
      if (!u.notice) return;
      if (text) { u.notice.textContent = text; u.notice.hidden = false; } else { u.notice.textContent = ''; u.notice.hidden = true; }
    }

    function showLoading(text) {
      var u = ui();
      state.loading = true;
      u.loading.hidden = false;
      u.loadingText.textContent = text || '正在加载 PDF…';
      u.error.hidden = true;
      updateToolbar();
    }

    function hideLoading() {
      var u = ui();
      state.loading = false;
      u.loading.hidden = true;
      updateToolbar();
    }

    function showError(title, message, code, resourceId) {
      var u = ui();
      state.error = message;
      state.errorCode = code || 'error';
      state.loading = false;
      state.rendering = false;
      u.loading.hidden = true;
      u.error.hidden = false;
      u.errorTitle.textContent = title || '无法打开 PDF';
      u.errorMessage.textContent = message || '';
      u.errorRelocate.hidden = code !== 'missing';
      u.errorRetry.hidden = code === 'missing' || code === 'too-large' || code === 'too-many-pages' || code === 'password' || code === 'unsupported';
      u.canvasWrap.style.visibility = 'hidden';
      updateToolbar();
    }

    function hideError() {
      var u = ui();
      u.error.hidden = true;
      u.canvasWrap.style.visibility = 'visible';
    }

    function clearCanvas() {
      var u = ui();
      var c = u.canvas;
      if (!c) return;
      try {
        var ctx = c.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, c.width || 1, c.height || 1);
      } catch (e) { /* ignore */ }
      state.rendered = false;
      state.canvasWidth = 0;
      state.canvasHeight = 0;
      state.canvasPixels = 0;
    }

    function resetDoc() {
      if (renderTimer) { clearTimeout(renderTimer); renderTimer = null; }
      if (renderTask) { try { renderTask.cancel(); } catch (e) { /* ignore */ } renderTask = null; }
      if (doc) { try { doc.destroy(); } catch (e) { /* ignore */ } doc = null; }
      if (loadingTask) { try { loadingTask.destroy(); } catch (e) { /* ignore */ } loadingTask = null; }
      pageCache = {};
      thumbCache = {};
      sidebarToken += 1;
      state.pageCount = 0;
      state.page = 1;
      state.noTextLayer = false;
      state.rendered = false;
      state.error = null;
      state.errorCode = null;
      clearCanvas();
    }

    function getPage(n) {
      if (pageCache[n]) return Promise.resolve(pageCache[n]);
      return doc.getPage(n).then(function (p) { pageCache[n] = p; return p; });
    }

    function stageBox() {
      var u = ui();
      var w = u.canvasWrap ? u.canvasWrap.clientWidth : 0;
      var h = u.canvasWrap ? u.canvasWrap.clientHeight : 0;
      if (!w || !h) { w = Math.max(320, (window.innerWidth || 1200) - 120); h = Math.max(320, (window.innerHeight || 800) - 220); }
      return { w: Math.max(120, w - 24), h: Math.max(120, h - 24) };
    }

    function computeScale(vp1) {
      if (state.zoomMode === 'manual') return state.zoom;
      var box = stageBox();
      var fitW = box.w / vp1.width;
      if (state.zoomMode === 'fit-page') return Math.min(fitW, box.h / vp1.height);
      return fitW;
    }

    async function renderCurrent() {
      if (!doc) return;
      var myGen = state.generation;
      var u = ui();
      if (renderTask) { try { renderTask.cancel(); } catch (e) { /* ignore */ } renderTask = null; }
      if (renderTimer) { clearTimeout(renderTimer); renderTimer = null; }
      state.rendering = true;
      updateToolbar();
      try {
        var page = await getPage(state.page);
        if (myGen !== state.generation || !doc) return;
        var vp1 = page.getViewport({ scale: 1 });
        var scale = computeScale(vp1);
        scale = clamp(scale, 0.1, 8);
        state.zoom = scale;
        var dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
        var viewport = page.getViewport({ scale: scale * dpr });
        var cw = Math.max(1, Math.floor(viewport.width));
        var ch = Math.max(1, Math.floor(viewport.height));
        var canvas = u.canvas;
        canvas.width = cw;
        canvas.height = ch;
        canvas.style.width = Math.floor(viewport.width / dpr) + 'px';
        canvas.style.height = Math.floor(viewport.height / dpr) + 'px';
        var ctx = canvas.getContext('2d', { alpha: false });
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, cw, ch);
        var task = page.render({ canvasContext: ctx, viewport: viewport });
        renderTask = task;
        var timeoutErr = null;
        var timeoutPromise = new Promise(function (resolve, reject) {
          renderTimer = setTimeout(function () {
            timeoutErr = Object.assign(new Error('渲染超时'), { code: 'render-timeout' });
            try { task.cancel(); } catch (e) { /* ignore */ }
            reject(timeoutErr);
          }, RENDER_TIMEOUT_MS);
        });
        try {
          await Promise.race([task.promise, timeoutPromise]);
        } finally {
          if (renderTimer) { clearTimeout(renderTimer); renderTimer = null; }
        }
        if (myGen !== state.generation || !doc) return;
        renderTask = null;
        state.rendering = false;
        state.rendered = true;
        state.canvasWidth = cw;
        state.canvasHeight = ch;
        state.canvasPixels = cw * ch;
        hideError();
        updateToolbar();
        if (state.thumbsOpen) highlightSidebarPage();
        if (typeof handlers.onPageRendered === 'function') handlers.onPageRendered(getState());
      } catch (e) {
        if (myGen !== state.generation) return;
        renderTask = null;
        state.rendering = false;
        if (e && (e.name === 'RenderingCancelledException' || e.code === 'render-timeout')) {
          if (e.code === 'render-timeout') showError('渲染超时', '页面渲染超时（' + Math.round(RENDER_TIMEOUT_MS / 1000) + ' 秒），已取消。可重试或用系统程序打开。', 'render-timeout', state.resourceId);
          updateToolbar();
          return;
        }
        showError('渲染失败', 'PDF 页面渲染失败：' + (e && e.message ? e.message : String(e)), 'render-failed', state.resourceId);
      }
    }

    async function detectTextLayer() {
      if (!doc || !state.pageCount) return;
      var myGen = state.generation;
      try {
        var page = await getPage(1);
        if (myGen !== state.generation || !doc) return;
        var tc = await page.getTextContent();
        if (myGen !== state.generation || !doc) return;
        var has = (tc.items || []).some(function (it) { return typeof it.str === 'string' && it.str.trim().length > 0; });
        state.noTextLayer = !has;
        if (!has) {
          setNotice('未检测到文本层（可能是扫描件）：仍可阅读，但无法参与内容索引与全文搜索。');
        } else {
          setNotice('');
        }
      } catch (e) { /* text detection is best-effort */ }
    }

    async function open(opts) {
      var o = opts || {};
      var u = ui();
      if (!u.modal) return;
      wire();
      resetDoc();
      state.generation += 1;
      var myGen = state.generation;
      state.open = true;
      state.resourceId = o.resourceId || null;
      state.title = o.title || o.resourceId || 'PDF';
      state.zoomMode = o.zoomMode || 'fit-width';
      state.zoom = 1;
      state.page = 1;
      state.thumbsOpen = false;
      u.thumbSide.hidden = true;
      u.thumbList.innerHTML = '';
      u.modal.hidden = false;
      u.title.textContent = 'PDF 阅读器 · ' + state.title;
      u.meta.textContent = '本地离线阅读（PDF.js · 无外网） · 不修改 PDF 或知识数据';
      u.systemOpen.hidden = !o.canOpenSystem;
      hideError();
      clearCanvas();
      setNotice('');
      showLoading('正在加载 PDF…');
      handlers = {
        onSystemOpen: o.onSystemOpen || null,
        onRelocate: o.onRelocate || null,
        onClosed: o.onClosed || null,
        onPageRendered: o.onPageRendered || null
      };
      try {
        var resp = await fetch('/api/resources/pdf?id=' + encodeURIComponent(state.resourceId), { cache: 'no-store' });
        if (myGen !== state.generation) return;
        if (!resp.ok) {
          var d = await resp.json().catch(function () { return {}; });
          var code = d.error || ('http-' + resp.status);
          var msg = d.message || ('无法读取 PDF（HTTP ' + resp.status + '）');
          showError(code === 'missing' ? 'PDF 文件缺失' : (code === 'too-large' ? 'PDF 过大' : '无法打开 PDF'), msg, code, state.resourceId);
          return;
        }
        var buf = await resp.arrayBuffer();
        if (myGen !== state.generation) return;
        if (buf.byteLength > MAX_BYTES) {
          showError('PDF 过大', 'PDF 超过应用内阅读上限（100MB），请用系统程序打开。', 'too-large', state.resourceId);
          return;
        }
        var lib = await loadPdfJs();
        if (myGen !== state.generation) return;
        u.loadingText.textContent = '正在解析 PDF…';
        loadingTask = lib.getDocument({
          data: new Uint8Array(buf),
          isEvalSupported: false,
          disableAutoFetch: true,
          disableStream: true,
          disableRange: true,
          cMapUrl: CMAP_URL,
          cMapPacked: true,
          standardFontDataUrl: STD_FONTS_URL,
          useSystemFonts: false,
          enableXfa: false,
          verbosity: 0
        });
        var pdfDoc;
        try {
          pdfDoc = await loadingTask.promise;
        } catch (e) {
          if (myGen !== state.generation) return;
          loadingTask = null;
          var name = e && e.name;
          if (name === 'PasswordException') showError('PDF 已加密', '该 PDF 需要密码才能打开；应用内暂不支持密码输入，请用系统程序打开。', 'password', state.resourceId);
          else if (name === 'InvalidPDFException') showError('PDF 损坏或格式无效', '无法解析该 PDF 文件（可能已损坏或不是有效 PDF）。', 'invalid-pdf', state.resourceId);
          else if (name === 'MissingPDFException') showError('PDF 文件缺失', 'PDF 文件缺失，请重新定位。', 'missing', state.resourceId);
          else showError('无法打开 PDF', (e && e.message) || 'PDF 解析失败。', 'parse-failed', state.resourceId);
          return;
        }
        if (myGen !== state.generation) { try { pdfDoc.destroy(); } catch (e2) { /* ignore */ } return; }
        loadingTask = null;
        doc = pdfDoc;
        state.pageCount = pdfDoc.numPages || 0;
        if (!state.pageCount) {
          showError('PDF 无页面', '该 PDF 没有可渲染的页面。', 'invalid-pdf', state.resourceId);
          return;
        }
        if (state.pageCount > MAX_PAGES) {
          showError('PDF 页数过多', 'PDF 共 ' + state.pageCount + ' 页，超过应用内阅读上限（' + MAX_PAGES + ' 页），请用系统程序打开。', 'too-many-pages', state.resourceId);
          return;
        }
        state.page = clamp(Math.floor(Number(o.page) || 1), 1, state.pageCount);
        hideLoading();
        updateToolbar();
        await renderCurrent();
        if (myGen !== state.generation) return;
        detectTextLayer();
      } catch (e) {
        if (myGen !== state.generation) return;
        showError('无法打开 PDF', (e && e.message) || '未知错误', 'load-failed', state.resourceId);
      }
    }

    function goToPage(n) {
      if (!doc || !state.pageCount) return;
      var p = clamp(Math.floor(Number(n) || 1), 1, state.pageCount);
      if (p === state.page && state.rendered) { updateToolbar(); return; }
      state.page = p;
      updateToolbar();
      renderCurrent();
    }

    function setZoom(mode, value) {
      if (!doc) return;
      if (mode === 'manual') {
        state.zoomMode = 'manual';
        state.zoom = clamp(value, 0.25, 6);
      } else {
        state.zoomMode = mode;
      }
      renderCurrent();
    }

    function zoomBy(factor) {
      if (!doc) return;
      setZoom('manual', state.zoom * factor);
    }

    /* Render page 1 to a small PNG data URL for the server-side thumbnail cache. */
    async function makeThumbnailDataUrl(widthPx) {
      if (!doc || !state.pageCount) return null;
      var page = await getPage(1);
      var vp1 = page.getViewport({ scale: 1 });
      var w = clamp(Math.floor(widthPx || THUMB_WIDTH), 80, 480);
      var scale = w / vp1.width;
      var viewport = page.getViewport({ scale: scale });
      var canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      var ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: viewport }).promise;
      var dataUrl = canvas.toDataURL('image/png');
      return { dataUrl: dataUrl, width: canvas.width, height: canvas.height };
    }

    async function renderSidebarThumbs() {
      var u = ui();
      if (!doc || !state.thumbsOpen) return;
      sidebarToken += 1;
      var token = sidebarToken;
      u.thumbList.innerHTML = '';
      var total = state.pageCount;
      var limit = Math.min(total, SIDEBAR_THUMB_LIMIT);
      for (var i = 1; i <= total; i += 1) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pdf-thumb-item' + (i === state.page ? ' active' : '');
        btn.dataset.page = String(i);
        btn.title = '跳到第 ' + i + ' 页';
        var img = document.createElement('img');
        img.className = 'pdf-thumb-img';
        img.alt = '第 ' + i + ' 页缩略图';
        img.hidden = true;
        var ph = document.createElement('span');
        ph.className = 'pdf-thumb-ph';
        ph.textContent = String(i);
        var num = document.createElement('span');
        num.className = 'pdf-thumb-num';
        num.textContent = String(i);
        btn.appendChild(img); btn.appendChild(ph); btn.appendChild(num);
        (function (pageNum) {
          btn.addEventListener('click', function () { goToPage(pageNum); });
        })(i);
        u.thumbList.appendChild(btn);
        if (i > limit) {
          var note = document.createElement('div');
          note.className = 'muted pdf-thumb-more';
          note.textContent = '仅生成前 ' + limit + ' 页缩略图（共 ' + total + ' 页）；点击页码仍可跳转。';
          u.thumbList.appendChild(note);
          break;
        }
      }
      state.pageThumbCount = 0;
      for (var p = 1; p <= limit; p += 1) {
        if (token !== sidebarToken || !doc || !state.thumbsOpen) return;
        try {
          var t = thumbCache[p] || await renderThumbForPage(p, 110);
          if (token !== sidebarToken) return;
          thumbCache[p] = t;
          var item = u.thumbList.querySelector('.pdf-thumb-item[data-page="' + p + '"]');
          if (item) {
            var imgEl = item.querySelector('img');
            imgEl.src = t;
            imgEl.hidden = false;
            var phEl = item.querySelector('.pdf-thumb-ph');
            if (phEl) phEl.hidden = true;
            state.pageThumbCount += 1;
          }
        } catch (e) { /* skip failed page thumb */ }
      }
    }

    async function renderThumbForPage(pageNum, widthPx) {
      var page = await getPage(pageNum);
      var vp1 = page.getViewport({ scale: 1 });
      var viewport = page.getViewport({ scale: widthPx / vp1.width });
      var canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      var ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: viewport }).promise;
      return canvas.toDataURL('image/png');
    }

    function highlightSidebarPage() {
      var u = ui();
      if (!u.thumbList) return;
      var items = u.thumbList.querySelectorAll('.pdf-thumb-item');
      for (var i = 0; i < items.length; i += 1) {
        items[i].classList.toggle('active', Number(items[i].dataset.page) === state.page);
      }
    }

    function toggleThumbs() {
      if (!doc || !state.pageCount) return;
      state.thumbsOpen = !state.thumbsOpen;
      var u = ui();
      u.thumbSide.hidden = !state.thumbsOpen;
      updateToolbar();
      if (state.thumbsOpen) renderSidebarThumbs();
      else { sidebarToken += 1; u.thumbList.innerHTML = ''; }
      setTimeout(function () { if (state.open && state.rendered) renderCurrent(); }, 30);
    }

    function close() {
      if (!state.open) return;
      state.generation += 1;
      state.open = false;
      state.thumbsOpen = false;
      sidebarToken += 1;
      resetDoc();
      var u = ui();
      if (u.modal) u.modal.hidden = true;
      if (u.error) u.error.hidden = true;
      if (u.loading) u.loading.hidden = true;
      if (u.thumbSide) u.thumbSide.hidden = true;
      if (u.thumbList) u.thumbList.innerHTML = '';
      setNotice('');
      var cb = handlers.onClosed;
      handlers = {};
      state.resourceId = null;
      state.rendering = false;
      state.loading = false;
      updateToolbar();
      if (typeof cb === 'function') cb();
    }

    function getState() {
      return {
        open: state.open,
        resourceId: state.resourceId,
        title: state.title,
        page: state.page,
        pageCount: state.pageCount,
        zoom: Math.round(state.zoom * 1000) / 1000,
        zoomMode: state.zoomMode,
        loading: state.loading,
        rendering: state.rendering,
        rendered: state.rendered,
        error: state.error,
        errorCode: state.errorCode,
        noTextLayer: state.noTextLayer,
        thumbsOpen: state.thumbsOpen,
        pageThumbCount: state.pageThumbCount,
        canvasWidth: state.canvasWidth,
        canvasHeight: state.canvasHeight,
        canvasPixels: state.canvasPixels,
        modalHidden: $('pdfReaderModal') ? $('pdfReaderModal').hidden : null
      };
    }

    function wire() {
      if (wired) return;
      wired = true;
      var u = ui();
      if (!u.modal) return;
      $('pdfReaderClose').addEventListener('click', close);
      u.loadingCancel.addEventListener('click', close);
      u.errorClose.addEventListener('click', close);
      u.errorRetry.addEventListener('click', function () {
        if (state.resourceId) open({ resourceId: state.resourceId, title: state.title, page: state.page, zoomMode: state.zoomMode, canOpenSystem: !u.systemOpen.hidden, onSystemOpen: handlers.onSystemOpen, onRelocate: handlers.onRelocate, onClosed: handlers.onClosed, onPageRendered: handlers.onPageRendered });
      });
      u.errorSystemOpen.addEventListener('click', function () { if (typeof handlers.onSystemOpen === 'function' && state.resourceId) handlers.onSystemOpen(state.resourceId); });
      u.systemOpen.addEventListener('click', function () { if (typeof handlers.onSystemOpen === 'function' && state.resourceId) handlers.onSystemOpen(state.resourceId); });
      u.errorRelocate.addEventListener('click', function () {
        var id = state.resourceId;
        var cb = handlers.onRelocate;
        close();
        if (typeof cb === 'function' && id) cb(id);
      });
      u.prev.addEventListener('click', function () { goToPage(state.page - 1); });
      u.next.addEventListener('click', function () { goToPage(state.page + 1); });
      u.pageInput.addEventListener('change', function () { goToPage(u.pageInput.value); });
      u.pageInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); goToPage(u.pageInput.value); u.pageInput.blur(); } });
      u.zoomIn.addEventListener('click', function () { zoomBy(1.2); });
      u.zoomOut.addEventListener('click', function () { zoomBy(1 / 1.2); });
      u.fitWidth.addEventListener('click', function () { setZoom('fit-width'); });
      u.fitPage.addEventListener('click', function () { setZoom('fit-page'); });
      u.toggleThumbs.addEventListener('click', toggleThumbs);
      u.modal.addEventListener('mousedown', function (e) { if (e.target === u.modal) close(); });
      window.addEventListener('resize', function () {
        if (!state.open || !doc) return;
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(function () {
          resizeTimer = null;
          if (state.open && doc && (state.zoomMode === 'fit-width' || state.zoomMode === 'fit-page')) renderCurrent();
        }, 160);
      });
      window.addEventListener('keydown', function (e) {
        if (!state.open) return;
        var tag = (e.target && e.target.tagName) || '';
        var typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          close();
          return;
        }
        if (typing) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); goToPage(state.page - 1); }
        else if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); goToPage(state.page + 1); }
        else if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomBy(1.2); }
        else if (e.key === '-') { e.preventDefault(); zoomBy(1 / 1.2); }
      }, true);
    }

    return {
      open: open,
      close: close,
      goToPage: goToPage,
      setZoom: setZoom,
      zoomBy: zoomBy,
      toggleThumbs: toggleThumbs,
      makeThumbnailDataUrl: makeThumbnailDataUrl,
      getState: getState,
      loadPdfJs: loadPdfJs,
      MAX_PAGES: MAX_PAGES,
      MAX_BYTES: MAX_BYTES
    };
  }

  root.V4PdfReader = { create: createReader, loadPdfJs: loadPdfJs, MAX_PAGES: MAX_PAGES, MAX_BYTES: MAX_BYTES };
})(typeof window !== 'undefined' ? window : this);
