import { AwsClient } from 'aws4fetch';
import { createHash } from 'node:crypto';
import { readFile, readdir, lstat } from 'node:fs/promises';
import { join, relative, dirname } from 'node:path';

export const hash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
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
  async function* files(directory: string): AsyncGenerator<string> {
    for (const name of (await readdir(directory)).sort()) {
      const path = join(directory, name), stat = await lstat(path);
      if (stat.isSymbolicLink()) throw Error('Diagnostic symlink refused');
      if (stat.isDirectory()) yield* files(path);
      else if (stat.isFile()) yield path;
    }
  }
  for await (const file of files(root)) {
    const body = await readFile(file), sha256 = hash(body);
    const key = `${prefix.replace(/\/+$/, '')}/${identity.run}/${sha256}`;
    const url = new URL(base);
    url.pathname = `${base.pathname.replace(/\/$/, '')}/${[bucket, ...key.split('/')].map(encodeURIComponent).join('/')}`;
    const request = async (method: string, data?: Buffer) => fetch(await client.sign(url, {
      method, ...(data ? { body: new Uint8Array(data), headers: { 'If-None-Match': '*', 'Content-Type': 'application/octet-stream' } } : {}),
    }), { redirect: 'error', signal: AbortSignal.timeout(30000) });
    const put = await request('PUT', body);
    if (!put.ok && put.status !== 412) throw Error(`Private PUT failed (${put.status})`);
    const get = await request('GET');
    if (!get.ok) throw Error(`Private readback failed (${get.status})`);
    const readback = new Uint8Array(await get.arrayBuffer());
    if (readback.byteLength !== body.byteLength || hash(readback) !== sha256) throw Error('Private readback mismatch');
    let testIdentity = {};
    try { testIdentity = JSON.parse(await readFile(join(dirname(file), 'identity.json'), 'utf8')); } catch { /* Run-level file. */ }
    receipts.push({ ...identity, ...testIdentity, file: relative(root, file), key, sha256, size: body.byteLength,
      versionId: get.headers.get('x-amz-version-id'), verified: true });
  }
  return { status: 'verified', receipts };
}
