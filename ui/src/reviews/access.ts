import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { randomUUID } from 'expo-crypto';
import { fetch as expoFetch } from 'expo/fetch';
import { Connections } from '../../../src/connections';
import { MobileConnectionStore } from '../../../src/mobile-connection-store';
import { MobileGitHub } from '../../../src/mobile-github';
import { createMobileFetch } from '../../../src/mobile-fetch';
import type { HostedRequest } from '../../../src/hosted-protocol';

// Fixed app-owned principal, not a deployment selected by a link or content.
// Grants remain explicit in native settings and reuse shared revocation checks.
export const reviewPrincipal = 'https://alohak-v3.invalid/reviews/';
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const store = new MobileConnectionStore(AsyncStorage, {
  getItem: key => SecureStore.getItemAsync(key, options),
  setItem: (key, value) => SecureStore.setItemAsync(key, value, options),
  removeItem: key => SecureStore.deleteItemAsync(key, options),
}, randomUUID);

const timeout = (ms: number) => {
  const controller = new AbortController();

  setTimeout(() => controller.abort(), ms);

  return controller.signal;
};

// This separate bundle has no legacy vault imports, persistent cache migration,
// or new diagnostics exporter. createMobileFetch preserves shared request policy.
export const reviewGitHub = new MobileGitHub(new Connections(store, createMobileFetch(expoFetch as unknown as typeof fetch), Date.now, randomUUID, timeout));

export function reviewSend<T>(request: HostedRequest, current: () => boolean = () => true): Promise<T> {
  return reviewGitHub.hosted(reviewPrincipal, request, current) as Promise<T>;
}
