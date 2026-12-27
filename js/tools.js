/* ==========================================================================
   FOLIO — INTERACTIVE TOOLS (Select, Text, Replace Text, Redact, Ink, Sign)
   ========================================================================== */
(function (global) {
  'use strict';
  const C = global.FolioCore;
  const { uid, applyMat, invMat, showToast, FolioState, getActivePages, snapshotDocState, FolioHistory } = C;

  const FolioTools = (function () {
    function setTool(toolName) {
      FolioState.tool = toolName;
      if (toolName !== 'select') FolioState.selectedOverlayId = null;
      global.FolioUI.syncToolButtons();
      global.FolioUI.syncInspector();
    }

    function openTextEditor(initialText, onCommit) {
      const modal = document.getElementById('text-modal');
      const input = document.getElementById('txt-modal-input');
      const btnSave = document.getElementById('btn-txt-modal-save');
      input.value = initialText || '';
      modal.classList.remove('hidden');
      setTimeout(() => input.focus(), 30);
      function cleanup() { modal.classList.add('hidden'); btnSave.removeEventListener('click', save); }
      function save() { const val = input.value; cleanup(); onCommit(val); }
      btnSave.addEventListener('click', save);
    }

    async function makeOverlayCornersFromVisual(pageRef, scale, vx, vy, vw, vh) {
      const { vp } = await global.FolioPdfAdapter.getViewportForPageRef(pageRef, scale);
      const inv = invMat(vp.transform);
      return {
        pTL: applyMat(inv, vx, vy), pTR: applyMat(inv, vx + vw, vy),
        pBL: applyMat(inv, vx, vy + vh), pBR: applyMat(inv, vx + vw, vy + vh)
      };
    }

    async function placeAssetOnActivePage(kind, dataUrl, wPx, hPx) {
      const active = getActivePages();
      if (!active.length) return;
      const pageRef = active[C.clamp(FolioState.activePageIdx, 0, active.length - 1)];
      const scale = global.FolioRenderer.computeEffectiveScale();
      const targetW = Math.min(220, Math.max(80, wPx || 160));
      const targetH = Math.max(30, targetW * ((wPx && hPx) ? (hPx / wPx) : 0.4));
      const corners = await makeOverlayCornersFromVisual(pageRef, scale, 48 * scale, 64 * scale, targetW * scale, targetH * scale);
      const before = snapshotDocState();
      const ov = { id: uid(), pageId: pageRef.id, kind, ...corners, assetDataUrl: dataUrl, opacity: 1 };
      FolioState.overlays.push(ov);
      FolioState.selectedOverlayId = ov.id;
      FolioState.tool = 'select';
      FolioHistory.push(before, 'Insert ' + kind);
      await global.FolioRenderer.refreshOverlaysOnly(pageRef.id);
      global.FolioUI.syncAll();
    }

    function sampleCanvasBgHex(slotEl, vx, vy) {
      try {
        const c = slotEl.querySelector('canvas.page-canvas');
        if (!c) return '#ffffff';
        const dpr = c.width / Math.max(1, slotEl.clientWidth);
        const px = Math.max(0, Math.min(c.width - 1, Math.round(vx * dpr)));
        const py = Math.max(0, Math.min(c.height - 1, Math.round(vy * dpr)));
        const d = c.getContext('2d', { willReadFrequently: true }).getImageData(px, py, 1, 1).data;
        return '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('');
      } catch (_) { return '#ffffff'; }
    }

    function bindPageInteractions(slotEl, pageRef) {
      const layer = slotEl.querySelector('.overlay-layer');
      let mode = null, startX = 0, startY = 0, targetOv = null, beforeSnap = null, origCorners = null, origPoints = null, previewEl = null, rawStrokePts = [];

      function getLocalXY(e) {
        const rect = slotEl.getBoundingClientRect();
        return [e.clientX - rect.left, e.clientY - rect.top];
      }

      layer.addEventListener('pointerdown', async (e) => {
        if (FolioState.compare.open) return;
        const scale = Number(slotEl.dataset.scale || 1);
        const [lx, ly] = getLocalXY(e);
        const ovItem = e.target.closest('.ov-item');

        if (FolioState.tool === 'select') {
          if (!ovItem) {
            if (FolioState.selectedOverlayId) {
              FolioState.selectedOverlayId = null;
              global.FolioRenderer.refreshOverlaysOnly(pageRef.id);
              global.FolioUI.syncInspector();
            }
            return;
          }
          e.preventDefault();
          const ovId = ovItem.dataset.ovId;
          FolioState.selectedOverlayId = ovId;
          targetOv = FolioState.overlays.find(o => o.id === ovId);
          if (!targetOv) return;
          beforeSnap = snapshotDocState();
          startX = lx; startY = ly;
          origCorners = targetOv.pTL ? { pTL: targetOv.pTL.slice(), pTR: targetOv.pTR.slice(), pBL: targetOv.pBL.slice(), pBR: targetOv.pBR.slice() } : null;
          origPoints = targetOv.rawPoints ? targetOv.rawPoints.map(p => p.slice()) : null;
          mode = e.target.dataset.handle === 'se' ? 'resize' : 'drag';
          layer.setPointerCapture(e.pointerId);
          await global.FolioRenderer.refreshOverlaysOnly(pageRef.id);
          global.FolioUI.syncInspector();
          return;
        }

        // Visual Text Replacement: click on existing PDF text run
        if (FolioState.tool === 'replace_text') {
          e.preventDefault();
          const { vp } = await global.FolioPdfAdapter.getViewportForPageRef(pageRef, scale);
          const items = await global.FolioRenderer.getCachedPageText(pageRef);
          let matched = null;
          for (const it of items) {
            if (!it.str || !it.str.trim()) continue;
            const m = it.transform;
            const h = Math.hypot(m[2], m[3]) || it.height || 12;
            const w = it.width || (it.str.length * h * 0.5);
            const tl = applyMat(vp.transform, m[4], m[5] + h);
            const br = applyMat(vp.transform, m[4] + w, m[5] - h * 0.25);
            const minX = Math.min(tl[0], br[0]) - 4, maxX = Math.max(tl[0], br[0]) + 4;
            const minY = Math.min(tl[1], br[1]) - 4, maxY = Math.max(tl[1], br[1]) + 4;
            if (lx >= minX && lx <= maxX && ly >= minY && ly <= maxY) {
              matched = { str: it.str, minX: minX + 4, minY: minY + 4, w: Math.max(20, maxX - minX - 8), h: Math.max(12, maxY - minY - 8), fontSize: Math.max(8, Math.round(h)) };
              break;
            }
          }
          if (!matched) { showToast('Click directly on a PDF text line to replace it.'); return; }
          const bgHex = sampleCanvasBgHex(slotEl, Math.max(0, matched.minX - 2), Math.max(0, matched.minY - 2));
          openTextEditor(matched.str, async (val) => {
            if (val === matched.str) return;
            const before = snapshotDocState();
            const corners = await makeOverlayCornersFromVisual(pageRef, scale, matched.minX, matched.minY, Math.max(matched.w, val.length * matched.fontSize * 0.6 * scale), matched.h);
            const ov = { id: uid(), pageId: pageRef.id, kind: 'replace_text', ...corners, text: val, fontSize: matched.fontSize, fontFamily: 'sans', color: '#111827', bgColor: bgHex, opacity: 1 };
            FolioState.overlays.push(ov);
            FolioState.selectedOverlayId = ov.id;
            FolioState.tool = 'select';
            FolioHistory.push(before, 'Replace PDF text');
            await global.FolioRenderer.refreshOverlaysOnly(pageRef.id);
            global.FolioUI.syncAll();
          });
          return;
        }

        e.preventDefault();
        startX = lx; startY = ly;
        layer.setPointerCapture(e.pointerId);

        if (FolioState.tool === 'text' || FolioState.tool === 'note') { mode = 'clickCreate'; return; }

        if (FolioState.tool === 'ink') {
          mode = 'ink';
          const { vp } = await global.FolioPdfAdapter.getViewportForPageRef(pageRef, scale);
          rawStrokePts = [applyMat(invMat(vp.transform), lx, ly)];
          const svgNS = 'http://www.w3.org/2000/svg';
          previewEl = document.createElementNS(svgNS, 'svg');
          previewEl.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';
          const poly = document.createElementNS(svgNS, 'polyline');
          poly.setAttribute('fill', 'none'); poly.setAttribute('stroke', FolioState.toolProps.color);
          poly.setAttribute('stroke-width', String(FolioState.toolProps.strokeWidth * scale));
          poly.setAttribute('stroke-linecap', 'round'); poly.setAttribute('points', lx + ',' + ly);
          previewEl.appendChild(poly); layer.appendChild(previewEl);
        } else if (['highlight', 'rect', 'circle', 'arrow', 'redact'].includes(FolioState.tool)) {
          mode = FolioState.tool === 'arrow' ? 'arrow' : 'drawBox';
          previewEl = document.createElement('div');
          const borderCol = FolioState.tool === 'redact' ? '#ef4444' : 'var(--accent)';
          const bgCol = FolioState.tool === 'redact' ? 'rgba(0,0,0,0.65)' : 'rgba(91,141,239,0.14)';
          previewEl.style.cssText = `position:absolute;border:1.5px dashed ${borderCol};background:${bgCol};pointer-events:none;left:${lx}px;top:${ly}px;`;
          layer.appendChild(previewEl);
        }
      });

      layer.addEventListener('pointermove', async (e) => {
        if (!mode) return;
        const scale = Number(slotEl.dataset.scale || 1);
        const [lx, ly] = getLocalXY(e);

        if (mode === 'drag' && targetOv) {
          const { vp } = await global.FolioPdfAdapter.getViewportForPageRef(pageRef, scale);
          const inv = invMat(vp.transform);
          const p0 = applyMat(inv, startX, startY), p1 = applyMat(inv, lx, ly);
          const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
          if (origCorners) {
            ['pTL', 'pTR', 'pBL', 'pBR'].forEach(k => { targetOv[k] = [origCorners[k][0] + dx, origCorners[k][1] + dy]; });
          } else if (origPoints) {
            targetOv.rawPoints = origPoints.map(pt => [pt[0] + dx, pt[1] + dy]);
          }
          global.FolioRenderer.refreshOverlaysOnly(pageRef.id);
        } else if (mode === 'resize' && targetOv && origCorners) {
          const { vp } = await global.FolioPdfAdapter.getViewportForPageRef(pageRef, scale);
          const inv = invMat(vp.transform);
          const tlPx = applyMat(vp.transform, origCorners.pTL[0], origCorners.pTL[1]);
          const brPx = applyMat(vp.transform, origCorners.pBR[0], origCorners.pBR[1]);
          const newW = Math.max(24, brPx[0] - tlPx[0] + (lx - startX)), newH = Math.max(18, brPx[1] - tlPx[1] + (ly - startY));
          targetOv.pTR = applyMat(inv, tlPx[0] + newW, tlPx[1]);
          targetOv.pBL = applyMat(inv, tlPx[0], tlPx[1] + newH);
          targetOv.pBR = applyMat(inv, tlPx[0] + newW, tlPx[1] + newH);
          global.FolioRenderer.refreshOverlaysOnly(pageRef.id);
        } else if ((mode === 'drawBox' || mode === 'arrow') && previewEl) {
          previewEl.style.left = Math.min(startX, lx) + 'px'; previewEl.style.top = Math.min(startY, ly) + 'px';
          previewEl.style.width = Math.max(4, Math.abs(lx - startX)) + 'px';
          previewEl.style.height = Math.max(4, Math.abs(ly - startY)) + 'px';
        } else if (mode === 'ink' && previewEl) {
          const { vp } = await global.FolioPdfAdapter.getViewportForPageRef(pageRef, scale);
          rawStrokePts.push(applyMat(invMat(vp.transform), lx, ly));
          const poly = previewEl.querySelector('polyline');
          poly.setAttribute('points', poly.getAttribute('points') + ' ' + lx + ',' + ly);
        }
      });

      layer.addEventListener('pointerup', async (e) => {
        if (!mode) return;
        const curMode = mode; mode = null;
        if (previewEl) { previewEl.remove(); previewEl = null; }
        const scale = Number(slotEl.dataset.scale || 1);
        const [lx, ly] = getLocalXY(e);

        if (curMode === 'drag' || curMode === 'resize') {
          if (Math.hypot(lx - startX, ly - startY) > 1.5 && beforeSnap) FolioHistory.push(beforeSnap, curMode === 'drag' ? 'Move overlay' : 'Resize overlay');
          targetOv = null; beforeSnap = null; return;
        }
        if (curMode === 'clickCreate') {
          const kind = FolioState.tool;
          openTextEditor('', async (val) => {
            if (!val.trim()) return;
            const before = snapshotDocState();
            const wPx = kind === 'note' ? 28 * scale : Math.max(120 * scale, Math.min(340 * scale, val.length * FolioState.toolProps.fontSize * 0.65 * scale));
            const hPx = kind === 'note' ? 28 * scale : Math.max(26 * scale, val.split('\n').length * FolioState.toolProps.fontSize * 1.3 * scale);
            const corners = await makeOverlayCornersFromVisual(pageRef, scale, startX, startY, wPx, hPx);
            const ov = { id: uid(), pageId: pageRef.id, kind, ...corners, text: val, fontSize: FolioState.toolProps.fontSize, fontFamily: FolioState.toolProps.fontFamily, color: FolioState.toolProps.color, opacity: 1 };
            FolioState.overlays.push(ov); FolioState.selectedOverlayId = ov.id; FolioState.tool = 'select';
            FolioHistory.push(before, 'Add ' + kind);
            await global.FolioRenderer.refreshOverlaysOnly(pageRef.id); global.FolioUI.syncAll();
          });
          return;
        }
        if (curMode === 'drawBox') {
          const x = Math.min(startX, lx), y = Math.min(startY, ly), w = Math.abs(lx - startX), h = Math.abs(ly - startY);
          if (w < 6 || h < 6) return;
          const before = snapshotDocState();
          const corners = await makeOverlayCornersFromVisual(pageRef, scale, x, y, w, h);
          const kind = FolioState.tool;
          const ov = { id: uid(), pageId: pageRef.id, kind, ...corners, color: kind === 'highlight' ? FolioState.toolProps.highlightColor : FolioState.toolProps.color, opacity: kind === 'highlight' ? 0.35 : 1, strokeWidth: FolioState.toolProps.strokeWidth };
          FolioState.overlays.push(ov); FolioState.selectedOverlayId = ov.id;
          FolioHistory.push(before, 'Add ' + kind);
          await global.FolioRenderer.refreshOverlaysOnly(pageRef.id); global.FolioUI.syncAll();
        } else if (curMode === 'arrow') {
          if (Math.hypot(lx - startX, ly - startY) < 8) return;
          const { vp } = await global.FolioPdfAdapter.getViewportForPageRef(pageRef, scale);
          const inv = invMat(vp.transform);
          const before = snapshotDocState();
          const ov = { id: uid(), pageId: pageRef.id, kind: 'arrow', rawPoints: [applyMat(inv, startX, startY), applyMat(inv, lx, ly)], color: FolioState.toolProps.color, strokeWidth: FolioState.toolProps.strokeWidth, opacity: 1 };
          FolioState.overlays.push(ov); FolioState.selectedOverlayId = ov.id;
          FolioHistory.push(before, 'Add arrow');
          await global.FolioRenderer.refreshOverlaysOnly(pageRef.id); global.FolioUI.syncAll();
        } else if (curMode === 'ink') {
          if (rawStrokePts.length < 2) return;
          const before = snapshotDocState();
          const ov = { id: uid(), pageId: pageRef.id, kind: 'ink', rawPoints: rawStrokePts.slice(), color: FolioState.toolProps.color, strokeWidth: FolioState.toolProps.strokeWidth, opacity: 1 };
          FolioState.overlays.push(ov); FolioState.selectedOverlayId = ov.id;
          FolioHistory.push(before, 'Draw ink');
          await global.FolioRenderer.refreshOverlaysOnly(pageRef.id); global.FolioUI.syncAll();
        }
      });

      layer.addEventListener('dblclick', (e) => {
        const ovItem = e.target.closest('.ov-item');
        if (!ovItem) return;
        const ov = FolioState.overlays.find(o => o.id === ovItem.dataset.ovId);
        if (ov && (ov.kind === 'text' || ov.kind === 'note' || ov.kind === 'replace_text')) {
          openTextEditor(ov.text || '', (val) => {
            const before = snapshotDocState(); ov.text = val;
            FolioHistory.push(before, 'Edit text');
            global.FolioRenderer.refreshOverlaysOnly(pageRef.id); global.FolioUI.syncInspector();
          });
        }
      });
    }

    function deleteSelectedOverlay() {
      if (!FolioState.selectedOverlayId) return;
      const ov = FolioState.overlays.find(o => o.id === FolioState.selectedOverlayId);
      if (!ov) return;
      const before = snapshotDocState();
      FolioState.overlays = FolioState.overlays.filter(o => o.id !== ov.id);
      FolioState.selectedOverlayId = null;
      FolioHistory.push(before, 'Delete annotation');
      global.FolioRenderer.refreshOverlaysOnly(ov.pageId);
      global.FolioUI.syncAll();
    }

    function duplicateSelectedOverlay() {
      if (!FolioState.selectedOverlayId) return;
      const ov = FolioState.overlays.find(o => o.id === FolioState.selectedOverlayId);
      if (!ov) return;
      const before = snapshotDocState();
      const copy = C.deepClone(ov); copy.id = uid();
      if (copy.pTL) ['pTL', 'pTR', 'pBL', 'pBR'].forEach(k => { copy[k][0] += 12; copy[k][1] -= 12; });
      else if (copy.rawPoints) copy.rawPoints = copy.rawPoints.map(p => [p[0] + 12, p[1] - 12]);
      FolioState.overlays.push(copy); FolioState.selectedOverlayId = copy.id;
      FolioHistory.push(before, 'Duplicate annotation');
      global.FolioRenderer.refreshOverlaysOnly(ov.pageId);
      global.FolioUI.syncAll();
    }

    return { setTool, bindPageInteractions, placeAssetOnActivePage, deleteSelectedOverlay, duplicateSelectedOverlay, openTextEditor };
  })();

  const FolioSignatures = (function () {
    let padColor = '#0F172A', hasInk = false;
    function initPad() {
      const canvas = document.getElementById('sig-pad');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      let drawing = false, lastX = 0, lastY = 0;
      const pt = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * (canvas.width / r.width), (e.clientY - r.top) * (canvas.height / r.height)]; };
      canvas.addEventListener('pointerdown', (e) => { drawing = true; hasInk = true; [lastX, lastY] = pt(e); canvas.setPointerCapture(e.pointerId); });
      canvas.addEventListener('pointermove', (e) => {
        if (!drawing) return;
        const [x, y] = pt(e);
        ctx.strokeStyle = padColor; ctx.lineWidth = 3.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath(); ctx.moveTo(lastX, lastY); ctx.lineTo(x, y); ctx.stroke();
        [lastX, lastY] = [x, y];
      });
      canvas.addEventListener('pointerup', () => { drawing = false; });
      document.getElementById('btn-sig-clear').onclick = () => { ctx.clearRect(0, 0, canvas.width, canvas.height); hasInk = false; };
      document.querySelectorAll('#sig-colors .swatch').forEach(sw => {
        sw.onclick = () => { document.querySelectorAll('#sig-colors .swatch').forEach(x => x.classList.remove('active')); sw.classList.add('active'); padColor = sw.dataset.sigColor; };
      });
    }
    function renderTextToPng(text, styleMode, color) {
      const c = document.createElement('canvas'); c.width = 480; c.height = 140;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (styleMode === 'stamp') {
        ctx.strokeStyle = color; ctx.lineWidth = 6; ctx.strokeRect(10, 14, 460, 112);
        ctx.fillStyle = color; ctx.font = 'bold 46px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(text.toUpperCase(), 240, 72);
      } else {
        ctx.fillStyle = color || '#0F172A'; ctx.font = 'italic 54px Georgia, serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(text, 240, 72);
      }
      const url = c.toDataURL('image/png'); c.width = 0; c.height = 0; return url;
    }
    async function refreshSavedList() {
      const assets = await global.FolioStorage.listAssets();
      document.getElementById('saved-count').textContent = String(assets.length);
      const grid = document.getElementById('saved-assets-grid');
      grid.innerHTML = '';
      if (!assets.length) { grid.innerHTML = '<div style="color:var(--text-2);font-size:12px;">No saved signatures or stamps yet.</div>'; return; }
      assets.forEach(a => {
        const card = document.createElement('div'); card.className = 'saved-asset-card';
        card.innerHTML = '<div class="saved-asset-preview"><img src="' + a.dataUrl + '" alt="' + C.escHtml(a.label) + '"></div>' +
          '<div style="font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + C.escHtml(a.label) + '</div>' +
          '<div class="action-row"><button type="button" class="mini-btn btn-primary" style="flex:1;">Use</button><button type="button" class="mini-btn btn-danger">Del</button></div>';
        card.querySelectorAll('button')[0].onclick = () => { document.getElementById('sig-modal').classList.add('hidden'); FolioTools.placeAssetOnActivePage('signature', a.dataUrl, 220, 80); };
        card.querySelectorAll('button')[1].onclick = async () => { await global.FolioStorage.deleteAsset(a.id); await refreshSavedList(); showToast('Deleted saved asset'); };
        grid.appendChild(card);
      });
    }
    async function saveAssetToLibrary(label, dataUrl) { await global.FolioStorage.saveAsset({ id: uid(), label, dataUrl, createdAt: Date.now() }); await refreshSavedList(); showToast('Saved locally: ' + label); }
    function open() { refreshSavedList(); document.getElementById('sig-modal').classList.remove('hidden'); }
    function bindEvents() {
      initPad();
      document.querySelectorAll('[data-sig-tab]').forEach(btn => {
        btn.onclick = () => {
          document.querySelectorAll('[data-sig-tab]').forEach(b => b.classList.remove('active')); btn.classList.add('active');
          ['draw', 'type', 'stamp', 'saved'].forEach(t => document.getElementById('sig-pane-' + t).classList.toggle('hidden', t !== btn.dataset.sigTab));
        };
      });
      document.getElementById('btn-sig-save').onclick = () => { if (!hasInk) return showToast('Draw a signature first.'); saveAssetToLibrary('Drawn Signature', document.getElementById('sig-pad').toDataURL('image/png')); };
      document.getElementById('btn-sig-place').onclick = () => { if (!hasInk) return showToast('Draw a signature first.'); const url = document.getElementById('sig-pad').toDataURL('image/png'); document.getElementById('sig-modal').classList.add('hidden'); FolioTools.placeAssetOnActivePage('signature', url, 220, 85); };
      document.getElementById('btn-sig-type-save').onclick = () => { const v = document.getElementById('sig-type-input').value.trim(); if (!v) return showToast('Type a signature first.'); saveAssetToLibrary(v, renderTextToPng(v, 'sig', '#0F172A')); };
      document.getElementById('btn-sig-type-place').onclick = () => { const v = document.getElementById('sig-type-input').value.trim(); if (!v) return showToast('Type a signature first.'); document.getElementById('sig-modal').classList.add('hidden'); FolioTools.placeAssetOnActivePage('signature', renderTextToPng(v, 'sig', '#0F172A'), 220, 68); };
      document.querySelectorAll('[data-stamp]').forEach(btn => {
        btn.onclick = () => { document.getElementById('sig-modal').classList.add('hidden'); FolioTools.placeAssetOnActivePage('signature', renderTextToPng(btn.dataset.stamp, 'stamp', btn.dataset.stampColor), 190, 60); };
      });
      document.getElementById('btn-custom-stamp-save').onclick = () => { const v = document.getElementById('custom-stamp-text').value.trim(); if (!v) return showToast('Enter stamp text first.'); saveAssetToLibrary('Stamp: ' + v, renderTextToPng(v, 'stamp', '#2563EB')); };
      document.getElementById('btn-custom-stamp-place').onclick = () => { const v = document.getElementById('custom-stamp-text').value.trim(); if (!v) return showToast('Enter stamp text first.'); document.getElementById('sig-modal').classList.add('hidden'); FolioTools.placeAssetOnActivePage('signature', renderTextToPng(v, 'stamp', '#2563EB'), 190, 60); };
    }
    return { open, bindEvents };
  })();

  global.FolioTools = FolioTools;
  global.FolioSignatures = FolioSignatures;
})(window);
