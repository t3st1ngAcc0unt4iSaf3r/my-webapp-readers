import * as pdfjsLib from './vendor/pdf.min.mjs';

const PDFJS_VERSION = '6.5.438';
const PDFJS_CDN = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/`;
const POSITIONS_KEY = 'plain-pdf-reader:positions:v1';
const APP_TITLE = 'PDF Reader';
const MAX_PAGE_WIDTH = 900;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;

const $ = (id) => document.getElementById(id);

const els = {
  fileInput: $('fileInput'),
  homeView: $('homeView'),
  readerView: $('readerView'),
  installBtn: $('installBtn'),
  openBtn: $('openBtn'),
  openBtnBig: $('openBtnBig'),
  backBtn: $('backBtn'),
  docTitle: $('docTitle'),
  docMeta: $('docMeta'),
  readerOpenBtn: $('readerOpenBtn'),
  scroller: $('scroller'),
  pageWrap: $('pageWrap'),
  status: $('status'),
  statusText: $('statusText'),
  errorPanel: $('errorPanel'),
  errorText: $('errorText'),
  errorHomeBtn: $('errorHomeBtn'),
  errorOpenBtn: $('errorOpenBtn'),
  prevBtn: $('prevBtn'),
  pageInput: $('pageInput'),
  pageTotal: $('pageTotal'),
  nextBtn: $('nextBtn'),
  zoomOutBtn: $('zoomOutBtn'),
  fitBtn: $('fitBtn'),
  zoomInBtn: $('zoomInBtn'),
  resumeDialog: $('resumeDialog'),
  resumeText: $('resumeText'),
  resumeBook: $('resumeBook'),
  startOverBtn: $('startOverBtn'),
  resumeBtn: $('resumeBtn'),
  toast: $('toast'),
};

const state = {
  pdf: null,
  file: null,
  id: null,
  pages: 0,
  page: 1,
  renderedPage: 0,
  zoom: 1,
  token: 0,
  renderSeq: 0,
  renderTask: null,
  lastScrollerWidth: 0,
  loading: false,
  ready: false,
  awaitingResume: false,
  resumeOffer: null,
  lastSaved: null,
};

let installPrompt = null;
let toastTimer = 0;
let resizeTimer = 0;

/* -------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* -------------------------------------------------------------------------- */

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function titleFromFilename(name) {
  return cleanText(String(name || 'Untitled').replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ')) || 'Untitled';
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** i;
  return `${value >= 10 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}

function toast(message, duration = 3200) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { els.toast.hidden = true; }, duration);
}

/* -------------------------------------------------------------------------- */
/* Reading positions (localStorage)                                           */
/* -------------------------------------------------------------------------- */

function readPositions() {
  try {
    const parsed = JSON.parse(localStorage.getItem(POSITIONS_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function getSaved(id) {
  const entry = readPositions()[id];
  if (!entry || typeof entry !== 'object') return null;
  return {
    page: Math.max(1, Math.floor(Number(entry.page) || 1)),
    pages: Math.max(0, Math.floor(Number(entry.pages) || 0)),
    name: typeof entry.name === 'string' ? entry.name : '',
    updatedAt: Number(entry.updatedAt) || 0,
  };
}

function writeSaved(id, entry) {
  try {
    const all = readPositions();
    all[id] = entry;
    localStorage.setItem(POSITIONS_KEY, JSON.stringify(all));
  } catch (error) {
    console.warn('Could not save the reading position.', error);
  }
}

/* -------------------------------------------------------------------------- */
/* File identity                                                              */
/* -------------------------------------------------------------------------- */

async function fingerprint(file) {
  const chunkSize = 256 * 1024;
  const headLength = Math.min(file.size, chunkSize);
  const head = new Uint8Array(await file.slice(0, headLength).arrayBuffer());
  const tailStart = Math.max(headLength, file.size - chunkSize);
  const tail = new Uint8Array(await file.slice(tailStart).arrayBuffer());
  const prefix = new TextEncoder().encode(`${file.size}|`);
  const data = new Uint8Array(prefix.length + head.length + 1 + tail.length);
  data.set(prefix, 0);
  data.set(head, prefix.length);
  data[prefix.length + head.length] = 0;
  data.set(tail, prefix.length + head.length + 1);

  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  let hash = 2166136261;
  for (let i = 0; i < data.length; i += 1) {
    hash ^= data[i];
    hash = Math.imul(hash, 16777619);
  }
  return `file-${(hash >>> 0).toString(16)}-${file.size}`;
}

async function looksLikePdf(file) {
  if (!file || !file.size) return false;
  try {
    const head = new Uint8Array(await file.slice(0, Math.min(file.size, 1024)).arrayBuffer());
    return new TextDecoder('latin1').decode(head).includes('%PDF-');
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/* Saving progress                                                            */
/* -------------------------------------------------------------------------- */

function savePosition({ force = false } = {}) {
  if (!state.id || !state.pdf || !state.ready || state.awaitingResume) return;
  const page = state.renderedPage || 1;
  if (!force && state.lastSaved && state.lastSaved.page === page && state.lastSaved.pages === state.pages) return;
  state.lastSaved = { page, pages: state.pages };
  writeSaved(state.id, {
    name: state.file?.name || 'document.pdf',
    page,
    pages: state.pages,
    updatedAt: Date.now(),
  });
}

/* -------------------------------------------------------------------------- */
/* Reader shell                                                               */
/* -------------------------------------------------------------------------- */

function showHome() {
  els.readerView.hidden = true;
  els.homeView.hidden = false;
  document.title = APP_TITLE;
}

function showReaderShell(title) {
  els.homeView.hidden = true;
  els.readerView.hidden = false;
  if (els.resumeDialog.open) els.resumeDialog.close();
  els.errorPanel.hidden = true;
  els.pageWrap.replaceChildren();
  els.docTitle.textContent = title || 'Opening…';
  els.docTitle.title = title || '';
  els.docMeta.textContent = '';
  els.status.hidden = false;
  els.statusText.textContent = 'Opening…';
  els.pageInput.value = '1';
  els.pageInput.max = '1';
  els.pageTotal.textContent = '–';
  updatePageControls();
}

function updatePageControls() {
  const available = Boolean(state.pdf) && !state.loading;
  els.pageTotal.textContent = state.pages ? String(state.pages) : '–';
  els.pageInput.max = String(Math.max(state.pages, 1));
  if (document.activeElement !== els.pageInput) els.pageInput.value = String(state.page || 1);
  els.pageInput.disabled = !available;
  els.prevBtn.disabled = !available || state.page <= 1;
  els.nextBtn.disabled = !available || state.page >= state.pages;
  els.zoomOutBtn.disabled = !available || state.zoom <= MIN_ZOOM;
  els.zoomInBtn.disabled = !available || state.zoom >= MAX_ZOOM;
  els.fitBtn.disabled = !available;
}

function setStatus(text) {
  els.status.hidden = false;
  els.statusText.textContent = text;
}

function showReaderError(message) {
  els.status.hidden = true;
  els.errorPanel.hidden = false;
  els.errorText.textContent = message;
  els.docTitle.textContent = 'Could not open PDF';
  els.docTitle.title = '';
  els.docMeta.textContent = '';
  document.title = APP_TITLE;
  state.pages = 0;
  state.page = 1;
  updatePageControls();
}

async function cleanupPdf() {
  state.renderSeq += 1;
  try { state.renderTask?.cancel?.(); } catch { /* ignore */ }
  state.renderTask = null;
  const pdf = state.pdf;
  state.pdf = null;
  state.file = null;
  state.id = null;
  state.pages = 0;
  state.page = 1;
  state.renderedPage = 0;
  state.zoom = 1;
  state.loading = false;
  state.ready = false;
  state.awaitingResume = false;
  state.resumeOffer = null;
  state.lastSaved = null;
  if (els.resumeDialog.open) els.resumeDialog.close();
  els.pageWrap.replaceChildren();
  if (pdf) {
    try { await pdf.destroy(); } catch { /* ignore */ }
  }
}

async function goHome() {
  savePosition();
  state.token += 1;
  await cleanupPdf();
  showHome();
}

/* -------------------------------------------------------------------------- */
/* Opening and rendering PDFs                                                 */
/* -------------------------------------------------------------------------- */

function errorMessage(error) {
  if (error?.name === 'PasswordException') return 'This PDF is password-protected.';
  if (error?.name === 'InvalidPDFException') return 'That file is not a valid PDF.';
  return 'It may be damaged or use features this browser cannot display.';
}

async function openPdf(file) {
  if (!file) return;
  if (!(await looksLikePdf(file))) {
    toast('That file does not look like a PDF.');
    return;
  }

  if (state.pdf || state.loading) {
    savePosition();
    await cleanupPdf();
  }

  const token = ++state.token;
  let aborted = false;

  showReaderShell(titleFromFilename(file.name));
  document.title = `${titleFromFilename(file.name)} — ${APP_TITLE}`;

  state.file = file;
  state.loading = true;
  state.ready = false;

  try {
    const documentId = await fingerprint(file);
    if (token !== state.token) return;
    state.id = documentId;
    const saved = getSaved(documentId);
    state.lastSaved = saved ? { page: saved.page, pages: saved.pages } : null;

    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
      cMapUrl: `${PDFJS_CDN}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${PDFJS_CDN}standard_fonts/`,
      wasmUrl: `${PDFJS_CDN}wasm/`,
      iccUrl: `${PDFJS_CDN}iccs/`,
      useSystemFonts: true,
      isEvalSupported: false,
    });

    loadingTask.onProgress = ({ loaded, total }) => {
      if (token !== state.token || !total) return;
      const percent = clamp(Math.round((loaded / total) * 100), 0, 100);
      setStatus(`Opening… ${percent}%`);
    };
    loadingTask.onPassword = (updatePassword, reason) => {
      if (token !== state.token) {
        loadingTask.destroy();
        return;
      }
      const promptText = reason === 1
        ? 'This PDF is password-protected. Enter the password:'
        : 'That password was not correct. Try again:';
      const password = window.prompt(promptText);
      if (password === null) {
        aborted = true;
        loadingTask.destroy();
      } else {
        updatePassword(password);
      }
    };

    const pdf = await loadingTask.promise;
    if (token !== state.token) {
      try { await pdf.destroy(); } catch { /* ignore */ }
      return;
    }

    let title = '';
    try {
      const metadata = await pdf.getMetadata();
      title = cleanText(metadata?.info?.Title);
    } catch {
      /* metadata is optional */
    }
    title = title || titleFromFilename(file.name);

    state.pdf = pdf;
    state.pages = pdf.numPages;
    state.page = 1;
    state.renderedPage = 0;
    state.zoom = 1;
    els.docTitle.textContent = title;
    els.docTitle.title = title;
    els.docMeta.textContent = `${pdf.numPages} ${pdf.numPages === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`;
    document.title = `${title} — ${APP_TITLE}`;

    const firstRendered = await renderPage(1, { save: false });
    if (token !== state.token) return;
    if (!firstRendered) throw new Error('The first page could not be rendered.');

    state.loading = false;
    els.status.hidden = true;
    state.ready = true;
    updatePageControls();

    const offeredPage = saved ? clamp(saved.page, 1, pdf.numPages) : 0;
    if (offeredPage > 1) {
      state.resumeOffer = { page: offeredPage, saved };
      state.awaitingResume = true;
      els.resumeText.textContent = `You stopped on page ${offeredPage} of ${pdf.numPages}.`;
      els.resumeBook.textContent = title;
      els.resumeBtn.textContent = `Go to page ${offeredPage}`;
      if (!els.resumeDialog.open) els.resumeDialog.showModal();
    } else {
      state.lastSaved = null;
      savePosition({ force: true });
    }
  } catch (error) {
    if (token !== state.token) return;
    if (aborted) {
      await cleanupPdf();
      showHome();
      return;
    }
    console.warn('Could not open the PDF.', error);
    await cleanupPdf();
    showReaderError(errorMessage(error));
  }
}

async function renderPage(target, { save = true } = {}) {
  const pdf = state.pdf;
  if (!pdf) return false;

  const seq = ++state.renderSeq;
  const previousRendered = state.renderedPage || 1;
  state.page = target;
  updatePageControls();

  try { state.renderTask?.cancel?.(); } catch { /* ignore */ }
  state.renderTask = null;

  try {
    const page = await pdf.getPage(target);
    if (seq !== state.renderSeq || state.pdf !== pdf) return false;

    const base = page.getViewport({ scale: 1 });
    const computed = getComputedStyle(els.scroller);
    const padX = (parseFloat(computed.paddingLeft) || 0) + (parseFloat(computed.paddingRight) || 0);
    const availableWidth = Math.max(120, Math.min(els.scroller.clientWidth - padX, MAX_PAGE_WIDTH));
    state.lastScrollerWidth = els.scroller.clientWidth;

    const fitScale = availableWidth / base.width;
    const viewport = page.getViewport({ scale: fitScale * state.zoom });

    let outputScale = clamp(window.devicePixelRatio || 1, 1, 2.5);
    const area = viewport.width * viewport.height;
    const maxPixels = 14_000_000;
    if (area > 0 && area * outputScale * outputScale > maxPixels) {
      outputScale = Math.max(0.5, Math.sqrt(maxPixels / area));
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
    canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `Page ${target} of ${state.pages}`);

    const task = page.render({
      canvas,
      viewport,
      transform: outputScale === 1 ? null : [outputScale, 0, 0, outputScale, 0, 0],
      background: '#ffffff',
    });
    state.renderTask = task;
    await task.promise;
    if (seq !== state.renderSeq || state.pdf !== pdf) return false;

    state.renderTask = null;
    els.pageWrap.replaceChildren(canvas);
    state.renderedPage = target;
    state.page = target;
    els.scroller.scrollTop = 0;
    els.scroller.scrollLeft = 0;
    updatePageControls();
    if (save) savePosition();
    return true;
  } catch (error) {
    if (error?.name === 'RenderingCancelledException' || seq !== state.renderSeq) return false;
    console.warn('Could not render the PDF page.', error);
    state.renderTask = null;
    if (state.pdf === pdf) {
      state.page = previousRendered;
      updatePageControls();
      toast('That page could not be displayed.');
    }
    return false;
  }
}

async function goToPage(value, { save = true, force = false } = {}) {
  if (!state.pdf) return false;
  const target = clamp(Math.round(Number(value) || 1), 1, state.pages);
  if (!force && target === state.page && target === state.renderedPage) {
    updatePageControls();
    return true;
  }
  return renderPage(target, { save });
}

function zoomBy(factor) {
  if (!state.pdf || state.loading) return;
  const next = clamp(Math.round(state.zoom * factor * 100) / 100, MIN_ZOOM, MAX_ZOOM);
  if (next === state.zoom) return;
  state.zoom = next;
  renderPage(state.page, { save: false });
}

function fitToWidth() {
  if (!state.pdf || state.loading || state.zoom === 1) return;
  state.zoom = 1;
  renderPage(state.page, { save: false });
}

/* -------------------------------------------------------------------------- */
/* Resume flow                                                                */
/* -------------------------------------------------------------------------- */

async function finishResume(choice) {
  if (!state.resumeOffer || !state.pdf) return;
  const offer = state.resumeOffer;
  state.resumeOffer = null;
  if (els.resumeDialog.open) els.resumeDialog.close();

  if (choice === 'resume') {
    const ok = await goToPage(offer.page, { save: false, force: true });
    state.awaitingResume = false;
    if (ok) {
      state.lastSaved = { page: offer.saved.page, pages: offer.saved.pages };
      savePosition();
    }
  } else {
    const ok = await goToPage(1, { save: false, force: true });
    state.awaitingResume = false;
    if (ok || state.renderedPage === 1) {
      state.lastSaved = null;
      savePosition({ force: true });
    }
  }
  updatePageControls();
}

/* -------------------------------------------------------------------------- */
/* Wiring                                                                     */
/* -------------------------------------------------------------------------- */

function pickFile() {
  els.fileInput.click();
}

els.fileInput.addEventListener('change', () => {
  const file = els.fileInput.files?.[0];
  els.fileInput.value = '';
  if (file) openPdf(file);
});

for (const button of [els.openBtn, els.openBtnBig, els.readerOpenBtn, els.errorOpenBtn]) {
  button.addEventListener('click', pickFile);
}

els.backBtn.addEventListener('click', goHome);
els.errorHomeBtn.addEventListener('click', goHome);

els.prevBtn.addEventListener('click', () => goToPage(state.page - 1));
els.nextBtn.addEventListener('click', () => goToPage(state.page + 1));

els.pageInput.addEventListener('focus', () => els.pageInput.select());
els.pageInput.addEventListener('change', () => {
  const value = parseInt(els.pageInput.value, 10);
  if (Number.isFinite(value)) goToPage(value);
  else updatePageControls();
});
els.pageInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    els.pageInput.blur();
    const value = parseInt(els.pageInput.value, 10);
    if (Number.isFinite(value)) goToPage(value);
    else updatePageControls();
  }
});

els.zoomOutBtn.addEventListener('click', () => zoomBy(1 / 1.25));
els.zoomInBtn.addEventListener('click', () => zoomBy(1.25));
els.fitBtn.addEventListener('click', fitToWidth);

els.resumeBtn.addEventListener('click', () => finishResume('resume'));
els.startOverBtn.addEventListener('click', () => finishResume('start'));
els.resumeDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  finishResume('resume');
});

window.addEventListener('keydown', (event) => {
  if (els.readerView.hidden || els.resumeDialog.open) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const tag = event.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (!state.pdf || state.loading) return;

  if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
    event.preventDefault();
    goToPage(state.page - 1);
  } else if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
    event.preventDefault();
    goToPage(state.page + 1);
  } else if (event.key === '+' || event.key === '=') {
    zoomBy(1.25);
  } else if (event.key === '-') {
    zoomBy(1 / 1.25);
  } else if (event.key === '0') {
    fitToWidth();
  }
});

window.addEventListener('resize', () => {
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    if (!state.pdf || !state.ready) return;
    if (els.scroller.clientWidth === state.lastScrollerWidth) return;
    renderPage(state.page, { save: false });
  }, 160);
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') savePosition();
});
window.addEventListener('pagehide', () => { savePosition(); });

/* Install prompt */
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installPrompt = event;
  els.installBtn.hidden = false;
});
els.installBtn.addEventListener('click', async () => {
  if (!installPrompt) return;
  const prompt = installPrompt;
  installPrompt = null;
  els.installBtn.hidden = true;
  prompt.prompt();
  try { await prompt.userChoice; } catch { /* ignore */ }
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  els.installBtn.hidden = true;
});

/* Offline support */
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./sw.js', { scope: './' }).catch((error) => {
    console.warn('Offline support could not be enabled.', error);
  });
}
if (document.readyState === 'complete') registerServiceWorker();
else window.addEventListener('load', registerServiceWorker);

if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
