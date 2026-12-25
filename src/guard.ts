// Runs only on restricted domains. Do not read page text or send URLs.
(() => {
  const page = globalThis as typeof globalThis & { focusGuardLoaded?: boolean };
  if (page.focusGuardLoaded) return;
  page.focusGuardLoaded = true;
  // `lasts` is when protection really ends, or -1 while blocks keep it on with no end.
  // Older workers sent only `until`.
  type Guard = { sites: string[]; until: number; lasts?: number; lesson: string; ends?: number };
  let state: Guard | undefined;
  let mode = '';
  let timer: number | undefined;
  const styles = document.createElement('style');
  const cover = document.createElement('div');
  // A browser extension reload can leave inert DOM nodes in an existing tab.
  document.querySelectorAll('[data-focus-for-mac-overlay]').forEach((n) => n.remove());
  cover.dataset.focusForMacOverlay = '';
  styles.dataset.focusForMacOverlay = '';
  const shadow = cover.attachShadow({ mode: 'closed' });
  const button = document.createElement('button');
  button.textContent = 'Return to Focus →';
  button.style.cssText =
    'background:#165e47;color:white;border:none;border-radius:12px;font:500 16px system-ui;padding:14px 22px;cursor:pointer';
  button.onclick = (event) => {
    if (event.isTrusted) chrome.runtime.sendMessage({ type: 'dashboard' }).catch(() => {});
  };
  const text = document.createElement('p');
  text.style.cssText = 'font:500 20px system-ui;color:#19372e;margin:0 0 20px';
  const box = document.createElement('div');
  box.append(text, button);
  shadow.append(box);
  cover.style.cssText =
    'all:initial!important;display:grid!important;place-items:center!important;position:fixed!important;inset:0!important;z-index:2147483647!important;background:#f6f6ef!important;text-align:center!important';
  // A lesson keeps its title and description, where tutorials often put links. Below the
  // video, the channel and its buttons, comments, shelves and the cards under the
  // description, such as the channel's other videos, stay hidden.
  const studyCSS = `
    ytd-masthead, #masthead-container, #secondary, #comments, ytd-comments,
    ytd-watch-next-secondary-results-renderer, ytd-reel-shelf-renderer,
    #related, #chat, #playlist, ytd-mini-guide-renderer, #guide,
    #below > :not(ytd-watch-metadata), ytd-watch-metadata #above-the-fold > :not(#title, #bottom-row),
    ytd-structured-description-content-renderer #items > :not(ytd-expandable-video-description-body-renderer),
    .ytp-endscreen-content, .ytp-ce-element, .ytp-cards-button, .ytp-next-button,
    .ytp-prev-button, .ytp-autonav-toggle-button-container, .ytp-pause-overlay,
    .ytp-suggestion-set, .ytp-autonav-endscreen-countdown-container, .ytp-modern-videowall-still
    { display:none!important }
    ytd-watch-flexy #primary { margin:0 auto!important; max-width:1100px!important }
  `;

  // As the dashboard says it: "9:30 PM", "9:30 PM tomorrow", "Sat 9:30 PM" or "the end of Sunday".
  // Content scripts cannot import modules, so this repeats the dashboard's wording.
  function until(when: number) {
    const end = new Date(when);
    const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const days = Math.round((midnight(end) - midnight(new Date())) / 86400000);
    if (days >= 1 && end.getHours() === 0 && end.getMinutes() === 0) {
      const last = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1);
      if (days === 1) return 'midnight';
      return (
        'the end of ' +
        last.toLocaleDateString([], days <= 7 ? { weekday: 'long' } : { month: 'short', day: 'numeric' })
      );
    }
    const time = end.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (days <= 0) return time;
    if (days === 1) return time + ' tomorrow';
    if (days < 7) return end.toLocaleDateString([], { weekday: 'short' }) + ' ' + time;
    return end.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', ' + time;
  }

  function render() {
    const now = Date.now();
    // Links in a lesson's description open through YouTube's redirect page, which can ask
    // before it leaves YouTube.
    const leaving = location.origin + location.pathname === 'https://www.youtube.com/redirect';
    const allowed =
      !!state?.lesson &&
      (location.href === state.lesson || leaving) &&
      (state.ends ?? 0) > now &&
      window === top;
    const hostname = location.hostname.toLowerCase().replace(/[.]$/, '');
    // Google signs in to all its sites through accounts.youtube.com, which has no videos.
    const listed =
      hostname !== 'accounts.youtube.com' &&
      state?.sites.some((d) => hostname === d || hostname.endsWith('.' + d));
    const end = state?.lasts ?? state?.until ?? 0;
    const over = !state?.until || (end !== -1 && end <= now);
    const next = !state || !listed || over ? 'free' : allowed ? 'lesson' : 'blocked';
    if (next !== mode) {
      mode = next;
      cover.remove();
      styles.remove();
      if (mode !== 'free') {
        styles.textContent =
          mode === 'lesson' ? studyCSS : 'html { overflow:hidden!important } body { display:none!important }';
        document.documentElement.append(styles);
      }
      if (mode === 'blocked') {
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => {});
        document.documentElement.append(cover);
        document.querySelectorAll('audio,video').forEach((m) => (m as HTMLMediaElement).pause());
      }
    }
    if (mode === 'blocked')
      text.textContent =
        'This site is on your ban list. ' +
        (end === -1
          ? 'Your blocks keep it blocked with no end set.'
          : 'It stays blocked until ' + until(end) + '.');
  }

  function sync(next: Guard | null) {
    if (!next) return;
    state = next;
    render();
    window.clearTimeout(timer);
    const boundary = Math.min(
      ...[next.ends, next.until, next.lasts].filter((n): n is number => !!n && n > Date.now()),
    );
    if (Number.isFinite(boundary)) timer = window.setTimeout(refresh, boundary - Date.now() + 10);
  }
  function refresh() {
    if (!chrome.runtime?.id) return;
    chrome.runtime
      .sendMessage({ type: 'guard' })
      .then(sync)
      .catch(() => render());
  }
  document.addEventListener(
    'play',
    (e) => {
      render();
      if (mode === 'blocked' && e.target instanceof HTMLMediaElement) e.target.pause();
    },
    true,
  );
  document.addEventListener(
    'ended',
    (e) => {
      if (mode !== 'lesson' || !(e.target instanceof HTMLVideoElement) || e.target.closest('.ad-showing'))
        return;
      e.stopImmediatePropagation();
      chrome.runtime.sendMessage({ type: 'dashboard' }).catch(() => {});
    },
    true,
  );
  // YouTube is a single-page app. Check navigation even without a network request.
  window.addEventListener('pageshow', refresh);
  window.addEventListener('popstate', render);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
  });
  (window as Window & { navigation?: EventTarget }).navigation?.addEventListener('navigatesuccess', render);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && changes.guard) sync(changes.guard.newValue as Guard);
  });
  refresh();
})();
