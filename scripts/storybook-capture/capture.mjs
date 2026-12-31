#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const presets = { phone: [390, 844], tablet: [768, 1024], desktop: [900, 1440] };
const hash = value => createHash('sha256').update(value).digest('hex');

export const escape = value => String(value).replace(/[&<>"'`*_[\]\\|#!\r\n]/g, c => `&#${c.charCodeAt(0)};`);

export function baseURL(value) {
  const u = new URL(value);

  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash) throw Error('baseUrl must be HTTP(S), without credentials/query/fragment');

  return new URL(u.href.replace(/\/?$/, '/'));
}

export function select(index, selection = {}, all = false) {
  if (!index.entries || typeof index.entries !== 'object') throw Error('Expected Storybook index.json entries');

  const stories = Object.values(index.entries).filter(e => e.type === 'story' && typeof e.id === 'string' && !e.tags?.includes('!capture'));
  const { ids = [], tags = [], filter = '' } = selection;

  if (!all && !ids.length && !tags.length && !filter) throw Error('Explicit ids, tags or filter required (no implicit whole-catalog capture)');

  for (const id of ids) if (!stories.some(e => e.id === id)) throw Error(`Unknown or ineligible story ID: ${id}`);
  for (const tag of tags) if (!stories.some(e => e.tags?.includes(tag))) throw Error(`Unknown capture tag: ${tag}`);
  const result = stories.filter(e => (!ids.length || ids.includes(e.id)) && tags.every(t => e.tags?.includes(t)) && `${e.id} ${e.title} ${e.name}`.toLowerCase().includes(filter.toLowerCase())).sort((a, b) => a.id.localeCompare(b.id));

  if (!result.length) throw Error('Selection matched no eligible stories');

  if (new Set(result.map(e => e.id)).size !== result.length) throw Error('Duplicate story IDs');

  return result;
}

export function combinations(config) {
  const sizes = config.sizes ?? Object.keys(presets), orientations = config.orientations ?? ['portrait', 'landscape'], themes = config.themes ?? ['light', 'dark'];

  if (![sizes, orientations, themes].every(a => Array.isArray(a) && a.length && new Set(a.map(x => JSON.stringify(x))).size === a.length)) throw Error('Combination lists must be nonempty and unique');

  return sizes.flatMap(size => {
    const [w, h] = typeof size === 'string' ? presets[size] ?? [] : [size.width, size.height];

    if (![w, h].every(n => Number.isInteger(n) && n > 0 && n <= 4096)) throw Error('Unknown preset or invalid dimensions (1..4096)');

    return orientations.flatMap(orientation => {
      if (!['portrait', 'landscape'].includes(orientation)) throw Error('Unknown orientation');

      const [width, height] = orientation === 'portrait' ? [Math.min(w, h), Math.max(w, h)] : [Math.max(w, h), Math.min(w, h)];

      return themes.map(theme => {
        if (!['light', 'dark'].includes(theme)) throw Error('Unknown theme');

        return { size, orientation, width, height, theme };
      });
    });
  });
}

export function links(base, id, theme) {
  const canvas = new URL('iframe.html', base), manager = new URL('./', base);

  canvas.searchParams.set('id', id); canvas.searchParams.set('viewMode', 'story'); canvas.searchParams.set('globals', `theme:${theme}`);
  manager.searchParams.set('path', `/story/${id}`); manager.searchParams.set('globals', `theme:${theme}`);

  return { canvas: canvas.href, manager: manager.href };
}

export function filename(id, combo) {
  const slug = id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 65) || 'story';

  return `${slug}-${hash(JSON.stringify([id, combo]))}.png`;
}

// encodeURIComponent deliberately leaves parentheses/apostrophes unchanged.
// Encode these explicitly so unmatched Markdown destination delimiters stay URLs.
const href = url => url.replace(/[<>()"'\s]/g, c => encodeURIComponent(c).replace(/[()']/g, d => `%${d.charCodeAt(0).toString(16).toUpperCase()}`));

export function markdown(manifest, references) {
  const lines = ['# Storybook capture catalog', '', `Status: **${escape(manifest.status)}**. Publication: **${references ? 'external references supplied; upload not verified by this tool' : 'local only; remote publication unverified'}**.`, '', 'Browser viewport emulation only; not native SwiftUI, keyboard or gesture proof.', '', ...Object.entries(manifest.metadata).map(([k, v]) => `- ${escape(k)}: ${escape(typeof v === 'object' ? JSON.stringify(v) : v)}`), ''];

  for (const c of manifest.captures) {
    lines.push(`## ${escape(c.story.title)} / ${escape(c.story.name ?? c.story.id)}`, '', `[Story manager](${href(c.manager)}) · [Direct canvas](${href(c.canvas)})`, '', `${c.width}×${c.height} CSS px · ${escape(c.orientation)} · ${escape(c.theme)} · Chromium / web · **${escape(c.status)}**`, '');

    if (c.file) lines.push(`![${escape(c.story.id)}](${href(references?.[c.file] ?? c.file)})`, '');

    if (c.error) lines.push(`Failure: ${escape(c.error)}`, '');
  }

  return lines.join('\n');
}

// Installed before Storybook initializes its channel: capture completion includes play/afterEach,
// unlike merely waiting for #storybook-root or storyRendered.
function watchStory() {
  window.__captureFinished = null;
  document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style');

    style.textContent = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}';
    document.head.append(style);
  }, { once: true });
  let channel;

  Object.defineProperty(window, '__STORYBOOK_ADDONS_CHANNEL__', {
    configurable: true, get: () => channel, set: value => {
      channel = value;
      const emit = value.emit.bind(value);

      value.emit = (event, ...args) => {
        if (event === 'storyFinished') window.__captureFinished = args[0];

        return emit(event, ...args);
      };
    },
  });
}

export async function capturePage(browser, config, story, combo, out) {
  const context = await browser.newContext({ viewport: { width: combo.width, height: combo.height }, colorScheme: combo.theme, reducedMotion: 'reduce', locale: 'en-US', timezoneId: 'UTC', serviceWorkers: 'block', acceptDownloads: false });
  const urls = links(baseURL(config.baseUrl), story.id, combo.theme), errors = [];

  try {
    const base = baseURL(config.baseUrl);

    await context.route('**/*', route => {
      const req = route.request(), u = new URL(req.url());

      if (u.origin !== base.origin || !u.pathname.startsWith(base.pathname) || /\/api(?:\/|$)|extension-runtime\.js/.test(u.pathname) || req.method() !== 'GET' || (['fetch', 'xhr'].includes(req.resourceType()) && !/\/(?:index\.json|[^/]+\.(?:json|wasm|woff2?|svg|png|jpg))$/.test(u.pathname))) {
        errors.push('Blocked non-static request');

        return route.abort();
      }

      return route.continue();
    });
    await context.routeWebSocket('**/*', socket => { errors.push('Blocked WebSocket'); socket.close(); });
    const page = await context.newPage();

    page.setDefaultTimeout(config.timeoutMs ?? 15000);
    page.setDefaultNavigationTimeout(config.timeoutMs ?? 15000);
    page.on('pageerror', () => errors.push('Page JavaScript error'));
    await page.clock.setFixedTime(new Date(config.fixedTime ?? '2025-01-01T00:00:00Z'));
    await page.addInitScript(watchStory);
    const response = await page.goto(urls.canvas, { waitUntil: 'domcontentloaded' });

    if (!response?.ok()) throw Error('Canvas HTTP failure');

    await page.waitForFunction(id => window.__captureFinished?.storyId === id, story.id);

    if (await page.evaluate(() => window.__captureFinished.status) !== 'success') throw Error('Story render/play failed');

    await page.locator(config.readySelector ?? '#storybook-root').first().waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.fonts.status === 'loaded' && [...document.images].every(i => i.complete && i.naturalWidth > 0));
    await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}' });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));

    if (errors.length) throw Error(errors.join('; '));

    const bytes = await page.screenshot({ animations: 'disabled', fullPage: false });

    if (errors.length) throw Error(errors.join('; '));

    if (bytes.length > 8 * 1024 * 1024) throw Error('Screenshot exceeds supported S3 upload limit (8 MiB)');

    const file = filename(story.id, combo);

    await writeFile(join(out, file), bytes, { flag: 'wx' });

    return { file, sha256: hash(bytes), bytes: bytes.length };
  } finally { await context.close(); }
}

export async function run(config, { list = false, browser: supplied } = {}) {
  const base = baseURL(config.baseUrl);
  const response = await fetch(new URL('index.json', base), { signal: AbortSignal.timeout(config.timeoutMs ?? 15000), redirect: 'error' });

  if (!response.ok) throw Error(`index.json HTTP ${response.status}`);

  const rawIndex = await response.text(), stories = select(JSON.parse(rawIndex), config.selection, list);

  if (list) return stories;

  for (const key of ['sourceRevision', 'buildIdentity', 'renderer']) if (typeof config[key] !== 'string' || !config[key].trim()) throw Error(`${key} is required`);
  const combos = combinations(config);

  if (stories.length * combos.length > (config.maxCaptures ?? 100)) throw Error('Capture budget exceeded');

  if (!config.outputDir) throw Error('outputDir required; must not already exist');

  const out = resolve(config.outputDir);

  await mkdir(out, { recursive: false }); // exclusive run directory, never overwrite a prior report
  const { chromium } = await import('@playwright/test');
  const browser = supplied ?? await chromium.launch({ executablePath: config.executablePath });
  const manifest = { schemaVersion: 1, status: 'complete', publication: 'local-only', metadata: { sourceRevision: config.sourceRevision, buildIdentity: config.buildIdentity, renderer: config.renderer, platform: 'web', baseUrl: base.href, indexSha256: hash(rawIndex), browser: browser.version(), generatedAt: new Date().toISOString(), fixedTime: config.fixedTime ?? '2025-01-01T00:00:00Z', readiness: 'Storybook storyFinished success + visible selector + fonts/images + two animation frames', readySelector: config.readySelector ?? '#storybook-root' }, captures: [] };

  try {
    for (const story of stories) for (const combo of combos) {
      const result = { story, ...combo, ...links(base, story.id, combo.theme), status: 'success' };

      try { Object.assign(result, await capturePage(browser, config, story, combo, out)); }
      catch (error) { result.status = 'failed'; result.error = error.message; }

      manifest.captures.push(result);
    }
  } finally { if (!supplied) await browser.close(); }

  const failed = manifest.captures.filter(c => c.status === 'failed').length;

  manifest.status = failed === manifest.captures.length ? 'failed' : failed ? 'partial' : 'complete';
  await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  await writeFile(join(out, 'catalog.md'), markdown(manifest), { flag: 'wx' });

  return manifest;
}

export async function publishReport(directory, receiptPath) {
  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
  const receipts = JSON.parse(await readFile(receiptPath, 'utf8')), references = {};

  for (const c of manifest.captures.filter(c => c.file)) {
    if (!/^[a-zA-Z0-9_-]+-[a-f0-9]{64}\.png$/.test(c.file)) throw Error('Unsafe manifest filename');

    const bytes = await readFile(join(directory, c.file));

    if (hash(bytes) !== c.sha256 || bytes.length !== c.bytes) throw Error('Local screenshot digest mismatch');

    const r = receipts[c.file];

    if (!r || r.sha256 !== c.sha256 || r.bytes !== c.bytes || !r.key || !r.versionId && !r.etag) throw Error(`Missing/mismatched upload receipt: ${c.file}`);

    const u = new URL(r.reference);

    if (!['https:', 's3:'].includes(u.protocol) || u.username || u.password || u.search || u.hash) throw Error('Expected durable authorized reference without query/credentials (not presigned URL)');

    references[c.file] = u.href;
  }

  await writeFile(join(directory, 'catalog.remote.md'), markdown(manifest, references), { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [command, path, extra] = process.argv.slice(2);

    if (command === 'report' && path && extra) await publishReport(path, extra);
    else if (['list', 'capture'].includes(command) && path && !extra) {
      const result = await run(JSON.parse(await readFile(path, 'utf8')), { list: command === 'list' });

      if (command === 'list') console.log(JSON.stringify(result, null, 2));
      else { console.log(`Capture ${result.status}: ${result.captures.length} combinations`);

        if (result.status !== 'complete') process.exitCode = 1; }
    } else throw Error('Usage: node scripts/storybook-capture/capture.mjs list|capture CONFIG.json | report OUTPUT_DIR RECEIPTS.json');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
