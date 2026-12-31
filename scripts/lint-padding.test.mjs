import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('padding command selects worktree changes, commits and ranges without staging files', () => {
  const root = mkdtempSync(join(tmpdir(), 'padding-selection-'));
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  const write = (file, text = 'export const value = 1;\n') => writeFileSync(join(root, file), text);
  const commit = message => git('-c', 'user.name=Lint test', '-c', 'user.email=lint@example.invalid', 'commit', '-qm', message);
  const run = (...args) => spawnSync(process.execPath, ['--experimental-strip-types', join(root, 'scripts/lint-padding.mts'), ...args], { cwd: join(root, 'nested'), encoding: 'utf8' });

  const selected = (...args) => {
    const result = run(...args);

    assert.equal(result.status, 0, result.stderr);

    return JSON.parse(result.stdout.trim().split('\n').at(-1)).sort();
  };

  try {
    mkdirSync(join(root, 'scripts'), { recursive: true });
    mkdirSync(join(root, 'nested'));
    mkdirSync(join(root, 'node_modules/oxlint/bin'), { recursive: true });
    cpSync(new URL('./lint-padding.mts', import.meta.url), join(root, 'scripts/lint-padding.mts'));
    write('node_modules/oxlint/bin/oxlint', "console.log(JSON.stringify(process.argv.slice(process.argv.indexOf('--') + 1)));\n");
    write('.gitignore', 'node_modules/\n');
    write('.oxlintrc.json', '{}\n');
    write('changed.ts');
    write('staged.ts');
    write('deleted.ts');
    git('init', '-q', '-b', 'main');
    git('add', '.');
    commit('baseline');
    const base = git('rev-parse', 'HEAD').trim();

    assert.match(run().stdout, /nothing to lint/);
    assert(selected('--range', base).includes('./changed.ts'), 'root commit is supported');
    write('changed.ts', 'export const value = 2;\n');
    write('staged.ts', 'export const value = 2;\n');
    git('add', 'staged.ts');
    write('new file.ts');
    write('-leading-dash.ts');
    write('notes.md', 'Not a source file.\n');
    rmSync(join(root, 'deleted.ts'));

    assert.deepEqual(selected(), ['./-leading-dash.ts', './changed.ts', './new file.ts']);
    const index = git('diff', '--cached', '--raw');

    selected('--fix');
    assert.equal(git('diff', '--cached', '--raw'), index, 'lint never stages or replaces the index');
    git('add', '.');
    commit('second');

    assert.deepEqual(selected('--range', 'HEAD'), ['./-leading-dash.ts', './changed.ts', './new file.ts', './staged.ts']);
    assert.deepEqual(selected('--range', `${base}..HEAD`), selected('--range', 'HEAD'));
    assert.deepEqual(selected('--range', `${base}...HEAD`), selected('--range', 'HEAD'));
    assert.equal(run('--range', 'does-not-exist').status, 1);
    assert.equal(run('--range').status, 1);
    assert.equal(run('--all', '--range', 'HEAD').status, 1);
    assert.equal(run('--unknown').status, 1);
    assert(selected('--all').includes('./scripts/lint-padding.mts'));

    git('switch', '-qc', 'side');
    write('side.ts');
    git('add', 'side.ts');
    commit('side');
    git('switch', '-q', 'main');
    write('main.ts');
    git('add', 'main.ts');
    commit('main');
    git('-c', 'user.name=Lint test', '-c', 'user.email=lint@example.invalid', 'merge', '--no-ff', '-qm', 'merge side', 'side');

    assert.deepEqual(selected('--range', 'HEAD'), ['./side.ts'], 'merge commits use the first-parent diff');
    assert.match(run().stdout, /nothing to lint/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
