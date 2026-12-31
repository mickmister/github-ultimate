import { useLayoutEffect, useRef, useState } from 'react';
import type { ReviewPreview } from './links';

const modes = ['Fluid', 'Desktop', 'Mobile', 'Compare'] as const;
const desktop = { width: 1440, height: 900 };
const phone = { width: 390, height: 844 };
const gap = 24;

function Viewport({ preview, size, secondary = false }: {
  preview: ReviewPreview; size?: typeof desktop; secondary?: boolean;
}) {
  const [failed, setFailed] = useState(false);

  return <div className="preview-window" style={size && { width: size.width }}>
    {size && <span>{size === phone ? 'Mobile' : 'Desktop'} · {size.width} × {size.height}</span>}
    {failed ? <p role="alert">Preview unavailable. Open it externally.</p> : <iframe
      title={`${secondary ? 'Mobile preview' : 'Live preview'}: ${preview.label}`}
      src={preview.url} style={size} sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
      referrerPolicy="no-referrer" onError={() => setFailed(true)} />}
  </div>;
}

export function PreviewFrame({ preview, onWiden, onNativeOpen }: { preview: ReviewPreview; onWiden?: () => void; onNativeOpen?: () => void }) {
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
        <Viewport preview={preview} size={primary} />
        {compare && <Viewport preview={preview} size={phone} secondary />}
      </div>
      {primary && <div style={{ height: (primary.height + 36) * scale }} />}
    </div>
    <details><summary>Preview source and access</summary><p className="review-url">{preview.url}</p><p>Linked from: {preview.sources.join(', ')}</p></details>
  </section>;
}
