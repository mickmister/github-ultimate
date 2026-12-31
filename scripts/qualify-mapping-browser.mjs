import { build } from 'esbuild';
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const result = await build({ entryPoints: ['hosted/external-issue-mappings.ts'], bundle: true, platform: 'browser', format: 'iife', globalName: 'Mappings', write: false });
const browser = await chromium.launch({ headless: true });

try {
  const page = await browser.newPage();

  await page.route('http://localhost:18765/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Controlled mapping fixture</title>' }));
  await page.goto('http://localhost:18765/');
  await page.addScriptTag({ content: result.outputFiles[0].text });
  const report = await page.evaluate(async () => {
    const { ExternalIssueMappings, MappingS3Adapter } = globalThis.Mappings;
    let raw, tag = '"1"';

    const check = (ok) => { if (!ok) throw new Error('Browser assertion failed'); };

    const mapping = new ExternalIssueMappings(new MappingS3Adapter({ supports: () => true, async request(r) {
      if (r.operation === 's3Capabilities') return { protocolVersion: 1, capabilities: ['s3AllowMissing', 's3ConditionalUpload', 's3ConditionalOutcomesV1'] };

      if (r.operation === 's3Read') return raw === undefined ? { key: r.key, missing: true } : { key: r.key, etag: tag, size: atob(raw).length, base64: raw, contentType: 'application/json' };

      check(r.operation === 's3ConditionalUpload' && r.condition.absent); raw = r.base64;

      return { key: r.key, etag: tag, size: atob(raw).length };
    } }, { id: 'c0cc1403-fb39-4a54-a24f-56e72a5bf96e', revision: 'a5d0c715-99ad-4454-b18b-6e85d423e729', prefix: 'fixture/' }));
    const issue = { version: 1, provider: 'fixture', authority: 'verified', stableID: '1' };
    const ws = { version: 1, authority: 'storage', repository: 'repo', namespace: 'namespace' };
    const absent = await mapping.observe();

 check(absent.absent);
    const intent = mapping.prepare(absent, 'link', issue, ws);

 check(Object.isFrozen(intent));
    check((await mapping.execute(intent)).outcome === 'applied');
    const o = await mapping.observe();

 check(mapping.forward(o, [issue])[0].links.length === 1); check(mapping.reverse(o, [ws], 'all').issues.length === 1);
    check((await mapping.reconcile(intent)).outcome === 'latest-matching');
    check(mapping.prepare(o, 'link', issue, ws) === null);
    mapping.close(); let denied = false;

 try { mapping.forward(o, [issue]); } catch { denied = true; }

 check(denied);

    return { passed: true, fixture: true, deployedAcceptance: false, assertions: 9 };
  });

  assert(report.passed);
  const dir = process.env.MAPPING_QUALIFICATION_RESULTS;

  await mkdir(dir, { recursive: true }); await writeFile(dir + '/browser.json', JSON.stringify({ ...report, bundleBytes: result.outputFiles[0].contents.length }, null, 2));
  console.log(report);
} finally { await browser.close(); }
