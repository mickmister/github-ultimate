import type { DiagnosticsModel } from './Diagnostics.hooks';

export function Diagnostics({ model: m }: { model: DiagnosticsModel }) {
  return <section aria-label="Client diagnostics"><h3>Client diagnostics</h3>
    <p>Startup and operation timings are collected automatically in page memory. Reloading clears them.</p>
    <p>{m.stats.buffered} buffered · {m.stats.active} active · {m.stats.dropped} dropped</p>
    <div className="chat-controls"><button disabled={!m.canUpload || m.uploading} onClick={() => void m.upload()}>{m.uploading ? 'Uploading diagnostics…' : 'Upload diagnostics to S3'}</button><button disabled={m.uploading} onClick={m.clear}>Clear diagnostics</button></div>
    {!m.canUpload && <p>Select readable, append-only S3 storage in Connections.</p>}
    {m.message && <p aria-live="polite">{m.message}</p>}
    {m.url && <><label>S3 diagnostics URL<input aria-label="S3 diagnostics URL" readOnly value={m.url} /></label><button onClick={() => void m.copy()}>Copy S3 URL</button><p>Private object; an agent needs authorized access to this S3 endpoint. The URL has no embedded credentials or expiry. Bucket retention still applies.</p></>}
  </section>;
}
