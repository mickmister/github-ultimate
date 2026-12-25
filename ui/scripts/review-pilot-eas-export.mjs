// Offline packaging witness: run pinned EAS's real native/DOM export assembler
// with the UI publisher's effective step environment. No update/build/provider.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { parse } = createRequire(new URL('../../package.json', import.meta.url))('yaml');
const workflow = parse(readFileSync(new URL('../../.github/workflows/ui-update-eas.yml', import.meta.url), 'utf8'));
const extraEnv = workflow.jobs.update.steps.find(s => s.name === 'Publish UI update (no retry)').env;

if (extraEnv.EXPO_NO_BUNDLE_SPLITTING !== '1') throw Error('UI publisher must disable DOM bundle splitting');

const expoCli = require('eas-cli/build/utils/expoCli.js');
const launch = expoCli.expoCommandAsync;

expoCli.expoCommandAsync = (dir, args, options) => {
  console.log('Pinned EAS buildBundlesAsync command:', JSON.stringify(args));
  console.log('Effective bundling flag:', options.extraEnv.EXPO_NO_BUNDLE_SPLITTING, '; local witness worker cap: 2');

  return launch(dir, [...args, '--max-workers', '2'], options);
};

await require('eas-cli/build/project/publish.js').buildBundlesAsync({
  projectDir: new URL('..', import.meta.url).pathname,
  inputDir: process.env.PILOT_NATIVE_OUTPUT || 'dist-native',
  exp: { sdkVersion: '56.0.0' }, platformFlag: 'all', extraEnv,
});
console.log('Offline EAS native/DOM export completed; no provider command called.');
