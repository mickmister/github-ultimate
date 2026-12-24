import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

// Linux integration proof using the real tools, not a resolver/config-string
// assertion. Empty mounts are private to the child: installed graphs are never
// moved, relinked, copied or modified. No install or network access is needed.
const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '');
const mode = process.argv[2];

if (!['root', 'ui', 'ui-types', 'ui-export'].includes(mode)) {
  throw Error('Usage: node scripts/check-dependency-closures.mjs root|ui|ui-types|ui-export (requires Linux bubblewrap)');
}

const ui = mode !== 'root';
const cwd = ui ? resolve(root, 'ui') : root;
const hidden = resolve(root, ui ? 'node_modules' : 'ui/node_modules');
const commands = {
  root: ['pnpm', 'run', 'check'],
  ui: ['bash', '-ec', 'pnpm run check && pnpm run test:pilot && pnpm run test:chat && pnpm run test:config && pnpm run test:export'],
  'ui-types': ['pnpm', 'run', 'check:tsc'],
  'ui-export': ['pnpm', 'run', 'export:web'],
};

console.log(`Closure ${mode}: cwd=${cwd}; inaccessible=${hidden}`);
const child = spawnSync('bwrap', [
  '--ro-bind', '/', '/', '--dev-bind', '/dev', '/dev', '--proc', '/proc',
  '--bind', cwd, cwd, '--bind', '/tmp', '/tmp',
  // Mount last, also when hidden is nested in the writable root binding.
  '--tmpfs', hidden, '--chdir', cwd, ...commands[mode],
], { stdio: 'inherit' });

if (child.error) throw child.error;

process.exit(child.status ?? 1);
