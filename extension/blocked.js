// YouTube Studio has a notice of its own, which says how to open it.
if (window === window.top)
  location.replace(
    chrome.runtime.getURL('index.html') + (location.search === '?studio' ? '#studio' : '#blocked'),
  );
