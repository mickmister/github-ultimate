import { createServer } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Real Git receive/upload-pack over HTTP, not a mocked Git result. Synthetic
 * credentials and data only. The second hostname makes browser calls cross-origin. */
export async function artifactsHTTPFixture(bundle = '') {
  const root = await mkdtemp(join(tmpdir(), 'artifacts-http-'));

  execFileSync('git', ['init', '--bare', '--initial-branch=main', join(root, 'pilot.git')], { stdio: 'ignore' });
  execFileSync('git', ['--git-dir', join(root, 'pilot.git'), 'config', 'http.receivepack', 'true']);
  const state = { loseNextPush: false, allowCORS: true, preflights: 0, pushes: 0 };
  const server = createServer((request, response) => {
    const path = new URL(request.url!, 'http://fixture').pathname;

    if (path === '/') { response.setHeader('content-type', 'text/html'); response.end('<!doctype html><title>Git transport fixture</title><script src="/pilot.js"></script>');

      return; }

    if (path === '/pilot.js') { response.setHeader('content-type', 'application/javascript; charset=utf-8'); response.end(bundle);

      return; }

    const origin = request.headers.origin;

    if (state.allowCORS && origin) {
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Vary', 'Origin');
      response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      response.setHeader('Access-Control-Allow-Headers', 'authorization, content-type, git-protocol');
    }

    if (request.method === 'OPTIONS') { state.preflights++; response.writeHead(204); response.end();

      return; }

    if (request.headers.authorization !== 'Bearer fixture-token') { response.writeHead(401); response.end();

      return; }

    const parsed = new URL(request.url!, 'http://fixture');
    const chunks: Buffer[] = [];
    const child = spawn('git', ['http-backend'], { env: { ...process.env, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: '1',
      PATH_INFO: parsed.pathname, QUERY_STRING: parsed.search.slice(1), REQUEST_METHOD: request.method!,
      CONTENT_TYPE: request.headers['content-type'] ?? '', CONTENT_LENGTH: request.headers['content-length'] ?? '',
      REMOTE_USER: 'fixture', SERVER_PROTOCOL: 'HTTP/1.1' }, stdio: ['pipe', 'pipe', 'pipe'] });

    request.pipe(child.stdin);
    child.stdin.on('error', () => {});
    child.stdout.on('data', chunk => chunks.push(chunk));
    child.stderr.resume();
    child.on('error', () => { response.writeHead(500); response.end(); });
    child.on('close', () => {
      const output = Buffer.concat(chunks), boundary = output.indexOf('\r\n\r\n');

      if (boundary < 0) { response.writeHead(500); response.end();

        return; }

      if (path.endsWith('/git-receive-pack')) {
        state.pushes++;

        if (state.loseNextPush) { state.loseNextPush = false; response.destroy();

          return; }
      }

      let status = 200;

      for (const line of output.subarray(0, boundary).toString().split('\r\n')) {
        const colon = line.indexOf(':');

        if (colon < 0) continue;

        const name = line.slice(0, colon), value = line.slice(colon + 1).trim();

        if (name.toLowerCase() === 'status') status = Number(value.split(' ')[0]);
        else response.setHeader(name, value);
      }

      response.writeHead(status); response.end(output.subarray(boundary + 4));
    });
  });

  await new Promise<void>(resolve => server.listen(0, '0.0.0.0', resolve));
  const port = (server.address() as { port: number }).port;

  return { state, remote: `http://127.0.0.1:${port}/pilot.git`, page: `http://localhost:${port}/`,
    async close() { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(root, { recursive: true, force: true }); } };
}
