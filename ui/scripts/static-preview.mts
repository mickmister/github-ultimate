import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
export function previewPrefix(value = ''): string {
  if (value && !/^\/[A-Za-z0-9_-]+\/previews\/b-[A-Za-z0-9_-]+-[a-f0-9]{16}\/ui$/.test(value)) throw Error('Invalid canonical preview prefix');
  return value;
}
export function staticPreview(directory: string, prefix: string) {
  previewPrefix(prefix);
  const root = resolve(directory);
  return createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url!, 'http://localhost').pathname);
      if (!pathname.startsWith(prefix + '/')) throw Error('Outside preview');
      let path = pathname.slice(prefix.length);
      if (path.endsWith('/')) path += 'index.html';
      else if (!extname(path)) path += '.html';
      const file = resolve(root, '.' + path);
      if (!file.startsWith(root + '/')) throw Error('Invalid path');
      const body = await readFile(file);
      res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.json': 'application/json' } as Record<string, string>)[extname(file)] || 'application/octet-stream');
      res.end(body);
    } catch { res.writeHead(404); res.end('Not found'); }
  });
}
