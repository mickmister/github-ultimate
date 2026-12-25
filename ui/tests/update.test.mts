import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../package.json', import.meta.url));
const { parse } = require('yaml');
const root = resolve(import.meta.dirname, '../..');
const sha = 'a'.repeat(40);
const runtime = 'b'.repeat(40);
const id = '11111111-2222-3333-4444-555555555555';

function fixture(options: Record<string, string | undefined> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'eas-workflow-'));

  mkdirSync(join(dir, 'scripts'));
  copyFileSync(join(root, 'scripts/eas-update-check.mts'), join(dir, 'scripts/eas-update-check.mts'));
  const fake = `#!${process.execPath}
const fs=require('node:fs'), path=require('node:path');
const args=process.argv.slice(2), tool=path.basename(process.argv[1]);
fs.appendFileSync(process.env.TRACE,JSON.stringify({tool,args,bundleSplitting:process.env.EXPO_NO_BUNDLE_SPLITTING})+'\\n');
const sha='${sha}', runtime='${runtime}', id='${id}';
const out=x=>console.log(JSON.stringify(x));
if(tool==='git') {
  if(args[0]==='rev-parse') console.log(sha);
  if(args[0]==='ls-remote') {
    const f=process.env.TRACE+'.count';const n=fs.existsSync(f)?Number(fs.readFileSync(f))+1:1;fs.writeFileSync(f,String(n));
    console.log((process.env.STALE==='yes'||(process.env.STALE==='legacy'&&n===2)?'c'.repeat(40):sha)+'\\t'+args.at(-1));
  }
  process.exit(0);
}
const target=args[1],cmd=args[4],channel=process.env.MANUAL?process.env.PROFILE:target==='ui'?'v3-development':'preview';
if(process.env.FAIL===cmd && (!process.env.FAIL_TARGET||process.env.FAIL_TARGET===target)) {console.error('Actionable provider error: permission denied for '+cmd);process.exit(17);}
if(cmd==='config') {
  if(process.env.SHAPE){out(process.env.SHAPE==='flat'?{name:'Alohak v3'}:{buildProfile:{environment:'development'}});process.exit(0);}
  if(!args.includes('--non-interactive')||!args.includes('--json')||args[args.indexOf('--platform')+1]!=='ios') process.exit(91);
  const profile=args[args.indexOf('--profile')+1];
  const environment=profile==='v3-development'?'development':profile;
  const env=process.env.OVERRIDE?{[process.env.OVERRIDE]:process.env.OVERRIDE_VALUE||'private-override-value'}:target==='ui'?{EXPO_NO_BUNDLE_SPLITTING:'1'}:{OPENLINT_SKIP_NATIVE_BUILD:'1'};
  out({buildProfile:{environment:process.env.ENVIRONMENT||environment,env},appConfig:{name:target==='ui'?'Alohak v3':'Alohak',slug:'alohak',scheme:target==='ui'?'alohak-v3':'alohak',owner:'example',extra:{eas:{projectId:process.env.IDENTITY==='bad'?'wrong':process.env.EXPO_PROJECT_ID}},updates:{url:'https://u.expo.dev/'+process.env.EXPO_PROJECT_ID},runtimeVersion:{policy:process.env.POLICY||'fingerprint'},ios:{bundleIdentifier:target==='ui'?'dev.alohak.mobile.v3':'dev.alohak.mobile'},android:{package:target==='ui'?'dev.alohak.mobile.v3':'dev.alohak.mobile'}}});
} else if(cmd==='channel:view'||cmd==='channel:list') {
  const mapping={version:0,data:[{branchId:id,branchMappingLogic:process.env.ROUTE==='rollout'?{percent:50}:'true'}]};
  if(process.env.ROUTE==='multi')mapping.data.push({branchId:'other',branchMappingLogic:'true'});
  const c={id,name:channel,isPaused:false,branchMapping:JSON.stringify(mapping),updateBranches:[{id,name:process.env.ROUTE==='wrong'?'wrong':channel}]};
  if(cmd==='channel:view')out({currentPage:c});
  else {const offset=Number(args[args.indexOf('--offset')+1]);out({currentPage:offset===0?[c,...(process.env.ROUTE==='shared'?[{...c,name:'production'}]:[])]:offset===25&&process.env.ROUTE==='late-shared'?[{...c,name:'other'}]:[]});}
} else if(cmd==='update') {
  if(process.env.MALFORMED)console.log('private invalid receipt');
  else out((process.env.MANUAL&&process.env.PLATFORM!=='all'?[process.env.PLATFORM]:['ios','android']).map(platform=>({platform,runtimeVersion:runtime,group:id,branch:process.env.MISSING_BRANCH?undefined:process.env.MANUAL?'existing-release-branch':channel,gitCommitHash:process.env.WRONG_SHA?'d'.repeat(40):sha,manifestPermalink:'private signed URL'})));
} else if(cmd==='build:list')out(process.env.MATCH==='yes'?[{id,status:'FINISHED',runtimeVersion:runtime,platform:args[args.indexOf('--platform')+1].toUpperCase(),credentials:'private signing data'}]:[]);
else process.exit(98);
`;

  for (const name of ['git', 'pnpm']) writeFileSync(join(dir, name), fake, {mode: 0o755});
  writeFileSync(join(dir, 'node'), `#!/bin/sh\nexec ${process.execPath} "$@"\n`, {mode: 0o755});
  const workflow = parse(readFileSync(join(root, '.github/workflows', options.MANUAL ? 'mobile-update-eas.yml' : 'ui-update-eas.yml'), 'utf8'));
  const env = { ...process.env, PATH: `${dir}:/usr/bin:/bin`, TRACE: join(dir, 'trace'), RUNNER_TEMP: dir,
    GITHUB_ENV: join(dir, 'env'), GITHUB_STEP_SUMMARY: join(dir, 'summary'), GITHUB_SHA: sha,
    GITHUB_REF: 'refs/heads/vk/46e5-vd-multi-instanc', GITHUB_EVENT_NAME: options.MANUAL ? 'workflow_dispatch' : 'push',
    UPDATE_COMBINED: options.MANUAL ? '' : '1', EXPO_TOKEN: 'fake-token', EXPO_OWNER: 'example',
    EXPO_PROJECT_ID: 'c198f19d-590b-4362-85f8-9e48c34db45a', PROFILE: 'development', PLATFORM: 'ios', ...options };
  let output = '', status = 0;

  try {
    // Execute the actual named YAML run blocks in their real order. Installs/static
    // checks are exercised separately, not mocked as part of publisher behavior.
    for (const step of workflow.jobs.update.steps) {
      if (!step.name || step.name.startsWith('Clean')) continue;

      const result = spawnSync('/bin/bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run], {cwd: dir, env: { ...env, ...step.env }, encoding: 'utf8'});

      output += result.stdout + result.stderr;
      status = result.status ?? 1;

      if (status) break;

      if (existsSync(env.GITHUB_ENV)) for (const line of readFileSync(env.GITHUB_ENV, 'utf8').trim().split('\n')) {
        const i = line.indexOf('=');

        if (i > 0) (env as Record<string, string>)[line.slice(0, i)] = line.slice(i + 1);
      }
    }

    const calls: {tool: string; args: string[]; bundleSplitting?: string}[] = existsSync(env.TRACE) ? readFileSync(env.TRACE, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];

    assert.doesNotMatch(output, /private signed URL|private signing data|private invalid receipt|private-override-value/);

    return {status, output, calls, injected: existsSync(join(dir, 'injected'))};
  } finally { rmSync(dir, {recursive: true, force: true}); }
}

const publishes = (result: ReturnType<typeof fixture>) => result.calls.filter(call => call.args[4] === 'update');
const option = (args: string[], name: string) => args[args.indexOf(name) + 1];

void test('actual combined YAML binds latest source on old reruns; UI development then legacy preview', () => {
  for (const GITHUB_EVENT_NAME of ['push', 'workflow_dispatch']) {
    const result = fixture({GITHUB_SHA: 'e'.repeat(40), GITHUB_EVENT_NAME, MATCH: 'yes'});

    assert.equal(result.status, 0, result.output);
    assert.deepEqual(publishes(result).map(call => call.args[1]), ['ui', 'mobile']);

    for (const call of publishes(result)) {
      assert.equal(call.bundleSplitting, call.args[1] === 'ui' ? '1' : process.env.EXPO_NO_BUNDLE_SPLITTING, 'UI-only effective bundling environment');
      assert.equal(option(call.args, '--branch'), call.args[1] === 'ui' ? 'v3-development' : 'preview');
      assert.equal(option(call.args, '--environment'), call.args[1] === 'ui' ? 'development' : 'preview');
      assert.match(option(call.args, '--message'), new RegExp(sha));
    }

    assert.deepEqual(result.calls.filter(call => call.args[4] === 'config').map(call => option(call.args, '--profile')), ['v3-development', 'preview']);
    assert.ok(result.calls.some(call => call.tool === 'git' && call.args.join(' ') === `checkout --detach ${sha}`));
    assert.match(result.output, /matching-build-available/);
    assert.match(result.output, /not evidence of installation or device delivery/);
    assert.match(result.output, new RegExp(`https://expo.dev/accounts/example/projects/alohak/updates/${id}`));
  }
});
void test('validation failures and all-channel routing inventory fail closed before update', () => {
  for (const options of [{SHAPE:'flat'}, {SHAPE:'missing-app'}, {IDENTITY:'bad'}, {POLICY:'appVersion'}, {ENVIRONMENT:'production'}, {ENVIRONMENT:'unknown'}, {OVERRIDE:'EXPO_OWNER'}, {OVERRIDE:'OPENLINT_SKIP_NATIVE_BUILD'},
    ...['wrong','rollout','multi','shared','late-shared'].map(ROUTE=>({ROUTE})),
    ...['config','channel:view','channel:list'].map(FAIL=>({FAIL}))]) {
    const result=fixture(options);

    assert.notEqual(result.status,0,result.output);
    assert.equal(publishes(result).length,0);
    assert.match(result.output,/failed/);
  }
});
void test('named local credential/identity checks fail before any EAS invocation', () => {
  for (const MANUAL of ['', '1']) for (const options of [{EXPO_TOKEN:''}, {EXPO_TOKEN:'  '}, {EXPO_OWNER:''}, {EXPO_OWNER:'invalid owner'}, {EXPO_PROJECT_ID:id}]) {
    const result=fixture({MANUAL,...options});

    assert.notEqual(result.status,0);
    assert.equal(result.calls.filter(call=>call.tool==='pnpm').length,0);
    assert.match(result.output,new RegExp(Object.keys(options)[0]));
    assert.match(result.output,/check failed/);
  }
});
void test('latest source check occurs before each mutation; stale UI blocks both and stale legacy blocks legacy', () => {
  for (const STALE of ['yes','legacy']) {
    const result=fixture({STALE});

    assert.notEqual(result.status,0);
    assert.equal(publishes(result).length,STALE==='yes'?0:1);
    assert.match(result.output,/Source superseded/);
  }

  const result=fixture({GITHUB_REF:'refs/heads/other'});

  assert.notEqual(result.status,0);
  assert.equal(result.calls.length,0);
});
void test('readable provider errors, UI failure blocks legacy, no automatic retry after update or reporting failure', () => {
  for (const FAIL of ['update','build:list']) for (const FAIL_TARGET of ['ui','mobile']) {
    const result=fixture({FAIL,FAIL_TARGET});

    assert.equal(result.status,17,result.output);
    assert.equal(publishes(result).length,FAIL_TARGET==='ui'?1:2);
    assert.match(result.output,/Actionable provider error: permission denied/);
    assert.match(result.output,FAIL==='build:list'?/was published; receipt\/compatibility reporting failed/:/may have published/);
  }

  for (const options of [{MALFORMED:'yes'},{WRONG_SHA:'yes'}]) {
    const result=fixture(options);

    assert.equal(result.status,1);
    assert.equal(publishes(result).length,1);
    assert.match(result.output,/was published/);
  }
});
void test('manual legacy preserves platform and literal MESSAGE; only development/production accepted', () => {
  const message='release "double" \'single\' $(: > injected) `: > injected`; : > injected # & | *';

  for (const PROFILE of ['development','production']) for (const GITHUB_REF of ['refs/tags/manual-source', 'refs/heads/different-source']) {
    const result=fixture({MANUAL:'1',PROFILE,PLATFORM:'android',MESSAGE:message,GITHUB_REF,STALE:'yes'});

    assert.equal(result.status,0,result.output);
    const args=publishes(result)[0].args;

    assert.equal(option(args,'--message'),message);
    assert.equal(option(args,'--platform'),'android');
    assert.equal(option(args,'--environment'),PROFILE);
    assert.equal(option(args,'--channel'),PROFILE);
    assert.equal(option(result.calls.find(call=>call.args[4]==='config')!.args,'--profile'),PROFILE);
    assert.ok(!args.includes('--branch'));
    assert.match(result.output,/branch existing-release-branch/);
    assert.doesNotMatch(result.output,/needs-new-binary|matching-build/);
    assert.ok(!result.calls.some(call=>['channel:view','channel:list','build:list'].includes(call.args[4])));
    assert.equal(result.injected,false);
  }

  for (const options of [{PROFILE:'preview'},{GITHUB_EVENT_NAME:'push'},{PLATFORM:'invalid'}, {EXPO_TOKEN:''}, {EXPO_PROJECT_ID:id}, {IDENTITY:'bad'}, {POLICY:'appVersion'}, {ENVIRONMENT:'preview'}, {OVERRIDE:'EXPO_PUBLIC_ALOHAK_URL'}, {OVERRIDE:'OPENLINT_SKIP_NATIVE_BUILD',OVERRIDE_VALUE:'0'}]) {
    const result=fixture({MANUAL:'1',...options});

    assert.notEqual(result.status,0);
    assert.equal(publishes(result).length,0);
  }
});
void test('manual receipts fail safely after publication without retries or compatibility queries', () => {
  for (const options of [{WRONG_SHA:'yes'}, {MISSING_BRANCH:'yes'}, {MALFORMED:'yes'}]) {
    const result=fixture({MANUAL:'1',PROFILE:'production',...options});

    assert.notEqual(result.status,0);
    assert.equal(publishes(result).length,1);
    assert.match(result.output,/Legacy was published; receipt reporting failed/);
    assert.ok(!result.calls.some(call=>call.args[4]==='build:list'));
  }
});
void test('new fingerprint is reported without starting a build',()=>{
  const result=fixture();

  assert.equal(result.status,0,result.output);
  assert.match(result.output,/needs-new-binary/);
  assert.ok(!result.calls.some(call=>call.args[4]==='build'));
});
