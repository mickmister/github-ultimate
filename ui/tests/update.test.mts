import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const helper = resolve(import.meta.dirname, '../../scripts/ui-eas-update.mts');
const sha = 'a'.repeat(40);
const runtime = 'b'.repeat(40);
const id = '11111111-2222-3333-4444-555555555555';
// Execute the real release entrypoint against fake executables, never real credentials/network.
function fixture(options: Record<string, string | undefined> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ui-update-test-'));
  mkdirSync(join(dir, 'ui'));
  mkdirSync(join(dir, 'mobile'));
  mkdirSync(join(dir, 'scripts'));
  copyFileSync(resolve(import.meta.dirname, '../../scripts/eas-release.sh'), join(dir, 'scripts/eas-release.sh'));
  writeFileSync(join(dir, 'mobile/eas.json'), JSON.stringify({build:{base:{env:{}}}}));
  for (const file of ['eas-preview.mts', 'eas-preview-policy.mts', 'ui-eas-update.mts', 'mobile-eas-update.mts']) copyFileSync(resolve(import.meta.dirname, '../../scripts', file), join(dir, 'scripts', file));
  // Only the legacy shell glue needs these ordinary tools; providers remain fake.
  for (const name of ['bash', 'cp', 'rm', 'mktemp']) {
    writeFileSync(join(dir, name), `#!/bin/sh\nexec /usr/bin/${name} "$@"\n`, {mode: 0o755});
  }
  writeFileSync(join(dir, 'node'), `#!/bin/sh\nexec ${process.execPath} "$@"\n`, {mode: 0o755});
  const fake = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const tool = path.basename(process.argv[1]);
fs.appendFileSync(process.env.TRACE, JSON.stringify({tool, args}) + '\\n');
const sha = '${sha}', runtime = '${runtime}', id = '${id}';
const out = x => console.log(JSON.stringify(x));
if (tool === 'git') {
  if (args[0] === 'fetch' || args[0] === 'checkout') process.exit(0);
  if (args[0] === 'rev-parse') console.log(sha);
  else {
    const countFile = process.env.TRACE + '.count';
    const count = fs.existsSync(countFile) ? Number(fs.readFileSync(countFile)) + 1 : 1;
    fs.writeFileSync(countFile, String(count));
    console.log((process.env.STALE === '1' || (process.env.STALE === 'late' && count === 2) ? 'c'.repeat(40) : sha) + '\\trefs/heads/vk/46e5-vd-multi-instanc');
  }
} else {
  if (args.slice(0,4).join(' ') !== '--dir ' + (process.env.COMBINED ? args[1] : process.env.LEGACY ? 'mobile' : 'ui') + ' exec eas') process.exit(99);
  const cmd = args[4];
  console.error('TOKEN provisioning-device secret-raw-data');
  if (process.env.FAIL === cmd && (!process.env.FAIL_TARGET || process.env.FAIL_TARGET === args[1])) { console.log('TOKEN provisioning-device secret-raw-data'); process.exit(17); }
  const branch = {id, name: process.env.ROUTE === 'wrong' ? 'wrong' : 'approved-preview'};
  const mapping = {version: 0, data: [{branchId: id, branchMappingLogic: process.env.ROUTE === 'rollout' ? {percent: 50} : 'true'}]};
  if (process.env.ROUTE === 'multi') mapping.data.push({branchId: 'other', branchMappingLogic: 'true'});
  const channel = {id, name: args[1] === 'ui' ? 'v3-preview' : 'preview', isPaused: false, branchMapping: JSON.stringify(mapping), updateBranches: [branch]};
  if (cmd === 'channel:view') out({currentPage: channel});
  else if (cmd === 'channel:list') out({currentPage: args[args.indexOf('--offset')+1] !== '0' ? (process.env.ROUTE === 'later-shared' && args[args.indexOf('--offset')+1] === '25' ? [{...channel, name:'production'}] : []) : [channel, ...(process.env.ROUTE === 'shared' || process.env.ROUTE === 'production' ? [{...channel, name: process.env.ROUTE === 'shared' ? 'other' : 'production'}] : [])]});
  else if (cmd === 'env:exec') out({ name: args[1] === 'ui' ? 'Alohak v3' : 'Alohak', slug: 'alohak', scheme: args[1] === 'ui' ? 'alohak-v3' : 'alohak', owner: 'example',
    extra: { eas: { projectId: process.env.IDENTITY === 'bad' ? 'wrong' : process.env.EXPO_PROJECT_ID } },
    updates: { url: 'https://u.expo.dev/' + process.env.EXPO_PROJECT_ID },
    runtimeVersion: {policy: process.env.POLICY || 'fingerprint'}, ios: { bundleIdentifier: args[1] === 'ui' ? 'dev.alohak.mobile.v3' : 'dev.alohak.mobile' }, android: { package: args[1] === 'ui' ? 'dev.alohak.mobile.v3' : 'dev.alohak.mobile' } });
  else if (cmd === 'update') {
    if (process.env.MALFORMED) console.log('TOKEN invalid json');
    else out(['ios','android'].map(platform => ({ platform, runtimeVersion: runtime, group: id, branch: 'approved-preview',
      gitCommitHash: process.env.WRONG_SHA ? 'd'.repeat(40) : sha, message: 'TOKEN', manifestPermalink: 'secret-raw-data' })));
  } else if (cmd === 'build:list') out(process.env.MATCH === 'yes' ? [{ id, status: 'FINISHED', runtimeVersion: runtime,
    platform: args[args.indexOf('--platform')+1].toUpperCase(), provisioningProfile: 'secret-raw-data' }] : []);
  else process.exit(98);
}
`;
  for (const name of ['git', 'pnpm']) writeFileSync(join(dir, name), fake, { mode: 0o755 });
  const trace = join(dir, 'trace');
  try {
    const result = spawnSync(process.execPath, options.COMBINED ? ['--experimental-strip-types', '--input-type=module', '-e', `
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
const call = args => spawnSync(process.execPath, ['--experimental-strip-types', 'scripts/eas-preview.mts', ...args], {env: process.env, encoding:'utf8'});
let r = call(['bind']); console.log(r.stdout); console.error(r.stderr);
if(r.status !== 0) process.exit(r.status);
for(const line of readFileSync(process.env.GITHUB_ENV,'utf8').trim().split('\\n')) {const i=line.indexOf('='); process.env[line.slice(0,i)] = line.slice(i+1);}
r=call([]); console.log(r.stdout); console.error(r.stderr); process.exit(r.status);
`] : ['--experimental-strip-types', options.LEGACY ? resolve(import.meta.dirname, '../../scripts/mobile-eas-update.mts') : helper], {
      cwd: dir, encoding: 'utf8', env: {
        PATH: dir, HOME: dir, TMPDIR: dir, TRACE: trace, EAS_PREVIEW_BRANCH: 'approved-preview',
        GITHUB_SHA: sha, GITHUB_REF: 'refs/heads/vk/46e5-vd-multi-instanc', GITHUB_EVENT_NAME: 'push',
        GITHUB_STEP_SUMMARY: join(dir, 'summary'), GITHUB_ENV: join(dir, 'env'),
        EXPO_PROJECT_ID: 'c198f19d-590b-4362-85f8-9e48c34db45a', EXPO_OWNER: 'example', EXPO_TOKEN: 'TOKEN',
        ...options,
        EAS_V3_PREVIEW_BRANCH: options.EAS_PREVIEW_BRANCH !== undefined ? options.EAS_PREVIEW_BRANCH : 'approved-preview',
      },
    });
    let calls: {tool: string; args: string[]}[] = [];
    try { calls = readFileSync(trace, 'utf8').trim().split('\n').map(line => JSON.parse(line)); } catch { /* branch guard can run no commands */ }
    const output = result.stdout + result.stderr;
    assert.doesNotMatch(output, /TOKEN|provisioning-device|secret-raw-data/);
    return { ...result, output, calls, injected: existsSync(join(dir, 'injected')) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const publishes = (result: ReturnType<typeof fixture>) => result.calls.filter(call => call.args[4] === 'update');
// Compare command identity and option values without coupling to option order.
function assertCommand(args: string[] | undefined, target: string, command: string, options: Record<string, string | true>, positionals: string[] = []) {
  assert.ok(args);
  assert.deepEqual(args.slice(0, 5), ['--dir', target, 'exec', 'eas', command]);
  const actual: Record<string, string | true> = {};
  const remaining: string[] = [];
  for (let i = 5; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--')) { remaining.push(arg); continue; }
    assert.ok(!(arg in actual), `duplicate option ${arg}`);
    actual[arg] = args[i + 1] !== undefined && !args[i + 1].startsWith('--') ? args[++i] : true;
  }
  assert.deepEqual(actual, options);
  assert.deepEqual(remaining, positionals);
}
test('publishes UI preview to all platforms and reports matching binary, not delivery', () => {
  const result = fixture({ MATCH: 'yes' });
  assert.equal(result.status, 0, result.output);
  assert.equal(publishes(result).length, 1);
  assertCommand(publishes(result)[0].args, 'ui', 'update', {
    '--platform': 'all', '--branch': 'approved-preview', '--environment': 'preview',
    '--message': `ui ${sha}`, '--non-interactive': true, '--json': true,
  });
  assertCommand(result.calls.find(call => call.args[4] === 'env:exec')?.args, 'ui', 'env:exec',
    { '--non-interactive': true }, ['preview', 'pnpm exec expo config --type public --json']);
  assert.match(result.output, new RegExp(sha));
  assert.match(result.output, new RegExp(runtime));
  assert.match(result.output, /matching-build-available/);
  assert.match(result.output, /device delivery is not verified/);
  for (const platform of ['ios', 'android']) {
    const call = result.calls.find(call => call.args[4] === 'build:list' && call.args[call.args.indexOf('--platform') + 1] === platform);
    assertCommand(call?.args, 'ui', 'build:list', {
      '--platform': platform, '--channel': 'v3-preview', '--runtime-version': runtime,
      '--status': 'finished', '--distribution': 'internal', '--app-identifier': 'dev.alohak.mobile.v3',
      '--limit': '1', '--non-interactive': true, '--json': true,
    });
  }
});
test('mobile publisher passes shell-sensitive MESSAGE literally without executing it', () => {
  // Shell builtins make the sentinel effective even with the fixture's restricted PATH.
  const message = 'release with spaces "double" \'single\' $(: > injected) `: > injected` ; : > injected # & | *';
  const result = fixture({ LEGACY: '1', MESSAGE: message });
  assert.equal(result.status, 0, result.output);
  assert.equal(publishes(result).length, 1);
  const args = publishes(result)[0].args;
  const index = args.indexOf('--message');
  assert.notEqual(index, -1);
  assert.equal(args[index + 1], message);
  assert.equal(result.injected, false, 'MESSAGE must not execute shell commands');
});
test('new fingerprint publishes but requires explicit new binary, never starts build', () => {
  const result = fixture();
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /needs-new-binary/);
  assert.match(result.output, /No nonmatching installed binary receives/);
  assert.ok(!result.calls.some(call => call.args[4] === 'build'));
});
test('stale source at either freshness check never publishes', () => {
  for (const STALE of ['1', 'late']) {
    const result = fixture({ STALE });
    assert.equal(result.status, 0);
    assert.equal(publishes(result).length, 0);
    assert.match(result.output, /skipped-stale/);
  }
});
test('branch and event guard run before any provider command', () => {
  for (const options of [{GITHUB_REF: 'refs/heads/main'}, {GITHUB_EVENT_NAME: 'workflow_dispatch'}]) {
    const result = fixture(options);
    assert.equal(result.status, 1);
    assert.equal(result.calls.length, 0);
  }
});
test('identity and fingerprint policy changes fail closed', () => {
  for (const options of [{IDENTITY: 'bad'}, {POLICY: 'appVersion'}, {EXPO_PROJECT_ID: id}, {EXPO_TOKEN: ''}]) {
    const result = fixture(options);
    assert.equal(result.status, 1);
    assert.equal(publishes(result).length, 0);
  }
});
test('provider failure exit is propagated at config, publish, compatibility query; both streams stay private', () => {
  for (const FAIL of ['env:exec', 'update', 'build:list']) {
    const result = fixture({ FAIL });
    assert.equal(result.status, 17, result.output);
    assert.match(result.output, /raw output withheld/);
  }
});
test('malformed publication or wrong source receipt fails without printing raw output', () => {
  for (const options of [{MALFORMED: '1'}, {WRONG_SHA: '1'}]) assert.equal(fixture(options).status, 1);
});
test('both publishers reject missing config, wrong, rollout, multibranch, production and shared destinations', () => {
  for (const LEGACY of ['', '1']) {
    for (const options of [{EAS_PREVIEW_BRANCH: ''}, {EAS_PREVIEW_BRANCH: 'production'},
      ...['wrong', 'rollout', 'multi', 'production', 'shared', 'later-shared'].map(ROUTE => ({ROUTE}))]) {
      const result = fixture({LEGACY, ...options});
      assert.equal(result.status, 1, result.output);
      assert.equal(publishes(result).length, 0);
    }
    for (const FAIL of ['channel:view', 'channel:list']) {
      const result = fixture({LEGACY, FAIL});
      assert.equal(result.status, 17, result.output);
      assert.equal(publishes(result).length, 0);
    }
  }
});
test('legacy preview permits approved push/manual source only, with both freshness checks', () => {
  for (const GITHUB_EVENT_NAME of ['push', 'workflow_dispatch']) {
    const denied = fixture({LEGACY: '1', GITHUB_EVENT_NAME, GITHUB_REF: 'refs/heads/other'});
    assert.equal(denied.status, 1);
    assert.equal(denied.calls.length, 0);
    const allowed = fixture({LEGACY: '1', GITHUB_EVENT_NAME});
    assert.equal(allowed.status, 0, allowed.output);
    assertCommand(publishes(allowed)[0].args, 'mobile', 'update', {
      '--platform': 'ios', '--branch': 'approved-preview', '--environment': 'preview',
      '--message': `Alohak ${sha}`, '--non-interactive': true, '--json': true,
    });
    for (const STALE of ['1', 'late']) {
      const stale = fixture({LEGACY: '1', GITHUB_EVENT_NAME, STALE});
      assert.equal(stale.status, 0);
      assert.equal(publishes(stale).length, 0);
      assert.match(stale.output, /skipped-stale/);
    }
  }
});
test('authoritative operation binds latest source for same-tip competitors and an old rerun replacing newer pending work', () => {
  // Each surviving pending invocation must do both targets, regardless of which event survives coalescing.
  for (const GITHUB_SHA of [sha, 'd'.repeat(40), 'e'.repeat(40)]) {
    for (const GITHUB_EVENT_NAME of ['push', 'workflow_dispatch']) {
      const result = fixture({COMBINED: '1', GITHUB_SHA, GITHUB_EVENT_NAME});
      assert.equal(result.status, 0, result.output);
      assert.deepEqual(publishes(result).map(call => call.args[1]), ['ui', 'mobile']);
      for (const call of publishes(result)) {
        assert.ok(call.args.includes('approved-preview'));
        assert.ok(call.args.includes('--branch'));
        assert.ok(call.args.some(arg => arg.includes(sha)));
      }
      assert.match(result.output, new RegExp(`Preview event: ${GITHUB_SHA} · bound source: ${sha}`));
      assert.ok(result.calls.some(call => call.tool === 'git' && call.args.join(' ') === `checkout --detach ${sha}`));
    }
  }
});
test('combined operation rejects wrong source and fails required UI or partial legacy failure without retry', () => {
  assert.equal(fixture({COMBINED: '1', GITHUB_REF: 'refs/heads/other'}).status, 1);
  for (const FAIL_TARGET of ['ui', 'mobile']) {
    const result = fixture({COMBINED: '1', FAIL: 'update', FAIL_TARGET});
    assert.equal(result.status, 17, result.output);
    assert.equal(publishes(result).length, FAIL_TARGET === 'ui' ? 1 : 2);
  }
});
test('legacy explicit production remains manual; failure and raw-output opt-in stay private', () => {
  assert.equal(fixture({LEGACY: '1', PROFILE: 'production'}).status, 1);
  const manual = fixture({LEGACY: '1', PROFILE: 'production', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main'});
  assert.equal(manual.status, 0, manual.output);
  assert.ok(publishes(manual)[0].args.includes('--channel'));
  assert.ok(publishes(manual)[0].args.includes('production'));
  const failure = fixture({LEGACY: '1', FAIL: 'update', OUTPUT_EAS_BUILD_TO_LOGS: 'true'});
  assert.equal(failure.status, 17, failure.output);
});
