// Exercise the sourced production helper, not workflow YAML or live providers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const helper = resolve(import.meta.dirname, '../../scripts/eas-release.sh');
const project = '11111111-2222-3333-4444-555555555555';
const privateText = 'PRIVATE-device-token-signed-url';
const original = '{ "build": { "base": { "env": { "existing": "retained" } } } }\n';

function run({ status = 0, raw = false, receipt = JSON.stringify({ id: project, group: project, platform: 'ios', status: 'FINISHED', devices: [privateText] }), kind = 'build', owner = 'example', app = 'mobile' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'eas-helper-'));

  try {
    mkdirSync(join(dir, app));
    mkdirSync(join(dir, 'temp'));
    writeFileSync(join(dir, app, 'eas.json'), original);
    // The fake provider records the temporary public config seen by the command.
    writeFileSync(join(dir, 'provider.cjs'), `const fs = require('node:fs');
fs.copyFileSync(process.env.APP + '/eas.json', 'uploaded.json');
console.log(process.env.RECEIPT); console.error('${privateText}');
process.exit(Number(process.env.STATUS));\n`);
    const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', `
source "$HELPER"
eas_output
eas_public_config "$APP"
status=0
node provider.cjs >"$eas_tmp/stdout" 2>"$eas_tmp/stderr" || status=$?
eas_result "$status" "$KIND"
`], { cwd: dir, encoding: 'utf8', env: {
      ...process.env, HELPER: helper, RUNNER_TEMP: join(dir, 'temp'), STATUS: String(status), RECEIPT: receipt,
      KIND: kind, APP: app, EXPO_TOKEN: privateText, EXPO_PROJECT_ID: project, EXPO_OWNER: owner,
      EXPO_PUBLIC_ALOHAK_URL: 'https://public.example/app', OUTPUT_EAS_BUILD_TO_LOGS: String(raw),
      GITHUB_SHA: 'abc123', PLATFORM: 'ios', PROFILE: 'preview', GITHUB_STEP_SUMMARY: join(dir, 'summary'),
    } });

    assert.equal(readFileSync(join(dir, app, 'eas.json'), 'utf8'), original, 'restore exact public config bytes');
    assert.deepEqual(readdirSync(join(dir, 'temp')), [], 'remove temporary provider output');
    const summary = readdirSync(dir).includes('summary') ? readFileSync(join(dir, 'summary'), 'utf8') : '';

    assert.doesNotMatch(summary, /PRIVATE|signed|javascript:|\[injection\]/);

    if (readdirSync(dir).includes('uploaded.json')) {
      const uploaded = JSON.parse(readFileSync(join(dir, 'uploaded.json')));

      assert.deepEqual(uploaded.build.base.env, { existing: 'retained', EXPO_PROJECT_ID: project, EXPO_OWNER: owner, ...(app === 'mobile' ? { EXPO_PUBLIC_ALOHAK_URL: 'https://public.example/app' } : {}) });
    }

    return { ...result, output: result.stdout + result.stderr, summary };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('successful command receives public-only config; receipt is sanitized', () => {
  const result = run();

  assert.equal(result.status, 0, result.output);
  assert.doesNotMatch(result.output, /PRIVATE/);
  assert.match(result.summary, new RegExp(`https://expo.dev/builds/${project}`));
});
test('UI config is restored on success and failure without inheriting the mobile entry URL', () => {
  for (const status of [0, 42]) {
    const result = run({ app: 'ui', status });

    assert.equal(result.status, status, result.output);
    assert.doesNotMatch(result.output, /PRIVATE/);
  }
});
test('failed command propagates status, hides both streams and restores config', () => {
  const result = run({ status: 42, receipt: privateText });

  assert.equal(result.status, 42, result.output);
  assert.doesNotMatch(result.output, /PRIVATE/);
  assert.equal(result.summary, '');
});
test('raw output requires explicit opt-in, never enters summary', () => {
  const result = run({ status: 17, raw: true, receipt: privateText });

  assert.equal(result.status, 17);
  assert.match(result.stdout, /PRIVATE/);
  assert.match(result.stderr, /PRIVATE/);
  assert.equal(result.summary, '');
});
test('malformed response fails privately and still restores config', () => {
  const result = run({ receipt: privateText });

  assert.equal(result.status, 1);
  assert.doesNotMatch(result.output, /PRIVATE/);
  assert.equal(result.summary, '');
});
test('untrusted receipt fields cannot inject links or summary markup', () => {
  const result = run({ kind: 'update', receipt: JSON.stringify([{ group: '[injection](javascript:bad)', platform: privateText + '/', status: '[injection]', error: privateText }]) });

  assert.equal(result.status, 0, result.output);
  assert.match(result.summary, /unavailable/);
  assert.match(result.summary, /\]\(https:\/\/expo.dev\)/);
});
test('update receipt links to the public project, not arbitrary provider URLs', () => {
  const result = run({ kind: 'update' });

  assert.equal(result.status, 0, result.output);
  assert.match(result.summary, new RegExp(`https://expo.dev/accounts/example/projects/alohak/updates/${project}`));
});
test('invalid public identity fails before provider invocation and restores config', () => {
  const result = run({ owner: 'invalid/owner' });

  assert.equal(result.status, 1);
  assert.doesNotMatch(result.output, /PRIVATE/);
});
