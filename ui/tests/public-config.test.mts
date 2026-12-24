import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

void test('public Expo config retains client-only web output', () => {
  const config = JSON.parse(execFileSync('pnpm', ['exec', 'expo', 'config', '--type', 'public', '--json'], {
    cwd: new URL('..', import.meta.url), encoding: 'utf8',
    env: { ...process.env, EXPO_OFFLINE: '1', EXPO_NO_TELEMETRY: '1' },
  }));

  assert.equal(config.web.output, 'single');
});
