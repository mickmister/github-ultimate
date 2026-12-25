import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

/** Check emitted HTML resource references at their real nested Pages location.
 * This is not a replacement for a browser navigation/hydration smoke test. */
export async function validateStaticExport(directory: string, basePath: string): Promise<number> {
  const root = resolve(directory);
  let pages = 0;

  async function walk(relative = '') {
    for (const entry of await readdir(join(root, relative), { withFileTypes: true })) {
      const name = join(relative, entry.name);

      if (entry.isDirectory()) { await walk(name); continue; }

      if (!entry.isFile() || !name.endsWith('.html')) continue;

      pages++;
      const html = await readFile(join(root, name), 'utf8');

      for (const match of html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)=["']([^"']+)["']/gi)) {
        const resource = match[1];

        if (/^(?:https?:|data:|#|\/\/)/.test(resource)) continue;

        const url = new URL(resource, `https://static.invalid${basePath}/${name.split(sep).join('/')}`);

        if (!url.pathname.startsWith(`${basePath}/`)) throw Error('Static asset escapes preview base path');

        const asset = resolve(root, decodeURIComponent(url.pathname.slice(basePath.length + 1)));

        if (!asset.startsWith(`${root}${sep}`) || !(await stat(asset)).isFile()) throw Error('Missing or invalid static asset');
      }
    }
  }

  await walk();

  if (!(await stat(join(root, 'index.html'))).isFile() || pages === 0) throw Error('Static index missing');

  return pages;
}
