import { bridgeRequest } from '../../../hosted/client';
import { screenshotBatchSchema, screenshotRecordKey, verifyScreenshotBytes, type ScreenshotBatch, type ScreenshotReceipt } from '../../../src/screenshot-summary';
import { backblaze } from '../../../src/s3-protocol';
import type { PublicS3Connection, S3Listing, S3Object } from '../../../src/s3-protocol';
export { bridgeRequest };
export async function connections() {
  // Native checkpoint capability is not generic object-browser capability.
  const caps = await bridgeRequest<{ capabilities: string[] }>({ operation: 's3Capabilities' }, 5000);
  if (!caps.capabilities.includes('s3ObjectBrowser')) throw Error('This host does not support the bounded S3 gallery. Use an authorized browser extension; native checkpoint storage is not a generic object viewer.');
  return bridgeRequest<PublicS3Connection[]>({ operation: 's3Connections' });
}
export async function read(connection: PublicS3Connection, key: string, versionId?: string) {
  const object = await bridgeRequest<S3Object>({ operation: 's3Read', id: connection.id, revision: connection.revision, key, ...(versionId ? { versionId } : {}) });
  if (object.key !== key || versionId && object.versionId !== versionId || object.size > 8 * 1024 * 1024) throw Error('Storage receipt mismatch');
  const bytes = Uint8Array.from(atob(object.base64), c => c.charCodeAt(0));
  if (bytes.length !== object.size) throw Error('Storage size mismatch');
  return bytes;
}
export async function verified(connection: PublicS3Connection, receipt: ScreenshotReceipt) {
  return verifyScreenshotBytes(await read(connection, receipt.key, receipt.versionId), receipt);
}
export async function listing(connection: PublicS3Connection, prefix: string, continuationToken?: string) {
  return bridgeRequest<S3Listing>({ operation: 's3List', id: connection.id, revision: connection.revision, prefix, ...(backblaze(connection.endpoint) ? { versions: true } : {}), ...(continuationToken ? { continuationToken } : {}) });
}
export async function batch(connection: PublicS3Connection, key: string, versionId?: string): Promise<ScreenshotBatch> {
  if (backblaze(connection.endpoint) && !versionId) {
    const versions = await listing(connection, key);
    const matches = versions.objects.filter(o => o.key === key);
    if (versions.continuationToken || matches.length !== 1 || !matches[0].versionId) throw Error('Historical publication missing or ambiguous immutable version');
    versionId = matches[0].versionId;
  }
  const bytes = await read(connection, key, versionId);
  if (bytes.length > 512 * 1024) throw Error('Batch exceeds metadata bound');
  const value = screenshotBatchSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
  if (key !== connection.prefix + screenshotRecordKey(value)) throw Error('Batch identity/path mismatch');
  const scope = `${connection.prefix}${screenshotRecordKey(value).split('records/')[0]}batches/${value.source}/${value.runId}/${value.attempt}/${value.publication}/`;
  for (const receipt of [value.manifest, value.markdown, ...value.captures.flatMap(c => c.image ? [c.image] : [])]) {
    if (!receipt.key.startsWith(scope) || !receipt.key.includes(`/${value.source}/${value.runId}/${value.attempt}/${value.publication}/`)) throw Error('Cross-publication receipt rejected');
  }
  return value;
}
