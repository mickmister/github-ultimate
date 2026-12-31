import { expect, test } from 'vitest';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium, webkit } from '@playwright/test';
import { ArtifactsGitPilot, pilotHTTP, type Measurement } from '../experiments/artifacts/pilot';
import { artifactsHTTPFixture } from './fixtures/artifacts-http';

test('real HTTPS-shaped fetch transport preserves old pins, conflicts and lost push replies', async () => {
  const fixture = await artifactsHTTPFixture();
  const root = await mkdtemp(join(tmpdir(), 'artifacts-client-'));
  const measurements: Measurement[] = [];
  const open = (name: string) => ArtifactsGitPilot.open({ fs, dir: join(root, name), url: fixture.remote, http: pilotHTTP(fixture.remote, 'fixture-token', measurements, true) });

  try {
    const first = await open('first');
    const initial = { operationId: 'create', path: 'documents/review-requests/example/responses/one.json', text: '{"comments":["First 📝"]}\r\n', expected: null };
    const created = await first.save(initial);

    expect(created.status).toBe('published');

    if (created.status !== 'published') throw Error('Initial publication failed.');

    const stale = await open('stale'), current = await open('current');
    const next = { ...initial, operationId: 'update', text: '{"comments":["Second"]}\n', expected: created.version };

    fixture.state.loseNextPush = true;
    const updated = await current.save(next);

    expect(updated.status).toBe('published');
    const pushes = fixture.state.pushes;

    expect(await current.save(next)).toEqual(updated);
    expect(fixture.state.pushes).toBe(pushes);
    await expect(current.save({ ...next, text: 'changed' })).rejects.toThrow('changed input');
    expect((await stale.save({ ...next, operationId: 'stale', text: 'stale overwrite' })).status).toBe('conflict');
    const reader = await open('reader');

    expect((await reader.read(initial.path, created.commit))?.text).toBe(initial.text);
    expect((await reader.read(initial.path))?.text).toBe(next.text);
    expect((await reader.save({ ...initial, operationId: 'duplicate' })).status).toBe('conflict');
    expect(measurements.some(item => item.method === 'POST' && item.sent > 0)).toBe(true);
    expect(JSON.stringify(measurements)).not.toContain('fixture-token');
  } finally { await fixture.close(); await rm(root, { recursive: true, force: true }); }
}, 60_000);

// Keep the experiment's browser installation requirement out of ordinary unit CI.
// The explicit pilot qualification command enables this mandatory browser gate.
test.runIf(process.env.ARTIFACTS_BROWSER_TESTS === '1')('browser bundle performs direct cross-origin Git push with IndexedDB in Chromium and WebKit', async () => {
  const bundle = await build({ entryPoints: ['experiments/artifacts/browser.ts'], bundle: true, write: false, platform: 'browser', format: 'iife', globalName: 'artifactsPilot', target: 'es2022' });
  const fixture = await artifactsHTTPFixture(bundle.outputFiles[0].text);

  try {
    for (const [name, engine] of [['chromium', chromium], ['webkit', webkit]] as const) {
      const browser = await engine.launch({ headless: true });

      try {
        const page = await browser.newPage();
        const errors: string[] = [];

        page.on('pageerror', error => errors.push(error.message));
        await page.goto(fixture.page);
        expect(errors).toEqual([]);
        const result = await page.evaluate(async ({ remote, name }) => {
          const api = (window as unknown as { artifactsPilot: { openBrowserPilot: typeof import('../experiments/artifacts/browser').openBrowserPilot } }).artifactsPilot;
          const { client } = await api.openBrowserPilot(remote, 'fixture-token', `writer-${name}`, true);
          const input = { operationId: name, path: `documents/browser/${name}.md`, text: `# ${name}\n\nDirect browser push.\n`, expected: null };
          const receipt = await client.save(input);
          const { client: reader } = await api.openBrowserPilot(remote, 'fixture-token', `reader-${name}`, true);
          const saved = await reader.read(input.path, receipt.commit);

          return { status: receipt.status, text: saved?.text, expected: input.text };
        }, { remote: fixture.remote, name });

        expect(result.status).toBe('published');
        expect(result.text).toBe(result.expected);
        // Node fetch does not enforce CORS. This proves the browser test really does.
        fixture.state.allowCORS = false;
        const blocked = await page.evaluate(async remote => {
          try { await fetch(`${remote}/info/refs?service=git-upload-pack`, { headers: { Authorization: 'Bearer fixture-token' } });

            return false; }
          catch { return true; }
        }, fixture.remote);

        expect(blocked).toBe(true);
        fixture.state.allowCORS = true;
      } finally { await browser.close(); }
    }

    expect(fixture.state.preflights).toBeGreaterThan(0);
  } finally { await fixture.close(); }
}, 90_000);

test('tokens cannot be placed in remotes and live destinations must be Artifacts', () => {
  expect(() => pilotHTTP('https://x:secret@account.artifacts.cloudflare.net/git/workspace-storage/repo.git', 'token', [])).toThrow();
  expect(() => pilotHTTP('https://example.com/repo.git', 'token', [])).toThrow();
  expect(() => pilotHTTP('https://account.artifacts.cloudflare.net/git/workspace-storage/repo.git', 'token\r\ninjected', [])).toThrow();
});
