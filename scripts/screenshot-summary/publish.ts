// Credential-bearing process: never imported by the capture browser driver.
import { readFile, lstat, writeFile } from 'node:fs/promises';
import { join, basename, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { AwsClient } from 'aws4fetch';
import { backblaze, s3BucketURL, s3ConfigurationSchema, s3Key, s3Prefix } from '../../src/s3-protocol.ts';
import { screenshotBatchSchema, screenshotScope, screenshotRecordKey, screenshotURL, type ScreenshotReceipt } from '../../src/screenshot-summary.ts';

const markdownText = (value: unknown) => String(value).replace(/[&<>\"'`*_[\]\\|#!\r\n]/g, c => `&#${c.charCodeAt(0)};`);
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export type Upload = (key: string, bytes: Uint8Array, contentType: string) => Promise<ScreenshotReceipt>;
export function configuredUpload(env = process.env, fetcher: typeof fetch = fetch): { upload: Upload; prefix: string } {
  const required = (name: string) => { if (!env[name]) throw Error(`Missing configured ${name}; publication blocked`); return env[name]!; };
  const config = s3ConfigurationSchema.parse({ name: 'CI screenshot destination', endpoint: required('S3_CACHE_URL'), region: required('S3_CACHE_REGION'), bucket: required('S3_CACHE_BUCKET'), prefix: required('S3_CACHE_PREFIX'), addressing: env.S3_CACHE_PATH_STYLE === 'false' ? 'virtual' : 'path', accessKeyId: required('S3_CACHE_ACCESS_KEY_ID'), secretAccessKey: required('S3_CACHE_SECRET_ACCESS_KEY'), sessionToken: env.S3_CACHE_SESSION_TOKEN || undefined, allowRead: true, allowUpload: true, allowOverwrite: false });
  const signer = new AwsClient({ ...config, service: 's3', retries: 0 });
  const send = async (url: URL, init: RequestInit) => {
    const signed = await signer.sign(url, { ...init, aws: { allHeaders: true } });
    const response = await fetcher(signed, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(30000) });
    if (!response.ok) { await response.body?.cancel(); throw Error(`Private S3 ${init.method ?? 'GET'} failed: HTTP ${response.status}; no retry/overwrite fallback`); }
    return response;
  };
  const prefix = s3Prefix(config.prefix);
  return { prefix, upload: async (key, bytes, contentType) => {
    if (!key.startsWith(prefix) || bytes.length < 1 || bytes.length > 8 * 1024 * 1024) throw Error('Invalid bounded upload');
    const url = s3BucketURL(config); url.pathname += s3Key(key).split('/').map(encodeURIComponent).join('/');
    const versioned = backblaze(config.endpoint);
    const response = await send(url, { method: 'PUT', body: Uint8Array.from(bytes).buffer, headers: { 'Content-Type': contentType, ...(!versioned ? { 'If-None-Match': '*' } : {}) } });
    const versionId = response.headers.get('x-amz-version-id') || undefined, etag = response.headers.get('etag') || undefined;
    await response.body?.cancel();
    if (versioned && (!versionId || versionId === 'null')) throw Error('B2 upload missing immutable version receipt');
    if (versionId && versionId !== 'null') url.searchParams.set('versionId', versionId);
    const read = await send(url, {});
    if (versioned && read.headers.get('x-amz-version-id') !== versionId) { await read.body?.cancel(); throw Error('Readback version mismatch'); }
    const reader = read.body!.getReader(); let size = 0; const chunks: Uint8Array[] = [];
    try { while (true) { const { value, done } = await reader.read(); if (done) break; size += value.length; if (size > bytes.length) { await reader.cancel(); throw Error('Readback exceeds declared size'); } chunks.push(value); } } finally { reader.releaseLock(); }
    if (size !== bytes.length || hash(Buffer.concat(chunks)) !== hash(bytes)) throw Error('Remote readback size/digest mismatch');
    return { key, bytes: bytes.length, sha256: hash(bytes), ...(versionId && versionId !== 'null' ? { versionId } : {}), ...(etag ? { etag } : {}) };
  } };
}
export async function publish(directory: string, identity: Record<string, unknown>, gallery: string, prefix: string, upload: Upload) {
  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
  if (manifest.metadata.sourceRevision !== identity.source || !Array.isArray(manifest.captures) || manifest.captures.length > 100) throw Error('Capture source/budget mismatch');
  const publication = randomUUID();
  const linkIdentity = { repository: String(identity.repository), branch: String(identity.branch), source: String(identity.source), storybook: String(identity.storybook), runNumber: String(identity.runNumber), attempt: String(identity.attempt), publication };
  const base = { ...identity, publication, schemaVersion: 1, capturedAt: manifest.metadata.generatedAt, publishedAt: new Date().toISOString(), status: manifest.status, batchURL: screenshotURL(gallery, linkIdentity), actionsURL: `https://github.com/${identity.repository}/actions/runs/${identity.runId}` };
  const scope = screenshotScope(linkIdentity.repository, linkIdentity.branch, linkIdentity.storybook);
  const objectPrefix = `${prefix}${scope}batches/${identity.source}/${identity.runId}/${identity.attempt}/${publication}/`;
  const captures = [];
  const transfer = async (key: string, bytes: Uint8Array, type: string) => {
    const receipt = await upload(key, bytes, type);
    if (receipt.key !== key || receipt.bytes !== bytes.length || receipt.sha256 !== hash(bytes)) throw Error('Uploader returned mismatching receipt');
    return receipt;
  };
  if (!['complete', 'partial', 'failed'].includes(manifest.status) || manifest.captures.some((c: { status: string }) => !['success', 'failed'].includes(c.status))) throw Error('Invalid capture status');
  const successes = manifest.captures.filter((c: { status: string }) => c.status === 'success').length;
  if (manifest.status !== (successes === 0 ? 'failed' : successes === manifest.captures.length ? 'complete' : 'partial')) throw Error('Dishonest capture status');
  // Validate all non-receipt identity fields before any remote effects.
  if (!/^[a-f0-9]{40}$/.test(linkIdentity.source) || !Number.isSafeInteger(identity.runNumber) || Number(identity.runNumber) < 1 || Number(identity.runNumber) > 999999999999 || !Number.isSafeInteger(identity.attempt) || Number(identity.attempt) < 1 || Number(identity.attempt) > 999999) throw Error('Invalid publication identity');
  const local = async (file: string) => {
    if (basename(file) !== file || !/^[\w.-]+$/.test(file)) throw Error('Unsafe capture path');
    const path = join(directory, file), info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 8 * 1024 * 1024) throw Error('Invalid capture file');
    return readFile(path);
  };
  for (const c of manifest.captures) {
    let image: ScreenshotReceipt | undefined;
    if (c.status === 'success') {
      if (!/^[\w-]+-[a-f0-9]{64}\.png$/.test(c.file)) throw Error('Invalid PNG filename');
      const bytes = await local(c.file);
      if (bytes.length !== c.bytes || hash(bytes) !== c.sha256 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw Error('Local PNG digest/size/signature mismatch');
      image = await transfer(objectPrefix + c.file, bytes, 'image/png');
    }
    const deployment = new URL(identity.storybook === 'root' ? `https://mickmister.github.io/github-ultimate/previews/${scope.split('/')[4]}/root-storybook/` : `https://mickmister.github.io/github-ultimate/pi-web-storybooks/${scope.split('/')[4]}/`);
    const manager = new URL(deployment), canvas = new URL('iframe.html', deployment);
    manager.searchParams.set('path', `/story/${c.story.id}`); canvas.searchParams.set('id', c.story.id); canvas.searchParams.set('viewMode', 'story'); canvas.searchParams.set('globals', `theme:${c.theme}`);
    captures.push({ story: c.story.id, title: c.story.title, name: c.story.name, size: c.size, orientation: c.orientation, theme: c.theme, width: c.width, height: c.height, status: c.status, ...(c.error ? { error: String(c.error).slice(0, 4000) } : {}), ...(image ? { image } : {}), url: screenshotURL(gallery, linkIdentity, c.story.id, `${c.size}:${c.orientation}:${c.theme}`), storyURL: screenshotURL(gallery, linkIdentity, c.story.id), manager: manager.href, canvas: canvas.href });
  }
  const manifestReceipt = await transfer(objectPrefix + 'manifest.json', await local('manifest.json'), 'application/json');
  const markdown = Buffer.from(`# Screenshot summary\n\nStatus: ${base.status}\n\n[Immutable batch](${base.batchURL})\n\nSource: [${identity.source}](https://github.com/${identity.repository}/commit/${identity.source})\n\nStorybook: ${identity.storybook} · Branch: ${markdownText(identity.branch)}\n\n[Actions run](${base.actionsURL})\n\nInteractive manager/canvas links follow a moving branch deployment, not the captured commit.\n\n` + captures.map(c => `- [${encodeURIComponent(c.story)} · ${c.size}/${c.orientation}/${c.theme}](${c.url}) — ${c.status}${c.error ? `: ${markdownText(c.error)}` : ''}\n  - [Story](${c.storyURL}) · [Moving manager](${c.manager}) · [Moving canvas](${c.canvas})`).join('\n'));
  const markdownReceipt = await transfer(objectPrefix + 'catalog.md', markdown, 'text/markdown');
  const batch = screenshotBatchSchema.parse({ ...base, captures, manifest: manifestReceipt, markdown: markdownReceipt });
  // Receipts are themselves readback-verified before the single discoverable
  // finalized record is written. No mutable latest object exists.
  await transfer(objectPrefix + 'receipts.json', Buffer.from(JSON.stringify({ manifest: manifestReceipt, markdown: markdownReceipt, images: captures.map(c => c.image).filter(Boolean) })), 'application/json');
  await transfer(prefix + screenshotRecordKey(batch), Buffer.from(JSON.stringify(batch)), 'application/json');
  await writeFile(join(directory, 'publication.json'), JSON.stringify(batch, null, 2), { flag: 'wx' });
  return batch;
}
if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    const { upload, prefix } = configuredUpload();
    const batch = await publish(process.argv[2], JSON.parse(await readFile(process.argv[3], 'utf8')), process.argv[4], prefix, upload);
    console.log(`Verified private screenshot publication: ${batch.batchURL}`);
    if (batch.status !== 'complete') process.exitCode = 1;
  } catch { console.error('Screenshot publication failed; no successful publication claimed. Check private command evidence and configured destination.'); process.exitCode = 1; }
}
