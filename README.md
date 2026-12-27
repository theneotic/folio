# Folio

**A private, browser-based document studio.** Edit, annotate, redact, OCR, merge, and convert PDFs, images, Markdown, and Office files directly on your device — with zero uploads, zero accounts, and zero watermarks.

**Live Studio:** [folio-indol-xi.vercel.app](https://folio-indol-xi.vercel.app)

---

## Why Folio

Most online PDF tools upload your documents to remote servers, gate basic exports behind subscriptions, or fake redaction by drawing a black box over selectable text.

Folio runs **100% client-side** in your browser:

- **Zero-Upload Privacy Guard (`FolioNetGuard`)**: Intercepts `fetch` and `sendBeacon` at runtime to block outbound document payloads and logs every network request in the built-in Privacy Audit panel (`0 B uploaded`).
- **Document-Unit Coordinate Engine**: Stores annotations in raw PDF point space (`1 pt = 1/72 in`) using PDF.js viewport inverse matrices, keeping exported objects within `<= 1 pt` of preview across `0°`, `90°`, `180°`, and `270°` rotated or cropped pages.
- **Verified True Redaction**: Renders redacted pages at `250 DPI`, burns solid `#000000` regions into the rasterized page, strips `Info` and `XMP` metadata, and runs a post-export `getTextContent()` verification pass asserting `0` remaining text matches.
- **Hindi & Marathi Devanagari Shaping**: Uses `harfbuzzjs` (`hb.wasm`) + `Noto Sans Devanagari` to shape complex matras and conjuncts into crisp vector glyph outlines, avoiding `@pdf-lib/fontkit` Indic shaping breaks.
- **Virtualized 200+ Page Viewport**: Uses `IntersectionObserver` windowing and software-backed canvas recycling (`willReadFrequently: true`, `isOffscreenCanvasSupported: false`) for smooth scrolling on mobile and desktop.
- **120-Step Undo/Redo & Crash Recovery**: Immutable original sources and session snapshots persisted in `IndexedDB` so reloading mid-edit restores your workspace.

---

## Capabilities

| Area | Features |
| :--- | :--- |
| **PDF Core** | View, virtualized 200+ page scroll, incremental search, zoom/fit, before/after split compare, encrypted PDF unlock, corrupt PDF error recovery |
| **Annotate & Sign** | Select/move/resize, Add Text (Latin, Hindi, Marathi), Highlight, Rectangle, Ellipse, Arrow, Freehand Ink, Sticky Notes, Image insert, Draw/Type/Stamp Signature Studio (saved locally in IndexedDB) |
| **Page Organizer** | Drag-and-drop & button reorder, rotate (`-90°` / `+90°` / `180°`), delete, append/merge PDFs, split every `N` pages, extract page ranges (`1-3, 5`) |
| **Advanced PDF** | Interactive AcroForm fill & flatten, Verified True Redaction, Visual Text Replacement (with background color sampling), client-side PDF compression, offline OCR (`eng` + `hin` + `mar`) |
| **Multi-Format Merger** | Combine PDF, PNG/JPEG/WebP, TXT, Markdown, DOCX, CSV, and XLSX with per-item page ranges, reordering, target page size, margins, bookmarks/TOC, and page numbers |
| **File & Office Editors** | Image editor (crop, rotate, flip, brightness/contrast), TXT/Markdown editor (live sanitized preview), DOCX, CSV/XLSX, and PPTX editors (with formatting-fidelity warnings) |
| **Studio UX** | Daylight Paper Editorial & Dark themes, Command Palette (`Ctrl/Cmd+K`), Pre-Export Verification audit, responsive desktop 3-pane & mobile bottom-sheet layouts |

---

## Project Structure

```text
folio/
├── index.html              # Studio shell, semantic modals, mobile sheets
├── styles/
│   ├── tokens.css          # Daylight Paper Editorial & Dark theme tokens
│   ├── layout.css          # Responsive 3-pane desktop & mobile shell
│   └── components.css      # Split home, wireframe diagram, inspector, modals
└── js/
    ├── storage.js          # IndexedDB immutable sources, autosave, saved assets
    ├── core.js             # Pinned CDN registry, NetGuard, LibLoader, State, History
    ├── pdf-engine.js       # PDF adapter, virtualized renderer, org, search, export
    ├── tools.js            # Interactive canvas tools & Signature/Stamp Studio
    ├── p1-advanced.js      # Forms, Verified Redact, TextReplace, Compress, OCR, Image, MD
    ├── merger-office.js    # Multi-format Merger & DOCX/XLSX/CSV/PPTX adapters
    └── ui.js               # UI controller, Command Palette, keyboard shortcuts
```

---

## Pinned Lazy-Loaded Libraries

All external libraries are lazy-loaded on demand from pinned versions with zero telemetry:

| Library | Version | Licence | Purpose |
| :--- | :--- | :--- | :--- |
| `pdfjs-dist` | `4.10.38` | Apache-2.0 | PDF parsing, rendering, text extraction |
| `pdf-lib` | `1.17.1` | MIT | PDF creation, editing, forms, merging |
| `harfbuzzjs` | `1.6.4` | MIT | Devanagari & Unicode vector glyph shaping |
| `tesseract.js` | `5.1.1` | Apache-2.0 | Client-side OCR (`eng`, `hin`, `mar`) |
| `marked` | `18.4.4` | MIT | Markdown parsing |
| `dompurify` | `3.5.2` | Apache-2.0 | HTML sanitization |
| `fflate` | `0.8.4` | MIT | ZIP unpack/repack for OOXML |
| `mammoth` / `docx` | `1.13.1` / `9.21.0` | BSD-2-Clause / MIT | DOCX reading & export |
| `exceljs` / `papaparse` | `4.4.0` / `5.7.2` | MIT | XLSX & CSV editing/export |
| `pptxgenjs` | `4.0.1` | MIT | PPTX export |
| `Noto Sans` / `Noto Sans Devanagari` | `0.4.2` | MIT + OFL-1.1 | Unicode & Indic font coverage |

---

## Run Locally

No build step required. Serve the directory with any static HTTP server:

```bash
git clone https://github.com/theneotic/folio.git
cd folio
python3 -m http.server 4174
```

Then open `http://localhost:4174`.
