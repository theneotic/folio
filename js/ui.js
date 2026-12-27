/* ==========================================================================
   FOLIO — UI CONTROLLER, COMMAND PALETTE, MODALS & MULTI-FORMAT ROUTING
   ========================================================================== */
(function (global) {
  'use strict';
  const C = global.FolioCore;
  const { escHtml, clamp, showToast, FolioNetGuard, FolioState, getActivePages, snapshotDocState, applyDocSnapshot, FolioHistory } = C;

  const FolioUI = (function () {
    let loadingCancelFn = null;
    let mergerInstance = null;

    function openNonPdfMode(title, mountFn) {
      document.getElementById('empty-view').classList.add('hidden');
      document.getElementById('error-view').classList.add('hidden');
      document.getElementById('doc-viewport').classList.add('hidden');
      document.getElementById('organize-grid').classList.add('hidden');
      document.getElementById('merger-view').classList.add('hidden');
      document.getElementById('rail-left').classList.add('hidden');
      document.getElementById('rail-right').classList.add('hidden');
      document.getElementById('stage-float-bar').classList.add('hidden');
      const view = document.getElementById('adapter-view');
      view.innerHTML = '';
      view.classList.remove('hidden');
      document.getElementById('doc-title-label').textContent = title;
      mountFn(view);
    }

    function openMergerMode() {
      document.getElementById('empty-view').classList.add('hidden');
      document.getElementById('error-view').classList.add('hidden');
      document.getElementById('doc-viewport').classList.add('hidden');
      document.getElementById('organize-grid').classList.add('hidden');
      document.getElementById('adapter-view').classList.add('hidden');
      document.getElementById('rail-left').classList.add('hidden');
      document.getElementById('rail-right').classList.add('hidden');
      document.getElementById('stage-float-bar').classList.add('hidden');
      document.querySelectorAll('#mode-tabs .seg-tab').forEach(t => {
        const active = t.dataset.mode === 'merge';
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', String(active));
      });
      const view = document.getElementById('merger-view');
      view.classList.remove('hidden');
      if (!mergerInstance && global.FolioMerger) mergerInstance = new global.FolioMerger({});
      if (mergerInstance) mergerInstance.render(view);
    }

    async function handleFileOpen(file) {
      if (!file) return;
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (ext === 'pdf') {
        const buf = new Uint8Array(await file.arrayBuffer());
        await global.FolioPdfAdapter.openPrimaryBytes(buf, file.name, null);
      } else if (['png', 'jpg', 'jpeg', 'webp'].includes(ext) && global.FolioP1) {
        openNonPdfMode(file.name, (el) => global.FolioP1.FolioImageAdapter.open(file, el));
      } else if (['txt', 'md', 'markdown'].includes(ext) && global.FolioP1) {
        const text = await file.text();
        openNonPdfMode(file.name, (el) => {
          global.FolioP1.FolioTextMdAdapter.open(text, ext === 'txt' ? 'txt' : 'md');
          global.FolioP1.FolioTextMdAdapter.mount(el);
        });
      } else if (ext === 'docx' && global.FolioOfficeAdapters) {
        openNonPdfMode(file.name, async (el) => {
          const a = new global.FolioOfficeAdapters.DocxAdapter({});
          await a.openFile(file);
          a.render(el);
        });
      } else if ((ext === 'csv' || ext === 'xlsx') && global.FolioOfficeAdapters) {
        openNonPdfMode(file.name, async (el) => {
          const a = new global.FolioOfficeAdapters.SheetAdapter({});
          await a.openFile(file);
          a.render(el);
        });
      } else if (ext === 'pptx' && global.FolioOfficeAdapters) {
        openNonPdfMode(file.name, async (el) => {
          const a = new global.FolioOfficeAdapters.PptxAdapter({});
          await a.openFile(file);
          a.render(el);
        });
      } else {
        showError('Unsupported file format: .' + ext);
      }
    }

    function getCommands() {
      const hasDoc = getActivePages().length > 0;
      const hasSel = !!FolioState.selectedOverlayId;
      return [
        { label: 'Open File (PDF, Image, MD, DOCX, XLSX, PPTX)', kbd: 'Ctrl+O', run: () => document.getElementById('file-input-main').click() },
        { label: 'Create Blank PDF', kbd: '', run: () => global.FolioPdfAdapter.createBlankPdf() },
        { label: 'New Markdown / Text Note', kbd: '', run: () => openNonPdfMode('Untitled.md', (el) => { global.FolioP1.FolioTextMdAdapter.open('# Untitled Note\n\nStart writing locally...', 'md'); global.FolioP1.FolioTextMdAdapter.mount(el); }) },
        { label: 'Open Multi-File Merger', kbd: '', run: () => openMergerMode() },
        { label: 'Toggle Dark / Light Theme', kbd: '', run: () => toggleTheme() },
        { label: 'Open Privacy & Network Audit', kbd: '', run: () => openPrivacy() },
        { label: 'Undo', kbd: 'Ctrl+Z', disabled: FolioHistory.getUndoCount() === 0, run: () => FolioHistory.undo() },
        { label: 'Redo', kbd: 'Ctrl+Y', disabled: FolioHistory.getRedoCount() === 0, run: () => FolioHistory.redo() },
        { label: 'Mode: Edit Document', kbd: '', disabled: !hasDoc, run: () => setMode('edit') },
        { label: 'Mode: Organize Pages', kbd: '', disabled: !hasDoc, run: () => setMode('organize') },
        { label: 'Search Text in PDF', kbd: 'Ctrl+F', disabled: !hasDoc, run: () => toggleSearch(true) },
        { label: 'Before / After Compare', kbd: '', disabled: !hasDoc, run: () => toggleCompare() },
        { label: 'Tool: Select / Pan', kbd: 'V', disabled: !hasDoc, run: () => global.FolioTools.setTool('select') },
        { label: 'Tool: Add Text (Latin / Hindi / Marathi)', kbd: 'T', disabled: !hasDoc, run: () => global.FolioTools.setTool('text') },
        { label: 'Tool: Replace PDF Text', kbd: '', disabled: !hasDoc, run: () => global.FolioTools.setTool('replace_text') },
        { label: 'Tool: True Redact (Verified)', kbd: '', disabled: !hasDoc, run: () => global.FolioTools.setTool('redact') },
        { label: 'Tool: Highlight', kbd: 'H', disabled: !hasDoc, run: () => global.FolioTools.setTool('highlight') },
        { label: 'Tool: Draw Ink', kbd: 'D', disabled: !hasDoc, run: () => global.FolioTools.setTool('ink') },
        { label: 'Tool: Rectangle', kbd: 'R', disabled: !hasDoc, run: () => global.FolioTools.setTool('rect') },
        { label: 'Tool: Ellipse', kbd: 'O', disabled: !hasDoc, run: () => global.FolioTools.setTool('circle') },
        { label: 'Tool: Arrow', kbd: 'A', disabled: !hasDoc, run: () => global.FolioTools.setTool('arrow') },
        { label: 'Tool: Sticky Note', kbd: 'N', disabled: !hasDoc, run: () => global.FolioTools.setTool('note') },
        { label: 'Insert Image', kbd: '', disabled: !hasDoc, run: () => document.getElementById('file-input-image').click() },
        { label: 'Signatures & Stamps Studio', kbd: 'S', disabled: !hasDoc, run: () => global.FolioSignatures.open() },
        { label: 'Run OCR on Current Page (eng+hin+mar)', kbd: '', disabled: !hasDoc, run: () => runOcrCurrentPage() },
        { label: 'Compress PDF', kbd: '', disabled: !hasDoc, run: () => runCompressModal() },
        { label: 'Rotate Current Page +90°', kbd: ']', disabled: !hasDoc, run: () => { const p = getActivePages()[FolioState.activePageIdx]; if (p) global.FolioOrg.rotatePage(p.id, 90); } },
        { label: 'Rotate Current Page -90°', kbd: '[', disabled: !hasDoc, run: () => { const p = getActivePages()[FolioState.activePageIdx]; if (p) global.FolioOrg.rotatePage(p.id, -90); } },
        { label: 'Delete Current Page', kbd: '', disabled: !hasDoc, run: () => { const p = getActivePages()[FolioState.activePageIdx]; if (p) global.FolioOrg.deletePage(p.id); } },
        { label: 'Duplicate Selected Annotation', kbd: '', disabled: !hasSel, run: () => global.FolioTools.duplicateSelectedOverlay() },
        { label: 'Delete Selected Annotation', kbd: 'Del', disabled: !hasSel, run: () => global.FolioTools.deleteSelectedOverlay() },
        { label: 'Merge / Append PDF', kbd: '', disabled: !hasDoc, run: () => document.getElementById('file-input-merge').click() },
        { label: 'Split / Extract Page Range', kbd: '', disabled: !hasDoc, run: () => document.getElementById('org-modal').classList.remove('hidden') },
        { label: 'Pre-Export Check & Download PDF', kbd: 'Ctrl+S', disabled: !hasDoc, run: () => openExportModal() }
      ];
    }

    function openCommandPalette() {
      const modal = document.getElementById('cmd-modal');
      const input = document.getElementById('cmd-search');
      const list = document.getElementById('cmd-list');
      input.value = '';
      modal.classList.remove('hidden');

      function render(q) {
        const low = (q || '').trim().toLowerCase();
        const items = getCommands().filter(c => !c.disabled && (!low || c.label.toLowerCase().includes(low)));
        list.innerHTML = '';
        items.forEach((cmd, idx) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'cmd-row' + (idx === 0 ? ' selected' : '');
          btn.innerHTML = '<span>' + escHtml(cmd.label) + '</span>' + (cmd.kbd ? '<span class="kbd">' + escHtml(cmd.kbd) + '</span>' : '');
          btn.onclick = () => { modal.classList.add('hidden'); cmd.run(); };
          list.appendChild(btn);
        });
      }
      render('');
      input.oninput = () => render(input.value);
      input.onkeydown = (e) => {
        if (e.key === 'Enter') { const first = list.querySelector('.cmd-row'); if (first) first.click(); }
        else if (e.key === 'Escape') modal.classList.add('hidden');
      };
      setTimeout(() => input.focus(), 20);
    }

    function setLoading(show, text, pct, cancelCb) {
      const bar = document.getElementById('loading-bar');
      bar.classList.toggle('hidden', !show);
      if (show) {
        document.getElementById('loading-text').textContent = text || 'Working...';
        document.getElementById('loading-fill').style.width = clamp(pct || 25, 5, 100) + '%';
        loadingCancelFn = cancelCb || null;
        document.getElementById('btn-loading-cancel').classList.toggle('hidden', !cancelCb);
      } else { loadingCancelFn = null; }
    }

    function showWorkspace() {
      document.getElementById('empty-view').classList.add('hidden');
      document.getElementById('error-view').classList.add('hidden');
      document.getElementById('merger-view').classList.add('hidden');
      document.getElementById('adapter-view').classList.add('hidden');
      document.getElementById('rail-left').classList.remove('hidden');
      document.getElementById('rail-right').classList.remove('hidden');
      setMode('edit');
    }

    function showError(msg) {
      ['empty-view', 'doc-viewport', 'organize-grid', 'merger-view', 'adapter-view', 'rail-left', 'rail-right', 'stage-float-bar'].forEach(id => {
        document.getElementById(id).classList.add('hidden');
      });
      document.getElementById('error-message').textContent = msg;
      document.getElementById('error-view').classList.remove('hidden');
    }

    function showHome() {
      ['error-view', 'doc-viewport', 'organize-grid', 'merger-view', 'adapter-view', 'rail-left', 'rail-right', 'stage-float-bar'].forEach(id => {
        document.getElementById(id).classList.add('hidden');
      });
      document.getElementById('empty-view').classList.remove('hidden');
    }

    function setMode(mode) {
      if (mode === 'merge') { openMergerMode(); return; }
      FolioState.mode = mode;
      document.getElementById('merger-view').classList.add('hidden');
      document.getElementById('adapter-view').classList.add('hidden');
      document.querySelectorAll('#mode-tabs .seg-tab').forEach(t => {
        const active = t.dataset.mode === mode;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', String(active));
      });
      const hasDoc = getActivePages().length > 0;
      document.getElementById('doc-viewport').classList.toggle('hidden', !hasDoc || mode !== 'edit');
      document.getElementById('stage-float-bar').classList.toggle('hidden', !hasDoc || mode !== 'edit');
      document.getElementById('organize-grid').classList.toggle('hidden', !hasDoc || mode !== 'organize');
      if (hasDoc) {
        document.getElementById('rail-left').classList.remove('hidden');
        document.getElementById('rail-right').classList.remove('hidden');
      }
      if (mode === 'organize' && hasDoc) global.FolioRenderer.renderOrganizeGrid();
    }

    function toggleSearch(forceState) {
      const next = typeof forceState === 'boolean' ? forceState : !FolioState.search.open;
      FolioState.search.open = next;
      document.getElementById('search-bar').classList.toggle('hidden', !next);
      document.getElementById('btn-search-toggle').classList.toggle('active', next);
      if (next) setTimeout(() => document.getElementById('search-input').focus(), 20);
      else global.FolioSearch.runSearch('');
    }

    function toggleCompare(forceState) {
      if (!getActivePages().length) return;
      const next = typeof forceState === 'boolean' ? forceState : !FolioState.compare.open;
      FolioState.compare.open = next;
      document.getElementById('compare-bar').classList.toggle('hidden', !next);
      document.getElementById('btn-compare-toggle').classList.toggle('active', next);
      global.FolioRenderer.refreshAll(false);
    }

    function toggleTheme() {
      const cur = document.body.getAttribute('data-theme') || 'light';
      const next = cur === 'dark' ? 'light' : 'dark';
      document.body.setAttribute('data-theme', next);
      document.getElementById('btn-theme').innerHTML = next === 'dark' ? '&#9790;' : '&#9728;';
      try { localStorage.setItem('folio_theme', next); } catch (_) {}
    }

    function openPrivacy() {
      FolioNetGuard.renderPanel();
      document.getElementById('privacy-modal').classList.remove('hidden');
    }

    async function runOcrCurrentPage() {
      const active = getActivePages();
      if (!active.length || !global.FolioP1) return;
      const slot = document.querySelectorAll('.page-slot')[FolioState.activePageIdx];
      const canvas = slot && slot.querySelector('canvas.page-canvas');
      if (!canvas) return showToast('Scroll to page first before OCR.');
      setLoading(true, 'Running OCR (eng+hin+mar)...', 15, () => global.FolioP1.FolioOCR.cancel());
      try {
        const res = await global.FolioP1.FolioOCR.recognize(canvas, {
          lang: 'eng+hin+mar',
          onProgress: (p) => setLoading(true, 'OCR: ' + Math.round((p || 0) * 100) + '%', Math.round((p || 0) * 100), () => global.FolioP1.FolioOCR.cancel())
        });
        setLoading(false);
        global.FolioP1.FolioOCR.showResultModal(res.text || res, 'OCR Result — Page ' + (FolioState.activePageIdx + 1));
      } catch (err) {
        setLoading(false);
        showToast('OCR cancelled or failed: ' + (err.message || err));
      }
    }

    async function runCompressModal() {
      const active = getActivePages();
      if (!active.length || !global.FolioP1) return;
      setLoading(true, 'Compressing PDF (quality 65%)...', 35);
      try {
        const rawBytes = await global.FolioExport.buildPdfBytes(active, true);
        const res = await global.FolioP1.FolioCompress.compress(rawBytes, {
          quality: 0.65, dpi: 144,
          onProgress: (p) => setLoading(true, 'Compressing (' + Math.round(p * 100) + '%)...', Math.round(p * 100))
        });
        setLoading(false);
        const outBytes = res.bytes || res;
        global.FolioExport.downloadBytes(outBytes, (FolioState.docTitle || 'document').replace(/\.pdf$/i, '') + '-compressed.pdf');
        showToast('Compressed: ' + Math.round(rawBytes.byteLength / 1024) + 'KB → ' + Math.round(outBytes.byteLength / 1024) + 'KB');
      } catch (err) {
        setLoading(false);
        showToast('Compression failed: ' + (err.message || err));
      }
    }

    async function openExportModal() {
      if (!getActivePages().length) return;
      const modal = document.getElementById('export-modal');
      const list = document.getElementById('precheck-list');
      list.innerHTML = '<div style="color:var(--text-1);font-size:13px;">Running pre-export audit...</div>';
      document.getElementById('chk-strip-meta').checked = !!FolioState.metadataPolicy.stripMetadata;
      const base = (FolioState.docTitle || 'document.pdf').replace(/\.pdf$/i, '');
      document.getElementById('export-filename').value = base + '-folio.pdf';
      modal.classList.remove('hidden');

      const audit = await global.FolioExport.runPreCheck();
      list.innerHTML = '';
      [
        { title: 'Pages Ready for Export', desc: audit.pageCount + ' active page(s), ' + audit.overlayCount + ' annotation(s).', status: 'OK', cls: 'badge-ok' },
        { title: 'True Verified Redactions', desc: audit.redactCount > 0 ? audit.redactCount + ' redaction region(s) will be burned at 250 DPI + verified 0 text leaks.' : 'No redaction regions placed.', status: audit.redactCount > 0 ? 'VERIFIED' : 'OK', cls: 'badge-ok' },
        { title: 'Signatures & Overlays', desc: audit.sigCount > 0 ? audit.sigCount + ' signature(s)/stamp(s) will be flattened.' : 'No unflattened signature overlays.', status: audit.sigCount > 0 ? 'FLATTENS' : 'OK', cls: audit.sigCount > 0 ? 'badge-warn' : 'badge-ok' },
        { title: 'Document Metadata', desc: audit.metaList.length ? 'Existing metadata: ' + audit.metaList.join('; ') : 'No embedded Info/XMP metadata detected.', status: audit.metaList.length ? 'PRESENT' : 'CLEAN', cls: audit.metaList.length ? 'badge-warn' : 'badge-ok' },
        { title: 'Indic / Unicode Glyph Coverage', desc: audit.missingGlyphChars.length ? 'Missing glyph warnings for: ' + audit.missingGlyphChars.join(', ') : (audit.hasDeva ? 'Hindi/Marathi Devanagari detected — shaped cleanly via HarfBuzz vector outlines.' : 'All annotation text glyphs verified.'), status: audit.missingGlyphChars.length ? 'WARNING' : 'OK', cls: audit.missingGlyphChars.length ? 'badge-warn' : 'badge-ok' }
      ].forEach(r => {
        const div = document.createElement('div');
        div.className = 'check-item';
        div.innerHTML = '<div><strong>' + escHtml(r.title) + '</strong><div style="font-size:12px;color:var(--text-1);">' + escHtml(r.desc) + '</div></div><span class="' + r.cls + '">' + escHtml(r.status) + '</span>';
        list.appendChild(div);
      });
    }

    function syncPageCounter() {
      const total = getActivePages().length;
      document.getElementById('page-total-label').textContent = '/ ' + total;
      const inp = document.getElementById('page-jump-input');
      inp.max = String(Math.max(1, total));
      inp.value = String(total > 0 ? FolioState.activePageIdx + 1 : 0);
    }

    function syncToolButtons() {
      document.querySelectorAll('[data-tool]').forEach(btn => btn.classList.toggle('active', btn.dataset.tool === FolioState.tool));
      const hints = {
        select: 'Click an annotation to select, drag, or resize it.',
        text: 'Click anywhere on a page to place Latin, Hindi, or Marathi text.',
        replace_text: 'Click any existing PDF text line to sample its background and replace it.',
        redact: 'Drag over sensitive text to mark it for 250 DPI burn-in and metadata wipe.',
        highlight: 'Drag across text or regions to add a translucent highlight.',
        ink: 'Draw freehand strokes directly on the page.',
        rect: 'Drag to draw a rectangle outline.',
        circle: 'Drag to draw an ellipse outline.',
        arrow: 'Drag from start to tip to place a directional arrow.',
        note: 'Click anywhere to attach a sticky note.'
      };
      const el = document.getElementById('tool-hint');
      if (el) el.textContent = hints[FolioState.tool] || hints.select;
    }

    function buildInspectorHtml(container) {
      const sel = FolioState.overlays.find(o => o.id === FolioState.selectedOverlayId);
      const isTextTool = FolioState.tool === 'text' || FolioState.tool === 'replace_text' || (sel && (sel.kind === 'text' || sel.kind === 'replace_text'));
      const isDrawTool = ['highlight', 'rect', 'circle', 'ink', 'arrow'].includes(FolioState.tool) || (sel && ['highlight', 'rect', 'circle', 'ink', 'arrow'].includes(sel.kind));
      const mobBtn = document.getElementById('btn-mob-inspect');
      if (mobBtn) mobBtn.classList.toggle('hidden', !sel);

      if (!sel && !isTextTool && !isDrawTool) { container.classList.add('hidden'); container.innerHTML = ''; return; }
      container.classList.remove('hidden');
      container.innerHTML = '<div class="insp-title">' + (sel ? 'Selection (' + escHtml(sel.kind) + ')' : 'Tool Options') + '</div>';

      const curColor = sel ? (sel.color || '#5B8DEF') : (FolioState.tool === 'highlight' ? FolioState.toolProps.highlightColor : FolioState.toolProps.color);
      if (sel?.kind !== 'image' && sel?.kind !== 'signature' && sel?.kind !== 'redact') {
        const swWrap = document.createElement('div');
        swWrap.className = 'swatch-row';
        ['#111827', '#5B8DEF', '#FBBF24', '#34D399', '#F87171', '#FFFFFF'].forEach(hex => {
          const sw = document.createElement('button');
          sw.type = 'button'; sw.className = 'swatch' + (curColor.toUpperCase() === hex ? ' active' : '');
          sw.style.background = hex; sw.ariaLabel = 'Color ' + hex;
          sw.onclick = () => {
            if (sel) { const b = snapshotDocState(); sel.color = hex; FolioHistory.push(b, 'Change color'); global.FolioRenderer.refreshOverlaysOnly(sel.pageId); }
            else if (FolioState.tool === 'highlight') FolioState.toolProps.highlightColor = hex;
            else FolioState.toolProps.color = hex;
            syncInspector();
          };
          swWrap.appendChild(sw);
        });
        container.appendChild(swWrap);
      }

      if (isTextTool) {
        const curSize = sel ? (sel.fontSize || 16) : FolioState.toolProps.fontSize;
        const row = document.createElement('div'); row.className = 'prop-row';
        row.innerHTML = '<span class="prop-label">Font Size</span>';
        const inp = document.createElement('input'); inp.type = 'number'; inp.min = '8'; inp.max = '72'; inp.value = String(curSize);
        inp.className = 'field-input field-input-sm'; inp.style.width = '76px';
        inp.onchange = () => {
          const v = clamp(parseInt(inp.value, 10) || 16, 8, 72);
          if (sel) { const b = snapshotDocState(); sel.fontSize = v; FolioHistory.push(b, 'Font size'); global.FolioRenderer.refreshOverlaysOnly(sel.pageId); }
          else FolioState.toolProps.fontSize = v;
        };
        row.appendChild(inp); container.appendChild(row);
      }

      if (sel) {
        const actRow = document.createElement('div'); actRow.className = 'action-row';
        if (sel.kind === 'text' || sel.kind === 'note' || sel.kind === 'replace_text') {
          const bEdit = document.createElement('button'); bEdit.type = 'button'; bEdit.className = 'mini-btn btn-ghost'; bEdit.textContent = 'Edit Text';
          bEdit.onclick = () => global.FolioTools.openTextEditor(sel.text || '', (val) => {
            const b = snapshotDocState(); sel.text = val; FolioHistory.push(b, 'Edit text');
            global.FolioRenderer.refreshOverlaysOnly(sel.pageId); syncInspector();
          });
          actRow.appendChild(bEdit);
        }
        const bDup = document.createElement('button'); bDup.type = 'button'; bDup.className = 'mini-btn btn-ghost'; bDup.textContent = 'Duplicate';
        bDup.onclick = () => global.FolioTools.duplicateSelectedOverlay();
        const bDel = document.createElement('button'); bDel.type = 'button'; bDel.className = 'mini-btn btn-danger'; bDel.textContent = 'Delete';
        bDel.onclick = () => global.FolioTools.deleteSelectedOverlay();
        actRow.append(bDup, bDel); container.appendChild(actRow);
      }
    }

    function syncInspector() { buildInspectorHtml(document.getElementById('inspector-props')); }

    function syncAll() {
      const hasDoc = getActivePages().length > 0;
      document.getElementById('doc-title-label').textContent = hasDoc ? FolioState.docTitle : 'Open File';
      document.getElementById('btn-export').disabled = !hasDoc;
      const pct = Math.round(FolioState.zoom * 100) + '%';
      document.getElementById('zoom-label').textContent = pct;
      const fz = document.getElementById('float-zoom-label');
      if (fz) fz.textContent = pct;
      syncPageCounter();
      syncToolButtons();
      syncInspector();
    }

    function openMobileSheet(title, buildFn) {
      const modal = document.getElementById('mobile-sheet');
      document.getElementById('mob-sheet-title').textContent = title;
      const body = document.getElementById('mobile-sheet-body');
      body.innerHTML = '';
      buildFn(body, () => modal.classList.add('hidden'));
      modal.classList.remove('hidden');
    }

    function bindAllEvents() {
      try {
        const savedTheme = localStorage.getItem('folio_theme');
        if (savedTheme === 'light' || savedTheme === 'dark') {
          document.body.setAttribute('data-theme', savedTheme);
          document.getElementById('btn-theme').innerHTML = savedTheme === 'dark' ? '&#9790;' : '&#9728;';
        }
      } catch (_) {}

      document.querySelectorAll('[data-close-modal]').forEach(btn => {
        btn.onclick = () => document.getElementById(btn.dataset.closeModal).classList.add('hidden');
      });

      const openMain = () => document.getElementById('file-input-main').click();
      document.getElementById('btn-open-file').onclick = openMain;
      document.getElementById('btn-hero-open').onclick = openMain;
      document.getElementById('btn-error-open').onclick = openMain;
      document.getElementById('btn-error-reset').onclick = showHome;
      document.getElementById('btn-hero-blank').onclick = () => global.FolioPdfAdapter.createBlankPdf();
      const btnSample = document.getElementById('btn-hero-sample');
      if (btnSample) btnSample.onclick = () => global.FolioPdfAdapter.createSampleDemoPdf();
      document.getElementById('btn-hero-merge').onclick = () => openMergerMode();
      document.getElementById('btn-hero-md').onclick = () => openNonPdfMode('Untitled.md', (el) => {
        global.FolioP1.FolioTextMdAdapter.open('# Untitled Note\n\nWrite Markdown or plain text locally.', 'md');
        global.FolioP1.FolioTextMdAdapter.mount(el);
      });
      document.getElementById('btn-hero-privacy').onclick = openPrivacy;

      document.getElementById('file-input-main').onchange = async (e) => {
        const file = e.target.files[0]; e.target.value = '';
        await handleFileOpen(file);
      };

      const triggerMerge = () => document.getElementById('file-input-merge').click();
      document.getElementById('btn-append-pdf').onclick = triggerMerge;
      document.getElementById('btn-modal-merge-pdf').onclick = () => { document.getElementById('org-modal').classList.add('hidden'); triggerMerge(); };
      document.getElementById('file-input-merge').onchange = async (e) => {
        const files = Array.from(e.target.files || []); e.target.value = '';
        for (const f of files) await global.FolioPdfAdapter.appendPdfBytes(new Uint8Array(await f.arrayBuffer()), f.name);
      };

      document.getElementById('btn-tool-image').onclick = () => document.getElementById('file-input-image').click();
      document.getElementById('file-input-image').onchange = (e) => {
        const file = e.target.files[0]; e.target.value = '';
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => global.FolioTools.placeAssetOnActivePage('image', reader.result, img.width, img.height);
          img.src = reader.result;
        };
        reader.readAsDataURL(file);
      };
      document.getElementById('btn-tool-sign').onclick = () => global.FolioSignatures.open();
      document.getElementById('btn-tool-ocr').onclick = runOcrCurrentPage;
      document.getElementById('btn-tool-compress').onclick = runCompressModal;

      const dropzone = document.getElementById('dropzone');
      ['dragenter', 'dragover'].forEach(ev => document.body.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add('drag-over'); }));
      ['dragleave', 'drop'].forEach(ev => document.body.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.remove('drag-over'); }));
      document.body.addEventListener('drop', async (e) => {
        const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (file) await handleFileOpen(file);
      });

      document.getElementById('btn-undo').onclick = () => FolioHistory.undo();
      document.getElementById('btn-redo').onclick = () => FolioHistory.redo();
      document.getElementById('btn-theme').onclick = toggleTheme;
      document.getElementById('btn-privacy').onclick = openPrivacy;
      document.getElementById('btn-cmd-palette').onclick = openCommandPalette;
      document.getElementById('btn-search-toggle').onclick = () => toggleSearch();
      document.getElementById('btn-compare-toggle').onclick = () => toggleCompare();
      document.getElementById('btn-export').onclick = () => openExportModal();
      document.getElementById('btn-loading-cancel').onclick = () => { if (loadingCancelFn) loadingCancelFn(); setLoading(false); };

      document.querySelectorAll('#mode-tabs .seg-tab').forEach(tab => { tab.onclick = () => setMode(tab.dataset.mode); });
      document.getElementById('page-jump-input').onchange = (e) => { const n = parseInt(e.target.value, 10); if (!isNaN(n)) global.FolioRenderer.jumpToPage(n - 1); };
      document.querySelectorAll('[data-tool]').forEach(btn => { btn.onclick = () => global.FolioTools.setTool(btn.dataset.tool); });

      const zoomIn = () => { FolioState.fitWidth = false; FolioState.zoom = clamp(FolioState.zoom + 0.25, 0.4, 3.0); global.FolioRenderer.refreshAll(false); syncAll(); };
      const zoomOut = () => { FolioState.fitWidth = false; FolioState.zoom = clamp(FolioState.zoom - 0.25, 0.4, 3.0); global.FolioRenderer.refreshAll(false); syncAll(); };
      const zoomFit = () => { FolioState.fitWidth = true; FolioState.zoom = 1.0; global.FolioRenderer.refreshAll(false); syncAll(); };
      document.getElementById('btn-zoom-in').onclick = zoomIn;
      document.getElementById('btn-zoom-out').onclick = zoomOut;
      document.getElementById('btn-zoom-fit').onclick = zoomFit;
      document.getElementById('btn-float-zoom-in').onclick = zoomIn;
      document.getElementById('btn-float-zoom-out').onclick = zoomOut;
      document.getElementById('btn-float-zoom-fit').onclick = zoomFit;

      document.getElementById('btn-page-rot-l').onclick = () => { const p = getActivePages()[FolioState.activePageIdx]; if (p) global.FolioOrg.rotatePage(p.id, -90); };
      document.getElementById('btn-page-rot-r').onclick = () => { const p = getActivePages()[FolioState.activePageIdx]; if (p) global.FolioOrg.rotatePage(p.id, 90); };
      document.getElementById('btn-split-extract').onclick = () => document.getElementById('org-modal').classList.remove('hidden');

      let searchTimer = null;
      document.getElementById('search-input').oninput = (e) => {
        if (searchTimer) clearTimeout(searchTimer);
        const val = e.target.value;
        searchTimer = setTimeout(() => global.FolioSearch.runSearch(val), 180);
      };
      document.getElementById('btn-search-prev').onclick = () => global.FolioSearch.step(-1);
      document.getElementById('btn-search-next').onclick = () => global.FolioSearch.step(1);
      document.getElementById('btn-search-close').onclick = () => toggleSearch(false);

      document.getElementById('compare-slider').oninput = (e) => {
        const pct = Number(e.target.value);
        FolioState.compare.ratio = pct / 100;
        document.getElementById('compare-pct').textContent = pct + '%';
        document.querySelectorAll('.page-before-wrap').forEach(el => { el.style.width = pct + '%'; });
        document.querySelectorAll('.overlay-layer').forEach(el => { el.style.clipPath = 'inset(0 0 0 ' + pct + '%)'; });
      };
      document.getElementById('btn-compare-close').onclick = () => toggleCompare(false);

      let scrollTick = false;
      document.getElementById('doc-viewport').addEventListener('scroll', () => {
        if (scrollTick) return; scrollTick = true;
        requestAnimationFrame(() => { scrollTick = false; global.FolioRenderer.updateActivePageFromScroll(); });
      });

      document.getElementById('btn-do-extract').onclick = async () => {
        const active = getActivePages();
        const indices = global.FolioOrg.parseRange(document.getElementById('extract-range-input').value, active.length);
        if (!indices.length) return showToast('Enter a valid range like 1-2, 4');
        setLoading(true, 'Extracting pages...', 40);
        try {
          const bytes = await global.FolioExport.buildPdfBytes(indices.map(i => active[i]), FolioState.metadataPolicy.stripMetadata);
          global.FolioExport.downloadBytes(bytes, 'extracted-folio.pdf');
          document.getElementById('org-modal').classList.add('hidden');
          showToast('Extracted ' + indices.length + ' page(s)');
        } finally { setLoading(false); }
      };

      document.getElementById('btn-do-split').onclick = async () => {
        const active = getActivePages();
        const step = Math.max(1, parseInt(document.getElementById('split-every-input').value, 10) || 1);
        setLoading(true, 'Splitting PDF...', 30);
        try {
          let part = 1;
          for (let i = 0; i < active.length; i += step) {
            const bytes = await global.FolioExport.buildPdfBytes(active.slice(i, i + step), FolioState.metadataPolicy.stripMetadata);
            global.FolioExport.downloadBytes(bytes, 'split-part-' + part + '.pdf');
            part++;
          }
          document.getElementById('org-modal').classList.add('hidden');
          showToast('Downloaded ' + (part - 1) + ' split PDF(s)');
        } finally { setLoading(false); }
      };

      document.getElementById('btn-confirm-export').onclick = async () => {
        const strip = document.getElementById('chk-strip-meta').checked;
        FolioState.metadataPolicy.stripMetadata = strip;
        const name = document.getElementById('export-filename').value.trim() || 'folio-export.pdf';
        document.getElementById('export-modal').classList.add('hidden');
        setLoading(true, 'Building exported PDF...', 50);
        try {
          const bytes = await global.FolioExport.buildPdfBytes(getActivePages(), strip);
          global.FolioExport.downloadBytes(bytes, name);
          showToast('Exported ' + name);
        } catch (err) { showToast('Export error: ' + err.message, 4500); }
        finally { setLoading(false); }
      };

      // Mobile Sheets
      document.getElementById('btn-mob-tools').onclick = () => {
        if (!getActivePages().length) return openMain();
        openMobileSheet('Tools', (body, close) => {
          const grid = document.createElement('div'); grid.className = 'tool-grid';
          [['select', 'Select'], ['text', 'Add Text'], ['replace_text', 'Replace Text'], ['redact', 'True Redact'], ['highlight', 'Highlight'], ['ink', 'Draw Ink'], ['rect', 'Rectangle'], ['circle', 'Ellipse'], ['arrow', 'Arrow'], ['note', 'Note']].forEach(([t, label]) => {
            const b = document.createElement('button'); b.type = 'button';
            b.className = 'tool-btn' + (FolioState.tool === t ? ' active' : ''); b.textContent = label;
            b.onclick = () => { global.FolioTools.setTool(t); close(); };
            grid.appendChild(b);
          });
          const bImg = document.createElement('button'); bImg.type = 'button'; bImg.className = 'tool-btn'; bImg.textContent = 'Insert Image';
          bImg.onclick = () => { close(); document.getElementById('file-input-image').click(); };
          const bSig = document.createElement('button'); bSig.type = 'button'; bSig.className = 'tool-btn'; bSig.textContent = 'Sign / Stamp';
          bSig.onclick = () => { close(); global.FolioSignatures.open(); };
          grid.append(bImg, bSig); body.appendChild(grid);
        });
      };

      document.getElementById('btn-mob-pages').onclick = () => {
        if (!getActivePages().length) return openMain();
        openMobileSheet('Pages & Organize', (body, close) => {
          const topActs = document.createElement('div'); topActs.className = 'action-row';
          const bMode = document.createElement('button'); bMode.className = 'btn-primary';
          bMode.textContent = FolioState.mode === 'organize' ? 'Back to Edit' : 'Grid Organizer';
          bMode.onclick = () => { setMode(FolioState.mode === 'organize' ? 'edit' : 'organize'); close(); };
          const bMerge = document.createElement('button'); bMerge.className = 'btn-ghost'; bMerge.textContent = '+ Merge PDF';
          bMerge.onclick = () => { close(); triggerMerge(); };
          topActs.append(bMode, bMerge); body.appendChild(topActs);
          getActivePages().forEach((p, idx) => {
            const row = document.createElement('div'); row.className = 'check-item';
            row.innerHTML = '<span><strong>Page ' + (idx + 1) + '</strong> (' + ((p.baseRotation + p.rotationDelta) % 360) + '&deg;)</span>';
            const acts = document.createElement('div'); acts.className = 'action-row';
            const bGo = document.createElement('button'); bGo.className = 'mini-btn btn-ghost'; bGo.textContent = 'Go';
            const bRot = document.createElement('button'); bRot.className = 'mini-btn btn-ghost'; bRot.textContent = '↻';
            const bDel = document.createElement('button'); bDel.className = 'mini-btn btn-danger'; bDel.textContent = '✕';
            bGo.onclick = () => { setMode('edit'); global.FolioRenderer.jumpToPage(idx); close(); };
            bRot.onclick = () => { global.FolioOrg.rotatePage(p.id, 90); close(); };
            bDel.onclick = () => { global.FolioOrg.deletePage(p.id); close(); };
            acts.append(bGo, bRot, bDel); row.appendChild(acts); body.appendChild(row);
          });
        });
      };

      document.getElementById('btn-mob-inspect').onclick = () => {
        openMobileSheet('Selection Properties', (body) => {
          const box = document.createElement('div'); box.style.cssText = 'display:flex;flex-direction:column;gap:10px;';
          buildInspectorHtml(box); body.appendChild(box);
        });
      };

      document.getElementById('btn-mob-search').onclick = () => { if (getActivePages().length) toggleSearch(); };
      document.getElementById('btn-mob-more').onclick = () => {
        openMobileSheet('Studio Actions', (body, close) => {
          [
            ['OCR Scan Page (eng+hin+mar)', () => { close(); runOcrCurrentPage(); }],
            ['Compress PDF', () => { close(); runCompressModal(); }],
            ['Multi-File Merger', () => { close(); openMergerMode(); }],
            ['Before / After Compare', () => { close(); toggleCompare(); }],
            ['Privacy Audit (' + FolioNetGuard.getUploadBytes() + ' B sent)', () => { close(); openPrivacy(); }],
            ['Command Palette', () => { close(); openCommandPalette(); }]
          ].forEach(([lbl, fn]) => {
            const b = document.createElement('button'); b.type = 'button'; b.className = 'btn-ghost';
            b.style.width = '100%'; b.style.justifyContent = 'flex-start'; b.textContent = lbl;
            b.onclick = fn; body.appendChild(b);
          });
        });
      };

      document.addEventListener('keydown', (e) => {
        const tag = (document.activeElement && document.activeElement.tagName) || '';
        const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
        const mod = e.ctrlKey || e.metaKey;
        if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); openCommandPalette(); return; }
        if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); openMain(); return; }
        if (mod && e.key.toLowerCase() === 'f' && getActivePages().length) { e.preventDefault(); toggleSearch(true); return; }
        if (mod && e.key.toLowerCase() === 's' && getActivePages().length) { e.preventDefault(); openExportModal(); return; }
        if (mod && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); if (e.shiftKey) FolioHistory.redo(); else FolioHistory.undo(); return; }
        if (mod && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); FolioHistory.redo(); return; }
        if (!typing && (e.key === 'Delete' || e.key === 'Backspace') && FolioState.selectedOverlayId) { e.preventDefault(); global.FolioTools.deleteSelectedOverlay(); }
      });

      global.FolioSignatures.bindEvents();
    }

    async function checkSessionRecovery() {
      try {
        const saved = await global.FolioStorage.getSession();
        if (!saved || !saved.state || !saved.state.pageOrder || !saved.state.pageOrder.length) return;
        const banner = document.getElementById('recovery-banner');
        const meta = document.getElementById('recovery-meta');
        meta.textContent = `${saved.docTitle} • ${saved.state.pageOrder.filter(p => !p.deleted).length} pages • ${(saved.state.overlays || []).length} edits`;
        banner.classList.remove('hidden');

        document.getElementById('btn-discard-session').onclick = async () => { await global.FolioStorage.clearSession(); banner.classList.add('hidden'); showToast('Discarded saved session'); };
        document.getElementById('btn-restore-session').onclick = async () => {
          banner.classList.add('hidden'); setLoading(true, 'Restoring workspace...', 20);
          try {
            FolioState.sources.clear();
            for (const sid of (saved.sourceIds || [])) {
              const src = await global.FolioStorage.getSource(sid);
              if (!src) throw new Error('Missing cached source bytes');
              const { doc } = await global.FolioPdfAdapter.loadPdfDocumentBytes(src.bytes, src.name);
              FolioState.sources.set(sid, { ...src, pdfJsDoc: doc });
            }
            FolioState.docTitle = saved.docTitle || 'Restored.pdf';
            applyDocSnapshot(saved.state);
            FolioHistory.loadStacks(saved.undoStack, saved.redoStack);
            setLoading(false); showWorkspace(); global.FolioRenderer.refreshAll(true); syncAll();
            showToast('Restored session: ' + FolioState.docTitle);
          } catch (err) { setLoading(false); showError('Could not restore session: ' + err.message); }
        };
      } catch (_) {}
    }

    return {
      bindAllEvents, checkSessionRecovery, setLoading, showWorkspace, showError,
      showHome, setMode, syncPageCounter, syncToolButtons, syncInspector, syncAll,
      openExportModal, openCommandPalette, openPrivacy, toggleTheme, toggleSearch, toggleCompare, openMergerMode
    };
  })();

  global.FolioUI = FolioUI;
  FolioUI.bindAllEvents();
  FolioUI.syncAll();
  FolioUI.checkSessionRecovery();

  global.__FOLIO__ = {
    version: '2.0-modular',
    compatMode: document.compatMode,
    state: FolioState,
    getActivePages,
    snapshotDocState,
    history: FolioHistory,
    adapter: global.FolioPdfAdapter,
    renderer: global.FolioRenderer,
    org: global.FolioOrg,
    tools: global.FolioTools,
    export: global.FolioExport,
    net: FolioNetGuard,
    storage: global.FolioStorage,
    ui: FolioUI
  };
  global.__FOLIO_P1__ = global.FolioP1;
  global.__FOLIO_P3P4__ = { FolioMerger: global.FolioMerger, FolioOfficeAdapters: global.FolioOfficeAdapters };
})(window);
