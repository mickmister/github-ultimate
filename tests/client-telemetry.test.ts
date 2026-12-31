import { expect, test } from 'vitest';
import { ClientTelemetry } from '../src/client-telemetry';
import { piTelemetrySchema } from '../src/pi-telemetry-protocol';

test('snapshot freezes active work, bounds rolling spans and reports loss without retaining exception text', async () => {
  const telemetry = new ClientTelemetry('build-sha');
  const finish = telemetry.start('client.runtime.load');
  const before = telemetry.data();

  expect(before.resourceSpans[0].scopeSpans[0].spans[1].attributes).toContainEqual({ key: 'pi.outcome', value: { stringValue: 'in_progress' } });
  finish();
  expect(before.resourceSpans[0].scopeSpans[0].spans[1].attributes).toHaveLength(1);
  await expect(telemetry.measure('client.preferences.restore', async () => { throw Error('private-token and https://secret.example/'); })).rejects.toThrow('private-token');
  for (let i = 0; i < 300; i++) telemetry.start('client.transport.request', undefined, 's3')();
  const data = piTelemetrySchema.parse(telemetry.data());

  expect(data.resourceSpans[0].scopeSpans[0].spans).toHaveLength(129);
  expect(telemetry.snapshot()).toEqual({ buffered: 128, active: 0, dropped: 174 });
  expect(JSON.stringify(data)).not.toMatch(/private-token|secret.example/);
  expect(new TextEncoder().encode(JSON.stringify(data)).length).toBeLessThan(128 * 1024);
});

test('clear drops old in-flight completions and collection continues without an upload', () => {
  const telemetry = new ClientTelemetry(), finish = telemetry.start('client.runtime.load');

  telemetry.clear(); finish();
  expect(telemetry.snapshot()).toEqual({ buffered: 0, active: 0, dropped: 0 });
  for (let i = 0; i < 150; i++) telemetry.start('client.conversations.list');
  expect(telemetry.snapshot()).toEqual({ buffered: 0, active: 128, dropped: 22 });
  expect(piTelemetrySchema.parse(telemetry.data()).resourceSpans[0].scopeSpans[0].spans).toHaveLength(129);
});
