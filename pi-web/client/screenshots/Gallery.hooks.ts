'use client';
import { useEffect, useState } from 'react';
import { loadPreviewSlots } from '../../../hosted/preview-slots';
import { screenshotScope, screenshotRecordKey, type ScreenshotBatch } from '../../../src/screenshot-summary';
import type { PublicS3Connection } from '../../../src/s3-protocol';
import { batch, bridgeRequest, connections, listing, verified } from './storage';

export function useGallery() {
  const [records, setRecords] = useState<PublicS3Connection[]>([]), [connectionId, setConnection] = useState('');
  const [batches, setBatches] = useState<ScreenshotBatch[]>([]), [selected, setSelected] = useState<ScreenshotBatch>();
  const [error, setError] = useState(''), [status, setStatus] = useState('Connecting to authorized private storage…'), [token, setToken] = useState<string>();
  const [filter, setFilter] = useState({ story: '', size: '', orientation: '', theme: '', status: '' });
  const [reload, setReload] = useState(0), [page, setPage] = useState<string>(), [scope, setScope] = useState('');
  const [head, setHead] = useState(''), [imageState, setImage] = useState<{ url: string; receipt: string }>({ url: '', receipt: '' }), [imageError, setImageError] = useState(''), [active, setActive] = useState<number>();
  const [book, setBook] = useState('root');
  const connection = records.find(c => c.id === connectionId);
  useEffect(() => {
    let cancelled = false;
    void connections().then(result => { if (!cancelled) { setRecords(result.filter(c => c.allowRead)); setStatus(result.length ? 'Choose an approved destination.' : 'No readable S3 connection approved for this page. Configure extension origin/path access.'); } }).catch(e => { if (!cancelled) setError(String(e.message)); });
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    if (!connection) return;
    let cancelled = false;
    setSelected(undefined); setBatches([]); setError(''); setStatus('Resolving exact workspace/source identity…'); setToken(undefined); setActive(undefined); setHead('');
    void (async () => {
      const params = new URLSearchParams(location.search);
      const pinned = params.has('publication');
      let repository = params.get('repository') ?? '', branch = params.get('branch') ?? '';
      const storybook = pinned ? params.get('storybook') ?? '' : book;
      if (!pinned) {
        // Canonical links carry the remote nugs store and workspace, not a local
        // connection UUID. WorkspaceReader resolves authorization on this device.
        if (!params.get('workspace') || !repository) throw Error('Open a workspace screenshot-summary preview. No global/workspace fallback is used.');
        const catalog = await loadPreviewSlots(bridgeRequest, location.search);
        const identity = catalog.screenshotRepository;
        if (!identity) throw Error('Selected workspace has no unique github-ultimate repository/branch.');
        repository = identity.repository; branch = identity.branch;
        const repos = await bridgeRequest<{ sha: string }>({ operation: 'commitCi', id: catalog.navigation!.connectionId, installationId: catalog.navigation!.installationId, repository, ref: `refs/heads/${branch}` }).catch(() => undefined);
        if (!cancelled) setHead(repos?.sha ?? 'unavailable');
      }
      if (!repository || !branch) throw Error('Missing exact repository/branch identity');
      const prefix = connection.prefix + screenshotScope(repository, branch, storybook) + 'records/';
      if (!cancelled) setScope(`${repository} · ${branch} · ${storybook}`);
      let found: ScreenshotBatch[] = [];
      let next: string | undefined;
      if (pinned) {
        const key = connection.prefix + screenshotRecordKey({ repository, branch, storybook: storybook as 'root', runNumber: Number(params.get('runNumber')), attempt: Number(params.get('attempt')), source: params.get('source') ?? '', publication: params.get('publication')! });
        if (!/^\d+$/.test(params.get('runNumber') ?? '') || !/^\d+$/.test(params.get('attempt') ?? '') || !/^[a-f0-9]{40}$/.test(params.get('source') ?? '') || !/^[a-f0-9-]{36}$/.test(params.get('publication') ?? '')) throw Error('Invalid immutable link identity');
        try { found = [await batch(connection, key)]; } catch { throw Error('Historical publication missing or unavailable at this authorized destination. No latest fallback used.'); }
      } else {
        const result = await listing(connection, prefix, page);
        next = result.continuationToken;
        // Bound metadata reads even when the broker returns 100 objects.
        const entries = result.objects.slice(0, 100);
        if (result.objects.length > 100) throw Error('Storage page exceeds gallery metadata budget.');
        if (new Set(entries.map(e => e.key)).size !== entries.length) throw Error('Ambiguous publication versions; immutable history requires unique records.');
        found = await Promise.all(entries.map(async entry => {
          const value = await batch(connection, entry.key, entry.versionId);
          if (value.repository.toLowerCase() !== repository.toLowerCase() || value.branch !== branch || value.storybook !== storybook) throw Error('Cross-branch publication rejected');
          return value;
        }));
      }
      if (cancelled) return;
      setBatches(found); setSelected(found[0]); setToken(next);
      setStatus(found.length ? `${page ? 'Historical page' : 'Latest finalized publication'} loaded. Capture failures are retained; this is not a current-head build guarantee.` : 'Missing: no finalized publication in this exact scope. Failed uploads are not discoverable as success.');
      if (pinned) {
        const combo = params.get('capture')?.split(':');
        setFilter(f => ({ ...f, story: params.get('story') ?? '', ...(combo?.length === 3 ? { size: combo[0], orientation: combo[1], theme: combo[2] } : {}) }));
      }
    })().catch(e => { if (!cancelled) { setError(e.message); setStatus('Unavailable; no fallback used.'); } });
    return () => { cancelled = true; };
  }, [connection, reload, page, book]);
  useEffect(() => {
    let cancelled = false, url = '';
    setImage({ url: '', receipt: '' }); setImageError('');
    const receipt = active === undefined ? undefined : selected?.captures[active]?.image;
    if (connection && receipt) void verified(connection, receipt).then(bytes => {
      if (cancelled) return;
      url = URL.createObjectURL(new Blob([Uint8Array.from(bytes).buffer], { type: 'image/png' })); setImage({ url, receipt: `${connection.id}:${connection.revision}:${receipt.key}` });
    }).catch(e => { if (!cancelled) setImageError(e.message); });
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [connection, selected, active]);
  const image = active !== undefined && imageState.receipt === `${connection?.id}:${connection?.revision}:${selected?.captures[active]?.image?.key}` ? imageState.url : '';
  const captures = (selected?.captures ?? []).map((capture, index) => ({ ...capture, index })).filter(c => Object.entries(filter).every(([key, value]) => !value || (key === 'story' ? `${c.story} ${c.title} ${c.name}`.toLowerCase().includes(value.toLowerCase()) : c[key as keyof typeof c] === value)));
  async function download() {
    if (!connection || !selected) return;
    try { const bytes = await verified(connection, selected.markdown), url = URL.createObjectURL(new Blob([Uint8Array.from(bytes).buffer], { type: 'text/markdown' })); const anchor = document.createElement('a'); anchor.href = url; anchor.download = `screenshots-${selected.publication}.md`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); } catch (e) { setError((e as Error).message); }
  }
  async function copy(value: string) { try { await navigator.clipboard.writeText(value); setStatus('Link copied.'); } catch { setError('Clipboard unavailable. Copy the visible link directly.'); } }
  return { records, connectionId, chooseConnection: (id: string) => { setPage(undefined); setConnection(id); }, batches, selected, chooseBatch: (value: ScreenshotBatch) => { setActive(undefined); setSelected(value); }, error, status, token, next: () => setPage(token), refresh: () => { setPage(undefined); setReload(n => n + 1); }, filter, setFilter, captures, active, setActive, image, imageError, scope, head, book, chooseBook: (value: string) => { setPage(undefined); setBook(value); }, download, copy };
}
export type GalleryModel = ReturnType<typeof useGallery>;
