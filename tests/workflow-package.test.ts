import { expect, test } from 'vitest';
import { execFileSync } from 'node:child_process';

test('plain Node loads every installed compiled canonical public export without a loader', () => {
  const result = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { definitions } from '@mickmister/workflow-tools/definitions';
    import { createPiTools } from '@mickmister/workflow-tools/pi';
    import * as contracts from '@mickmister/workflow-tools/contracts';
    assert.ok(definitions); assert.equal(typeof createPiTools, 'function');
    assert.ok(Object.keys(contracts).length);
    assert.match(import.meta.resolve('@mickmister/workflow-tools/pi'), /node_modules/);
    for (const entry of ['definitions', 'pi', 'contracts']) {
      const resolved = import.meta.resolve('@mickmister/workflow-tools/' + entry);
      assert.ok(resolved.includes('/dist/node/') && resolved.endsWith('.js'));
    }
    console.log('installed-node-imports-ok');
  `], { encoding: 'utf8' });

  expect(result).toContain('installed-node-imports-ok');
});
