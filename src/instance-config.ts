import { z } from 'zod';

export const INSTANCE_CONFIG_MAX_BYTES = 32 * 1024;

// Keep this schema credential-free and closed: an accidental secret property
// must fail compilation rather than be silently omitted from served assets.
const name = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/);
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const segment = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/;

function safePath(value: string, trailingSlash: boolean): boolean {
  const parts = trailingSlash ? value.slice(0, -1).split('/') : value.split('/');

  return (!trailingSlash || value.endsWith('/')) && parts.every(part => segment.test(part));
}

function httpsUrl(value: string, originOnly = false): boolean {
  try {
    const url = new URL(value);

    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
      && (originOnly ? url.origin === value : url.href === value && !/%|\\/.test(value)
        && url.pathname.split('/').filter(Boolean).every(part => segment.test(part)));
  } catch { return false; }
}

const origin = z.string().max(2048).refine(value => httpsUrl(value, true));
const endpoint = z.string().max(2048).refine(value => httpsUrl(value));
const basePath = z.string().max(1024).refine(value => value === '/'
  || value.startsWith('/') && safePath(value.slice(1), true));

const instanceSchema = z.strictObject({
  schema: z.literal('alohak-instance/v1'),
  instanceId: name,
  configurationRevision: digest,
  application: z.strictObject({ origin, basePath, release: digest, composition: digest }),
  authority: z.strictObject({ issuer: origin, audience: name, profile: name }),
  forge: z.strictObject({ kind: z.enum(['github', 'gitea']), webOrigin: origin, apiBase: endpoint }),
  workspaceStore: z.strictObject({
    id: name,
    adapter: name,
    endpoint,
    region: name,
    bucket: z.string().min(1).max(255).regex(/^[a-z0-9][a-z0-9.-]*$/),
    prefix: z.string().max(2048).refine(value => safePath(value, true)),
    addressing: z.enum(['path', 'virtual-hosted']),
  }),
  execution: z.strictObject({
    repository: z.string().max(512).refine(value => value.split('/').length === 2 && safePath(value, false)),
    entry: z.string().max(1024).refine(value => safePath(value, false)),
    runtimeRelease: digest,
    catalog: digest,
  }),
  inference: z.strictObject({ connectionProfile: name, requiredCapability: name }),
}).superRefine((value, context) => {
  if (!httpsUrl(value.forge.apiBase)) return; // URL refinement already reports this safely.

  const apiOrigin = new URL(value.forge.apiBase).origin;
  const publicGithub = value.forge.kind === 'github' && value.forge.webOrigin === 'https://github.com'
    && value.forge.apiBase === 'https://api.github.com/';

  if (apiOrigin !== value.forge.webOrigin && !publicGithub) {
    context.addIssue({ code: 'custom', path: ['forge', 'apiBase'], message: 'Invalid forge origin pairing' });
  }
});

export type InstanceDescriptor = z.infer<typeof instanceSchema>;

/** Validate without including submitted values (which could contain secrets) in errors. */
export function validateInstanceDescriptor(input: unknown): InstanceDescriptor {
  const result = instanceSchema.safeParse(input);

  if (!result.success) throw new Error('Invalid private-instance descriptor.');

  return result.data;
}

export function parseInstanceDescriptor(text: string): InstanceDescriptor {
  if (new TextEncoder().encode(text).byteLength > INSTANCE_CONFIG_MAX_BYTES) {
    throw new Error('Private-instance descriptor exceeds size limit.');
  }

  let input: unknown;

  try { input = JSON.parse(text); }
  catch { throw new Error('Invalid private-instance JSON.'); }

  return validateInstanceDescriptor(input);
}

/** Shared build/host serialization; schema traversal gives deterministic key order. */
export function compileInstanceDescriptor(input: unknown): string {
  const text = JSON.stringify(validateInstanceDescriptor(input), null, 2) + '\n';

  if (new TextEncoder().encode(text).byteLength > INSTANCE_CONFIG_MAX_BYTES) {
    throw new Error('Private-instance descriptor exceeds size limit.');
  }

  return text;
}

/** Never resolve relative to the current document/review route. */
export function instanceDescriptorUrl(application: InstanceDescriptor['application']): string {
  const parsed = instanceSchema.shape.application.safeParse(application);

  if (!parsed.success) throw new Error('Invalid private-instance application binding.');

  return new URL('instance.json', `${parsed.data.origin}${parsed.data.basePath}`).href;
}

async function boundedResponseText(response: Response): Promise<string> {
  const length = response.headers.get('content-length');

  if (length !== null && (!/^\d+$/.test(length) || Number(length) > INSTANCE_CONFIG_MAX_BYTES)) {
    await response.body?.cancel();

    throw new Error('Private-instance descriptor exceeds size limit.');
  }

  const reader = response.body?.getReader();

  if (!reader) throw new Error('Missing private-instance descriptor body.');

  const chunks: Uint8Array[] = [];
  let size = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();

      if (done) break;

      size += value.byteLength;

      if (size > INSTANCE_CONFIG_MAX_BYTES) {
        await reader.cancel();

        throw new Error('Private-instance descriptor exceeds size limit.');
      }

      chunks.push(value);
    }
  } finally { reader.releaseLock(); }

  const bytes = new Uint8Array(size);
  let offset = 0;

  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }

  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new Error('Invalid private-instance JSON encoding.'); }
}

/**
 * The host supplies the independently approved descriptor, never one obtained
 * by trusting the page being fetched. Changes (including rollback) require an
 * explicit new approval. This function issues no grants or credentials.
 */
export async function loadInstanceDescriptor(options: {
  approved: InstanceDescriptor;
  pageUrl: string;
  fetch?: typeof globalThis.fetch;
  signal?: AbortSignal;
}): Promise<InstanceDescriptor> {
  // Snapshot before IO so caller mutation cannot change the approved binding.
  const approved = validateInstanceDescriptor(options.approved);
  const page = new URL(options.pageUrl);

  if (page.origin !== approved.application.origin || page.username || page.password
    || !page.pathname.startsWith(approved.application.basePath) || /%|\\/.test(page.pathname)) {
    throw new Error('Page is outside the approved private-instance application.');
  }

  const url = instanceDescriptorUrl(approved.application);
  const response = await (options.fetch ?? globalThis.fetch)(url, {
    method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store',
    headers: { Accept: 'application/json' }, signal: options.signal,
  });

  if (!response.ok || response.redirected || response.url && response.url !== url) {
    await response.body?.cancel();

    throw new Error('Failed to load the approved private-instance descriptor.');
  }

  const actual = parseInstanceDescriptor(await boundedResponseText(response));

  if (compileInstanceDescriptor(actual) !== compileInstanceDescriptor(approved)) {
    throw new Error('Private-instance descriptor does not match the approved configuration.');
  }

  return actual;
}
