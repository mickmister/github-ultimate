import { Connections, ConnectionError } from './connections';
import { hostedFailureReply } from './hosted-reply';
import { IndexedConnectionStore, IndexedS3ConnectionStore, IndexedVdStore, IndexedInferenceStore } from './connection-store';
import { InferenceConnections } from './inference-connections';
import { VdConnections, VdError } from './vd-connections';
import { trustedOrigin, originPattern } from './hosted-protocol';
import { hostedGrants, loadedDocument, matchesGrant, trustedSubpath } from './hosted-access';
import { hostedRelayRevision } from './bridge-channels';
import { S3Connections } from './s3-connections';
import { IndexedPageKVStore } from './indexed-page-kv';
import { PageKVService } from './page-kv';
import { z } from 'zod';
import { CacheSettingsService } from './cache-settings';
import { WorkspaceCache } from './workspace-cache';
import { IndexedWorkspaceCacheStore } from './indexed-workspace-cache';
import { InstanceApprovals } from './instance-approvals';
import { IndexedInstanceApprovalStore } from './indexed-instance-approvals';
import { validateInstanceDescriptor } from './instance-config';
import { MobileTelemetry } from './mobile-telemetry';
import { TelemetrySettings } from './telemetry-settings';
import { githubTelemetryFetch } from './github-telemetry-fetch';

const api = (globalThis as typeof globalThis & { browser?: typeof chrome }).browser ?? chrome;
const store = new IndexedConnectionStore();
const inferenceStore = new IndexedInferenceStore();
const inference = new InferenceConnections(inferenceStore, (...args) => fetch(...args), origin => api.permissions.contains({ origins: [originPattern(origin)] }));
const cacheSettings = new CacheSettingsService({
  async getItem(key) { const values = await api.storage.local.get(key);

    return values[key] as string ?? null; },
  async setItem(key, value) { await api.storage.local.set({ [key]: value }); },
});
const workspaceCache = new WorkspaceCache(new IndexedWorkspaceCacheStore(), cacheSettings);
const vdStore = new IndexedVdStore();
const vd = new VdConnections(vdStore, (...args) => fetch(...args), origin => api.permissions.contains({ origins: [originPattern(origin)] }));
const s3Store = new IndexedS3ConnectionStore();
const s3Connections = new S3Connections(s3Store, (...args) => fetch(...args), origin => api.permissions.contains({ origins: [originPattern(origin)] }), workspaceCache);
const telemetry = new MobileTelemetry({ newId: () => crypto.randomUUID(), version: api.runtime.getManifest().version, platform: 'browser', extension: true });
const telemetrySettings = new TelemetrySettings({
  async getItem(key) { return (await api.storage.local.get(key))[key] as string ?? null; },
  async setItem(key, value) { await api.storage.local.set({ [key]: value }); },
}, telemetry);

const refreshTelemetry = async () => { await telemetrySettings.refresh(await s3Store.all()); };

telemetry.configureUpload((destination, batch, data) => s3Connections.extensionTelemetry(destination, batch, data));
const connections = new Connections(store, githubTelemetryFetch((...args) => fetch(...args), telemetry, refreshTelemetry), undefined, undefined, undefined, workspaceCache, undefined, vd);
const pageKVStore = new IndexedPageKVStore();
const instanceApprovals = new InstanceApprovals(new IndexedInstanceApprovalStore(), (...args) => fetch(...args));
const pageKV = new PageKVService(pageKVStore, async documentURL => {
  const document = loadedDocument(documentURL);

  return await api.permissions.contains({ origins: [originPattern(document.origin)] }) && (await pageKVStore.grants()).some(grant => matchesGrant(grant, document));
});
let registrationTail: Promise<unknown> = Promise.resolve();

function syncRegistrations() {
  const work = registrationTail.catch(() => {}).then(async () => {
    const records = [...await store.all(), ...await s3Store.all(), ...await vdStore.all(), ...await inferenceStore.all()];
    const patterns = [...new Set([...records.flatMap(record => hostedGrants(record).map(grant => grant.origin)), ...(await pageKVStore.grants()).map(grant => grant.origin), ...(await instanceApprovals.all()).map(record => record.descriptor.application.origin)].map(originPattern))];
    const scripts: chrome.scripting.RegisteredContentScript[] = [];

    for (const pattern of patterns) {
      if (!await api.permissions.contains({ origins: [pattern] })) continue;

      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pattern));
      const id = `hosted-${[...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')}`;

      scripts.push({ id, matches: [pattern], js: ['hosted-content.js'], runAt: 'document_start' as const, allFrames: false, persistAcrossSessions: true });
    }

    const current = (await api.scripting.getRegisteredContentScripts()).filter(script => script.id.startsWith('hosted-'));
    const stale = current.filter(script => !scripts.some(next => next.id === script.id)).map(script => script.id);

    if (stale.length) await api.scripting.unregisterContentScripts({ ids: stale });

    const missing = scripts.filter(script => !current.some(old => old.id === script.id));
    const existing = scripts.filter(script => current.some(old => old.id === script.id));

    if (existing.length) await api.scripting.updateContentScripts(existing);

    if (missing.length) await api.scripting.registerContentScripts(missing);
  });

  registrationTail = work;

  return work;
}

api.runtime.onInstalled.addListener(() => { void syncRegistrations().catch(() => {}); });
api.runtime.onStartup.addListener(() => { void syncRegistrations().catch(() => {}); });
api.runtime.onMessage.addListener((message: unknown, sender, reply) => {
  if (sender.id !== api.runtime.id || !message || typeof message !== 'object') return false;

  const { channel, request, documentURL, relayRevision } = message as { channel?: string; request?: unknown; documentURL?: unknown; relayRevision?: unknown };
  const s3Settings = channel === 'github-ultimate-s3-settings-v1';
  const kvSettings = channel === 'github-ultimate-page-storage-settings-v1';
  const vdSettings = channel === 'github-ultimate-vd-settings-v1';
  const inferenceSettings = channel === 'github-ultimate-inference-settings-v1';
  const instanceSettings = channel === 'github-ultimate-instance-settings-v1';
  const diagnosticsSettings = channel === 'github-ultimate-diagnostics-settings-v1';
  const settings = (channel === 'github-ultimate-connections-v1' || s3Settings || kvSettings || vdSettings || inferenceSettings || instanceSettings || diagnosticsSettings) && sender.url === api.runtime.getURL('connections.html') && (!sender.tab || sender.frameId === 0);
  const hosted = channel === 'github-ultimate-hosted-v1' && sender.tab && sender.frameId === 0 && sender.url;

  if (!settings && !hosted) return false;

  void Promise.resolve().then(async () => {
    if (settings && diagnosticsSettings) {
      const value = z.discriminatedUnion('operation', [
        z.object({ operation: z.literal('get') }).strict(),
        z.object({ operation: z.literal('save'), enabled: z.boolean(), destinationId: z.string().uuid().nullable() }).strict(),
        z.object({ operation: z.literal('flush') }).strict(),
      ]).parse(request);

      await refreshTelemetry();

      if (value.operation === 'save') await telemetrySettings.update({ enabled: value.enabled, destinationId: value.destinationId ?? undefined });

      if (value.operation === 'flush') await telemetry.flush();

      return { ...telemetrySettings.snapshot(), ...telemetry.snapshot() };
    }

    if (!settings) {
      if (relayRevision !== hostedRelayRevision || typeof documentURL !== 'string' || documentURL.length > 16384) throw new ConnectionError('The injected relay is outdated. Reload this page to verify its original document path.');

      const original = loadedDocument(documentURL);
      const origin = trustedOrigin(new URL(sender.url!).origin);

      if (original.origin !== origin || sender.origin && sender.origin !== origin) throw new ConnectionError('Sender origin mismatch.');

      if (!await api.permissions.contains({ origins: [originPattern(origin)] })) throw new ConnectionError('Browser host access has been revoked.');

      const operation = (request as { operation?: unknown })?.operation;
      const instance = await instanceApprovals.authorizeRequest(original.href, operation).catch(() => {
        throw new ConnectionError('Private installation verification failed or its connection bindings are unsupported. Check installation settings in the host.');
      });

      if (operation === 'instanceConfiguration') return instance;

      if (typeof operation === 'string' && operation.startsWith('inference')) return inference.handleHosted(original.href, request);

      if (typeof operation === 'string' && operation.startsWith('kv')) return pageKV.request(original.href, request);

      return typeof operation === 'string' && operation.startsWith('s3') ? s3Connections.handleHosted(original.href, request) : connections.handleHosted(original.href, request);
    }

    if (instanceSettings) {
      const value = z.discriminatedUnion('operation', [
        z.object({ operation: z.literal('list') }).strict(),
        z.object({ operation: z.literal('approve'), descriptor: z.unknown(), expectedGeneration: z.number().int().positive().nullable() }).strict(),
        z.object({ operation: z.literal('revoke'), descriptor: z.unknown(), expectedGeneration: z.number().int().positive() }).strict(),
      ]).parse(request);

      if (value.operation === 'list') return instanceApprovals.all();

      const descriptor = validateInstanceDescriptor(value.descriptor);

      if (value.operation === 'approve' && !await api.permissions.contains({ origins: [originPattern(descriptor.application.origin)] })) throw new ConnectionError('Browser host access was not granted.');

      const result = value.operation === 'approve' ? await instanceApprovals.approve(descriptor, value.expectedGeneration) : await instanceApprovals.revoke(descriptor, value.expectedGeneration);

      await syncRegistrations();

      return result;
    }

    if (kvSettings) {
      const value = z.discriminatedUnion('operation', [
        z.object({ operation: z.literal('list') }).strict(),
        z.object({ operation: z.enum(['grant', 'revoke']), origin: z.string().max(300), subpath: z.string().max(1000) }).strict(),
      ]).parse(request);

      if (value.operation === 'list') return pageKVStore.grants();

      const grant = { origin: trustedOrigin(value.origin), subpath: trustedSubpath(value.subpath) };

      if (value.operation === 'grant' && !await api.permissions.contains({ origins: [originPattern(grant.origin)] })) throw new ConnectionError('Browser host access was not granted.');

      await pageKVStore.setGrant(grant, value.operation === 'grant');
      await syncRegistrations();

      return pageKVStore.grants();
    }

    if ((request as { operation?: string })?.operation === 'grantOrigin') {
      const origin = trustedOrigin((request as { origin: string }).origin);

      if (!await api.permissions.contains({ origins: [originPattern(origin)] })) throw new ConnectionError('Browser host permission was not granted.');
    }

    const result = await (inferenceSettings ? inference : vdSettings ? vd : s3Settings ? s3Connections : connections).handle(request);

    if (s3Settings) await refreshTelemetry();

    if (['add', 'grantOrigin', 'revokeOrigin', 'disconnect', 'remove'].includes((request as { operation: string }).operation)) await syncRegistrations();

    return result;
  }).then(
    // Flush within the live MV3 message event instead of relying on its timer.
    async result => { reply({ ok: true, result }); await telemetry.flush(); },
    async error => {
      const operation = (request as { operation?: unknown })?.operation;

      reply(hostedFailureReply(error, operation, error instanceof ConnectionError || error instanceof VdError || kvSettings || typeof operation === 'string' && operation.startsWith('kv'), !settings));
      await telemetry.flush();
    },
  );

  return true;
});
