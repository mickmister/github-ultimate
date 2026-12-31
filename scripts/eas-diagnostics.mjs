import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const failedSource = '34e8a03736e27c6a0ea91692c9464ec1e49bb4a1';
const bundle = 'dev.alohak.mobile.v3';
const profile = 'v3-development';
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const statuses = new Set(['NEW', 'IN_QUEUE', 'IN_PROGRESS', 'PENDING_CANCEL', 'ERRORED', 'FINISHED', 'CANCELED']);
const active = new Set(['NEW', 'IN_QUEUE', 'IN_PROGRESS', 'PENDING_CANCEL']);

export class DiagnosticError extends Error {}

const fail = category => { throw new DiagnosticError(category); };

// These are subsets of the installed 27.7.2 AppleAppIdentifierQuery and
// IosAppCredentialsQuery shapes. Never spread credential fragments: those include
// private keys, profiles and device arrays. IDs are consumed only as existence checks.
export const identifierQuery = `query DiagnosticIdentifier($accountName: String!, $bundleIdentifier: String!) {
  account { byName(accountName: $accountName) { appleAppIdentifiers(bundleIdentifier: $bundleIdentifier) { id } } }
}`;
export const signingQuery = `query DiagnosticSigning($projectFullName: String!, $appleAppIdentifierId: String!, $iosDistributionType: IosDistributionType) {
  app { byFullName(fullName: $projectFullName) { iosAppCredentials(filter: { appleAppIdentifierId: $appleAppIdentifierId }) {
    iosAppBuildCredentialsList(filter: { iosDistributionType: $iosDistributionType }) {
      distributionCertificate { id } provisioningProfile { id }
    }
  } } }
}`;

export function signingDependencies(app) {
  const require = createRequire(resolve(app, 'package.json'));

  if (require('eas-cli/package.json').version !== '27.7.2') fail('SIGNING_READ_UNAVAILABLE');

  const { createGraphqlClient } = require('eas-cli/build/commandUtils/context/contextUtils/createGraphqlClient');
  const cliRequire = createRequire(require.resolve('eas-cli/package.json'));

  return { createGraphqlClient, gql: cliRequire('graphql-tag') };
}

// Run in a separate, fully captured process: CLI GraphQL internals may log errors.
export async function signingWorker(app, env = process.env) {
  if (!env.EXPO_TOKEN) fail('SIGNING_READ_UNAVAILABLE');

  const { createGraphqlClient, gql } = signingDependencies(app);
  const client = createGraphqlClient({ accessToken: env.EXPO_TOKEN, sessionSecret: null });

  const query = async (text, variables) => {
    const result = await client.query(gql(text), variables).toPromise();

    if (result.error || !result.data) fail('SIGNING_READ_UNAVAILABLE');

    return result.data;
  };

  const data = await query(identifierQuery, { accountName: env.EXPO_OWNER, bundleIdentifier: bundle });
  const identifiers = data.account?.byName?.appleAppIdentifiers;

  if (!Array.isArray(identifiers)) fail('SIGNING_READ_UNAVAILABLE');

  let credentialSets = 0, completeSets = 0;

  for (const identifier of identifiers) {
    if (!uuid.test(identifier?.id)) fail('SIGNING_READ_UNAVAILABLE');

    const data = await query(signingQuery, { projectFullName: `@${env.EXPO_OWNER}/alohak`, appleAppIdentifierId: identifier.id, iosDistributionType: 'AD_HOC' });
    const credentials = data.app?.byFullName?.iosAppCredentials;

    if (!Array.isArray(credentials)) fail('SIGNING_READ_UNAVAILABLE');

    for (const credential of credentials) {
      if (!Array.isArray(credential.iosAppBuildCredentialsList)) fail('SIGNING_READ_UNAVAILABLE');

      for (const set of credential.iosAppBuildCredentialsList) {
        credentialSets++;

        if (set.distributionCertificate?.id && set.provisioningProfile?.id) completeSets++;
      }
    }
  }

  return { identifiers: identifiers.length, credentialSets, completeSets };
}

function captured(command, args, cwd, category) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 120000 });

  if (result.status !== 0 || result.error) fail(category);

  return result.stdout;
}

function json(text, category) {
  try { return JSON.parse(text); } catch { fail(category); }
}

export function diagnose({ source, env = process.env, cli, signing }) {
  if (source !== failedSource || !env.EXPO_TOKEN || !uuid.test(env.EXPO_PROJECT_ID ?? '') || !/^[\w-]+$/.test(env.EXPO_OWNER ?? '')) fail('INVALID_DIAGNOSTIC_INPUT');

  // History first. Never confuse provider failure or malformed output with zero builds.
  const builds = [];
  let exhausted = false;

  for (let offset = 0; offset < 500; offset += 50) {
    const page = cli(['build:list', '--platform', 'ios', '--build-profile', profile, '--app-identifier', bundle,
      '--git-commit-hash', source, '--limit', '50', '--offset', String(offset), '--non-interactive', '--json'], 'HISTORY_UNREADABLE');

    if (!Array.isArray(page) || page.length > 50) fail('HISTORY_UNREADABLE');

    for (const build of page) {
      if (!uuid.test(build?.id) || !statuses.has(build.status) || build.gitCommitHash !== source || build.platform !== 'IOS' || build.buildProfile !== profile || build.appIdentifier !== bundle || build.updateChannel?.name !== profile || builds.some(b => b.id === build.id)) fail('HISTORY_AMBIGUOUS');

      builds.push({ id: build.id, status: build.status, source, profile, channel: profile });
    }

    if (page.length < 50) { exhausted = true; break; }
  }

  if (!exhausted) fail('HISTORY_INCOMPLETE');

  const config = cli(['config', '--platform', 'ios', '--profile', profile, '--non-interactive', '--json'], 'CONFIG_UNREADABLE');
  const app = config?.appConfig, build = config?.buildProfile;

  if (app?.ios?.bundleIdentifier !== bundle || app?.slug !== 'alohak' || app?.owner !== env.EXPO_OWNER || app?.extra?.eas?.projectId !== env.EXPO_PROJECT_ID || build?.channel !== profile || build?.credentialsSource !== 'remote' || build?.distribution !== 'internal' || build?.developmentClient !== true) fail('CONFIG_IDENTITY_MISMATCH');

  const metadata = signing();

  if (!metadata || !['identifiers', 'credentialSets', 'completeSets'].every(k => Number.isSafeInteger(metadata[k]) && metadata[k] >= 0) || metadata.completeSets > metadata.credentialSets) fail('SIGNING_READ_UNAVAILABLE');

  return {
    source, profile, channel: profile, historyReadable: true, matchingBuilds: builds.length, builds,
    historyCategory: builds.some(b => active.has(b.status)) ? 'MATCHING_BUILD_ACTIVE_DO_NOT_RESUBMIT' : builds.length ? 'MATCHING_BUILDS_FOUND_REVIEW_STATUS' : 'NO_MATCHING_BUILD_RECORDED_NOT_PROOF_OF_NO_SUBMISSION',
    configIdentityMatches: true,
    signing: { identifierExists: metadata.identifiers > 0, credentialSets: metadata.credentialSets, completeSets: metadata.completeSets,
      category: metadata.completeSets > 0 ? 'REMOTE_SIGNING_RECORDS_PRESENT_VALIDITY_UNVERIFIED' : 'REMOTE_SIGNING_RECORDS_INCOMPLETE' },
    priorFailure: 'UNKNOWN_PRIOR_RAW_ERROR_DESTROYED_NOT_RECOVERABLE_BY_THIS_ROUTE',
    readiness: 'APPLE_VALIDITY_DEVICE_COVERAGE_AND_BUILD_SUCCESS_NOT_VERIFIED',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const app = resolve(process.argv[3] ?? 'diagnostic-source/ui');

    if (process.argv[2] === 'signing-worker') {
      console.log(JSON.stringify(await signingWorker(app)));
    } else {
      const require = createRequire(resolve(app, 'package.json'));

      if (require('eas-cli/package.json').version !== '27.7.2') fail('CLI_VERSION_MISMATCH');

      const source = captured('git', ['rev-parse', 'HEAD'], app, 'SOURCE_UNREADABLE').trim();
      const report = diagnose({ source,
        cli: (args, category) => json(captured(process.execPath, [require.resolve('eas-cli/bin/run'), ...args], app, category), category),
        signing: () => json(captured(process.execPath, [resolve(process.argv[1]), 'signing-worker', app], app, 'SIGNING_READ_UNAVAILABLE'), 'SIGNING_READ_UNAVAILABLE'),
      });
      const output = JSON.stringify(report, null, 2);

      console.log(output);

      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Read-only EAS diagnostics\n\n\`\`\`json\n${output}\n\`\`\`\n`);
    }
  } catch (error) {
    console.error(error instanceof DiagnosticError ? error.message : 'DIAGNOSTIC_UNAVAILABLE_DETAILS_WITHHELD');
    process.exitCode = 1;
  }
}
