import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const require = createRequire(new URL('../package.json', import.meta.url));

test('actual preview inventory pagination is accepted by the installed CLI offline', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'eas-cli-contract-'));
  try {
    // Validate production options with the real installed parser, but return only
    // fixture channel data: no CLI execution/authentication/provider requests.
    const commandPath = require.resolve('eas-cli/build/commands/channel/list.js');
    writeFileSync(join(dir, 'pnpm'), `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const channel = { id: 'channel', name: 'v3-preview', isPaused: false,
  branchMapping: JSON.stringify({version: 0, data: [{branchId: 'branch', branchMappingLogic: 'true'}]}),
  updateBranches: [{id: 'branch', name: 'approved-preview'}] };
(async () => {
  if (args[4] === 'channel:view') return console.log(JSON.stringify({currentPage: channel}));
  if (args[4] !== 'channel:list') process.exit(98);
  const command = require(${JSON.stringify(commandPath)}).default;
  const limit = await command.flags.limit.parse(args[args.indexOf('--limit') + 1]);
  const offset = Number(args[args.indexOf('--offset') + 1]);
  fs.appendFileSync(${JSON.stringify(join(dir, 'pages'))}, JSON.stringify({limit, offset}) + '\\n');
  console.log(JSON.stringify({currentPage: offset === 0 ? [channel] : []}));
})().catch(() => process.exit(17));
`, { mode: 0o755 });
    const policy = new URL('../../scripts/eas-preview-policy.mts', import.meta.url).href;
    const result = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e',
      `import { previewDestination } from ${JSON.stringify(policy)}; console.log(previewDestination('ui'));`], {
      encoding: 'utf8', env: { ...process.env, PATH: dir, EAS_V3_PREVIEW_BRANCH: 'approved-preview' },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), 'approved-preview');
    const pages: {limit: number; offset: number}[] = readFileSync(join(dir, 'pages'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
    assert.equal(pages.length, 2, 'read until an empty page');
    assert.equal(pages[0].offset, 0);
    assert.equal(pages[1].offset, pages[0].limit, 'advance by the accepted page size');
    const command = require('eas-cli/build/commands/channel/list.js').default;
    await assert.rejects(() => command.flags.limit.parse('100'), /between 1 and 25/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
