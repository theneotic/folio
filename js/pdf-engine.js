/* ==========================================================================
   FOLIO — PDF ENGINE (Adapter, Virtualized Renderer, Org, Search, Export)
   ========================================================================== */
(function (global) {
  'use strict';
  const C = global.FolioCore;
  const { LIB_REGISTRY, uid, clamp, applyMat, hexToRgb01, hasNonWinAnsi, isDevanagariChar, containsDevanagari, showToast, FolioLibLoader, FolioState, getActivePages, snapshotDocState, FolioHistory } = C;

  const FolioPdfAdapter = (function () {
    let activeLoadAbort = null;

    function promptPassword(retryMsg) {
      return new Promise((resolve) => {
        const modal = document.getElementById('pwd-modal');
        const input = document.getElementById('pwd-input');
        const err = document.getElementById('pwd-err');
        const btnOk = document.getElementById('btn-pwd-submit');
        const btnCancel = document.getElementById('btn-pwd-cancel');
        input.value = '';
        if (retryMsg) { err.textContent = retryMsg; err.classList.remove('hidden'); }
        else err.classList.add('hidden');
        modal.classList.remove('hidden');
        input.focus();
        function cleanup(val) {
          modal.classList.add('hidden');
          btnOk.removeEventListener('click', onOk);
          btnCancel.removeEventListener('click', onCancel);
          input.removeEventListener('keydown', onKey);
          resolve(val);
        }
        function onOk() { cleanup(input.value); }
        function onCancel() { cleanup(null); }
        function onKey(e) { if (e.key === 'Enter') onOk(); else if (e.key === 'Escape') onCancel(); }
        btnOk.addEventListener('click', onOk);
        btnCancel.addEventListener('click', onCancel);
        input.addEventListener('keydown', onKey);
      });
    }

    async function loadPdfDocumentBytes(bytes, name, onProgress) {
      const pdfjs = await FolioLibLoader.getPdfJs();
      let password = undefined;
      while (true) {
        const task = pdfjs.getDocument({
          data: bytes.slice(),
          password,
          cMapUrl: LIB_REGISTRY.pdfjs.cMapUrl,
          cMapPacked: true,
          standardFontDataUrl: LIB_REGISTRY.pdfjs.standardFontDataUrl,
          isOffscreenCanvasSupported: false
        });
        activeLoadAbort = () => { try { task.destroy(); } catch (_) {} };
        if (onProgress) {
          task.onProgress = (p) => { if (p.total > 0) onProgress(Math.round((p.loaded / p.total) * 100)); };
        }
        try {
          const doc = await task.promise;
          activeLoadAbort = null;
          return { doc, password };
        } catch (err) {
          activeLoadAbort = null;
          if (err && err.name === 'PasswordException') {
            const msg = err.code === 2 ? 'Incorrect password. Please try again.' : '';
            const entered = await promptPassword(msg);
            if (entered === null) { const ce = new Error('Password cancelled'); ce.cancelled = true; throw ce; }
            password = entered;
            continue;
          }
          throw err;
        }
      }
    }

    async function inspectPages(pdfJsDoc, sourceId) {
      const count = pdfJsDoc.numPages;
      const pages = [];
      for (let i = 1; i <= count; i++) {
        const page = await pdfJsDoc.getPage(i);
        const vp1 = page.getViewport({ scale: 1 });
        pages.push({
          id: uid(),
          sourceId,
          sourcePageIndex: i - 1,
          baseRotation: ((page.rotate || 0) % 360 + 360) % 360,
          rotationDelta: 0,
          viewBox: page.view.slice(),
          widthPt: vp1.width,
          heightPt: vp1.height,
          deleted: false
        });
      }
      return pages;
    }

    async function openPrimaryBytes(bytes, fileName, restoreSession) {
      global.FolioUI.setLoading(true, 'Opening ' + fileName + '...', 15, () => { if (activeLoadAbort) activeLoadAbort(); });
      try {
        const srcId = restoreSession ? restoreSession.primaryId : uid();
        const { doc } = await loadPdfDocumentBytes(bytes, fileName, pct => {
          global.FolioUI.setLoading(true, 'Parsing PDF (' + pct + '%)...', Math.max(15, pct));
        });
        const srcObj = {
          id: srcId,
          name: fileName,
          size: bytes.byteLength,
          bytes: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
          pdfJsDoc: doc,
          createdAt: Date.now()
        };
        if (!restoreSession) {
          FolioState.sources.clear();
          FolioState.sources.set(srcId, srcObj);
          FolioState.docTitle = fileName;
          FolioState.pageOrder = await inspectPages(doc, srcId);
          FolioState.overlays = [];
          FolioState.formFields = {};
          FolioState.redactions = [];
          FolioState.textReplacements = [];
          FolioState.activePageIdx = 0;
          FolioState.selectedOverlayId = null;
          FolioState.metadataPolicy = { stripMetadata: false };
          FolioHistory.reset();
          await global.FolioStorage.clearUnusedSources([srcId]);
          await FolioHistory.persistNow();
        } else {
          FolioState.sources.set(srcId, srcObj);
        }
        global.FolioUI.setLoading(false);
        global.FolioUI.showWorkspace();
        FolioRenderer.refreshAll(true);
        global.FolioUI.syncAll();
        showToast('Opened ' + fileName + ' (' + getActivePages().length + ' pages)');
      } catch (err) {
        global.FolioUI.setLoading(false);
        if (err && err.cancelled) return;
        global.FolioUI.showError('Could not parse "' + fileName + '". (' + (err && err.message ? err.message : err) + ')');
      }
    }

    async function appendPdfBytes(bytes, fileName) {
      global.FolioUI.setLoading(true, 'Appending ' + fileName + '...', 20);
      try {
        const { doc } = await loadPdfDocumentBytes(bytes, fileName);
        const srcId = uid();
        FolioState.sources.set(srcId, { id: srcId, name: fileName, size: bytes.byteLength, bytes: new Uint8Array(bytes), pdfJsDoc: doc, createdAt: Date.now() });
        const before = snapshotDocState();
        const addedPages = await inspectPages(doc, srcId);
        FolioState.pageOrder.push(...addedPages);
        FolioHistory.push(before, 'Merge ' + fileName);
        global.FolioUI.setLoading(false);
        FolioRenderer.refreshAll(true);
        global.FolioUI.syncAll();
        showToast('Appended ' + addedPages.length + ' pages from ' + fileName);
      } catch (err) {
        global.FolioUI.setLoading(false);
        if (!err || !err.cancelled) showToast('Failed to append ' + fileName + ': ' + (err.message || err), 4000);
      }
    }

    async function createBlankPdf() {
      global.FolioUI.setLoading(true, 'Creating blank PDF...', 40);
      try {
        const PDFLib = await FolioLibLoader.getPdfLib();
        const doc = await PDFLib.PDFDocument.create();
        doc.addPage([595.28, 841.89]);
        await openPrimaryBytes(await doc.save(), 'Untitled.pdf', null);
      } catch (e) {
        global.FolioUI.setLoading(false);
        global.FolioUI.showError('Failed to create blank PDF: ' + e.message);
      }
    }

    async function createSampleDemoPdf() {
      global.FolioUI.setLoading(true, 'Generating interactive sample PDF...', 40);
      try {
        const PDFLib = await FolioLibLoader.getPdfLib();
        const { rgb, degrees } = PDFLib;
        const doc = await PDFLib.PDFDocument.create();
        doc.setTitle('Folio Sample Document');
        doc.setAuthor('Folio Studio');
        const p1 = doc.addPage([595.28, 841.89]);
        p1.drawRectangle({ x: 48, y: 720, width: 499, height: 68, color: rgb(0.93, 0.96, 1) });
        p1.drawText('FOLIO SAMPLE AGREEMENT - DRAFT', { x: 64, y: 750, size: 18, color: rgb(0.08, 0.14, 0.25) });
        p1.drawText('Try Replace Text on the heading above, or draw True Redact over the token below:', { x: 48, y: 670, size: 11.5, color: rgb(0.25, 0.3, 0.38) });
        p1.drawText('CONFIDENTIAL_TOKEN_9842_DEMO', { x: 48, y: 636, size: 14, color: rgb(0.75, 0.12, 0.12) });
        p1.drawText('Use Add Text to type English, Hindi, or Marathi anywhere on this page.', { x: 48, y: 590, size: 12, color: rgb(0.15, 0.18, 0.24) });
        const p2 = doc.addPage([595.28, 841.89]);
        p2.setRotation(degrees(90));
        p2.drawText('ROTATED 90 DEG LANDSCAPE PAGE - EXPORT COORDS <= 1PT', { x: 100, y: 420, size: 15, color: rgb(0.1, 0.22, 0.45) });
        await openPrimaryBytes(await doc.save(), 'Folio-Sample.pdf', null);
      } catch (e) {
        global.FolioUI.setLoading(false);
        global.FolioUI.showError('Failed to create sample PDF: ' + e.message);
      }
    }

    async function getViewportForPageRef(pageRef, scale) {
      const src = FolioState.sources.get(pageRef.sourceId);
      if (!src || !src.pdfJsDoc) throw new Error('Source missing for page');
      const page = await src.pdfJsDoc.getPage(pageRef.sourcePageIndex + 1);
      const totalRot = (pageRef.baseRotation + pageRef.rotationDelta) % 360;
      const vp = page.getViewport({ scale, rotation: totalRot });
      return { page, vp, totalRot };
    }

    return { openPrimaryBytes, appendPdfBytes, createBlankPdf, createSampleDemoPdf, getViewportForPageRef, loadPdfDocumentBytes };
  })();

  const FolioRenderer = (function () {
    const renderedSlots = new Map();
    const textContentCache = new Map();
    let observer = null;
    let renderQueue = Promise.resolve();
    let thumbObserver = null;

    function pageDisplaySizePt(pageRef) {
      const swap = ((pageRef.rotationDelta % 180) + 180) % 180 === 90;
      return { wPt: swap ? pageRef.heightPt : pageRef.widthPt, hPt: swap ? pageRef.widthPt : pageRef.heightPt };
    }

    function computeEffectiveScale() {
      const vpEl = document.getElementById('doc-viewport');
      const active = getActivePages();
      if (!active.length) return FolioState.zoom;
      if (!FolioState.fitWidth) return FolioState.zoom;
      const refPage = active[clamp(FolioState.activePageIdx, 0, active.length - 1)];
      const sz = pageDisplaySizePt(refPage);
      const availW = Math.max(260, (vpEl.clientWidth || window.innerWidth) - 36);
      return clamp((availW / sz.wPt) * FolioState.zoom, 0.25, 3.5);
    }

    function releaseCanvas(slotEl) {
      const old = slotEl.querySelector('canvas.page-canvas');
      if (old) { old.width = 0; old.height = 0; old.remove(); }
      const bwrap = slotEl.querySelector('.page-before-wrap');
      if (bwrap) {
        const bc = bwrap.querySelector('canvas');
        if (bc) { bc.width = 0; bc.height = 0; }
        bwrap.remove();
      }
      const state = renderedSlots.get(slotEl.dataset.pageId);
      if (state) state.renderKey = '';
    }

    function queueRenderSlot(slotEl, pageRef, scale) {
      const key = scale.toFixed(3) + '_' + pageRef.rotationDelta + '_' + FolioState.compare.open;
      const state = renderedSlots.get(pageRef.id);
      if (state && state.renderKey === key) return;

      renderQueue = renderQueue.then(async () => {
        if (!slotEl.isConnected) return;
        const curState = renderedSlots.get(pageRef.id);
        if (curState && curState.renderKey === key) return;
        const rect = slotEl.getBoundingClientRect();
        const vpRect = document.getElementById('doc-viewport').getBoundingClientRect();
        if (rect.bottom < vpRect.top - 900 || rect.top > vpRect.bottom + 900) return;

        try {
          const { page, vp } = await FolioPdfAdapter.getViewportForPageRef(pageRef, scale);
          if (!slotEl.isConnected) return;

          const rawDpr = Math.min(window.devicePixelRatio || 1, 2);
          const dpr = Math.min(rawDpr, 1800 / Math.max(vp.width, vp.height, 1));
          const canvasW = Math.max(1, Math.round(vp.width * dpr));
          const canvasH = Math.max(1, Math.round(vp.height * dpr));

          let canvas = slotEl.querySelector('canvas.page-canvas');
          if (!canvas) {
            canvas = document.createElement('canvas');
            canvas.className = 'page-canvas';
            slotEl.prepend(canvas);
          }
          canvas.width = canvasW;
          canvas.height = canvasH;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;

          if (FolioState.compare.open) {
            let bwrap = slotEl.querySelector('.page-before-wrap');
            if (!bwrap) {
              bwrap = document.createElement('div');
              bwrap.className = 'page-before-wrap';
              slotEl.appendChild(bwrap);
            }
            bwrap.style.width = Math.round(FolioState.compare.ratio * 100) + '%';
            let bcan = bwrap.querySelector('canvas.page-before-canvas');
            if (!bcan) {
              bcan = document.createElement('canvas');
              bcan.className = 'page-before-canvas';
              bwrap.appendChild(bcan);
            }
            bcan.width = canvasW; bcan.height = canvasH;
            bcan.style.width = Math.round(vp.width) + 'px';
            bcan.style.height = Math.round(vp.height) + 'px';
            bcan.getContext('2d', { willReadFrequently: true }).drawImage(canvas, 0, 0);
          } else {
            const bwrap = slotEl.querySelector('.page-before-wrap');
            if (bwrap) bwrap.remove();
          }

          renderedSlots.set(pageRef.id, { slotEl, renderKey: key, vp, scale });
          renderSearchHitsForPage(slotEl, pageRef, vp);
          renderOverlaysForPage(slotEl, pageRef, vp);

          // Render interactive AcroForm fields if FolioForms is active
          const fLayer = slotEl.querySelector('.form-layer');
          if (fLayer && global.FolioP1 && global.FolioP1.FolioForms) {
            const fields = await global.FolioP1.FolioForms.detectFields(page, vp);
            global.FolioP1.FolioForms.renderOverlay(fLayer, fields, FolioState.formFields, (name, val) => {
              const before = snapshotDocState();
              FolioState.formFields[name] = val;
              FolioHistory.push(before, 'Fill form field');
            });
          }
        } catch (err) { console.warn('Page render skipped:', err); }
      });
    }

    async function renderSearchHitsForPage(slotEl, pageRef, vp) {
      const layer = slotEl.querySelector('.search-layer');
      if (!layer) return;
      layer.innerHTML = '';
      if (!FolioState.search.open || !FolioState.search.hits.length) return;
      FolioState.search.hits.forEach((hit, idx) => {
        if (hit.pageId !== pageRef.id) return;
        const pTL = applyMat(vp.transform, hit.pTL[0], hit.pTL[1]);
        const pBR = applyMat(vp.transform, hit.pBR[0], hit.pBR[1]);
        const div = document.createElement('div');
        div.className = 'search-hit' + (idx === FolioState.search.currentHitIdx ? ' current' : '');
        div.style.left = Math.min(pTL[0], pBR[0]) + 'px';
        div.style.top = Math.min(pTL[1], pBR[1]) + 'px';
        div.style.width = Math.max(4, Math.abs(pBR[0] - pTL[0])) + 'px';
        div.style.height = Math.max(6, Math.abs(pBR[1] - pTL[1])) + 'px';
        layer.appendChild(div);
      });
    }

    function computeOverlayScreenBox(ov, vp) {
      const pts = [ov.pTL, ov.pTR, ov.pBL, ov.pBR].map(p => applyMat(vp.transform, p[0], p[1]));
      const xs = pts.map(p => p[0]);
      const ys = pts.map(p => p[1]);
      return {
        left: Math.min(...xs), top: Math.min(...ys),
        width: Math.max(6, Math.max(...xs) - Math.min(...xs)),
        height: Math.max(6, Math.max(...ys) - Math.min(...ys))
      };
    }

    async function renderOverlaysForPage(slotEl, pageRef, vpArg) {
      const layer = slotEl.querySelector('.overlay-layer');
      if (!layer) return;
      layer.innerHTML = '';
      layer.style.clipPath = FolioState.compare.open ? 'inset(0 0 0 ' + Math.round(FolioState.compare.ratio * 100) + '%)' : '';

      const scale = Number(slotEl.dataset.scale || 1);
      const vp = vpArg || (await FolioPdfAdapter.getViewportForPageRef(pageRef, scale)).vp;
      const items = FolioState.overlays.filter(o => o.pageId === pageRef.id);

      for (const ov of items) {
        const isSel = ov.id === FolioState.selectedOverlayId;
        const el = document.createElement('div');
        el.className = 'ov-item' + (isSel ? ' selected' : '');
        el.dataset.ovId = ov.id;

        if (ov.kind === 'ink' || ov.kind === 'arrow') {
          const mapped = (ov.rawPoints || []).map(p => applyMat(vp.transform, p[0], p[1]));
          if (mapped.length < 2) continue;
          const pad = Math.max(10, (ov.strokeWidth || 2.5) * scale * 2);
          const xs = mapped.map(p => p[0]), ys = mapped.map(p => p[1]);
          const minX = Math.min(...xs) - pad, minY = Math.min(...ys) - pad;
          const w = Math.max(12, Math.max(...xs) - minX + pad), h = Math.max(12, Math.max(...ys) - minY + pad);
          el.style.left = minX + 'px'; el.style.top = minY + 'px'; el.style.width = w + 'px'; el.style.height = h + 'px';

          const svgNS = 'http://www.w3.org/2000/svg';
          const svg = document.createElementNS(svgNS, 'svg');
          svg.setAttribute('width', String(w)); svg.setAttribute('height', String(h));
          svg.style.display = 'block'; svg.style.overflow = 'visible';

          if (ov.kind === 'ink') {
            const poly = document.createElementNS(svgNS, 'polyline');
            poly.setAttribute('points', mapped.map(p => (p[0] - minX) + ',' + (p[1] - minY)).join(' '));
            poly.setAttribute('fill', 'none'); poly.setAttribute('stroke', ov.color || '#5B8DEF');
            poly.setAttribute('stroke-width', String((ov.strokeWidth || 2.5) * scale));
            poly.setAttribute('stroke-linecap', 'round'); poly.setAttribute('stroke-linejoin', 'round');
            poly.setAttribute('opacity', String(ov.opacity ?? 1));
            svg.appendChild(poly);
          } else {
            const p0 = mapped[0], p1 = mapped[mapped.length - 1];
            const x1 = p0[0] - minX, y1 = p0[1] - minY, x2 = p1[0] - minX, y2 = p1[1] - minY;
            const line = document.createElementNS(svgNS, 'line');
            line.setAttribute('x1', x1); line.setAttribute('y1', y1); line.setAttribute('x2', x2); line.setAttribute('y2', y2);
            line.setAttribute('stroke', ov.color || '#5B8DEF'); line.setAttribute('stroke-width', String((ov.strokeWidth || 2.5) * scale));
            line.setAttribute('stroke-linecap', 'round');
            svg.appendChild(line);
            const ang = Math.atan2(y2 - y1, x2 - x1);
            const headLen = Math.max(10, (ov.strokeWidth || 2.5) * scale * 4);
            const head = document.createElementNS(svgNS, 'polyline');
            head.setAttribute('points', `${x2 - headLen * Math.cos(ang - Math.PI / 6)},${y2 - headLen * Math.sin(ang - Math.PI / 6)} ${x2},${y2} ${x2 - headLen * Math.cos(ang + Math.PI / 6)},${y2 - headLen * Math.sin(ang + Math.PI / 6)}`);
            head.setAttribute('fill', 'none'); head.setAttribute('stroke', ov.color || '#5B8DEF');
            head.setAttribute('stroke-width', String((ov.strokeWidth || 2.5) * scale)); head.setAttribute('stroke-linecap', 'round');
            svg.appendChild(head);
          }
          el.appendChild(svg);
        } else {
          const box = computeOverlayScreenBox(ov, vp);
          el.style.left = box.left + 'px'; el.style.top = box.top + 'px';
          el.style.width = box.width + 'px'; el.style.height = box.height + 'px';

          if (ov.kind === 'highlight') {
            el.style.background = ov.color || '#FBBF24'; el.style.opacity = String(ov.opacity ?? 0.35); el.style.mixBlendMode = 'multiply';
          } else if (ov.kind === 'rect') {
            el.style.border = `${Math.max(1, (ov.strokeWidth || 2) * scale)}px solid ${ov.color || '#5B8DEF'}`;
          } else if (ov.kind === 'circle') {
            el.style.border = `${Math.max(1, (ov.strokeWidth || 2) * scale)}px solid ${ov.color || '#5B8DEF'}`;
            el.style.borderRadius = '50%';
          } else if (ov.kind === 'redact') {
            const rb = document.createElement('div');
            rb.className = 'ov-redact-box';
            rb.textContent = 'REDACT';
            el.appendChild(rb);
          } else if (ov.kind === 'text' || ov.kind === 'replace_text') {
            if (containsDevanagari(ov.text || '')) FolioLibLoader.getFontBytes('notoDeva').catch(() => {});
            if (ov.kind === 'replace_text' && ov.bgColor) el.style.background = ov.bgColor;
            const txt = document.createElement('div');
            txt.className = 'ov-text-box';
            txt.textContent = ov.text || '';
            txt.style.fontFamily = ov.fontFamily === 'serif' ? 'Georgia, serif' : ov.fontFamily === 'mono' ? '"Courier New", monospace' : '"FolioDevanagari", system-ui, sans-serif';
            txt.style.fontSize = ((ov.fontSize || 16) * scale) + 'px';
            txt.style.color = ov.color || '#111827';
            el.appendChild(txt);
          } else if (ov.kind === 'image' || ov.kind === 'signature') {
            const img = document.createElement('img');
            img.src = ov.assetDataUrl; img.alt = ov.kind;
            img.style.cssText = 'width:100%;height:100%;object-fit:fill;display:block;pointer-events:none;';
            el.appendChild(img);
          } else if (ov.kind === 'note') {
            const badge = document.createElement('div');
            badge.className = 'ov-note-badge'; badge.textContent = 'N'; badge.title = ov.text || 'Note';
            el.appendChild(badge);
          }

          if (isSel && ov.kind !== 'note') {
            const h = document.createElement('div');
            h.className = 'ov-handle'; h.dataset.handle = 'se';
            el.appendChild(h);
          }
        }
        layer.appendChild(el);
      }
    }

    function setupObserver() {
      if (observer) observer.disconnect();
      const vpEl = document.getElementById('doc-viewport');
      observer = new IntersectionObserver((entries) => {
        for (const ent of entries) {
          const slotEl = ent.target;
          const pageRef = getActivePages().find(p => p.id === slotEl.dataset.pageId);
          if (!pageRef) continue;
          if (ent.isIntersecting) queueRenderSlot(slotEl, pageRef, Number(slotEl.dataset.scale || 1));
          else {
            const rect = slotEl.getBoundingClientRect();
            const vpRect = vpEl.getBoundingClientRect();
            if (rect.bottom < vpRect.top - 1600 || rect.top > vpRect.bottom + 1600) releaseCanvas(slotEl);
          }
        }
      }, { root: vpEl, rootMargin: '600px 0px' });
    }

    function updateActivePageFromScroll() {
      const vpEl = document.getElementById('doc-viewport');
      const slots = vpEl.querySelectorAll('.page-slot');
      if (!slots.length) return;
      const midY = vpEl.getBoundingClientRect().top + vpEl.clientHeight * 0.35;
      let bestIdx = 0, bestDist = Infinity;
      slots.forEach((slot, idx) => {
        const r = slot.getBoundingClientRect();
        const dist = Math.abs((r.top + r.bottom) * 0.5 - midY);
        if (dist < bestDist) { bestDist = dist; bestIdx = idx; }
      });
      if (bestIdx !== FolioState.activePageIdx) {
        FolioState.activePageIdx = bestIdx;
        global.FolioUI.syncPageCounter();
      }
    }

    function refreshAll(rebuildDom) {
      const vpEl = document.getElementById('doc-viewport');
      const active = getActivePages();
      if (!active.length) return;
      const scale = computeEffectiveScale();

      if (rebuildDom) {
        renderedSlots.clear();
        vpEl.innerHTML = '';
        setupObserver();
        active.forEach((pageRef, idx) => {
          const sz = pageDisplaySizePt(pageRef);
          const slot = document.createElement('div');
          slot.className = 'page-slot';
          slot.dataset.pageId = pageRef.id;
          slot.dataset.pageIdx = String(idx);
          slot.dataset.scale = String(scale);
          slot.style.width = Math.round(sz.wPt * scale) + 'px';
          slot.style.height = Math.round(sz.hPt * scale) + 'px';

          const badge = document.createElement('div');
          badge.className = 'page-badge'; badge.textContent = String(idx + 1);
          const sLayer = document.createElement('div'); sLayer.className = 'search-layer';
          const oLayer = document.createElement('div'); oLayer.className = 'overlay-layer';
          const fLayer = document.createElement('div'); fLayer.className = 'form-layer';
          slot.append(badge, sLayer, oLayer, fLayer);
          vpEl.appendChild(slot);
          observer.observe(slot);
          global.FolioTools.bindPageInteractions(slot, pageRef);
        });
      } else {
        vpEl.querySelectorAll('.page-slot').forEach(slot => {
          const pageRef = active.find(p => p.id === slot.dataset.pageId);
          if (!pageRef) return;
          const sz = pageDisplaySizePt(pageRef);
          slot.dataset.scale = String(scale);
          slot.style.width = Math.round(sz.wPt * scale) + 'px';
          slot.style.height = Math.round(sz.hPt * scale) + 'px';
          const state = renderedSlots.get(pageRef.id);
          if (state) state.renderKey = '';
          const r = slot.getBoundingClientRect();
          const vr = vpEl.getBoundingClientRect();
          if (r.bottom >= vr.top - 500 && r.top <= vr.bottom + 500) queueRenderSlot(slot, pageRef, scale);
        });
      }
      renderThumbnails();
      if (FolioState.mode === 'organize') renderOrganizeGrid();
    }

    function renderThumbnails() {
      const container = document.getElementById('thumb-list');
      if (!container) return;
      container.innerHTML = '';
      if (thumbObserver) thumbObserver.disconnect();
      const active = getActivePages();

      thumbObserver = new IntersectionObserver((entries) => {
        entries.forEach(ent => {
          if (!ent.isIntersecting) return;
          const box = ent.target;
          if (box.dataset.loaded === '1') return;
          box.dataset.loaded = '1';
          const pageRef = active.find(p => p.id === box.dataset.pageId);
          if (!pageRef) return;
          FolioPdfAdapter.getViewportForPageRef(pageRef, 0.25).then(({ page, vp }) => {
            if (!box.isConnected) return;
            const c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(vp.width)); c.height = Math.max(1, Math.round(vp.height));
            page.render({ canvasContext: c.getContext('2d', { willReadFrequently: true }), viewport: vp }).promise.then(() => {
              if (!box.isConnected) return;
              const img = document.createElement('img');
              img.src = c.toDataURL('image/jpeg', 0.72); img.alt = 'Page thumbnail';
              c.width = 0; c.height = 0;
              box.innerHTML = ''; box.appendChild(img);
            });
          }).catch(() => {});
        });
      }, { root: container, rootMargin: '200px 0px' });

      active.forEach((p, idx) => {
        const card = document.createElement('div');
        card.className = 'thumb-item' + (idx === FolioState.activePageIdx ? ' active' : '');
        const box = document.createElement('div');
        box.className = 'thumb-box'; box.dataset.pageId = p.id;
        box.innerHTML = '<span style="font-size:11px;color:#64748b;">Page ' + (idx + 1) + '</span>';
        card.appendChild(box);
        const meta = document.createElement('div');
        meta.className = 'thumb-meta'; meta.innerHTML = '<span>#' + (idx + 1) + '</span>';
        const acts = document.createElement('div'); acts.className = 'thumb-actions';
        acts.innerHTML = '<button type="button" class="mini-btn btn-ghost" title="Rotate +90">&#8635;</button>' +
          '<button type="button" class="mini-btn btn-danger" title="Delete page">&#10005;</button>';
        acts.children[0].onclick = (e) => { e.stopPropagation(); FolioOrg.rotatePage(p.id, 90); };
        acts.children[1].onclick = (e) => { e.stopPropagation(); FolioOrg.deletePage(p.id); };
        meta.appendChild(acts);
        card.appendChild(meta);
        card.onclick = () => jumpToPage(idx);
        container.appendChild(card);
        thumbObserver.observe(box);
      });
    }

    function renderOrganizeGrid() {
      const grid = document.getElementById('organize-grid');
      if (!grid) return;
      grid.innerHTML = '';
      const active = getActivePages();
      let dragSrcId = null;

      active.forEach((p, idx) => {
        const card = document.createElement('div');
        card.className = 'org-card' + (FolioState.selectedOrgPageIds.has(p.id) ? ' selected' : '');
        card.draggable = true;
        const box = document.createElement('div');
        box.className = 'thumb-box'; box.innerHTML = '<span style="color:#64748b;">Page ' + (idx + 1) + '</span>';
        card.appendChild(box);

        FolioPdfAdapter.getViewportForPageRef(p, 0.3).then(({ page, vp }) => {
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(vp.width)); c.height = Math.max(1, Math.round(vp.height));
          return page.render({ canvasContext: c.getContext('2d', { willReadFrequently: true }), viewport: vp }).promise.then(() => {
            if (!box.isConnected) return;
            const img = document.createElement('img');
            img.src = c.toDataURL('image/jpeg', 0.72); img.alt = 'Page ' + (idx + 1);
            c.width = 0; c.height = 0;
            box.innerHTML = ''; box.appendChild(img);
          });
        }).catch(() => {});

        const row1 = document.createElement('div');
        row1.className = 'thumb-meta';
        row1.innerHTML = '<strong>Page ' + (idx + 1) + '</strong><span>' + ((p.baseRotation + p.rotationDelta) % 360) + '&deg;</span>';
        card.appendChild(row1);

        const row2 = document.createElement('div'); row2.className = 'action-row';
        const bL = document.createElement('button'); bL.className = 'mini-btn btn-ghost'; bL.textContent = '◄'; bL.disabled = idx === 0;
        const bR = document.createElement('button'); bR.className = 'mini-btn btn-ghost'; bR.textContent = '►'; bR.disabled = idx === active.length - 1;
        const bRot = document.createElement('button'); bRot.className = 'mini-btn btn-ghost'; bRot.textContent = '↻';
        const bDel = document.createElement('button'); bDel.className = 'mini-btn btn-danger'; bDel.textContent = '✕';
        bL.onclick = () => FolioOrg.movePage(p.id, -1);
        bR.onclick = () => FolioOrg.movePage(p.id, 1);
        bRot.onclick = () => FolioOrg.rotatePage(p.id, 90);
        bDel.onclick = () => FolioOrg.deletePage(p.id);
        row2.append(bL, bR, bRot, bDel);
        card.appendChild(row2);

        card.addEventListener('dragstart', () => { dragSrcId = p.id; card.classList.add('dragging'); });
        card.addEventListener('dragend', () => card.classList.remove('dragging'));
        card.addEventListener('dragover', (e) => e.preventDefault());
        card.addEventListener('drop', (e) => { e.preventDefault(); if (dragSrcId && dragSrcId !== p.id) FolioOrg.reorderPageTo(dragSrcId, p.id); });
        grid.appendChild(card);
      });
    }

    function jumpToPage(idx) {
      const active = getActivePages();
      if (!active.length) return;
      const targetIdx = clamp(idx, 0, active.length - 1);
      FolioState.activePageIdx = targetIdx;
      const slot = document.querySelectorAll('.page-slot')[targetIdx];
      if (slot) slot.scrollIntoView({ behavior: 'auto', block: 'start' });
      global.FolioUI.syncPageCounter();
      renderThumbnails();
    }

    async function refreshOverlaysOnly(pageId) {
      const slot = document.querySelector('.page-slot[data-page-id="' + pageId + '"]');
      if (!slot) return;
      const pageRef = getActivePages().find(p => p.id === pageId);
      if (!pageRef) return;
      const state = renderedSlots.get(pageId);
      await renderOverlaysForPage(slot, pageRef, state ? state.vp : null);
    }

    async function getCachedPageText(pageRef) {
      const key = pageRef.sourceId + ':' + pageRef.sourcePageIndex;
      if (textContentCache.has(key)) return textContentCache.get(key);
      const { page } = await FolioPdfAdapter.getViewportForPageRef(pageRef, 1);
      const tc = await page.getTextContent();
      textContentCache.set(key, tc.items || []);
      return tc.items || [];
    }

    return {
      refreshAll, refreshOverlaysOnly, renderOrganizeGrid, renderThumbnails,
      jumpToPage, updateActivePageFromScroll, computeEffectiveScale,
      getCachedPageText, renderSearchHitsForPage
    };
  })();

  const FolioOrg = {
    rotatePage(pageId, delta) {
      const before = snapshotDocState();
      const p = FolioState.pageOrder.find(x => x.id === pageId);
      if (!p) return;
      p.rotationDelta = ((p.rotationDelta + delta) % 360 + 360) % 360;
      FolioHistory.push(before, 'Rotate page');
      FolioRenderer.refreshAll(true);
      global.FolioUI.syncAll();
    },
    deletePage(pageId) {
      const active = getActivePages();
      if (active.length <= 1) return showToast('Cannot delete the only remaining page.');
      const before = snapshotDocState();
      const p = FolioState.pageOrder.find(x => x.id === pageId);
      if (!p) return;
      p.deleted = true;
      if (FolioState.activePageIdx >= active.length - 1) FolioState.activePageIdx = Math.max(0, active.length - 2);
      FolioHistory.push(before, 'Delete page');
      FolioRenderer.refreshAll(true);
      global.FolioUI.syncAll();
    },
    movePage(pageId, dir) {
      const active = getActivePages();
      const idx = active.findIndex(p => p.id === pageId);
      const swapIdx = idx + dir;
      if (idx < 0 || swapIdx < 0 || swapIdx >= active.length) return;
      const before = snapshotDocState();
      const fullA = FolioState.pageOrder.indexOf(active[idx]);
      const fullB = FolioState.pageOrder.indexOf(active[swapIdx]);
      const tmp = FolioState.pageOrder[fullA];
      FolioState.pageOrder[fullA] = FolioState.pageOrder[fullB];
      FolioState.pageOrder[fullB] = tmp;
      FolioHistory.push(before, 'Reorder page');
      FolioRenderer.refreshAll(true);
      global.FolioUI.syncAll();
    },
    reorderPageTo(srcId, targetId) {
      const before = snapshotDocState();
      const sIdx = FolioState.pageOrder.findIndex(p => p.id === srcId);
      const tIdx = FolioState.pageOrder.findIndex(p => p.id === targetId);
      if (sIdx < 0 || tIdx < 0) return;
      const [moved] = FolioState.pageOrder.splice(sIdx, 1);
      FolioState.pageOrder.splice(tIdx, 0, moved);
      FolioHistory.push(before, 'Reorder page');
      FolioRenderer.refreshAll(true);
      global.FolioUI.syncAll();
    },
    parseRange(str, maxPage) {
      const out = new Set();
      String(str || '').split(',').forEach(part => {
        const t = part.trim();
        if (!t) return;
        const m = t.match(/^(\d+)\s*-\s*(\d+)$/);
        if (m) {
          const a = clamp(parseInt(m[1], 10), 1, maxPage), b = clamp(parseInt(m[2], 10), 1, maxPage);
          for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.add(i - 1);
        } else {
          const n = parseInt(t, 10);
          if (n >= 1 && n <= maxPage) out.add(n - 1);
        }
      });
      return Array.from(out).sort((a, b) => a - b);
    }
  };

  const FolioSearch = (function () {
    let searchRunId = 0;
    async function runSearch(query) {
      const id = ++searchRunId;
      FolioState.search.query = query;
      FolioState.search.hits = [];
      FolioState.search.currentHitIdx = -1;
      updateSearchUI();
      const q = (query || '').trim().toLowerCase();
      if (!q) { refreshVisibleHits(); return; }
      const active = getActivePages();
      for (let i = 0; i < active.length; i++) {
        if (id !== searchRunId) return;
        const pageRef = active[i];
        const items = await FolioRenderer.getCachedPageText(pageRef);
        for (const it of items) {
          const text = it.str || '';
          if (!text.toLowerCase().includes(q)) continue;
          const m = it.transform;
          const h = Math.hypot(m[2], m[3]) || it.height || 12;
          const w = it.width || (text.length * h * 0.5);
          FolioState.search.hits.push({ pageId: pageRef.id, pageIdx: i, pTL: [m[4], m[5] + h], pBR: [m[4] + w, m[5] - h * 0.2] });
        }
        if (i % 10 === 0) await new Promise(r => setTimeout(r, 0));
      }
      if (id !== searchRunId) return;
      if (FolioState.search.hits.length > 0) FolioState.search.currentHitIdx = 0;
      updateSearchUI();
      refreshVisibleHits();
      if (FolioState.search.hits.length > 0) jumpToHit(0);
    }
    function updateSearchUI() {
      const el = document.getElementById('search-count');
      if (!el) return;
      const total = FolioState.search.hits.length;
      el.textContent = (total > 0 ? FolioState.search.currentHitIdx + 1 : 0) + ' / ' + total;
    }
    function refreshVisibleHits() {
      const active = getActivePages();
      document.querySelectorAll('.page-slot').forEach(slot => {
        const p = active.find(x => x.id === slot.dataset.pageId);
        if (!p) return;
        FolioPdfAdapter.getViewportForPageRef(p, Number(slot.dataset.scale || 1)).then(({ vp }) => {
          FolioRenderer.renderSearchHitsForPage(slot, p, vp);
        }).catch(() => {});
      });
    }
    function jumpToHit(idx) {
      const hits = FolioState.search.hits;
      if (!hits.length) return;
      FolioState.search.currentHitIdx = ((idx % hits.length) + hits.length) % hits.length;
      FolioRenderer.jumpToPage(hits[FolioState.search.currentHitIdx].pageIdx);
      updateSearchUI();
      refreshVisibleHits();
    }
    return { runSearch, jumpToHit, step: (d) => jumpToHit(FolioState.search.currentHitIdx + d) };
  })();

  const FolioExport = (function () {
    function splitScriptRuns(text) {
      const runs = [];
      let cur = '', curDeva = null;
      for (const ch of text) {
        const d = isDevanagariChar(ch);
        if (curDeva === null) { curDeva = d; cur = ch; }
        else if (d === curDeva || ch === ' ') cur += ch;
        else { runs.push({ text: cur, isDeva: curDeva }); curDeva = d; cur = ch; }
      }
      if (cur) runs.push({ text: cur, isDeva: !!curDeva });
      return runs;
    }

    function drawHarfBuzzTextOnPage(pdfPage, ov, hb, sansCtx, devaCtx) {
      const { rgb } = window.PDFLib;
      const [r, g, b] = hexToRgb01(ov.color || '#111827');
      const color = rgb(r, g, b);
      const opacity = ov.opacity ?? 1;
      const fontSize = ov.fontSize || 16;

      const vxR = [ov.pTR[0] - ov.pTL[0], ov.pTR[1] - ov.pTL[1]];
      const lenR = Math.hypot(vxR[0], vxR[1]) || 1;
      const uRight = [vxR[0] / lenR, vxR[1] / lenR];
      const vxD = [ov.pBL[0] - ov.pTL[0], ov.pBL[1] - ov.pTL[1]];
      const lenD = Math.hypot(vxD[0], vxD[1]) || 1;
      const uUp = [-vxD[0] / lenD, -vxD[1] / lenD];

      const lines = String(ov.text || '').split('\n');
      for (let li = 0; li < lines.length; li++) {
        const distDown = fontSize * 0.9 + li * fontSize * 1.25;
        let baseX = ov.pTL[0] - distDown * uUp[0];
        let baseY = ov.pTL[1] - distDown * uUp[1];

        for (const run of splitScriptRuns(lines[li])) {
          const ctx = (run.isDeva && devaCtx) ? devaCtx : sansCtx;
          const buf = new hb.Buffer();
          buf.addText(run.text);
          buf.guessSegmentProperties();
          hb.shape(ctx.font, buf);
          const fScale = fontSize / ctx.upem;

          for (const gl of buf.getGlyphInfosAndPositions()) {
            const cmds = ctx.font.glyphToJson(gl.codepoint);
            if (cmds && cmds.length) {
              const gx = baseX + (gl.xOffset || 0) * fScale * uRight[0] + (gl.yOffset || 0) * fScale * uUp[0];
              const gy = baseY + (gl.xOffset || 0) * fScale * uRight[1] + (gl.yOffset || 0) * fScale * uUp[1];
              let pathStr = '';
              for (const c of cmds) {
                const v = c.values || [];
                const mapPt = (px, py) => (gx + (px * fScale) * uRight[0] + (py * fScale) * uUp[0]).toFixed(3) + ' ' + (-(gy + (px * fScale) * uRight[1] + (py * fScale) * uUp[1])).toFixed(3);
                if (c.type === 'M') pathStr += 'M' + mapPt(v[0], v[1]) + ' ';
                else if (c.type === 'L') pathStr += 'L' + mapPt(v[0], v[1]) + ' ';
                else if (c.type === 'Q') pathStr += 'Q' + mapPt(v[0], v[1]) + ' ' + mapPt(v[2], v[3]) + ' ';
                else if (c.type === 'C') pathStr += 'C' + mapPt(v[0], v[1]) + ' ' + mapPt(v[2], v[3]) + ' ' + mapPt(v[4], v[5]) + ' ';
                else if (c.type === 'Z') pathStr += 'Z ';
              }
              if (pathStr) pdfPage.drawSvgPath(pathStr, { x: 0, y: 0, scale: 1, color, opacity });
            }
            baseX += (gl.xAdvance || 0) * fScale * uRight[0] + (gl.yAdvance || 0) * fScale * uUp[0];
            baseY += (gl.xAdvance || 0) * fScale * uRight[1] + (gl.yAdvance || 0) * fScale * uUp[1];
          }
        }
      }
    }

    async function runPreCheck() {
      const active = getActivePages();
      const overlays = FolioState.overlays.filter(o => active.some(p => p.id === o.pageId));
      const sigCount = overlays.filter(o => o.kind === 'signature').length;
      const redactCount = overlays.filter(o => o.kind === 'redact').length;
      const textOverlays = overlays.filter(o => o.kind === 'text' || o.kind === 'note' || o.kind === 'replace_text');
      const hasDeva = textOverlays.some(o => containsDevanagari(o.text || ''));
      const nonWin = textOverlays.filter(o => hasNonWinAnsi(o.text || ''));

      let missingGlyphChars = [];
      if (nonWin.length > 0) {
        try {
          const hb = await FolioLibLoader.getHarfBuzz();
          const sansFace = new hb.Face(new hb.Blob(await FolioLibLoader.getFontBytes('notoSans')), 0);
          const sansFont = new hb.Font(sansFace);
          const devaFont = hasDeva ? new hb.Font(new hb.Face(new hb.Blob(await FolioLibLoader.getFontBytes('notoDeva')), 0)) : null;
          const missingSet = new Set();
          for (const ov of nonWin) {
            for (const line of String(ov.text || '').split('\n')) {
              for (const seg of splitScriptRuns(line)) {
                const buf = new hb.Buffer(); buf.addText(seg.text); buf.guessSegmentProperties();
                hb.shape(seg.isDeva && devaFont ? devaFont : sansFont, buf);
                for (const g of buf.getGlyphInfosAndPositions()) if (g.codepoint === 0) missingSet.add(seg.text);
              }
            }
          }
          missingGlyphChars = Array.from(missingSet);
        } catch (_) { missingGlyphChars = ['(Unicode check pending network font load)']; }
      }

      let metaList = [];
      const firstSrc = active[0] ? FolioState.sources.get(active[0].sourceId) : null;
      if (firstSrc && firstSrc.pdfJsDoc) {
        try {
          const meta = await firstSrc.pdfJsDoc.getMetadata();
          const info = meta.info || {};
          ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer'].forEach(k => { if (info[k]) metaList.push(k + ': ' + info[k]); });
          if (meta.metadata) metaList.push('XMP XML Stream present');
        } catch (_) {}
      }

      return { pageCount: active.length, overlayCount: overlays.length, sigCount, redactCount, hasDeva, missingGlyphChars, metaList };
    }

    async function buildPdfBytes(pageSubset, stripMeta) {
      const PDFLib = await FolioLibLoader.getPdfLib();
      const { PDFDocument, rgb, degrees, StandardFonts, PDFName } = PDFLib;
      const outDoc = await PDFDocument.create();
      const loadedSrcDocs = new Map();
      const stdFonts = {};

      async function getStdFont(fam) {
        if (stdFonts[fam]) return stdFonts[fam];
        const key = fam === 'serif' ? StandardFonts.TimesRoman : fam === 'mono' ? StandardFonts.Courier : StandardFonts.Helvetica;
        stdFonts[fam] = await outDoc.embedFont(key);
        return stdFonts[fam];
      }

      for (const [srcId, srcObj] of FolioState.sources.entries()) {
        if (pageSubset.some(p => p.sourceId === srcId)) loadedSrcDocs.set(srcId, await PDFDocument.load(srcObj.bytes, { ignoreEncryption: true }));
      }

      const relevantOverlays = FolioState.overlays.filter(o => pageSubset.some(p => p.id === o.pageId));
      const needsHarfBuzz = relevantOverlays.some(o => (o.kind === 'text' || o.kind === 'note' || o.kind === 'replace_text') && hasNonWinAnsi(o.text || ''));
      let hb = null, sansCtx = null, devaCtx = null;
      if (needsHarfBuzz) {
        hb = await FolioLibLoader.getHarfBuzz();
        const sansFace = new hb.Face(new hb.Blob(await FolioLibLoader.getFontBytes('notoSans')), 0);
        sansCtx = { face: sansFace, font: new hb.Font(sansFace), upem: sansFace.upem || 1000 };
        if (relevantOverlays.some(o => containsDevanagari(o.text || ''))) {
          const devaFace = new hb.Face(new hb.Blob(await FolioLibLoader.getFontBytes('notoDeva')), 0);
          devaCtx = { face: devaFace, font: new hb.Font(devaFace), upem: devaFace.upem || 1000 };
        }
      }

      const embeddedImgCache = new Map();
      async function embedAssetImg(dataUrl) {
        if (embeddedImgCache.has(dataUrl)) return embeddedImgCache.get(dataUrl);
        const raw = await fetch(dataUrl).then(r => r.arrayBuffer());
        const img = dataUrl.includes('image/jpeg') || dataUrl.includes('image/jpg') ? await outDoc.embedJpg(raw) : await outDoc.embedPng(raw);
        embeddedImgCache.set(dataUrl, img);
        return img;
      }

      for (let pIdx = 0; pIdx < pageSubset.length; pIdx++) {
        const pageRef = pageSubset[pIdx];
        const srcDoc = loadedSrcDocs.get(pageRef.sourceId);
        const [copiedPage] = await outDoc.copyPages(srcDoc, [pageRef.sourcePageIndex]);
        outDoc.addPage(copiedPage);
        copiedPage.setRotation(degrees((pageRef.baseRotation + pageRef.rotationDelta) % 360));

        const pageOverlays = relevantOverlays.filter(o => o.pageId === pageRef.id && o.kind !== 'redact');
        for (const ov of pageOverlays) {
          const [r, g, b] = hexToRgb01(ov.color || '#000000');
          const color = rgb(r, g, b);

          if (ov.kind === 'highlight' || ov.kind === 'rect') {
            const xs = [ov.pTL[0], ov.pTR[0], ov.pBL[0], ov.pBR[0]], ys = [ov.pTL[1], ov.pTR[1], ov.pBL[1], ov.pBR[1]];
            const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
            if (ov.kind === 'highlight') copiedPage.drawRectangle({ x: minX, y: minY, width: maxX - minX, height: maxY - minY, color, opacity: ov.opacity ?? 0.35 });
            else copiedPage.drawRectangle({ x: minX, y: minY, width: maxX - minX, height: maxY - minY, borderColor: color, borderWidth: ov.strokeWidth || 2, opacity: ov.opacity ?? 1 });
          } else if (ov.kind === 'circle') {
            const xs = [ov.pTL[0], ov.pTR[0], ov.pBL[0], ov.pBR[0]], ys = [ov.pTL[1], ov.pTR[1], ov.pBL[1], ov.pBR[1]];
            const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
            copiedPage.drawEllipse({ x: (minX + maxX) / 2, y: (minY + maxY) / 2, xScale: (maxX - minX) / 2, yScale: (maxY - minY) / 2, borderColor: color, borderWidth: ov.strokeWidth || 2, opacity: ov.opacity ?? 1 });
          } else if (ov.kind === 'ink' || ov.kind === 'arrow') {
            const pts = ov.rawPoints || [];
            for (let i = 1; i < pts.length; i++) copiedPage.drawLine({ start: { x: pts[i - 1][0], y: pts[i - 1][1] }, end: { x: pts[i][0], y: pts[i][1] }, thickness: ov.strokeWidth || 2.5, color, opacity: ov.opacity ?? 1 });
            if (ov.kind === 'arrow' && pts.length >= 2) {
              const p0 = pts[0], p1 = pts[pts.length - 1], ang = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]), headLen = Math.max(8, (ov.strokeWidth || 2.5) * 4);
              copiedPage.drawLine({ start: { x: p1[0], y: p1[1] }, end: { x: p1[0] - headLen * Math.cos(ang - Math.PI / 6), y: p1[1] - headLen * Math.sin(ang - Math.PI / 6) }, thickness: ov.strokeWidth || 2.5, color });
              copiedPage.drawLine({ start: { x: p1[0], y: p1[1] }, end: { x: p1[0] - headLen * Math.cos(ang + Math.PI / 6), y: p1[1] - headLen * Math.sin(ang + Math.PI / 6) }, thickness: ov.strokeWidth || 2.5, color });
            }
          } else if (ov.kind === 'image' || ov.kind === 'signature') {
            const img = await embedAssetImg(ov.assetDataUrl);
            const wPt = Math.hypot(ov.pTR[0] - ov.pTL[0], ov.pTR[1] - ov.pTL[1]);
            const hPt = Math.hypot(ov.pBL[0] - ov.pTL[0], ov.pBL[1] - ov.pTL[1]);
            const angleDeg = Math.round(Math.atan2(ov.pBR[1] - ov.pBL[1], ov.pBR[0] - ov.pBL[0]) * 180 / Math.PI);
            copiedPage.drawImage(img, { x: ov.pBL[0], y: ov.pBL[1], width: wPt, height: hPt, rotate: degrees(angleDeg), opacity: ov.opacity ?? 1 });
          } else if (ov.kind === 'text' || ov.kind === 'replace_text') {
            if (ov.kind === 'replace_text' && ov.bgColor) {
              const xs = [ov.pTL[0], ov.pTR[0], ov.pBL[0], ov.pBR[0]], ys = [ov.pTL[1], ov.pTR[1], ov.pBL[1], ov.pBR[1]];
              const [br, bg, bb] = hexToRgb01(ov.bgColor);
              copiedPage.drawRectangle({ x: Math.min(...xs) - 2, y: Math.min(...ys) - 2, width: Math.max(...xs) - Math.min(...xs) + 4, height: Math.max(...ys) - Math.min(...ys) + 4, color: rgb(br, bg, bb) });
            }
            const txt = String(ov.text || '');
            if (hasNonWinAnsi(txt)) drawHarfBuzzTextOnPage(copiedPage, ov, hb, sansCtx, devaCtx);
            else {
              const font = await getStdFont(ov.fontFamily || 'sans');
              const fontSize = ov.fontSize || 16;
              const angleDeg = Math.round(Math.atan2(ov.pTR[1] - ov.pTL[1], ov.pTR[0] - ov.pTL[0]) * 180 / Math.PI);
              const vxD = [ov.pBL[0] - ov.pTL[0], ov.pBL[1] - ov.pTL[1]], lenD = Math.hypot(vxD[0], vxD[1]) || 1;
              const uDown = [vxD[0] / lenD, vxD[1] / lenD];
              txt.split('\n').forEach((line, li) => {
                const dist = fontSize * 0.9 + li * fontSize * 1.25;
                copiedPage.drawText(line, { x: ov.pTL[0] + dist * uDown[0], y: ov.pTL[1] + dist * uDown[1], size: fontSize, font, color, rotate: degrees(angleDeg), opacity: ov.opacity ?? 1 });
              });
            }
          } else if (ov.kind === 'note') {
            const xs = [ov.pTL[0], ov.pTR[0], ov.pBL[0], ov.pBR[0]], ys = [ov.pTL[1], ov.pTR[1], ov.pBL[1], ov.pBR[1]];
            const minX = Math.min(...xs), minY = Math.min(...ys);
            copiedPage.drawRectangle({ x: minX, y: minY, width: 20, height: 20, color: rgb(0.98, 0.75, 0.14), borderColor: rgb(0.7, 0.33, 0.04), borderWidth: 1 });
            if (ov.text) {
              const font = await getStdFont('sans');
              if (!hasNonWinAnsi(ov.text)) copiedPage.drawText(String(ov.text).slice(0, 80), { x: minX + 24, y: minY + 6, size: 10, font, color: rgb(0.1, 0.1, 0.1) });
            }
          }
        }
      }

      // Apply AcroForm values if any
      if (Object.keys(FolioState.formFields).length && global.FolioP1 && global.FolioP1.FolioForms) {
        try {
          const tempBytes = await outDoc.save();
          const filledBytes = await global.FolioP1.FolioForms.fillAndFlatten(tempBytes, FolioState.formFields, true);
          const reloaded = await PDFDocument.load(filledBytes);
          return await finalizeRedactionsAndMeta(reloaded, pageSubset, stripMeta);
        } catch (_) {}
      }

      return await finalizeRedactionsAndMeta(outDoc, pageSubset, stripMeta);
    }

    async function finalizeRedactionsAndMeta(outDoc, pageSubset, stripMeta) {
      const { PDFName } = window.PDFLib;
      const redactItems = FolioState.overlays.filter(o => o.kind === 'redact' && pageSubset.some(p => p.id === o.pageId));
      let bytes = await outDoc.save();

      if (redactItems.length && global.FolioP1 && global.FolioP1.FolioRedact) {
        const pdfjs = await FolioLibLoader.getPdfJs();
        const jsDoc = await pdfjs.getDocument({ data: bytes.slice(), isOffscreenCanvasSupported: false }).promise;
        const redactions = [];
        for (let i = 0; i < pageSubset.length; i++) {
          const pageRef = pageSubset[i];
          const pReds = redactItems.filter(r => r.pageId === pageRef.id);
          if (!pReds.length) continue;
          const jsPage = await jsDoc.getPage(i + 1);
          const vp1 = jsPage.getViewport({ scale: 1 });
          pReds.forEach(r => {
            const box = [r.pTL, r.pTR, r.pBL, r.pBR].map(pt => applyMat(vp1.transform, pt[0], pt[1]));
            const xs = box.map(p => p[0]), ys = box.map(p => p[1]);
            redactions.push({ pageIndex: i, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
          });
        }
        const res = await global.FolioP1.FolioRedact.exportVerifiedRedaction(bytes, redactions, []);
        return res.bytes;
      }

      if (stripMeta) {
        outDoc.setTitle(''); outDoc.setAuthor(''); outDoc.setSubject(''); outDoc.setKeywords([]); outDoc.setCreator(''); outDoc.setProducer('');
        if (outDoc.context.trailerInfo.Info) delete outDoc.context.trailerInfo.Info;
        outDoc.catalog.delete(PDFName.of('Metadata'));
        bytes = await outDoc.save();
      }
      return bytes;
    }

    function downloadBytes(bytes, fileName) {
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = fileName || 'folio-export.pdf';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }

    return { runPreCheck, buildPdfBytes, downloadBytes };
  })();

  global.FolioPdfAdapter = FolioPdfAdapter;
  global.FolioRenderer = FolioRenderer;
  global.FolioOrg = FolioOrg;
  global.FolioSearch = FolioSearch;
  global.FolioExport = FolioExport;
})(window);
