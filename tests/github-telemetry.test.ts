import { afterEach, expect, test, vi } from 'vitest';
import { parquetReadObjects } from 'hyparquet';
import { MobileTelemetry } from '../src/mobile-telemetry';
import { TelemetrySettings, telemetryPreferencesKey } from '../src/telemetry-settings';
import { githubTelemetryFetch } from '../src/github-telemetry-fetch';
import { createMobileFetch } from '../src/mobile-fetch';
import { S3Connections, type S3ConnectionRecord } from '../src/s3-connections';
import { mobileS3Sign } from '../src/mobile-s3-sign';

afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

function fixture(extension = false, values = new Map<string, string>()) {
  vi.useFakeTimers();
  const telemetry = new MobileTelemetry({ newId: () => crypto.randomUUID(), version: 'test-build', platform: extension ? 'browser' : 'ios', extension });
  const storage = { async getItem(key: string) { return values.get(key) ?? null; }, async setItem(key: string, value: string) { values.set(key, value); } };
  const settings = new TelemetrySettings(storage, telemetry, !extension);

  return { telemetry, settings, values };
}

const record: S3ConnectionRecord = { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'Private R2', endpoint: 'https://account.r2.cloudflarestorage.com/', bucket: 'diagnostics', prefix: 'app/', region: 'auto', addressing: 'path', accessKeyId: 'PRIVATE_ACCESS', secretAccessKey: 'PRIVATE_SECRET', allowRead: true, allowUpload: true, allowOverwrite: false, hostedGrants: [] };

test.each([false, true])('GitHub wire observations become signed, queryable private Parquet (extension=%s)', async extension => {
  const f = fixture(extension), writes: Request[] = [];
  const s3 = new S3Connections({ all: async () => [record], get: async () => record, put: async () => {}, remove: async () => {} }, async input => { writes.push(input as Request);

    return new Response(null); }, undefined, undefined, undefined, mobileS3Sign);

  await f.settings.refresh([record]);
  f.telemetry.configureUpload((id, batch, data) => extension ? s3.extensionTelemetry(id, batch, data) : s3.nativeTelemetry(id, batch, data));
  const actualFetch = vi.fn<typeof fetch>(async () => new Response('PRIVATE_RESPONSE', { status: 403 }));
  const fetcher = extension ? githubTelemetryFetch(actualFetch, f.telemetry, () => f.settings.ready) : createMobileFetch(actualFetch, value => f.telemetry.http(value), 'github');
  const response = await fetcher('https://api.github.com/repos/private/SECRET_PATH?token=SECRET_QUERY', { method: 'POST', headers: { Authorization: 'Bearer SECRET_TOKEN' }, body: 'SECRET_BODY' });

  expect(response.status).toBe(403); expect(await response.text()).toBe('PRIVATE_RESPONSE');
  await f.telemetry.flush();
  expect(writes).toHaveLength(1);
  expect(writes[0].url).toContain(`/app/telemetry/${extension ? 'extension' : 'mobile'}/`);
  expect(writes[0].headers.get('authorization')).toContain('AWS4-HMAC-SHA256');
  const rows = await parquetReadObjects({ file: await writes[0].arrayBuffer() });

  expect(rows).toHaveLength(2);
  expect(rows[1]).toMatchObject({ name: extension ? 'extension.http.request' : 'mobile.http.request', status_code: 2 });
  const text = JSON.stringify(rows, (_key, value) => typeof value === 'bigint' ? String(value) : value);

  expect(text).toContain('github.api'); expect(text).toContain('403');
  expect(text).not.toMatch(/SECRET|PRIVATE_RESPONSE|PRIVATE_ACCESS|PRIVATE_SECRET/);
  await f.settings.update({ enabled: false });
  await fetcher('https://api.github.com/user'); await f.telemetry.flush();
  expect(writes).toHaveLength(1); expect(f.telemetry.snapshot()).toMatchObject({ enabled: false, state: 'disabled', buffered: 0 });
  const restarted = fixture(extension, f.values);

  await restarted.settings.refresh([record]);
  restarted.telemetry.http({ operation: 'github.api', method: 'GET', durationMs: 1, status: 200 });
  expect(restarted.telemetry.snapshot()).toMatchObject({ enabled: false, buffered: 0 });
});

test('opt-out clears pending data and cancels scheduled export; adding connections never re-enables it', async () => {
  const f = fixture(true), upload = vi.fn(async () => ({ key: 'unexpected' }));

  await f.settings.refresh([record]); f.telemetry.configureUpload(upload);
  f.telemetry.http({ operation: 'github.api', method: 'GET', durationMs: 2, status: 200 });
  expect(f.telemetry.snapshot().buffered).toBe(1);
  await f.settings.update({ enabled: false });
  await f.settings.refresh([record, { ...record, id: crypto.randomUUID() }]);
  await vi.advanceTimersByTimeAsync(20000); await f.telemetry.flush();
  expect(upload).not.toHaveBeenCalled(); expect(f.telemetry.snapshot().buffered).toBe(0);
  expect(JSON.parse(f.values.get(telemetryPreferencesKey)!)).toMatchObject({ enabled: false });
});

test.each(['null', JSON.stringify({ id: record.id, name: record.name })])('mobile migrates prior explicit destination/disable choice: %s', async previous => {
  const f = fixture(false, new Map([['alohak:diagnostics-destination:v1', previous]]));

  await f.settings.refresh([record]);
  expect(f.telemetry.snapshot().enabled).toBe(previous !== 'null');
  expect(f.settings.snapshot().destinationId).toBe(previous === 'null' ? undefined : record.id);
});

test('explicit destination removal does not redirect telemetry to another bucket', async () => {
  const f = fixture();

  await f.settings.refresh([record]); await f.settings.update({ destinationId: record.id });
  await f.settings.refresh([{ ...record, id: crypto.randomUUID() }]);
  expect(f.telemetry.snapshot()).toMatchObject({ enabled: true, state: 'unconfigured', destination: undefined });
});

test('transport failures preserve the original error and unrelated origins are not collected', async () => {
  const f = fixture(true), failure = Error('PRIVATE_NETWORK_ERROR');

  await f.settings.refresh([record]);
  const fetcher = githubTelemetryFetch(async () => { throw failure; }, f.telemetry, () => f.settings.ready);

  await expect(fetcher('https://api.github.com/user')).rejects.toBe(failure);
  await expect(fetcher('https://storage.example/file')).rejects.toBe(failure);
  expect(f.telemetry.snapshot().buffered).toBe(1);
});

test('an upload finishing after opt-out cannot restore status or stale drop counters', async () => {
  const f = fixture(true);
  let reject!: (cause: Error) => void;

  await f.settings.refresh([record]);
  f.telemetry.configureUpload(() => new Promise((_resolve, failure) => { reject = failure; }));
  f.telemetry.http({ operation: 'github.api', method: 'GET', durationMs: 1, status: 200 });
  const pending = f.telemetry.flush();

  await Promise.resolve(); await f.settings.update({ enabled: false });
  reject(Error('PRIVATE_UPLOAD_ERROR')); await pending;
  expect(f.telemetry.snapshot()).toMatchObject({ enabled: false, state: 'disabled', buffered: 0, dropped: 0 });
});

test('unreadable saved preferences never silently enable collection', async () => {
  const f = fixture(true, new Map([[telemetryPreferencesKey, 'invalid-json']]));

  await f.settings.refresh([record]);
  f.telemetry.http({ operation: 'github.api', method: 'GET', durationMs: 1, status: 200 });
  expect(f.telemetry.snapshot()).toMatchObject({ enabled: false, state: 'disabled', buffered: 0 });
});
