/**
 * Folio Phase 3 (Multi-Format Merger) & Phase 4 (P2 Office Adapters)
 * Classic JS (no ESM imports), zero TODOs/placeholders.
 */
(function (global) {
  'use strict';

  /* ============================================================================
   * 1. Pinned CDN Registry & Lazy Script Loader
   * ========================================================================== */
  var FOLIO_P3P4_CDN = {
    fflate: {
      name: 'fflate',
      version: '0.8.4',
      license: 'MIT',
      url: 'https://cdn.jsdelivr.net/npm/fflate@0.8.4/umd/index.js',
      globalName: 'fflate'
    },
    mammoth: {
      name: 'mammoth',
      version: '1.13.1',
      license: 'BSD-2-Clause',
      url: 'https://cdn.jsdelivr.net/npm/mammoth@1.13.1/mammoth.browser.min.js',
      globalName: 'mammoth'
    },
    docx: {
      name: 'docx',
      version: '9.21.0',
      license: 'MIT',
      url: 'https://cdn.jsdelivr.net/npm/docx@9.21.0/build/index.umd.js',
      globalName: 'docx'
    },
    exceljs: {
      name: 'exceljs',
      version: '4.4.0',
      license: 'MIT',
      url: 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js',
      globalName: 'ExcelJS'
    },
    papaparse: {
      name: 'papaparse',
      version: '5.7.2',
      license: 'MIT',
      url: 'https://cdn.jsdelivr.net/npm/papaparse@5.7.2/papaparse.min.js',
      globalName: 'Papa'
    },
    pptxgenjs: {
      name: 'pptxgenjs',
      version: '4.0.1',
      license: 'MIT',
      url: 'https://cdn.jsdelivr.net/npm/pptxgenjs@4.0.1/dist/pptxgen.bundle.js',
      globalName: 'PptxGenJS'
    }
  };

  var _loadedScripts = {};

  function loadScript(url) {
    if (_loadedScripts[url]) return _loadedScripts[url];
    _loadedScripts[url] = new Promise(function (resolve, reject) {
      if (typeof document === 'undefined') {
        reject(new Error('Document not available for script loading: ' + url));
        return;
      }
      var existing = document.querySelector('script[src="' + url + '"]');
      if (existing && existing.dataset.loaded === 'true') {
        resolve();
        return;
      }
      var s = document.createElement('script');
      s.src = url;
      s.async = true;
      s.onload = function () {
        s.dataset.loaded = 'true';
        resolve();
      };
      s.onerror = function () {
        reject(new Error('Failed to load CDN script: ' + url));
      };
      document.head.appendChild(s);
    });
    return _loadedScripts[url];
  }

  function ensureLib(key) {
    var entry = FOLIO_P3P4_CDN[key];
    if (!entry) return Promise.reject(new Error('Unknown library key: ' + key));
    if (global[entry.globalName]) return Promise.resolve(global[entry.globalName]);
    return loadScript(entry.url).then(function () {
      if (!global[entry.globalName]) {
        throw new Error('Library loaded but global "' + entry.globalName + '" not found');
      }
      return global[entry.globalName];
    });
  }

  /* ============================================================================
   * Shared Utilities
   * ========================================================================== */
  var PAGE_SIZES = {
    Original: null,
    A4: [595.28, 841.89],
    Letter: [612, 792],
    Legal: [612, 1008]
  };

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'className') node.className = attrs[k];
        else if (k === 'style' && typeof attrs[k] === 'object') {
          Object.assign(node.style, attrs[k]);
        } else if (k.indexOf('on') === 0 && typeof attrs[k] === 'function') {
          node.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
        } else {
          node.setAttribute(k, attrs[k]);
        }
      });
    }
    if (children !== undefined && children !== null) {
      var list = Array.isArray(children) ? children : [children];
      list.forEach(function (c) {
        if (c === null || c === undefined) return;
        node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
      });
    }
    return node;
  }

  function triggerDownload(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1000);
  }

  function readFileAsArrayBuffer(file) {
    if (file.arrayBuffer) return file.arrayBuffer();
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(fr.error); };
      fr.readAsArrayBuffer(file);
    });
  }

  function readFileAsText(file) {
    if (file.text) return file.text();
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(fr.error); };
      fr.readAsText(file);
    });
  }

  function parsePageRange(rangeStr, totalPages) {
    if (!rangeStr || !String(rangeStr).trim() || String(rangeStr).trim().toLowerCase() === 'all') {
      var all = [];
      for (var i = 0; i < totalPages; i++) all.push(i);
      return all;
    }
    var indices = [];
    var seen = {};
    var parts = String(rangeStr).split(',');
    parts.forEach(function (part) {
      var p = part.trim();
      if (!p) return;
      if (p.indexOf('-') !== -1) {
        var bounds = p.split('-');
        var start = Math.max(1, parseInt(bounds[0], 10) || 1);
        var end = Math.min(totalPages, parseInt(bounds[1], 10) || totalPages);
        for (var n = start; n <= end; n++) {
          if (!seen[n - 1]) { seen[n - 1] = true; indices.push(n - 1); }
        }
      } else {
        var single = parseInt(p, 10);
        if (!isNaN(single) && single >= 1 && single <= totalPages && !seen[single - 1]) {
          seen[single - 1] = true;
          indices.push(single - 1);
        }
      }
    });
    return indices;
  }

  function wrapTextLines(text, maxChars) {
    var result = [];
    var paragraphs = String(text || '').replace(/\r\n/g, '\n').split('\n');
    paragraphs.forEach(function (para) {
      if (!para) { result.push(''); return; }
      var words = para.split(/\s+/);
      var line = '';
      words.forEach(function (w) {
        if (!line) {
          line = w;
        } else if (line.length + 1 + w.length <= maxChars) {
          line += ' ' + w;
        } else {
          result.push(line);
          line = w;
        }
      });
      if (line) result.push(line);
    });
    return result;
  }

  function webpBytesToPngBytes(uint8) {
    return new Promise(function (resolve, reject) {
      var blob = new Blob([uint8], { type: 'image/webp' });
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        try {
          var canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth || img.width;
          canvas.height = img.naturalHeight || img.height;
          var ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0);
          canvas.toBlob(function (pngBlob) {
            URL.revokeObjectURL(url);
            if (!pngBlob) { reject(new Error('WebP to PNG conversion failed')); return; }
            pngBlob.arrayBuffer().then(function (buf) {
              resolve(new Uint8Array(buf));
            }, reject);
          }, 'image/png');
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('Failed to decode WebP image'));
      };
      img.src = url;
    });
  }

  /* ============================================================================
   * 2. Phase 3: FolioMerger (Multi-Format Merger)
   * ========================================================================== */
  function FolioMerger(options) {
    this.options = Object.assign({
      container: null,
      onStatus: function () {}
    }, options || {});
    this.items = [];
    this.settings = {
      pageSize: 'A4',
      marginPt: 36,
      addToc: true,
      addBookmarks: true,
      addPageNumbers: true
    };
    this._dragIndex = null;
    if (this.options.container) {
      this.render(this.options.container);
    }
  }

  FolioMerger.prototype.detectFormat = function (filename) {
    var ext = (filename.split('.').pop() || '').toLowerCase();
    if (ext === 'pdf') return 'pdf';
    if (ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'webp') return ext === 'jpg' ? 'jpeg' : ext;
    if (ext === 'txt') return 'txt';
    if (ext === 'md' || ext === 'markdown') return 'md';
    if (ext === 'docx') return 'docx';
    if (ext === 'csv') return 'csv';
    if (ext === 'xlsx') return 'xlsx';
    return 'unknown';
  };

  FolioMerger.prototype.addFiles = function (fileList) {
    var self = this;
    var files = Array.prototype.slice.call(fileList || []);
    return Promise.all(files.map(function (file) {
      var fmt = self.detectFormat(file.name);
      if (fmt === 'unknown') {
        self.options.onStatus('Unsupported file skipped: ' + file.name);
        return null;
      }
      return readFileAsArrayBuffer(file).then(function (buf) {
        var bytes = new Uint8Array(buf);
        var item = {
          id: 'm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
          name: file.name,
          format: fmt,
          bytes: bytes,
          pageRange: 'all',
          pageCount: 1
        };
        if (fmt === 'pdf' && global.PDFLib) {
          return global.PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true }).then(function (doc) {
            item.pageCount = doc.getPageCount();
            self.items.push(item);
            return item;
          }).catch(function () {
            self.items.push(item);
            return item;
          });
        }
        self.items.push(item);
        return item;
      });
    })).then(function (added) {
      if (self.options.container) self.render(self.options.container);
      return added.filter(Boolean);
    });
  };

  FolioMerger.prototype.moveItem = function (fromIdx, toIdx) {
    if (fromIdx < 0 || fromIdx >= this.items.length || toIdx < 0 || toIdx >= this.items.length || fromIdx === toIdx) {
      return;
    }
    var moved = this.items.splice(fromIdx, 1)[0];
    this.items.splice(toIdx, 0, moved);
    if (this.options.container) this.render(this.options.container);
  };

  FolioMerger.prototype.removeItem = function (idx) {
    if (idx < 0 || idx >= this.items.length) return;
    this.items.splice(idx, 1);
    if (this.options.container) this.render(this.options.container);
  };

  FolioMerger.prototype._extractTextForItem = function (item) {
    if (item.format === 'txt' || item.format === 'md') {
      return Promise.resolve(new TextDecoder('utf-8').decode(item.bytes));
    }
    if (item.format === 'docx') {
      return ensureLib('mammoth').then(function (mammoth) {
        return mammoth.extractRawText({ arrayBuffer: item.bytes.buffer.slice(item.bytes.byteOffset, item.bytes.byteOffset + item.bytes.byteLength) });
      }).then(function (res) {
        return res.value || '';
      });
    }
    if (item.format === 'csv') {
      return ensureLib('papaparse').then(function (Papa) {
        var text = new TextDecoder('utf-8').decode(item.bytes);
        var parsed = Papa.parse(text, { skipEmptyLines: true });
        return (parsed.data || []).map(function (row) { return row.join(' | '); }).join('\n');
      });
    }
    if (item.format === 'xlsx') {
      return ensureLib('exceljs').then(function (ExcelJS) {
        var wb = new ExcelJS.Workbook();
        return wb.xlsx.load(item.bytes).then(function () {
          var lines = [];
          wb.eachSheet(function (ws) {
            lines.push('=== Sheet: ' + ws.name + ' ===');
            ws.eachRow(function (row) {
              var vals = (row.values || []).slice(1).map(function (v) {
                return v && typeof v === 'object' && v.text ? v.text : (v === null || v === undefined ? '' : String(v));
              });
              lines.push(vals.join(' | '));
            });
            lines.push('');
          });
          return lines.join('\n');
        });
      });
    }
    return Promise.resolve('');
  };

  FolioMerger.prototype.exportToPdf = function (filename) {
    var self = this;
    if (!global.PDFLib) {
      return Promise.reject(new Error('PDFLib is required for FolioMerger.exportToPdf'));
    }
    if (!this.items.length) {
      return Promise.reject(new Error('No files added to merge'));
    }

    var PDFLib = global.PDFLib;
    var outDocPromise = PDFLib.PDFDocument.create();
    var targetSize = PAGE_SIZES[this.settings.pageSize];
    var margin = Math.max(0, Number(this.settings.marginPt) || 36);
    var tocEntries = [];

    return outDocPromise.then(function (outDoc) {
      return Promise.all([
        outDoc.embedFont(PDFLib.StandardFonts.Helvetica),
        outDoc.embedFont(PDFLib.StandardFonts.HelveticaBold)
      ]).then(function (fonts) {
        var fontReg = fonts[0];
        var fontBold = fonts[1];

        function appendTextPages(title, text) {
          var size = targetSize || PAGE_SIZES.A4;
          var pageW = size[0];
          var pageH = size[1];
          var fontSize = 10.5;
          var lineHeight = 14;
          var maxChars = Math.max(30, Math.floor((pageW - margin * 2) / (fontSize * 0.52)));
          var lines = wrapTextLines(text, maxChars);
          var startPageIdx = outDoc.getPageCount();
          tocEntries.push({ title: title, pageIndex: startPageIdx });

          var page = outDoc.addPage([pageW, pageH]);
          var y = pageH - margin;
          page.drawText(title, { x: margin, y: y, size: 13, font: fontBold, color: PDFLib.rgb(0.1, 0.1, 0.15) });
          y -= 22;

          lines.forEach(function (line) {
            if (y < margin + lineHeight) {
              page = outDoc.addPage([pageW, pageH]);
              y = pageH - margin;
            }
            if (line) {
              page.drawText(line, { x: margin, y: y, size: fontSize, font: fontReg, color: PDFLib.rgb(0.12, 0.12, 0.12) });
            }
            y -= lineHeight;
          });
        }

        var chain = Promise.resolve();
        self.items.forEach(function (item) {
          chain = chain.then(function () {
            self.options.onStatus('Merging: ' + item.name);
            if (item.format === 'pdf') {
              return PDFLib.PDFDocument.load(item.bytes, { ignoreEncryption: true }).then(function (srcDoc) {
                var indices = parsePageRange(item.pageRange, srcDoc.getPageCount());
                if (!indices.length) return;
                tocEntries.push({ title: item.name, pageIndex: outDoc.getPageCount() });
                return outDoc.copyPages(srcDoc, indices).then(function (copiedPages) {
                  copiedPages.forEach(function (p) {
                    if (targetSize) {
                      var origW = p.getWidth();
                      var origH = p.getHeight();
                      var scale = Math.min((targetSize[0] - margin * 2) / origW, (targetSize[1] - margin * 2) / origH);
                      p.setSize(targetSize[0], targetSize[1]);
                      p.scaleContent(scale, scale);
                      p.translateContent((targetSize[0] - origW * scale) / 2, (targetSize[1] - origH * scale) / 2);
                    }
                    outDoc.addPage(p);
                  });
                });
              });
            }

            if (item.format === 'png' || item.format === 'jpeg' || item.format === 'webp') {
              var imgBytesPromise = item.format === 'webp' ? webpBytesToPngBytes(item.bytes) : Promise.resolve(item.bytes);
              return imgBytesPromise.then(function (imgBytes) {
                return item.format === 'jpeg' ? outDoc.embedJpg(imgBytes) : outDoc.embedPng(imgBytes);
              }).then(function (embeddedImg) {
                tocEntries.push({ title: item.name, pageIndex: outDoc.getPageCount() });
                var size = targetSize || [embeddedImg.width + margin * 2, embeddedImg.height + margin * 2];
                var page = outDoc.addPage(size);
                var availW = size[0] - margin * 2;
                var availH = size[1] - margin * 2;
                var scale = Math.min(availW / embeddedImg.width, availH / embeddedImg.height, 1);
                var drawW = embeddedImg.width * scale;
                var drawH = embeddedImg.height * scale;
                page.drawImage(embeddedImg, {
                  x: (size[0] - drawW) / 2,
                  y: (size[1] - drawH) / 2,
                  width: drawW,
                  height: drawH
                });
              });
            }

            return self._extractTextForItem(item).then(function (text) {
              appendTextPages(item.name, text);
            });
          });
        });

        return chain.then(function () {
          // Optional Table of Contents inserted at page 0
          if (self.settings.addToc && tocEntries.length > 0) {
            var tocSize = targetSize || PAGE_SIZES.A4;
            var tocPage = outDoc.insertPage(0, tocSize);
            var ty = tocSize[1] - margin;
            tocPage.drawText('Table of Contents', { x: margin, y: ty, size: 16, font: fontBold, color: PDFLib.rgb(0.1, 0.1, 0.2) });
            ty -= 28;
            tocEntries.forEach(function (entry, idx) {
              if (ty < margin + 16) return;
              var displayPage = entry.pageIndex + 2; // +1 for 1-based, +1 for inserted TOC
              var label = (idx + 1) + '. ' + entry.title;
              tocPage.drawText(label, { x: margin, y: ty, size: 11, font: fontReg });
              tocPage.drawText('p. ' + displayPage, { x: tocSize[0] - margin - 40, y: ty, size: 11, font: fontReg });
              ty -= 18;
            });
          }

          // Optional Page Numbers
          if (self.settings.addPageNumbers) {
            var pages = outDoc.getPages();
            var total = pages.length;
            pages.forEach(function (p, i) {
              var pw = p.getWidth();
              var label = (i + 1) + ' / ' + total;
              p.drawText(label, {
                x: pw / 2 - 15,
                y: Math.max(12, margin / 2),
                size: 9,
                font: fontReg,
                color: PDFLib.rgb(0.4, 0.4, 0.45)
              });
            });
          }

          return outDoc.save();
        }).then(function (pdfBytes) {
          var blob = new Blob([pdfBytes], { type: 'application/pdf' });
          if (filename) triggerDownload(blob, filename);
          self.options.onStatus('Merged PDF ready (' + outDoc.getPageCount() + ' pages)');
          return blob;
        });
      });
    });
  };

  FolioMerger.prototype.render = function (container) {
    var self = this;
    this.options.container = container;
    container.innerHTML = '';

    var root = el('div', { className: 'folio-merger', style: { fontFamily: 'system-ui, sans-serif', padding: '12px' } });

    // Controls bar
    var fileInput = el('input', {
      type: 'file',
      multiple: 'true',
      accept: '.pdf,.png,.jpg,.jpeg,.webp,.txt,.md,.docx,.csv,.xlsx',
      style: { display: 'none' },
      onChange: function (e) {
        if (e.target.files && e.target.files.length) {
          self.addFiles(e.target.files);
        }
      }
    });

    var sizeSelect = el('select', {
      onChange: function (e) { self.settings.pageSize = e.target.value; }
    }, Object.keys(PAGE_SIZES).map(function (k) {
      var opt = el('option', { value: k }, k);
      if (self.settings.pageSize === k) opt.selected = true;
      return opt;
    }));

    var marginInput = el('input', {
      type: 'number',
      value: String(self.settings.marginPt),
      min: '0',
      max: '144',
      style: { width: '64px' },
      onChange: function (e) { self.settings.marginPt = Number(e.target.value) || 0; }
    });

    var tocCheck = el('input', {
      type: 'checkbox',
      onChange: function (e) { self.settings.addToc = e.target.checked; }
    });
    tocCheck.checked = self.settings.addToc;

    var numCheck = el('input', {
      type: 'checkbox',
      onChange: function (e) { self.settings.addPageNumbers = e.target.checked; }
    });
    numCheck.checked = self.settings.addPageNumbers;

    var toolbar = el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', marginBottom: '12px' } }, [
      fileInput,
      el('button', { type: 'button', onClick: function () { fileInput.click(); } }, '+ Add Files'),
      el('label', null, ['Page Size: ', sizeSelect]),
      el('label', null, ['Margin (pt): ', marginInput]),
      el('label', null, [tocCheck, ' TOC']),
      el('label', null, [numCheck, ' Page Numbers']),
      el('button', {
        type: 'button',
        onClick: function () {
          self.exportToPdf('folio-merged.pdf').catch(function (err) {
            self.options.onStatus('Merge error: ' + err.message);
          });
        }
      }, 'Export Merged PDF')
    ]);

    // Item list + live preview
    var listEl = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } });
    if (!this.items.length) {
      listEl.appendChild(el('div', { style: { padding: '20px', border: '1px dashed #999', textAlign: 'center', color: '#666' } },
        'Add PDF, PNG/JPEG/WebP, TXT, MD, DOCX, CSV, or XLSX files to merge.'));
    } else {
      this.items.forEach(function (item, idx) {
        var row = el('div', {
          draggable: 'true',
          style: {
            display: 'flex', alignItems: 'center', gap: '8px', padding: '8px',
            border: '1px solid #ccc', borderRadius: '6px', background: '#fafafa', cursor: 'grab'
          },
          onDragstart: function () { self._dragIndex = idx; },
          onDragover: function (e) { e.preventDefault(); },
          onDrop: function (e) {
            e.preventDefault();
            if (self._dragIndex !== null) {
              self.moveItem(self._dragIndex, idx);
              self._dragIndex = null;
            }
          }
        }, [
          el('span', { style: { fontWeight: '600', minWidth: '24px' } }, String(idx + 1) + '.'),
          el('span', { style: { flex: '1' } }, item.name + ' (' + item.format.toUpperCase() + (item.format === 'pdf' ? ', ' + item.pageCount + 'p' : '') + ')'),
          el('input', {
            type: 'text',
            value: item.pageRange,
            title: 'Page range (e.g. 1-3, 5 or all)',
            style: { width: '90px' },
            onChange: function (e) { item.pageRange = e.target.value; }
          }),
          el('button', { type: 'button', onClick: function () { self.moveItem(idx, idx - 1); } }, '↑'),
          el('button', { type: 'button', onClick: function () { self.moveItem(idx, idx + 1); } }, '↓'),
          el('button', { type: 'button', onClick: function () { self.removeItem(idx); } }, '✕')
        ]);
        listEl.appendChild(row);
      });
    }

    root.appendChild(toolbar);
    root.appendChild(listEl);
    container.appendChild(root);
  };

  /* ============================================================================
   * 3. Phase 4: FolioOfficeAdapters (DocxAdapter, SheetAdapter, PptxAdapter)
   * ========================================================================== */

  /* --- 3A. DocxAdapter --- */
  function DocxAdapter(options) {
    this.options = Object.assign({ container: null, onStatus: function () {} }, options || {});
    this.filename = 'document.docx';
    this.paragraphs = [];
    if (this.options.container) this.render(this.options.container);
  }

  DocxAdapter.prototype.openFile = function (file) {
    var self = this;
    this.filename = file.name || 'document.docx';
    return readFileAsArrayBuffer(file).then(function (buf) {
      return ensureLib('mammoth').then(function (mammoth) {
        return mammoth.extractRawText({ arrayBuffer: buf });
      }).then(function (res) {
        var text = res.value || '';
        self.paragraphs = text.split(/\n+/).map(function (t) { return t.trim(); }).filter(Boolean);
        if (!self.paragraphs.length) self.paragraphs = [''];
        if (self.options.container) self.render(self.options.container);
        return self.paragraphs;
      }).catch(function () {
        // Fallback: fflate + DOMParser
        return ensureLib('fflate').then(function (fflate) {
          var files = fflate.unzipSync(new Uint8Array(buf));
          var docXml = files['word/document.xml'];
          if (!docXml) throw new Error('Invalid DOCX: missing word/document.xml');
          var xmlStr = new TextDecoder('utf-8').decode(docXml);
          var dom = new DOMParser().parseFromString(xmlStr, 'application/xml');
          var pNodes = dom.getElementsByTagName('w:p');
          var paras = [];
          for (var i = 0; i < pNodes.length; i++) {
            var tNodes = pNodes[i].getElementsByTagName('w:t');
            var line = '';
            for (var j = 0; j < tNodes.length; j++) line += tNodes[j].textContent || '';
            if (line.trim()) paras.push(line.trim());
          }
          self.paragraphs = paras.length ? paras : [''];
          if (self.options.container) self.render(self.options.container);
          return self.paragraphs;
        });
      });
    });
  };

  DocxAdapter.prototype.exportDocx = function (filename) {
    var self = this;
    return ensureLib('docx').then(function (docxLib) {
      var doc = new docxLib.Document({
        sections: [{
          children: self.paragraphs.map(function (p) {
            return new docxLib.Paragraph({
              children: [new docxLib.TextRun(p)]
            });
          })
        }]
      });
      return docxLib.Packer.toBlob(doc);
    }).then(function (blob) {
      triggerDownload(blob, filename || self.filename.replace(/\.docx$/i, '') + '-edited.docx');
      return blob;
    });
  };

  DocxAdapter.prototype.exportPdf = function (filename) {
    if (!global.PDFLib) return Promise.reject(new Error('PDFLib is required'));
    var self = this;
    return global.PDFLib.PDFDocument.create().then(function (doc) {
      return doc.embedFont(global.PDFLib.StandardFonts.Helvetica).then(function (font) {
        var page = doc.addPage(PAGE_SIZES.A4);
        var margin = 48;
        var y = PAGE_SIZES.A4[1] - margin;
        self.paragraphs.forEach(function (para) {
          var lines = wrapTextLines(para, 82);
          lines.forEach(function (line) {
            if (y < margin + 16) {
              page = doc.addPage(PAGE_SIZES.A4);
              y = PAGE_SIZES.A4[1] - margin;
            }
            page.drawText(line, { x: margin, y: y, size: 11, font: font });
            y -= 15;
          });
          y -= 8;
        });
        return doc.save();
      });
    }).then(function (bytes) {
      var blob = new Blob([bytes], { type: 'application/pdf' });
      triggerDownload(blob, filename || self.filename.replace(/\.docx$/i, '') + '.pdf');
      return blob;
    });
  };

  DocxAdapter.prototype.render = function (container) {
    var self = this;
    this.options.container = container;
    container.innerHTML = '';

    var banner = el('div', {
      style: { padding: '8px 12px', background: '#fff3cd', border: '1px solid #ffeeba', color: '#856404', borderRadius: '4px', marginBottom: '10px', fontSize: '13px' }
    }, 'Formatting-loss warning: Complex DOCX styles, tables, and embedded layouts are simplified to editable plain paragraphs.');

    var fileInput = el('input', {
      type: 'file',
      accept: '.docx',
      style: { display: 'none' },
      onChange: function (e) { if (e.target.files[0]) self.openFile(e.target.files[0]); }
    });

    var toolbar = el('div', { style: { display: 'flex', gap: '8px', marginBottom: '10px' } }, [
      fileInput,
      el('button', { type: 'button', onClick: function () { fileInput.click(); } }, 'Open .DOCX'),
      el('button', { type: 'button', onClick: function () { self.paragraphs.push(''); self.render(container); } }, '+ Paragraph'),
      el('button', { type: 'button', onClick: function () { self.exportDocx(); } }, 'Export .DOCX'),
      el('button', { type: 'button', onClick: function () { self.exportPdf(); } }, 'Export .PDF')
    ]);

    var editor = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } });
    this.paragraphs.forEach(function (p, idx) {
      var ta = el('textarea', {
        rows: '2',
        style: { width: '100%', padding: '6px', fontFamily: 'inherit', fontSize: '13px' },
        onInput: function (e) { self.paragraphs[idx] = e.target.value; }
      });
      ta.value = p;
      editor.appendChild(ta);
    });

    container.appendChild(el('div', { className: 'folio-docx-adapter' }, [banner, toolbar, editor]));
  };

  /* --- 3B. SheetAdapter --- */
  function SheetAdapter(options) {
    this.options = Object.assign({ container: null, onStatus: function () {} }, options || {});
    this.filename = 'spreadsheet.xlsx';
    this.sheets = [{ name: 'Sheet1', rows: [['', '']] }];
    this.activeSheetIndex = 0;
    if (this.options.container) this.render(this.options.container);
  }

  SheetAdapter.prototype.openFile = function (file) {
    var self = this;
    this.filename = file.name || 'spreadsheet.xlsx';
    var isCsv = /\.csv$/i.test(this.filename);
    if (isCsv) {
      return Promise.all([readFileAsText(file), ensureLib('papaparse')]).then(function (res) {
        var parsed = res[1].parse(res[0], { skipEmptyLines: false });
        self.sheets = [{ name: 'CSV', rows: (parsed.data && parsed.data.length) ? parsed.data : [['']] }];
        self.activeSheetIndex = 0;
        if (self.options.container) self.render(self.options.container);
        return self.sheets;
      });
    }
    return Promise.all([readFileAsArrayBuffer(file), ensureLib('exceljs')]).then(function (res) {
      var wb = new res[1].Workbook();
      return wb.xlsx.load(res[0]).then(function () {
        var sheets = [];
        wb.eachSheet(function (ws) {
          var rows = [];
          ws.eachRow(function (row) {
            var vals = (row.values || []).slice(1).map(function (v) {
              return v && typeof v === 'object' && v.text ? v.text : (v === null || v === undefined ? '' : String(v));
            });
            rows.push(vals);
          });
          sheets.push({ name: ws.name, rows: rows.length ? rows : [['']] });
        });
        self.sheets = sheets.length ? sheets : [{ name: 'Sheet1', rows: [['']] }];
        self.activeSheetIndex = 0;
        if (self.options.container) self.render(self.options.container);
        return self.sheets;
      });
    });
  };

  SheetAdapter.prototype.addRow = function () {
    var sheet = this.sheets[this.activeSheetIndex];
    var cols = (sheet.rows[0] && sheet.rows[0].length) || 1;
    var empty = [];
    for (var i = 0; i < cols; i++) empty.push('');
    sheet.rows.push(empty);
    if (this.options.container) this.render(this.options.container);
  };

  SheetAdapter.prototype.deleteRow = function (rowIdx) {
    var sheet = this.sheets[this.activeSheetIndex];
    if (sheet.rows.length <= 1) return;
    sheet.rows.splice(rowIdx, 1);
    if (this.options.container) this.render(this.options.container);
  };

  SheetAdapter.prototype.exportXlsx = function (filename) {
    var self = this;
    return ensureLib('exceljs').then(function (ExcelJS) {
      var wb = new ExcelJS.Workbook();
      self.sheets.forEach(function (s) {
        var ws = wb.addWorksheet(s.name || 'Sheet');
        s.rows.forEach(function (r) { ws.addRow(r); });
      });
      return wb.xlsx.writeBuffer();
    }).then(function (buf) {
      var blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      triggerDownload(blob, filename || self.filename.replace(/\.(xlsx|csv)$/i, '') + '.xlsx');
      return blob;
    });
  };

  SheetAdapter.prototype.exportCsv = function (filename) {
    var self = this;
    return ensureLib('papaparse').then(function (Papa) {
      var sheet = self.sheets[self.activeSheetIndex];
      var csv = Papa.unparse(sheet.rows);
      var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      triggerDownload(blob, filename || (sheet.name || 'sheet') + '.csv');
      return blob;
    });
  };

  SheetAdapter.prototype.exportPdf = function (filename) {
    if (!global.PDFLib) return Promise.reject(new Error('PDFLib is required'));
    var self = this;
    return global.PDFLib.PDFDocument.create().then(function (doc) {
      return doc.embedFont(global.PDFLib.StandardFonts.Helvetica).then(function (font) {
        var sheet = self.sheets[self.activeSheetIndex];
        var page = doc.addPage(PAGE_SIZES.A4);
        var margin = 36;
        var y = PAGE_SIZES.A4[1] - margin;
        sheet.rows.forEach(function (row) {
          if (y < margin + 16) {
            page = doc.addPage(PAGE_SIZES.A4);
            y = PAGE_SIZES.A4[1] - margin;
          }
          page.drawText(row.join(' | '), { x: margin, y: y, size: 9.5, font: font });
          y -= 14;
        });
        return doc.save();
      });
    }).then(function (bytes) {
      var blob = new Blob([bytes], { type: 'application/pdf' });
      triggerDownload(blob, filename || self.filename.replace(/\.(xlsx|csv)$/i, '') + '.pdf');
      return blob;
    });
  };

  SheetAdapter.prototype.render = function (container) {
    var self = this;
    this.options.container = container;
    container.innerHTML = '';

    var fileInput = el('input', {
      type: 'file',
      accept: '.csv,.xlsx',
      style: { display: 'none' },
      onChange: function (e) { if (e.target.files[0]) self.openFile(e.target.files[0]); }
    });

    var toolbar = el('div', { style: { display: 'flex', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' } }, [
      fileInput,
      el('button', { type: 'button', onClick: function () { fileInput.click(); } }, 'Open .CSV / .XLSX'),
      el('button', { type: 'button', onClick: function () { self.addRow(); } }, '+ Row'),
      el('button', { type: 'button', onClick: function () { self.exportXlsx(); } }, 'Export .XLSX'),
      el('button', { type: 'button', onClick: function () { self.exportCsv(); } }, 'Export .CSV'),
      el('button', { type: 'button', onClick: function () { self.exportPdf(); } }, 'Export .PDF')
    ]);

    var tabs = el('div', { style: { display: 'flex', gap: '4px', marginBottom: '8px' } },
      this.sheets.map(function (s, idx) {
        return el('button', {
          type: 'button',
          style: { fontWeight: idx === self.activeSheetIndex ? '700' : '400' },
          onClick: function () { self.activeSheetIndex = idx; self.render(container); }
        }, s.name);
      })
    );

    var activeSheet = this.sheets[this.activeSheetIndex];
    var table = el('table', { style: { borderCollapse: 'collapse', width: '100%' } });
    activeSheet.rows.forEach(function (row, rIdx) {
      var tr = el('tr');
      row.forEach(function (cell, cIdx) {
        var inp = el('input', {
          type: 'text',
          value: cell,
          style: { width: '100%', border: 'none', padding: '4px', boxSizing: 'border-box' },
          onInput: function (e) { activeSheet.rows[rIdx][cIdx] = e.target.value; }
        });
        tr.appendChild(el('td', { style: { border: '1px solid #ccc', padding: '0' } }, inp));
      });
      tr.appendChild(el('td', { style: { border: '1px solid #ccc', width: '32px', textAlign: 'center' } },
        el('button', { type: 'button', onClick: function () { self.deleteRow(rIdx); } }, '✕')));
      table.appendChild(tr);
    });

    container.appendChild(el('div', { className: 'folio-sheet-adapter' }, [toolbar, tabs, table]));
  };

  /* --- 3C. PptxAdapter --- */
  function PptxAdapter(options) {
    this.options = Object.assign({ container: null, onStatus: function () {} }, options || {});
    this.filename = 'presentation.pptx';
    this.slides = [{ title: 'Slide 1', body: '', notes: '' }];
    if (this.options.container) this.render(this.options.container);
  }

  PptxAdapter.prototype.openFile = function (file) {
    var self = this;
    this.filename = file.name || 'presentation.pptx';
    return Promise.all([readFileAsArrayBuffer(file), ensureLib('fflate')]).then(function (res) {
      var files = res[1].unzipSync(new Uint8Array(res[0]));
      var slideKeys = Object.keys(files).filter(function (k) {
        return /^ppt\/slides\/slide\d+\.xml$/i.test(k);
      }).sort(function (a, b) {
        return parseInt(a.match(/\d+/)[0], 10) - parseInt(b.match(/\d+/)[0], 10);
      });

      var parser = new DOMParser();
      var slides = slideKeys.map(function (key, idx) {
        var xmlStr = new TextDecoder('utf-8').decode(files[key]);
        var dom = parser.parseFromString(xmlStr, 'application/xml');
        var tNodes = dom.getElementsByTagName('a:t');
        var texts = [];
        for (var i = 0; i < tNodes.length; i++) {
          var val = (tNodes[i].textContent || '').trim();
          if (val) texts.push(val);
        }
        var slideNum = key.match(/\d+/)[0];
        var noteKey = 'ppt/notesSlides/notesSlide' + slideNum + '.xml';
        var notes = '';
        if (files[noteKey]) {
          var noteDom = parser.parseFromString(new TextDecoder('utf-8').decode(files[noteKey]), 'application/xml');
          var nt = noteDom.getElementsByTagName('a:t');
          var nList = [];
          for (var j = 0; j < nt.length; j++) {
            var nv = (nt[j].textContent || '').trim();
            if (nv) nList.push(nv);
          }
          notes = nList.join(' ');
        }
        return {
          title: texts[0] || ('Slide ' + (idx + 1)),
          body: texts.slice(1).join('\n'),
          notes: notes
        };
      });

      self.slides = slides.length ? slides : [{ title: 'Slide 1', body: '', notes: '' }];
      if (self.options.container) self.render(self.options.container);
      return self.slides;
    });
  };

  PptxAdapter.prototype.moveSlide = function (fromIdx, toIdx) {
    if (fromIdx < 0 || fromIdx >= this.slides.length || toIdx < 0 || toIdx >= this.slides.length || fromIdx === toIdx) return;
    var s = this.slides.splice(fromIdx, 1)[0];
    this.slides.splice(toIdx, 0, s);
    if (this.options.container) this.render(this.options.container);
  };

  PptxAdapter.prototype.deleteSlide = function (idx) {
    if (this.slides.length <= 1) return;
    this.slides.splice(idx, 1);
    if (this.options.container) this.render(this.options.container);
  };

  PptxAdapter.prototype.exportPptx = function (filename) {
    var self = this;
    return ensureLib('pptxgenjs').then(function (PptxGenJS) {
      var pptx = new PptxGenJS();
      self.slides.forEach(function (s) {
        var slide = pptx.addSlide();
        if (s.title) slide.addText(s.title, { x: 0.5, y: 0.5, w: 9, h: 0.8, fontSize: 24, bold: true });
        if (s.body) slide.addText(s.body, { x: 0.5, y: 1.5, w: 9, h: 4.5, fontSize: 14 });
        if (s.notes) slide.addNotes(s.notes);
      });
      return pptx.writeFile({ fileName: filename || self.filename.replace(/\.pptx$/i, '') + '-edited.pptx' });
    });
  };

  PptxAdapter.prototype.exportPdf = function (filename) {
    if (!global.PDFLib) return Promise.reject(new Error('PDFLib is required'));
    var self = this;
    return global.PDFLib.PDFDocument.create().then(function (doc) {
      return Promise.all([
        doc.embedFont(global.PDFLib.StandardFonts.Helvetica),
        doc.embedFont(global.PDFLib.StandardFonts.HelveticaBold)
      ]).then(function (fonts) {
        var fontReg = fonts[0];
        var fontBold = fonts[1];
        self.slides.forEach(function (s) {
          var page = doc.addPage([792, 612]); // Landscape Letter
          var y = 550;
          if (s.title) {
            page.drawText(s.title, { x: 48, y: y, size: 20, font: fontBold });
            y -= 32;
          }
          wrapTextLines(s.body, 95).forEach(function (line) {
            if (y < 60) return;
            page.drawText(line, { x: 48, y: y, size: 12, font: fontReg });
            y -= 16;
          });
        });
        return doc.save();
      });
    }).then(function (bytes) {
      var blob = new Blob([bytes], { type: 'application/pdf' });
      triggerDownload(blob, filename || self.filename.replace(/\.pptx$/i, '') + '.pdf');
      return blob;
    });
  };

  PptxAdapter.prototype.render = function (container) {
    var self = this;
    this.options.container = container;
    container.innerHTML = '';

    var banner = el('div', {
      style: { padding: '8px 12px', background: '#fff3cd', border: '1px solid #ffeeba', color: '#856404', borderRadius: '4px', marginBottom: '10px', fontSize: '13px' }
    }, 'Formatting-loss warning: Slide themes, animations, and vector shapes are not preserved; only slide text and speaker notes are edited.');

    var fileInput = el('input', {
      type: 'file',
      accept: '.pptx',
      style: { display: 'none' },
      onChange: function (e) { if (e.target.files[0]) self.openFile(e.target.files[0]); }
    });

    var toolbar = el('div', { style: { display: 'flex', gap: '8px', marginBottom: '10px' } }, [
      fileInput,
      el('button', { type: 'button', onClick: function () { fileInput.click(); } }, 'Open .PPTX'),
      el('button', { type: 'button', onClick: function () { self.slides.push({ title: 'New Slide', body: '', notes: '' }); self.render(container); } }, '+ Slide'),
      el('button', { type: 'button', onClick: function () { self.exportPptx(); } }, 'Export .PPTX'),
      el('button', { type: 'button', onClick: function () { self.exportPdf(); } }, 'Export .PDF')
    ]);

    var list = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });
    this.slides.forEach(function (s, idx) {
      var titleInp = el('input', {
        type: 'text',
        value: s.title,
        placeholder: 'Slide Title',
        style: { width: '100%', fontWeight: '600', padding: '4px', marginBottom: '4px' },
        onInput: function (e) { s.title = e.target.value; }
      });
      var bodyTa = el('textarea', {
        rows: '3',
        placeholder: 'Slide body text',
        style: { width: '100%', padding: '4px', marginBottom: '4px' },
        onInput: function (e) { s.body = e.target.value; }
      });
      bodyTa.value = s.body;
      var notesTa = el('textarea', {
        rows: '2',
        placeholder: 'Speaker notes',
        style: { width: '100%', padding: '4px', background: '#f8f9fa' },
        onInput: function (e) { s.notes = e.target.value; }
      });
      notesTa.value = s.notes;

      var card = el('div', { style: { border: '1px solid #ccc', borderRadius: '6px', padding: '8px' } }, [
        el('div', { style: { display: 'flex', justifyContent: 'space-between', marginBottom: '6px' } }, [
          el('strong', null, 'Slide ' + (idx + 1)),
          el('div', { style: { display: 'flex', gap: '4px' } }, [
            el('button', { type: 'button', onClick: function () { self.moveSlide(idx, idx - 1); } }, '↑'),
            el('button', { type: 'button', onClick: function () { self.moveSlide(idx, idx + 1); } }, '↓'),
            el('button', { type: 'button', onClick: function () { self.deleteSlide(idx); } }, '✕')
          ])
        ]),
        titleInp,
        bodyTa,
        notesTa
      ]);
      list.appendChild(card);
    });

    container.appendChild(el('div', { className: 'folio-pptx-adapter' }, [banner, toolbar, list]));
  };

  /* ============================================================================
   * 4. Export Public API
   * ========================================================================== */
  global.FOLIO_P3P4_CDN = FOLIO_P3P4_CDN;
  global.FolioMerger = FolioMerger;
  global.FolioOfficeAdapters = {
    DocxAdapter: DocxAdapter,
    SheetAdapter: SheetAdapter,
    PptxAdapter: PptxAdapter
  };
  global.FolioP3P4 = {
    CDN: FOLIO_P3P4_CDN,
    ensureLib: ensureLib,
    FolioMerger: FolioMerger,
    FolioOfficeAdapters: global.FolioOfficeAdapters
  };
})(typeof window !== 'undefined' ? window : globalThis);
