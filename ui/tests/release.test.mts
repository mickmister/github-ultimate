import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const env = { EXPO_PROJECT_ID: '11111111-2222-3333-4444-555555555555', EXPO_OWNER: 'example' };

void test('offline public Expo config resolves default and overridden identity', () => {
  for (const overrides of [{ EXPO_PROJECT_ID: '', EXPO_OWNER: '' }, { EXPO_PROJECT_ID: env.EXPO_PROJECT_ID, EXPO_OWNER: env.EXPO_OWNER }]) {
    const config = JSON.parse(execFileSync('pnpm', ['exec','expo','config','--type','public','--json'], { cwd: new URL('..', import.meta.url), env: { ...process.env, ...overrides, EXPO_OFFLINE: '1', EXPO_NO_TELEMETRY: '1' }, encoding: 'utf8' }));
    const project = overrides.EXPO_PROJECT_ID || 'c198f19d-590b-4362-85f8-9e48c34db45a';

    assert.equal(config.extra.eas.projectId, project);
    assert.equal(config.updates.url, `https://u.expo.dev/${project}`);

    if (overrides.EXPO_OWNER) assert.equal(config.owner, overrides.EXPO_OWNER);

    assert.equal(config.name, 'Alohak v3');
    assert.equal(config.ios.bundleIdentifier, 'dev.alohak.mobile.v3');
    assert.equal(config.android.package, 'dev.alohak.mobile.v3');
    assert.equal(config.slug, 'alohak'); assert.equal(config.scheme, 'alohak-v3');
    assert.deepEqual(config.runtimeVersion, { policy: 'fingerprint' });
  }
});
