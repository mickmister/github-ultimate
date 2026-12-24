import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export async function verifyUiIdentity(url: string, env: NodeJS.ProcessEnv, fetchIdentity = fetch, attempts = 24, sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))) {
  for (let i = 0; i < attempts; i++) {
    try {
      const response = await fetchIdentity(`${url}build.json?verify=${env.GITHUB_SHA}-${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}`, { cache: 'no-store', signal: AbortSignal.timeout(15000) });

      if (response.ok) {
        const data = await response.json();

        if (data.kind === 'expo-ui' && data.repository === env.GITHUB_REPOSITORY && data.branch === env.GITHUB_REF_NAME && data.sha === env.GITHUB_SHA && data.source === `https://github.com/${env.GITHUB_REPOSITORY}/commit/${env.GITHUB_SHA}` && data.build === `https://github.com/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}/attempts/${env.GITHUB_RUN_ATTEMPT}` && data.basePath === new URL(url).pathname.replace(/\/$/, '')) return;
      }
    } catch { /* Bounded CDN propagation retry, no remote write. */ }

    await sleep(5000);
  }

  throw Error('Served UI identity mismatch; no successful preview status emitted');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const url = new URL(`${env.PREVIEW_PATH}/ui/`, `${env.PAGE_URL!.replace(/\/$/, '')}/`).href;

  await verifyUiIdentity(url, env);
  execFileSync('gh', ['api', '--method', 'POST', `repos/${env.GITHUB_REPOSITORY}/statuses/${env.GITHUB_SHA}`, '-f', 'state=success', '-f', 'context=github-pages/expo-ui', '-f', `target_url=${url}`, '-f', 'description=Expo UI moving/latest; exact served build verified'], { stdio: 'inherit' });
  appendFileSync(env.GITHUB_OUTPUT!, `url=${url}\n`);
  appendFileSync(env.GITHUB_STEP_SUMMARY!, `[Expo UI (moving/latest)](${url}) · [Exact source/build identity](${url}build.json)\n`);
}
