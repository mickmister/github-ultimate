import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ArtifactsGitPilot, pilotHTTP, type Measurement } from './pilot.ts';

// Use a disposable pre-provisioned repo; this command never creates an account,
// namespace or token. Do not point it at an existing production document repo.
const remote = process.env.ARTIFACTS_PILOT_REMOTE;
const token = process.env.ARTIFACTS_PILOT_TOKEN;

if (!remote || !token) throw Error('Configure ARTIFACTS_PILOT_REMOTE and ARTIFACTS_PILOT_TOKEN through the secret store.');

if (process.env.ARTIFACTS_PILOT_DISPOSABLE !== '1') throw Error('Set ARTIFACTS_PILOT_DISPOSABLE=1 for an explicitly disposable repository.');

const dir = await mkdtemp(join(tmpdir(), 'artifacts-pilot-'));
const measurements: Measurement[] = [];
const started = performance.now();

try {
  const client = await ArtifactsGitPilot.open({ fs, dir: join(dir, 'writer'), url: remote, http: pilotHTTP(remote, token, measurements) });
  const id = randomUUID();
  const path = `documents/pilot/${id}.md`, text = `# Isomorphic Git transport proof\n\n${id}\n`;
  const receipt = await client.save({ operationId: id, path, text, expected: null });

  if (receipt.status !== 'published') throw Error('Publication not verified. Retain the disposable repository for inspection.');

  const reader = await ArtifactsGitPilot.open({ fs, dir: join(dir, 'reader'), url: remote, http: pilotHTTP(remote, token, measurements) });
  const read = await reader.read(path, receipt.commit);

  if (read?.text !== text || read.version !== receipt.version) throw Error('Independent readback failed.');

  console.log(JSON.stringify({ transport: 'isomorphic-git/fetch', browserCORSVerified: false, receipt, milliseconds: performance.now() - started, measurements }));
} catch {
  console.error('Artifacts pilot did not complete. No credential-bearing error details were printed.');
  process.exitCode = 1;
} finally { await rm(dir, { recursive: true, force: true }); }
