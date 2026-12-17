import { appendFileSync } from 'node:fs';
import { sourceGuard, ref, run, fresh, ReleaseError } from './eas-preview-policy.mts';

// One operation always covers both targets: replacing a pending event cannot discard UI eligibility.
try {
  const eventSha = sourceGuard(true);

  if (process.argv[2] === 'bind') {
    run('git', ['fetch', '--no-tags', 'origin', ref]);
    const source = run('git', ['rev-parse', 'FETCH_HEAD']).trim();

    if (!/^[a-f0-9]{40}$/.test(source)) throw new ReleaseError('Invalid latest preview source.');

    run('git', ['checkout', '--detach', source]);

    if (!process.env.GITHUB_ENV) throw new ReleaseError('Missing CI environment handoff.');

    appendFileSync(process.env.GITHUB_ENV, `PREVIEW_SOURCE_SHA=${source}\nPREVIEW_EVENT_SHA=${eventSha}\n`);
    console.log(`Preview event: ${eventSha} · bound source: ${source}`);
  } else {
    const source = process.env.PREVIEW_SOURCE_SHA ?? '';

    if (!/^[a-f0-9]{40}$/.test(source)) throw new ReleaseError('Preview source must be bound before verification and publication.');

    console.log(`Preview event: ${eventSha} · published source candidate: ${source}`);

    if (!fresh(source)) throw new ReleaseError('Bound preview source superseded; no publication attempted. Pending latest-tip operation must cover it.');

    process.env.GITHUB_SHA = source;
    process.env.GITHUB_EVENT_NAME = 'push';
    process.env.PREVIEW_REQUIRED = '1';
    process.env.PROFILE = 'preview';
    process.env.PLATFORM = 'all';

    // No retries: a failed provider call may already have published. UI is required and runs first.
    console.log(run(process.execPath, ['--experimental-strip-types', 'scripts/ui-eas-update.mts']));
    console.log('UI operation completed; legacy publication follows. Later failure does not undo UI publication.');
    console.log(run(process.execPath, ['--experimental-strip-types', 'scripts/mobile-eas-update.mts']));
  }
} catch (error) {
  console.error(error instanceof ReleaseError ? error.message : 'Combined preview operation failed; raw details withheld.');
  process.exitCode = error instanceof ReleaseError ? error.code : 1;
}
