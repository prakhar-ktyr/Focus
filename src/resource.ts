// The tab Focus opened for a resource or a lesson, and whether it has since loaded another page.
type Opened = { url: string; id: number; at: number; moved?: boolean };
const keys = ['resourceTab', 'tutorialTab'] as const;
// The page Focus opens starts loading at once. A later load is another page or a reload.
const OPENING = 3000;

export async function openResource(url: string) {
  // Reuse the tab we opened without asking Chrome for access to browsing history.
  const key = url.startsWith('https://www.youtube.com/watch?') ? 'tutorialTab' : 'resourceTab';
  const prior = (await chrome.storage.session.get(key))[key] as Opened | undefined;
  if (prior?.url === url) {
    const tab = await chrome.tabs.get(prior.id).catch(() => undefined);
    // Chrome shows a tab's address only on sites Focus can access.
    if (tab?.id !== undefined && (tab.url ? tab.url === url : !prior.moved)) {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
      return;
    }
  }
  const tab = await chrome.tabs.create({ url });
  await chrome.storage.session.set({ [key]: { url, id: tab.id, at: Date.now() } satisfies Partial<Opened> });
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
