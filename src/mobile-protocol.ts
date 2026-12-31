// Portable protocol/policy shared by the installed shell and remote proof page.
// Fixture/storage grants are independent of optional native GitHub connections.
import { pageKVBytes, PageKVService, type PageKVStore } from './page-kv';
import type { MobileGitHub } from './mobile-github';
import { mobileReviewTransferMethod } from './mobile-transfer-protocol';
import { parseShellTheme, type ShellTheme } from './mobile-theme';
import { mobilePiMethod } from './mobile-pi-protocol';
import type { MobilePi } from './mobile-pi';
import { storageOutcomeReply } from './storage-outcome-reply';
import type { StorageOutcome } from './storage-outcome-contract';

export const mobileProtocol = 1;
export const alohakScheme = 'alohak';
export const maxMobileMessageBytes = 16 * 1024;
export type MobileDocument = { documentId: string; documentURL: string };
export type MobileGrant = { origin: string; subpath: string };
export type MobileReply = { jsonrpc: '2.0'; id: string | null; result?: unknown; error?: { code: number; message: string; storageOutcome?: StorageOutcome } };

export function deploymentURL(input: string): URL {
  if (!input || input.length > 4096 || /[\s\\]/.test(input) || /%(?:2f|5c|2e|25)/i.test(input.split(/[?#]/)[0])) throw new Error('Use an unambiguous HTTPS URL.');

  const url = new URL(input);

  if (url.protocol !== 'https:' || url.username || url.password || url.port && url.port !== '443') throw new Error('Use HTTPS without credentials or a custom port for this pilot.');

  if (input.split(/[?#]/)[0].split('/').some(part => part === '.' || part === '..')) throw new Error('Dot path segments are not supported.');

  return url;
}

export function grantForEntry(input: string): MobileGrant {
  const url = deploymentURL(input);

  return { origin: url.origin, subpath: new URL('.', url).pathname };
}

export function matchesMobileGrant(grant: MobileGrant, input: string): boolean {
  try {
    const url = deploymentURL(input);

    return url.origin === grant.origin && grant.subpath.startsWith('/') && grant.subpath.endsWith('/') &&
      (url.pathname === grant.subpath.slice(0, -1) || url.pathname.startsWith(grant.subpath));
  } catch { return false; }
}

// Custom schemes carry navigation only. The installed deployment is the trust
// anchor; links cannot choose an origin, connection, grant or broker operation.
export function alohakLink(entry: string, target: string): string {
  const url = deploymentURL(target);

  if (!matchesMobileGrant(grantForEntry(entry), url.href)) throw new Error('Route is outside the configured deployment.');

  const link = new URL(`${alohakScheme}://open`);

  link.searchParams.set('route', url.pathname + url.search + url.hash);

  return link.href;
}

export function resolveAlohakLink(input: string, entry: string): string {
  if (input.length > 8192) throw new Error('Link is too long.');

  const link = new URL(input);

  if (link.protocol !== `${alohakScheme}:` || link.hostname !== 'open' || link.port || link.username || link.password ||
      link.pathname && link.pathname !== '/' || link.hash || [...link.searchParams.keys()].some(key => key !== 'route') || link.searchParams.getAll('route').length !== 1) {
    throw new Error('Unsupported Alohak link.');
  }

  const route = link.searchParams.get('route')!;

  if (!route.startsWith('/') || route.startsWith('//') || /[\s\\]/.test(route)) throw new Error('Invalid route.');

  const target = deploymentURL(deploymentURL(entry).origin + route);

  if (!matchesMobileGrant(grantForEntry(entry), target.href)) throw new Error('Route is outside the configured deployment.');

  return target.href;
}

function plain(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const only = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every(key => keys.includes(key));

export class MobileFixtureBroker {
  private active?: MobileDocument;
  private grant?: MobileGrant;
  private storageGrant?: MobileGrant;
  private storage?: PageKVService;
  private fixtureEpoch = 0;
  private documentEpoch = 0;
  private pendingFixtures = 0;
  constructor(store?: PageKVStore, private github?: MobileGitHub, private onTheme?: (theme: ShellTheme) => void, private pi?: MobilePi) {
    if (store) this.storage = new PageKVService(store, url => Boolean(this.storageGrant && matchesMobileGrant(this.storageGrant, url)));
  }
  approveStorage(grant?: MobileGrant) { this.storageGrant = grant && { ...grant }; }
  private isCurrent(context: MobileDocument & { isMainFrame: boolean }) {
    return Boolean(context.isMainFrame && this.active?.documentId === context.documentId && this.active?.documentURL === context.documentURL);
  }
  async handleAsync(context: MobileDocument & { isMainFrame: boolean }, raw: string): Promise<MobileReply> {
    if (pageKVBytes(raw) > maxMobileMessageBytes) return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Message exceeds 16 KiB.' } };

    let input: Record<string, unknown>;

    try { input = JSON.parse(raw); } catch { return this.handle(context, raw); }

    if (!plain(input) || typeof input.method !== 'string' || !input.method.startsWith('kv.') && input.method !== 'github.request' && input.method !== mobileReviewTransferMethod && input.method !== mobilePiMethod && input.method !== 'fixture.delay' && input.method !== 'theme.set') return this.handle(context, raw);

    const id = typeof input.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(input.id) ? input.id : null;
    const error = (message: string): MobileReply => ({ jsonrpc: '2.0', id, error: { code: -32001, message } });
    const epoch = this.documentEpoch;
    const current = () => epoch === this.documentEpoch && this.isCurrent(context);

    if (!id || input.jsonrpc !== '2.0' || !only(input, ['jsonrpc', 'id', 'method', 'params']) || !plain(input.params)) return error('Invalid or excessive native RPC.');

    if (input.method === mobilePiMethod) {
      if (!this.pi || !current()) return error('Native Pi is unavailable. Update Alohak and configure inference and S3 in native settings.');

      try { return { jsonrpc: '2.0', id, result: await this.pi.handle(context.documentURL, input.params, current) }; }
      catch (cause) {
        const reply = error(cause instanceof Error && cause.name === 'ConnectionError' ? cause.message : 'Native Pi request is unavailable. Check native settings.');

        Object.assign(reply.error!, storageOutcomeReply(cause));

        return reply;
      }
    }

    if (input.method === 'theme.set') {
      if (!current() || !this.onTheme) return error('Native theme or document unavailable.');

      try { this.onTheme(parseShellTheme(input.params));

        return { jsonrpc: '2.0', id, result: {} }; }
      catch { return error('Invalid shell theme colors.'); }
    }

    if (input.method === 'fixture.delay') {
      const denied = this.handle(context, JSON.stringify({ jsonrpc: '2.0', id, method: 'fixture.echo', params: { text: '' } })).error;

      if (denied) return { jsonrpc: '2.0', id, error: denied };

      const { text, delayMs } = input.params;

      if (!only(input.params, ['text', 'delayMs']) || typeof text !== 'string' || text.length > 1024 || !Number.isInteger(delayMs) || (delayMs as number) < 0 || (delayMs as number) > 10000)
        return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Use text up to 1024 characters and an integer delayMs from 0 to 10000.' } };

      if (this.pendingFixtures >= 8) return error('Too many pending fixture requests.');

      const epoch = this.fixtureEpoch;

      this.pendingFixtures++;

      try {
        await new Promise(resolve => setTimeout(resolve, delayMs as number));

        if (epoch !== this.fixtureEpoch) return error('Fixture access or document changed during the delay.');

        return this.handle(context, JSON.stringify({ jsonrpc: '2.0', id, method: 'fixture.echo', params: { text } }));
      } finally { this.pendingFixtures--; }
    }

    if (input.method === 'github.request' || input.method === mobileReviewTransferMethod) {
      if (!this.github || !current()) return error('GitHub bridge or native document unavailable.');

      try { return { jsonrpc: '2.0', id, result: input.method === mobileReviewTransferMethod ? await this.github.transfer(context.documentURL, input.params, current) : await this.github.hosted(context.documentURL, input.params, current) }; }
      catch (cause) { return error(cause instanceof Error ? cause.message : 'GitHub request failed. Check the native connection and retry.'); }
    }

    const operation = ({ 'kv.snapshot': 'kvSnapshot', 'kv.set': 'kvSet', 'kv.remove': 'kvRemove', 'kv.clear': 'kvClear' } as Record<string, string>)[input.method];

    if (!operation || !this.storage || !current()) return error('Storage method or native document unavailable.');

    // Do not allow params to overwrite the broker-selected operation.
    if ('operation' in input.params) return error('Unexpected storage parameters.');

    try {
      const result = await this.storage.request(context.documentURL, { ...input.params, operation }, current);

      return { jsonrpc: '2.0', id, result };
    } catch (cause) { return error(cause instanceof Error ? cause.message : 'Page storage failed.'); }
  }
  // Native callbacks supply document identity; payload fields never do.
  activate(document: MobileDocument) { this.pi?.clear(); this.github?.cancelTransfers(); this.documentEpoch++; this.active = { ...document }; }
  invalidate() { this.pi?.clear(); this.github?.cancelTransfers(); this.active = undefined; this.fixtureEpoch++; this.documentEpoch++; }
  approve(grant?: MobileGrant) { this.fixtureEpoch++; this.grant = grant && { ...grant }; }
  handle(context: MobileDocument & { isMainFrame: boolean }, raw: string): MobileReply {
    let id: string | null = null;
    const fail = (code: number, message: string): MobileReply => ({ jsonrpc: '2.0', id, error: { code, message } });

    if (!this.active || !context.isMainFrame || this.active.documentId !== context.documentId || this.active.documentURL !== context.documentURL ||
        !this.grant || !matchesMobileGrant(this.grant, context.documentURL)) return fail(-32001, 'Document has no native fixture grant.');

    // UTF-8 bound without depending on TextEncoder in the React Native runtime.
    if (pageKVBytes(raw) > maxMobileMessageBytes) return fail(-32600, 'Message exceeds 16 KiB.');

    let input: unknown;

    try { input = JSON.parse(raw); } catch { return fail(-32700, 'Invalid JSON.'); }

    if (plain(input) && typeof input.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(input.id)) id = input.id;

    if (!plain(input) || !only(input, ['jsonrpc', 'id', 'method', 'params']) || input.jsonrpc !== '2.0' || !id || typeof input.method !== 'string') return fail(-32600, 'Expected one JSON-RPC 2.0 request with a bounded string id.');

    if (!plain(input.params)) return fail(-32602, 'Expected named parameters.');

    if (input.method === 'alohak.discover') {
      if (!only(input.params, ['protocolVersion']) || input.params.protocolVersion !== mobileProtocol) return fail(-32602, 'Unsupported protocol. Update the app/page.');

      return { jsonrpc: '2.0', id, result: { protocolVersion: mobileProtocol, fixtureOnly: true, capabilities: ['alohak.discover', 'fixture.echo', 'fixture.delay'] } };
    }

    if (input.method === 'fixture.echo') {
      if (!only(input.params, ['text']) || typeof input.params.text !== 'string' || input.params.text.length > 1024) return fail(-32602, 'Echo text must be at most 1024 characters.');

      return { jsonrpc: '2.0', id, result: { text: input.params.text } };
    }

    return fail(-32601, 'Method is not available in the fixture-only Alohak app.');
  }
}

// App-bundled bootstrap only. JSON encoding is essential: neither message data
// nor IDs become executable source. Native also checks identity before eval.
export function mobileBootstrap(documentId: string, platform: 'ios' | 'android'): string {
  return `(() => {
    if (window.top !== window) return;
    const generation = ${JSON.stringify(documentId)};
    const post = ${platform === 'ios' ? `(data) => {
      Promise.resolve(window.webkit.messageHandlers.alohak.postMessage(data)).then(reply => {
        if (typeof reply === 'string') window.alohakReceive?.(generation, reply);
      }, () => {
        try { const request = JSON.parse(data); window.alohakReceive?.(generation, JSON.stringify({ jsonrpc: '2.0', id: request.id, error: { code: -32001, message: 'Native request rejected or document changed.' } })); } catch {}
      });
    }` : '(data) => window.alohak.postMessage(data)'};
    window.alohakNative = Object.freeze({ protocolVersion: 1, documentId: generation, postMessage: (data) => { if (typeof data === 'string') post(data); } });
    window.alohakReceive = (expected, data) => { if (expected === generation) window.dispatchEvent(new CustomEvent('alohak-native-message', { detail: data })); };
    ${platform === 'android' ? 'window.alohak.onmessage = event => window.alohakReceive?.(generation, event.data);' : ''}
    let pendingStorage = 0;
    window.githubUltimateStorageAdapter = Object.freeze({ protocolVersion: 1, backend: 'mobile', request: request => {
      const methods = { kvSnapshot: 'kv.snapshot', kvSet: 'kv.set', kvRemove: 'kv.remove', kvClear: 'kv.clear' };
      if (!methods[request.operation] || pendingStorage >= 8 || window.alohakNative.documentId !== generation)
        return Promise.reject(new Error('Native storage adapter is unavailable. Reopen explicitly.'));
      const id = 'storage_' + crypto.randomUUID(), params = Object.assign({}, request); delete params.operation;
      pendingStorage++;
      return new Promise((resolve, reject) => {
        const cleanup = () => { clearTimeout(timer); pendingStorage--; window.removeEventListener('alohak-native-message', receive); window.removeEventListener('pagehide', close); };
        const close = () => { cleanup(); reject(new Error('Native storage document changed.')); };
        const receive = event => {
          let reply; try { reply = JSON.parse(event.detail); } catch { return; }
          if (reply.jsonrpc !== '2.0' || reply.id !== id) return;
          cleanup();
          if (window.alohakNative.documentId !== generation) reject(new Error('Native storage document changed.'));
          else if (reply.error) reject(new Error(reply.error.message)); else resolve(reply.result);
        };
        const timer = setTimeout(() => { cleanup(); reject(new Error('Native storage timed out. Reopen explicitly.')); }, 30000);
        window.addEventListener('alohak-native-message', receive); window.addEventListener('pagehide', close);
        try { post(JSON.stringify({ jsonrpc: '2.0', id, method: methods[request.operation], params })); }
        catch { cleanup(); reject(new Error('Native storage transport failed.')); }
      });
    } });
    window.dispatchEvent(new Event('alohak-native-ready'));
  })(); true;`;
}

export function mobileReplyScript(documentId: string, data: string): string {
  return `window.alohakReceive?.(${JSON.stringify(documentId)}, ${JSON.stringify(data)}); true;`;
}
