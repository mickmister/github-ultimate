import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(process.env.EAS_CONTRACT_PACKAGE ?? new URL('../package.json', import.meta.url));

test('only authoritative workflow can publish preview; manual legacy cannot compete', () => {
  const { readFileSync } = require('node:fs');
  const { parse } = require('yaml');
  const workflow = (name: string) => parse(readFileSync(new URL(`../../.github/workflows/${name}-update-eas.yml`, import.meta.url), 'utf8'));
  const combined = workflow('ui'), legacy = workflow('mobile');
  assert.deepEqual(combined.on.push.branches, ['vk/46e5-vd-multi-instanc']);
  assert.ok('workflow_dispatch' in combined.on);
  assert.equal(combined.concurrency.group, 'eas-update-preview');
  assert.equal(combined.concurrency['cancel-in-progress'], false);
  assert.equal(legacy.on.push, undefined);
  assert.deepEqual(legacy.on.workflow_dispatch.inputs.profile.options, ['development', 'production']);
  assert.notEqual(legacy.concurrency.group, combined.concurrency.group);
  const steps = combined.jobs.update.steps;
  const bind = steps.findIndex((s: any) => s.run?.includes('eas-preview.mts bind'));
  assert.ok(bind >= 0 && bind < steps.findIndex((s: any) => s.run?.includes('install --frozen-lockfile')));
  assert.equal(steps.at(-1).run, 'node --experimental-strip-types scripts/eas-preview.mts');
  // Preserve both apps' verification gates in this job; separate CI cannot gate OTA.
  const publish = steps.length - 1;
  for (const command of [
    'pnpm run lint:ui',
    'pnpm --dir mobile run check',
    'pnpm exec vitest run tests/mobile-*.test.ts',
    'pnpm --dir ui run check',
    'node --experimental-strip-types --test ui/tests/update.test.mts ui/tests/eas-cli-contract.test.mts',
  ]) {
    const index = steps.findIndex((step: any) => step.run === command);
    assert.ok(index > bind && index < publish, `Required verification before publication: ${command}`);
    assert.equal(steps[index].if, undefined, 'Verification must be unconditional');
    assert.equal(steps[index]['continue-on-error'], undefined, 'Verification failure must stop publication');
  }
  assert.equal(steps[publish].if, undefined, 'Publication must retain implicit success() gating');
  assert.equal(combined.jobs.update['continue-on-error'], undefined);
});

test('installed eas-cli 27.7.2 channel:list accepts policy page size, rejects 100', async () => {
  assert.equal(require('eas-cli/package.json').version, '27.7.2');
  const command = require('eas-cli/build/commands/channel/list.js').default;
  const { readFileSync } = await import('node:fs');
  const policy = readFileSync(new URL('../../scripts/eas-preview-policy.mts', import.meta.url), 'utf8');
  const limit = policy.match(/'--limit', '(\d+)'/)?.[1];
  assert.equal(await command.flags.limit.parse(limit), 25);
  await assert.rejects(() => command.flags.limit.parse('100'), /between 1 and 25/);
  assert.match(policy, /offset \+= 25/);
});
