import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
const { PAGE_URL, PREVIEW_PATH, GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_STEP_SUMMARY, GITHUB_OUTPUT } = process.env;
const url = new URL(`${PREVIEW_PATH}/ui/`, PAGE_URL.endsWith('/') ? PAGE_URL : PAGE_URL + '/').href;
let identity;
for (let i = 0; i < 24; i++) {
  const response = await fetch(`${url}build.json?verify=${GITHUB_SHA}`, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
  if (response.ok) {
    const data = await response.json();
    if (data.sha === GITHUB_SHA && data.kind === 'expo-ui') { identity = data; break; }
  }
  await new Promise(resolve => setTimeout(resolve, 5000));
}
if (!identity) throw Error('Served UI source identity did not match; no successful preview status emitted');
execFileSync('gh', ['api', '--method', 'POST', `repos/${GITHUB_REPOSITORY}/statuses/${GITHUB_SHA}`, '-f', 'state=success', '-f', 'context=github-pages/expo-ui', '-f', `target_url=${url}`, '-f', 'description=Expo UI moving/latest preview; served source verified'], { stdio: 'inherit' });
appendFileSync(GITHUB_OUTPUT, `url=${url}\n`);
appendFileSync(GITHUB_STEP_SUMMARY, `[Expo UI browser preview (moving/latest)](${url}) · [served identity](${url}build.json) · [source ${identity.sha.slice(0, 12)}](${identity.source}) · [exact build](${identity.build})\n`);
