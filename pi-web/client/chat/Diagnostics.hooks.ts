'use client';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { clientTelemetry, type ClientTelemetry } from '../../../src/client-telemetry';
import type { PublicS3Connection } from '../../../src/s3-protocol';
import { runtime } from './runtime';
import { copyText } from '@/lib/clipboard';
import type { PiTelemetryData } from '../../../src/pi-telemetry-protocol';

const empty = { buffered: 0, active: 0, dropped: 0 };
const emptySnapshot = () => empty;
const emptySubscribe = () => () => {};
export function useDiagnostics(storage?: PublicS3Connection) {
  const [recorder, setRecorder] = useState<ClientTelemetry>();
  const [uploading, setUploading] = useState(false), [url, setURL] = useState(''), [message, setMessage] = useState('');
  const pending = useRef(false);
  const retry = useRef<{ pageId: string; data: PiTelemetryData } | undefined>(undefined);
  useEffect(() => { const telemetry = clientTelemetry(); telemetry.ready(); setRecorder(telemetry); }, []);
  const stats = useSyncExternalStore(recorder?.subscribe ?? emptySubscribe, recorder?.snapshot ?? emptySnapshot, emptySnapshot);
  async function upload() {
    if (pending.current || !recorder || !storage) return;
    pending.current = true; setUploading(true); setURL(''); setMessage('');
    const snapshot = retry.current ?? { pageId: recorder.pageId, data: recorder.data() };
    try {
      const api = await runtime();
      if (!api.uploadClientDiagnostics) throw Error('Update Pi Web and the extension/native host to upload client diagnostics.');
      const receipt = await api.uploadClientDiagnostics(storage, snapshot.pageId, snapshot.data);
      retry.current = undefined;
      setURL(receipt.url); setMessage('Uploaded to S3.');
    } catch { retry.current = snapshot; setMessage('Diagnostics were not uploaded. The snapshot is retained; check host version and S3 access, then retry.'); }
    finally { pending.current = false; setUploading(false); }
  }
  async function copy() {
    try { await copyText(url); setMessage('S3 URL copied.'); }
    catch { setMessage('Copy failed. Select and copy the S3 URL below.'); }
  }
  function clear() { if (pending.current) return; retry.current = undefined; recorder?.clear(); setURL(''); setMessage('Diagnostics cleared. Collection continues.'); }
  return { stats, uploading, url, message, upload, copy, clear, canUpload: Boolean(recorder && storage?.allowRead && storage.allowUpload && !storage.allowOverwrite) };
}
export type DiagnosticsModel = ReturnType<typeof useDiagnostics>;
