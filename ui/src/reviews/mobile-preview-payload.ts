/** Pure JavaScript strings, executed in the preview's top-level document only.
 * No framework, asset fetch, app actions, credentials or content transport. */
export function documentPayload(url: string, session: string) {
  return `(() => {
    if (window.top !== window || location.href !== ${JSON.stringify(url)}) return;
    const key = '__editcopyMobileDocument';
    if (window[key]) return;
    const id = crypto.randomUUID();
    const owner = { session: ${JSON.stringify(session)}, id, document, disposed: false };
    const dispose = () => {
      if (owner.disposed) return;
      owner.disposed = true;
      clearInterval(timer);
      window.removeEventListener('pagehide', dispose);
      window.removeEventListener('popstate', check);
      window.removeEventListener('hashchange', check);
      for (const [method, original, wrapper] of historyMethods) {
        if (history[method] === wrapper) history[method] = original;
      }
      if (window[key] === owner) {
        window.__copyEditorDeactivate?.();
        delete window[key];
      }
    };
    const check = () => { if (location.href !== ${JSON.stringify(url)} || document !== owner.document) dispose(); };
    const historyMethods = ['pushState', 'replaceState'].map(method => {
      const original = history[method];
      const wrapper = function(...args) { const result = original.apply(this, args); check(); return result; };
      history[method] = wrapper;
      return [method, original, wrapper];
    });
    const timer = setInterval(check, 100);
    owner.dispose = dispose;
    window[key] = owner;
    window.addEventListener('pagehide', dispose, { once: true });
    window.addEventListener('popstate', check);
    window.addEventListener('hashchange', check);

  })(); true;`;
}

export function probePayload(url: string, session: string, request: string) {
  return `(() => {
    const owner = window.__editcopyMobileDocument;
    if (window.top !== window || location.href !== ${JSON.stringify(url)} || !owner || owner.disposed || owner.document !== document || owner.session !== ${JSON.stringify(session)}) return;
    window.ReactNativeWebView?.postMessage(JSON.stringify({ type: 'editcopy-document', session: owner.session, request: ${JSON.stringify(request)}, document: owner.id }));
  })(); true;`;
}

export function activationPayload(editor: string, url: string, session: string, documentId: string) {
  return `(() => {
    const owner = window.__editcopyMobileDocument;
    if (window.top !== window || location.href !== ${JSON.stringify(url)} || !owner || owner.disposed || owner.document !== document || owner.session !== ${JSON.stringify(session)} || owner.id !== ${JSON.stringify(documentId)}) return;
    if (!window.__copyEditorActive) { ${editor}\n }
  })(); true;`;
}

export const cleanupPayload = 'window.__editcopyMobileDocument?.dispose(); true;';
