/* 归汀 · 桌面控制器 (RC1 Final Correction)
   - Never calls #memory-evidence-dialog.showModal() directly; delegates through
     GuitingLive.sessionActions() -> #session-memory and verifies a fresh dialog
     open + newly bound handler so stale session handlers can never fire.
   - Uses authoritative auth state (GuiTingProviderHost.authenticated() + sessionId())
     and authEpoch / authTransitioning guards; auth-change without detail.connected === true
     and storage events strictly clear widgets & open dialogs without re-reading stale DOM.
   - Hero photo reads strictly real message attachments (#messages a.live-attachment img[src]),
     never custom avatars. Music links strictly represent links shared in conversation.
   - Enforces mobile off-page inert isolation. */
(() => {
  'use strict';

  const THEME_KEY = 'guiting_relic_desktop_theme';
  const DEFAULT_HERO_IMG = 'relic-assets/widget_hero_study_desk.jpg';
  const DEFAULT_HERO_CAPTION = '“今天又想起这张。”';
  const DEFAULT_US_TEXT = '今天没有什么大事。';
  const DEFAULT_MUSIC_KICKER = '预置示意 · 尚未识别到对话音乐链接';
  const DEFAULT_MUSIC_TITLE = "I'm Your Man";
  const DEFAULT_MUSIC_ARTIST = 'Leonard Cohen';

  const ALLOWED_MUSIC_HOSTS = new Set([
    'open.spotify.com',
    'music.apple.com',
    'music.163.com',
    'y.music.163.com',
    'music.youtube.com',
    'www.youtube.com',
    'youtu.be'
  ]);

  const PLANNED_SPACES = {
    us: {
      title: '我们',
      status: '尚未连接',
      body: '登录归汀后，可以在这里查看小窝的置顶纸条和时间线。'
    },
    diary: {
      title: '日记',
      status: 'PLANNED · 交换日记空间',
      body: '登录后可以查看小窝里的共享日记。晏川的私人日记在桌面第二页的「私室」。'
    },
    album: {
      title: '相册',
      status: '尚未连接',
      body: '登录归汀后，可以按日期翻看普通对话中发送的图片。'
    },
    engawa: {
      title: '檐廊',
      status: '尚未连接',
      body: '登录归汀后，可以看看晏川最近逛过什么、订阅了哪些站点，还有哪些爱好。'
    },
    echo: {
      title: '回响',
      status: '尚未连接',
      body: '登录归汀后，可以翻看我们说过的话，也可以从这里回到原消息。'
    },
    letters: {
      title: '信箱',
      status: 'PLANNED · 慢信空间',
      body: '留给不急着立刻回复的长信与旧信封。当前仅建立入口与壳层，待后续版本接线。'
    },
    timeline: {
      title: '时间线',
      status: 'PLANNED · 共同时间印记',
      body: '按时间回望真实对话与重要节点。当前保持规划状态，待后续接入真实时间索引。'
    }
  };

  function formatWhisperDate(now = new Date()) {
    return `${now.getMonth() + 1}月${now.getDate()}日`;
  }

  function formatWhisperTime(now = new Date()) {
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  }

  function parseAllowedMusicUrl(rawHref) {
    if (!rawHref || typeof rawHref !== 'string') return null;
    try {
      const parsed = new URL(rawHref);
      if (parsed.protocol !== 'https:') return null;
      const host = parsed.hostname.toLowerCase();
      if (!ALLOWED_MUSIC_HOSTS.has(host)) return null;
      return parsed.href;
    } catch {
      return null;
    }
  }

  function hasAuthenticatedLiveSession() {
    if (!window.GuitingLive?.active) return false;
    const host = window.GuiTingProviderHost;
    if (typeof host?.authenticated !== 'function') return false;
    return host.authenticated() === true;
  }

  function getActiveSessionId() {
    const host = window.GuiTingProviderHost;
    if (typeof host?.sessionId !== 'function') return null;
    const id = host.sessionId();
    return typeof id === 'string' && id.trim() ? id.trim() : null;
  }

  function readSavedTheme() {
    try {
      return localStorage.getItem(THEME_KEY) === 'clean' ? 'clean' : 'hannibal';
    } catch {
      return 'hannibal';
    }
  }

  function saveTheme(theme) {
    try { localStorage.setItem(THEME_KEY, theme); return true; } catch { return false; }
  }

  function setElementInert(el, inert) {
    if (!el) return;
    if ('inert' in el) el.inert = Boolean(inert);
    if (inert) {
      el.setAttribute('inert', '');
      el.setAttribute('aria-hidden', 'true');
    } else {
      el.removeAttribute('inert');
      el.removeAttribute('aria-hidden');
    }
  }

  function applySurfaceTheme(theme) {
    const html = document.documentElement;
    if (!html) return;
    html.dataset.relicTheme = theme;
    const chrome = document.querySelector('meta[name="theme-color"]');
    if (chrome) chrome.content = theme === 'clean' ? '#dcd7dd' : '#0b0607';
  }

  function mount() {
    const rootPage = document.getElementById('page-desktop');
    const appShell = document.getElementById('app-shell');
    if (!rootPage) {
      applySurfaceTheme(readSavedTheme());
      return null;
    }

    const track = document.getElementById('rd-pager-track');
    const viewport = document.getElementById('rd-pager-viewport');
    const page1El = document.getElementById('rd-page-1');
    const page2El = document.getElementById('rd-page-2');
    const dots = [...rootPage.querySelectorAll('.rd-page-dot')];
    const themeToggle = document.getElementById('rd-theme-toggle');
    const themeOptions = Array.from(document.querySelectorAll('[data-appearance-theme]'));
    const clockEl = document.getElementById('rd-whisper-time');
    const dateEl = document.getElementById('rd-whisper-date');
    const messagesSource = document.getElementById('messages');
    const attachmentSelector = 'a.live-attachment img[src]';
    const attachmentOwners = new WeakMap();
    const spaceDialog = document.getElementById('relic-space-dialog');
    const spaceTitle = document.getElementById('rd-dialog-title');
    const spaceStatus = document.getElementById('rd-dialog-status');
    const spaceBody = document.getElementById('rd-dialog-body');
    const spaceActions = document.getElementById('rd-dialog-actions');
    const spaceClose = document.getElementById('rd-dialog-close');

    let currentPage = 0; // 0 = Page 1, 1 = Page 2
    let currentTheme = readSavedTheme();
    let lastFocusTrigger = null;
    let authEpoch = 0;
    // A storage event invalidates queued work without necessarily changing accounts.
    let attachmentAccountEpoch = 0;
    let authTransitioning = false;
    let pendingHydration = null;

    function clearSpaceDialog({ close = false } = {}) {
      if (spaceActions) spaceActions.replaceChildren();
      if (spaceTitle) spaceTitle.textContent = '';
      if (spaceStatus) spaceStatus.textContent = '';
      if (spaceBody) spaceBody.textContent = '';
      if (close && spaceDialog?.open && typeof spaceDialog.close === 'function') {
        spaceDialog.close();
      }
    }

    function syncFocusIsolation() {
      const desktopActive = appShell?.dataset.page === 'desktop';
      // Mobile off-page focus isolation (< 900px); Desktop (>= 900px) exposes both pages side-by-side
      const isDesktopDual = window.innerWidth >= 900;
      if (!desktopActive) {
        setElementInert(page1El, true);
        setElementInert(page2El, true);
      } else if (isDesktopDual) {
        setElementInert(page1El, false);
        setElementInert(page2El, false);
      } else {
        setElementInert(page1El, currentPage !== 0);
        setElementInert(page2El, currentPage !== 1);
      }
    }

    function applyTheme(next, persist = true) {
      currentTheme = next === 'clean' ? 'clean' : 'hannibal';
      applySurfaceTheme(currentTheme);
      rootPage.dataset.relicTheme = currentTheme;
      if (appShell) appShell.dataset.relicTheme = currentTheme;
      if (spaceDialog) spaceDialog.dataset.relicTheme = currentTheme;
      if (themeToggle) themeToggle.textContent = currentTheme === 'clean' ? 'Clean' : 'Hannibal';
      for(const option of themeOptions) {
        option.setAttribute('aria-pressed', String(option.dataset.appearanceTheme === currentTheme));
      }
      if(persist && !saveTheme(currentTheme)) window.GuitingPreview?.toast?.('主题暂未保存，刷新后可能恢复');
    }

    function setDesktopPage(idx) {
      currentPage = idx === 1 ? 1 : 0;
      if (track) track.classList.toggle('page-2', currentPage === 1);
      dots.forEach((d, i) => {
        d.classList.toggle('active', i === currentPage);
        d.setAttribute('aria-selected', String(i === currentPage));
      });
      syncFocusIsolation();
    }

    function updateClock() {
      const now = new Date();
      if (clockEl) clockEl.textContent = formatWhisperTime(now);
      if (dateEl) dateEl.textContent = formatWhisperDate(now);
    }

    function openSpaceDialog(key, custom) {
      if (!spaceDialog) return;
      const info = custom || PLANNED_SPACES[key];
      if (!info) return;
      lastFocusTrigger = document.activeElement;
      if (spaceTitle) spaceTitle.textContent = info.title;
      if (spaceStatus) spaceStatus.textContent = info.status;
      if (spaceBody) spaceBody.textContent = info.body;
      if (spaceActions) {
        spaceActions.replaceChildren();
        if (info.linkUrl && info.linkLabel) {
          const a = document.createElement('a');
          a.className = 'rd-dialog-link';
          a.href = info.linkUrl;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.textContent = info.linkLabel;
          spaceActions.append(a);
        }
      }
      spaceDialog.dataset.relicTheme = currentTheme;
      if (!spaceDialog.open && typeof spaceDialog.showModal === 'function') {
        spaceDialog.showModal();
      }
    }

    // Phase D: Real Routes (Zero new conversation created!)
    function openRealChat() {
      if (window.GuitingPreview?.showPage) {
        window.GuitingPreview.showPage('chat');
      }
    }

    function openRealSaved() {
      if (window.GuitingPreview?.showPage) {
        window.GuitingPreview.showPage('saved');
      }
    }

    function openRealSettings() {
      if (window.GuitingPreview?.showPage) {
        window.GuitingPreview.showPage('profile');
      }
    }

    function openRealEcho() {
      if (window.GuitingPreview?.showPage) {
        window.GuitingPreview.showPage('list');
      }
    }

    function openRealSearch() {
      if (window.GuitingPreview?.showPage) {
        window.GuitingPreview.showPage('list', { focus: false });
      }
      const searchInput = document.getElementById('conversation-search');
      if (searchInput) {
        setTimeout(() => searchInput.focus(), 40);
      }
    }

    // The Dock reads memories without opening settings or selecting a chat.
    function openMemorySpace() {
      const connected = !authTransitioning && hasAuthenticatedLiveSession();
      if (connected && window.GuitingLive.openMemorySpace?.()) return;
      openSpaceDialog('memory', {
        title: '记忆',
        status: connected ? '还没有可查看的对话' : '尚未连接',
        body: connected ? '有了可用的对话，就可以在这里回看记忆。'
          : '连接归汀后，就能在这里按对话回看记忆。请前往「设置 → 模型与连接」登录。'
      });
    }

    // Page 2「记忆证据」: NEVER calls #memory-evidence-dialog.showModal() directly!
    // Delegates strictly through GuitingLive.sessionActions() -> #session-memory,
    // and verifies that sessionActions() freshly opened #session-actions-dialog AND
    // bound a new handler onto #session-memory so stale handlers from prior sessions
    // can never fire.
    function openRealMemoryEvidence() {
      if (
        authTransitioning
        || !hasAuthenticatedLiveSession()
        || !getActiveSessionId()
        || typeof window.GuitingLive?.sessionActions !== 'function'
      ) {
        openSpaceDialog('memory_evidence', {
          title: '会话记忆证据',
          status: 'UNAVAILABLE · 未连接真实会话',
          body: '当前尚未连接有效的真实聊天会话，无法读取只读会话记忆证据。连接后将直接复用受控会话记忆证据通道，不会展示虚构或旧会话记忆。'
        });
        return;
      }

      const actionsDialog = document.getElementById('session-actions-dialog');
      const memoryBtn = document.getElementById('session-memory');

      // Clear any stale menu state / handler BEFORE delegating
      if (actionsDialog?.open && typeof actionsDialog.close === 'function') {
        actionsDialog.close();
      }
      const staleSentinel = () => {};
      if (memoryBtn) {
        memoryBtn.onclick = staleSentinel;
        memoryBtn.disabled = true;
      }

      window.GuitingLive.sessionActions();

      const menuFreshlyOpened = Boolean(actionsDialog?.open);
      const handlerFreshlyBound = Boolean(
        memoryBtn
        && !memoryBtn.hidden
        && !memoryBtn.disabled
        && typeof memoryBtn.onclick === 'function'
        && memoryBtn.onclick !== staleSentinel
      );

      if (menuFreshlyOpened && handlerFreshlyBound) {
        memoryBtn.click();
        return;
      }

      if (memoryBtn && memoryBtn.onclick === staleSentinel) {
        memoryBtn.onclick = null;
      }
      if (actionsDialog?.open && typeof actionsDialog.close === 'function') {
        actionsDialog.close();
      }
      openSpaceDialog('memory_evidence', {
        title: '会话记忆证据',
        status: 'UNAVAILABLE · 当前会话不支持',
        body: '当前没有有效的可查询会话（或会话菜单未成功打开 / 当前会话 provider 处于受限状态），只读记忆证据暂不可用。'
      });
    }

    // Phase F: Real Widget Data Hydration & Full Reset on Account Switch / Logout / Clear
    function resetWidgetsToPlaceholder({ closeDialog = false } = {}) {
      const heroImgEl = document.getElementById('rd-hero-img');
      const heroCaptionEl = document.getElementById('rd-hero-caption');
      const heroWidgetEl = document.getElementById('rd-hero-widget');
      const usTextEl = document.getElementById('rd-us-text');
      const usWidgetEl = document.getElementById('rd-us-widget');
      const musicKickerEl = document.getElementById('rd-music-kicker');
      const musicTitleEl = document.getElementById('rd-music-title');
      const musicArtistEl = document.getElementById('rd-music-artist');
      const musicWidgetEl = document.getElementById('rd-music-widget');

      if (heroImgEl) {
        heroImgEl.onerror = null;
        heroImgEl.src = DEFAULT_HERO_IMG;
      }
      if (heroCaptionEl) heroCaptionEl.textContent = DEFAULT_HERO_CAPTION;
      if (heroWidgetEl) heroWidgetEl.dataset.sourceState = 'placeholder';

      if (usTextEl) usTextEl.textContent = DEFAULT_US_TEXT;
      if (usWidgetEl) usWidgetEl.dataset.sourceState = 'placeholder';

      if (musicKickerEl) musicKickerEl.textContent = DEFAULT_MUSIC_KICKER;
      if (musicTitleEl) musicTitleEl.textContent = DEFAULT_MUSIC_TITLE;
      if (musicArtistEl) musicArtistEl.textContent = DEFAULT_MUSIC_ARTIST;
      if (musicWidgetEl) {
        delete musicWidgetEl.dataset.sourceUrl;
        musicWidgetEl.dataset.sourceState = 'preset';
      }

      if (closeDialog) {
        clearSpaceDialog({ close: true });
      }
    }

    function rememberAttachmentOwners(sessionId) {
      if (!messagesSource || !sessionId) return;
      const owner = { sessionId, epoch: attachmentAccountEpoch };
      for (const image of messagesSource.querySelectorAll(attachmentSelector)) {
        // Live chat replaces message nodes on session change. Never assign an
        // existing node to a different account or session during a transition.
        if (!attachmentOwners.has(image)) attachmentOwners.set(image, owner);
      }
    }

    function isSessionAttachment(image, sessionId) {
      const owner = attachmentOwners.get(image);
      return owner?.epoch === attachmentAccountEpoch && owner.sessionId === sessionId;
    }

    function hydrateWidgetsFromRealData(expectedEpoch) {
      if (expectedEpoch !== undefined && expectedEpoch !== authEpoch) {
        return;
      }
      // Always reset first so stale data from a previous account/session can never survive
      resetWidgetsToPlaceholder();
      if (authTransitioning || !hasAuthenticatedLiveSession()) return;

      const epoch = authEpoch;
      const activeSessionId = getActiveSessionId();

      const heroImgEl = document.getElementById('rd-hero-img');
      const heroCaptionEl = document.getElementById('rd-hero-caption');
      const heroWidgetEl = document.getElementById('rd-hero-widget');
      const usTextEl = document.getElementById('rd-us-text');
      const usWidgetEl = document.getElementById('rd-us-widget');
      const musicKickerEl = document.getElementById('rd-music-kicker');
      const musicTitleEl = document.getElementById('rd-music-title');
      const musicArtistEl = document.getElementById('rd-music-artist');
      const musicWidgetEl = document.getElementById('rd-music-widget');

      // 1. Us Widget: strictly read real favorite copy (#saved-items .real-favorite .favorite-copy)
      const savedReal = document.getElementById('saved-real');
      const realFavCopy = savedReal && !savedReal.hidden
        ? savedReal.querySelector('#saved-items .real-favorite .favorite-copy')
        : null;
      const realText = realFavCopy?.textContent?.trim();
      if (usTextEl && realText) {
        usTextEl.textContent = realText.length > 48 ? `${realText.slice(0, 48)}…` : realText;
        if (usWidgetEl) usWidgetEl.dataset.sourceState = 'real';
      }

      // Message-derived widgets strictly require an active authenticated session ID
      const messagesEl = activeSessionId && !window.GuitingPrivacy?.sensitive(activeSessionId) ? document.getElementById('messages') : null;

      // 2. Hero Photo Widget: strictly read real message image attachments (a.live-attachment img[src]),
      //    never custom avatars (.message-avatar)
      if (messagesEl && heroImgEl) {
        const attachmentImgs = [...messagesEl.querySelectorAll(attachmentSelector)];
        const validImg = attachmentImgs.reverse().find((img) => {
          if (!isSessionAttachment(img, activeSessionId)) return false;
          if (typeof img.closest === 'function' && img.closest('.message-avatar')) return false;
          const src = img.getAttribute('src') || '';
          return (src.startsWith('blob:') || src.startsWith('/uploads/') || src.startsWith('https://'))
            && img.complete !== false
            && (img.naturalWidth === undefined || img.naturalWidth > 0);
        });
        if (validImg) {
          const src = validImg.getAttribute('src');
          heroImgEl.onerror = () => {
            if (epoch !== authEpoch) return;
            heroImgEl.onerror = null;
            heroImgEl.src = DEFAULT_HERO_IMG;
            if (heroCaptionEl) heroCaptionEl.textContent = DEFAULT_HERO_CAPTION;
            if (heroWidgetEl) heroWidgetEl.dataset.sourceState = 'placeholder';
          };
          heroImgEl.src = src;
          if (heroCaptionEl) heroCaptionEl.textContent = '来自最近真实对话的图片附件。';
          if (heroWidgetEl) heroWidgetEl.dataset.sourceState = 'real';
        }
      }

      // 3. Music Widget: strictly parse links in #messages against HTTPS allowlist (never auto-open).
      //    Represents links shared in conversation, not actual shared playback history.
      if (messagesEl && musicWidgetEl) {
        const links = [...messagesEl.querySelectorAll('a[href]')].reverse();
        let matched = null;
        for (const a of links) {
          const allowedHref = parseAllowedMusicUrl(a.href || a.getAttribute('href'));
          if (allowedHref) {
            matched = { href: allowedHref, label: (a.textContent || '').trim() };
            break;
          }
        }
        if (matched) {
          musicWidgetEl.dataset.sourceUrl = matched.href;
          musicWidgetEl.dataset.sourceState = 'real';
          if (musicKickerEl) musicKickerEl.textContent = '对话中分享的链接';
          if (musicTitleEl) musicTitleEl.textContent = (matched.label || new URL(matched.href).hostname).slice(0, 28);
          if (musicArtistEl) musicArtistEl.textContent = new URL(matched.href).hostname;
        }
      }
    }

    function scheduleGuardedHydrate(sessionId) {
      const epoch = authEpoch;
      if (pendingHydration?.epoch === epoch && pendingHydration.sessionId === sessionId) return;
      const scheduled = { epoch, sessionId };
      pendingHydration = scheduled;
      const run = () => {
        if (pendingHydration !== scheduled) return;
        pendingHydration = null;
        if (epoch !== authEpoch || authTransitioning || !hasAuthenticatedLiveSession()
          || getActiveSessionId() !== sessionId) return;
        hydrateWidgetsFromRealData(epoch);
      };
      if (typeof queueMicrotask === 'function') queueMicrotask(run);
      else Promise.resolve().then(run);
    }

    // Image completion does not mutate the DOM and these events do not bubble.
    function onAttachmentSettled({ target: image }) {
      const sessionId = getActiveSessionId();
      if (authTransitioning || !hasAuthenticatedLiveSession() || !sessionId
        || document.getElementById('messages') !== messagesSource
        || !image?.matches?.(attachmentSelector) || !messagesSource.contains(image)
        || image.closest('.message-avatar') || !isSessionAttachment(image, sessionId)) return;
      scheduleGuardedHydrate(sessionId);
    }

    messagesSource?.addEventListener('load', onAttachmentSettled, true);
    messagesSource?.addEventListener('error', onAttachmentSettled, true);

    // Observe real DOM sources so async refreshes, deletions, clears, or session switches update widgets timely
    let sourceObserver = null;
    if (typeof MutationObserver === 'function') {
      sourceObserver = new MutationObserver(() => {
        if (authTransitioning || !hasAuthenticatedLiveSession()) {
          resetWidgetsToPlaceholder();
          return;
        }
        const sessionId = getActiveSessionId();
        rememberAttachmentOwners(sessionId);
        scheduleGuardedHydrate(sessionId);
      });
      const observeTargets = [
        messagesSource,
        document.getElementById('saved-real'),
        document.getElementById('saved-items')
      ];
      for (const node of observeTargets) {
        if (node) {
          try {
            sourceObserver.observe(node, {
              childList: true,
              subtree: true,
              characterData: true,
              attributes: true,
              attributeFilter: ['hidden', 'src', 'href']
            });
          } catch {}
        }
      }
    }

    // Pointer swipe / drag on mobile viewport (restrained, no bounce/3D)
    if (viewport && track) {
      let startX = null;
      let deltaX = 0;
      viewport.addEventListener('pointerdown', (e) => {
        if (window.innerWidth >= 900) return;
        if (e.target.closest('button, a')) return;
        startX = e.clientX;
        deltaX = 0;
        track.classList.add('is-dragging');
      });
      viewport.addEventListener('pointermove', (e) => {
        if (startX === null) return;
        deltaX = e.clientX - startX;
      });
      const endSwipe = () => {
        if (startX === null) return;
        track.classList.remove('is-dragging');
        if (deltaX < -42) setDesktopPage(1);
        else if (deltaX > 42) setDesktopPage(0);
        startX = null;
        deltaX = 0;
      };
      viewport.addEventListener('pointerup', endSwipe);
      viewport.addEventListener('pointercancel', endSwipe);
    }

    dots.forEach((d, idx) => d.addEventListener('click', () => setDesktopPage(idx)));
    for(const option of themeOptions) {
      option.addEventListener('click', () => applyTheme(option.dataset.appearanceTheme));
    }
    if (themeToggle) {
      themeToggle.addEventListener('click', () => applyTheme(currentTheme === 'hannibal' ? 'clean' : 'hannibal'));
    }
    if (spaceClose && spaceDialog) {
      spaceClose.addEventListener('click', () => spaceDialog.close());
      spaceDialog.addEventListener('close', () => {
        if (lastFocusTrigger && lastFocusTrigger.isConnected) {
          lastFocusTrigger.focus({ preventScroll: true });
        }
        lastFocusTrigger = null;
      });
    }

    // Wire Frozen Dock + Page Entries + Search + Interactive Native-Button Widgets
    rootPage.addEventListener('click', (e) => {
      const target = e.target.closest('[data-relic-action]');
      if (!target) return;
      const action = target.dataset.relicAction;
      // The wordmark and pinned paper keep their direct shortcuts.
      if (target.hasAttribute?.('data-shared-page')) {
        if (authTransitioning || !hasAuthenticatedLiveSession()) {
          openSpaceDialog(action);
          return;
        }
        if (window.GuitingSharedPages?.open(action)) return;
      }
      const shelves = { us:'note', diary:'diary', album:'media', letters:'note', timeline:'timeline' };
      if (Object.hasOwn(shelves,action) && !authTransitioning && hasAuthenticatedLiveSession() &&
          window.GuitingNest?.open(shelves[action])) return;
      switch (action) {
        case 'airoom':
          target.focus({ preventScroll: true });
          if (!authTransitioning && window.GuitingPrivateRoom) window.GuitingPrivateRoom.open();
          else openSpaceDialog(action, {title:'私室',status:'晏川的私人日记',body:'私室暂时不可用，请稍后再试。'});
          break;
        case 'chat': openRealChat(); break;
        case 'memory': target.focus({ preventScroll: true }); openMemorySpace(); break;
        case 'memory_evidence': openRealMemoryEvidence(); break;
        case 'saved': openRealSaved(); break;
        case 'deep_keepsakes':
        case 'chapel':
          target.focus({preventScroll:true});
          window.GuitingKeepsakes.open(action === 'chapel' ? 'chapel' : 'deep');
          break;
        case 'settings': openRealSettings(); break;
        case 'echo': openRealEcho(); break;
        case 'search': openRealSearch(); break;
        case 'listening':
          target.focus({preventScroll:true});
          if (!authTransitioning) window.GuitingListening?.open();
          break;
        case 'music': {
          const url = (!authTransitioning && hasAuthenticatedLiveSession())
            ? parseAllowedMusicUrl(target.dataset.sourceUrl)
            : null;
          if (url) {
            openSpaceDialog('listening', {
              title: '对话中分享的音乐链接',
              status: 'REAL · 曾在对话中分享',
              body: '这是从最近真实对话中识别到的受信任 HTTPS 音乐链接，仅表示曾在对话中分享，不代表实际共同播放记录（不自动跳转，也不接入外部媒体 API）。你可以点击下方确认打开。',
              linkUrl: url,
              linkLabel: '在新窗口打开原链接 ↗'
            });
          } else {
            openSpaceDialog('listening', {
              title: '最近一起听',
              status: 'PRESET · 尚未识别到对话音乐链接',
              body: '当前展示的是预置艺术示意曲目（Leonard Cohen — I\'m Your Man），并非真实共同播放记录。对话中分享受信任的 HTTPS 音乐链接后，这里会切换展示该分享链接。'
            });
          }
          break;
        }
        case 'hero_photo':
          openSpaceDialog('album', {
            title: '今天想给你看的',
            status: target.dataset.sourceState === 'real' ? 'REAL · 来自真实对话附件' : 'PLACEHOLDER · 暂无真实照片',
            body: target.dataset.sourceState === 'real'
              ? '当前展示的照片来自最近真实对话中的图片附件（不含头像）。'
              : '当前尚未载入真实对话图片附件，仅显示预置静物示意，不会自动捏造虚假生活照。'
          });
          break;
        default:
          if (PLANNED_SPACES[action]) openSpaceDialog(action);
      }
    });

    // Re-hydrate & re-sync focus isolation on page-change, auth-change, storage clear, and viewport resize
    window.addEventListener('guiting:page-change', (ev) => {
      syncFocusIsolation();
      if (ev.detail?.page === 'desktop') {
        updateClock();
        if (!authTransitioning && hasAuthenticatedLiveSession()) {
          rememberAttachmentOwners(getActiveSessionId());
          hydrateWidgetsFromRealData(authEpoch);
        } else {
          resetWidgetsToPlaceholder();
        }
      }
    });

    // Authoritative auth-change lifecycle:
    // - Without detail.connected === true: strictly clear widgets & close open relic dialog,
    //   mark authTransitioning = true, NEVER re-read stale DOM!
    // - With detail.connected === true: advance authEpoch, clear transitioning, hydrate only
    //   if authoritative session is connected.
    window.addEventListener('guiting:auth-change', (ev) => {
      authEpoch += 1;
      attachmentAccountEpoch = authEpoch;
      resetWidgetsToPlaceholder({ closeDialog: true });
      if (ev?.detail?.connected === true) {
        authTransitioning = false;
        const epoch = authEpoch;
        if (hasAuthenticatedLiveSession()) {
          rememberAttachmentOwners(getActiveSessionId());
          hydrateWidgetsFromRealData(epoch);
        }
      } else {
        authTransitioning = true;
      }
    });

    // Storage changes clear widgets & open dialogs ONLY; never immediately re-read stale DOM
    window.addEventListener('storage', event => {
      if (event.key === THEME_KEY) {
        applyTheme(readSavedTheme(), false);
        return;
      }
      if (event.key === null) applyTheme(readSavedTheme(), false);
      authEpoch += 1;
      resetWidgetsToPlaceholder({ closeDialog: true });
    });

    window.addEventListener('resize', syncFocusIsolation, { passive: true });

    applyTheme(currentTheme, false);
    setDesktopPage(0);
    updateClock();
    if (hasAuthenticatedLiveSession()) rememberAttachmentOwners(getActiveSessionId());
    hydrateWidgetsFromRealData(authEpoch);
    syncFocusIsolation();
    window.addEventListener('guiting:privacy-change',()=>hydrateWidgetsFromRealData(authEpoch));
    setInterval(updateClock, 30000);

    return {
      applyTheme,
      setDesktopPage,
      syncFocusIsolation,
      resetWidgetsToPlaceholder,
      hydrateWidgetsFromRealData,
      getAuthEpoch: () => authEpoch,
      openRealChat,
      openRealSearch,
      openRealSaved,
      openRealSettings,
      openRealEcho,
      openMemorySpace,
      openRealMemoryEvidence,
      disconnectObserver: () => sourceObserver?.disconnect()
    };
  }

  window.GuitingRelicDesktop = {
    formatWhisperDate,
    formatWhisperTime,
    parseAllowedMusicUrl,
    ALLOWED_MUSIC_HOSTS,
    PLANNED_SPACES,
    mount
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else {
    mount();
  }
})();
