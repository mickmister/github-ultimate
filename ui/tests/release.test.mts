import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { releasePlan, configuredBuildProfiles, appTarget, inspectBuildArgs } from '../../scripts/eas-mobile.ts';
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const env = { EAS_OPERATION: 'build', EAS_PLATFORM: 'ios', EAS_PROFILE: 'preview', EXPO_TOKEN: 'fixture-not-a-token', EXPO_PROJECT_ID: '11111111-2222-3333-4444-555555555555', EXPO_OWNER: 'example' };
test('legacy mobile default and update argv remain compatible', () => {
  assert.equal(appTarget({}), 'mobile');
  assert.deepEqual(releasePlan(env).args, ['build','--platform','ios','--profile','preview','--non-interactive','--wait','--json']);
  assert.deepEqual(releasePlan({ ...env, EAS_OPERATION: 'update', EAS_MESSAGE: 'literal $(not shell)' }).args, ['update','--platform','ios','--channel','preview','--environment','preview','--message','literal $(not shell)','--non-interactive','--json']);
  assert.throws(() => appTarget({ EAS_APP_TARGET: '../other' }));
  assert.throws(() => inspectBuildArgs('--latest'));
});
test('UI binary releases freeze credentials, carry only public overrides and reject OTA', () => {
  const plan = releasePlan({ ...env, EAS_APP_TARGET: 'ui', EXPO_PUBLIC_ALOHAK_URL: 'https://ignored.example/' });
  assert.equal(plan.target, 'ui');
  assert.ok(plan.args.includes('--freeze-credentials'));
  assert.throws(() => releasePlan({ ...env, EAS_APP_TARGET: 'ui', EAS_OPERATION: 'update' }));
  for (const key of ['EXPO_TOKEN','EXPO_OWNER','EXPO_PROJECT_ID']) assert.throws(() => releasePlan({ ...env, [key]: '' }));
  for (const values of [{ EAS_PROFILE: '--auto-submit' }, { EAS_PLATFORM: 'ios; no' }, { EAS_OPERATION: 'submit' }]) assert.throws(() => releasePlan({ ...env, ...values }));
  const original = JSON.parse(read('../eas.json'));
  const uploaded = configuredBuildProfiles(original, plan);
  assert.deepEqual(uploaded.build.base.env, { EXPO_PROJECT_ID: env.EXPO_PROJECT_ID, EXPO_OWNER: 'example' });
  assert.ok(!JSON.stringify(uploaded).includes(env.EXPO_TOKEN));
  assert.deepEqual(original.build.base.env, {});
  assert.equal(uploaded.cli.appVersionSource, 'remote');
  assert.equal(uploaded.build.base.autoIncrement, true);
  assert.equal(uploaded.build.base.credentialsSource, 'remote');
  for (const profile of ['development','preview','production']) {
    assert.equal(uploaded.build[profile].extends, 'base');
    assert.equal(uploaded.build[profile].environment, profile);
    assert.equal(uploaded.build[profile].channel, profile);
  }
});
test('offline public Expo config resolves default and overridden identity', () => {
  for (const overrides of [{ EXPO_PROJECT_ID: '', EXPO_OWNER: '' }, { EXPO_PROJECT_ID: env.EXPO_PROJECT_ID, EXPO_OWNER: env.EXPO_OWNER }]) {
    const config = JSON.parse(execFileSync('pnpm', ['exec','expo','config','--type','public','--json'], { cwd: new URL('..', import.meta.url), env: { ...process.env, ...overrides, EXPO_OFFLINE: '1', EXPO_NO_TELEMETRY: '1' }, encoding: 'utf8' }));
    const project = overrides.EXPO_PROJECT_ID || 'c198f19d-590b-4362-85f8-9e48c34db45a';
    assert.equal(config.extra.eas.projectId, project);
    assert.equal(config.updates.url, `https://u.expo.dev/${project}`);
    if (overrides.EXPO_OWNER) assert.equal(config.owner, overrides.EXPO_OWNER);
    assert.equal(config.ios.bundleIdentifier, 'dev.alohak.mobile');
    assert.equal(config.android.package, 'dev.alohak.mobile');
    assert.equal(config.slug, 'alohak'); assert.equal(config.scheme, 'alohak');
    assert.deepEqual(config.runtimeVersion, { policy: 'fingerprint' });
    assert.equal(config.web.output, 'static');
  }
});
test('manual UI workflow has isolated setup, fixed tools, secrets and build-only execution', () => {
  const workflow = read('../../.github/workflows/ui-build-eas.yml');
  for (const value of ['workflow_dispatch:', 'options: [all, android, ios]', 'options: [development, preview, production]', "node-version: '22.23.0'", 'pnpm@12.18.0', 'pnpm --dir ui install --frozen-lockfile', 'EAS_APP_TARGET: ui', 'secrets.EXPO_TOKEN', 'secrets.EXPO_PROJECT_ID', 'secrets.EXPO_OWNER', 'node --experimental-strip-types scripts/eas-mobile.ts']) assert.ok(workflow.includes(value), value);
  assert.equal(JSON.parse(read('../package.json')).devDependencies['eas-cli'], '27.7.2');
  assert.equal(JSON.parse(read('../eas.json')).cli.version, '27.7.2');
  assert.ok(!/upload-artifact|auto-submit|project:init|credentials:|^  push:/m.test(workflow));
  assert.ok(workflow.includes('pnpm --dir ui run check'));
  assert.ok(!/run (?:test:|export:)|playwright/.test(workflow));
  const mobileBuild = read('../../.github/workflows/mobile-build-eas.yml');
  assert.ok(mobileBuild.includes('pnpm --dir mobile run check'));
  assert.ok(!/vitest|playwright|run test/.test(mobileBuild));
  const ota = read('../../.github/workflows/mobile-update-eas.yml');
  assert.ok(ota.includes('  push:')); assert.ok(!ota.includes('EAS_APP_TARGET: ui'));
});
test('fixture cannot call a provider and fake Profile is absent', () => {
  const source = read('../src/app/index.tsx');
  assert.ok(source.includes('const chat = useMockChat()'));
  assert.ok(!source.includes('useAIChat') && !source.includes('@ai-sdk'));
  for (const path of ['../src/components/sidebar.web.tsx', '../src/components/drawer-content.tsx', '../src/app/(settings)/settings.tsx']) assert.ok(!/Evan Bacon|developer@expo.dev|\bProfile\b/.test(read(path)));
});

test('EAS subprocess output is private on success, failure, malformed receipts and inspection unless explicitly enabled', () => {
  const dir = mkdtempSync(join(tmpdir(), 'eas-output-'));
  try {
    for (const name of ['scripts', 'mobile', 'bin']) mkdirSync(join(dir, name));
    writeFileSync(join(dir, 'scripts/eas-mobile.ts'), read('../../scripts/eas-mobile.ts'));
    const original = JSON.stringify({ build: { base: { env: {} } } });
    writeFileSync(join(dir, 'mobile/eas.json'), original);
    writeFileSync(join(dir, 'bin/pnpm'), `#!${process.execPath}
const id = '11111111-2222-3333-4444-555555555555';
console.error('PRIVATE-DEVICE-UDID stderr');
if (process.env.FAKE_MODE === 'fail') { console.log('PRIVATE-DEVICE-UDID stdout'); process.exit(1); }
if (process.env.FAKE_MODE === 'malformed') { console.log('PRIVATE-DEVICE-UDID invalid json'); process.exit(0); }
console.log(JSON.stringify({id, platform:'IOS', status:'FINISHED', devices:['PRIVATE-DEVICE-UDID'], error:'PRIVATE-DEVICE-UDID', logFiles:['https://must-not-fetch.invalid/']}));
`, { mode: 0o700 });
    for (const mode of ['success', 'fail', 'malformed', 'inspect', 'verbose']) {
      const result = spawnSync(process.execPath, ['--experimental-strip-types', join(dir, 'scripts/eas-mobile.ts')], {
        encoding: 'utf8', env: { ...process.env, ...env, EAS_APP_TARGET: 'mobile', EAS_OUTPUT_LOGS: mode === 'verbose' ? 'true' : 'false', EAS_INSPECT_BUILD: mode === 'inspect' ? env.EXPO_PROJECT_ID : '', FAKE_MODE: mode, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, EAS_RESULT_PATH: '', GITHUB_STEP_SUMMARY: '' },
      });
      const output = result.stdout + result.stderr;
      assert.equal(result.status, ['fail', 'malformed'].includes(mode) ? 1 : 0, output);
      assert.equal(output.includes('PRIVATE-DEVICE-UDID'), mode === 'verbose', mode);
      if (mode === 'success') assert.ok(output.includes('/builds/11111111-2222-3333-4444-555555555555'));
      assert.equal(readFileSync(join(dir, 'mobile/eas.json'), 'utf8'), original);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});


test('shared acceptance boundary blurs and dismisses exactly once only on acceptance', async () => {
  const { submitAccepted } = await import('../src/components/chat/submit-accepted.ts');
  const events: string[] = [];
  const send = (accepted: boolean) => submitAccepted(() => { events.push('send'); return accepted; }, () => events.push('blur'), () => events.push('Keyboard.dismiss'));
  assert.equal(send(false), false);
  assert.deepEqual(events, ['send']);
  events.length = 0;
  assert.equal(send(true), true);
  assert.deepEqual(events, ['send', 'blur', 'Keyboard.dismiss']);
  assert.ok(read('../src/components/chat/chat-context.tsx').includes('Keyboard.dismiss()'));
  assert.ok(!read('../src/components/chat/prompt-input.tsx').includes('document.'));
});

test('UI preview lane is isolated, artifact-free, serialized with legacy Pages and identity verified', () => {
  const workflow = read('../../.github/workflows/ui-preview.yml');
  const legacy = read('../../.github/workflows/ci.yml');
  for (const value of ['  push:', '  workflow_dispatch:', 'pnpm --dir ui install --frozen-lockfile', 'pnpm --dir ui run check', 'pnpm --dir ui run test:release', 'node scripts/build-ui-preview.mjs', 'pnpm --dir ui run test:browser', 'node scripts/report-ui-preview.mjs', 'group: github-ultimate-pages-publication', 'cancel-in-progress: false']) assert.ok(workflow.includes(value), value);
  assert.ok(!/needs:|upload-artifact|download-artifact|upload-pages-artifact|deploy-pages@/.test(workflow));
  // Only the existing legacy lane may retain its Actions payload fallback.
  assert.ok(legacy.includes('node scripts/deploy-pages-branch.mjs --detect'));
  assert.ok(legacy.includes("steps.pages-mode.outputs.mode == 'workflow'"));
  assert.ok(legacy.includes('node --experimental-strip-types cli/deploy-pages.ts'));
  assert.ok(legacy.includes("needs.verify.result == 'success'"));
  assert.ok(legacy.includes('group: github-ultimate-pages-publication'));
  assert.ok(!read('../../scripts/publish-hosted.mjs').includes('--force'));
});
