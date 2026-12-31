import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(new URL('../package.json', import.meta.url));
const closures = [new URL('../package.json', import.meta.url), new URL('../../mobile/package.json', import.meta.url)];

void test('both pinned oclif parsers execute workflow flag/value contracts under CI', async () => {
  const previous = process.env.CI;

  process.env.CI = '1';

  try {
    for (const url of closures) {
      const closure = createRequire(url);

      assert.equal(closure('eas-cli/package.json').version, '27.7.2');
      const { Parser } = closure(closure.resolve('@oclif/core', { paths: [closure.resolve('eas-cli/package.json')] }));
      const cases: [string, string[], Record<string, unknown>][] = [
        ['config', ['--platform', 'ios', '--profile', 'v3-development', '--non-interactive', '--json'], { platform: 'ios', profile: 'v3-development', 'non-interactive': true, json: true }],
        ['channel/view', ['v3-development', '--json'], { json: true, 'non-interactive': true }],
        ['channel/view', ['preview', '--json', '--non-interactive'], { json: true, 'non-interactive': true }],
        ['channel/list', ['--limit', '25', '--offset', '50', '--non-interactive', '--json'], { limit: 25, offset: 50, json: true }],
        ['update/index', ['--platform', 'all', '--branch', 'v3-development', '--environment', 'development', '--message', 'literal $text', '--non-interactive', '--json'], { platform: 'all', branch: 'v3-development', environment: 'development', message: 'literal $text', json: true }],
        ['update/index', ['--platform', 'android', '--channel', 'production', '--environment', 'production', '--message', 'literal $text', '--non-interactive', '--json'], { platform: 'android', channel: 'production', environment: 'production', message: 'literal $text', json: true }],
        ['build/list', ['--platform', 'ios', '--channel', 'preview', '--runtime-version', 'abc', '--status', 'finished', '--distribution', 'internal', '--app-identifier', 'dev.alohak.mobile', '--limit', '1', '--non-interactive', '--json'], { platform: 'ios', channel: 'preview', 'runtime-version': 'abc', status: 'finished', distribution: 'internal', 'app-identifier': 'dev.alohak.mobile', limit: 1, json: true }],
      ];

      for (const [path, argv, expected] of cases) {
        const command = closure(`eas-cli/build/commands/${path}.js`).default;
        const parsed = await Parser.parse(argv, command);

        for (const [key, value] of Object.entries(expected)) assert.equal(parsed.flags[key], value, `${path} --${key}`);
      }
    }
  } finally {
    if (previous === undefined) delete process.env.CI;
    else process.env.CI = previous;
  }
});

void test('real Config resolves selected server environment, JSON shape and profile precedence under CI; query failure is visible and nonzero', () => {
  for (const url of closures) for (const profile of (url.pathname.includes('/mobile/') ? ['development', 'preview', 'production'] : ['v3-development'])) for (const mode of ['query', 'success', 'precedence', 'guard']) {
    // Real Config parser, eas.json inheritance, evaluator, JSON renderer and catch.
    // Substitute only dynamic context and the provider query; no terminal or network.
    const code = `
      const {createRequire}=require('node:module');
      const r=createRequire(${JSON.stringify(url.pathname)});
      const assert=require('node:assert/strict');
      const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
      const deny=()=>{throw new Error('Network forbidden in offline Config test')};
      require('node:http').request=deny;require('node:https').request=deny;global.fetch=deny;
      const C=r('eas-cli/build/commands/config.js').default;
      const {Parser}=r(r.resolve('@oclif/core',{paths:[r.resolve('eas-cli/package.json')]}));
      const {EnvironmentVariablesQuery}=r('eas-cli/build/graphql/queries/EnvironmentVariablesQuery.js');
      const mode=${JSON.stringify(mode)},profile=${JSON.stringify(profile)};
      const environment=profile==='v3-development'?'development':profile;
      const projectId='c198f19d-590b-4362-85f8-9e48c34db45a';
      const projectDir=fs.mkdtempSync(path.join(os.tmpdir(),'eas-config-contract-'));
      const eas=JSON.parse(fs.readFileSync(path.join(path.dirname(${JSON.stringify(url.pathname)}),'eas.json'),'utf8'));
      if(mode==='precedence')eas.build[profile].env={CONFIG_PROBE:'profile-value'};
      fs.writeFileSync(path.join(projectDir,'eas.json'),JSON.stringify(eas));
      const c=new C([],{});let queried=false,calls=0;
      c.parse=()=>Parser.parse(['--platform','ios','--profile',profile,'--non-interactive','--json'],C);
      c.getContextAsync=async(_,options)=>{
        assert.equal(options.nonInteractive,true);
        assert.equal(options.withServerSideEnvironment,null);
        return {projectDir,getDynamicLoggedInAsync:async()=>({graphqlClient:{}}),
          getDynamicPublicProjectConfigAsync:async opts=>{
            calls++;
            if(queried)assert.equal(opts.env.CONFIG_PROBE,mode==='precedence'?'profile-value':'server-value');
            if(mode==='guard'){
              Object.assign(process.env,opts.env,{EXPO_OWNER:'offline-owner',EXPO_PROJECT_ID:projectId});
              const expoRequire=createRequire(r.resolve('expo/package.json'));
              const {getConfig}=expoRequire('@expo/config');
              return {projectId,exp:getConfig(path.dirname(${JSON.stringify(url.pathname)}),{skipSDKVersionRequirement:true}).exp};
            }
            return {projectId,exp:{name:'offline-app',extra:{probe:opts.env?.CONFIG_PROBE}}};
          }};
      };
      EnvironmentVariablesQuery.byAppIdWithSensitiveAsync=async(_,args)=>{
        assert.equal(args.appId,projectId);assert.equal(args.environment,environment);
        queried=true;
        if(mode==='query')throw new Error('underlying environment query denied');
        return [{name:'CONFIG_PROBE',value:'server-value'}];
      };
      (async()=>{
        try{await c.runAsync();assert.equal(calls,2);assert.equal(queried,true)}
        catch(e){try{await c.catch(e)}catch{process.exitCode=1}}
        finally{fs.rmSync(projectDir,{recursive:true,force:true})}
      })();
    `;
    const result = spawnSync(process.execPath, ['-e', code], {
      env: { ...process.env, CI: '1', EXPO_TOKEN: 'offline-token', EXPO_NO_TELEMETRY: '1', SENTRY_DSN: '' },
      encoding: 'utf8', timeout: 15000,
    });
    const output = result.stdout + result.stderr;

    assert.equal(result.error, undefined, output);

    if (mode === 'query') {
      assert.notEqual(result.status, 0, output);
      assert.match(output, /underlying environment query denied/);
      assert.match(output, new RegExp(`Failed to pull env variables for environment ${profile === 'v3-development' ? 'development' : profile}`));
      assert.equal(result.stdout.trim(), '');
    } else {
      assert.equal(result.status, 0, output);
      const config = JSON.parse(result.stdout);

      assert.equal(config.buildProfile.environment, profile === 'v3-development' ? 'development' : profile);

      if (mode === 'guard') {
        const target = url.pathname.includes('/mobile/') ? 'mobile' : 'ui';
        const dir = mkdtempSync(join(tmpdir(), 'resolved-config-guard-'));
        const file = join(dir, 'config.json');

        const guard = (value: unknown, selectedTarget = target, environment = config.buildProfile.environment) => {
          writeFileSync(file, JSON.stringify(value));

          return spawnSync(process.execPath, ['--experimental-strip-types', new URL('../../scripts/eas-update-check.mts', import.meta.url).pathname, 'config', selectedTarget, environment, file], {
            encoding: 'utf8', timeout: 10000,
            env: { ...process.env, EXPO_OWNER: 'offline-owner', EXPO_PROJECT_ID: 'c198f19d-590b-4362-85f8-9e48c34db45a' },
          });
        };

        try {
          // Actual pinned Config output (profile inheritance + real app config)
          // feeds the real guard CLI, not a separate profile-string assertion.
          assert.deepEqual(config.buildProfile.env, target === 'ui' ? { EXPO_NO_BUNDLE_SPLITTING: '1' } : { OPENLINT_SKIP_NATIVE_BUILD: '1' });
          const accepted = guard(config);

          assert.equal(accepted.error, undefined);
          assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
          const key = target === 'ui' ? 'EXPO_NO_BUNDLE_SPLITTING' : 'OPENLINT_SKIP_NATIVE_BUILD';
          const otherKey = target === 'ui' ? 'OPENLINT_SKIP_NATIVE_BUILD' : 'EXPO_NO_BUNDLE_SPLITTING';

          for (const env of [null, [], 'invalid', 1, false, { [key]: '0' }, { [key]: 1 }, { [key]: true }, { [otherKey]: '1' }, { EXPO_OWNER: 'private-override' }, { [key]: '1', EXPO_PROJECT_ID: 'private-override' }]) {
            const rejected = guard({ ...config, buildProfile: { ...config.buildProfile, env } });

            assert.equal(rejected.status, 1, JSON.stringify(env));
            assert.match(rejected.stderr, /Unsafe build-profile env override/);
            assert.doesNotMatch(rejected.stdout + rejected.stderr, /private-override/);
          }

          for (const env of [{}, undefined]) assert.equal(guard({ ...config, buildProfile: { ...config.buildProfile, env } }).status, 0);
          assert.match(guard(config, target, 'wrong-environment').stderr, /environment/);
          assert.match(guard({ ...config, appConfig: { ...config.appConfig, owner: 'wrong-owner' } }).stderr, /identity or fingerprint policy mismatch/);
          assert.match(guard({ ...config, appConfig: { ...config.appConfig, runtimeVersion: { policy: 'appVersion' } } }).stderr, /identity or fingerprint policy mismatch/);
        } finally { rmSync(dir, { recursive: true, force: true }); }
      } else {
        assert.equal(config.appConfig.extra.probe, mode === 'precedence' ? 'profile-value' : 'server-value');
        assert.equal(config.appConfig.name, 'offline-app');
      }

      if (url.pathname.includes('/mobile/')) assert.equal(config.buildProfile.env.OPENLINT_SKIP_NATIVE_BUILD, '1');
    }
  }
});

void test('UI build profiles inherit DOM bundling flag and real EAS buildBundlesAsync forwards effective update env offline', async () => {
  const { parse } = createRequire(new URL('../../package.json', import.meta.url))('yaml');
  const workflow = parse(readFileSync(new URL('../../.github/workflows/ui-update-eas.yml', import.meta.url), 'utf8'));
  const steps = workflow.jobs.update.steps;
  const updateEnv = steps.find((s: { name?: string }) => s.name === 'Publish UI update (no retry)').env;

  assert.equal(updateEnv.EXPO_NO_BUNDLE_SPLITTING, '1');
  assert.equal(steps.find((s: { name?: string }) => s.name === 'Publish Legacy update (no retry)').env?.EXPO_NO_BUNDLE_SPLITTING, undefined);
  const { EasJsonAccessor, EasJsonUtils } = require(require.resolve('@expo/eas-json', { paths: [require.resolve('eas-cli/package.json')] }));

  for (const profile of ['v3-development', 'preview', 'production']) {
    const resolved = await EasJsonUtils.getBuildProfileAsync(EasJsonAccessor.fromProjectPath(new URL('..', import.meta.url).pathname), 'ios', profile);

    assert.equal(resolved.env.EXPO_NO_BUNDLE_SPLITTING, '1', `${profile} remote binary packaging env`);
    assert.equal(resolved.environment, profile === 'v3-development' ? 'development' : profile);
    assert.equal(resolved.channel, profile === 'v3-development' ? profile : `v3-${profile}`);
  }

  // Invoke pinned EAS's actual command assembler; replace only process launch,
  // never call an authenticated EAS command or a provider. Actual Expo export is
  // a separate opt-in command witness (scripts/review-pilot-eas-export.mjs).
  const expoCli = require('eas-cli/build/utils/expoCli.js');
  const original = expoCli.expoCommandAsync;
  const calls: { args: string[]; env: Record<string, string | undefined> }[] = [];

  expoCli.expoCommandAsync = async (_dir: string, args: string[], options: { extraEnv: Record<string, string> }) => { calls.push({ args, env: { ...process.env, ...options.extraEnv } }); };

  try {
    await require('eas-cli/build/project/publish.js').buildBundlesAsync({ projectDir: new URL('..', import.meta.url).pathname, inputDir: 'offline-bundle-test', exp: { sdkVersion: '56.0.0' }, platformFlag: 'all', extraEnv: updateEnv });
  } finally { expoCli.expoCommandAsync = original; }

  assert.equal(calls.length, 1);
  // pnpm's strict closure has @expo/cli nested under expo, not directly
  // resolvable from ui: this pinned EAS version uses its fallback argument form.
  assert.deepEqual(calls[0].args, ['export', '--output-dir', 'offline-bundle-test', '--experimental-bundle', '--non-interactive', '--dump-sourcemap', '--dump-assetmap', '--platform=all']);
  assert.equal(calls[0].env.EXPO_NO_BUNDLE_SPLITTING, '1');
});

void test('pinned CLI update JSON adapter yields actual branch/runtime/source receipt fields', () => {
  const { getUpdateJsonInfosForUpdates } = require('eas-cli/build/update/utils.js');
  const [receipt] = getUpdateJsonInfosForUpdates([{id:'update-id',group:'group-id',branch:{name:'v3-development'},runtime:{version:'fingerprint'},platform:'ios',gitCommitHash:'source'}]);

  assert.equal(receipt.branch,'v3-development');
  assert.equal(receipt.runtimeVersion,'fingerprint');
  assert.equal(receipt.gitCommitHash,'source');
  assert.equal(receipt.group,'group-id');
});
