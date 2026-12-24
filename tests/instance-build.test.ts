import { afterEach, expect, test } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileInstanceDescriptor, INSTANCE_CONFIG_MAX_BYTES } from '../src/instance-config';
import { instanceDescriptor } from './fixtures/instance-config';
// Build helpers intentionally run under Node, not the browser runtime.
// @ts-expect-error Build scripts are JavaScript without generated declarations.
import { readInstanceBuild, emitInstanceBuild } from '../scripts/instance-build.mjs';

const directories: string[] = [];

afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

test('build uses declared standalone/root paths and emits the exact compiled descriptor', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'instance-build-'));

  directories.push(directory);
  const input = join(directory, 'input.json');
  const descriptor = instanceDescriptor();

  await writeFile(input, JSON.stringify(descriptor));
  const instance = await readInstanceBuild(input);

  expect(instance.basePath).toBe('/team/pi-web');
  await emitInstanceBuild(directory, instance);
  expect(await readFile(join(directory, 'instance.json'), 'utf8')).toBe(compileInstanceDescriptor(descriptor));
  await expect(emitInstanceBuild(directory, instance)).rejects.toThrow();
  descriptor.application.basePath = '/';
  await writeFile(input, JSON.stringify(descriptor));
  expect((await readInstanceBuild(input)).basePath).toBe('');
  expect(await readInstanceBuild(undefined)).toBeUndefined();
});

test('explicit invalid/missing/oversized instance configuration cannot select a legacy fallback', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'instance-build-'));

  directories.push(directory);
  const input = join(directory, 'input.json');

  await expect(readInstanceBuild('')).rejects.toThrow();
  await expect(readInstanceBuild(join(directory, 'missing.json'))).rejects.toThrow();

  for (const text of ['{"secret":"do-not-echo"}', ' '.repeat(INSTANCE_CONFIG_MAX_BYTES + 1), '<html>']) {
    await writeFile(input, text);
    await expect(readInstanceBuild(input)).rejects.toThrow();
  }

  await expect(readFile(join(directory, 'instance.json'))).rejects.toThrow();
});
