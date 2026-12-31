import LightningFS from '@isomorphic-git/lightning-fs';
import { Buffer } from 'buffer';
import { ArtifactsGitPilot, pilotHTTP, type Measurement } from './pilot';

// isomorphic-git 1.45.7's StreamReader still expects the Buffer global in web bundles.
if (typeof globalThis.Buffer === 'undefined') Object.assign(globalThis, { Buffer });

/** Token stays in this closure and request headers, never URLs or IndexedDB. */
export async function openBrowserPilot(remote: string, token: string, database: string, localTest = false) {
  const fs = new LightningFS(database);
  const measurements: Measurement[] = [];
  const client = await ArtifactsGitPilot.open({ fs, dir: '/repo', url: remote, http: pilotHTTP(remote, token, measurements, localTest) });

  return { client, measurements };
}
