# Readers

Two small, installable web apps that run entirely in the browser. No backend, no accounts, no analytics, no tracking. Files are opened locally from the device and never uploaded.

- **PDF Reader** (`pdf-reader/`) — reads PDF files with PDF.js. Remembers the last page per file.
- **Ebook Reader** (`ebook-reader/`) — reads EPUB, MOBI, and AZW3 (KF8) files with foliate-js. Remembers the last reading position per file. Reading settings include theme, text size, line spacing, and a paged or vertical-scroll layout.

## How it works

1. Open the site on a phone or computer (HTTPS or `localhost`; service workers do not run from `file://`).
2. Tap **Open PDF** or **Open ebook** and choose a file from the device.
3. Read. The reading position is saved automatically, keyed by a fingerprint of the file's contents (size plus first and last 256 KB, SHA-256).
4. Open the same file again and the app asks **Continue where you left off?** — choose **Continue** or **Start over**.

In the ebook app, the **Aa** button opens reading settings: light, sepia, or dark theme; text size; line spacing (normal, relaxed, or wide); and layout (pages or vertical scroll). These apply to every book opened on the device.

Reading positions and settings are stored in the browser's `localStorage` on that device only. For the PDF app, a few optional PDF.js helper files (CMaps, standard fonts, WASM decoders, ICC profiles) are fetched from jsDelivr on first use and then cached by the service worker; the app shell and the ebook app work offline after the first load. Clearing site data in the browser erases saved positions.

DRM-protected ebooks cannot be opened. Password-protected PDFs prompt for the password.

## Install as an app

Both apps are PWAs with a web manifest and service worker:

- **Android / Chrome / Edge:** open the app and use the browser menu's **Install app** (or the **Install** button when the browser offers it).
- **iOS / Safari:** **Share → Add to Home Screen**.

## Deploy to GitHub Pages

1. Upload the contents of this folder to a GitHub repository, keeping the folder layout (`index.html`, `README.md`, `pdf-reader/`, `ebook-reader/`).
2. In the repository, open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, select your branch (for example `main`) and the `/ (root)` folder, then save.
4. Open `https://<user>.github.io/<repo>/`. The landing page links to both apps at `https://<user>.github.io/<repo>/pdf-reader/` and `https://<user>.github.io/<repo>/ebook-reader/`.

All URLs are relative, so the sites work at any subpath. No build step is needed.

## Files (19 total)

```
index.html
README.md
pdf-reader/
  index.html
  styles.css
  app.js
  manifest.webmanifest
  sw.js
  icons/icon-192.png
  icons/icon-512.png
  vendor/pdf.min.mjs
  vendor/pdf.worker.min.mjs
ebook-reader/
  index.html
  styles.css
  app.js
  manifest.webmanifest
  sw.js
  icons/icon-192.png
  icons/icon-512.png
  vendor/foliate.bundle.js
```

## Third-party code

- `pdf-reader/vendor/pdf.min.mjs` and `pdf-reader/vendor/pdf.worker.min.mjs` are from [PDF.js](https://github.com/mozilla/pdf.js) (`pdfjs-dist` 6.5.438), © Mozilla Foundation, Apache License 2.0. See the license header in those files and <https://www.apache.org/licenses/LICENSE-2.0>.
- `ebook-reader/vendor/foliate.bundle.js` is a minified bundle of [foliate-js](https://github.com/johnfactotum/foliate-js) (© John Factotum, MIT License), including zip.js (© Gildas Lormeau, BSD-3-Clause) and fflate (© Arjun Barrett, MIT License). The foliate-js PDF viewer branch is excluded; the paginator includes a small guard so its resize observer ignores iframes that are still loading. License texts: <https://github.com/johnfactotum/foliate-js/blob/main/LICENSE>, <https://github.com/gildas-lormeau/zip.js/blob/master/LICENSE>, <https://github.com/101arrowz/fflate/blob/master/LICENSE>.
- Icons and app code were written for this project.

## Browser support

Modern evergreen browsers (Chrome, Edge, Firefox, Safari) on phones and desktops. The PDF app needs `Promise.withResolvers` and ES modules (Chrome/Edge 119+, Safari 17.4+, Firefox 121+). Service workers and installation require HTTPS or `localhost`.
