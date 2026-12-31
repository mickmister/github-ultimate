import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readiness } from './secret-readiness.ts';

test('name-only contract: missing, present, deduplicated and sorted', () => {
  assert.deepEqual(readiness({ schema_version: 1, required_names: ['B', 'A', 'B'] }, []), { ready: false, missing_names: ['A', 'B'] });
  assert.deepEqual(readiness({ schema_version: 1, required_names: ['PAT_NAME'] }, ['PAT_NAME']), { ready: true, missing_names: [] });
  assert.throws(() => readiness({ schema_version: 1, required_names: ['not a secret name'] }, []));
  assert.throws(() => readiness({ schema_version: 2, required_names: [] } as any, []));
});
