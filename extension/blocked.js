// YouTube and YouTube Studio have notices of their own, as a task can open them.
if (window === window.top) {
  const site = ['?youtube', '?studio'].includes(location.search) ? location.search.slice(1) : 'blocked';
  location.replace(chrome.runtime.getURL('index.html') + '#' + site);
}
