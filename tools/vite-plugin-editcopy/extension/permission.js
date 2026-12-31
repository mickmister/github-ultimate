const status = document.querySelector('#status');
const activate = document.querySelector('#activate');
const revoke = document.querySelector('#revoke');
let selected;
let originPattern;

try {
  selected = JSON.parse(decodeURIComponent(location.hash.slice(1)));
  const url = new URL(selected.url);

  if (!['http:', 'https:'].includes(url.protocol) || !Number.isInteger(selected.tabId) || !Number.isInteger(selected.frameId) || selected.frameId < 0) throw new Error('Invalid frame');

  // Chrome host permissions cannot be restricted to a port or path.
  originPattern = `${url.protocol}//${url.hostname}/*`;
  document.querySelector('#selection').textContent = `Site permission: ${originPattern}\nFrame: ${selected.frameId}\nSelected page: ${url.origin}${url.pathname}`;
} catch {
  activate.disabled = revoke.disabled = true;
  status.textContent = 'Invalid selection. Right-click the intended frame again.';
}

activate.addEventListener('click', async () => {
  try {
    // Must remain directly within this explicit user gesture.
    const granted = await chrome.permissions.request({ origins: [originPattern] });

    if (!granted) {
      status.textContent = 'Permission denied. Nothing injected.';

      return;
    }

    const target = { tabId: selected.tabId, frameIds: [selected.frameId] };
    const result = await chrome.scripting.executeScript({ target, func: () => location.href });

    if (result.length !== 1 || result[0].result !== selected.url) throw new Error('Selected frame navigated. Right-click it again.');

    if (!result[0].documentId) throw new Error('Chrome 106+ is required for document-bound activation.');

    await chrome.scripting.executeScript({ target: { tabId: selected.tabId, documentIds: [result[0].documentId] }, files: ['editor.js'] });
    status.textContent = 'Toggled editor in selected frame only. Return to the preview.';
  } catch (error) {
    status.textContent = `No activation: ${error.message}`;
  }
});

revoke.addEventListener('click', async () => {
  await chrome.permissions.remove({ origins: [originPattern] });
  status.textContent = 'Site access revoked. An already-active editor can still be stopped with Escape or Stop; reload also clears it.';
});
