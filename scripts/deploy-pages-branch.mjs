// No generated payload passes through Actions artifacts. Git owns the shared tree.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
const repository = process.env.GITHUB_REPOSITORY;
if (!/^[\w.-]+\/[\w.-]+$/.test(repository || '')) throw Error('Invalid repository');
const api = (path, method = 'GET') => JSON.parse(execFileSync('gh', ['api', '--method', method, `repos/${repository}/${path}`], { encoding: 'utf8' }));
const config = api('pages');
if (config.build_type !== 'legacy' || config.source?.branch !== 'gh-pages' || config.source?.path !== '/') throw Error('Pages must be configured to Deploy from a branch: gh-pages / (root). No UI deployment occurred. An authorized repository operator must set this before delivery.');
if (process.argv.includes('--check')) { console.log('Artifact-free Pages branch source configured'); process.exit(0); }
const commit = execFileSync('git', ['ls-remote', 'origin', 'refs/heads/gh-pages'], { encoding: 'utf8' }).split(/\s+/)[0];
api('pages/builds', 'POST');
let deployed = false;
for (let attempt = 0; attempt < 60; attempt++) {
  await new Promise(resolve => setTimeout(resolve, 5000));
  const build = api('pages/builds/latest');
  if (build.commit !== commit) continue;
  if (build.status === 'errored') throw Error('Pages branch build failed');
  if (build.status === 'built') { deployed = true; break; }
}
if (!deployed) throw Error('Pages branch build timed out; no live success claimed');
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `page_url=${config.html_url}\n`);
console.log(`Pages branch build served ${commit}`);
