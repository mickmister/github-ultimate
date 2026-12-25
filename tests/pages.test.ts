import { expect, test } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir, symlink, stat, open, truncate, statfs } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
// @ts-expect-error The publisher is deliberately dependency-free JavaScript for CI.
import { previewDirectory, publishHosted, previewLimit, payloadSize } from '../scripts/publish-hosted.mjs';
// @ts-expect-error Staging is dependency-free JavaScript for CI.
import { stageHostedStorybook } from '../scripts/stage-hosted-storybook.mjs';

// This exercises many real Git subprocesses; allow tracing overhead in CI.
test('publisher replaces one preview per branch, preserves peers, prunes deletions and skips stale source builds', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pages-proof-'));
  const remote = join(root, 'remote.git'), repo = join(root, 'source'), source = join(root, 'payload'), output = join(root, 'site');
  const env = { ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' };
  const git = (args: string[], cwd = repo) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

  try {
    await mkdir(repo); await mkdir(source);
    const piWebStorybook = join(root, 'pi-web-storybook');

    await mkdir(piWebStorybook);
    git(['init', '--bare', remote], root); git(['init', '--initial-branch=main']);
    await writeFile(join(repo, 'source.txt'), 'source'); git(['add', '.']); git(['commit', '-m', 'Initial']);
    git(['remote', 'add', 'origin', remote]); git(['push', 'origin', 'main']); git(['push', 'origin', 'HEAD:refs/heads/feature/a']);
    const sha = git(['rev-parse', 'HEAD']);

    await writeFile(join(piWebStorybook, 'index.html'), '<h1>Pi Web components</h1>');
    await writeFile(join(piWebStorybook, 'build.json'), JSON.stringify({ kind: 'pi-web-storybook', sha, storiesOnly: true }));
    await writeFile(join(source, 'index.html'), '<h1>Hosted</h1>'); await writeFile(join(source, 'build.json'), JSON.stringify({ sha }));
    await mkdir(join(source, 'storybook')); await writeFile(join(source, 'storybook/index.html'), '<h1>Storybook</h1>');
    await writeFile(join(source, 'obsolete.js'), 'old bundle');
    const publish = (branch: string, revision = sha) => publishHosted({ remote, source, output, branch, sha: revision, piWebStorybook });

    await writeFile(join(piWebStorybook, 'build.json'), JSON.stringify({ kind: 'pi-web-storybook', sha: '0'.repeat(40), storiesOnly: true }));
    await expect(publish('main')).rejects.toThrow('Storybook does not match');
    await writeFile(join(piWebStorybook, 'build.json'), JSON.stringify({ kind: 'pi-web-storybook', sha, storiesOnly: true }));
    await publish('main'); await publish('feature/a');
    expect(await readdir(join(output, 'previews'))).toHaveLength(2);
    expect(await readFile(join(output, 'index.html'), 'utf8')).toContain(`./previews/${previewDirectory('feature/a')}/storybook/`);
    expect(await readFile(join(output, 'index.html'), 'utf8')).toContain(`./pi-web-storybooks/${previewDirectory('feature/a')}/`);
    expect(await readFile(join(output, 'pi-web-storybooks', previewDirectory('main'), 'index.html'), 'utf8')).toContain('Pi Web components');
    expect(await readdir(join(output, 'previews', previewDirectory('main')))).not.toContain('pi-web-storybook');
    await rm(join(source, 'obsolete.js')); await writeFile(join(source, 'new.js'), 'new bundle');
    await publish('main');
    expect(await readdir(join(output, 'previews', previewDirectory('main')))).not.toContain('obsolete.js');
    expect(await readdir(join(output, 'previews', previewDirectory('feature/a')))).toContain('obsolete.js');
    const manifest = JSON.parse(await readFile(join(output, 'previews.json'), 'utf8'));

    expect(Object.keys(manifest)).toHaveLength(2);
    const priorPages = git(['ls-remote', 'origin', 'refs/heads/gh-pages']);

    await writeFile(join(repo, 'source.txt'), 'advanced'); git(['add', '.']); git(['commit', '-m', 'Advance']); git(['push', 'origin', 'main']);
    expect((await publish('main')).skipped).toBe(true);
    expect(git(['ls-remote', 'origin', 'refs/heads/gh-pages'])).toBe(priorPages);
    git(['push', 'origin', '--delete', 'main']);
    await publish('feature/a');
    expect(Object.keys(JSON.parse(await readFile(join(output, 'previews.json'), 'utf8')))).toEqual(['feature/a']);
    expect(await readdir(join(output, 'pi-web-storybooks'))).toEqual([previewDirectory('feature/a')]);
    git(['push', 'origin', '--delete', 'feature/a']);
    await publishHosted({ remote, source, output, branch: 'feature/a', sha, deleted: true });
    expect(JSON.parse(await readFile(join(output, 'previews.json'), 'utf8'))).toEqual({});
    expect(await readdir(join(output, 'previews'))).toEqual([]);
    expect(await readdir(join(output, 'pi-web-storybooks'))).toEqual([]);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 30000);
test('preview paths avoid branch slash/slug collisions and block oversized or linked payloads', async () => {
  expect(previewDirectory('feature/a')).not.toBe(previewDirectory('feature-a'));
  expect(previewDirectory('../../escape')).not.toContain('/');
  const root = await mkdtemp(join(tmpdir(), 'pages-size-'));

  try {
    await writeFile(join(root, 'huge.js'), 'x'.repeat(previewLimit + 1));
    await expect(publishHosted({ remote: 'unused', source: root, output: join(root, 'output'), branch: 'main', sha: 'a'.repeat(40) })).rejects.toThrow('36 MiB');
    await rm(join(root, 'huge.js')); await symlink('/etc/passwd', join(root, 'link'));
    await expect(payloadSize(root)).rejects.toThrow('regular files');
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('assembled site accepts exactly 96 MiB across active peers and rejects one byte more without changing gh-pages', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pages-budget-'));
  const remote = join(root, 'remote.git'), repo = join(root, 'repo'), source = join(root, 'hosted');
  const ui = join(root, 'ui'), piWebStorybook = join(root, 'storybook'), output = join(root, 'site');
  const env = { ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' };
  const git = (args: string[], cwd = repo) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const mib = 1024 * 1024;

  const headroom = async () => {
    const disk = await statfs(root);

    expect(disk.bavail * disk.bsize).toBeGreaterThanOrEqual(500 * mib);
  };

  // Sparse zero-filled inputs keep memory/disk bounded; Git and publisher still
  // copy, count, commit and push the real logical bytes. Run this fixture serially.
  const padding = async (directory: string, bytes: number) => {
    const file = await open(join(directory, 'padding.bin'), 'w');

    try { await file.truncate(bytes); } finally { await file.close(); }
  };

  try {
    const disk = await statfs(root);
    // Peak: one 96 MiB publisher checkout plus the preserved 96 MiB output.
    // Inputs are sparse; zero-filled Git objects compress to well under the
    // extra 16 MiB reserved for Git metadata, filesystem blocks and scratch.
    // Replacement deletes each owned payload before copying its successor.
    const fixtureReserve = (2 * 96 + 16) * mib;

    expect(disk.bavail * disk.bsize).toBeGreaterThanOrEqual(500 * mib + fixtureReserve);
    for (const dir of [repo, source, ui, piWebStorybook]) await mkdir(dir);
    git(['init', '--bare', remote], root); git(['init', '-b', 'main']);
    git(['commit', '--allow-empty', '-m', 'source']); git(['remote', 'add', 'origin', remote]); git(['push', 'origin', 'main']);
    const sha = git(['rev-parse', 'HEAD']);
    const expectedBuild = 'https://github.com/owner/repo/actions/runs/1/attempts/1';

    for (const dir of [source, ui, piWebStorybook]) await writeFile(join(dir, 'index.html'), 'fixture');
    await writeFile(join(source, 'build.json'), JSON.stringify({ sha }));
    await writeFile(join(piWebStorybook, 'build.json'), JSON.stringify({ sha, kind: 'pi-web-storybook', storiesOnly: true }));
    await writeFile(join(ui, 'build.json'), JSON.stringify({ sha, kind: 'expo-ui', repository: 'owner/repo', branch: 'main', basePath: `/repo/previews/${previewDirectory('main')}/ui`, source: `https://github.com/owner/repo/commit/${sha}`, build: expectedBuild }));
    const publish = () => publishHosted({ remote, source, ui, piWebStorybook, output, branch: 'main', sha, repository: 'owner/repo', expectedBuild });

    // One branch's 36/36/14 MiB slots cannot reach 96 MiB. Retain a real,
    // active peer with a valid 30 MiB hosted payload, then publish main.
    git(['push', 'origin', 'HEAD:refs/heads/peer']);
    await padding(source, 30 * mib);
    await publishHosted({ remote, source, output, branch: 'peer', sha });
    const peerBytes = await payloadSize(join(output, 'previews', previewDirectory('peer')));

    await rm(join(source, 'padding.bin'));
    const baseline = await publish();
    const initialHead = git(['rev-parse', 'refs/heads/gh-pages'], remote);

    // Individual budgets must still reject before the larger aggregate cap.
    for (const [dir, limit, message] of [[source, 36, 'Hosted preview exceeds'], [ui, 36, 'Expo UI exceeds'], [piWebStorybook, 14, 'Pi Web Storybook exceeds']] as const) {
      await padding(dir, limit * mib + 1);
      await expect(publish()).rejects.toThrow(message);
      expect(git(['rev-parse', 'refs/heads/gh-pages'], remote)).toBe(initialHead);
      await rm(join(dir, 'padding.bin'));
    }

    await padding(source, 30 * mib);
    await padding(piWebStorybook, 10 * mib);
    await padding(ui, 56 * mib - baseline.siteBytes);
    const accepted = await publish();

    expect(accepted).toMatchObject({ skipped: false, changed: true, siteBytes: 96 * mib });
    expect(await payloadSize(output)).toBe(96 * mib);
    expect(accepted.previewCount).toBe(2);
    expect(await payloadSize(join(output, 'previews', previewDirectory('peer')))).toBe(peerBytes);
    expect(await readFile(join(output, 'previews', previewDirectory('peer'), 'index.html'), 'utf8')).toBe('fixture');
    const acceptedHead = git(['rev-parse', 'refs/heads/gh-pages'], remote);

    expect(acceptedHead).toBe(accepted.commit);
    // Verify the actual remote tree, not only the returned measurement.
    const remoteBytes = git(['ls-tree', '-r', '-l', 'refs/heads/gh-pages'], remote).split('\n')
      .reduce((sum, line) => sum + Number(line.split(/\s+/)[3]), 0);

    expect(remoteBytes).toBe(96 * mib);

    const outputHashes = async () => {
      const files = (await readdir(output, { recursive: true })).sort();
      const hashes: Record<string, string> = {};

      for (const file of files) if ((await stat(join(output, file))).isFile()) {
        hashes[file] = createHash('sha256').update(await readFile(join(output, file))).digest('hex');
      }

      return hashes;
    };

    const preservedOutput = await outputHashes();

    await headroom();
    await truncate(join(ui, 'padding.bin'), 56 * mib - baseline.siteBytes + 1);
    await expect(publish()).rejects.toThrow('Pages site exceeds 96 MiB. Publication stopped without changing gh-pages.');
    expect(git(['rev-parse', 'refs/heads/gh-pages'], remote)).toBe(acceptedHead);
    expect(await payloadSize(output)).toBe(96 * mib);
    expect(await outputHashes()).toEqual(preservedOutput);
    expect(await payloadSize(join(output, 'previews', previewDirectory('peer')))).toBe(peerBytes);
    await headroom();
  } finally { await rm(root, { recursive: true, force: true }); }
}, 30000);

test('hosted build preserves legacy pages and adds a client-only Start shell under the preview base', async () => {
  execFileSync(process.execPath, ['scripts/build-hosted.mjs'], { cwd: resolve('.'), env: { ...process.env, GITHUB_REF_NAME: 'test/subpath' } });
  const html = await readFile('hosted-dist/index.html', 'utf8');

  expect(html).toMatch(/src="\.\/main-[A-Z0-9]+\.js"/); expect(html).toMatch(/href="\.\/main-[A-Z0-9]+\.css"/);
  for (const [, asset] of html.matchAll(/(?:src|href)="\.\/([^"/]+\.(?:js|css))"/g)) expect(await readdir('hosted-dist')).toContain(asset);
  const settings = await readFile('hosted-dist/settings.html', 'utf8');

  expect(settings).toMatch(/src="\.\/settings-[A-Z0-9]+\.js"/);
  expect(html).toContain('href="./settings.html"');
  expect(settings).toContain('href="./"');
  expect((await readdir('hosted-dist')).some(name => name.endsWith('.map'))).toBe(false);
  expect(JSON.parse(await readFile('hosted-dist/build.json', 'utf8')).branch).toBe('test/subpath');
  expect(await payloadSize('hosted-dist')).toBeLessThan(previewLimit);
  const app = await readFile('hosted-dist/app/index.html', 'utf8');

  expect(app).toContain(`/previews/${previewDirectory('test/subpath')}/app/assets/`);
  expect(app).not.toContain('Choose your workspace');
  expect(app).not.toContain('<main');
  expect(await readdir('hosted-dist/app')).not.toContain('server');
  expect((await readdir('hosted-dist/app/assets')).some(name => name.endsWith('.map'))).toBe(false);
  // The query runtime is self-hosted and compressed explicitly for static Pages.
  expect((await readdir('hosted-dist/app/assets')).filter(name => /^duckdb-eh\.wasm-.*\.gz$/.test(name))).toHaveLength(1);
  expect((await readdir('hosted-dist/app/assets')).some(name => name.endsWith('.wasm'))).toBe(false);
  expect((await readdir('hosted-dist/app/assets')).filter(name => /^quickjs\.wasm-.*\.gz$/.test(name))).toHaveLength(0);
  // Keep legacy pages separate from the React app and opt-in Pi page. The 2 KiB allowance covers
  // portable text decoding and native transport selection, not review schemas,
  // transfer assembly or portable hashing (which stay out of this bundle).
  // A further explicit 1 KiB feature allowance (66 -> 67 KiB) covers strict
  // conditional-storage error handling, not an optimization or a Node runtime allowance.
  // Pi is an independently bundled optional page, not part of the legacy client.
  const demoBytes = await payloadSize('hosted-dist/pi-web');

  expect(demoBytes).toBeLessThan(12 * 1024 * 1024);
  const demoBuild = JSON.parse(await readFile('hosted-dist/pi-web/build.json', 'utf8'));

  expect(demoBuild).toMatchObject({ branch: 'test/subpath', demo: false, basePath: `/github-ultimate/previews/${previewDirectory('test/subpath')}/pi-web/`, upstream: { repository: 'agegr/pi-web', commit: '432366bd510c72ce7b678a6cb1220f9cac1ed56c' } });
  expect(html).toContain('href="./pi-web/"');
  expect(await payloadSize('hosted-dist') - await payloadSize('hosted-dist/app') - await payloadSize('hosted-dist/isolation') - demoBytes).toBeLessThan(67 * 1024);
  expect(await payloadSize('hosted-dist/isolation')).toBeLessThan(32 * 1024);
  expect(await readdir('hosted-dist')).not.toContain('pi.html');
  expect(await readdir('hosted-dist')).not.toContain('pi');
  expect((await readdir('hosted-dist')).some(name => /^pi-.*\.(?:js|css)$/.test(name))).toBe(false);
}, 600000);

test('Storybook staging replaces stale assets, preserves app files and binds public build metadata', async () => {
  const root = await mkdtemp(join(tmpdir(), 'storybook-stage-'));
  const source = join(root, 'storybook-build'), output = join(root, 'hosted');

  try {
    await mkdir(source); await mkdir(output); await mkdir(join(output, 'app'));
    for (const file of ['index.html', 'iframe.html', 'index.json']) await writeFile(join(source, file), file);
    await writeFile(join(source, 'asset.js'), 'current');
    await writeFile(join(source, 'asset.js.map'), 'not published');
    await writeFile(join(source, 'project.json'), 'build-machine diagnostics');
    const metadata = { branch: 'feature/storybook', sha: 'a'.repeat(40) };

    await writeFile(join(output, 'build.json'), JSON.stringify(metadata));
    await writeFile(join(output, 'app/index.html'), 'existing app');
    await mkdir(join(source, 'assets')); await mkdir(join(output, 'app/assets'));
    for (const directory of [join(source, 'assets'), join(output, 'app/assets')]) await writeFile(join(directory, 'mermaid.tiny-ABC.js'), 'window.mermaid = {};');
    await writeFile(join(source, 'assets/diagram.js'), 'const url = new URL("mermaid.tiny-ABC.js", import.meta.url).href;');
    for (const name of ['MONACO_LICENSE.txt', 'MONACO_THIRD_PARTY_NOTICES.txt']) await writeFile(join(output, 'app', name), name);
    await mkdir(join(output, 'storybook')); await writeFile(join(output, 'storybook/obsolete.js'), 'old');
    await stageHostedStorybook({ source, output });
    expect(await readFile(join(output, 'app/index.html'), 'utf8')).toBe('existing app');
    expect(JSON.parse(await readFile(join(output, 'storybook/build.json'), 'utf8'))).toEqual(metadata);
    const files = await readdir(join(output, 'storybook'));

    expect(files).toContain('asset.js'); expect(files).toContain('MONACO_LICENSE.txt');
    expect(files).not.toContain('obsolete.js'); expect(files).not.toContain('asset.js.map'); expect(files).not.toContain('project.json');
    expect(await readdir(join(output, 'storybook/assets'))).not.toContain('mermaid.tiny-ABC.js');
    expect(await readFile(join(output, 'storybook/assets/diagram.js'), 'utf8')).toContain('new URL("../../app/assets/mermaid.tiny-ABC.js", import.meta.url)');
    expect(await readFile(join(output, 'app/assets/mermaid.tiny-ABC.js'), 'utf8')).toBe('window.mermaid = {};');
  } finally { await rm(root, { recursive: true, force: true }); }
});
