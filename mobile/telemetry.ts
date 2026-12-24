import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';
import { MobileTelemetry } from '../src/mobile-telemetry';
import type { PublicS3Connection } from '../src/s3-protocol';

const key = 'alohak:diagnostics-destination:v1';

export const nativeTelemetry = new MobileTelemetry({ newId: randomUUID, version: String(Constants.expoConfig?.extra?.buildCommit ?? 'unavailable'), platform: Platform.OS });
export const telemetryReady = AsyncStorage.getItem(key).then(raw => {
  if (!raw) return;

  const value = JSON.parse(raw);

  if (typeof value?.id === 'string' && /^[a-f0-9-]{36}$/i.test(value.id) && typeof value.name === 'string') nativeTelemetry.setDestination({ id: value.id, name: value.name });
}).catch(() => {});

export async function selectTelemetryStorage(connection?: PublicS3Connection) {
  const destination = connection ? { id: connection.id, name: connection.name } : undefined;

  if (connection && (!connection.allowUpload || connection.allowOverwrite)) throw Error('Mobile diagnostics needs uploads enabled and overwrites disabled.');

  await AsyncStorage.setItem(key, JSON.stringify(destination ?? null));
  nativeTelemetry.setDestination(destination);
}
