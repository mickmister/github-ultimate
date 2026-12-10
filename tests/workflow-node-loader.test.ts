import { expect, test } from 'vitest';
import { execFileSync } from 'node:child_process';

test('standalone Node loads installed canonical definitions, Pi and contracts through the bounded consumer adapter', () => {
  const result = execFileSync(process.execPath, ['--import', './scripts/register-workflow-tools.mjs', '--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { definitions } from '@mickmister/workflow-tools/definitions';
    import { createPiTools } from '@mickmister/workflow-tools/pi';
    import * as contracts from '@mickmister/workflow-tools/contracts';
    assert.ok(definitions); assert.equal(typeof createPiTools, 'function');
    assert.ok(Object.keys(contracts).length);
    assert.match(import.meta.resolve('@mickmister/workflow-tools/pi'), /node_modules/);
    console.log('installed-node-imports-ok');
  `], { encoding: 'utf8' });
  expect(result).toContain('installed-node-imports-ok');
});
