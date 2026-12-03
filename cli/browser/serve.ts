import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { createHash } from 'node:crypto';

const root = resolve(process.env.PI_WEB_BUILD_DIR ?? 'hosted-dist/pi-web');
const { basePath } = JSON.parse(await readFile(resolve(root, 'build.json'), 'utf8'));
const id = createHash('sha256').update(resolve('.')).digest('hex').slice(0, 4);
const port = Number(process.env.PORT ?? 31000 + parseInt(id, 16) % 20000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('PORT must be 1..65535');
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.gz': 'application/gzip' };
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url!, 'http://localhost').pathname);
    if (!pathname.startsWith(basePath)) { response.writeHead(302, { Location: basePath }); response.end(); return; }
    let path = resolve(root, pathname.slice(basePath.length));
    if (path !== root && !path.startsWith(root + sep)) { response.writeHead(403); response.end(); return; }
    if ((await stat(path)).isDirectory()) path = resolve(path, 'index.html');
    response.writeHead(200, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    response.end(await readFile(path));
  } catch { response.writeHead(404); response.end(); }
});
server.listen(port, '127.0.0.1', () => console.log(`Pi Web preview http://127.0.0.1:${port}${basePath} (real runtime; configure native/extension grants separately)`));
const stop = () => { server.close(); server.closeAllConnections(); };
process.once('SIGINT', stop); process.once('SIGTERM', stop);
