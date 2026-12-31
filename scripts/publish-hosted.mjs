import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, writeFile, mkdir, rm, cp, lstat, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Bound the app, mock-data Storybook and Pi Web chat, including local assets.
export const previewLimit = 36 * 1024 * 1024;
export const siteLimit = 96 * 1024 * 1024;
// Independently built component workbench; not part of a production app preview.
export const piWebStorybookLimit = 14 * 1024 * 1024;

// Pages publication runs without npm dependencies. Browser parity is covered by
// tests/preview-slots.test.ts; retain this built-in Node implementation here.
export function previewDirectory(branch) {
  return `b-${branch.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 48)}-${createHash('sha256').update(branch).digest('hex').slice(0, 16)}`;
}

const escape = text => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export async function payloadSize(directory, repositoryRoot = false) {
  let size = 0;

  for (const entry of await readdir(directory)) {
    if (entry.toLowerCase() === '.git') {
      if (repositoryRoot && entry === '.git') continue;

      throw new Error('Pages payload cannot contain Git metadata.');
    }

    const path = join(directory, entry), stat = await lstat(path);

    if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) throw new Error('Pages payload must contain only regular files/directories.');

    size += stat.isDirectory() ? await payloadSize(path) : stat.size;
  }

  return size;
}

// One current tree per branch; no per-commit copies, source maps, dependencies,
// test recordings or extension ZIPs. Git history is ordinary append-only history
// (not force-squashed); its cumulative storage is intentionally not claimed bounded.
export async function publishHosted({ remote, source, output, branch, sha, token, deleted = false, piWebStorybook, ui, repository, expectedBuild }) {
  if (!branch || branch === 'gh-pages' || !/^[a-f0-9]{40,64}$/.test(sha)) throw new Error('Invalid source branch or SHA.');

  if (!deleted && await payloadSize(source) > previewLimit) throw new Error('Hosted preview exceeds the 36 MiB payload limit.');

  if (!deleted && (!await readFile(join(source, 'index.html'), 'utf8') || JSON.parse(await readFile(join(source, 'build.json'), 'utf8')).sha !== sha)) throw new Error('Built hosted page does not match the source SHA.');

  if (!deleted && piWebStorybook) {
    if (await payloadSize(piWebStorybook) > piWebStorybookLimit) throw new Error('Pi Web Storybook exceeds the 14 MiB payload limit.');

    const metadata = JSON.parse(await readFile(join(piWebStorybook, 'build.json'), 'utf8'));

    if (metadata.sha !== sha || metadata.kind !== 'pi-web-storybook' || metadata.storiesOnly !== true || !await readFile(join(piWebStorybook, 'index.html'), 'utf8')) throw new Error('Pi Web Storybook does not match the source SHA.');
  }

  if (!deleted && ui) {
    if (await payloadSize(ui) > previewLimit) throw new Error('Expo UI exceeds 36 MiB.');

    const metadata = JSON.parse(await readFile(join(ui, 'build.json'), 'utf8'));
    const basePath = `/${repository?.split('/')[1]}/previews/${previewDirectory(branch)}/ui`;

    if (expectedBuild && (metadata.build !== expectedBuild || metadata.source !== `https://github.com/${repository}/commit/${sha}`)) throw new Error('Expo UI build attempt identity mismatch.');

    if (!repository || metadata.repository !== repository || metadata.sha !== sha || metadata.branch !== branch || metadata.kind !== 'expo-ui' || metadata.basePath !== basePath || !await readFile(join(ui, 'index.html'), 'utf8')) throw new Error('Expo UI source identity mismatch.');
  }

  const directory = await mkdtemp(join(tmpdir(), 'github-ultimate-pages-'));
  const env = { ...process.env, GIT_AUTHOR_NAME: 'github-actions[bot]', GIT_AUTHOR_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com', GIT_COMMITTER_NAME: 'github-actions[bot]', GIT_COMMITTER_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com', GIT_TERMINAL_PROMPT: '0' };

  if (token) Object.assign(env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}` });

  function git(args) {
    try { return execFileSync('git', args, { cwd: directory, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
    catch { throw new Error(`Pages git ${args[0]} failed. No credential-bearing command output is logged.`); }
  }

  try {
    git(['init', '--initial-branch=gh-pages']); git(['remote', 'add', 'origin', remote]);
    const heads = new Map(git(['ls-remote', '--heads', 'origin']).split('\n').filter(Boolean).map(line => { const [oid, ref] = line.split(/\s+/);

      return [ref.slice('refs/heads/'.length), oid]; }));

    if (!deleted && heads.get(branch) !== sha) return { skipped: true, reason: 'Source branch moved or was deleted; a newer successful build should publish.' };

    if (heads.has('gh-pages')) {
      git(['fetch', '--depth=1', 'origin', 'gh-pages']); git(['reset', '--hard', 'FETCH_HEAD']);
    }

    const manifestPath = join(directory, 'previews.json');
    let manifest = Object.create(null);

    try { manifest = Object.assign(Object.create(null), JSON.parse(await readFile(manifestPath, 'utf8'))); }
    catch (error) { if (error.code !== 'ENOENT') throw new Error('Existing Pages preview manifest is unreadable.'); }

    if (!manifest || Array.isArray(manifest) || typeof manifest !== 'object') throw new Error('Invalid preview manifest.');

    for (const [name, entry] of Object.entries(manifest)) {
      if (entry.directory !== previewDirectory(name)) throw new Error('Existing preview manifest contains an invalid directory.');

      if (!heads.has(name) || name === 'gh-pages') {
        await rm(join(directory, 'previews', entry.directory), { recursive: true, force: true }); delete manifest[name];
        await rm(join(directory, 'pi-web-storybooks', entry.directory), { recursive: true, force: true });
      }
    }

    const target = join(directory, 'previews', previewDirectory(branch));
    const storyTarget = join(directory, 'pi-web-storybooks', previewDirectory(branch));

    if (deleted) {
      if (heads.has(branch)) return { skipped: true, reason: 'Branch exists again; preserve its current preview.' };

      await rm(target, { recursive: true, force: true }); delete manifest[branch];
      await rm(storyTarget, { recursive: true, force: true });
    } else {
      await mkdir(target, { recursive: true });

      if (ui) {
        await rm(join(target, 'ui'), { recursive: true, force: true });
        await cp(ui, join(target, 'ui'), { recursive: true });
        manifest[branch] = { ...manifest[branch], directory: previewDirectory(branch), uiSha: sha };
      }

      // Always merge hosted alongside Expo; the single CI publisher supplies
      // all same-source payloads rather than competing partial publications.
      if ((await readdir(source)).includes('ui')) throw new Error('Hosted payload cannot own the Expo UI slot.');

      for (const entry of await readdir(target)) if (entry !== 'ui') await rm(join(target, entry), { recursive: true, force: true });
      await cp(source, target, { recursive: true });
      manifest[branch] = { ...manifest[branch], directory: previewDirectory(branch), sha };

      if (piWebStorybook) {
        await rm(storyTarget, { recursive: true, force: true });
        await mkdir(storyTarget, { recursive: true }); await cp(piWebStorybook, storyTarget, { recursive: true });
      }
    }

    await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    const links = (await Promise.all(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)).map(async ([name, entry]) => {
      let storybook = '';

      try {
        await access(join(directory, 'previews', entry.directory, 'storybook', 'index.html'));
        storybook = ` · <a href="./previews/${entry.directory}/storybook/">Storybook</a>`;
      } catch (error) { if (error.code !== 'ENOENT') throw error; }

      try {
        await access(join(directory, 'pi-web-storybooks', entry.directory, 'index.html'));
        storybook += ` · <a href="./pi-web-storybooks/${entry.directory}/">Pi Web Storybook</a>`;
      } catch (error) { if (error.code !== 'ENOENT') throw error; }

      if (entry.uiSha) storybook += ` · <a href="./previews/${entry.directory}/ui/">Expo UI</a> · <a href="./previews/${entry.directory}/ui/build.json">UI source ${escape(entry.uiSha.slice(0, 12))}</a>`;

      return `<li>${entry.sha ? `<a href="./previews/${entry.directory}/">${escape(name)}</a>` : escape(name)} <code>${entry.sha?.slice(0, 12) || 'UI only'}</code>${storybook}</li>`;
    }))).join('\n');

    await writeFile(join(directory, 'index.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GitHub Ultimate branch previews</title><body><h1>GitHub Ultimate branch previews</h1><p>One current hosted bridge demo per branch. All preview paths share one origin.</p><ul>${links}</ul></body></html>\n`);
    await writeFile(join(directory, '.nojekyll'), '');

    if (await payloadSize(directory, true) > siteLimit) throw new Error(`Pages site exceeds ${siteLimit / (1024 * 1024)} MiB. Publication stopped without changing gh-pages.`);

    // Recheck just before publication: never let an older completed build roll
    // back a branch preview. Global workflow concurrency serializes publishers.
    const currentHead = git(['ls-remote', '--heads', 'origin', `refs/heads/${branch}`]).split(/\s+/)[0];

    if (!deleted && currentHead !== sha) return { skipped: true, reason: 'Source branch advanced during publication.' };

    if (deleted && currentHead) return { skipped: true, reason: 'Branch was recreated during cleanup.' };

    git(['add', '--all']);
    const changed = Boolean(git(['diff', '--cached', '--name-only']));

    if (changed) {
      git(['commit', '-m', `${deleted ? 'Remove' : 'Update'} hosted preview for ${branch}`]);
      const expected = git(['rev-parse', 'HEAD']);

      try { git(['push', 'origin', 'HEAD:refs/heads/gh-pages']); }
      catch {
        // A lost push response is not proof of failure. Never force or replay a
        // stale tree; qualify only the exact remote commit or stop for review.
        const observed = git(['ls-remote', 'origin', 'refs/heads/gh-pages']).split(/\s+/)[0];

        if (observed !== expected) throw new Error('Pages push rejected or ambiguous; inspect remote state before rerunning. No force push attempted.');
      }
    }

    await rm(output, { recursive: true, force: true }); await mkdir(output, { recursive: true });
    for (const entry of await readdir(directory)) if (entry !== '.git') await cp(join(directory, entry), join(output, entry), { recursive: true });

    return { skipped: false, changed, commit: git(['rev-parse', 'HEAD']), directory: deleted ? undefined : `previews/${previewDirectory(branch)}`, previewCount: Object.keys(manifest).length, siteBytes: await payloadSize(output) };
  } finally { await rm(directory, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { GITHUB_REPOSITORY: repository, GITHUB_REF_NAME: branch, GITHUB_SHA: sha, GITHUB_TOKEN: token } = process.env;

    if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? '') || !token) throw new Error('Missing repository-scoped publication configuration.');

    const event = process.env.GITHUB_EVENT_PATH ? JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH, 'utf8')) : {};
    const deleted = process.env.GITHUB_EVENT_NAME === 'delete';

    if (deleted && event.ref_type !== 'branch') throw new Error('Only branch deletion is supported.');

    const selectedBranch = deleted ? event.ref : branch;
    const result = await publishHosted({ remote: `https://github.com/${repository}.git`, source: resolve('hosted-dist'), repository, expectedBuild: `https://github.com/${repository}/actions/runs/${process.env.GITHUB_RUN_ID}/attempts/${process.env.GITHUB_RUN_ATTEMPT}`, ui: deleted ? undefined : resolve('ui/dist'), piWebStorybook: deleted ? undefined : resolve('pi-web/client/storybook-static'), output: resolve('pages-site'), branch: selectedBranch, sha, token, deleted });

    if (process.env.GITHUB_OUTPUT) await writeFile(process.env.GITHUB_OUTPUT, `skipped=${result.skipped}\npreview_path=${result.directory ?? ''}\npages_commit=${result.commit ?? ''}\n`, { flag: 'a' });

    console.log(JSON.stringify(result));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
