import './vendor/foliate.bundle.js';

const POSITIONS_KEY = 'plain-ebook-reader:positions:v1';
const SETTINGS_KEY = 'plain-ebook-reader:settings:v1';
const APP_TITLE = 'Ebook Reader';

const THEMES = {
  light: { bg: '#ffffff', fg: '#1a1a1a', link: '#1f4f9a' },
  sepia: { bg: '#f4ecd8', fg: '#3b2f21', link: '#7a4a1e' },
  dark: { bg: '#121212', fg: '#dcdcdc', link: '#8ab4f8' },
};
const FONT_MIN = 70;
const FONT_MAX = 180;
const FONT_STEP = 10;
const FONT_DEFAULT = 100;

const LINE_SPACING = {
  normal: 0,
  relaxed: 1.5,
  wide: 1.8,
};
const FLOWS = ['paged', 'scrolled'];

const $ = (id) => document.getElementById(id);

const els = {
  fileInput: $('fileInput'),
  homeView: $('homeView'),
  readerView: $('readerView'),
  installBtn: $('installBtn'),
  homeOpenBtn: $('homeOpenBtn'),
  homeOpenBtnBig: $('homeOpenBtnBig'),
  backBtn: $('backBtn'),
  docTitle: $('docTitle'),
  docMeta: $('docMeta'),
  tocBtn: $('tocBtn'),
  settingsBtn: $('settingsBtn'),
  readerOpenBtn: $('readerOpenBtn'),
  viewHost: $('viewHost'),
  status: $('status'),
  statusText: $('statusText'),
  errorPanel: $('errorPanel'),
  errorText: $('errorText'),
  errorHomeBtn: $('errorHomeBtn'),
  errorOpenBtn: $('errorOpenBtn'),
  prevBtn: $('prevBtn'),
  nextBtn: $('nextBtn'),
  chapterLabel: $('chapterLabel'),
  percentLabel: $('percentLabel'),
  tocDialog: $('tocDialog'),
  tocCloseBtn: $('tocCloseBtn'),
  tocList: $('tocList'),
  settingsDialog: $('settingsDialog'),
  settingsCloseBtn: $('settingsCloseBtn'),
  fontDownBtn: $('fontDownBtn'),
  fontUpBtn: $('fontUpBtn'),
  fontResetBtn: $('fontResetBtn'),
  fontValue: $('fontValue'),
  themeButtons: Array.from(document.querySelectorAll('[data-theme-choice]')),
  spacingButtons: Array.from(document.querySelectorAll('[data-spacing-choice]')),
  flowButtons: Array.from(document.querySelectorAll('[data-flow-choice]')),
  resumeDialog: $('resumeDialog'),
  resumeText: $('resumeText'),
  resumeBook: $('resumeBook'),
  startOverBtn: $('startOverBtn'),
  resumeBtn: $('resumeBtn'),
  toast: $('toast'),
};

const state = {
  view: null,
  book: null,
  file: null,
  id: null,
  title: '',
  isFixed: false,
  loading: false,
  ready: false,
  awaitingResume: false,
  resumeOffer: null,
  token: 0,
  location: null,
  lastSaved: null,
};

let settings = loadSettings();
let installPrompt = null;
let toastTimer = 0;
const boundDocs = new WeakSet();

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
  return cleanText(String(name || 'Untitled').replace(/\.(epub|mobi|azw3?|prc)$/i, '').replace(/[_-]+/g, ' ')) || 'Untitled';
}

function toast(message, duration = 3200) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { els.toast.hidden = true; }, duration);
}

/* -------------------------------------------------------------------------- */
/* Settings (localStorage)                                                    */
/* -------------------------------------------------------------------------- */

function loadSettings() {
  const fallback = {
    theme: window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
    fontSize: FONT_DEFAULT,
    lineSpacing: 'normal',
    flow: 'paged',
  };
  try {
    const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return fallback;
    const theme = Object.hasOwn(THEMES, parsed.theme) ? parsed.theme : fallback.theme;
    const size = Number(parsed.fontSize);
    const fontSize = Number.isFinite(size) ? clamp(Math.round(size / 5) * 5, FONT_MIN, FONT_MAX) : FONT_DEFAULT;
    const lineSpacing = Object.hasOwn(LINE_SPACING, parsed.lineSpacing) ? parsed.lineSpacing : fallback.lineSpacing;
    const flow = FLOWS.includes(parsed.flow) ? parsed.flow : fallback.flow;
    return { theme, fontSize, lineSpacing, flow };
  } catch {
    return fallback;
  }
}

function persistSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (error) {
    console.warn('Could not save the reading settings.', error);
  }
}

function bookCss() {
  const theme = THEMES[settings.theme] || THEMES.light;
  const lineHeight = LINE_SPACING[settings.lineSpacing] || 0;
  const rules = [
    `html { font-size: ${settings.fontSize}% !important; }`,
    `body { background: ${theme.bg} !important; color: ${theme.fg} !important; }`,
    `a, a:visited { color: ${theme.link} !important; background: transparent !important; }`,
  ];
  if (lineHeight) {
    rules.push(
      `body, body div, body p, body li, body dd, body dt, body blockquote, body td, body th { line-height: ${lineHeight} !important; }`
    );
  }
  return rules.join('\n');
}

function applyReaderStyles() {
  const renderer = state.view?.renderer;
  if (!renderer || state.isFixed) return;
  try {
    renderer.setStyles(bookCss());
  } catch (error) {
    console.warn('Could not update the book styles.', error);
  }
}

function updateNavLabels() {
  const scrolled = settings.flow === 'scrolled' && !state.isFixed;
  els.prevBtn.setAttribute('aria-label', scrolled ? 'Scroll up' : 'Previous page');
  els.prevBtn.title = scrolled ? 'Scroll up' : 'Previous page';
  els.nextBtn.setAttribute('aria-label', scrolled ? 'Scroll down' : 'Next page');
  els.nextBtn.title = scrolled ? 'Scroll down' : 'Next page';
}

function applySettingsToDom() {
  const theme = THEMES[settings.theme] ? settings.theme : 'light';
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEMES[theme].bg);
  for (const button of els.themeButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.themeChoice === theme));
  }
  for (const button of els.spacingButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.spacingChoice === settings.lineSpacing));
  }
  for (const button of els.flowButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.flowChoice === settings.flow));
  }
  els.fontValue.textContent = `${settings.fontSize}%`;
  els.fontDownBtn.disabled = settings.fontSize <= FONT_MIN;
  els.fontUpBtn.disabled = settings.fontSize >= FONT_MAX;
  els.fontResetBtn.disabled = settings.fontSize === FONT_DEFAULT;
  updateNavLabels();
}

function setTheme(theme) {
  if (!Object.hasOwn(THEMES, theme) || settings.theme === theme) return;
  settings = { ...settings, theme };
  persistSettings();
  applySettingsToDom();
  applyReaderStyles();
}

function changeFontSize(delta) {
  const next = clamp(settings.fontSize + delta, FONT_MIN, FONT_MAX);
  if (next === settings.fontSize) return;
  settings = { ...settings, fontSize: next };
  persistSettings();
  applySettingsToDom();
  applyReaderStyles();
}

function setLineSpacing(value) {
  if (!Object.hasOwn(LINE_SPACING, value) || settings.lineSpacing === value) return;
  settings = { ...settings, lineSpacing: value };
  persistSettings();
  applySettingsToDom();
  applyReaderStyles();
}

function applyFlow() {
  const renderer = state.view?.renderer;
  if (!renderer || state.isFixed) return;
  renderer.setAttribute('flow', settings.flow === 'scrolled' ? 'scrolled' : 'paginated');
}

function setFlow(value) {
  if (!FLOWS.includes(value) || settings.flow === value) return;
  settings = { ...settings, flow: value };
  persistSettings();
  applySettingsToDom();
  applyFlow();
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
  const fraction = Number(entry.fraction);
  return {
    cfi: typeof entry.cfi === 'string' ? entry.cfi : '',
    fraction: Number.isFinite(fraction) ? clamp(fraction, 0, 1) : 0,
    label: typeof entry.label === 'string' ? entry.label : '',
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

/* -------------------------------------------------------------------------- */
/* Saving progress                                                            */
/* -------------------------------------------------------------------------- */

function savePosition({ force = false } = {}) {
  if (!state.id || !state.view || !state.ready || state.awaitingResume) return;
  const loc = state.location || state.view.lastLocation;
  if (!loc) return;
  const fraction = clamp(Number(loc.fraction) || 0, 0, 1);
  const cfi = typeof loc.cfi === 'string' ? loc.cfi : '';
  const label = cleanText(loc.tocItem?.label || '');
  if (!force && state.lastSaved && state.lastSaved.cfi === cfi && state.lastSaved.fraction === fraction) return;
  state.lastSaved = { cfi, fraction };
  writeSaved(state.id, {
    name: state.file?.name || 'book',
    title: state.title || '',
    cfi,
    fraction,
    label,
    updatedAt: Date.now(),
  });
}

/* -------------------------------------------------------------------------- */
/* UI state                                                                   */
/* -------------------------------------------------------------------------- */

function showHome() {
  els.readerView.hidden = true;
  els.homeView.hidden = false;
  document.title = APP_TITLE;
}

function showReaderShell(title) {
  els.homeView.hidden = true;
  els.readerView.hidden = false;
  for (const dialog of [els.resumeDialog, els.tocDialog, els.settingsDialog]) {
    if (dialog.open) dialog.close();
  }
  els.viewHost.replaceChildren();
  els.errorPanel.hidden = true;
  els.status.hidden = false;
  els.statusText.textContent = 'Opening…';
  els.docTitle.textContent = title || 'Opening…';
  els.docTitle.title = title || '';
  els.docMeta.textContent = '';
  els.tocBtn.hidden = true;
  els.tocList.replaceChildren();
  els.settingsBtn.hidden = false;
  els.percentLabel.textContent = '0%';
  els.chapterLabel.textContent = '';
  els.chapterLabel.hidden = true;
  els.prevBtn.disabled = true;
  els.nextBtn.disabled = true;
  els.tocBtn.disabled = true;
  els.settingsBtn.disabled = true;
}

function setReaderReady(ready) {
  els.prevBtn.disabled = !ready;
  els.nextBtn.disabled = !ready;
  els.tocBtn.disabled = !ready;
  els.settingsBtn.disabled = !ready;
}

function updateProgressUI(detail) {
  const fraction = clamp(Number(detail?.fraction) || 0, 0, 1);
  els.percentLabel.textContent = `${Math.round(fraction * 100)}%`;
  const label = cleanText(detail?.tocItem?.label || '');
  els.chapterLabel.textContent = label;
  els.chapterLabel.hidden = !label;
}

function showReaderError(message) {
  els.status.hidden = true;
  els.errorPanel.hidden = false;
  els.errorText.textContent = message;
  els.docTitle.textContent = 'Could not open book';
  els.docTitle.title = '';
  els.docMeta.textContent = '';
  els.tocBtn.hidden = true;
  els.settingsBtn.hidden = true;
  els.percentLabel.textContent = '0%';
  els.chapterLabel.textContent = '';
  els.chapterLabel.hidden = true;
  setReaderReady(false);
  document.title = APP_TITLE;
}

function errorMessage(error) {
  const raw = String(error?.message ?? '');
  if (/not supported|unsupported/i.test(raw)) {
    return 'That file type is not supported. Choose an EPUB, MOBI, or AZW3 file.';
  }
  if (/encrypt|drm/i.test(raw)) {
    return 'This book appears to be DRM-protected and cannot be opened.';
  }
  if (/not found|invalid|corrupt|damaged|malformed|truncat|zip|central directory|signature|header|crc|unexpected end|mime/i.test(raw)) {
    return 'This book appears to be damaged or incomplete.';
  }
  return 'It may be damaged, DRM-protected, or not an EPUB, MOBI, or AZW3 file.';
}

/* -------------------------------------------------------------------------- */
/* View setup and cleanup                                                     */
/* -------------------------------------------------------------------------- */

function metaValue(value) {
  if (value == null) return '';
  if (typeof value === 'string') return cleanText(value);
  if (Array.isArray(value)) return value.map(metaValue).filter(Boolean).join(', ');
  if (typeof value === 'object') {
    if (typeof value.name === 'string') return cleanText(value.name);
    for (const key of Object.keys(value)) {
      const text = metaValue(value[key]);
      if (text) return text;
    }
  }
  return '';
}

function readMetadata(book) {
  const meta = book?.metadata ?? {};
  let title = '';
  let author = '';
  try { title = metaValue(meta.title); } catch { /* optional */ }
  try { author = metaValue(meta.author); } catch { /* optional */ }
  return { title, author };
}

function configureRenderer(view) {
  const renderer = view.renderer;
  if (!renderer || state.isFixed) return;
  renderer.setAttribute('gap', '5%');
  renderer.setAttribute('margin', '20px');
  renderer.setAttribute('max-inline-size', '720px');
  renderer.setAttribute('flow', settings.flow === 'scrolled' ? 'scrolled' : 'paginated');
  try {
    renderer.setStyles(bookCss());
  } catch (error) {
    console.warn('Could not apply the reading styles.', error);
  }
}

function navigationForKey(event) {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return 0;
  if (document.querySelector('dialog[open]')) return 0;
  const key = event.key;
  const scrolled = settings.flow === 'scrolled';
  if (key === ' ' || key === 'Spacebar') {
    const selection = event.view?.getSelection?.() ?? document.getSelection?.();
    if (selection && !selection.isCollapsed && String(selection).trim()) return 0;
    return 1;
  }
  if (key === 'ArrowLeft' || key === 'PageUp' || (scrolled && key === 'ArrowUp')) return -1;
  if (key === 'ArrowRight' || key === 'PageDown' || (scrolled && key === 'ArrowDown')) return 1;
  return 0;
}

function onFrameKeydown(event) {
  const tag = event.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable) return;
  const direction = navigationForKey(event);
  if (!direction) return;
  event.preventDefault();
  navigate(direction);
}

function attachViewListeners(view) {
  view.addEventListener('relocate', (event) => {
    if (state.view !== view) return;
    const detail = event.detail;
    if (!detail) return;
    state.location = detail;
    updateProgressUI(detail);
    if (state.ready && !state.awaitingResume) savePosition();
  });

  view.addEventListener('load', (event) => {
    if (state.view !== view) return;
    const doc = event.detail?.doc;
    if (!doc || boundDocs.has(doc)) return;
    boundDocs.add(doc);
    doc.addEventListener('keydown', onFrameKeydown);
  });
}

async function cleanupView() {
  state.token += 1;
  const view = state.view;
  state.view = null;
  state.book = null;
  state.file = null;
  state.id = null;
  state.title = '';
  state.isFixed = false;
  state.loading = false;
  state.ready = false;
  state.awaitingResume = false;
  state.resumeOffer = null;
  state.location = null;
  state.lastSaved = null;
  for (const dialog of [els.resumeDialog, els.tocDialog, els.settingsDialog]) {
    if (dialog.open) dialog.close();
  }
  if (view) {
    try { view.close(); } catch (error) { console.warn('Could not close the book view.', error); }
    try { view.remove(); } catch { /* ignore */ }
  }
  els.viewHost.replaceChildren();
}

async function goHome() {
  savePosition();
  await cleanupView();
  showHome();
}

/* -------------------------------------------------------------------------- */
/* Opening a book                                                             */
/* -------------------------------------------------------------------------- */

async function openBook(file) {
  if (!file) return;
  if (!file.size) {
    toast('That file is empty.');
    return;
  }

  savePosition();
  await cleanupView();

  const token = ++state.token;
  showReaderShell(titleFromFilename(file.name));
  document.title = `${titleFromFilename(file.name)} — ${APP_TITLE}`;

  state.file = file;
  state.loading = true;
  state.ready = false;

  try {
    const id = await fingerprint(file);
    if (token !== state.token) return;
    state.id = id;
    const saved = getSaved(id);
    state.lastSaved = saved ? { cfi: saved.cfi, fraction: saved.fraction } : null;

    const view = document.createElement('foliate-view');
    view.setAttribute('aria-label', 'Book pages');
    state.view = view;
    els.viewHost.replaceChildren(view);
    attachViewListeners(view);

    await view.open(file);
    if (token !== state.token) {
      try { view.close(); } catch { /* ignore */ }
      return;
    }

    state.book = view.book;
    state.isFixed = Boolean(view.isFixedLayout);
    updateNavLabels();

    const meta = readMetadata(view.book);
    state.title = meta.title || titleFromFilename(file.name);
    els.docTitle.textContent = state.title;
    els.docTitle.title = state.title;
    els.docMeta.textContent = meta.author;
    document.title = `${state.title} — ${APP_TITLE}`;

    configureRenderer(view);
    populateToc(view.book.toc || []);

    els.statusText.textContent = 'Formatting…';
    await view.init({ showTextStart: true });
    if (token !== state.token) return;

    state.loading = false;
    state.ready = true;
    els.status.hidden = true;
    els.errorPanel.hidden = true;
    setReaderReady(true);

    state.location = view.lastLocation || state.location;
    if (state.location) updateProgressUI(state.location);

    const canResume = Boolean(saved && Number.isFinite(saved.fraction) && saved.fraction > 0.001);
    if (canResume) {
      state.resumeOffer = { saved };
      state.awaitingResume = true;
      const percent = Math.max(1, Math.round(saved.fraction * 100));
      const label = cleanText(saved.label);
      const labelEndsSentence = /[.!?…]$/.test(label);
      els.resumeText.textContent = label
        ? `You stopped at ${percent}% — ${label}${labelEndsSentence ? '' : '.'}`
        : `You stopped at ${percent}%.`;
      els.resumeBook.textContent = state.title;
      els.resumeBtn.textContent = 'Continue';
      if (!els.resumeDialog.open) els.resumeDialog.showModal();
    } else {
      state.lastSaved = null;
      savePosition({ force: true });
    }
  } catch (error) {
    if (token !== state.token) return;
    console.warn('Could not open the ebook.', error);
    await cleanupView();
    showReaderError(errorMessage(error));
  }
}

/* -------------------------------------------------------------------------- */
/* Navigation                                                                 */
/* -------------------------------------------------------------------------- */

async function navigate(direction) {
  const view = state.view;
  if (!view || !state.ready || state.awaitingResume) return;
  if (document.querySelector('dialog[open]')) return;
  try {
    if (direction < 0) await view.prev();
    else await view.next();
  } catch (error) {
    console.warn('Could not turn the page.', error);
  }
}

async function finishResume(choice) {
  const view = state.view;
  const offer = state.resumeOffer;
  if (!offer || !view) return;
  state.resumeOffer = null;
  if (els.resumeDialog.open) els.resumeDialog.close();

  if (choice === 'resume') {
    const saved = offer.saved;
    let restored = false;

    if (saved.cfi) {
      try {
        const resolved = await view.goTo(saved.cfi);
        if (resolved) restored = true;
      } catch (error) {
        console.warn('Could not restore the exact position.', error);
      }
    }
    if (!restored && saved.fraction > 0) {
      try {
        await view.goToFraction(saved.fraction);
        restored = true;
      } catch (error) {
        console.warn('Could not restore the saved percentage.', error);
      }
    }
    if (!restored) toast('Could not restore the saved position. Starting from the beginning.');
  } else {
    try {
      const result = await view.goToTextStart();
      if (!result) await view.goTo(0);
    } catch (error) {
      console.warn('Could not go back to the start.', error);
      try { await view.goTo(0); } catch { /* ignore */ }
    }
  }

  state.awaitingResume = false;
  state.location = view.lastLocation || state.location;
  if (state.location) updateProgressUI(state.location);
  state.lastSaved = null;
  savePosition({ force: true });

  if (choice !== 'resume') {
    // Nothing else to do; progress now points at the beginning.
  }
}

/* -------------------------------------------------------------------------- */
/* Contents                                                                   */
/* -------------------------------------------------------------------------- */

async function jumpTo(href) {
  if (els.tocDialog.open) els.tocDialog.close();
  const view = state.view;
  if (!view || !state.ready) return;
  try {
    const resolved = await view.goTo(href);
    if (!resolved) toast('Could not open that chapter.');
  } catch (error) {
    console.warn('Could not open the chapter.', error);
    toast('Could not open that chapter.');
  }
}

function populateToc(toc) {
  els.tocList.replaceChildren();
  let count = 0;

  const addItems = (items, depth) => {
    for (const item of items || []) {
      const label = cleanText(item?.label);
      const href = item?.href;
      if (href) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'toc-item';
        button.textContent = label || 'Untitled';
        button.style.paddingLeft = `${12 + Math.min(depth, 6) * 14}px`;
        button.addEventListener('click', () => jumpTo(href));
        els.tocList.append(button);
        count += 1;
      }
      if (item?.subitems?.length) addItems(item.subitems, depth + 1);
    }
  };

  addItems(toc, 0);
  els.tocBtn.hidden = count === 0;
  if (count === 0) {
    const note = document.createElement('p');
    note.className = 'muted toc-empty';
    note.textContent = 'This book has no table of contents.';
    els.tocList.append(note);
  }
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
  if (file) openBook(file);
});

for (const button of [els.homeOpenBtn, els.homeOpenBtnBig, els.readerOpenBtn, els.errorOpenBtn]) {
  button.addEventListener('click', pickFile);
}

els.backBtn.addEventListener('click', goHome);
els.errorHomeBtn.addEventListener('click', goHome);

els.prevBtn.addEventListener('click', () => navigate(-1));
els.nextBtn.addEventListener('click', () => navigate(1));

els.tocBtn.addEventListener('click', () => {
  if (state.ready && !els.tocDialog.open) els.tocDialog.showModal();
});
els.tocCloseBtn.addEventListener('click', () => els.tocDialog.close());

els.settingsBtn.addEventListener('click', () => {
  if (!els.settingsDialog.open) els.settingsDialog.showModal();
});
els.settingsCloseBtn.addEventListener('click', () => els.settingsDialog.close());

for (const button of els.themeButtons) {
  button.addEventListener('click', () => setTheme(button.dataset.themeChoice));
}
for (const button of els.spacingButtons) {
  button.addEventListener('click', () => setLineSpacing(button.dataset.spacingChoice));
}
for (const button of els.flowButtons) {
  button.addEventListener('click', () => setFlow(button.dataset.flowChoice));
}
els.fontDownBtn.addEventListener('click', () => changeFontSize(-FONT_STEP));
els.fontUpBtn.addEventListener('click', () => changeFontSize(FONT_STEP));
els.fontResetBtn.addEventListener('click', () => changeFontSize(FONT_DEFAULT - settings.fontSize));

els.resumeBtn.addEventListener('click', () => finishResume('resume'));
els.startOverBtn.addEventListener('click', () => finishResume('start'));
els.resumeDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  finishResume('resume');
});

window.addEventListener('keydown', (event) => {
  if (els.readerView.hidden) return;
  const tag = event.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (!state.view || !state.ready) return;
  const direction = navigationForKey(event);
  if (!direction) return;
  if (event.key === ' ' && tag === 'BUTTON') return;
  event.preventDefault();
  navigate(direction);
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

applySettingsToDom();
