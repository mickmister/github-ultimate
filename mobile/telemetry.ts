import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';
import { MobileTelemetry } from '../src/mobile-telemetry';
import type { PublicS3Connection } from '../src/s3-protocol';
import { TelemetrySettings } from '../src/telemetry-settings';

export const nativeTelemetry = new MobileTelemetry({ newId: randomUUID, version: String(Constants.expoConfig?.extra?.buildCommit ?? 'unavailable'), platform: Platform.OS });
export const telemetrySettings = new TelemetrySettings(AsyncStorage, nativeTelemetry, true);
export const telemetryReady = telemetrySettings.ready;

export async function selectTelemetryStorage(connection?: PublicS3Connection) {
  if (connection && (!connection.allowUpload || connection.allowOverwrite)) throw Error('Mobile diagnostics needs uploads enabled and overwrites disabled.');

  await telemetrySettings.update(connection ? { enabled: true, destinationId: connection.id } : { enabled: false });
}
