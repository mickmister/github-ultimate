import { AwsClient } from 'aws4fetch';
import { readBounded, loadManifest, hash } from './manifest.ts';
export { hash } from './manifest.ts';
export async function publish(root: string, identity: Record<string, string>) {
  const endpoint = process.env.PI_DIAGNOSTIC_S3_ENDPOINT, bucket = process.env.PI_DIAGNOSTIC_S3_BUCKET;
  const accessKeyId = process.env.PI_DIAGNOSTIC_S3_ACCESS_KEY_ID, secretAccessKey = process.env.PI_DIAGNOSTIC_S3_SECRET_ACCESS_KEY;
  const prefix = process.env.PI_DIAGNOSTIC_S3_PREFIX, region = process.env.PI_DIAGNOSTIC_S3_REGION;
  if (!endpoint || !bucket || !prefix || !region || !accessKeyId || !secretAccessKey)
    return { status: 'missing-grant', receipts: [] };
  const base = new URL(endpoint);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) throw Error('Invalid private endpoint');
  const client = new AwsClient({ accessKeyId, secretAccessKey, sessionToken: process.env.PI_DIAGNOSTIC_S3_SESSION_TOKEN, region, service: 's3', retries: 0 });
  const receipts = [];
  const manifest = await loadManifest(root);
  if (manifest.run !== identity.run || manifest.source !== identity.source || manifest.attempt !== identity.attempt) throw Error('Manifest identity mismatch');
  const deadline = AbortSignal.timeout(90000);
  for (const entry of manifest.files) {
    deadline.throwIfAborted();
    const body = await readBounded(root, entry.path), sha256 = hash(body);
    if (body.length !== entry.size || sha256 !== entry.sha256) throw Error('Diagnostic content changed');
    const key = `${prefix.replace(/\/+$/, '')}/${identity.run}/${sha256}`;
    const url = new URL(base);
    url.pathname = `${base.pathname.replace(/\/$/, '')}/${[bucket, ...key.split('/')].map(encodeURIComponent).join('/')}`;
    const request = async (method: string, data?: Buffer) => fetch(await client.sign(url, {
      method, ...(data ? { body: new Uint8Array(data), headers: { 'If-None-Match': '*', 'Content-Type': 'application/octet-stream' } } : {}),
      aws: { allHeaders: true },
    }), { redirect: 'error', signal: AbortSignal.any([deadline, AbortSignal.timeout(15000)]) });
    const put = await request('PUT', body);
    if (!put.ok && put.status !== 412) throw Error(`Private PUT failed (${put.status})`);
    const get = await request('GET');
    if (!get.ok) throw Error(`Private readback failed (${get.status})`);
    const chunks: Uint8Array[] = []; let size = 0;
    if (!get.body) throw Error('Missing private readback');
    const reader = get.body.getReader();
    while (true) {
      const { done, value: chunk } = await reader.read(); if (done) break;
      size += chunk.length;
      if (size > body.length) { await reader.cancel(); throw Error('Private readback exceeds expected size'); }
      chunks.push(chunk);
    }
    const readback = Buffer.concat(chunks);
    if (readback.byteLength !== body.byteLength || hash(readback) !== sha256) throw Error('Private readback mismatch');
    receipts.push({ ...identity, file: entry.path, key, sha256, size: body.byteLength,
      versionId: get.headers.get('x-amz-version-id'), verified: true });
  }
  return { status: 'verified', receipts };
}
