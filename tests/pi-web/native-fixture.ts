import type { Page } from '@playwright/test';
import { MobileFixtureBroker } from '../../src/mobile-protocol';
import { MobilePi } from '../../src/mobile-pi';
import { S3Connections, type S3ConnectionRecord } from '../../src/s3-connections';
import { InferenceConnections, type InferenceRecord } from '../../src/inference-connections';
import { mobileS3Sign } from '../../src/mobile-s3-sign';
import type { MobileGitHub } from '../../src/mobile-github';
import { previewFixture } from './preview-fixture';
import { BrowserChat, ChatStorage } from '../../hosted/pi-chat';
import type { PiBridge } from '../../hosted/pi-transport';
import type { WorkflowDelivery } from '../../src/workflow-interface';
import { AsyncPageKVStore, PageKVService, type PageKVRequest } from '../../src/page-kv';
import { createHash } from 'node:crypto';
import { parquetReadObjects } from 'hyparquet';

export function remoteFixture(streamPause?: () => Promise<void>, toolCode?: string, thinking?: string, directTool?: { name: string; arguments: Record<string, unknown> }) {
  const objects = new Map<string, { text: string; version: string; bytes?: Uint8Array<ArrayBuffer> }>();
  const checkpoints = () => [...objects].filter(([key]) => key.includes('/pi-sessions/')).map(([, object]) => JSON.parse(object.text));
  const requests: { messages: { role: string; content: string }[]; reasoning_effort?: string }[] = [];
  let failSaves = false, failTelemetry = false;
  let savePause: (() => Promise<void>) | undefined;
  let telemetryPause: (() => Promise<void>) | undefined;
  let agentTelemetryPause: (() => Promise<void>) | undefined;

  const fetcher: typeof fetch = async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);

    if (url.hostname === 'inference.example') {
      if (request.headers.get('Authorization') !== 'Bearer private-fixture-secret') throw Error('Missing private inference header');

      const body = await request.json();

      requests.push(body);
      const content = `Real Pi reply ${requests.length}: Café 🌴`;

      if (body.stream) return new Response(new ReadableStream({ async start(controller) {
        const emit = (delta: unknown, finish_reason: string | null = null) => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`));

        if ((toolCode !== undefined || directTool) && body.messages.at(-1).role !== 'tool') {
          emit({ tool_calls: [{ index: 0, id: requests.length === 1 ? 'call-render' : `call-render-${requests.length}`, type: 'function', function: { name: directTool?.name ?? 'codemode', arguments: '' } }] });
          await streamPause?.();
          emit({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify(directTool?.arguments ?? { code: toolCode }) } }] });
          emit({}, 'tool_calls'); controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n')); controller.close();

            return;
        }

        if (thinking) emit({ reasoning_content: thinking });

        emit({ content: `Real Pi reply ${requests.length}: `, reasoning_content: null, tool_calls: null });
        await streamPause?.();
        emit({ content: 'Café 🌴' }); emit({}, 'stop');
        controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n')); controller.close();
      } }), { headers: { 'content-type': 'text/event-stream' } });

      return Response.json({ choices: [{ finish_reason: 'stop', message: { content, reasoning_content: null, tool_calls: null } }] });
    }

    const r2 = url.hostname === 'fixture.r2.cloudflarestorage.com';

    if (url.hostname !== 's3.us-west-004.backblazeb2.com' && !r2 || !request.headers.get('Authorization')?.startsWith('AWS4-HMAC-SHA256 ')) throw Error('Unexpected unsigned request');

    if (r2 && (url.searchParams.has('versions') || url.searchParams.has('versionId'))) return new Response('R2 version operations are not implemented', { status: 501 });

    const key = decodeURIComponent(url.pathname.slice('/chats/'.length));

    if (request.method === 'PUT') {
      if (key.includes('/pi-sessions/')) await savePause?.();

      if (key.includes('/telemetry/pi-client/')) await telemetryPause?.();

      if (key.includes('/telemetry/pi-agent/')) await agentTelemetryPause?.();

      if (failTelemetry && key.includes('/telemetry/')) return new Response('', { status: 503 });

      if (failSaves) return new Response('', { status: 503 });

      if (request.headers.has('If-None-Match') && !r2) return new Response('', { status: 501 });

      const version = crypto.randomUUID(), bytes = new Uint8Array(await request.arrayBuffer());

      objects.set(key, { text: new TextDecoder().decode(bytes), version, ...(key.endsWith('.parquet') ? { bytes } : {}) });

      return new Response('', { headers: { 'x-amz-version-id': version } });
    }

    if (url.searchParams.has('versions')) {
      const prefix = url.searchParams.get('prefix') ?? '';

      return new Response(`<ListVersionsResult><IsTruncated>false</IsTruncated>${[...objects].filter(([key]) => key.startsWith(prefix)).map(([key, object]) => `<Version><Key>${key}</Key><VersionId>${object.version}</VersionId><Size>${Buffer.byteLength(object.text)}</Size></Version>`).join('')}</ListVersionsResult>`);
    }

    if (url.searchParams.get('list-type') === '2') {
      const prefix = url.searchParams.get('prefix') ?? '';

      return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${[...objects].filter(([key]) => key.startsWith(prefix)).map(([key, object]) => `<Contents><Key>${key}</Key><Size>${Buffer.byteLength(object.text)}</Size></Contents>`).join('')}</ListBucketResult>`);
    }

    const object = objects.get(key);

    if (!object || url.searchParams.has('versionId') && url.searchParams.get('versionId') !== object.version) return new Response('', { status: 404 });

    return new Response(object.bytes ?? object.text, { headers: { 'x-amz-version-id': object.version } });
  };

  return { objects, requests, fetcher, checkpoints,
    async traceSpans() {
      const object = [...objects].find(([key]) => key.includes('/telemetry/pi-agent/'))?.[1];

      if (!object?.bytes) throw Error('No Parquet trace was exported.');

      const rows = await parquetReadObjects({ file: object.bytes.buffer });

      return rows.map(row => ({ name: row.name, traceId: row.trace_id, spanId: row.span_id, parentSpanId: row.parent_span_id, startTimeUnixNano: String(row.start_time_ns), endTimeUnixNano: String(row.end_time_ns), status: { code: Number(row.status_code) }, attributes: JSON.parse(String(row.attributes_json)) }));
    }, setAgentTelemetryPause(value?: () => Promise<void>) { agentTelemetryPause = value; }, setTelemetryPause(value?: () => Promise<void>) { telemetryPause = value; }, setSavePause(value?: () => Promise<void>) { savePause = value; }, setFailSaves(value: boolean) { failSaves = value; }, setFailTelemetry(value: boolean) { failTelemetry = value; } };
}

export async function nativeFixture(page: Page, source: string, remote: ReturnType<typeof remoteFixture>, github?: MobileGitHub, location?: { endpoint: string; region: string }, capabilities?: { imageInput: boolean; transport: 'http-stream-v1' }, boardProfile?: boolean) {
  const previews = previewFixture(source);
  const url = new URL(source);

  url.searchParams.set('repository', previews.navigation.repository); url.searchParams.set('workspace', previews.workspace);
  const origin = new URL(source).origin, subpath = new URL(source).pathname;
  const storage: S3ConnectionRecord = { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'Shared chats', endpoint: 'https://s3.us-west-004.backblazeb2.com/', bucket: 'chats', prefix: 'workspace/', region: 'us-west-004', addressing: 'path', accessKeyId: 'private-key', secretAccessKey: 'private-s3-secret', allowRead: true, allowUpload: true, allowOverwrite: false, hostedGrants: [{ origin, subpath }], ...location };
  const inference: InferenceRecord = { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'Pi model', model: 'fixture-model', url: 'https://inference.example/chat', headers: [{ name: 'Authorization', value: 'Bearer private-fixture-secret' }], hostedGrants: [{ origin, subpath }], ...capabilities };
  const store = <T extends { id: string }>(record: T) => ({ async all() { return [record]; }, async get(id: string) { return id === record.id ? record : undefined; }, async put() {}, async remove() {} });
  const boardStorage = boardProfile ? { ...storage, id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'Board overwrite', allowOverwrite: true } : undefined;
  const storageStore = { ...store(storage), async all() { return boardStorage ? [storage, boardStorage] : [storage]; }, async get(id: string) { return [storage, boardStorage].find(value => value?.id === id); } };
  const pi = new MobilePi(new S3Connections(storageStore, remote.fetcher, undefined, undefined, undefined, mobileS3Sign), new InferenceConnections(store(inference), remote.fetcher));
  const preferences = new Map<string, string>();
  const kv = new AsyncPageKVStore({ getItem: async key => preferences.get(key) ?? null, setItem: async (key, value) => { preferences.set(key, value); } });
  const settings = new PageKVService(kv, () => true);

  await page.exposeFunction('fixturePageStorage', (request: PageKVRequest) => settings.request(source, request));
  const broker = new MobileFixtureBroker(undefined, github ?? previews.host, undefined, pi);
  let document: { documentId: string; documentURL: string; isMainFrame: boolean } = { documentId: crypto.randomUUID(), documentURL: source, isMainFrame: true };

  broker.activate(document);
  await page.exposeFunction('fixtureNativeRequest', async (documentId: string, raw: string) => {
    if (documentId !== document.documentId) { document = { ...document, documentId }; broker.activate(document); }

    return JSON.stringify(await broker.handleAsync(document, raw));
  });
  await page.addInitScript(() => {
    const documentId = crypto.randomUUID();

    window.githubUltimateStorageAdapter = { protocolVersion: 1, backend: 'browser', request: request => (window as unknown as { fixturePageStorage(request: unknown): Promise<import('../../src/page-kv').PageKVSnapshot> }).fixturePageStorage(request) };
    Object.assign(window, { alohakNative: { protocolVersion: 1, documentId, postMessage(raw: string) {
      void (window as unknown as { fixtureNativeRequest(documentId: string, raw: string): Promise<string> }).fixtureNativeRequest(documentId, raw).then(detail => window.dispatchEvent(new CustomEvent('alohak-native-message', { detail })));
    } } });
  });
  const bridge: PiBridge = (request) => pi.hosted(source, request, () => true) as never;

  return { storage, boardStorage, inference, url: url.href, previews,
    seedRun(workspace = previews.workspace, run = 123) {
      const binding = { schemaVersion: 2, workspace, workspace_ref: `ws-${createHash('sha256').update(workspace).digest('hex').slice(0, 32)}`, thread: 'conversation', process: `feature-${run}` };
      const reference = `development/${createHash('sha256').update(JSON.stringify(binding)).digest('hex')}`, executionId = `${run}-1`;
      const root = `${storage.prefix}qrspi-hosted/`, save = (key: string, value: unknown) => remote.objects.set(root + key, { text: JSON.stringify(value), version: crypto.randomUUID() });
      const changes = { repository: 'owner/repo', base: 'c'.repeat(40), candidate: 'b'.repeat(40), fileCount: 1, additions: 2, deletions: 1, commitCount: 1, files: [{ path: 'src/example.ts', status: 'M', binary: false, additions: 2, deletions: 1 }], patch: 'diff --git a/src/example.ts b/src/example.ts\n-old\n+new\n+retained' };
      const row = { schemaVersion: 1, binding, executionId, reference, repository: 'owner/storage', createdAt: new Date().toISOString(), task: `Improve ${workspace}`, changes, progress: { status: 'accepted', cycle: 1, candidate: changes.candidate }, result: { analysis: 'complete', delivery: { status: 'delivered' } } };

      save(`run-index/${binding.workspace_ref}/${executionId}.json`, row);
      save(`${reference}/identity.json`, { binding, executionId, request: { task: row.task, acceptanceCriteria: ['Preserve the exact candidate'], maxCycles: 4 } });
      save(`${reference}/progress.json`, { ...row.progress, binding, executionId });
      save(`${reference}/cycles/1/changes.json`, changes);

      return row;
    },
    async seedWorkflow(execution: WorkflowDelivery & { storageRepository?: string }) {
      const store = new ChatStorage(bridge, storage), chat = new BrowserChat(store, inference, bridge, undefined, { repository: previews.navigation.repository, workspace: previews.workspace });

      await chat.send('Launch the requested feature workflow'); await chat.retrySave();
      const checkpoint = await store.read(chat.snapshot().sessionId!, chat.snapshot().reference!);

      await store.save({ ...checkpoint, parent: chat.snapshot().reference!, created_at: new Date().toISOString(), workflow_executions: [execution] });

      return chat.snapshot().sessionId!;
    },
    async seedLegacy(text: string) { const chat = new BrowserChat(new ChatStorage(bridge, storage), inference, bridge);

      await chat.send(text); await chat.retrySave();

      return chat; },
    async seedCopied(text: string, pending = false) {
      const old = { ...storage, endpoint: 'https://s3.us-west-004.backblazeb2.com/', region: 'us-west-004' };
      const oldPi = new MobilePi(new S3Connections(store(old), remote.fetcher, undefined, undefined, undefined, mobileS3Sign), new InferenceConnections(store(inference), remote.fetcher));
      const send: PiBridge = request => oldPi.hosted(source, request, () => true) as never;
      const copiedStore = new ChatStorage(send, old), chat = new BrowserChat(copiedStore, inference, send, undefined, { repository: previews.navigation.repository, workspace: previews.workspace });

      await chat.send(text); await chat.retrySave();

      if (pending) {
        const checkpoint = await copiedStore.read(chat.snapshot().sessionId!, chat.snapshot().reference!);

        await copiedStore.save({ ...checkpoint, phase: 'pending', parent: chat.snapshot().reference!, created_at: new Date().toISOString(), messages: [...checkpoint.messages, { role: 'user', content: 'Interrupted copied request', timestamp: Date.now() }] });
      }

      return chat;
    }, dispose: () => broker.invalidate() };
}
