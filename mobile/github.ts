import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { randomUUID } from 'expo-crypto';
import { fetch as expoFetch } from 'expo/fetch';
import { Connections } from '../src/connections';
import { MobileConnectionStore } from '../src/mobile-connection-store';
import { MobileGitHub } from '../src/mobile-github';
import { openDatabaseAsync } from 'expo-sqlite';
import { SQLiteWorkspaceCacheStore } from '../src/sqlite-workspace-cache';
import { CacheSettingsService } from '../src/cache-settings';
import { WorkspaceCache } from '../src/workspace-cache';
import { VdConnections } from '../src/vd-connections';
import { MobileVdStore } from '../src/mobile-vd-store';
import { createMobileFetch } from '../src/mobile-fetch';
import { nativeTelemetry } from './telemetry';

const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const store = new MobileConnectionStore(AsyncStorage, {
  getItem: key => SecureStore.getItemAsync(key, options),
  setItem: (key, value) => SecureStore.setItemAsync(key, value, options),
  removeItem: key => SecureStore.deleteItemAsync(key, options),
}, randomUUID);
// Expo's fetch has streaming response bodies; RN's legacy fetch does not.
const fetcher = createMobileFetch(expoFetch as unknown as typeof fetch, value => nativeTelemetry.http(value), 'github');

const timeout = (ms: number) => {
  const controller = new AbortController();

  setTimeout(() => controller.abort(), ms);

  return controller.signal;
};

export const workspaceCache = new WorkspaceCache(new SQLiteWorkspaceCacheStore(openDatabaseAsync('alohak-workspace-cache-v1.db')), new CacheSettingsService(AsyncStorage));
export const vd = new VdConnections(new MobileVdStore(AsyncStorage, {
  getItem: key => SecureStore.getItemAsync(key, options),
  setItem: (key, value) => SecureStore.setItemAsync(key, value, options),
  removeItem: key => SecureStore.deleteItemAsync(key, options),
}, randomUUID), fetcher, undefined, randomUUID);
export const github = new MobileGitHub(new Connections(store, fetcher, Date.now, randomUUID, timeout, workspaceCache, undefined, vd));
