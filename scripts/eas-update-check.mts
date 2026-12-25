// Read-only release checks. Publication commands belong exclusively in workflow YAML.
import { appendFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const ref = 'refs/heads/vk/46e5-vd-multi-instanc';
const shaPattern = /^[a-f0-9]{40}$/;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();

const fail = (message: string): never => { throw new Error(message); };

const parseJson = (text: string): any => {
  try { return JSON.parse(text); }
  catch { return fail('Invalid JSON response; inspect the named CLI operation. Raw JSON is not rendered.'); }
};

const json = (path: string) => parseJson(readFileSync(path, 'utf8'));

const report = (text: string) => {
  console.log(text);

  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
};

const source = () => {
  const sha = process.env.UPDATE_SOURCE_SHA ?? '';

  if (!shaPattern.test(sha) || git('rev-parse', 'HEAD') !== sha) fail('Bound source does not match HEAD.');

  return sha;
};

function mapping(value: string): { data: { branchId: string; branchMappingLogic: unknown }[] } {
  const result = parseJson(value);

  if (result.version !== 0 || !Array.isArray(result.data) || result.data.some((item: any) => typeof item.branchId !== 'string')) fail('Invalid channel mapping.');

  return result;
}

try {
  const [operation, ...args] = process.argv.slice(2);

  if (operation === 'bind') {
    if (process.env.GITHUB_REF !== ref || !['push', 'workflow_dispatch'].includes(process.env.GITHUB_EVENT_NAME ?? '')) fail('Only the approved workspace branch may run the combined operation.');

    git('fetch', '--no-tags', 'origin', ref);
    const sha = git('rev-parse', 'FETCH_HEAD');

    if (!shaPattern.test(sha)) fail('Invalid latest source.');

    git('checkout', '--detach', sha);
    appendFileSync(process.env.GITHUB_ENV!, `UPDATE_SOURCE_SHA=${sha}\n`);
    report(`Event: ${process.env.GITHUB_SHA} · bound latest approved source: ${sha}`);
  } else if (operation === 'fresh') {
    const sha = source();
    const branch = process.env.UPDATE_COMBINED === '1' ? ref : process.env.GITHUB_REF ?? '';

    if (!branch.startsWith('refs/heads/') || git('ls-remote', '--exit-code', 'origin', branch).split(/\s+/)[0] !== sha) fail('Source superseded immediately before mutation; no publication attempted for this target. Run the latest-source operation.');
  } else if (operation === 'inputs') {
    if (!process.env.EXPO_TOKEN?.trim()) fail('EXPO_TOKEN is required; supply a nonempty Expo access token secret.');

    if (!/^[\w-]+$/.test(process.env.EXPO_OWNER ?? '')) fail('EXPO_OWNER is required; supply the Expo account slug using letters, digits, underscores or hyphens.');

    if (process.env.EXPO_PROJECT_ID !== 'c198f19d-590b-4362-85f8-9e48c34db45a') fail('EXPO_PROJECT_ID must identify the approved Alohak project; correct the project secret.');
  } else if (operation === 'config') {
    const [target, environment, file] = args;
    const { appConfig: config, buildProfile } = json(file);

    if (!['ui', 'mobile'].includes(target) || !['development', 'preview', 'production'].includes(environment)
      || buildProfile?.environment !== environment) fail('Resolved buildProfile.environment does not match the selected update environment.');

    // Config merges profile.env over server values; update does not. Admit only
    // each target's demonstrated build/bundle-only setting, never identity env.
    const env = buildProfile.env === undefined ? {} : buildProfile.env;
    const buildOnlyKey = target === 'ui' ? 'EXPO_NO_BUNDLE_SPLITTING' : 'OPENLINT_SKIP_NATIVE_BUILD';

    if (!env || typeof env !== 'object' || Array.isArray(env) || Object.entries(env).some(([key, value]) => key !== buildOnlyKey || value !== '1')) fail('Unsafe build-profile env override; remove app-config-affecting overrides before OTA validation. Values are not rendered.');

    if (!config || typeof config !== 'object') fail('Missing appConfig in EAS config response.');

    const id = process.env.EXPO_PROJECT_ID;
    const ui = target === 'ui';
    const identity = ui ? 'dev.alohak.mobile.v3' : 'dev.alohak.mobile';

    if (config.name !== (ui ? 'Alohak v3' : 'Alohak') || config.slug !== 'alohak' || config.scheme !== (ui ? 'alohak-v3' : 'alohak')
      || config.owner !== process.env.EXPO_OWNER || config.extra?.eas?.projectId !== id || config.updates?.url !== `https://u.expo.dev/${id}`
      || config.runtimeVersion?.policy !== 'fingerprint' || config.ios?.bundleIdentifier !== identity || config.android?.package !== identity
      || [config.ios?.runtimeVersion, config.android?.runtimeVersion].some(value => value && value.policy !== 'fingerprint')) fail('Selected-environment Expo identity or fingerprint policy mismatch; refusing publication.');
  } else if (operation === 'route') {
    const [channelName, branchName, viewFile, inventoryFile] = args;
    const channel = json(viewFile).currentPage;
    const routes = mapping(channel.branchMapping).data;

    if (channel.name !== channelName || channel.isPaused !== false || routes.length !== 1 || routes[0].branchMappingLogic !== 'true'
      || channel.updateBranches?.length !== 1 || channel.updateBranches[0].name !== branchName || channel.updateBranches[0].id !== routes[0].branchId) fail('Destination must route exclusively to the approved branch without rollout.');

    const pages = readFileSync(inventoryFile, 'utf8').trim().split('\n').map(line => parseJson(line).currentPage);

    if (!pages.length || pages.some(page => !Array.isArray(page)) || pages.at(-1).length !== 0) fail('Channel inventory incomplete.');

    let seen = false;

    for (const other of pages.flat()) {
      const entries = mapping(other.branchMapping).data;

      if (other.name === channelName) {
        if (other.id !== channel.id || other.branchMapping !== channel.branchMapping) fail('Routing changed during verification.');

        seen = true;
      } else if (entries.some(entry => entry.branchId === routes[0].branchId)) fail('Destination branch shared with another channel.');
    }

    if (!seen) fail('Destination absent from all-channel inventory.');
  } else if (operation === 'page') {
    const page = json(args[0]).currentPage;

    if (!Array.isArray(page)) fail('Invalid channel inventory page.');

    appendFileSync(args[1], `${JSON.stringify({ currentPage: page })}\n`);
    console.log(page.length);
  } else if (operation === 'receipt') {
    const [target, channel, branch, environment, platform, file, queryFile] = args;
    const sha = source();
    const updates = json(file);
    const expected = platform === 'all' ? ['ios', 'android'] : [platform];

    if (!Array.isArray(updates) || updates.length !== expected.length) fail('Publication response incomplete.');

    const seen = new Set();
    const queries: string[] = [];

    for (const update of updates) {
      if (!expected.includes(update.platform) || seen.has(update.platform) || !/^[a-f0-9]{32,64}$/.test(update.runtimeVersion ?? '')
        || !uuid.test(update.group ?? '') || update.gitCommitHash !== sha || typeof update.branch !== 'string' || !update.branch.trim() || (branch && update.branch !== branch)) fail('Publication receipt mismatch.');

      seen.add(update.platform);
      report(`Published ${target} · source ${sha} · channel ${channel} · branch ${update.branch} · environment ${environment} · ${update.platform} · runtime ${update.runtimeVersion}\nhttps://expo.dev/accounts/${process.env.EXPO_OWNER}/projects/alohak/updates/${update.group}`);
      queries.push(`${update.platform} ${update.runtimeVersion}`);
    }

    if (queryFile) appendFileSync(queryFile, `${queries.join('\n')}\n`);
  } else if (operation === 'builds') {
    const [platform, runtime, file] = args;
    const builds = json(file);

    if (!Array.isArray(builds)) fail('Invalid matching-runtime build response.');

    if (!builds.length) report(`${platform}: needs-new-binary — no finished matching-runtime binary found. No build was started.`);
    else {
      const build = builds[0];

      if (build.status !== 'FINISHED' || build.runtimeVersion !== runtime || build.platform !== platform.toUpperCase() || !uuid.test(build.id ?? '')) fail('Matching-runtime build receipt mismatch.');

      report(`${platform}: matching-build-available ${build.id}; an available eligible binary is not evidence of installation or device delivery.`);
    }
  } else fail('Unknown release check operation.');
} catch (error) {
  console.error(`EAS ${process.argv[2]} check failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
