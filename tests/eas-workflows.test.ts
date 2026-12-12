import { it } from 'vitest';
import { execFileSync } from 'node:child_process';

it('executes offline EAS workflow command-path and schema regressions', () => {
  execFileSync(process.execPath, ['--test', 'tests/eas-workflows.test.mjs'], { stdio: 'pipe' });
}, 30000);
