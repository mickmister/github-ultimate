import { expect, test, vi } from 'vitest';
import { parquetReadObjects } from 'hyparquet';
import { telemetryParquet } from '../src/telemetry-parquet';
import { PiTelemetry } from '../hosted/pi-telemetry';

test('real Parquet preserves OTel identities, exact nanoseconds, parent links and phase metadata', async () => {
  const telemetry = new PiTelemetry(crypto.randomUUID(), crypto.randomUUID());

  await telemetry.measure('phase', 'save', async () => {});
  const data = telemetry.data('success'), spans = data.resourceSpans[0].scopeSpans[0].spans;

  spans[0].startTimeUnixNano = '1780000000000000001'; spans[0].endTimeUnixNano = '1780000000000000009';
  const bytes = await telemetryParquet(data);

  expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('PAR1');
  expect(new TextDecoder().decode(bytes.slice(-4))).toBe('PAR1');
  const rows = await parquetReadObjects({ file: bytes.buffer });

  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ trace_id: telemetry.traceId, name: 'pi.agent.invocation', parent_span_id: null, service_name: 'github-ultimate-pi-web', start_time_ns: 1780000000000000001n, end_time_ns: 1780000000000000009n });
  expect(rows[1]).toMatchObject({ name: 'pi.chat.save', parent_span_id: spans[0].spanId });
  expect(JSON.parse(String(rows[1].attributes_json))).toContainEqual({ key: 'pi.phase.name', value: { stringValue: 'save' } });
});

test('unsupported telemetry fields cannot enter a Parquet export', async () => {
  const data = new PiTelemetry(crypto.randomUUID(), crypto.randomUUID()).data('success');

  await expect(telemetryParquet({ ...data, privatePrompt: 'do not export' } as typeof data)).rejects.toThrow();
});

test('Parquet exports with the Expo UTF-8 decoder installed on native startup', async () => {
  // Expo registers this decoder before App loads; Hermes supplies TextEncoder.
  const { TextDecoder: ExpoTextDecoder } = await import('../mobile/node_modules/expo/src/winter/TextDecoder');
  const data = new PiTelemetry(crypto.randomUUID(), crypto.randomUUID()).data('success');

  try {
    vi.stubGlobal('TextDecoder', ExpoTextDecoder);
    vi.resetModules(); // Exercise the writer's module-level codec constructors too.
    const { telemetryParquet: nativeParquet } = await import('../src/telemetry-parquet');
    const bytes = await nativeParquet(data);
    const rows = await parquetReadObjects({ file: bytes.buffer });

    expect(rows[0]).toMatchObject({ name: 'pi.agent.invocation', trace_id: data.resourceSpans[0].scopeSpans[0].spans[0].traceId });
  } finally { vi.unstubAllGlobals(); }
});
