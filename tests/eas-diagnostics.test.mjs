import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parse } from 'yaml';
import { spawnSync } from 'node:child_process';
import { diagnose, failedSource, identifierQuery, signingQuery, signingDependencies } from '../scripts/eas-diagnostics.mjs';
const require = createRequire(new URL('../ui/package.json', import.meta.url));
const id = 'c198f19d-590b-4362-85f8-9e48c34db45a';
const profile = 'v3-development';
const secret = 'PRIVATE_DEVICE_signed-url_token';
const env = { EXPO_TOKEN: secret, EXPO_PROJECT_ID: id, EXPO_OWNER: 'example' };
const record = { id, platform: 'IOS', status: 'FINISHED', gitCommitHash: failedSource, buildProfile: profile, appIdentifier: 'dev.alohak.mobile.v3', updateChannel: { name: profile }, error: secret, artifacts: { buildUrl: secret }, devices: [secret] };
const config = { appConfig: { slug: 'alohak', owner: 'example', ios: { bundleIdentifier: record.appIdentifier }, extra: { eas: { projectId: id }, secret } }, buildProfile: { channel: profile, credentialsSource: 'remote', distribution: 'internal', developmentClient: true } };
test('actual signing-worker dependencies load offline from the pinned CLI closure', () => {
  const { gql, createGraphqlClient } = signingDependencies(new URL('../ui/', import.meta.url).pathname);
  assert.equal(typeof createGraphqlClient, 'function');
  assert.equal(gql(identifierQuery).kind, 'Document');
  assert.equal(gql(signingQuery).kind, 'Document');
});
function run({ pages = [[record]], cfg = config, metadata = { identifiers: 1, credentialSets: 1, completeSets: 1 }, ...overrides } = {}) {
  const calls = [];
  const result = diagnose({ source: failedSource, env, signing: () => metadata, cli: args => { calls.push(args); return args[0] === 'config' ? cfg : pages.shift(); }, ...overrides });
  return { result, calls };
}
test('only supported read-only CLI commands, exact source/app/profile and whitelisted output', () => {
  const { result, calls } = run();
  assert.deepEqual(calls, [
    ['build:list', '--platform', 'ios', '--build-profile', profile, '--app-identifier', record.appIdentifier, '--git-commit-hash', failedSource, '--limit', '50', '--offset', '0', '--non-interactive', '--json'],
    ['config', '--platform', 'ios', '--profile', profile, '--non-interactive', '--json'],
  ]);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|signed-url|token|artifacts|devices/);
  assert.deepEqual(result.builds, [{ id, status: 'FINISHED', source: failedSource, profile, channel: profile }]);
  assert.match(result.priorFailure, /UNKNOWN.*DESTROYED/);
  assert.match(result.signing.category, /VALIDITY_UNVERIFIED/);
  assert.equal(require('eas-cli/package.json').version, '27.7.2');
  for (const [name, args] of [['build/list', calls[0]], ['config', calls[1]]]) {
    const command = require(`eas-cli/build/commands/${name}.js`).default;
    for (const flag of args.filter(arg => arg.startsWith('--'))) assert.ok(command.flags[flag.slice(2)], flag);
  }
});
test('zero builds is distinct from failed/unreadable or ambiguous history', () => {
  const empty = run({ pages: [[]] }).result;
  assert.equal(empty.matchingBuilds, 0);
  assert.match(empty.historyCategory, /NOT_PROOF/);
  for (const page of [null, {}, [{ ...record, status: 'FUTURE_STATUS' }], [{ ...record, gitCommitHash: 'a'.repeat(40) }], [{ ...record, updateChannel: null }], [record, record]]) {
    assert.throws(() => run({ pages: [page] }), /HISTORY_(UNREADABLE|AMBIGUOUS)/);
  }
  assert.throws(() => run({ cli: () => { throw new Error('provider failure'); } }), /provider failure/);
});
test('active and errored builds never imply successful readiness or permit retry', () => {
  for (const status of ['NEW', 'IN_QUEUE', 'IN_PROGRESS', 'PENDING_CANCEL']) assert.match(run({ pages: [[{ ...record, status }]] }).result.historyCategory, /DO_NOT_RESUBMIT/);
  for (const status of ['ERRORED', 'CANCELED', 'FINISHED']) assert.match(run({ pages: [[{ ...record, status }]] }).result.historyCategory, /REVIEW_STATUS/);
  assert.match(run({ metadata: { identifiers: 0, credentialSets: 0, completeSets: 0 } }).result.signing.category, /INCOMPLETE/);
  assert.throws(() => run({ metadata: null }), /SIGNING_READ_UNAVAILABLE/);
  assert.throws(() => run({ cfg: {} }), /CONFIG_IDENTITY_MISMATCH/);
  assert.throws(() => run({ source: 'a'.repeat(40) }), /INVALID_DIAGNOSTIC_INPUT/);
});
test('pagination completeness is explicit and capped', () => {
  const page = Array.from({ length: 50 }, (_, i) => ({ ...record, id: `${i.toString(16).padStart(8, '0')}-590b-4362-85f8-9e48c34db45a` }));
  const { result, calls } = run({ pages: [page, []] });
  assert.equal(result.matchingBuilds, 50);
  assert.equal(calls[1][calls[1].indexOf('--offset') + 1], '50');
  assert.throws(() => run({ pages: [page, null] }), /HISTORY_UNREADABLE/);
  const pages = Array.from({ length: 10 }, (_, n) => page.map((build, i) => ({ ...build, id: `${(n * 50 + i).toString(16).padStart(8, '0')}-590b-4362-85f8-9e48c34db45a` })));
  assert.throws(() => run({ pages }), /HISTORY_INCOMPLETE/);
});
test('executable fails nonzero with fixed text, never arbitrary exceptions or secrets', () => {
  const result = spawnSync(process.execPath, ['scripts/eas-diagnostics.mjs', 'inspect', `/missing/${secret}`], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr.trim(), 'DIAGNOSTIC_UNAVAILABLE_DETAILS_WITHHELD');
});
test('GraphQL selections use installed query shapes, never secret-bearing fragments', () => {
  const read = name => readFileSync(require.resolve(`eas-cli/build/${name}.js`), 'utf8');
  const identifier = read('credentials/ios/api/graphql/queries/AppleAppIdentifierQuery');
  const credentials = read('credentials/ios/api/graphql/queries/IosAppCredentialsQuery');
  assert.ok(identifier.includes('appleAppIdentifiers(bundleIdentifier: $bundleIdentifier)'));
  assert.ok(credentials.includes('iosAppCredentials(filter: { appleAppIdentifierId: $appleAppIdentifierId })'));
  assert.ok(credentials.includes('filter: { iosDistributionType: $iosDistributionType }'));
  const fields = read('graphql/types/credentials/IosAppBuildCredentials');
  for (const field of ['distributionCertificate', 'provisioningProfile']) assert.ok(fields.includes(field));
  assert.doesNotMatch(identifierQuery + signingQuery, /mutation|\.\.\.|certificateP12|certificatePassword|appleDevices|appleTeam|expiration|status/);
});
test('workflow is dispatch-only, fixed failed app source, prepared frozen dependencies, no build or artifacts', () => {
  const workflow = parse(readFileSync(new URL('../.github/workflows/ui-build-eas.yml', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  const steps = workflow.jobs.inspect.steps;
  assert.equal(workflow.on.workflow_dispatch.inputs.operation.default, 'build');
  assert.equal(workflow.jobs.inspect.if, "inputs.operation == 'inspect-failed-v3'");
  assert.equal(workflow.jobs.build.if, "inputs.operation != 'inspect-failed-v3'");
  assert.equal(steps[1].with.ref, failedSource);
  const commands = steps.map(s => s.run ?? '').join('\n');
  assert.match(commands, /pnpm install --frozen-lockfile --ignore-scripts/);
  assert.match(commands, /pnpm --dir ui install --frozen-lockfile --ignore-scripts/);
  assert.match(commands, /prepare:native/);
  assert.doesNotMatch(commands, /eas (build|update|credentials)|upload-artifact/);
  assert.equal(steps.at(-1).env.EXPO_TOKEN, '${{ secrets.EXPO_TOKEN }}');
  const normal = readFileSync(new URL('../.github/workflows/ui-build-eas.yml', import.meta.url), 'utf8');
  assert.match(normal, /--freeze-credentials/);
  assert.equal(parse(normal).on.workflow_dispatch.inputs.output_eas_build_to_logs.default, false);
});
