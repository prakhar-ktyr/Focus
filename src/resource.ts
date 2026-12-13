export async function openResource(url: string) {
  // Reuse the tab we opened without asking Chrome for access to browsing history.
  const resourceKey = url.startsWith('https://www.youtube.com/watch?') ? 'tutorialTab' : 'resourceTab';
  const resource = (await chrome.storage.session.get(resourceKey))[resourceKey];
  const prior = resource as { url: string; id: number } | undefined;
  if (prior?.url === url) {
    try {
      const tab = await chrome.tabs.update(prior.id, { active: true });
      if (tab && (!tab.url || tab.url === url)) {
        await chrome.windows.update(tab.windowId, { focused: true });
        return;
      }
    } catch {
      /* Tab closed. Open the resource again. */
    }
  }
  const tab = await chrome.tabs.create({ url });
  await chrome.storage.session.set({ [resourceKey]: { url, id: tab.id } });
}
