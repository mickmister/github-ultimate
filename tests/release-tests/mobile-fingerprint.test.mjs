import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

for (const platform of ['android', 'ios']) {
  test(`fingerprints the actual ${platform} native adapter offline`, { timeout: 60000 }, () => {
    const fingerprint = JSON.parse(execFileSync('pnpm', ['--dir', 'mobile', 'exec', 'expo-updates', 'fingerprint:generate', '--platform', platform, '--workflow', 'managed'], {
      cwd: new URL('../..', import.meta.url), encoding: 'utf8', maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, EXPO_OFFLINE: '1', EXPO_NO_TELEMETRY: '1' },
    }));
    const patch = fingerprint.sources.find(source => source.filePath === '../patches/react-native-webview@13.15.0.patch');

    assert.match(patch?.hash, /^[a-f\d]{40}$/);
    assert.ok(fingerprint.sources.some(source => source.filePath?.includes('react-native-webview@13.15.0_patch_hash=')));
    assert.match(fingerprint.hash, /^[a-f\d]{40}$/);
  });
}
