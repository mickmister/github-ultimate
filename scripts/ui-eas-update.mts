import { eas as query, fresh, sourceGuard, previewDestination, ReleaseError } from './eas-preview-policy.mts';
import { appendFileSync } from 'node:fs';

const eas = (args: string[]): unknown => query('ui', args);
function report(text: string) {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
}
function validateConfig(value: unknown) {
  const config = value as Record<string, any>;
  if (!config || config.slug !== 'alohak' || config.name !== 'Alohak v3' || config.scheme !== 'alohak-v3'
    || config.owner !== process.env.EXPO_OWNER || config.extra?.eas?.projectId !== process.env.EXPO_PROJECT_ID
    || config.updates?.url !== `https://u.expo.dev/${process.env.EXPO_PROJECT_ID}`
    || config.runtimeVersion?.policy !== 'fingerprint'
    || (config.ios?.runtimeVersion && config.ios.runtimeVersion.policy !== 'fingerprint')
    || (config.android?.runtimeVersion && config.android.runtimeVersion.policy !== 'fingerprint')
    || config.ios?.bundleIdentifier !== 'dev.alohak.mobile.v3' || config.android?.package !== 'dev.alohak.mobile.v3') {
    throw new ReleaseError('Expo identity or fingerprint policy mismatch; refusing publication.');
  }
}
try {
  const sha = sourceGuard();
  if (!fresh(sha)) { report(`Source: ${sha} · preview · skipped-stale (no publish)`); }
  else {
    if (!process.env.EXPO_TOKEN || !/^[\w-]+$/.test(process.env.EXPO_OWNER ?? '')
      || process.env.EXPO_PROJECT_ID !== 'c198f19d-590b-4362-85f8-9e48c34db45a') {
      throw new ReleaseError('Configure the selected Alohak project, owner and Expo token.');
    }
    // Validate the actual preview environment too; EAS environment values can override local config.
    validateConfig(eas(['env:exec', 'preview', 'pnpm exec expo config --type public --json', '--non-interactive']));
    const branch = previewDestination('ui');
    if (!fresh(sha)) { report(`Source: ${sha} · preview · skipped-stale (no publish)`); }
    else {
      report(`## UI EAS Update\nSource: ${sha}\nChannel: v3-preview · EAS branch: ${branch} · Environment: preview · Platforms: ios, android`);
      const updates = eas(['update', '--platform', 'all', '--branch', branch, '--environment', 'preview',
        '--message', `ui ${sha}`, '--non-interactive', '--json']);
      if (!Array.isArray(updates) || updates.length !== 2) throw new ReleaseError('Publication response incomplete; check Expo dashboard before retrying.');
      const platforms = new Set<string>();
      for (const update of updates) {
        if (!update || !['ios', 'android'].includes(update.platform) || platforms.has(update.platform)
          || !/^[a-f0-9]{32,64}$/.test(update.runtimeVersion ?? '')
          || !/^[a-f0-9-]{36}$/.test(update.group ?? '') || update.gitCommitHash !== sha || update.branch !== branch) {
          throw new ReleaseError('Publication receipt mismatch; check Expo dashboard before retrying.');
        }
        platforms.add(update.platform);
        report(`- ${update.platform}: published group ${update.group} · runtime ${update.runtimeVersion}`);
        // Server-side filtering avoids guessing native changes or scanning a truncated build history.
        const builds = eas(['build:list', '--platform', update.platform, '--channel', 'v3-preview',
          '--runtime-version', update.runtimeVersion, '--status', 'finished', '--distribution', 'internal',
          '--app-identifier', 'dev.alohak.mobile.v3', '--limit', '1', '--non-interactive', '--json']);
        if (!Array.isArray(builds)) throw new ReleaseError('Compatibility query invalid; delivery unknown.');
        if (builds.length === 0) {
          report(`  needs-new-binary: no finished matching preview binary found for ${update.platform}. No nonmatching installed binary receives this runtime. Explicitly request a new binary; no build was started.`);
        } else {
          const build = builds[0];
          if (build.status !== 'FINISHED' || build.runtimeVersion !== update.runtimeVersion
            || build.platform !== update.platform.toUpperCase() || !/^[a-f0-9-]{36}$/.test(build.id ?? '')) {
            throw new ReleaseError('Compatibility receipt mismatch; delivery unknown.');
          }
          report(`  matching-build-available: ${build.id}. Only installed matching-runtime binaries on preview are eligible; device delivery is not verified.`);
        }
      }
    }
  }
} catch (error) {
  const known = error instanceof ReleaseError;
  report(known ? error.message : 'Release verification failed; raw details withheld.');
  process.exitCode = known ? error.code : 1;
}
