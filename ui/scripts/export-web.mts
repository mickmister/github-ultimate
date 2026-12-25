import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readdir, readFile, mkdir, writeFile, mkdtemp, rename, rm, lstat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RouteNode } from 'expo-router/build/Route';
import type { RequireContext } from 'expo-router/build/types';

const require = createRequire(import.meta.url);
const { getRoutes } = require('expo-router/build/getRoutesCore.js') as typeof import('expo-router/build/getRoutesCore');
const { stripGroupSegmentsFromPath } = require('expo-router/build/matchers.js') as typeof import('expo-router/build/matchers');
const ui = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const limit = 2000;

export async function routeFiles(directory: string): Promise<string[]> {
  const files: string[] = [];
  let entries = 0;

  async function walk(relative = '') {
    if (relative.split('/').length > 32) throw Error('Route inventory too deep');

    for (const entry of await readdir(join(directory, relative), { withFileTypes: true })) {
      if (++entries > limit * 4) throw Error('Route inventory too large');

      const name = join(relative, entry.name);

      if (entry.isSymbolicLink()) throw Error(`Symlink in route inventory: ${name}`);

      if (entry.isDirectory()) await walk(name);
      else if (/\.[jt]sx?$/.test(name) && !name.endsWith('.d.ts')) files.push('./' + name);

      if (files.length > limit) throw Error('Route inventory too large');
    }
  }

  await walk();

  return files.sort();
}

/** Expo selects platforms, hoists layouts and expands groups; no source modules are evaluated.
 * Layout discovery calls the synthetic context for unstable_settings: it returns an empty module.
 * Those settings affect navigation anchors, not the concrete screen URL inventory. */
export function discoverRoutes(files: string[]): string[] {
  if (files.length > limit) throw Error('Route inventory too large');

  let expanded = 0;

  for (const file of files) {
    let expansion = 1;

    for (const group of file.matchAll(/\(([^)]+)\)/g)) expansion *= group[1].split(',').length;
    expanded += expansion;

    if (expanded > limit) throw Error('Route group expansion too large');
  }

  const context = Object.assign(() => ({}), {
    keys: () => [...files].sort().filter(file => !/\+middleware\.[jt]sx?$/.test(file)),
    resolve: (key: string) => key,
    id: 'shell-inventory',
  }) as RequireContext;
  const previous = process.env.NODE_ENV;
  let tree: RouteNode | null;

  try {
    process.env.NODE_ENV = 'production';
    tree = getRoutes(context, {
      platform: 'web', importMode: 'lazy', skipGenerated: true,
      ignoreEntryPoints: true, internal_stripLoadRoute: true,
      getSystemRoute: route => ({ ...route, contextKey: '', children: [], dynamic: null, generated: true, loadRoute: () => ({}) }),
    });
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }

  const paths = new Set<string>();
  let visited = 0;

  function visit(node: RouteNode, parent: string) {
    if (++visited > limit) throw Error('Expanded route inventory too large');

    if (node.dynamic?.some(part => !part.notFound)) throw Error(`Dynamic route ${node.contextKey} requires enumerated data; static reload shells cannot enumerate it`);

    const path = [parent, node.route].filter(Boolean).join('/');

    if (node.type === 'route' && !node.generated && !node.dynamic?.some(part => part.notFound)) {
      const segments = stripGroupSegmentsFromPath(path).split('/');

      if (segments.at(-1) === 'index') segments.pop();

      const url = segments.join('/');

      if (url && url.split('/').some(segment => !/^[A-Za-z0-9_-]+$/.test(segment))) throw Error(`Unsafe route path: ${url}`);

      // Groups and array groups intentionally converge to the same URL and identical shell.
      paths.add('/' + url);
    }

    for (const child of node.children ?? []) visit(child, path);
  }

  if (tree) visit(tree, '');

  if (!paths.has('/')) throw Error('A concrete root index route is required');

  return [...paths].sort();
}

async function exists(path: string) {
  try { return await lstat(path); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;

    throw error;
  }
}

export async function generateShells(directory: string, routes: string[], base: string): Promise<void> {
  if (base && !/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/.test(base)) throw Error('Unsafe asset base');

  const shell = await readFile(join(directory, 'index.html'), 'utf8');

  if (!/<div id="root"><\/div>/.test(shell)) throw Error('Expected empty client-only root shell');

  for (const match of shell.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)=["']([^"']+)["']/gi)) {
    if (!match[1].startsWith(base + '/')) throw Error(`Shell asset must use absolute physical base: ${match[1]}`);
  }

  const targets = new Set<string>();
  const directories = new Map<string, string>();

  if (routes.length > limit) throw Error('Too many shells');

  for (const route of routes) {
    if (route === '/') continue;

    const parts = route.slice(1).split('/');

    if (!route.startsWith('/') || parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part)) || /^(?:assets|_expo|build|extension-runtime|404|index)$/i.test(parts[0])) throw Error(`Unsafe or reserved route: ${route}`);

    for (let i = 1; i <= parts.length; i++) {
      const directory = parts.slice(0, i).join('/');
      const prior = directories.get(directory.toLowerCase());

      if (prior && prior !== directory) throw Error(`Colliding route directory: ${route}`);

      directories.set(directory.toLowerCase(), directory);
    }

    const target = parts.join('/') + '/index.html';

    if (targets.has(target.toLowerCase())) throw Error(`Colliding route: ${route}`);

    targets.add(target.toLowerCase());

    for (let i = 1; i <= parts.length; i++) {
      const info = await exists(join(directory, ...parts.slice(0, i)));

      if (info && (!info.isDirectory() || info.isSymbolicLink())) throw Error(`Route collides with exported asset: ${route}`);
    }

    const info = await exists(join(directory, target));

    if (info && (!info.isFile() || info.isSymbolicLink() || await readFile(join(directory, target), 'utf8') !== shell)) throw Error(`Route overwrites exported content: ${route}`);

    // A route may not claim an existing asset directory, even if its index is absent.
    if (await exists(join(directory, parts[0]))) {
      const check = async (path: string): Promise<void> => {
        for (const entry of await readdir(path, { withFileTypes: true })) {
          if (entry.isDirectory()) await check(join(path, entry.name));
          else if (entry.isSymbolicLink() || entry.name !== 'index.html' || await readFile(join(path, entry.name), 'utf8') !== shell) throw Error(`Route collides with asset directory: ${route}`);
        }
      };

      await check(join(directory, parts[0]));
    }
  }

  // Complete validation before making any changes. Export runs in a private staging directory.
  for (const route of routes) {
    if (route === '/') continue;

    const folder = join(directory, route.slice(1));

    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'index.html'), shell);
  }
}

/** Only ui/dist is build-owned. Stage from scratch so old prerendered HTML cannot survive. */
export async function exportWeb(base = process.env.EXPO_BASE_URL || '') {
  const routes = discoverRoutes(await routeFiles(join(ui, 'src/app')));
  const staging = await mkdtemp(join(ui, '.web-export-'));

  try {
    execFileSync(process.execPath, ['node_modules/expo/bin/cli', 'export', '--platform', 'web', '--max-workers', '2', '--output-dir', staging], {
      cwd: ui, stdio: 'inherit', env: { ...process.env, CI: '1', EXPO_NO_TELEMETRY: '1', EXPO_BASE_URL: base },
    });
    await generateShells(staging, routes, base);
    await rm(join(ui, 'dist'), { recursive: true, force: true });
    await rename(staging, join(ui, 'dist'));
    console.log('Client-only route shells:', routes.join(', '));

    return routes;
  } finally { await rm(staging, { recursive: true, force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await exportWeb();
