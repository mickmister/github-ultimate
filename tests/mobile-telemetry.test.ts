import { afterEach, expect, test, vi } from 'vitest';
import { parquetReadObjects } from 'hyparquet';
import { MobileTelemetry } from '../src/mobile-telemetry';
import { piTelemetrySchema, type PiTelemetryData } from '../src/pi-telemetry-protocol';
import { S3Connections, type S3ConnectionRecord } from '../src/s3-connections';
import { mobileS3Sign } from '../src/mobile-s3-sign';

afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

function fixture() {
  vi.useFakeTimers();
  let time = 1780000000000;
  const telemetry = new MobileTelemetry({ newId: () => crypto.randomUUID(), now: () => time++, platform: 'ios', version: 'a'.repeat(40) });
  const exports: { destination: string; id: string; data: PiTelemetryData }[] = [];

  telemetry.configureUpload(async (destination, id, data) => { exports.push({ destination, id, data });

    return { key: 'telemetry/mobile/export.parquet' }; });

  return { telemetry, exports };
}

test('native diagnostics are bounded OTel batches with explicit destination, build and platform', async () => {
  const f = fixture();

  for (let i = 0; i < 150; i++) f.telemetry.http({ operation: 's3.list', method: 'GET', durationMs: 12, status: i === 0 ? 501 : 200 });
  expect(f.telemetry.snapshot()).toMatchObject({ state: 'unconfigured', buffered: 128, dropped: 22 });
  await f.telemetry.flush(); expect(f.exports).toHaveLength(0);
  f.telemetry.setDestination({ id: crypto.randomUUID(), name: 'R2' });
  await f.telemetry.flush();
  const data = piTelemetrySchema.parse(f.exports[0].data), spans = data.resourceSpans[0].scopeSpans[0].spans;

  expect(spans).toHaveLength(129);
  expect(spans[0]).toMatchObject({ name: 'mobile.app.batch', attributes: expect.arrayContaining([{ key: 'mobile.batch.id', value: { stringValue: f.exports[0].id } }, { key: 'pi.dropped_spans', value: { intValue: '22' } }]) });
  expect(spans[1]).toMatchObject({ name: 'mobile.http.request', status: { code: 2 }, parentSpanId: spans[0].spanId });
  expect(spans[1].attributes).toContainEqual({ key: 'http.response.status_code', value: { stringValue: '501' } });
  expect(data.resourceSpans[0].resource.attributes).toContainEqual({ key: 'mobile.platform', value: { stringValue: 'ios' } });
  expect(f.telemetry.snapshot()).toMatchObject({ state: 'saved', buffered: 0, dropped: 22 });
});

test('native export failure is non-fatal, redacted and counted in the next successful batch', async () => {
  const f = fixture();

  f.telemetry.configureUpload(async () => { throw Error('SECRET_HEADER reflected by provider'); });
  f.telemetry.setDestination({ id: crypto.randomUUID(), name: 'R2' });
  f.telemetry.event('background'); await f.telemetry.flush();
  expect(f.telemetry.snapshot()).toMatchObject({ state: 'failed', dropped: 1 });
  expect(JSON.stringify(f.telemetry.snapshot())).not.toContain('SECRET_HEADER');
  f.telemetry.configureUpload(async (destination, id, data) => { f.exports.push({ destination, id, data });

    return { key: 'recovered.parquet' }; });
  f.telemetry.event('active'); await f.telemetry.flush();
  expect(f.exports[0].data.resourceSpans[0].scopeSpans[0].spans[0].attributes).toContainEqual({ key: 'pi.dropped_spans', value: { intValue: '1' } });
});

test('events arriving during an upload stay in a separate trace and concurrent flushes do not duplicate writes', async () => {
  const f = fixture(); let finish!: () => void;

  f.telemetry.configureUpload(async (destination, id, data) => { f.exports.push({ destination, id, data }); await new Promise<void>(resolve => { finish = resolve; });

    return { key: 'batch.parquet' }; });
  f.telemetry.setDestination({ id: crypto.randomUUID(), name: 'R2' }); f.telemetry.event('active');
  const pending = f.telemetry.flush();

  await Promise.resolve();
  f.telemetry.event('background'); const second = f.telemetry.flush();

  expect(f.exports).toHaveLength(1); expect(f.telemetry.snapshot().buffered).toBe(1);
  finish(); await Promise.all([pending, second]);
  f.telemetry.configureUpload(async (destination, id, data) => { f.exports.push({ destination, id, data });

    return { key: 'second.parquet' }; });
  await f.telemetry.flush();
  expect(f.exports).toHaveLength(2); expect(f.exports[0].id).not.toBe(f.exports[1].id);
});

test('the trusted native S3 exporter writes queryable Parquet, while the page cannot claim native telemetry', async () => {
  const f = fixture(), writes: Request[] = [];
  let record: S3ConnectionRecord = { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'R2', endpoint: 'https://account.r2.cloudflarestorage.com/', bucket: 'diagnostics', prefix: 'pilot/', region: 'auto', addressing: 'path', accessKeyId: 'PRIVATE_ACCESS', secretAccessKey: 'PRIVATE_SECRET', allowRead: true, allowUpload: true, allowOverwrite: false, hostedGrants: [{ origin: 'https://app.example', subpath: '/' }] };
  const s3 = new S3Connections({ all: async () => [record], get: async () => record, put: async value => { record = value; }, remove: async () => {} }, async input => { writes.push(input as Request);

    return new Response(null); }, undefined, undefined, undefined, mobileS3Sign);

  f.telemetry.configureUpload((destination, batch, data) => s3.nativeTelemetry(destination, batch, data));
  f.telemetry.setDestination({ id: record.id, name: record.name }); f.telemetry.http({ operation: 's3.list', method: 'GET', durationMs: 20, status: 501 });
  await f.telemetry.flush();
  expect(f.telemetry.snapshot()).toMatchObject({ state: 'saved', key: expect.stringContaining('/telemetry/mobile/') });
  expect(writes[0].headers.get('Content-Type')).toBe('application/vnd.apache.parquet');
  const rows = await parquetReadObjects({ file: await writes[0].arrayBuffer() });

  expect(rows).toHaveLength(2); expect(rows[0]).toMatchObject({ service_name: 'github-ultimate-mobile', name: 'mobile.app.batch' });
  const captured = fixture();

  captured.telemetry.setDestination({ id: record.id, name: record.name }); captured.telemetry.event('active'); await captured.telemetry.flush();
  const batch = captured.exports[0];

  await expect(s3.handleHosted('https://app.example/', { operation: 's3PiTelemetry', id: record.id, revision: record.revision, sessionId: batch.id, base64: btoa(JSON.stringify(batch.data)) })).rejects.toThrow('host entry point');
  record.allowUpload = false;
  await expect(s3.nativeTelemetry(record.id, batch.id, batch.data)).rejects.toThrow('uploads enabled');
  expect(writes).toHaveLength(1);
});
