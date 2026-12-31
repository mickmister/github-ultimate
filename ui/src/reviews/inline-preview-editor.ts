import editor from '../../.generated/editcopy-source.js';
import { inlinePreviewURL } from './inline-preview-policy';

type EditorWindow = Window & { __copyEditorActive?: boolean; __copyEditorDeactivate?: () => void };
type HistoryMethod = 'pushState' | 'replaceState';

/** Own only the instance we create in this exact live Document. No bridge,
 * bootstrap, navigation, source fetch, or authority transferred to a new page. */
export function startInlineEditor(frame: HTMLIFrameElement, raw: string, stopped: () => void): (() => void) | undefined {
  const url = inlinePreviewURL(raw, window.location.href);

  if (!url) return;

  let rollback: (() => void) | undefined;

  try {
    const win = frame.contentWindow as EditorWindow | null;
    const doc = frame.contentDocument;

    if (!win || !doc || doc.contentType !== 'text/html' || win.location.href !== url || doc.defaultView !== win || win.__copyEditorActive || win.__copyEditorDeactivate) return;

    let disposed = false;
    let committed = false;
    let deactivate: (() => void) | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    const root = doc.documentElement;
    const cleanup: (() => void)[] = [];

    const stop = () => {
      if (disposed) return;

      disposed = true;
      clearInterval(timer);

      // Each resource is independent: a page making one property inaccessible
      // must not prevent disposal of the remaining resources or our editor.
      for (const remove of cleanup.reverse()) {
        try { remove(); } catch { /* Page-owned property may have changed. */ }
      }

      try {
        if (deactivate && win.__copyEditorDeactivate === deactivate) deactivate();
      } catch { /* A replacement cross-origin page owns no editor of ours. */ }

      if (committed) stopped();
    };

    rollback = stop;

    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); stop(); }
    };

    const check = () => {
      try {
        if (frame.contentDocument !== doc || doc.documentElement !== root || win.location.href !== url || !win.__copyEditorActive || win.__copyEditorDeactivate !== deactivate) stop();
      } catch { stop(); }
    };

    const script = doc.createElement('script');

    script.textContent = editor;

    try { (doc.head || doc.documentElement).append(script); } finally {
      // Capture ownership even if append executes the asset and then throws.
      deactivate = (win as EditorWindow).__copyEditorDeactivate;
      script.remove();
    }

    if (!win.__copyEditorActive || !deactivate) { stop();

 return; }

    for (const method of ['pushState', 'replaceState'] as const satisfies readonly HistoryMethod[]) {
      const history = win.history;
      const original = history[method];
      const descriptor = Object.getOwnPropertyDescriptor(history, method);

      const wrapper: typeof original = function(...args) { original.apply(history, args); check(); };

      // Record before assignment: setters can install and then throw.
      cleanup.push(() => {
        if (history[method] !== wrapper) return;

        if (descriptor) Object.defineProperty(history, method, descriptor);
        else delete (history as Partial<History>)[method];
      });
      history[method] = wrapper;

      if (history[method] !== wrapper) throw Error('History lifecycle unavailable');
    }

    const listen = (target: EventTarget, name: string, listener: EventListener, capture = false) => {
      cleanup.push(() => target.removeEventListener(name, listener, capture));
      target.addEventListener(name, listener, capture);
    };

    listen(win, 'pagehide', stop);
    listen(win, 'popstate', check);
    listen(win, 'hashchange', check);
    listen(doc, 'keydown', escape as EventListener, true);
    listen(window, 'keydown', escape as EventListener, true);
    timer = setInterval(check, 100);
    check();

    if (disposed) return;

    committed = true;

    return stop;
  } catch { rollback?.();

 return; }
}
