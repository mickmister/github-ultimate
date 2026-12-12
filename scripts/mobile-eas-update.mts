import { sourceGuard, fresh, previewDestination, eas, run, ReleaseError } from './eas-preview-policy.mts';

try {
  const profile = process.env.PROFILE ?? 'preview';
  const platform = process.env.PLATFORM ?? 'ios';
  if (!['preview', 'development', 'production'].includes(profile) || !['ios', 'android', 'all'].includes(platform)) {
    throw new ReleaseError('Invalid legacy release profile or platform.');
  }
  process.env.OUTPUT_EAS_BUILD_TO_LOGS = 'false';
  process.env.PROFILE = profile;
  process.env.PLATFORM = platform;
  if (!process.env.EXPO_TOKEN || !/^[\w-]+$/.test(process.env.EXPO_OWNER ?? '')
    || process.env.EXPO_PROJECT_ID !== 'c198f19d-590b-4362-85f8-9e48c34db45a') {
    throw new ReleaseError('Configure the selected Alohak project, owner and Expo token.');
  }
  let branch: string | undefined;
  if (profile === 'preview') {
    const sha = sourceGuard(true);
    if (!fresh(sha)) { console.log('Preview skipped-stale (no publish).'); process.exit(0); }
    const config = eas('mobile', ['env:exec', 'preview', 'pnpm exec expo config --type public --json', '--non-interactive']);
    if (config?.extra?.eas?.projectId !== process.env.EXPO_PROJECT_ID || config.owner !== process.env.EXPO_OWNER
      || config.slug !== 'alohak' || config.scheme !== 'alohak'
      || config.updates?.url !== `https://u.expo.dev/${process.env.EXPO_PROJECT_ID}`
      || config.runtimeVersion?.policy !== 'fingerprint'
      || (config.ios?.runtimeVersion && config.ios.runtimeVersion.policy !== 'fingerprint')
      || (config.android?.runtimeVersion && config.android.runtimeVersion.policy !== 'fingerprint')
      || config.ios?.bundleIdentifier !== 'dev.alohak.mobile' || config.android?.package !== 'dev.alohak.mobile') {
      throw new ReleaseError('Legacy preview identity or fingerprint policy mismatch.');
    }
    branch = previewDestination('mobile');
    if (!fresh(sha)) { console.log('Preview skipped-stale (no publish).'); process.exit(0); }
  } else if (process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch') {
    throw new ReleaseError('Non-preview releases require explicit manual dispatch.');
  }
  // Keep the delivered shell helper's public-config restoration, private streams and receipt rendering.
  // All interpolated inputs are passed as environment/argv, never shell source.
  process.env.EAS_DESTINATION = branch ?? profile;
  process.env.EAS_DESTINATION_FLAG = branch ? '--branch' : '--channel';
  const output = run('bash', ['-e', '-c', `
source scripts/eas-release.sh
eas_output
eas_public_config mobile
status=0
pnpm --dir mobile exec eas update --platform "$PLATFORM" "$EAS_DESTINATION_FLAG" "$EAS_DESTINATION" --environment "$PROFILE" --message "\${MESSAGE:-Alohak $GITHUB_SHA}" --non-interactive --json >"$eas_tmp/stdout" 2>"$eas_tmp/stderr" || status=$?
eas_result "$status" update
`]);
  // eas_result only renders allowlisted fields; explicitly prohibit its raw-output opt-in here.
  console.log(output);
} catch (error) {
  console.error(error instanceof ReleaseError ? error.message : 'Legacy release failed; raw details withheld.');
  process.exitCode = error instanceof ReleaseError ? error.code : 1;
}
