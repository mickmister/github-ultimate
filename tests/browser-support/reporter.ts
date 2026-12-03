import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { collect } from '../../cli/browser/manifest';

/** No test error text or attachments go to Actions annotations or stdout. */
export default class PrivateReporter implements Reporter {
  async onEnd() {
    const root = process.env.PI_BROWSER_RESULTS;
    if (!root || !process.env.PI_BROWSER_SOURCE || !process.env.PI_BROWSER_RUN) return;
    try { await writeFile(resolve(root, 'manifest.json'), JSON.stringify(await collect(root, { source: process.env.PI_BROWSER_SOURCE, run: process.env.PI_BROWSER_RUN, attempt: process.env.GITHUB_RUN_ATTEMPT ?? '1' }))); }
    catch { await writeFile(resolve(root, 'capture-health.json'), JSON.stringify({ status: 'manifest-failed' })); }
  }
  async onTestEnd(test: TestCase, result: TestResult) {
    const root = process.env.PI_BROWSER_RESULTS;
    if (!root) return;
    const identity = { source: process.env.PI_BROWSER_SOURCE, run: process.env.PI_BROWSER_RUN,
      attempt: process.env.GITHUB_RUN_ATTEMPT ?? '1', project: test.parent.project()?.name,
      test: test.id, title: test.titlePath(), retry: result.retry, repeatEachIndex: test.repeatEachIndex, status: result.status };
    const id = createHash('sha256').update(`${test.id}:${result.retry}`).digest('hex');
    await mkdir(resolve(root, 'identities'), { recursive: true });
    await writeFile(resolve(root, 'identities', `${id}.json`), JSON.stringify({ ...identity,
      errors: result.errors.map(error => ({ message: error.message?.slice(0, 16000), stack: error.stack?.slice(0, 16000) })),
      attachments: result.attachments.map(({ name, path, contentType }) => ({ name, path: path ? relative(root, path) : undefined, contentType })) }));
  }
}
