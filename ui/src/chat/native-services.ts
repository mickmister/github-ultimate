import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { fetch as expoFetch } from 'expo/fetch';
import { z } from 'zod';
import { MobilePiStore } from '../../../src/mobile-pi-store';
import { S3Connections } from '../../../src/s3-connections';
import { InferenceConnections } from '../../../src/inference-connections';
import { s3ConfigurationSchema } from '../../../src/s3-protocol';
import { mobileInferenceRecordSchema, mobileInferenceSecretFields } from '../../../src/mobile-inference-record';
import { mobileS3Sign } from '../../../src/mobile-s3-sign';
import { createMobileFetch } from '../../../src/mobile-fetch';

// New bundle identity has its own vault. Deliberate setup, never legacy auto-import.
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const vault = { getItem: (key: string) => SecureStore.getItemAsync(key, options), setItem: (key: string, value: string) => SecureStore.setItemAsync(key, value, options), removeItem: (key: string) => SecureStore.deleteItemAsync(key, options) };
const identity = { id: z.string().uuid(), revision: z.string().uuid(), hostedGrants: z.array(z.object({ origin: z.string(), subpath: z.string() }).strict()) };
const storage = new MobilePiStore('s3', AsyncStorage, vault, Crypto.randomUUID, s3ConfigurationSchema.extend(identity).strict(), ['accessKeyId', 'secretAccessKey', 'sessionToken']);
const inference = new MobilePiStore('inference', AsyncStorage, vault, Crypto.randomUUID, mobileInferenceRecordSchema, mobileInferenceSecretFields);
const fetcher = createMobileFetch(expoFetch as unknown as typeof fetch);

const timeout = (ms: number) => { const controller = new AbortController();

  setTimeout(() => controller.abort(), ms);

  return controller.signal; };

const combine = (signals: AbortSignal[]) => {
  const controller = new AbortController();

  const abort = () => { controller.abort(); for (const signal of signals) signal.removeEventListener('abort', abort); };

  for (const signal of signals) { if (signal.aborted) { abort(); break; }

    signal.addEventListener('abort', abort, { once: true }); }

  return controller.signal;
};

export const nativeServices = {
  s3: new S3Connections(storage, fetcher, undefined, undefined, Crypto.randomUUID, mobileS3Sign, timeout),
  inference: new InferenceConnections(inference, fetcher, undefined, Crypto.randomUUID, timeout, combine),
};

// Expo Router initializes Expo's Winter runtime (TextDecoder, structuredClone,
// streams/fetch); Hermes/RN supply TextEncoder, base64 and AbortController.
// A partial crypto global is possible: fill missing methods, not just the object.
if (!globalThis.crypto) Object.defineProperty(globalThis, 'crypto', { value: {} });

if (!globalThis.crypto.randomUUID) Object.defineProperty(globalThis.crypto, 'randomUUID', { value: Crypto.randomUUID });

if (!globalThis.crypto.getRandomValues) Object.defineProperty(globalThis.crypto, 'getRandomValues', { value: Crypto.getRandomValues });
