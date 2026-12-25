import { useEffect, useState } from 'react';
import type { MobileGrant } from '../src/mobile-protocol';
import type { PublicS3Connection } from '../src/s3-protocol';
import type { PublicInferenceConnection } from '../src/inference-protocol';
import { pi } from './pi';
import { nativeTelemetry, selectTelemetryStorage, telemetryReady, telemetrySettings } from './telemetry';

export function usePiConnections(grant?: MobileGrant) {
  const [storage, setStorage] = useState<PublicS3Connection[]>([]), [inference, setInference] = useState<(PublicInferenceConnection & { endpoint: string; headerNames: string[] })[]>([]);
  const [editingStorage, setEditingStorage] = useState<PublicS3Connection>();
  const [telemetry, setTelemetry] = useState(nativeTelemetry.snapshot);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [name, setName] = useState(''), [url, setURL] = useState(''), [model, setModel] = useState(''), [headers, setHeaders] = useState('{}');
  const [storageName, setStorageName] = useState(''), [endpoint, setEndpoint] = useState(''), [bucket, setBucket] = useState(''), [prefix, setPrefix] = useState(''), [region, setRegion] = useState('us-east-1');
  const [virtualAddressing, setVirtualAddressing] = useState(false);
  const [accessKeyId, setAccessKeyId] = useState(''), [secretAccessKey, setSecretAccessKey] = useState(''), [sessionToken, setSessionToken] = useState('');

  async function refresh() {
    const records = await pi.s3.handle({ operation: 'list' }) as PublicS3Connection[];

    setStorage(records); await telemetrySettings.refresh(records);
    setInference((await pi.inference.nativeDetails()).filter(item => item.provider !== 'chatgpt'));
  }

  useEffect(() => { void refresh().catch(() => setError('Unlock the device to load Pi connections.')); }, []);
  useEffect(() => {
    const unsubscribe = nativeTelemetry.subscribe(() => setTelemetry(nativeTelemetry.snapshot()));

    void telemetryReady.then(() => setTelemetry(nativeTelemetry.snapshot()));

    return unsubscribe;
  }, []);

  async function action(work: () => Promise<unknown>) {
    if (busy) return;

    setBusy(true); setError(''); pi.clear();

    try { await work(); await refresh(); }
    catch (cause) { setError(cause instanceof Error && cause.name === 'ConnectionError' ? cause.message : 'Could not update Pi connections. Check native settings and unlock the device.'); }
    finally { setBusy(false); }
  }

  const addInference = () => action(async () => {
    const values = JSON.parse(headers);

    if (!values || Array.isArray(values) || typeof values !== 'object' || Object.values(values).some(value => typeof value !== 'string')) throw Error('Use a JSON object of string headers.');

    await pi.inference.handle({ operation: 'add', name, url, model, headers: Object.entries(values).map(([name, value]) => ({ name, value })) });
    setName(''); setURL(''); setModel(''); setHeaders('{}');
  });
  const addStorage = () => action(async () => {
    const fields = { name: storageName, endpoint, bucket, prefix, region, addressing: virtualAddressing ? 'virtual' : 'path', sessionToken: sessionToken || undefined, allowRead: editingStorage?.allowRead ?? true, allowUpload: editingStorage?.allowUpload ?? true, allowOverwrite: editingStorage?.allowOverwrite ?? false };

    await pi.s3.handle(editingStorage ? { ...fields, operation: 'update', id: editingStorage.id, accessKeyId: accessKeyId || undefined, secretAccessKey: secretAccessKey || undefined } : { ...fields, operation: 'add', accessKeyId, secretAccessKey });
    cancelStorageEdit();
  });

  function editStorage(item: PublicS3Connection) {
    setEditingStorage(item); setStorageName(item.name); setEndpoint(item.endpoint); setBucket(item.bucket); setPrefix(item.prefix); setRegion(item.region); setVirtualAddressing(item.addressing === 'virtual');
    setAccessKeyId(''); setSecretAccessKey(''); setSessionToken('');
  }

  function cancelStorageEdit() {
    setEditingStorage(undefined); setStorageName(''); setEndpoint(''); setBucket(''); setPrefix(''); setRegion('us-east-1'); setVirtualAddressing(false);
    setAccessKeyId(''); setSecretAccessKey(''); setSessionToken('');
  }

  const permission = (kind: 's3' | 'inference', id: string, operation: 'grantOrigin' | 'revokeOrigin') => action(() => { if (!grant) throw Error('Set a deployment first.');

    return pi[kind].handle({ operation, id, ...grant }); });
  const remove = (kind: 's3' | 'inference', id: string) => action(() => pi[kind].handle({ operation: 'remove', id }));

  async function diagnosticsStorage(connection?: PublicS3Connection) {
    setBusy(true); setError('');

    try { await selectTelemetryStorage(connection); }
    catch { setError('Could not save the mobile diagnostics destination.'); }
    finally { setBusy(false); }
  }

  const setDiagnosticsEnabled = (enabled: boolean) => action(() => telemetrySettings.update({ enabled }));

  return { storage, inference, busy, error, name, url, model, headers, storageName, endpoint, bucket, prefix, region, accessKeyId, secretAccessKey, sessionToken, setDiagnosticsEnabled,
    telemetry, diagnosticsStorage, flushDiagnostics: () => nativeTelemetry.flush(), editingStorage, editStorage, cancelStorageEdit, virtualAddressing, setVirtualAddressing, setName, setURL, setModel, setHeaders, setStorageName, setEndpoint, setBucket, setPrefix, setRegion, setAccessKeyId, setSecretAccessKey, setSessionToken, addInference, addStorage, permission, remove };
}

export type PiConnectionsModel = ReturnType<typeof usePiConnections>;
