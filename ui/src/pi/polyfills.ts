import { getRandomValues, randomUUID } from 'expo-crypto';
// Expo installs streams, encoding, URL, AbortSignal and structuredClone. Hermes
// needs a CSPRNG for Pi request/branch IDs, supplied by the OS-backed Expo module.
if (!globalThis.crypto) Object.defineProperty(globalThis, 'crypto', { value: { getRandomValues, randomUUID } });
