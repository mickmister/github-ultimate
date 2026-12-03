import { test, expect } from 'vitest';
import { mkdtemp, writeFile, rm, mkdir, symlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { collect, validate, loadManifest, readBounded, limits } from '../cli/browser/manifest';
const identity = { source: 'b'.repeat(40), run: 'local-fixture', attempt: '1' };
const file = { path: 'results/context-0/trace.zip', size: 1, sha256: 'a'.repeat(64) };
test.each(['../private', '/absolute', 'a/../../b', 'a\\b', 'a//b', 'a/./b', 'x:drive', 'a\u0000b'])('rejects unsafe path %j', path => {
  expect(() => validate({ schemaVersion: 1, ...identity, files: [{ ...file, path }] })).toThrow();
});
test('bounds count, size, total, identity and duplicate names', () => {
  const m = { schemaVersion: 1, ...identity, files: [file] };
  expect(validate(m)).toEqual(m);
  expect(() => validate({ ...m, source: 'model-asserted' })).toThrow();
  expect(() => validate({ ...m, files: [file, file] })).toThrow();
  expect(() => validate({ ...m, files: [{ ...file, size: limits.fileBytes + 1 }] })).toThrow();
  expect(() => validate({ ...m, files: Array.from({ length: 257 }, (_, i) => ({ ...file, path: String(i) })) })).toThrow();
  expect(() => validate({ ...m, files: Array.from({ length: 5 }, (_, i) => ({ ...file, path: String(i), size: limits.fileBytes })) })).toThrow();
});
test('bounded collection rejects ancestor symlinks and oversized manifests', async () => {
  const root = await mkdtemp(join(homedir(), 'manifest-test-'));
  try {
    await mkdir(join(root, 'results')); await writeFile(join(root, 'results/test.json'), '{}');
    const m = await collect(root, identity);
    expect(m.files).toHaveLength(1); expect(m.files[0].size).toBe(2);
    await writeFile(join(root, 'manifest.json'), JSON.stringify(m));
    expect(await loadManifest(root)).toEqual(m);
    await symlink(join(root, 'results'), join(root, 'escape'));
    await expect(readBounded(root, 'escape/test.json')).rejects.toThrow('symlink');
    await expect(collect(root, identity)).rejects.toThrow('symlink');
    await writeFile(join(root, 'manifest.json'), ' '.repeat(limits.manifestBytes + 1));
    await expect(loadManifest(root)).rejects.toThrow('bound');
  } finally { await rm(root, { recursive: true, force: true }); }
});
