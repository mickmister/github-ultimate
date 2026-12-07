import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function appTarget(env: Record<string, string | undefined>) {
  const target = env.EAS_APP_TARGET ?? 'mobile';
  if (target !== 'mobile' && target !== 'ui') throw new Error('Choose mobile or ui app target.');
  return target;
}

/** Explicit, allowlisted dispatch values; user text is never shell source. */
export function releasePlan(env: Record<string, string | undefined>) {
  const target = appTarget(env);
  const operation = env.EAS_OPERATION;
  const platform = env.EAS_PLATFORM;
  const profile = env.EAS_PROFILE;
  if (!operation || !['build', 'update'].includes(operation)) throw new Error('Choose build or update.');
  if (!platform || !['all', 'android', 'ios'].includes(platform)) throw new Error('Choose all, android or ios.');
  if (!profile || !['development', 'preview', 'production'].includes(profile)) throw new Error('Choose development, preview or production.');
  if (!env.EXPO_TOKEN) throw new Error('Configure the repository EXPO_TOKEN secret.');
  if (!/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(env.EXPO_PROJECT_ID ?? '')) throw new Error('Configure repository secret EXPO_PROJECT_ID with the Alohak project UUID.');
  if (!/^[\w-]+$/.test(env.EXPO_OWNER ?? '')) throw new Error('Configure repository secret EXPO_OWNER with the Expo account/organization name.');
  const entry = env.EXPO_PUBLIC_ALOHAK_URL ?? '';
  if (entry) {
    const url = new URL(entry);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('EXPO_PUBLIC_ALOHAK_URL must be a public HTTPS entry URL, without credentials.');
  }
  const message = env.EAS_MESSAGE || `Alohak ${env.GITHUB_SHA || 'manual release'}`;
  if (message.length > 1000 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(message)) throw new Error('Update message must be at most 1000 characters without control codes.');
  if (target === 'ui' && operation !== 'build') throw new Error('UI releases are binary builds only; legacy OTA remains mobile.');
  const args = operation === 'build'
    ? ['build', '--platform', platform, '--profile', profile, '--non-interactive', '--wait', '--json']
    : ['update', '--platform', platform, '--channel', profile, '--environment', profile, '--message', message, '--non-interactive', '--json'];
  return {
    target, operation, platform, profile, args: target === 'ui' ? [...args, '--freeze-credentials'] : args,
    // These are PUBLIC configuration, also uploaded in eas.json so the remote
    // build resolves the SAME project/entry as the dispatch runner. No tokens.
    publicEnv: { EXPO_PROJECT_ID: env.EXPO_PROJECT_ID!, EXPO_OWNER: env.EXPO_OWNER!, ...(target === 'mobile' ? { EXPO_PUBLIC_ALOHAK_URL: entry } : {}) },
  };
}

type EASConfig = { build: Record<string, { env?: Record<string, string>; channel?: string; environment?: string }> };
export function configuredBuildProfiles(config: EASConfig, plan: ReturnType<typeof releasePlan>): EASConfig {
  // EAS rejects empty env values, including an unset optional deployment URL.
  const env = Object.fromEntries(Object.entries({ ...config.build.base.env, ...plan.publicEnv }).filter(([, value]) => value !== ''));
  return { ...config, build: { ...config.build, base: { ...config.build.base, env } } };
}

export function inspectBuildArgs(id: string) {
  if (!/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(id)) throw new Error('Choose an existing EAS build UUID.');
  return ['build:view', id, '--json'];
}

// EAS can print provisioning/device details on either stream, even on failure.
// Keep raw output opt-in; only the allowlisted release summary is public by default.
function showRawOutput(result: { stdout?: string | null; stderr?: string | null }) {
  if (process.env.EAS_OUTPUT_LOGS !== 'true') return;
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
}

function parseReceipt(text: string) {
  try { return JSON.parse(text); }
  catch { throw new Error('Could not parse the EAS result. Check the Expo dashboard for details.'); }
}

async function inspectBuild(id: string) {
  const result = spawnSync('pnpm', ['--dir', appTarget(process.env), 'exec', 'eas', ...inspectBuildArgs(id)], { cwd: new URL('..', import.meta.url), encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  showRawOutput(result);
  if (result.error) throw new Error('Could not run the EAS CLI. Check the Expo dashboard for details.');
  if (result.status !== 0) throw new Error('Could not inspect the existing EAS build.');
  const build = parseReceipt(result.stdout);
  console.log(JSON.stringify({ id: build.id, status: build.status, runtimeVersion: build.runtime?.version ?? build.runtimeVersion, fingerprint: build.fingerprint?.hash, source: build.gitCommitHash, app: build.app?.slug, owner: build.app?.ownerAccount?.name, buildNumber: build.appBuildVersion, installPage: `https://expo.dev/builds/${build.id}` }));
  if (process.env.EAS_OUTPUT_LOGS !== 'true') return;
  // Inspect Expo-owned logs in place; never publish raw bundles or signed log URLs.
  for (const url of build.logFiles ?? []) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') throw new Error('Invalid EAS log URL.');
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error('Could not read EAS build diagnostics.');
    const lines = (await response.text()).split('\n').map(line => {
      try { const item = JSON.parse(line); return `${item.phase}: ${item.msg ?? ''}`; } catch { return line; }
    });
    const selected = lines.filter((line, index) => /error|failed|ERR_|unsupported|openlint/i.test(line) || lines.slice(Math.max(0, index - 3), index).some(value => /error|failed|ERR_/i.test(value)));
    if (selected.length) console.log(selected.slice(-60).join('\n').slice(-20000));
  }
}

async function main() {
  if (process.env.EAS_INSPECT_BUILD) { await inspectBuild(process.env.EAS_INSPECT_BUILD); return; }
  const plan = releasePlan(process.env);
  if (process.argv.includes('--check')) { console.log(`EAS ${plan.operation}: ${plan.platform}, ${plan.profile}; required settings present.`); return; }
  const path = new URL(`../${plan.target}/eas.json`, import.meta.url);
  const original = readFileSync(path, 'utf8');
  // EAS uploads the worktree, including this public config diff. Restore it on
  // success/failure so local invocations cannot leave release config changes.
  writeFileSync(path, JSON.stringify(configuredBuildProfiles(JSON.parse(original), plan), null, 2) + '\n');
  try {
    const result = spawnSync('pnpm', ['--dir', plan.target, 'exec', 'eas', ...plan.args], {
      cwd: new URL('..', import.meta.url), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, ...plan.publicEnv }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    showRawOutput(result);
    if (process.env.EAS_RESULT_PATH && result.stdout) writeFileSync(process.env.EAS_RESULT_PATH, result.stdout, { mode: 0o600 });
    if (result.error) throw new Error('Could not run the EAS CLI. Check the Expo dashboard for details.');
    if (result.status !== 0) throw new Error(`EAS ${plan.operation} failed (exit ${result.status ?? 'unknown'}). Check the Expo dashboard for details; raw EAS output is hidden by default.`);
    const receipt = parseReceipt(result.stdout);
    const project = `https://expo.dev/accounts/${plan.publicEnv.EXPO_OWNER}/projects/alohak`;
    const records: { id?: string; platform?: string; group?: string; runtimeVersion?: string; runtime?: { version?: string }; gitCommitHash?: string }[] = Array.isArray(receipt) ? receipt : [receipt];
    const links = plan.operation === 'build'
      ? records.filter(item => typeof item.id === 'string' && /^[\w-]+$/.test(item.id)).map(item => `[${item.platform ?? 'Build'} build / install](${project}/builds/${item.id})`)
      : records.filter(item => typeof item.group === 'string' && /^[\w-]+$/.test(item.group)).map(item => `[Update group](${project}/updates/${item.group})`);
    const references = records.map(item => ({ platform: item.platform, id: item.id, group: item.group, runtimeVersion: item.runtimeVersion ?? item.runtime?.version, source: item.gitCommitHash ?? process.env.GITHUB_SHA }));
    // Compact public release references are enough to verify the Expo publication.
    // Raw receipts stay ephemeral; agent workflows do not upload Actions artifacts.
    const source = process.env.GITHUB_REPOSITORY && process.env.GITHUB_SHA ? `[${process.env.GITHUB_SHA}](https://github.com/${process.env.GITHUB_REPOSITORY}/commit/${process.env.GITHUB_SHA})` : `\`${process.env.GITHUB_SHA ?? 'local'}\``;
    const summary = `## EAS ${plan.operation}\n\nSource: ${source}\n\nPlatform: ${plan.platform} · Profile/channel: ${plan.profile}\n\n${[...new Set(links)].join(' · ') || `[Expo project](${project})`}\n\nRelease references: ${JSON.stringify(references)}\n`;
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
    console.log(summary);
  } finally { writeFileSync(path, original); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error instanceof Error ? error.message : 'EAS release failed.'); process.exitCode = 1; });
}
