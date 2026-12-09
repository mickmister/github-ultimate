// Offline tests execute the actual workflow release shell, with pnpm replaced.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, copyFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { parse } from 'yaml';
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const workflows = Object.fromEntries(['mobile-build', 'ui-build', 'mobile-update'].map(name => [name, parse(read(`.github/workflows/${name}-eas.yml`))]));
const project = 'c198f19d-590b-4362-85f8-9e48c34db45a';
test('workflow policy, defaults and identity remain explicit', () => {
  for (const name of ['mobile-build', 'ui-build']) {
    const workflow = workflows[name];
    assert.equal(workflow.on.workflow_dispatch.inputs.output_eas_build_to_logs.default, false);
    assert.deepEqual(workflow.on.workflow_dispatch.inputs.platform.options, ['all', 'android', 'ios']);
    assert.deepEqual(workflow.on.workflow_dispatch.inputs.profile.options, ['development', 'preview', 'production']);
    const steps = workflow.jobs.build.steps;
    assert.ok(steps[0].uses.startsWith('actions/checkout@'));
    assert.equal(steps[1].with['node-version'], '22.23.0');
    const commands = steps.map(step => step.run ?? '').join('\n');
    assert.match(commands, /pnpm@12.18.0/);
    assert.match(commands, /install --frozen-lockfile/);
    assert.match(commands, /run check/);
    assert.doesNotMatch(commands, /vitest|lint|export|playwright|upload-artifact|auto-submit/);
    const app = name.split('-')[0];
    const config = JSON.parse(read(`${app}/eas.json`));
    assert.equal(config.cli.appVersionSource, 'remote');
    assert.equal(config.build.base.autoIncrement, true);
    for (const profile of ['development', 'preview', 'production']) {
      assert.equal(config.build[profile].channel, profile);
      assert.equal(config.build[profile].environment, profile);
    }
  }
  assert.equal(JSON.parse(read('ui/eas.json')).build.base.credentialsSource, 'remote');
  const ota = workflows['mobile-update'];
  assert.equal(ota.on.push, undefined);
  assert.deepEqual(ota.on.workflow_dispatch.inputs.profile.options, ['development', 'production']);
  assert.equal(ota.jobs.update.steps.at(-1).run, 'node --experimental-strip-types scripts/mobile-eas-update.mts');
  assert.match(JSON.stringify(ota.jobs.update.steps), /vitest/);
  assert.doesNotMatch(JSON.stringify(ota), /--dir ui/);
});
for (const name of ['mobile-build', 'ui-build', 'mobile-update', 'inspect']) {
  test(`${name}: actual command, quiet streams, exit status, safe summary and restored public config`, () => {
    const dir = mkdtempSync(join(process.env.HOME, 'eas-test-'));
    try {
      for (const sub of ['scripts', 'mobile', 'ui', 'bin', 'temp']) mkdirSync(join(dir, sub));
      for (const file of ['eas-release.sh', 'mobile-eas-update.mts', 'eas-preview-policy.mts']) {
        copyFileSync(new URL('../scripts/' + file, import.meta.url), join(dir, 'scripts', file));
      }
      for (const app of ['mobile', 'ui']) writeFileSync(join(dir, app, 'eas.json'), read(`${app}/eas.json`));
      writeFileSync(join(dir, 'bin/pnpm'), `#!${process.execPath}
const fs = require('node:fs');
fs.writeFileSync('args.json', JSON.stringify(process.argv.slice(2)));
if (process.argv.includes('build') || process.argv.includes('update')) fs.copyFileSync(process.argv[3] + '/eas.json', 'uploaded.json');
console.error('PRIVATE-DEVICE-UDID stderr');
if (process.env.MODE === 'fail') { console.log('PRIVATE-DEVICE-UDID stdout'); process.exit(42); }
if (process.env.MODE === 'malformed') { console.log('PRIVATE-DEVICE-UDID invalid JSON'); process.exit(0); }
console.log(JSON.stringify({id:'${project}',group:'${project}',platform:'IOS',status:'FINISHED',devices:['PRIVATE-DEVICE-UDID'],error:'PRIVATE-DEVICE-UDID',logFiles:['https://signed.invalid/?secret']}));
`, { mode: 0o700 });
      const job = name === 'inspect' ? workflows['mobile-build'].jobs.inspect : workflows[name].jobs[name === 'mobile-update' ? 'update' : 'build'];
      const command = job.steps.at(-1).run;
      for (const mode of ['success', 'fail', 'malformed']) for (const verbose of ['false', 'true']) for (const entry of ['', 'https://public.example/app']) for (const owner of ['example', 'release-owner_2']) {
        const summary = join(dir, 'summary');
        writeFileSync(summary, '');
        const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', command], { cwd: dir, encoding: 'utf8', env: {
          ...process.env, PATH: `${dir}/bin:${process.env.PATH}`, RUNNER_TEMP: `${dir}/temp`, MODE: mode,
          EXPO_TOKEN: 'not-a-real-token', EXPO_PROJECT_ID: project, EXPO_OWNER: owner, EXPO_PUBLIC_ALOHAK_URL: entry,
          PLATFORM: 'ios', PROFILE: name === 'mobile-update' ? 'development' : 'preview', GITHUB_EVENT_NAME: 'workflow_dispatch', MESSAGE: 'literal $(touch should-not-exist) "', BUILD_ID: project,
          OUTPUT_EAS_BUILD_TO_LOGS: verbose, GITHUB_SHA: 'abc123', GITHUB_STEP_SUMMARY: summary,
        }});
        const output = result.stdout + result.stderr;
        assert.equal(result.status, mode === 'fail' ? 42 : mode === 'malformed' ? 1 : 0, output);
        assert.equal(output.includes('PRIVATE-DEVICE-UDID'), name !== 'mobile-update' && verbose === 'true');
        const publicSummary = readFileSync(summary, 'utf8');
        assert.doesNotMatch(publicSummary, /PRIVATE-DEVICE|signed.invalid|not-a-real-token/);
        if (mode === 'success') {
          const expected = name === 'mobile-update'
            ? `https://expo.dev/accounts/${owner}/projects/alohak/updates/${project}`
            : `https://expo.dev/builds/${project}`;
          assert.deepEqual([...publicSummary.matchAll(/\]\((https:\/\/[^)]+)\)/g)].map(match => match[1]), [expected]);
        }
        for (const app of ['mobile', 'ui']) assert.equal(readFileSync(join(dir, app, 'eas.json'), 'utf8'), read(`${app}/eas.json`));
        const args = JSON.parse(readFileSync(join(dir, 'args.json')));
        if (name === 'ui-build') assert.ok(args.includes('--freeze-credentials'));
        if (name === 'mobile-update') assert.equal(args[args.indexOf('--message') + 1], 'literal $(touch should-not-exist) "');
        if (name !== 'inspect') {
          const config = JSON.parse(readFileSync(join(dir, 'uploaded.json')));
          assert.equal(config.build.base.env.EXPO_PROJECT_ID, project);
          assert.equal(config.build.base.env.EXPO_OWNER, owner);
          assert.equal(config.build.base.env.EXPO_PUBLIC_ALOHAK_URL ?? '', name === 'ui-build' ? '' : entry);
          assert.ok(!JSON.stringify(config).includes('not-a-real-token'));
        }
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}
