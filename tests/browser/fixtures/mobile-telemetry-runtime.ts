import { MobileTelemetry } from '../../../src/mobile-telemetry';
import type { PublicS3Connection } from '../../../src/s3-protocol';
import { pi } from './mobile-chatgpt-pi';

export const nativeTelemetry = new MobileTelemetry({ newId: () => crypto.randomUUID(), platform: 'ios', version: 'fixture-build', delayMs: 60000 });
nativeTelemetry.configureUpload((destination, batch, data) => pi.s3.nativeTelemetry(destination, batch, data));
nativeTelemetry.event('active');
export const telemetryReady = Promise.resolve();

export async function selectTelemetryStorage(connection?: PublicS3Connection) { nativeTelemetry.setDestination(connection ? { id: connection.id, name: connection.name } : undefined); }

(window as any).__nativeTelemetry = nativeTelemetry;
