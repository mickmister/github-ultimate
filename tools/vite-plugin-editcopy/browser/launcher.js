const key = '__editcopyLauncher';

if (!window[key]) {
  const button = document.createElement('button');
  let disposed = false;
  let pending = null;

  button.type = 'button';
  button.textContent = 'EditCopy';
  button.dataset.ceIgnore = '';
  button.style.cssText = 'position:fixed;bottom:12px;left:12px;z-index:2147483647;padding:8px 12px;background:#1e1e2e;color:white;border:1px solid #888;border-radius:6px;cursor:pointer';
  button.title = 'Toggle temporary text edits in this frame only. Escape closes editor.';

  button.onclick = () => {
    if (disposed) return;

    if (window.__copyEditorActive) {
      window.__copyEditorDeactivate();

      return;
    }

    if (pending) return;

    const script = document.createElement('script');

    pending = script;
    // Removing a fetching script does not guarantee it will never execute.
    // The editor checks this exact load's authority before touching global state.
    script.__editcopyCanActivate = () => !disposed && pending === script && window[key] === dispose;
    // Distinct URLs prevent a recreated launcher sharing an old pending request.
    script.src = `/@editcopy-local/editor.js?load=${Date.now()}-${Math.random()}`;

    script.onload = script.onerror = () => {
      if (pending === script) pending = null;

      script.remove();
    };

    document.body.append(script);
  };

  document.body.append(button);

  function dispose() {
    if (disposed) return;

    disposed = true;

    if (pending) {
      pending.onload = pending.onerror = null;
      pending.remove();
      pending = null;
    }

    window.__copyEditorDeactivate?.();
    button.remove();

    if (window[key] === dispose) delete window[key];
  }

  window[key] = dispose;

  if (import.meta.hot) import.meta.hot.dispose(dispose);
}
