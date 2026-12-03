import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { unzipSync } from 'fflate';
import { loadManifest, readBounded, hash } from './manifest.ts';

const root = resolve(process.argv[2] ?? '');
if (!process.argv[2]) throw Error('Usage: check-media.ts <private run directory>');
const manifest = await loadManifest(root);
let videos = 0, traces = 0;
for (const file of manifest.files) {
  const bytes = await readBounded(root, file.path);
  if (bytes.length !== file.size || hash(bytes) !== file.sha256) throw Error('Manifest content mismatch');
  if (file.path.endsWith('.webm')) {
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-show_entries', 'stream=codec_name', '-of', 'json', resolve(root, file.path)], { encoding: 'utf8', timeout: 15000 }));
    if (!(Number(probe.format.duration) > 0) || !probe.streams.some((s: { codec_name: string }) => s.codec_name === 'vp9')) throw Error('Unplayable video');
    videos++;
  }
  if (file.path.endsWith('/trace.zip')) {
    const entries = unzipSync(bytes);
    let records = 0;
    for (const [name, data] of Object.entries(entries)) if (name.endsWith('.trace')) {
      for (const line of Buffer.from(data).toString('utf8').trim().split('\n')) { JSON.parse(line); records++; }
    }
    if (!records) throw Error('Empty trace'); traces++;
  }
}
if (!videos || !traces) throw Error('Missing failure media');
// Local media checks and remote receipt health are deliberately different facts.
let publication = 'not-recorded';
try { publication = JSON.parse(await readFile(resolve(root, 'publication.json'), 'utf8')).status; } catch { /* Direct Playwright invocation. */ }
console.log(JSON.stringify({ videos, traces, hashAndSize: 'verified-local', publication }));
