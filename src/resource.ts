// The tab Focus opened for a resource or a lesson, and whether it has since loaded another page.
type Opened = { url: string; id: number; at: number; moved?: boolean };
type Key = 'resourceTab' | 'tutorialTab';
const keys = ['resourceTab', 'tutorialTab'] as const;
// The page Focus opens starts loading at once. A later load is another page or a reload.
const OPENING = 3000;
const lessons = 'https://www.youtube.com/watch?';
const studio = 'https://studio.youtube.com';

// Tabs that show a Focus page, such as the dashboard or the notice that replaces a blocked
// page. Without access to all browsing history, Chrome shows Focus their addresses only here.
export async function focusTabs() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['TAB'] }).catch(() => []);
  return contexts.filter((c) => c.frameId === 0 && c.tabId >= 0);
}

const onYouTube = (url: string) => /(^|\.)youtube\.com$/.test(new URL(url).hostname);
const inStudio = (url: string) => new URL(url).origin === studio;
const remember = (key: Key, url: string, id: number) =>
  chrome.storage.session.set({ [key]: { url, id, at: Date.now() } satisfies Opened });

// Switch to a tab, taking it back to `url` first when given.
async function show(tab: chrome.tabs.Tab, url?: string) {
  await chrome.tabs.update(tab.id!, url ? { url, active: true } : { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
}

// Open a link in the tab Focus opened for it, without asking Chrome for access to browsing
// history. A tab that Focus has since blocked goes back to the link: one that its notice took
// over, or for a lesson or YouTube Studio, one on another YouTube page while `youTubeBlocked`.
export async function openResource(url: string, youTubeBlocked = false) {
  const lesson = url.startsWith(lessons);
  const toStudio = inStudio(url);
  const key: Key = lesson ? 'tutorialTab' : 'resourceTab';
  const prior = (await chrome.storage.session.get(key))[key] as Opened | undefined;
  const tab = prior?.url === url ? await chrome.tabs.get(prior.id).catch(() => undefined) : undefined;
  if (tab?.id !== undefined) {
    // Studio stays on the page it was on. Loading it again would lose an upload in progress.
    if (toStudio && tab.url && inStudio(tab.url)) return show(tab);
    const notice = !tab.url && (await focusTabs()).some((c) => c.tabId === tab.id);
    const elsewhere = !!tab.url && tab.url !== url && onYouTube(tab.url);
    if (notice || ((lesson || toStudio) && youTubeBlocked && elsewhere)) {
      // Recorded first: the tab may be this dashboard, which the load replaces. That load isn't a move.
      await remember(key, url, tab.id);
      return show(tab, url);
    }
    // Chrome shows a tab's address only on sites Focus can access.
    if (tab.url ? tab.url === url : !prior?.moved) return show(tab);
  }
  // A tab that already shows the link, such as one from before Focus or Chrome restarted. A link
  // to Studio as a whole fits any page of it.
  const pattern = lesson ? '*://www.youtube.com/watch*' : toStudio ? studio + '/*' : undefined;
  const whole = toStudio && new URL(url).pathname === '/';
  const showing = pattern
    ? (await chrome.tabs.query({ url: pattern })).find((t) => whole || t.url === url)
    : undefined;
  if (showing?.id !== undefined) {
    await remember(key, url, showing.id);
    return show(showing);
  }
  const created = await chrome.tabs.create({ url });
  if (created.id !== undefined) await remember(key, url, created.id);
}

// Forget a resource tab once it loads another page, so Return to task opens the resource again.
export function watchResources() {
  chrome.tabs.onUpdated.addListener((id, change) => {
    if (change.status !== 'loading') return;
    void chrome.storage.session.get([...keys]).then((stored) => {
      for (const key of keys) {
        const prior = stored[key] as Opened | undefined;
        if (prior?.id === id && !prior.moved && Date.now() - prior.at > OPENING)
          void chrome.storage.session.set({ [key]: { ...prior, moved: true } });
      }
    });
  });
}
