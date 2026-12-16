# Lumen — private PDF & ebook readers for the web

Lumen is two self-contained, installable single-page apps that can be hosted on GitHub Pages (or any static host):

| App | Folder | What it opens |
| --- | --- | --- |
| **Lumen PDF** | [`pdf-reader/`](pdf-reader/) | PDF documents |
| **Lumen Books** | [`ebook-reader/`](ebook-reader/) | EPUB, MOBI, and AZW3 ebooks |

The root [`index.html`](index.html) is a small landing page that links to both.

Both readers:

- **Remember your place per file.** Every opened file gets a fingerprint (SHA-256 of its name, size, and first/last chunks). When you reopen the same file, a “Welcome back” dialog offers to jump to the page or passage where you stopped, or start over.
- **Keep a private, on-device library.** Files and reading positions are stored in IndexedDB. Nothing is uploaded; there is no account, analytics, or backend.
- **Work offline once loaded.** Each app has a web app manifest and a service worker that precaches its shell and vendored libraries. “Install app” adds it to your desktop or home screen like a native app.
- **Host anywhere static.** All URLs are relative, so the apps work from a GitHub Pages project subpath such as `https://<user>.github.io/<repo>/pdf-reader/` without rebuilding.

## Using the apps

1. Open the landing page (or either app folder) through a web server — HTTPS or `localhost`.
2. Drop a file onto the card, or click **Open** / **Choose** and pick one.
3. Read. Progress is saved automatically as you turn pages, a few hundred milliseconds after you settle.
4. Close the tab and open the same file again (from your device or from the **Recent** shelf). Lumen shows the resume dialog.

### Lumen PDF (`pdf-reader/`)

- Page rendering with [PDF.js](https://mozilla.github.io/pdf.js/) (vendored, including CMaps, standard fonts, WASM decoders, and ICC profiles).
- Warm paper / dark reader interface, recent-document shelf with first-page thumbnails, page progress, and resume dialog.
- Clickable document outline sidebar, page number jump, zoom in/out, fit-to-page, full screen.
- Keyboard: `←`/`→`/`PageUp`/`PageDown`/`Space` turn pages, `Home`/`End` jump to ends, `+`/`-` zoom, `0` fit page, `F` full screen, `Ctrl/Cmd+O` open a file, `Esc` close outline.
- Each library entry can be removed, which deletes both its private file copy and reading position.

### Lumen Books (`ebook-reader/`)

- Ebook parsing and reflowable/fixed-layout rendering with [foliate-js](https://github.com/johnfactotum/foliate-js) (vendored together with its `zip.js` and `fflate.js` helpers).
- Parchment library with cover art (extracted from the book, with a typographic fallback cover), author, progress bar, and last-read percentage.
- Reader with:
  - contents drawer built from the book’s table of contents (current chapter highlighted),
  - progress slider (`input` seeks with `goToFraction`),
  - reading settings: **Paper / Sepia / Night** themes, text size (80–160%), typeface (Publisher / Serif / Sans), line spacing, Paginated / Scrolling flow, justify and hyphenate toggles, reset to defaults. Settings persist in `localStorage`.
  - Resume dialog showing the saved chapter/percentage and cover.
- EPUB, MOBI, and AZW3 (KF8) are accepted. Fixed-layout (pre-paginated) books render as designed; type and flow controls are disabled for them.
- Keyboard: `←`/`→`/`PageUp`/`PageDown`/`Space` turn pages, `T` toggles contents, `S` or `,` toggles settings, `Ctrl/Cmd+O` opens a file, `Esc` closes drawers. Clicking the left/right third of a page also turns it.
- **Resume accuracy:** progress is stored as an EPUB CFI plus a fraction and chapter label. MOBI books have no native CFIs, so foliate-js generates stable synthetic CFIs from the section index. If a CFI ever fails to resolve (for example after a file is replaced with a slightly different edition), Lumen falls back to the stored percentage.

## Running locally

Service workers require `http://localhost` or HTTPS. From the repository root:

```powershell
# Python 3
python -m http.server 8080

# or Node
npx http-server -p 8080
```

Then open:

- `http://localhost:8080/` — landing page
- `http://localhost:8080/pdf-reader/`
- `http://localhost:8080/ebook-reader/`

Opening the HTML files directly with `file://` will not work because ES modules and service workers need an HTTP origin.

## Deploying to GitHub Pages

1. Put the repository contents (`index.html`, `pdf-reader/`, `ebook-reader/`, `README.md`) at the root of a GitHub repository.
2. In **Settings → Pages**, choose **Deploy from a branch**, select your default branch and `/ (root)`.
3. Visit `https://<user>.github.io/<repo>/` and follow the links.

No build step or absolute paths are involved. The landing page links use relative paths (`pdf-reader/`, `ebook-reader/`), manifests use `./` scopes, and service workers register with `scope: './'`, so the apps work from a project subpath. To update a deployed app, bump the `VERSION` constant at the top of its `sw.js` so returning visitors receive the new cache.

## Project layout

```
.
├── index.html                  Landing page
├── README.md
├── pdf-reader/
│   ├── index.html              App shell, dialogs, icon sprite
│   ├── styles.css
│   ├── app.js                  PDF.js loading, IndexedDB library, resume logic
│   ├── manifest.webmanifest
│   ├── sw.js                   Service worker (shell + runtime caching)
│   ├── icons/                  favicon.svg, 192/512 PNGs, maskable, apple-touch
│   └── vendor/pdfjs/           PDF.js build, worker, cmaps, standard_fonts, wasm, iccs
└── ebook-reader/
    ├── index.html              App shell, drawers, dialogs, icon sprite
    ├── styles.css
    ├── app.js                  foliate-view setup, IndexedDB library, settings, resume
    ├── manifest.webmanifest
    ├── sw.js                   Service worker (shell + foliate modules)
    ├── icons/
    └── vendor/foliate/         foliate-js modules + vendor/zip.js, vendor/fflate.js
```

## How saving works

- **Storage:** each app uses its own IndexedDB database (`lumen-pdf` and `lumen-books`) with two object stores:
  - `documents` / `books` — small metadata records: title, author/format, size, page count or progress, thumbnail/cover, and the saved location (`lastPage` for PDFs; `lastLocation: { cfi, fraction, label, section, at }` for ebooks). These are what the library shelf renders.
  - `files` — the private copy of the original file blob, written once when a file is first opened. Progress updates only rewrite the tiny metadata record, never the blob.
- **Fingerprinting:** name-independent-ish file identity is derived from the file’s size, `lastModified`, and the first and last 256 KB (hashed with SHA-256 via Web Crypto, with a deterministic fallback when `crypto.subtle` is unavailable, e.g. non-secure contexts). The same file chosen again maps to the same library entry and bookmark.
- **When progress is saved:** after page turns/scrolls settle (debounced ~350–380 ms), when the tab is hidden or closed, and when leaving the reader. During the initial layout of an ebook and while the resume dialog is open, saving is suppressed so the stored position cannot be overwritten before you choose.
- **Storage persistence:** both apps request `navigator.storage.persist()` so the browser is less likely to evict the library under storage pressure. Deleting a library entry removes the metadata and the stored file together.

## Browser support

Modern evergreen browsers (Chrome/Edge, Firefox, Safari 16.4+). Both apps need ES modules, `Promise.withResolvers` (used by PDF.js), `dialog`, and service workers for offline/install. Installation UI depends on the browser: Chromium shows an install prompt; Safari/iOS uses Share → Add to Home Screen (instructions are shown in the in-app dialog).

## Vendored libraries and licenses

- **PDF.js** (`pdf-reader/vendor/pdfjs/`, v6.5.438) — Apache-2.0. License files are included in the vendored `wasm/` and `iccs/` folders. The unminified license header is preserved in `pdf.min.mjs` / `pdf.worker.min.mjs`.
- **foliate-js** (`ebook-reader/vendor/foliate/`) — MIT. Includes `vendor/zip.js` (zip.js, BSD-3-Clause) and `vendor/fflate.js` (fflate, MIT) as distributed by the foliate-js project. Two small guards in `paginator.js` (marked `Lumen patch`) ignore resize callbacks that fire while the book iframe is switching documents, so rapid settings changes or page turns cannot throw from the paginator’s `ResizeObserver`.

These libraries are served locally from each app; no CDN is contacted at runtime. The Content-Security-Policy meta tags in both `index.html` files restrict scripts, frames, and connections to the app’s own origin (plus `blob:`/`data:` images and fonts needed for local rendering).
