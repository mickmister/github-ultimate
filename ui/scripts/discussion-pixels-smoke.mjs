import { build } from 'esbuild';
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const evidence = process.env.DISCUSSION_EVIDENCE;

if (!evidence) throw Error('DISCUSSION_EVIDENCE is required for retained local captures');

await mkdir(evidence, { recursive: true });
const bundle = await build({ entryPoints: ['src/review-pilot/image-pixels.ts'], absWorkingDir: resolve('ui'), bundle: true, write: false, format: 'iife', globalName: 'pixels', platform: 'browser' });
const html = `<!doctype html><html><head><title>Controlled PNG pixel boundary</title></head><body style="font:18px system-ui;background:#18212d;color:white;padding:24px"><h1>Controlled local pixel fixture</h1><p>Production cropPNG · PNG original and decoded crop · not a delivered chat UI or native proof</p><canvas id="original" width="4" height="2" style="width:400px;height:200px;image-rendering:pixelated"></canvas><canvas id="crop" width="2" height="1" style="width:200px;height:100px;image-rendering:pixelated;margin-left:24px"></canvas><p id="result">Testing…</p><script>${bundle.outputFiles[0].text}</script></body></html>`;
const server = createServer((_request, response) => { response.setHeader('content-type', 'text/html'); response.end(html); });

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });

try {
  const context = await browser.newContext({ viewport: { width: 1000, height: 600 }, recordVideo: { dir: evidence, size: { width: 1000, height: 600 } } });
  const page = await context.newPage();

  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const result = await page.evaluate(async () => {
    const original = document.querySelector('#original'); const ctx = original.getContext('2d');
    // Explicit independent multi-colour row-major pixel oracle, not crop logic.
    const rgba = new Uint8ClampedArray([255,0,0,255, 0,255,0,255, 0,0,255,255, 255,255,0,255, 0,255,255,255, 255,0,255,255, 255,255,255,255, 0,0,0,255]);

    ctx.putImageData(new ImageData(rgba, 4, 2), 0, 0);
    const input = original.toDataURL('image/png').split(',')[1];
    const output = await pixels.cropPNG(input, { x: 1, y: 0, width: 2, height: 1 });
    const decoded = await createImageBitmap(await (await fetch(`data:${output.mimeType};base64,${output.base64}`)).blob());
    const cropped = document.querySelector('#crop'); const cropContext = cropped.getContext('2d');

    cropContext.drawImage(decoded, 0, 0);
    const actual = [...cropContext.getImageData(0, 0, 2, 1).data];
    const expected = [0,255,0,255, 0,0,255,255];

    if (JSON.stringify(actual) !== JSON.stringify(expected) || decoded.width !== 2 || decoded.height !== 1) throw Error('Decoded PNG pixel mismatch');

    let failures = 0;

    for (const region of [{ x: -1, y: 0, width: 1, height: 1 }, { x: 3, y: 0, width: 2, height: 1 }, { x: 0, y: 0, width: 0, height: 1 }]) {
      try { await pixels.cropPNG(input, region); } catch { failures++; }
    }

    try { await pixels.cropPNG(btoa('not PNG'), { x: 0, y: 0, width: 1, height: 1 }); } catch { failures++; }

    const abort = new AbortController();

    abort.abort();

    try { await pixels.cropPNG(input, { x: 0, y: 0, width: 1, height: 1 }, abort.signal); } catch { failures++; }

    if (failures !== 5) throw Error('Expected invalid input/cancellation rejections');

    document.querySelector('#result').textContent = 'PASS: decoded crop is green + blue; 5 malformed/bounds/cancellation cases rejected';

    return { actual, expected, failures, width: decoded.width, height: decoded.height, original: input, crop: output.base64 };
  });

  await page.screenshot({ path: resolve(evidence, 'controlled-pixel-boundary.png') });
  await writeFile(resolve(evidence, 'controlled-pixel-results.json'), JSON.stringify(result, null, 2));
  await page.waitForTimeout(700);
  await context.close();
  console.log('PASS: real browser PNG encode/decode, exact multi-colour crop and 5 rejections. Captures are controlled fixture evidence only.');
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
