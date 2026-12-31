import { useLayoutEffect, useRef, useState } from 'react';
import type { ReviewPreview } from './links';
import { inlinePreviewURL } from './inline-preview-policy';
import { startInlineEditor } from './inline-preview-editor';

const modes = ['Fluid', 'Desktop', 'Mobile', 'Compare'] as const;
const desktop = { width: 1440, height: 900 };
const phone = { width: 390, height: 844 };
const gap = 24;

function Viewport({ preview, size, secondary = false, lifecycle }: {
  preview: ReviewPreview; size?: typeof desktop; secondary?: boolean; lifecycle: string;
}) {
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  const stop = useRef<(() => void) | undefined>(undefined);
  const eligible = inlinePreviewURL(preview.url, window.location.href);
  const label = secondary || size === phone ? 'Mobile' : size ? 'Desktop' : 'Live';

  function stopEditing() { stop.current?.(); stop.current = undefined; }

  useLayoutEffect(() => {
    setNotice('');

    return stopEditing;
  }, [preview.url, lifecycle]);

  function toggle() {
    if (editing) { stopEditing();

 return; }

    const dispose = frame.current && startInlineEditor(frame.current, preview.url, () => { setEditing(false); stop.current = undefined; });

    if (!dispose) { setNotice('Editing unavailable. The loaded HTML must match this same-origin preview; sandbox or page policy may block it.');

 return; }

    stop.current = dispose;
    setNotice('');
    setEditing(true);
  }

  return <div className="preview-window" style={size && { width: size.width }}>
    {size && <span>{label} · {size.width} × {size.height}</span>}
    {eligible && <div className="preview-edit-tools">
      <button type="button" aria-label={`${editing ? 'Stop editing' : 'Edit copy'} — ${label} preview`} aria-pressed={editing} onClick={toggle}>{editing ? 'Stop editing' : 'Edit copy'}</button>
      {notice && <span role="status">{notice}</span>}
    </div>}
    {failed ? <p role="alert">Preview unavailable. Open it externally.</p> : <iframe ref={frame}
      title={`${secondary ? 'Mobile preview' : 'Live preview'}: ${preview.label}`}
      src={preview.url} style={size} sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
      referrerPolicy="no-referrer" onLoad={stopEditing} onError={() => { stopEditing(); setFailed(true); }} />}
  </div>;
}

export function PreviewFrame({ preview, onWiden, onNativeOpen, focused = false }: { preview: ReviewPreview; onWiden?: () => void; onNativeOpen?: () => void; focused?: boolean }) {
  const [mode, setMode] = useState<typeof modes[number]>('Fluid');
  const stage = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  const primary = mode === 'Fluid' ? undefined : mode === 'Mobile' ? phone : desktop;
  const compare = mode === 'Compare';
  const width = primary ? primary.width + (compare ? gap + phone.width : 0) : 0;
  const scale = width && available ? Math.min(1, available / width) : 1;

  useLayoutEffect(() => {
    // Use local CSS pixels. The canvas already scales the whole card on zoom.
    const observer = new ResizeObserver(([entry]) => setAvailable(entry.contentRect.width));

    observer.observe(stage.current!);

    return () => observer.disconnect();
  }, []);

  return <section className="review-preview">
    {onNativeOpen && <button type="button" onClick={onNativeOpen}>Open dedicated preview editor…</button>}
    <div className="preview-tools">
      <div role="group" aria-label="Preview size">
        {modes.map(option => <button key={option} type="button" aria-pressed={mode === option} onClick={() => setMode(option)}>{option}</button>)}
        {onWiden && available < desktop.width + phone.width + gap && <button type="button" onClick={onWiden} title="Widen card to fit both previews">↔ Widen</button>}
      </div>
      <a href={preview.url} target="_blank" rel="noopener noreferrer" aria-label="Open preview externally" title="Open preview externally">↗</a>
    </div>
    <div ref={stage} className="preview-stage">
      <div className="preview-strip" style={primary && { width, gap, transform: `scale(${scale})` }}>
        <Viewport preview={preview} size={primary} lifecycle={`${mode}:${focused}`} />
        {compare && <Viewport preview={preview} size={phone} secondary lifecycle={`${mode}:${focused}`} />}
      </div>
      {primary && <div style={{ height: (primary.height + 36) * scale }} />}
    </div>
    <details><summary>Preview source and access</summary><p className="review-url">{preview.url}</p><p>Linked from: {preview.sources.join(', ')}</p></details>
  </section>;
}
