import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export async function reportUiPreview({ env, fetchIdentity = fetch,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), attempts = 24,
  status, append = appendFileSync }) {
  const { PAGE_URL, PREVIEW_PATH, GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_RUN_ID,
    GITHUB_RUN_ATTEMPT, GITHUB_STEP_SUMMARY, GITHUB_OUTPUT } = env;
  const url = new URL(`${PREVIEW_PATH}/ui/`, PAGE_URL.endsWith('/') ? PAGE_URL : PAGE_URL + '/').href;
  const source = `https://github.com/${GITHUB_REPOSITORY}/commit/${GITHUB_SHA}`;
  const build = `https://github.com/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}/attempts/${GITHUB_RUN_ATTEMPT}`;
  let identity;
  for (let i = 0; i < attempts; i++) {
    try {
      const response = await fetchIdentity(`${url}build.json?verify=${GITHUB_SHA}-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}`, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
      if (response.ok) {
        const data = await response.json();
        // Same-SHA reruns are different builds. Do not report an older attempt.
        if (data.sha === GITHUB_SHA && data.kind === 'expo-ui' && data.source === source && data.build === build && data.basePath === new URL(url).pathname.replace(/\/$/, '')) { identity = data; break; }
      }
    } catch {
      // CDN propagation can transiently return a timeout, network error or non-JSON page.
      // Bounded retries still fail closed without publishing a success status.
    }
    await sleep(5000);
  }
  if (!identity) throw Error('Served UI source identity did not match; no successful preview status emitted');
  await status({ url });
  append(GITHUB_OUTPUT, `url=${url}\n`);
  append(GITHUB_STEP_SUMMARY, `[Expo UI browser preview (moving/latest)](${url}) · [served identity](${url}build.json) · [source ${identity.sha.slice(0, 12)}](${identity.source}) · [exact build](${identity.build})\n`);
  return { url, identity };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await reportUiPreview({ env: process.env, status: ({ url }) => {
    execFileSync('gh', ['api', '--method', 'POST', `repos/${process.env.GITHUB_REPOSITORY}/statuses/${process.env.GITHUB_SHA}`, '-f', 'state=success', '-f', 'context=github-pages/expo-ui', '-f', `target_url=${url}`, '-f', 'description=Expo UI moving/latest preview; served source verified'], { stdio: 'inherit' });
  } });
}
