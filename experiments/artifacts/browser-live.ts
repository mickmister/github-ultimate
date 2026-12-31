import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import { chromium, webkit } from '@playwright/test';
import { pilotHTTP } from './pilot.ts';

// Tokens stay in headers. Browser traces, screenshots and video are not enabled.
const remote = process.env.ARTIFACTS_PILOT_REMOTE;
const token = process.env.ARTIFACTS_PILOT_TOKEN;

if (!remote || !token || process.env.ARTIFACTS_PILOT_DISPOSABLE !== '1') throw Error('Configure a disposable Artifacts remote and short-lived repository token through the secret store.');

pilotHTTP(remote, token, []);
const bundle = await build({ entryPoints: ['experiments/artifacts/browser.ts'], bundle: true, write: false, platform: 'browser', format: 'iife', globalName: 'artifactsPilot', target: 'es2022' });
const server = createServer((request, response) => {
  response.setHeader('Cache-Control', 'no-store');

  if (request.url === '/pilot.js') { response.setHeader('Content-Type', 'application/javascript; charset=utf-8'); response.end(bundle.outputFiles[0].text); }
  else { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end('<!doctype html><title>Artifacts transport probe</title><script src="/pilot.js"></script>'); }
});

await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const port = (server.address() as { port: number }).port;

try {
  for (const [name, engine] of [['chromium', chromium], ['webkit', webkit]] as const) {
    const browser = await engine.launch({ headless: true });

    try {
      const page = await browser.newPage();

      await page.goto(`http://127.0.0.1:${port}/`);
      const result = await page.evaluate(async ({ remote, token, id }) => {
        const api = (window as unknown as { artifactsPilot: { openBrowserPilot: typeof import('./browser').openBrowserPilot } }).artifactsPilot;
        const started = performance.now();
        const writer = await api.openBrowserPilot(remote, token, `write-${id}`);
        const path = `documents/pilot/${id}.md`, text = `# Browser Artifacts proof\n\n${id}\n`;
        const receipt = await writer.client.save({ operationId: id, path, text, expected: null });

        if (receipt.status !== 'published') throw Error('Publication not verified.');

        const reader = await api.openBrowserPilot(remote, token, `read-${id}`);
        const read = await reader.client.read(path, receipt.commit);

        if (read?.text !== text || read.version !== receipt.version) throw Error('Independent browser readback failed.');

        return { receipt, milliseconds: performance.now() - started, measurements: [...writer.measurements, ...reader.measurements] };
      }, { remote, token, id: randomUUID() });

      console.log(JSON.stringify({ browser: name, source: 'local bundled experiment', corsOrigin: 'loopback (not hosted app origin)', directCloudflareBrowserPushVerified: true, ...result }));
    } finally { await browser.close(); }
  }
} catch {
  console.error('Live browser Artifacts proof did not complete. Check CORS, access and network; no credential-bearing error details were printed.');
  process.exitCode = 1;
} finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
