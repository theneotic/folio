/**
 * Folio P1 Modules — Classic JS Bundle
 * Production-ready implementations for:
 *  1. Pinned CDN registry & lazy script loader (tesseract.js@5.1.1, marked@18.4.4, dompurify@3.5.2)
 *  2. FolioForms (AcroForm detection via pdfjs + HTML overlay + pdf-lib fill & flatten)
 *  3. FolioRedact (Redaction overlay + Verified True Redaction at 250 DPI + metadata strip + post-export verification)
 *  4. FolioTextReplace (Text run selection via getTextContent + background pixel sampling + cover & replace)
 *  5. FolioCompress (Client-side PDF compression with configurable JPEG quality 0.4-0.9 + metadata strip)
 *  6. FolioOCR (Lazy-loaded tesseract.js@5.1.1 with eng/hin/mar, progress, cancel, copyable modal)
 *  7. FolioImageAdapter & FolioTextMdAdapter (PNG/JPEG/WebP editor & TXT/MD editor with sanitized preview)
 */
(function (global) {
  'use strict';

  /* =========================================================================
   * 1. PINNED CDN ENTRIES & LAZY LOADER
   * ========================================================================= */
  var FOLIO_P1_CDNS = {
    tesseract: {
      name: 'tesseract.js',
      version: '5.1.1',
      license: 'Apache-2.0',
      url: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',
      globalName: 'Tesseract'
    },
    marked: {
      name: 'marked',
      version: '18.4.4',
      license: 'MIT',
      url: 'https://cdn.jsdelivr.net/npm/marked@18.4.4/marked.min.js',
      globalName: 'marked'
    },
    dompurify: {
      name: 'dompurify',
      version: '3.5.2',
      license: 'Apache-2.0',
      url: 'https://cdn.jsdelivr.net/npm/dompurify@3.5.2/dist/purify.min.js',
      globalName: 'DOMPurify'
    }
  };

  var _scriptPromises = {};

  function loadPinnedScript(key) {
    var entry = FOLIO_P1_CDNS[key];
    if (!entry) {
      return Promise.reject(new Error('Unknown CDN key: ' + key));
    }
    if (global[entry.globalName]) {
      return Promise.resolve(global[entry.globalName]);
    }
    if (_scriptPromises[key]) {
      return _scriptPromises[key];
    }
    _scriptPromises[key] = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = entry.url;
      script.async = true;
      script.crossOrigin = 'anonymous';
      script.onload = function () {
        if (global[entry.globalName]) {
          resolve(global[entry.globalName]);
        } else {
          reject(new Error('Loaded ' + entry.url + ' but global ' + entry.globalName + ' was not found.'));
        }
      };
      script.onerror = function () {
        delete _scriptPromises[key];
        reject(new Error('Failed to load CDN script: ' + entry.url));
      };
      document.head.appendChild(script);
    });
    return _scriptPromises[key];
  }

  function stripPdfMetadata(pdfDoc) {
    if (!pdfDoc) return;
    if (typeof pdfDoc.setTitle === 'function') pdfDoc.setTitle('');
    if (typeof pdfDoc.setAuthor === 'function') pdfDoc.setAuthor('');
    if (typeof pdfDoc.setSubject === 'function') pdfDoc.setSubject('');
    if (typeof pdfDoc.setKeywords === 'function') pdfDoc.setKeywords([]);
    if (typeof pdfDoc.setProducer === 'function') pdfDoc.setProducer('');
    if (typeof pdfDoc.setCreator === 'function') pdfDoc.setCreator('');
    try {
      var catalog = pdfDoc.catalog;
      if (catalog && typeof catalog.delete === 'function' && global.PDFLib && global.PDFLib.PDFName) {
        catalog.delete(global.PDFLib.PDFName.of('Metadata'));
      }
    } catch (e) {
      // Ignore if catalog metadata deletion is unsupported
    }
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    var k = 1024;
    var sizes = ['B', 'KB', 'MB', 'GB'];
    var i = Math.floor(Math.log(bytes) / Math.log(k));
    return (bytes / Math.pow(k, i)).toFixed(i > 0 ? 2 : 0) + ' ' + sizes[i];
  }

  /* =========================================================================
   * 2. FOLIO FORMS (AcroForm Detection, HTML Overlay, Fill & Flatten)
   * ========================================================================= */
  var FolioForms = {
    /**
     * Detect AcroForm widget annotations on a pdfjs page.
     * @param {Object} pdfjsPage
     * @param {Object} viewport
     * @returns {Promise<Array>}
     */
    detectFields: function (pdfjsPage, viewport) {
      return pdfjsPage.getAnnotations({ intent: 'display' }).then(function (annotations) {
        var fields = [];
        for (var i = 0; i < annotations.length; i++) {
          var ann = annotations[i];
          if (ann.subtype !== 'Widget') continue;
          var rect = viewport.convertToViewportRectangle(ann.rect);
          var left = Math.min(rect[0], rect[2]);
          var top = Math.min(rect[1], rect[3]);
          var width = Math.abs(rect[2] - rect[0]);
          var height = Math.abs(rect[3] - rect[1]);

          var fieldType = 'text';
          if (ann.fieldType === 'Btn') {
            fieldType = ann.checkBox ? 'checkbox' : (ann.radioButton ? 'radio' : 'button');
          } else if (ann.fieldType === 'Ch') {
            fieldType = 'select';
          }

          fields.push({
            id: ann.id || ('field_' + i),
            fieldName: ann.fieldName || ('unnamed_' + i),
            fieldType: fieldType,
            value: ann.fieldValue || '',
            defaultValue: ann.defaultFieldValue || '',
            readOnly: !!ann.readOnly,
            multiLine: !!ann.multiLine,
            options: ann.options || [],
            buttonValue: ann.buttonValue || 'Yes',
            rect: { left: left, top: top, width: width, height: height }
          });
        }
        return fields;
      });
    },

    /**
     * Render interactive HTML inputs over detected fields.
     * @param {HTMLElement} overlayContainer
     * @param {Array} fields
     * @param {Object} stateMap - shared { [fieldName]: value }
     * @param {Function} onChange
     */
    renderOverlay: function (overlayContainer, fields, stateMap, onChange) {
      if (!overlayContainer) return;
      overlayContainer.innerHTML = '';
      stateMap = stateMap || {};

      fields.forEach(function (f) {
        if (f.fieldType === 'button') return;
        var el;
        if (f.fieldType === 'select') {
          el = document.createElement('select');
          (f.options || []).forEach(function (opt) {
            var o = document.createElement('option');
            o.value = typeof opt === 'object' ? (opt.exportValue || opt.displayValue || '') : String(opt);
            o.textContent = typeof opt === 'object' ? (opt.displayValue || opt.exportValue || '') : String(opt);
            el.appendChild(o);
          });
          el.value = stateMap[f.fieldName] !== undefined ? stateMap[f.fieldName] : f.value;
        } else if (f.fieldType === 'checkbox' || f.fieldType === 'radio') {
          el = document.createElement('input');
          el.type = f.fieldType;
          if (f.fieldType === 'radio') {
            el.name = f.fieldName;
            el.value = f.buttonValue;
            el.checked = (stateMap[f.fieldName] !== undefined ? stateMap[f.fieldName] : f.value) === f.buttonValue;
          } else {
            el.checked = !!(stateMap[f.fieldName] !== undefined ? stateMap[f.fieldName] : (f.value && f.value !== 'Off'));
          }
        } else if (f.multiLine) {
          el = document.createElement('textarea');
          el.value = stateMap[f.fieldName] !== undefined ? stateMap[f.fieldName] : (f.value || '');
        } else {
          el = document.createElement('input');
          el.type = 'text';
          el.value = stateMap[f.fieldName] !== undefined ? stateMap[f.fieldName] : (f.value || '');
        }

        el.className = 'folio-form-input';
        el.dataset.fieldName = f.fieldName;
        el.disabled = !!f.readOnly;
        el.style.position = 'absolute';
        el.style.left = f.rect.left + 'px';
        el.style.top = f.rect.top + 'px';
        el.style.width = Math.max(f.rect.width, 14) + 'px';
        el.style.height = Math.max(f.rect.height, 14) + 'px';
        el.style.boxSizing = 'border-box';
        el.style.background = 'rgba(219, 234, 254, 0.35)';
        el.style.border = '1px solid rgba(37, 99, 235, 0.65)';
        el.style.fontSize = Math.max(10, Math.min(14, f.rect.height * 0.72)) + 'px';
        el.style.padding = '1px 3px';
        el.style.margin = '0';

        el.addEventListener('input', function () {
          var val = (el.type === 'checkbox') ? el.checked : (el.type === 'radio' ? (el.checked ? el.value : stateMap[f.fieldName]) : el.value);
          stateMap[f.fieldName] = val;
          if (typeof onChange === 'function') onChange(f.fieldName, val, stateMap);
        });
        if (el.type === 'checkbox' || el.type === 'radio' || el.tagName === 'SELECT') {
          el.addEventListener('change', function () {
            var val = (el.type === 'checkbox') ? el.checked : (el.type === 'radio' ? el.value : el.value);
            stateMap[f.fieldName] = val;
            if (typeof onChange === 'function') onChange(f.fieldName, val, stateMap);
          });
        }

        overlayContainer.appendChild(el);
      });
    },

    /**
     * Fill and optionally flatten AcroForm fields using pdf-lib.
     * @param {Uint8Array|ArrayBuffer} pdfBytes
     * @param {Object} fieldValues
     * @param {boolean} flatten
     * @returns {Promise<Uint8Array>}
     */
    fillAndFlatten: function (pdfBytes, fieldValues, flatten) {
      if (!global.PDFLib) {
        return Promise.reject(new Error('PDFLib is required for FolioForms.fillAndFlatten'));
      }
      return global.PDFLib.PDFDocument.load(pdfBytes).then(function (pdfDoc) {
        var form = pdfDoc.getForm();
        var keys = Object.keys(fieldValues || {});
        for (var i = 0; i < keys.length; i++) {
          var name = keys[i];
          var val = fieldValues[name];
          try {
            var field = form.getField(name);
            var ctorName = field.constructor && field.constructor.name;
            if (ctorName === 'PDFTextField' || typeof field.setText === 'function') {
              field.setText(val == null ? '' : String(val));
            } else if (ctorName === 'PDFCheckBox' || typeof field.check === 'function') {
              if (val) field.check();
              else field.uncheck();
            } else if (ctorName === 'PDFRadioGroup' || typeof field.select === 'function') {
              if (val != null) field.select(String(val));
            } else if (ctorName === 'PDFDropdown' || ctorName === 'PDFOptionList') {
              if (val != null) field.select(String(val));
            }
          } catch (err) {
            // Skip fields not present or incompatible
          }
        }
        if (flatten !== false) {
          form.flatten();
        }
        return pdfDoc.save();
      });
    }
  };

  /* =========================================================================
   * 3. FOLIO REDACT (Overlay Tool + Verified True Redaction at 250 DPI)
   * ========================================================================= */
  var FolioRedact = {
    /**
     * Create a redaction box controller on an overlay element.
     * @param {HTMLElement} overlayEl
     * @param {number} pageIndex - 0-based
     * @param {Array} redactionsStore - shared array of { pageIndex, x, y, width, height, canvasWidth, canvasHeight }
     * @param {Function} onUpdate
     */
    attachOverlayTool: function (overlayEl, pageIndex, redactionsStore, onUpdate) {
      if (!overlayEl) return function () {};
      var drawing = false;
      var startX = 0;
      var startY = 0;
      var previewBox = null;

      function renderBoxes() {
        var existing = overlayEl.querySelectorAll('.folio-redact-box');
        for (var i = 0; i < existing.length; i++) existing[i].remove();
        redactionsStore.forEach(function (r, idx) {
          if (r.pageIndex !== pageIndex) return;
          var box = document.createElement('div');
          box.className = 'folio-redact-box';
          box.style.position = 'absolute';
          box.style.left = r.x + 'px';
          box.style.top = r.y + 'px';
          box.style.width = r.width + 'px';
          box.style.height = r.height + 'px';
          box.style.background = 'rgba(0, 0, 0, 0.85)';
          box.style.border = '1px solid #ef4444';
          box.style.cursor = 'pointer';
          box.title = 'Click to remove redaction';
          box.addEventListener('click', function (ev) {
            ev.stopPropagation();
            redactionsStore.splice(idx, 1);
            renderBoxes();
            if (typeof onUpdate === 'function') onUpdate(redactionsStore);
          });
          overlayEl.appendChild(box);
        });
      }

      function onMouseDown(e) {
        if (e.button !== 0) return;
        var rect = overlayEl.getBoundingClientRect();
        startX = e.clientX - rect.left;
        startY = e.clientY - rect.top;
        drawing = true;
        previewBox = document.createElement('div');
        previewBox.style.position = 'absolute';
        previewBox.style.left = startX + 'px';
        previewBox.style.top = startY + 'px';
        previewBox.style.width = '0px';
        previewBox.style.height = '0px';
        previewBox.style.background = 'rgba(0, 0, 0, 0.65)';
        previewBox.style.border = '1px dashed #ef4444';
        previewBox.style.pointerEvents = 'none';
        overlayEl.appendChild(previewBox);
      }

      function onMouseMove(e) {
        if (!drawing || !previewBox) return;
        var rect = overlayEl.getBoundingClientRect();
        var curX = e.clientX - rect.left;
        var curY = e.clientY - rect.top;
        previewBox.style.left = Math.min(startX, curX) + 'px';
        previewBox.style.top = Math.min(startY, curY) + 'px';
        previewBox.style.width = Math.abs(curX - startX) + 'px';
        previewBox.style.height = Math.abs(curY - startY) + 'px';
      }

      function onMouseUp(e) {
        if (!drawing) return;
        drawing = false;
        var rect = overlayEl.getBoundingClientRect();
        var curX = e.clientX - rect.left;
        var curY = e.clientY - rect.top;
        if (previewBox) {
          previewBox.remove();
          previewBox = null;
        }
        var w = Math.abs(curX - startX);
        var h = Math.abs(curY - startY);
        if (w >= 4 && h >= 4) {
          redactionsStore.push({
            pageIndex: pageIndex,
            x: Math.min(startX, curX),
            y: Math.min(startY, curY),
            width: w,
            height: h,
            overlayWidth: rect.width,
            overlayHeight: rect.height
          });
          renderBoxes();
          if (typeof onUpdate === 'function') onUpdate(redactionsStore);
        }
      }

      overlayEl.addEventListener('mousedown', onMouseDown);
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
      renderBoxes();

      return function detach() {
        overlayEl.removeEventListener('mousedown', onMouseDown);
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
      };
    },

    /**
     * Verified True Redaction on export:
     * 1. Render redacted pages at 250 DPI (willReadFrequently: true, isOffscreenCanvasSupported: false)
     * 2. Burn solid #000000 rectangles onto the rasterized canvas
     * 3. Replace the original page in pdf-lib with the flattened raster image
     * 4. Strip Info/XMP metadata
     * 5. Run post-export pdfjs getTextContent() verification asserting 0 text matches on redacted pages
     *
     * @param {Uint8Array|ArrayBuffer} pdfBytes
     * @param {Array} redactions - [{ pageIndex, x, y, width, height, overlayWidth, overlayHeight }]
     * @param {Array<string>} [forbiddenTerms] - optional terms to assert 0 matches for
     * @returns {Promise<{ bytes: Uint8Array, verified: boolean, redactedPages: number[], remainingTextItems: number }>}
     */
    exportVerifiedRedaction: function (pdfBytes, redactions, forbiddenTerms) {
      if (!global.pdfjsLib || !global.PDFLib) {
        return Promise.reject(new Error('pdfjsLib and PDFLib are required for FolioRedact'));
      }
      var DPI = 250;
      var scale = DPI / 72;
      var byPage = {};
      (redactions || []).forEach(function (r) {
        if (!byPage[r.pageIndex]) byPage[r.pageIndex] = [];
        byPage[r.pageIndex].push(r);
      });
      var redactedPageIndices = Object.keys(byPage).map(function (k) { return parseInt(k, 10); });

      return global.pdfjsLib.getDocument({
        data: pdfBytes.slice ? pdfBytes.slice(0) : pdfBytes,
        isOffscreenCanvasSupported: false
      }).promise.then(function (pdfjsDoc) {
        return global.PDFLib.PDFDocument.load(pdfBytes).then(function (pdfDoc) {
          var chain = Promise.resolve();

          redactedPageIndices.forEach(function (pageIdx) {
            chain = chain.then(function () {
              return pdfjsDoc.getPage(pageIdx + 1).then(function (page) {
                var viewport = page.getViewport({ scale: scale });
                var canvas = document.createElement('canvas');
                canvas.width = Math.round(viewport.width);
                canvas.height = Math.round(viewport.height);
                var ctx = canvas.getContext('2d', { willReadFrequently: true });

                return page.render({ canvasContext: ctx, viewport: viewport }).promise.then(function () {
                  ctx.fillStyle = '#000000';
                  byPage[pageIdx].forEach(function (r) {
                    var sx = canvas.width / (r.overlayWidth || canvas.width);
                    var sy = canvas.height / (r.overlayHeight || canvas.height);
                    ctx.fillRect(r.x * sx, r.y * sy, r.width * sx, r.height * sy);
                  });

                  var pngDataUrl = canvas.toDataURL('image/png');
                  return fetch(pngDataUrl).then(function (res) { return res.arrayBuffer(); });
                }).then(function (pngBytes) {
                  return pdfDoc.embedPng(pngBytes);
                }).then(function (embeddedPng) {
                  var origPage = pdfDoc.getPage(pageIdx);
                  var size = origPage.getSize();
                  pdfDoc.removePage(pageIdx);
                  var newPage = pdfDoc.insertPage(pageIdx, [size.width, size.height]);
                  newPage.drawImage(embeddedPng, {
                    x: 0,
                    y: 0,
                    width: size.width,
                    height: size.height
                  });
                });
              });
            });
          });

          return chain.then(function () {
            stripPdfMetadata(pdfDoc);
            return pdfDoc.save();
          });
        });
      }).then(function (exportedBytes) {
        // Post-export verification via pdfjs getTextContent()
        return global.pdfjsLib.getDocument({
          data: exportedBytes.slice ? exportedBytes.slice(0) : exportedBytes,
          isOffscreenCanvasSupported: false
        }).promise.then(function (verifyDoc) {
          var remainingTextItems = 0;
          var verifyChain = Promise.resolve();

          redactedPageIndices.forEach(function (pageIdx) {
            verifyChain = verifyChain.then(function () {
              return verifyDoc.getPage(pageIdx + 1).then(function (vPage) {
                return vPage.getTextContent().then(function (tc) {
                  var items = tc.items || [];
                  if (forbiddenTerms && forbiddenTerms.length) {
                    var fullText = items.map(function (it) { return it.str; }).join(' ').toLowerCase();
                    forbiddenTerms.forEach(function (term) {
                      if (term && fullText.indexOf(term.toLowerCase()) !== -1) {
                        remainingTextItems++;
                      }
                    });
                  } else {
                    remainingTextItems += items.filter(function (it) { return it.str && it.str.trim().length > 0; }).length;
                  }
                });
              });
            });
          });

          return verifyChain.then(function () {
            if (remainingTextItems > 0) {
              throw new Error('Verified True Redaction failed: ' + remainingTextItems + ' text matches remain on redacted pages.');
            }
            return {
              bytes: exportedBytes,
              verified: true,
              redactedPages: redactedPageIndices,
              remainingTextItems: remainingTextItems
            };
          });
        });
      });
    }
  };

  /* =========================================================================
   * 4. FOLIO TEXT REPLACE (getTextContent + Background Sample + Cover & Draw)
   * ========================================================================= */
  var FolioTextReplace = {
    /**
     * Extract clickable text runs from a pdfjs page.
     * @param {Object} pdfjsPage
     * @param {Object} viewport
     * @returns {Promise<Array>}
     */
    getTextRuns: function (pdfjsPage, viewport) {
      return pdfjsPage.getTextContent().then(function (tc) {
        var runs = [];
        var items = tc.items || [];
        for (var i = 0; i < items.length; i++) {
          var item = items[i];
          if (!item.str || !item.str.trim()) continue;
          var tx = global.pdfjsLib.Util.transform(viewport.transform, item.transform);
          var fontHeight = Math.hypot(tx[2], tx[3]) || item.height * viewport.scale || 12;
          var width = item.width * viewport.scale;
          var x = tx[4];
          var y = tx[5] - fontHeight;
          runs.push({
            id: 'run_' + i,
            str: item.str,
            x: x,
            y: y,
            width: Math.max(width, 4),
            height: Math.max(fontHeight, 8),
            fontSize: fontHeight / viewport.scale,
            pdfX: item.transform[4],
            pdfY: item.transform[5],
            pdfWidth: item.width,
            pdfHeight: fontHeight / viewport.scale
          });
        }
        return runs;
      });
    },

    /**
     * Sample background pixel color around a text run on the rendered canvas.
     * @param {HTMLCanvasElement} canvas
     * @param {Object} run
     * @returns {{ r: number, g: number, b: number, css: string }}
     */
    sampleBackgroundColor: function (canvas, run) {
      var ctx = canvas.getContext('2d', { willReadFrequently: true });
      var sampleX = Math.max(0, Math.min(canvas.width - 1, Math.round(run.x - 2)));
      var sampleY = Math.max(0, Math.min(canvas.height - 1, Math.round(run.y + run.height / 2)));
      var data = ctx.getImageData(sampleX, sampleY, 1, 1).data;
      return {
        r: data[0],
        g: data[1],
        b: data[2],
        css: 'rgb(' + data[0] + ',' + data[1] + ',' + data[2] + ')'
      };
    },

    /**
     * Apply text replacement on canvas preview and return pdf-lib edit descriptor.
     */
    applyToCanvas: function (canvas, run, replacementText, textColor) {
      var bg = this.sampleBackgroundColor(canvas, run);
      var ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = bg.css;
      ctx.fillRect(run.x - 1, run.y - 1, run.width + 2, run.height + 4);
      ctx.fillStyle = textColor || '#111827';
      ctx.font = Math.round(run.height * 0.85) + 'px sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillText(replacementText, run.x, run.y);
      return {
        bgColor: bg,
        replacementText: replacementText,
        run: run
      };
    },

    /**
     * Commit text replacements into PDF bytes via pdf-lib.
     * @param {Uint8Array|ArrayBuffer} pdfBytes
     * @param {Array} replacements - [{ pageIndex, run, replacementText, bgColor, textColor }]
     * @returns {Promise<Uint8Array>}
     */
    exportReplacements: function (pdfBytes, replacements) {
      if (!global.PDFLib) {
        return Promise.reject(new Error('PDFLib is required for FolioTextReplace.exportReplacements'));
      }
      return global.PDFLib.PDFDocument.load(pdfBytes).then(function (pdfDoc) {
        return pdfDoc.embedFont(global.PDFLib.StandardFonts.Helvetica).then(function (font) {
          (replacements || []).forEach(function (rep) {
            var page = pdfDoc.getPage(rep.pageIndex);
            var bg = rep.bgColor || { r: 255, g: 255, b: 255 };
            page.drawRectangle({
              x: rep.run.pdfX - 1,
              y: rep.run.pdfY - 2,
              width: rep.run.pdfWidth + 4,
              height: rep.run.pdfHeight + 4,
              color: global.PDFLib.rgb(bg.r / 255, bg.g / 255, bg.b / 255)
            });
            page.drawText(rep.replacementText || '', {
              x: rep.run.pdfX,
              y: rep.run.pdfY,
              size: Math.max(6, rep.run.fontSize || 11),
              font: font,
              color: global.PDFLib.rgb(0.07, 0.09, 0.15)
            });
          });
          return pdfDoc.save();
        });
      });
    }
  };

  /* =========================================================================
   * 5. FOLIO COMPRESS (Client-Side PDF Compression + Size Reporting)
   * ========================================================================= */
  var FolioCompress = {
    /**
     * Compress PDF by re-rendering pages at configurable JPEG quality (0.4 - 0.9) and stripping metadata.
     * @param {Uint8Array|ArrayBuffer} pdfBytes
     * @param {Object} options - { quality: 0.4..0.9, dpi: 120, onProgress: fn }
     * @returns {Promise<{ bytes: Uint8Array, beforeSize: number, afterSize: number, beforeFormatted: string, afterFormatted: string, savingsPercent: number }>}
     */
    compress: function (pdfBytes, options) {
      if (!global.pdfjsLib || !global.PDFLib) {
        return Promise.reject(new Error('pdfjsLib and PDFLib are required for FolioCompress'));
      }
      options = options || {};
      var quality = Math.max(0.4, Math.min(0.9, typeof options.quality === 'number' ? options.quality : 0.65));
      var dpi = options.dpi || 120;
      var scale = dpi / 72;
      var beforeSize = pdfBytes.byteLength || pdfBytes.length || 0;

      return global.pdfjsLib.getDocument({
        data: pdfBytes.slice ? pdfBytes.slice(0) : pdfBytes,
        isOffscreenCanvasSupported: false
      }).promise.then(function (pdfjsDoc) {
        return global.PDFLib.PDFDocument.create().then(function (outDoc) {
          var numPages = pdfjsDoc.numPages;
          var chain = Promise.resolve();

          for (var p = 1; p <= numPages; p++) {
            (function (pageNum) {
              chain = chain.then(function () {
                if (typeof options.onProgress === 'function') {
                  options.onProgress(pageNum / numPages, pageNum, numPages);
                }
                return pdfjsDoc.getPage(pageNum).then(function (page) {
                  var origVp = page.getViewport({ scale: 1 });
                  var renderVp = page.getViewport({ scale: scale });
                  var canvas = document.createElement('canvas');
                  canvas.width = Math.round(renderVp.width);
                  canvas.height = Math.round(renderVp.height);
                  var ctx = canvas.getContext('2d', { willReadFrequently: true });
                  ctx.fillStyle = '#ffffff';
                  ctx.fillRect(0, 0, canvas.width, canvas.height);

                  return page.render({ canvasContext: ctx, viewport: renderVp }).promise.then(function () {
                    var jpegUrl = canvas.toDataURL('image/jpeg', quality);
                    return fetch(jpegUrl).then(function (r) { return r.arrayBuffer(); });
                  }).then(function (jpegBytes) {
                    return outDoc.embedJpg(jpegBytes);
                  }).then(function (embeddedJpg) {
                    var outPage = outDoc.addPage([origVp.width, origVp.height]);
                    outPage.drawImage(embeddedJpg, {
                      x: 0,
                      y: 0,
                      width: origVp.width,
                      height: origVp.height
                    });
                  });
                });
              });
            })(p);
          }

          return chain.then(function () {
            stripPdfMetadata(outDoc);
            return outDoc.save();
          });
        });
      }).then(function (outBytes) {
        var afterSize = outBytes.byteLength || outBytes.length || 0;
        var savings = beforeSize > 0 ? Math.round(((beforeSize - afterSize) / beforeSize) * 100) : 0;
        return {
          bytes: outBytes,
          beforeSize: beforeSize,
          afterSize: afterSize,
          beforeFormatted: formatBytes(beforeSize),
          afterFormatted: formatBytes(afterSize),
          savingsPercent: savings
        };
      });
    }
  };

  /* =========================================================================
   * 6. FOLIO OCR (Lazy-loaded tesseract.js@5.1.1, eng/hin/mar, Progress/Cancel, Modal)
   * ========================================================================= */
  var FolioOCR = {
    SUPPORTED_LANGS: ['eng', 'hin', 'mar'],
    _activeWorker: null,
    _cancelled: false,

    /**
     * Run OCR on an image/canvas source.
     * @param {HTMLCanvasElement|HTMLImageElement|string} imageSource
     * @param {Object} options - { lang: 'eng'|'hin'|'mar'|'eng+hin', onProgress: fn }
     * @returns {Promise<{ text: string, confidence: number, cancelled: boolean }>}
     */
    recognize: function (imageSource, options) {
      var self = this;
      options = options || {};
      var lang = options.lang || 'eng';
      self._cancelled = false;

      return loadPinnedScript('tesseract').then(function (Tesseract) {
        return Tesseract.createWorker(lang, 1, {
          logger: function (m) {
            if (typeof options.onProgress === 'function' && m && typeof m.progress === 'number') {
              options.onProgress(m.progress, m.status || 'recognizing');
            }
          }
        });
      }).then(function (worker) {
        self._activeWorker = worker;
        if (self._cancelled) {
          return worker.terminate().then(function () {
            self._activeWorker = null;
            return { text: '', confidence: 0, cancelled: true };
          });
        }
        return worker.recognize(imageSource).then(function (result) {
          return worker.terminate().then(function () {
            self._activeWorker = null;
            return {
              text: (result && result.data && result.data.text) ? result.data.text : '',
              confidence: (result && result.data && result.data.confidence) ? result.data.confidence : 0,
              cancelled: false
            };
          });
        });
      });
    },

    cancel: function () {
      this._cancelled = true;
      if (this._activeWorker && typeof this._activeWorker.terminate === 'function') {
        var w = this._activeWorker;
        this._activeWorker = null;
        return w.terminate();
      }
      return Promise.resolve();
    },

    showResultModal: function (text, title) {
      var existing = document.getElementById('folio-ocr-modal');
      if (existing) existing.remove();

      var backdrop = document.createElement('div');
      backdrop.id = 'folio-ocr-modal';
      backdrop.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.55);display:flex;align-items:center;justify-content:center;z-index:99999;padding:16px;';

      var card = document.createElement('div');
      card.style.cssText = 'background:#fff;color:#0f172a;border-radius:10px;max-width:640px;width:100%;padding:16px;box-shadow:0 20px 40px rgba(0,0,0,0.25);display:flex;flex-direction:column;gap:12px;';

      var header = document.createElement('div');
      header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;font-weight:600;font-size:15px;';
      header.textContent = title || 'OCR Extracted Text';

      var textarea = document.createElement('textarea');
      textarea.value = text || '';
      textarea.readOnly = true;
      textarea.style.cssText = 'width:100%;height:260px;padding:10px;border:1px solid #cbd5e1;border-radius:6px;font-family:monospace;font-size:13px;resize:vertical;box-sizing:border-box;';

      var actions = document.createElement('div');
      actions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';

      var copyBtn = document.createElement('button');
      copyBtn.textContent = 'Copy Text';
      copyBtn.style.cssText = 'padding:6px 14px;border-radius:6px;border:none;background:#2563eb;color:#fff;cursor:pointer;font-size:13px;';
      copyBtn.onclick = function () {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(textarea.value);
        } else {
          textarea.select();
          document.execCommand('copy');
        }
        copyBtn.textContent = 'Copied!';
        setTimeout(function () { copyBtn.textContent = 'Copy Text'; }, 1500);
      };

      var closeBtn = document.createElement('button');
      closeBtn.textContent = 'Close';
      closeBtn.style.cssText = 'padding:6px 14px;border-radius:6px;border:1px solid #cbd5e1;background:#f8fafc;color:#0f172a;cursor:pointer;font-size:13px;';
      closeBtn.onclick = function () { backdrop.remove(); };

      actions.appendChild(copyBtn);
      actions.appendChild(closeBtn);
      card.appendChild(header);
      card.appendChild(textarea);
      card.appendChild(actions);
      backdrop.appendChild(card);
      document.body.appendChild(backdrop);
      return backdrop;
    }
  };

  /* =========================================================================
   * 7A. FOLIO IMAGE ADAPTER (PNG/JPEG/WebP: crop, rotate, flip, brightness/contrast, export)
   * ========================================================================= */
  function FolioImageAdapter() {
    this.image = null;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.state = {
      rotation: 0,
      flipH: false,
      flipV: false,
      brightness: 100,
      contrast: 100,
      crop: null // { x, y, width, height }
    };
  }

  FolioImageAdapter.prototype.open = function (fileOrBlobOrUrl) {
    var self = this;
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.crossOrigin = 'anonymous';
      var objectUrl = null;
      img.onload = function () {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        self.image = img;
        self.state = { rotation: 0, flipH: false, flipV: false, brightness: 100, contrast: 100, crop: null };
        self.render();
        resolve(self);
      };
      img.onerror = function (err) {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        reject(err || new Error('Failed to load image'));
      };
      if (typeof fileOrBlobOrUrl === 'string') {
        img.src = fileOrBlobOrUrl;
      } else {
        objectUrl = URL.createObjectURL(fileOrBlobOrUrl);
        img.src = objectUrl;
      }
    });
  };

  FolioImageAdapter.prototype.rotate = function (deg) {
    this.state.rotation = (this.state.rotation + deg + 360) % 360;
    return this.render();
  };

  FolioImageAdapter.prototype.flip = function (axis) {
    if (axis === 'h' || axis === 'horizontal') this.state.flipH = !this.state.flipH;
    if (axis === 'v' || axis === 'vertical') this.state.flipV = !this.state.flipV;
    return this.render();
  };

  FolioImageAdapter.prototype.setAdjustments = function (brightness, contrast) {
    if (typeof brightness === 'number') this.state.brightness = brightness;
    if (typeof contrast === 'number') this.state.contrast = contrast;
    return this.render();
  };

  FolioImageAdapter.prototype.crop = function (x, y, width, height) {
    this.state.crop = { x: x, y: y, width: width, height: height };
    return this.render();
  };

  FolioImageAdapter.prototype.render = function (targetCanvas) {
    if (!this.image) return this.canvas;
    var sx = this.state.crop ? this.state.crop.x : 0;
    var sy = this.state.crop ? this.state.crop.y : 0;
    var sw = this.state.crop ? this.state.crop.width : this.image.naturalWidth;
    var sh = this.state.crop ? this.state.crop.height : this.image.naturalHeight;

    var rotated = (this.state.rotation % 180) !== 0;
    var cw = rotated ? sh : sw;
    var ch = rotated ? sw : sh;

    var canvas = targetCanvas || this.canvas;
    canvas.width = Math.max(1, Math.round(cw));
    canvas.height = Math.max(1, Math.round(ch));
    var ctx = canvas.getContext('2d', { willReadFrequently: true });

    ctx.save();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.filter = 'brightness(' + this.state.brightness + '%) contrast(' + this.state.contrast + '%)';
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((this.state.rotation * Math.PI) / 180);
    ctx.scale(this.state.flipH ? -1 : 1, this.state.flipV ? -1 : 1);
    ctx.drawImage(this.image, sx, sy, sw, sh, -sw / 2, -sh / 2, sw, sh);
    ctx.restore();
    return canvas;
  };

  FolioImageAdapter.prototype.exportBlob = function (format, quality) {
    var mime = format === 'jpeg' || format === 'jpg' ? 'image/jpeg' : (format === 'webp' ? 'image/webp' : 'image/png');
    var q = typeof quality === 'number' ? quality : 0.92;
    var canvas = this.render();
    return new Promise(function (resolve) {
      canvas.toBlob(function (blob) { resolve(blob); }, mime, q);
    });
  };

  FolioImageAdapter.prototype.exportPDF = function () {
    if (!global.PDFLib) {
      return Promise.reject(new Error('PDFLib is required for FolioImageAdapter.exportPDF'));
    }
    var canvas = this.render();
    var pngUrl = canvas.toDataURL('image/png');
    return fetch(pngUrl).then(function (r) { return r.arrayBuffer(); }).then(function (pngBytes) {
      return global.PDFLib.PDFDocument.create().then(function (pdfDoc) {
        return pdfDoc.embedPng(pngBytes).then(function (img) {
          var page = pdfDoc.addPage([canvas.width, canvas.height]);
          page.drawImage(img, { x: 0, y: 0, width: canvas.width, height: canvas.height });
          return pdfDoc.save();
        });
      });
    });
  };

  /* =========================================================================
   * 7B. FOLIO TEXT/MD ADAPTER (Calm Editor, Sanitized marked+DOMPurify Preview, Export)
   * ========================================================================= */
  function FolioTextMdAdapter() {
    this.content = '';
    this.mode = 'md'; // 'txt' | 'md'
    this.container = null;
    this.editorEl = null;
    this.previewEl = null;
  }

  FolioTextMdAdapter.prototype.open = function (text, mode) {
    this.content = text == null ? '' : String(text);
    this.mode = mode === 'txt' ? 'txt' : 'md';
    if (this.editorEl) this.editorEl.value = this.content;
    return this.renderPreview();
  };

  FolioTextMdAdapter.prototype.mount = function (containerEl) {
    var self = this;
    this.container = containerEl;
    containerEl.innerHTML = '';
    containerEl.style.display = 'grid';
    containerEl.style.gridTemplateColumns = '1fr 1fr';
    containerEl.style.gap = '12px';

    var editor = document.createElement('textarea');
    editor.className = 'folio-calm-editor';
    editor.value = this.content;
    editor.style.cssText = 'width:100%;min-height:360px;padding:14px;border:1px solid #cbd5e1;border-radius:8px;font-family:ui-monospace,monospace;font-size:14px;line-height:1.6;background:#f8fafc;color:#0f172a;resize:vertical;box-sizing:border-box;';
    editor.addEventListener('input', function () {
      self.content = editor.value;
      self.renderPreview();
    });

    var preview = document.createElement('div');
    preview.className = 'folio-md-preview';
    preview.style.cssText = 'padding:14px;border:1px solid #e2e8f0;border-radius:8px;background:#ffffff;color:#0f172a;overflow:auto;min-height:360px;line-height:1.6;';

    this.editorEl = editor;
    this.previewEl = preview;
    containerEl.appendChild(editor);
    containerEl.appendChild(preview);
    return this.renderPreview();
  };

  FolioTextMdAdapter.prototype.renderPreview = function () {
    var self = this;
    if (!this.previewEl) return Promise.resolve('');
    if (this.mode === 'txt') {
      this.previewEl.textContent = this.content;
      return Promise.resolve(this.previewEl.innerHTML);
    }
    return Promise.all([loadPinnedScript('marked'), loadPinnedScript('dompurify')]).then(function (libs) {
      var markedLib = libs[0];
      var purifier = libs[1];
      var rawHtml = typeof markedLib.parse === 'function' ? markedLib.parse(self.content) : markedLib(self.content);
      var cleanHtml = purifier.sanitize(rawHtml);
      self.previewEl.innerHTML = cleanHtml;
      return cleanHtml;
    });
  };

  FolioTextMdAdapter.prototype.exportText = function () {
    return new Blob([this.content], { type: this.mode === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8' });
  };

  FolioTextMdAdapter.prototype.exportHTML = function () {
    var self = this;
    return this.renderPreview().then(function (html) {
      var doc = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Folio Export</title></head><body>' + html + '</body></html>';
      return new Blob([doc], { type: 'text/html;charset=utf-8' });
    });
  };

  FolioTextMdAdapter.prototype.exportPDF = function () {
    if (!global.PDFLib) {
      return Promise.reject(new Error('PDFLib is required for FolioTextMdAdapter.exportPDF'));
    }
    var self = this;
    return global.PDFLib.PDFDocument.create().then(function (pdfDoc) {
      return pdfDoc.embedFont(global.PDFLib.StandardFonts.Helvetica).then(function (font) {
        var pageWidth = 595.28;
        var pageHeight = 841.89;
        var margin = 48;
        var fontSize = 11;
        var lineHeight = 16;
        var page = pdfDoc.addPage([pageWidth, pageHeight]);
        var y = pageHeight - margin;
        var lines = (self.content || '').split(/\r?\n/);

        for (var i = 0; i < lines.length; i++) {
          if (y < margin + lineHeight) {
            page = pdfDoc.addPage([pageWidth, pageHeight]);
            y = pageHeight - margin;
          }
          page.drawText(lines[i], { x: margin, y: y, size: fontSize, font: font });
          y -= lineHeight;
        }
        return pdfDoc.save();
      });
    });
  };

  /* =========================================================================
   * PUBLIC EXPORT
   * ========================================================================= */
  global.FolioP1 = {
    CDNS: FOLIO_P1_CDNS,
    loadPinnedScript: loadPinnedScript,
    FolioForms: FolioForms,
    FolioRedact: FolioRedact,
    FolioTextReplace: FolioTextReplace,
    FolioCompress: FolioCompress,
    FolioOCR: FolioOCR,
    FolioImageAdapter: FolioImageAdapter,
    FolioTextMdAdapter: FolioTextMdAdapter
  };
})(typeof window !== 'undefined' ? window : globalThis);
