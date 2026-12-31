#!/usr/bin/env node
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import editcopy from '../index.mjs';

const args = process.argv.slice(2);

if (args.includes('--help')) {
  console.log('editcopy-vite [root] [--config path] [--host host] [--port number] [--strictPort]\nDev only; resolves Vite and its normal config from the target root.');
  process.exit(0);
}

let root = process.cwd();
const options = {};

for (let i = 0; i < args.length; i++) {
  const arg = args[i];

  if (['--config', '--host', '--port'].includes(arg)) {
    const value = args[++i];

    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);

    options[{ '--config': 'configFile', '--host': 'host', '--port': 'port' }[arg]] = arg === '--port' ? Number(value) : value;
  } else if (arg === '--strictPort') options.strictPort = true;
  else if (!arg.startsWith('-') && root === process.cwd()) root = resolve(arg);
  else throw new Error(`Unsupported argument: ${arg}`);
}

const require = createRequire(resolve(root, 'package.json'));
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const { configFile, ...serverOptions } = options;
const server = await createServer({
  root,
  ...(configFile ? { configFile: resolve(root, configFile) } : {}),
  plugins: [editcopy()],
  server: serverOptions,
});

await server.listen();
server.printUrls();

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => { await server.close(); process.exit(0); });
}
