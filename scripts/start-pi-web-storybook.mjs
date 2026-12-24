import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const port = Number(process.env.PORT);

if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Pi Web Storybook preview requires an injected PORT between 1 and 65535.');

const result = spawnSync('npm', ['exec', '--no', '--', 'storybook', 'dev', '--host', '0.0.0.0', '--port', String(port), '--ci', '--no-open', '--disable-telemetry'], {
  cwd: fileURLToPath(new URL('../pi-web/client/', import.meta.url)), stdio: 'inherit', env: { ...process.env, STORYBOOK_PREVIEW: '1' },
});

if (result.error) throw result.error;

process.exit(result.status ?? 1);
