/** Paired browser lifecycle, including bfcache restores without visibility events. */
export function onBackground(suspend: () => void, resume: () => void = () => {},
  doc: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'> = document,
  win: Pick<Window, 'addEventListener' | 'removeEventListener'> = window) {
  let suspended = false, pageHidden = false;

  const update = () => {
    const next = pageHidden || doc.visibilityState === 'hidden';

    if (next === suspended) return;

    suspended = next;

    if (next) suspend(); else resume();
  };

  const hide = () => { pageHidden = true; update(); };

  const show = () => { pageHidden = false; update(); };

  win.addEventListener('pagehide', hide);
  win.addEventListener('pageshow', show);
  doc.addEventListener('visibilitychange', update);
  update();

  return () => {
    win.removeEventListener('pagehide', hide);
    win.removeEventListener('pageshow', show);
    doc.removeEventListener('visibilitychange', update);
  };
}
