chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'editcopy-frame', title: 'EditCopy: edit this frame…', contexts: ['page', 'frame', 'selection', 'link', 'editable'] });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== 'editcopy-frame' || !Number.isInteger(tab?.id)) return;

  const url = info.frameUrl || info.pageUrl;

  try {
    if (!['http:', 'https:'].includes(new URL(url).protocol)) return;
  } catch { return; }

  const selection = { tabId: tab.id, frameId: info.frameId ?? 0, url };

  chrome.tabs.create({ url: chrome.runtime.getURL('permission.html') + '#' + encodeURIComponent(JSON.stringify(selection)) });
});
