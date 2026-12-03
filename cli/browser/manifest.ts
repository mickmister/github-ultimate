import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { resolve, relative, sep } from 'node:path';

export const hash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
export const limits = { files: 256, fileBytes: 64 * 1024 * 1024, totalBytes: 256 * 1024 * 1024, manifestBytes: 256 * 1024 };
export interface Manifest { schemaVersion: 1; source: string; run: string; attempt: string; files: { path: string; sha256: string; size: number }[] }
export function validate(value: unknown): Manifest {
  const m = value as Manifest;
  if (!m || m.schemaVersion !== 1 || !/^[a-f0-9]{40}$/.test(m.source) || !/^[\w-]{1,160}$/.test(m.run) || !/^\d{1,8}$/.test(m.attempt) || !Array.isArray(m.files) || m.files.length > limits.files) throw Error('Invalid diagnostic manifest');
  let total = 0; const seen = new Set<string>();
  for (const f of m.files) {
    if (!f || typeof f.path !== 'string' || f.path.length > 1024 || f.path.split('/').some(p => !p || p === '.' || p === '..') || /[\\\x00-\x1f:]/.test(f.path) || seen.has(f.path) || !/^[a-f0-9]{64}$/.test(f.sha256) || !Number.isSafeInteger(f.size) || f.size < 0 || f.size > limits.fileBytes) throw Error('Invalid diagnostic file');
    seen.add(f.path); total += f.size;
  }
  if (total > limits.totalBytes) throw Error('Diagnostic total exceeds bound');
  return m;
}
export async function readBounded(root: string, path: string): Promise<Buffer> {
  // Check every ancestor, not merely the leaf, before following a manifest path.
  if (!path || path.length > 1024 || path.split('/').some(p => !p || p === '.' || p === '..') || /[\\\x00-\x1f:]/.test(path)) throw Error('Invalid diagnostic path');
  let current = resolve(root);
  for (const part of path.split('/')) { current = resolve(current, part); if ((await lstat(current)).isSymbolicLink()) throw Error('Diagnostic symlink refused'); }
  const canonicalRoot = await realpath(root), canonical = await realpath(current);
  if (!canonical.startsWith(canonicalRoot + sep)) throw Error('Diagnostic path escape');
  const stat = await lstat(current);
  if (!stat.isFile() || stat.size > limits.fileBytes) throw Error('Diagnostic file exceeds bound');
  const bytes = await readFile(current);
  if (bytes.length > limits.fileBytes) throw Error('Diagnostic file grew beyond bound');
  return bytes;
}
export async function collect(root: string, identity: Pick<Manifest, 'source' | 'run' | 'attempt'>): Promise<Manifest> {
  const files: Manifest['files'] = [];
  let total = 0, nodes = 0;
  async function walk(dir: string, depth: number) {
    if (depth > 16) throw Error('Diagnostic depth exceeds bound');
    const entries = await readdir(dir, { withFileTypes: true });
    if (entries.length > limits.files) throw Error('Diagnostic directory exceeds bound');
    nodes += entries.length; if (nodes > 1024) throw Error('Diagnostic entry count exceeds bound');
    for (const entry of entries.sort((a,b) => a.name.localeCompare(b.name))) {
      const path = resolve(dir, entry.name), name = relative(root, path).split(sep).join('/');
      if (entry.isSymbolicLink()) throw Error('Diagnostic symlink refused');
      if (entry.isDirectory()) await walk(path, depth + 1);
      else if (entry.isFile() && !['manifest.json', 'publication.json'].includes(name)) {
        if (files.length >= limits.files) throw Error('Diagnostic file count exceeds bound');
        const bytes = await readBounded(root, name); total += bytes.length;
        if (total > limits.totalBytes) throw Error('Diagnostic total exceeds bound');
        files.push({ path: name, size: bytes.length, sha256: hash(bytes) });
      }
    }
  }
  await walk(resolve(root), 0);
  const manifest = validate({ schemaVersion: 1, ...identity, files });
  if (Buffer.byteLength(JSON.stringify(manifest)) > limits.manifestBytes) throw Error('Manifest exceeds bound');
  return manifest;
}
export async function loadManifest(root: string) {
  if ((await lstat(resolve(root, 'manifest.json'))).size > limits.manifestBytes) throw Error('Manifest exceeds bound');
  const bytes = await readBounded(root, 'manifest.json');
  if (bytes.length > limits.manifestBytes) throw Error('Manifest exceeds bound');
  return validate(JSON.parse(bytes.toString('utf8')));
}
