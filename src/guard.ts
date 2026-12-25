// Runs only on restricted domains. Do not read page text or send URLs.
(() => {
  const page = globalThis as typeof globalThis & { focusGuardLoaded?: boolean };
  if (page.focusGuardLoaded) return;
  page.focusGuardLoaded = true;
  // `lasts` is when protection really ends, or -1 while blocks keep it on with no end.
  // Older workers sent only `until`. `studio` says whether YouTube Studio may open now, and is
  // missing when no task can open it. `opens` are the sites that the current task opens while its
  // timer runs, and `ends` is when a running timer ends.
  type Guard = {
    sites: string[];
    until: number;
    lasts?: number;
    lesson: string;
    studio?: boolean;
    opens?: string[];
    ends?: number;
  };
  let state: Guard | undefined;
  let mode = '';
  // Reloading Focus leaves this script in its tab without a connection. The new version adds its
  // own, so this one stops, or it would go on covering the page and pausing its videos.
  const replaced = () => !chrome.runtime?.id;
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
  text.style.cssText =
    'font:500 20px/1.35 system-ui;color:#19372e;max-width:580px;text-wrap:balance;margin:0 auto 20px;padding:0 24px';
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
    if (replaced()) return;
    const now = Date.now();
    const running = (state?.ends ?? 0) > now;
    const address = location.origin + location.pathname;
    // Links in a lesson's description open through YouTube's redirect page, which can ask
    // before it leaves YouTube.
    const leaving = address === 'https://www.youtube.com/redirect';
    const allowed =
      !!state?.lesson && (location.href === state.lesson || leaving) && running && window === top;
    const hostname = location.hostname.toLowerCase().replace(/[.]$/, '');
    const isOn = (sites?: string[]) => !!sites?.some((d) => hostname === d || hostname.endsWith('.' + d));
    // Google signs in to all its sites through accounts.youtube.com, which has no videos.
    const listed = hostname !== 'accounts.youtube.com' && isOn(state?.sites);
    const opens = isOn(state?.opens);
    // The site in the address bar, which for a frame is the page that holds it.
    const site = window === top ? location.origin : [...location.ancestorOrigins].at(-1);
    const inStudio = site === 'https://studio.youtube.com';
    // Studio opens through YouTube's sign-in page.
    const signingIn = window === top && address === 'https://www.youtube.com/signin';
    const studio = running && !!state?.studio && (inStudio || signingIn);
    const end = state?.lasts ?? state?.until ?? 0;
    const over = !state?.until || (end !== -1 && end <= now);
    // Studio shows as it is, but a player inside it drops the other videos it suggests, as a
    // lesson does.
    const shown = window === top || hostname === 'studio.youtube.com' ? 'free' : 'player';
    const free = !state || !listed || over || (opens && running);
    const next = free ? 'free' : studio ? shown : allowed ? 'lesson' : 'blocked';
    if (next !== mode) {
      mode = next;
      cover.remove();
      styles.remove();
      if (mode !== 'free') {
        styles.textContent =
          mode === 'blocked'
            ? 'html { overflow:hidden!important } body { display:none!important }'
            : studyCSS;
        document.documentElement.append(styles);
      }
      if (mode === 'blocked') {
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => {});
        document.documentElement.append(cover);
        document.querySelectorAll('audio,video').forEach((m) => (m as HTMLMediaElement).pause());
      }
    }
    const uploads = inStudio ? ' Uploads in progress keep going.' : '';
    if (mode === 'blocked')
      text.textContent = opens
        ? 'YouTube opens while this task’s timer runs.' + uploads
        : inStudio && state?.studio !== undefined
          ? 'YouTube Studio opens while the timer runs on a task that links to it.' + uploads
          : 'This site is on your ban list. ' +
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
    if (replaced()) return;
    chrome.runtime
      .sendMessage({ type: 'guard' })
      .then(sync)
      .catch(() => render());
  }
  document.addEventListener(
    'play',
    (e) => {
      if (replaced()) return;
      render();
      if (mode === 'blocked' && e.target instanceof HTMLMediaElement) e.target.pause();
    },
    true,
  );
  document.addEventListener(
    'ended',
    (e) => {
      if (replaced() || mode !== 'lesson') return;
      if (!(e.target instanceof HTMLVideoElement) || e.target.closest('.ad-showing')) return;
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
