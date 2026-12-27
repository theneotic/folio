/* ==========================================================================
   FOLIO — CORE, LIB LOADER, PRIVACY GUARD, STATE & EXACT UNDO/REDO HISTORY
   ========================================================================== */
(function (global) {
  'use strict';

  const LIB_REGISTRY = {
    pdfjs: {
      name: 'pdfjs-dist', version: '4.10.38', licence: 'Apache-2.0',
      url: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs',
      workerUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs',
      cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/cmaps/',
      standardFontDataUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/standard_fonts/',
      loaded: false
    },
    pdflib: { name: 'pdf-lib', version: '1.17.1', licence: 'MIT', url: 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js', loaded: false },
    regenerator: { name: 'regenerator-runtime', version: '0.14.1', licence: 'MIT', url: 'https://cdn.jsdelivr.net/npm/regenerator-runtime@0.14.1/runtime.js', loaded: false },
    fontkit: { name: '@pdf-lib/fontkit', version: '1.1.1', licence: 'MIT', url: 'https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js', loaded: false },
    harfbuzz: { name: 'harfbuzzjs', version: '1.6.4', licence: 'MIT', url: 'https://cdn.jsdelivr.net/npm/harfbuzzjs@1.6.4/dist/index.mjs', loaded: false },
    tesseract: { name: 'tesseract.js', version: '5.1.1', licence: 'Apache-2.0', url: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js', loaded: false },
    marked: { name: 'marked', version: '18.4.4', licence: 'MIT', url: 'https://cdn.jsdelivr.net/npm/marked@18.4.4/lib/marked.umd.js', loaded: false },
    dompurify: { name: 'dompurify', version: '3.5.2', licence: 'Apache-2.0', url: 'https://cdn.jsdelivr.net/npm/dompurify@3.5.2/dist/purify.min.js', loaded: false },
    fflate: { name: 'fflate', version: '0.8.4', licence: 'MIT', url: 'https://cdn.jsdelivr.net/npm/fflate@0.8.4/umd/index.js', loaded: false },
    mammoth: { name: 'mammoth', version: '1.13.1', licence: 'BSD-2-Clause', url: 'https://cdn.jsdelivr.net/npm/mammoth@1.13.1/mammoth.browser.min.js', loaded: false },
    docx: { name: 'docx', version: '9.21.0', licence: 'MIT', url: 'https://cdn.jsdelivr.net/npm/docx@9.21.0/dist/index.iife.js', loaded: false },
    exceljs: { name: 'exceljs', version: '4.4.0', licence: 'MIT', url: 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js', loaded: false },
    papaparse: { name: 'papaparse', version: '5.7.2', licence: 'MIT', url: 'https://cdn.jsdelivr.net/npm/papaparse@5.7.2/papaparse.min.js', loaded: false },
    pptxgenjs: { name: 'pptxgenjs', version: '4.0.1', licence: 'MIT', url: 'https://cdn.jsdelivr.net/npm/pptxgenjs@4.0.1/dist/pptxgen.bundle.js', loaded: false },
    notoSans: { name: '@expo-google-fonts/noto-sans', version: '0.4.2', licence: 'MIT + OFL-1.1', url: 'https://cdn.jsdelivr.net/npm/@expo-google-fonts/noto-sans@0.4.2/400Regular/NotoSans_400Regular.ttf', loaded: false },
    notoDeva: { name: '@expo-google-fonts/noto-sans-devanagari', version: '0.4.2', licence: 'MIT + OFL-1.1', url: 'https://cdn.jsdelivr.net/npm/@expo-google-fonts/noto-sans-devanagari@0.4.2/400Regular/NotoSansDevanagari_400Regular.ttf', loaded: false }
  };

  // Utils
  function uid() {
    if (global.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
  function escHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
  function deepClone(obj) { return JSON.parse(JSON.stringify(obj)); }
  function applyMat(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
  function invMat(m) {
    const a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5];
    const det = a * d - b * c;
    return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
  }
  function hexToRgb01(hex) {
    const clean = String(hex || '#000000').replace('#', '');
    const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
    const n = parseInt(full, 16) || 0;
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  function hasNonWinAnsi(str) {
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (code === 10 || code === 13 || code === 9) continue;
      if (code < 32 || (code > 126 && code < 160) || code > 255) return true;
    }
    return false;
  }
  function isDevanagariChar(ch) {
    const c = ch.charCodeAt(0);
    return (c >= 0x0900 && c <= 0x097F) || (c >= 0xA8E0 && c <= 0xA8FF);
  }
  function containsDevanagari(str) {
    for (let i = 0; i < str.length; i++) if (isDevanagariChar(str[i])) return true;
    return false;
  }
  function showToast(msg, ms) {
    const wrap = document.getElementById('toast-wrap');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, ms || 2600);
  }

  // Privacy Guard
  const FolioNetGuard = (function () {
    const logs = [];
    let totalUploadBytes = 0;

    function classify(url, method) {
      if (String(url).startsWith('blob:') || String(url).startsWith('data:')) return 'Local Blob/Data';
      if (String(url).includes('cdn.jsdelivr.net/npm/') && (!method || method.toUpperCase() === 'GET')) {
        return 'Pinned CDN Library';
      }
      return 'Other Network';
    }
    function record(url, method, bodyBytes, blocked) {
      const entry = {
        time: new Date().toLocaleTimeString(),
        method: (method || 'GET').toUpperCase(),
        purpose: blocked ? 'BLOCKED UPLOAD' : classify(url, method),
        bytes: bodyBytes || 0,
        url: String(url)
      };
      logs.push(entry);
      if (logs.length > 200) logs.shift();
      totalUploadBytes += entry.bytes;
      const badge = document.getElementById('btn-privacy');
      if (badge) badge.textContent = totalUploadBytes === 0 ? '0 B sent' : totalUploadBytes + ' B!';
    }
    const origFetch = global.fetch ? global.fetch.bind(global) : null;
    if (origFetch) {
      global.fetch = function (input, init) {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        const method = (init && init.method) || (input && input.method) || 'GET';
        const hasBody = !!(init && init.body);
        if (hasBody && !String(url).startsWith('blob:')) {
          record(url, method, 1, true);
          return Promise.reject(new Error('Folio Privacy Guard blocked outbound payload'));
        }
        record(url, method, 0, false);
        return origFetch(input, init);
      };
    }
    if (navigator.sendBeacon) {
      navigator.sendBeacon = function (url) { record(url, 'BEACON', 1, true); return false; };
    }
    return {
      getLogs: () => logs.slice(),
      getUploadBytes: () => totalUploadBytes,
      renderPanel: () => {
        const tbodyLib = document.getElementById('priv-lib-tbody');
        tbodyLib.innerHTML = '';
        Object.keys(LIB_REGISTRY).forEach(k => {
          const item = LIB_REGISTRY[k];
          const tr = document.createElement('tr');
          tr.innerHTML = '<td>' + escHtml(item.name) + '</td><td><code>' + escHtml(item.version) + '</code></td><td>' +
            escHtml(item.licence) + '</td><td>' + (item.loaded ? '<span class="badge-ok">Loaded</span>' : '<span style="color:var(--text-2);">Lazy (idle)</span>') + '</td>';
          tbodyLib.appendChild(tr);
        });
        document.getElementById('priv-upload-bytes').textContent = totalUploadBytes + ' B';
        document.getElementById('priv-req-count').textContent = String(logs.length);
        const tbodyNet = document.getElementById('priv-net-tbody');
        tbodyNet.innerHTML = '';
        if (!logs.length) {
          const tr = document.createElement('tr');
          tr.innerHTML = '<td colspan="5" style="color:var(--text-2);">No outbound requests yet.</td>';
          tbodyNet.appendChild(tr);
        } else {
          logs.slice().reverse().forEach(l => {
            const tr = document.createElement('tr');
            tr.innerHTML = '<td>' + escHtml(l.time) + '</td><td>' + escHtml(l.method) + '</td><td>' +
              escHtml(l.purpose) + '</td><td>' + l.bytes + ' B</td><td>' + escHtml(l.url) + '</td>';
            tbodyNet.appendChild(tr);
          });
        }
      }
    };
  })();

  // Lazy Library Loader
  const FolioLibLoader = (function () {
    const cache = {};
    const fontBytesCache = {};
    let loadedFontFace = false;

    function loadClassicScript(url) {
      return new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = url;
        s.onload = resolve;
        s.onerror = () => reject(new Error('Failed to load ' + url));
        document.head.appendChild(s);
      });
    }

    return {
      async getPdfJs() {
        if (cache.pdfjs) return cache.pdfjs;
        cache.pdfjs = (async () => {
          const mod = await import(LIB_REGISTRY.pdfjs.url);
          const workerBlob = new Blob(['import "' + LIB_REGISTRY.pdfjs.workerUrl + '";'], { type: 'application/javascript' });
          mod.GlobalWorkerOptions.workerPort = new Worker(URL.createObjectURL(workerBlob), { type: 'module' });
          LIB_REGISTRY.pdfjs.loaded = true;
          return mod;
        })();
        return cache.pdfjs;
      },
      async getPdfLib() {
        if (cache.pdflib) return cache.pdflib;
        cache.pdflib = (async () => {
          await loadClassicScript(LIB_REGISTRY.pdflib.url);
          LIB_REGISTRY.pdflib.loaded = true;
          return global.PDFLib;
        })();
        return cache.pdflib;
      },
      async getHarfBuzz() {
        if (cache.harfbuzz) return cache.harfbuzz;
        cache.harfbuzz = (async () => {
          const mod = await import(LIB_REGISTRY.harfbuzz.url);
          LIB_REGISTRY.harfbuzz.loaded = true;
          return mod;
        })();
        return cache.harfbuzz;
      },
      async getFontBytes(key) {
        if (fontBytesCache[key]) return fontBytesCache[key];
        const info = LIB_REGISTRY[key];
        const resp = await fetch(info.url);
        if (!resp.ok) throw new Error('Font fetch failed: ' + info.name);
        const bytes = new Uint8Array(await resp.arrayBuffer());
        info.loaded = true;
        fontBytesCache[key] = bytes;
        if (key === 'notoDeva' && !loadedFontFace && global.FontFace) {
          loadedFontFace = true;
          try {
            const ff = new FontFace('FolioDevanagari', bytes);
            await ff.load();
            document.fonts.add(ff);
          } catch (_) {}
        }
        return bytes;
      },
      markLoaded(key) { if (LIB_REGISTRY[key]) LIB_REGISTRY[key].loaded = true; }
    };
  })();

  // State
  const FolioState = {
    sources: new Map(),
    docTitle: 'Untitled.pdf',
    mode: 'edit',
    tool: 'select',
    toolProps: { color: '#5B8DEF', highlightColor: '#FBBF24', fontSize: 16, fontFamily: 'sans', strokeWidth: 2.5, opacity: 1 },
    zoom: 1.0,
    fitWidth: true,
    activePageIdx: 0,
    selectedOverlayId: null,
    selectedOrgPageIds: new Set(),
    pageOrder: [],
    overlays: [],
    formFields: {},
    redactions: [],
    textReplacements: [],
    metadataPolicy: { stripMetadata: false },
    dirty: false,
    search: { open: false, query: '', hits: [], currentHitIdx: -1 },
    compare: { open: false, ratio: 0.5 }
  };

  function getActivePages() { return FolioState.pageOrder.filter(p => !p.deleted); }

  function snapshotDocState() {
    return {
      pageOrder: deepClone(FolioState.pageOrder),
      overlays: deepClone(FolioState.overlays),
      formFields: deepClone(FolioState.formFields),
      redactions: deepClone(FolioState.redactions),
      textReplacements: deepClone(FolioState.textReplacements),
      metadataPolicy: deepClone(FolioState.metadataPolicy),
      activePageIdx: FolioState.activePageIdx,
      selectedOverlayId: FolioState.selectedOverlayId
    };
  }

  function applyDocSnapshot(snap) {
    FolioState.pageOrder = deepClone(snap.pageOrder || []);
    FolioState.overlays = deepClone(snap.overlays || []);
    FolioState.formFields = deepClone(snap.formFields || {});
    FolioState.redactions = deepClone(snap.redactions || []);
    FolioState.textReplacements = deepClone(snap.textReplacements || []);
    FolioState.metadataPolicy = deepClone(snap.metadataPolicy || { stripMetadata: false });
    const activeCount = getActivePages().length;
    FolioState.activePageIdx = clamp(snap.activePageIdx || 0, 0, Math.max(0, activeCount - 1));
    FolioState.selectedOverlayId = snap.selectedOverlayId && FolioState.overlays.some(o => o.id === snap.selectedOverlayId)
      ? snap.selectedOverlayId : null;
  }

  // History (Exact 120-step Undo/Redo)
  const FolioHistory = (function () {
    const MAX_STACK = 120;
    let undoStack = [];
    let redoStack = [];
    let saveTimer = null;

    function updateButtons() {
      const u = document.getElementById('btn-undo');
      const r = document.getElementById('btn-redo');
      if (u) u.disabled = undoStack.length === 0;
      if (r) r.disabled = redoStack.length === 0;
      const dirtyEl = document.getElementById('dirty-dot');
      if (dirtyEl) dirtyEl.classList.toggle('hidden', !FolioState.dirty);
    }

    function scheduleAutosave() {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(persistNow, 350);
    }

    async function persistNow() {
      if (!FolioState.pageOrder.length) return;
      try {
        const sourceIds = [];
        for (const [id, src] of FolioState.sources.entries()) {
          sourceIds.push(id);
          await global.FolioStorage.saveSource(src);
        }
        await global.FolioStorage.saveSession({
          id: 'active',
          docTitle: FolioState.docTitle,
          sourceIds,
          state: snapshotDocState(),
          undoStack: undoStack.slice(-60),
          redoStack: redoStack.slice(-60),
          updatedAt: Date.now()
        });
      } catch (e) { console.warn('Autosave skipped:', e); }
    }

    return {
      reset() { undoStack = []; redoStack = []; FolioState.dirty = false; updateButtons(); },
      push(beforeSnap, label) {
        undoStack.push({ snap: beforeSnap, label: label || 'Edit' });
        if (undoStack.length > MAX_STACK) undoStack.shift();
        redoStack = [];
        FolioState.dirty = true;
        updateButtons();
        scheduleAutosave();
      },
      undo() {
        if (!undoStack.length) return false;
        const current = snapshotDocState();
        const entry = undoStack.pop();
        redoStack.push({ snap: current, label: entry.label });
        applyDocSnapshot(entry.snap);
        FolioState.dirty = undoStack.length > 0;
        updateButtons();
        scheduleAutosave();
        if (global.FolioRenderer) global.FolioRenderer.refreshAll(true);
        if (global.FolioUI) global.FolioUI.syncAll();
        return true;
      },
      redo() {
        if (!redoStack.length) return false;
        const current = snapshotDocState();
        const entry = redoStack.pop();
        undoStack.push({ snap: current, label: entry.label });
        applyDocSnapshot(entry.snap);
        FolioState.dirty = true;
        updateButtons();
        scheduleAutosave();
        if (global.FolioRenderer) global.FolioRenderer.refreshAll(true);
        if (global.FolioUI) global.FolioUI.syncAll();
        return true;
      },
      loadStacks(u, r) {
        undoStack = Array.isArray(u) ? u : [];
        redoStack = Array.isArray(r) ? r : [];
        FolioState.dirty = undoStack.length > 0;
        updateButtons();
      },
      getUndoCount: () => undoStack.length,
      getRedoCount: () => redoStack.length,
      persistNow
    };
  })();

  global.FolioCore = {
    LIB_REGISTRY, uid, escHtml, clamp, deepClone, applyMat, invMat, hexToRgb01,
    hasNonWinAnsi, isDevanagariChar, containsDevanagari, showToast,
    FolioNetGuard, FolioLibLoader, FolioState, getActivePages,
    snapshotDocState, applyDocSnapshot, FolioHistory
  };
})(window);
