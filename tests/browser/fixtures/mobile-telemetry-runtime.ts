import { MobileTelemetry } from '../../../src/mobile-telemetry';
import type { PublicS3Connection } from '../../../src/s3-protocol';
import { pi } from './mobile-chatgpt-pi';
import { TelemetrySettings } from '../../../src/telemetry-settings';

export const nativeTelemetry = new MobileTelemetry({ newId: () => crypto.randomUUID(), platform: 'ios', version: 'fixture-build', delayMs: 60000 });
nativeTelemetry.configureUpload((destination, batch, data) => pi.s3.nativeTelemetry(destination, batch, data));
const values = new Map<string, string>();

export const telemetrySettings = new TelemetrySettings({ getItem: async key => values.get(key) ?? null, setItem: async (key, value) => { values.set(key, value); } }, nativeTelemetry);
export const telemetryReady = telemetrySettings.ready;
void telemetryReady.then(() => nativeTelemetry.event('active'));

export async function selectTelemetryStorage(connection?: PublicS3Connection) { await telemetrySettings.update(connection ? { enabled: true, destinationId: connection.id } : { enabled: false }); }

(window as any).__nativeTelemetry = nativeTelemetry;
