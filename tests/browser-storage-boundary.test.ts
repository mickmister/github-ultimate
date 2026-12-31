import { expect, test } from 'vitest';
import { build } from 'esbuild';
import { builtinModules } from 'node:module';
import { ConnectionError, S3ConditionalError } from '../src/connection-errors';
import { ConnectionError as LegacyConnectionError } from '../src/connections';
import { S3ConditionalError as LegacyS3ConditionalError } from '../src/s3-connections';
import { storageOutcomeReply } from '../src/storage-outcome-reply';
import { storageOutcomeSchema, StorageOutcomeError as LegacyStorageOutcomeError } from '../src/storage-outcome';
import { storageReplyError, StorageOutcomeError } from '../src/storage-outcome-error';

test('legacy broker exports preserve canonical error identity and strict outcome metadata', () => {
  expect(LegacyConnectionError).toBe(ConnectionError);
  expect(LegacyS3ConditionalError).toBe(S3ConditionalError);

  for (const outcome of ['conflict', 'denied', 'uncertain'] as const) {
    const error = new LegacyS3ConditionalError(outcome, 'controlled');

    expect(error).toBeInstanceOf(LegacyConnectionError);
    expect(error.name).toBe('ConnectionError');
    expect(storageOutcomeReply(error)).toEqual({ storageOutcome: { version: 1, outcome } });
  }

  expect(storageOutcomeReply(new ConnectionError('denied'))).toEqual({});
  expect(storageOutcomeReply({ outcome: 'denied' })).toEqual({});
  const malformed = new S3ConditionalError('denied', 'controlled');

  Object.assign(malformed, { outcome: 'success', credentials: 'must not copy' });
  expect(storageOutcomeReply(malformed)).toEqual({});
});

test('lightweight incoming parser retains strict schema semantics and error identity', () => {
  expect(LegacyStorageOutcomeError).toBe(StorageOutcomeError);
  const cases: unknown[] = [undefined, null, [], 'denied', {},
    { version: 1, outcome: 'denied', extra: true }, { version: 2, outcome: 'denied' },
    { version: 1, outcome: 'success' }, { outcome: 'denied' },
    ...['conflict', 'denied', 'uncertain'].map(outcome => ({ version: 1, outcome }))];

  for (const metadata of cases) {
    expect(storageReplyError('controlled', metadata, true) instanceof StorageOutcomeError)
      .toBe(storageOutcomeSchema.safeParse(metadata).success);
    expect(storageReplyError('controlled', metadata, false)).not.toBeInstanceOf(StorageOutcomeError);
  }
});

test('actual hosted browser entries bundle without broker runtime or Node imports', async () => {
  const built = await build({
    entryPoints: ['hosted/main.ts', 'hosted/settings.ts', 'hosted/s3.ts', 'hosted/mobile-proof.ts'],
    outdir: 'hosted-dist', entryNames: '[name]-[hash]', chunkNames: 'shared-[hash]',
    splitting: true, bundle: true, platform: 'browser', format: 'esm',
    target: ['chrome120', 'safari16.4'], minify: true, sourcemap: false,
    metafile: true, write: false, define: { __HOSTED_BUILD__: JSON.stringify({ branch: 'test', sha: 'test' }) },
  });
  const inputs = Object.keys(built.metafile!.inputs);

  expect(inputs).toContain('src/mobile-protocol.ts');
  expect(inputs).toContain('src/connection-errors.ts');

  for (const forbidden of ['src/s3-connections.ts', 'src/connections.ts', 'src/mobile-pi.ts', 'src/workflow-canonical.ts']) {
    expect(inputs).not.toContain(forbidden);
  }

  expect(inputs.some(path => path.includes('/devframe/'))).toBe(false);
  const builtins = new Set(builtinModules.flatMap(name => [name, `node:${name}`]));

  for (const output of Object.values(built.metafile!.outputs)) {
    for (const imported of output.imports) {
      expect(imported.path.startsWith('node:') || builtins.has(imported.path)).toBe(false);
      expect(imported.external).not.toBe(true);
    }
  }
}, 30000);
