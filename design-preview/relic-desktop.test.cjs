const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const http = require('node:http');

const ROOT = path.resolve(__dirname);
const REPO_ROOT = path.resolve(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const relicCss = fs.readFileSync(path.join(ROOT, 'relic-desktop.css'), 'utf8');
const relicJs = fs.readFileSync(path.join(ROOT, 'relic-desktop.js'), 'utf8');
const swJs = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const { createPreview } = require(path.join(REPO_ROOT, 'scripts/provider-settings-preview.cjs'));

function makeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add(...cls) { cls.forEach((c) => set.add(c)); },
    remove(...cls) { cls.forEach((c) => set.delete(c)); },
    toggle(c, force) {
      if (force === undefined) {
        if (set.has(c)) { set.delete(c); return false; }
        set.add(c); return true;
      }
      if (force) set.add(c); else set.delete(c);
      return Boolean(force);
    },
    contains(c) { return set.has(c); }
  };
}

function makeElement(id, extra = {}) {
  const attrs = new Map();
  const listeners = new Map();
  const el = {
    id,
    dataset: {},
    style: {},
    hidden: false,
    disabled: false,
    open: false,
    inert: false,
    textContent: '',
    src: '',
    href: '',
    children: [],
    isConnected: true,
    classList: makeClassList(),
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : (k === 'src' ? el.src : k === 'href' ? el.href : null); },
    removeAttribute(k) { attrs.delete(k); },
    hasAttribute(k) { return attrs.has(k); },
    addEventListener(type, fn, capture = false) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push({ fn, capture });
    },
    dispatch(type, ev = {}) {
      for (const { fn, capture } of listeners.get(type) || []) {
        if (capture || ev.bubbles !== false || ev.target === el) fn(ev);
      }
    },
    click() {
      if (typeof el.onclick === 'function') el.onclick();
      el.dispatch('click', { target: el });
    },
    showModal() { el.open = true; },
    close() { el.open = false; el.dispatch('close', {}); },
    focus() { el._focused = true; },
    replaceChildren(...nodes) { el.children = nodes; },
    append(...nodes) { el.children.push(...nodes); },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    closest() { return null; },
    ...extra
  };
  return el;
}

function createHarness(opts = {}) {
  const storage = new Map(Object.entries(opts.storage || {}));
  const winListeners = new Map();
  const elements = new Map();
  const observers = [];

  const reg = (el) => { elements.set(el.id, el); return el; };
  const appShell = reg(makeElement('app-shell', { dataset: { page: opts.initialPage || 'desktop' } }));
  const rootPage = reg(makeElement('page-desktop', { dataset: { relicTheme: 'hannibal', relicQa: 'off' } }));
  const track = reg(makeElement('rd-pager-track'));
  const viewport = reg(makeElement('rd-pager-viewport'));
  const page1 = reg(makeElement('rd-page-1'));
  const page2 = reg(makeElement('rd-page-2'));
  const dot1 = makeElement('dot-1');
  const dot2 = makeElement('dot-2');
  rootPage.querySelectorAll = (sel) => (sel === '.rd-page-dot' ? [dot1, dot2] : []);

  const themeToggle = reg(makeElement('rd-theme-toggle'));
  reg(makeElement('rd-whisper-time'));
  reg(makeElement('rd-whisper-date'));
  const spaceDialog = reg(makeElement('relic-space-dialog'));
  const spaceTitle = reg(makeElement('rd-dialog-title'));
  const spaceStatus = reg(makeElement('rd-dialog-status'));
  const spaceBody = reg(makeElement('rd-dialog-body'));
  const spaceActions = reg(makeElement('rd-dialog-actions'));
  const spaceClose = reg(makeElement('rd-dialog-close'));

  const heroImg = reg(makeElement('rd-hero-img', { src: 'relic-assets/widget_hero_study_desk.jpg' }));
  const heroCaption = reg(makeElement('rd-hero-caption'));
  const heroWidget = reg(makeElement('rd-hero-widget', { dataset: { relicAction: 'hero_photo', sourceState: 'placeholder' } }));
  const usText = reg(makeElement('rd-us-text'));
  const usWidget = reg(makeElement('rd-us-widget', { dataset: { relicAction: 'us', sourceState: 'placeholder' } }));
  const musicKicker = reg(makeElement('rd-music-kicker'));
  const musicTitle = reg(makeElement('rd-music-title'));
  const musicArtist = reg(makeElement('rd-music-artist'));
  const musicWidget = reg(makeElement('rd-music-widget', { dataset: { relicAction: 'music', sourceState: 'preset' } }));

  const searchInput = reg(makeElement('conversation-search'));
  const actionsDialog = reg(makeElement('session-actions-dialog'));
  const sessionMemBtn = reg(makeElement('session-memory', { hidden: true }));
  const memEvidenceDialog = reg(makeElement('memory-evidence-dialog'));
  let directEvidenceModalCalled = false;
  memEvidenceDialog.showModal = () => { directEvidenceModalCalled = true; memEvidenceDialog.open = true; };

  let memoryConnClicked = false;
  const memoryConnBtn = makeElement('open-memory-btn', { onclick: () => { memoryConnClicked = true; } });

  const savedReal = reg(makeElement('saved-real', { hidden: Boolean(opts.savedHidden) }));
  const savedItems = reg(makeElement('saved-items'));
  const messagesEl = reg(makeElement('messages'));

  let currentRealFav = opts.realFavoriteEl || null;
  let currentMsgAttachments = opts.messageAttachmentImgs || [];
  let currentMsgLinks = opts.messageLinks || [];

  savedReal.querySelector = (sel) => {
    if (sel === '#saved-items .real-favorite .favorite-copy') return currentRealFav;
    return null;
  };
  messagesEl.querySelectorAll = (sel) => {
    if (sel === 'a.live-attachment img[src]') return currentMsgAttachments;
    if (sel === 'a[href]') return currentMsgLinks;
    return [];
  };
  messagesEl.contains = (image) => currentMsgAttachments.includes(image);

  class MockMutationObserver {
    constructor(cb) {
      this._cb = cb;
      this.targets = [];
      observers.push(this);
    }
    observe(target) { this.targets.push(target); }
    disconnect() { this.targets = []; }
    trigger() { this._cb([]); }
  }

  const showPageCalls = [];
  const createSessionCalls = [];
  const newChatCalls = [];
  let sessionActionsCalls = 0;

  let liveActive = Boolean(opts.liveActive);
  let authenticated = opts.authenticated !== undefined ? Boolean(opts.authenticated) : Boolean(opts.liveActive);
  let activeSessionId = opts.sessionId !== undefined ? opts.sessionId : (opts.liveActive ? 'sess-1' : null);

  const windowObj = {
    innerWidth: opts.innerWidth ?? 390,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => { storage.set(k, String(v)); },
      clear: () => { storage.clear(); }
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    dispatchEvent(type, ev = {}) {
      for (const fn of winListeners.get(type) || []) fn(ev);
    },
    GuitingPreview: {
      showPage(page, options) {
        showPageCalls.push({ page, options });
        appShell.dataset.page = page;
        windowObj.dispatchEvent('guiting:page-change', { detail: { page } });
      }
    },
    GuitingLive: {
      get active() { return liveActive; },
      sessionActions() {
        sessionActionsCalls += 1;
        if (typeof opts.onSessionActions === 'function') {
          opts.onSessionActions({ actionsDialog, sessionMemBtn });
        }
      },
      newChat() { newChatCalls.push(1); },
      createSession() { createSessionCalls.push(1); }
    },
    GuiTingProviderHost: {
      authenticated: () => authenticated,
      sessionId: () => activeSessionId
    }
  };

  const documentObj = {
    readyState: 'loading',
    activeElement: null,
    getElementById: (id) => elements.get(id) || null,
    querySelector: (sel) => {
      if (sel === '[data-open-memory]') return memoryConnBtn;
      return null;
    },
    querySelectorAll: () => [],
    createElement: (tag) => makeElement(`created-${tag}`, { tagName: tag.toUpperCase() }),
    addEventListener() {}
  };

  const sandbox = {
    window: windowObj,
    document: documentObj,
    localStorage: windowObj.localStorage,
    MutationObserver: MockMutationObserver,
    URL,
    Date,
    queueMicrotask: opts.queueMicrotask || ((fn) => fn()),
    setTimeout: (fn) => { fn(); return 0; },
    setInterval: () => 0
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(relicJs, sandbox);

  const api = windowObj.GuitingRelicDesktop.mount();
  return {
    api,
    windowObj,
    appShell,
    rootPage,
    page1,
    page2,
    searchInput,
    spaceDialog,
    spaceTitle,
    spaceStatus,
    spaceBody,
    spaceActions,
    heroImg,
    heroCaption,
    heroWidget,
    usText,
    usWidget,
    musicKicker,
    musicTitle,
    musicArtist,
    musicWidget,
    actionsDialog,
    sessionMemBtn,
    memEvidenceDialog,
    savedReal,
    savedItems,
    messagesEl,
    observers,
    showPageCalls,
    createSessionCalls,
    newChatCalls,
    get sessionActionsCalls() { return sessionActionsCalls; },
    get directEvidenceModalCalled() { return directEvidenceModalCalled; },
    get memoryConnClicked() { return memoryConnClicked; },
    setLiveActive(v) { liveActive = v; },
    setAuthenticated(v) { authenticated = v; },
    setSessionId(v) { activeSessionId = v; },
    setRealFavorite(el) { currentRealFav = el; },
    setMessageAttachments(list) { currentMsgAttachments = list; },
    setMessageLinks(list) { currentMsgLinks = list; }
  };
}

test('1. frozen Dock order, unified 12 App icons, native button widgets, and non-interactive pure visuals', () => {
  const dockMatches = [...indexHtml.matchAll(/class="rd-dock-item"[^>]*data-relic-action="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(dockMatches, ['chat', 'memory', 'us', 'settings']);
  assert.equal((indexHtml.match(/class="rd-app-cell"/g) || []).length, 12);
  assert.equal((indexHtml.match(/class="rd-icon-well"/g) || []).length, 12);
  assert.match(indexHtml, /<button[^>]*type="button"[^>]*id="rd-hero-widget"/);
  assert.match(indexHtml, /<button[^>]*type="button"[^>]*id="rd-us-widget"/);
  assert.match(indexHtml, /<button[^>]*type="button"[^>]*id="rd-music-widget"/);
  assert.match(indexHtml, /<aside[^>]*class="desktop-sidebar"[^>]* hidden>/);
  assert.match(relicCss, /#app-shell\[data-page="desktop"\] \.main-area/);
  assert.doesNotMatch(relicCss, /\.desktop-rail|\.main-stage/);
});

test('2. Memory Evidence delegates via sessionActions -> #session-memory, and blocks stale handler when sessionActions returns early', () => {
  // Case A: Unconnected (even if liveActive is true but authenticated() is false)
  const hUnauth = createHarness({ liveActive: true, authenticated: false, sessionId: 'sess-1' });
  hUnauth.api.openRealMemoryEvidence();
  assert.equal(hUnauth.directEvidenceModalCalled, false);
  assert.equal(hUnauth.sessionActionsCalls, 0);
  assert.equal(hUnauth.spaceDialog.open, true);
  assert.match(hUnauth.spaceStatus.textContent, /UNAVAILABLE/);

  // The Dock never falls through to connection settings.
  hUnauth.spaceDialog.close();
  hUnauth.api.openMemorySpace();
  assert.equal(hUnauth.memoryConnClicked, false);
  assert.equal(hUnauth.spaceStatus.textContent, '尚未连接');

  // Case C: Connected with valid session -> delegates cleanly via sessionActions -> #session-memory
  let delegatedEvidenceOpened = 0;
  const hAuth = createHarness({
    liveActive: true,
    authenticated: true,
    sessionId: 'sess-valid',
    onSessionActions: ({ actionsDialog, sessionMemBtn }) => {
      sessionMemBtn.hidden = false;
      sessionMemBtn.disabled = false;
      sessionMemBtn.onclick = () => {
        actionsDialog.close();
        delegatedEvidenceOpened += 1;
      };
      actionsDialog.showModal();
    }
  });
  hAuth.api.openRealMemoryEvidence();
  assert.equal(hAuth.directEvidenceModalCalled, false);
  assert.equal(hAuth.sessionActionsCalls, 1);
  assert.equal(delegatedEvidenceOpened, 1);

  // Case D (RC1 Final Regression): Stale handler exists on #session-memory from a previous valid session,
  // then current session becomes invalid and sessionActions() returns early without opening #session-actions-dialog.
  let staleHandlerCalls = 0;
  let allowOpen = true;
  const hStale = createHarness({
    liveActive: true,
    authenticated: true,
    sessionId: 'sess-old',
    onSessionActions: ({ actionsDialog, sessionMemBtn }) => {
      if (!allowOpen) return; // simulates live-chat.js `if (!session) return;`
      sessionMemBtn.hidden = false;
      sessionMemBtn.disabled = false;
      sessionMemBtn.onclick = () => { staleHandlerCalls += 1; actionsDialog.close(); };
      actionsDialog.showModal();
    }
  });
  // First simulate prior valid session having bound stale handler onto #session-memory
  hStale.sessionMemBtn.hidden = false;
  hStale.sessionMemBtn.disabled = false;
  hStale.sessionMemBtn.onclick = () => { staleHandlerCalls += 1; };
  allowOpen = false;

  hStale.api.openRealMemoryEvidence();
  assert.equal(staleHandlerCalls, 0, 'stale #session-memory handler MUST NOT be invoked');
  assert.equal(hStale.directEvidenceModalCalled, false, 'must never call #memory-evidence-dialog.showModal directly');
  assert.equal(hStale.spaceDialog.open, true, 'must show honest unavailable dialog');
  assert.match(hStale.spaceStatus.textContent, /UNAVAILABLE/);
});

test('3. Real auth-change order (active still true + old DOM still present), open dialog clear, avatar exclusion, honest music copy, epoch guard, storage clear, and source deletion', () => {
  const realFav = makeElement('fav-1', { textContent: '我们在海边散步时捡到的贝壳。' });
  const avatarImg = makeElement('avatar-1', {
    src: 'blob:https://guiting.test/custom-avatar',
    complete: true,
    naturalWidth: 128,
    closest: (sel) => (sel === '.message-avatar' ? {} : null)
  });
  const realAttachmentImg = makeElement('img-1', {
    src: 'blob:https://guiting.test/photo-1',
    complete: true,
    naturalWidth: 800,
    closest: () => null
  });
  const badMusicLink = makeElement('a-bad', { href: 'http://evil.example/track', textContent: 'Bad Link' });
  const goodMusicLink = makeElement('a-good', { href: 'https://open.spotify.com/track/123', textContent: 'Love Crime' });

  const h = createHarness({
    liveActive: true,
    authenticated: true,
    sessionId: 'sess-a',
    realFavoriteEl: realFav,
    messageAttachmentImgs: [avatarImg, realAttachmentImg],
    messageLinks: [badMusicLink, goodMusicLink]
  });

  // Hydrated from real authenticated session
  assert.equal(h.usText.textContent, '我们在海边散步时捡到的贝壳。');
  assert.equal(h.usWidget.dataset.sourceState, 'real');
  assert.equal(h.heroImg.src, 'blob:https://guiting.test/photo-1');
  assert.equal(h.heroWidget.dataset.sourceState, 'real');
  assert.equal(h.musicWidget.dataset.sourceState, 'real');
  assert.equal(h.musicWidget.dataset.sourceUrl, 'https://open.spotify.com/track/123');
  assert.equal(h.musicKicker.textContent, '对话中分享的链接');

  // Clicking music widget opens honest confirmation dialog (never auto-opens, states shared in conversation)
  h.rootPage.dispatch('click', { target: { closest: () => h.musicWidget } });
  assert.equal(h.spaceDialog.open, true);
  assert.equal(h.spaceActions.children.length, 1);
  assert.equal(h.spaceActions.children[0].href, 'https://open.spotify.com/track/123');
  assert.match(h.spaceBody.textContent, /曾在对话中分享/);
  assert.match(h.spaceBody.textContent, /不代表实际共同播放记录/);

  // Capture old epoch before auth-change
  const oldEpoch = h.api.getAuthEpoch();

  // RC1 FINAL REGRESSION:
  // Simulate live-chat.js unauthorized()/connect() firing `new Event('guiting:auth-change')`
  // WHILE GuitingLive.active is STILL true, old DOM STILL exists, and relic dialog is STILL open!
  h.windowObj.dispatchEvent('guiting:auth-change', {});

  assert.equal(h.usText.textContent, '今天没有什么大事。', 'Us widget must immediately reset');
  assert.equal(h.usWidget.dataset.sourceState, 'placeholder');
  assert.equal(h.heroImg.src, 'relic-assets/widget_hero_study_desk.jpg', 'Hero widget must immediately reset');
  assert.equal(h.heroWidget.dataset.sourceState, 'placeholder');
  assert.equal(h.musicWidget.dataset.sourceState, 'preset', 'Music widget must immediately reset');
  assert.equal(h.musicWidget.dataset.sourceUrl, undefined);
  assert.equal(h.spaceDialog.open, false, 'Open relic dialog must close on auth-change');
  assert.equal(h.spaceActions.children.length, 0, 'Old account link in relic dialog must be cleared');

  // Stale DOM mutation during authTransitioning MUST NOT re-hydrate old content
  h.observers.forEach((o) => o.trigger());
  assert.equal(h.usWidget.dataset.sourceState, 'placeholder');
  assert.equal(h.heroWidget.dataset.sourceState, 'placeholder');
  assert.equal(h.musicWidget.dataset.sourceState, 'preset');

  // Late hydrate from old epoch MUST be discarded even if authenticated later
  h.api.hydrateWidgetsFromRealData(oldEpoch);
  assert.equal(h.usWidget.dataset.sourceState, 'placeholder');

  // Reconnect with detail.connected === true, but ONLY an avatar image in #messages (no real attachment)
  h.setMessageAttachments([avatarImg]);
  h.setMessageLinks([]);
  h.setRealFavorite(makeElement('fav-2', { textContent: '新账号的真实收藏。' }));
  h.windowObj.dispatchEvent('guiting:auth-change', { detail: { connected: true } });

  assert.equal(h.usText.textContent, '新账号的真实收藏。');
  assert.equal(h.heroWidget.dataset.sourceState, 'placeholder', 'Custom avatar MUST NEVER be treated as shared photo');
  assert.equal(h.heroImg.src, 'relic-assets/widget_hero_study_desk.jpg');
  assert.equal(h.musicWidget.dataset.sourceState, 'preset');

  // Source deletion / clear via MutationObserver restores placeholder immediately
  h.setRealFavorite(null);
  h.observers.forEach((o) => o.trigger());
  assert.equal(h.usWidget.dataset.sourceState, 'placeholder');
  assert.equal(h.usText.textContent, '今天没有什么大事。');

  // Storage event clears widgets & open dialog and does NOT immediately re-read stale DOM
  h.setRealFavorite(realFav);
  h.api.hydrateWidgetsFromRealData();
  assert.equal(h.usWidget.dataset.sourceState, 'real');
  h.rootPage.dispatch('click', { target: { closest: () => h.usWidget } });
  assert.equal(h.spaceDialog.open, true);
  h.windowObj.dispatchEvent('storage', {});
  assert.equal(h.usWidget.dataset.sourceState, 'placeholder', 'storage event must clear without re-hydrating stale DOM');
  assert.equal(h.spaceDialog.open, false);
});

test('4. Mobile off-page inert focus isolation and desktop dual-page focus', () => {
  const hMob = createHarness({ innerWidth: 390, initialPage: 'desktop' });
  assert.equal(hMob.page1.inert, false);
  assert.equal(hMob.page2.inert, true);
  assert.equal(hMob.page2.getAttribute('aria-hidden'), 'true');

  hMob.api.setDesktopPage(1);
  assert.equal(hMob.page1.inert, true);
  assert.equal(hMob.page2.inert, false);

  hMob.windowObj.innerWidth = 1440;
  hMob.windowObj.dispatchEvent('resize');
  assert.equal(hMob.page1.inert, false);
  assert.equal(hMob.page2.inert, false);

  hMob.api.openRealSettings();
  assert.equal(hMob.page1.inert, true);
  assert.equal(hMob.page2.inert, true);
});

test('5. Chat preserves active conversation (zero newChat/createSession) and the SW uses a strict navigation whitelist', () => {
  const h = createHarness({ liveActive: true, authenticated: true, sessionId: 'sess-1' });
  h.api.openRealChat();
  assert.equal(h.showPageCalls.at(-1).page, 'chat');
  assert.equal(h.createSessionCalls.length, 0);
  assert.equal(h.newChatCalls.length, 0);


  const swSandbox = {
    self: { location: { href: 'https://guiting.test/design-preview/sw.js' }, addEventListener() {} },
    URL
  };
  vm.runInNewContext(`${swJs}\nthis.__nav = navigationAllowed;\nthis.__validAsset = validAsset;\nthis.__CACHE = CACHE;\nthis.__PREFIX = PREFIX;`, swSandbox);

  assert.equal(swSandbox.__PREFIX, 'guiting-preview-shell-');
  assert.equal(swSandbox.__CACHE, 'guiting-preview-shell-20261226-chat-choices-v2');
  assert.equal(swSandbox.__nav(new URL('https://guiting.test/design-preview/?view=desktop')), true);
  assert.equal(swSandbox.__nav(new URL('https://guiting.test/design-preview/?page=desktop')), true);
  assert.equal(swSandbox.__nav(new URL('https://guiting.test/design-preview/?page=chat')), true);
  assert.equal(swSandbox.__nav(new URL('https://guiting.test/design-preview/?token=secret')), false);
  assert.equal(swSandbox.__nav(new URL('https://guiting.test/design-preview/?foo=bar')), false);
});

test('6. Fixture server serves relic JPEG assets with image/jpeg and SW validAsset strictly enforces MIME', async () => {
  const swSandbox = {
    self: { location: { href: 'https://guiting.test/design-preview/sw.js' }, addEventListener() {} },
    URL
  };
  vm.runInNewContext(`${swJs}\nthis.__validAsset = validAsset;`, swSandbox);

  const server = createPreview({ fixture: false });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = server.address().port;
    for (const rel of [
      '/design-preview/relic-assets/widget_hero_study_desk.jpg',
      '/design-preview/relic-assets/widget_music_plate.jpg'
    ]) {
      const res = await new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${port}${rel}`, resolve).on('error', reject);
      });
      res.resume();
      assert.equal(res.statusCode, 200);
      assert.equal(res.headers['content-type'], 'image/jpeg');

      // Confirm SW validAsset accepts image/jpeg and strictly rejects application/octet-stream
      const okValid = await swSandbox.__validAsset(`https://guiting.test${rel}`, {
        ok: true,
        redirected: false,
        type: 'basic',
        headers: { get: () => res.headers['content-type'] }
      });
      assert.equal(okValid, true, 'SW validAsset must accept image/jpeg');

      const badValid = await swSandbox.__validAsset(`https://guiting.test${rel}`, {
        ok: true,
        redirected: false,
        type: 'basic',
        headers: { get: () => 'application/octet-stream' }
      });
      assert.equal(badValid, false, 'SW validAsset must strictly reject application/octet-stream');
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

const heroPlaceholder = 'relic-assets/widget_hero_study_desk.jpg';

function makeAttachmentImage(name, attributes = {}) {
  return makeElement(name, {
    src: `blob:https://guiting.test/${name}`,
    complete: false,
    naturalWidth: 0,
    matches: (selector) => selector === 'a.live-attachment img[src]',
    ...attributes
  });
}

test('7. unloaded attachment stays a placeholder until a non-bubbling load event refreshes the Hero', () => {
  const image = makeAttachmentImage('delayed-photo');
  const h = createHarness({ liveActive: true, messageAttachmentImgs: [image] });

  assert.equal(h.heroWidget.dataset.sourceState, 'placeholder');
  assert.equal(h.heroImg.src, heroPlaceholder);

  image.complete = true;
  image.naturalWidth = 800;
  assert.equal(h.heroImg.src, heroPlaceholder);
  h.messagesEl.dispatch('load', { target: image, bubbles: false });

  assert.equal(h.heroWidget.dataset.sourceState, 'real');
  assert.equal(h.heroImg.src, image.src);
  assert.deepEqual(h.showPageCalls, []);
});

test('8. preloaded attachments keep newest valid ordering and error events fall back honestly', () => {
  const older = makeAttachmentImage('older-photo', { complete: true, naturalWidth: 320 });
  const newest = makeAttachmentImage('newest-photo', { complete: true, naturalWidth: 640 });
  const invalidUrl = makeAttachmentImage('insecure-photo', {
    src: 'http://guiting.test/image.png', complete: true, naturalWidth: 480
  });
  const avatar = makeAttachmentImage('avatar', {
    complete: true, naturalWidth: 128, closest: (selector) => selector === '.message-avatar' ? {} : null
  });
  const h = createHarness({ liveActive: true, messageAttachmentImgs: [older, newest, invalidUrl, avatar] });

  assert.equal(h.heroImg.src, newest.src);
  newest.naturalWidth = 0;
  h.messagesEl.dispatch('error', { target: newest, bubbles: false });
  assert.equal(h.heroImg.src, older.src);
  assert.equal(h.heroWidget.dataset.sourceState, 'real');

  older.naturalWidth = 0;
  h.messagesEl.dispatch('error', { target: older, bubbles: false });
  assert.equal(h.heroImg.src, heroPlaceholder);
  assert.equal(h.heroWidget.dataset.sourceState, 'placeholder');
});

test('9. removed attachments cannot populate the Hero from an already queued or late image event', () => {
  const image = makeAttachmentImage('removed-photo');
  const queued = [];
  const h = createHarness({
    liveActive: true, messageAttachmentImgs: [image], queueMicrotask: (callback) => queued.push(callback)
  });

  image.complete = true;
  image.naturalWidth = 800;
  h.messagesEl.dispatch('load', { target: image, bubbles: false });
  assert.equal(queued.length, 1);
  h.setMessageAttachments([]);
  queued.shift()();
  assert.equal(h.heroImg.src, heroPlaceholder);

  h.messagesEl.dispatch('load', { target: image, bubbles: false });
  h.messagesEl.dispatch('error', { target: image, bubbles: false });
  assert.equal(queued.length, 0);
  assert.equal(h.heroWidget.dataset.sourceState, 'placeholder');
});

test('10. previous-session images stay unowned by the new session even while the old DOM is present', () => {
  const oldImage = makeAttachmentImage('old-session-photo');
  const newImage = makeAttachmentImage('new-session-photo', { complete: true, naturalWidth: 640 });
  const queued = [];
  const h = createHarness({
    liveActive: true, sessionId: 'sess-a', messageAttachmentImgs: [oldImage],
    queueMicrotask: (callback) => queued.push(callback)
  });

  oldImage.complete = true;
  oldImage.naturalWidth = 800;
  h.messagesEl.dispatch('load', { target: oldImage, bubbles: false });
  assert.equal(queued.length, 1);

  h.setSessionId('sess-b');
  h.messagesEl.dispatch('load', { target: oldImage, bubbles: false });
  assert.equal(queued.length, 1, 'stale image in the live container cannot queue a second hydration');
  queued.shift()();
  assert.equal(h.heroImg.src, heroPlaceholder);

  h.observers.forEach((observer) => observer.trigger());
  queued.shift()();
  assert.equal(h.heroImg.src, heroPlaceholder, 'a DOM observation cannot rebind an old session image');

  h.setMessageAttachments([newImage, oldImage]);
  h.observers.forEach((observer) => observer.trigger());
  queued.shift()();
  assert.equal(h.heroImg.src, newImage.src);
});

test('11. auth switch clears a populated Hero, old link and details and discards late old-account events', () => {
  const loaded = makeAttachmentImage('account-a-photo', { complete: true, naturalWidth: 640 });
  const pending = makeAttachmentImage('account-a-delayed-photo');
  const oldLink = makeElement('account-a-music', { href: 'https://open.spotify.com/track/123', textContent: 'A link' });
  const queued = [];
  const h = createHarness({
    liveActive: true, sessionId: 'same-id', messageAttachmentImgs: [loaded, pending],
    messageLinks: [oldLink], queueMicrotask: (callback) => queued.push(callback)
  });

  assert.equal(h.heroImg.src, loaded.src);
  assert.equal(h.heroWidget.dataset.sourceState, 'real');
  h.rootPage.dispatch('click', { target: { closest: () => h.musicWidget } });
  assert.equal(h.spaceActions.children[0].href, oldLink.href);

  pending.complete = true;
  pending.naturalWidth = 800;
  h.messagesEl.dispatch('load', { target: pending, bubbles: false });
  assert.equal(queued.length, 1);
  h.windowObj.dispatchEvent('guiting:auth-change');
  queued.shift()();
  h.messagesEl.dispatch('load', { target: pending, bubbles: false });
  assert.equal(queued.length, 0, 'old account load cannot reach hydration during auth transition');
  assert.equal(h.heroImg.src, heroPlaceholder);
  assert.equal(h.heroWidget.dataset.sourceState, 'placeholder');
  assert.equal(h.musicWidget.dataset.sourceUrl, undefined);
  assert.equal(h.spaceDialog.open, false);
  assert.equal(h.spaceActions.children.length, 0);
  assert.equal(h.spaceTitle.textContent, '');
  assert.equal(h.spaceStatus.textContent, '');
  assert.equal(h.spaceBody.textContent, '');

  // The new account can have the same session identifier. Leave A's nodes
  // present to exercise the account guard as well as ordinary containment.
  h.setMessageLinks([]);
  h.windowObj.dispatchEvent('guiting:auth-change', { detail: { connected: true } });
  h.messagesEl.dispatch('load', { target: pending, bubbles: false });
  assert.equal(queued.length, 0);
  assert.equal(h.heroImg.src, heroPlaceholder);
  assert.equal(h.heroWidget.dataset.sourceState, 'placeholder');
});

test('cache install bounds pending downloads, rejects a login wall, and excludes the bridge', async () => {
  let pending=0,peak=0,bad=false,opens=0;
  const written=new Set(), types={'.html':'text/html','.js':'application/javascript','.css':'text/css',
    '.webmanifest':'application/manifest+json','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg'};
  const sw={self:{location:{href:'https://guiting.test/design-preview/sw.js'},addEventListener(){}},
    URL,Request,Response,setTimeout,clearTimeout,AbortController,TextDecoder,
    caches:{open:async()=>{opens++;return {put:async url=>{written.add(url);}};}},
    fetch:async req=>{
      const p=new URL(req.url).pathname;
      assert.ok(!p.includes('/relay/')&&!p.includes('/app/'));
      peak=Math.max(peak,++pending);
      await new Promise(r=>setImmediate(r));pending--;
      const fail=bad&&p.endsWith('/handoff.js');
      const content=fail?'<html>login</html>':fs.readFileSync(path.join(REPO_ROOT,p));
      return new Response(content,{headers:{'Content-Type':fail?'text/html':types[path.extname(p)]}});
    }};
  vm.runInNewContext(swJs+'\nthis.loadAll=fillCache;this.expected=ASSETS;',sw);
  await sw.loadAll();
  assert.ok(peak>1&&peak<=10);
  assert.equal(written.size,sw.expected.length);
  for(const f of ['handoff.js','handoff.css','blackbox.js','blackbox.css','bubbles.js','bubbles.css'])assert.ok(written.has('https://guiting.test/design-preview/'+f));
  bad=true;
  await assert.rejects(sw.loadAll(),/shell_asset_unavailable/);
  assert.equal(opens,1);
});
