// No generated payload passes through Actions artifacts. Git owns the shared tree.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Detect only; never migrate repository settings as a side effect of a push.
export function pagesDeliveryMode(config) {
  if (config.build_type === 'workflow') return 'workflow';
  if (config.build_type === 'legacy' && config.source?.branch === 'gh-pages' && config.source?.path === '/') return 'branch';
  throw Error('Unsupported Pages source; expected Actions or gh-pages / (root). No publication occurred.');
}

export async function deployPagesBranch({ repository, api, remoteCommit, check = false, detect = false,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), attempts = 60 }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository || '')) throw Error('Invalid repository');
  const config = await api('pages');
  if (detect) return { mode: pagesDeliveryMode(config) };
  if (config.build_type !== 'legacy' || config.source?.branch !== 'gh-pages' || config.source?.path !== '/') throw Error('Pages must be configured to Deploy from a branch: gh-pages / (root). No UI deployment occurred. An authorized repository operator must set this before delivery.');
  if (check) return { checked: true };
  const commit = await remoteCommit();
  if (!/^[a-f0-9]{40}$/.test(commit)) throw Error('Invalid gh-pages commit; no build requested');
  await api('pages/builds', 'POST');
  for (let attempt = 0; attempt < attempts; attempt++) {
    await sleep(5000);
    const build = await api('pages/builds/latest');
    // A prior build must never qualify this publication, including a failed one.
    if (build.commit !== commit) continue;
    if (build.status === 'errored') throw Error('Pages branch build failed');
    if (build.status === 'built') return { pageUrl: config.html_url, commit };
  }
  throw Error('Pages branch build timed out; no live success claimed');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const repository = process.env.GITHUB_REPOSITORY;
  const result = await deployPagesBranch({
    repository,
    api: (path, method = 'GET') => JSON.parse(execFileSync('gh', ['api', '--method', method, `repos/${repository}/${path}`], { encoding: 'utf8' })),
    remoteCommit: () => execFileSync('git', ['ls-remote', 'origin', 'refs/heads/gh-pages'], { encoding: 'utf8' }).split(/\s+/)[0],
    check: process.argv.includes('--check'),
    detect: process.argv.includes('--detect'),
  });
  if (result.mode) {
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `mode=${result.mode}\n`);
    console.log(`Existing Pages delivery mode: ${result.mode}`);
  } else if (result.checked) console.log('Artifact-free Pages branch source configured');
  else {
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `page_url=${result.pageUrl}\n`);
    console.log(`Pages branch build served ${result.commit}`);
  }
}
