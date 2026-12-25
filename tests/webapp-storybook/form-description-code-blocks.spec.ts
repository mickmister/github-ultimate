import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';

const viewports = [
  ['phone-portrait', 390, 844], ['phone-landscape', 844, 390],
  ['tablet-portrait', 820, 1180], ['tablet-landscape', 1180, 820],
  ['desktop-portrait', 900, 1440], ['desktop-landscape', 1440, 900],
] as const;

async function descriptionsAreReadable(page: Page) {
  const descriptions = page.locator('.review-description');

  await expect(descriptions).toHaveCount(3);

  for (const [index, level] of ['Form', 'Question', 'Choice'].entries()) {
    const description = descriptions.nth(index);
    const code = description.locator('pre > code');

    await code.scrollIntoViewIfNeeded();
    await expect(code).toBeVisible();
    await expect(code).toBeInViewport();
    await expect(code).toHaveText(`function example() {\n    return "${level}";\n}\n// ${'long-code-'.repeat(16)}\n`);
    await expect(description.locator('p > code')).toHaveText('inline code');
    await expect(description.locator('script, img, [onerror], [onclick]')).toHaveCount(0);
    const safe = description.getByRole('link', { name: 'Safe link', exact: true });

    await expect(safe).toHaveAttribute('href', 'https://example.com');
    await expect(safe).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(description.locator('a').filter({ hasText: 'Unsafe link' })).not.toHaveAttribute('href', /./);
    const facts = await code.evaluate(element => {
      const pre = element.parentElement!;
      const style = getComputedStyle(pre);

      pre.scrollLeft = pre.scrollWidth;
      const result = { whitespace: style.whiteSpace, overflow: style.overflowX, scroll: pre.scrollLeft,
        overflows: pre.scrollWidth > pre.clientWidth, font: getComputedStyle(element).fontFamily,
        scale: getComputedStyle(element).transform, clientWidth: pre.clientWidth, scrollWidth: pre.scrollWidth,
        descriptionWidth: pre.parentElement!.getBoundingClientRect().width,
        blockWidth: pre.getBoundingClientRect().width, viewportWidth: innerWidth };

      pre.scrollLeft = 0;

      return result;
    });
    const diagnostic = `${level} code geometry: ${JSON.stringify(facts)}`;

    expect(facts.whitespace, diagnostic).toBe('pre');
    expect(facts.overflow, diagnostic).toBe('auto');
    expect(facts.blockWidth, diagnostic).toBeLessThanOrEqual(facts.descriptionWidth + 1);
    expect(facts.descriptionWidth, diagnostic).toBeLessThanOrEqual(facts.viewportWidth);

    if (page.viewportSize()!.width <= 900) expect(facts.overflows, diagnostic).toBe(true);

    if (facts.overflows) expect(facts.scroll, diagnostic).toBeGreaterThan(0);

    expect(facts.font).toMatch(/monospace/);
    expect(facts.scale).toBe('none');
  }

  expect(await page.evaluate(() => 'descriptionInjected' in window)).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

for (const [name, width, height] of viewports) {
  test(`production form descriptions: ${name}; readable descriptions and preserved answers at ${width}x${height}`, async ({ page }, testInfo) => {
    const captureDir = process.env.DEVFRAME_FORM_CAPTURE_DIR;

    await page.setViewportSize({ width, height });
    await page.goto('/iframe.html?id=web-app-form-descriptions--code-blocks&viewMode=story');
    await expect(page.getByRole('heading', { name: 'Controlled test data', exact: true })).toBeVisible();
    await descriptionsAreReadable(page);
    // Ark UI's native checkbox is hidden: operate the visible production label.
    await page.getByText('Keep existing behavior', { exact: true }).click();
    const checkbox = page.getByRole('checkbox', { name: 'Keep existing behavior', exact: true });

    await expect(checkbox).toBeChecked();
    const context = page.getByRole('textbox', { name: 'Additional context for Choose an option', exact: true });

    await context.fill('Preserve my answer after rotation.');
    await page.getByText('Add note about Keep existing behavior', { exact: true }).click();
    const note = page.getByRole('textbox', { name: 'Notes for Keep existing behavior', exact: true });

    await note.fill('Preserve this choice note.');
    await page.setViewportSize({ width: height, height: width });
    await expect(checkbox).toBeChecked();
    await expect(context).toHaveValue('Preserve my answer after rotation.');
    await expect(note).toHaveValue('Preserve this choice note.');
    await page.setViewportSize({ width, height });
    await expect(checkbox).toBeChecked();
    await expect(context).toHaveValue('Preserve my answer after rotation.');
    await expect(note).toHaveValue('Preserve this choice note.');
    await descriptionsAreReadable(page);
    expect(page.viewportSize()).toEqual({ width, height });

    // Delivery checks apply only when a caller explicitly requests private evidence.
    if (captureDir) {
      const dimensions = await page.evaluate(() => ({ viewportWidth: innerWidth, viewportHeight: innerHeight,
        width: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth, innerWidth),
        height: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight, innerHeight), dpr: devicePixelRatio }));

      expect(dimensions.viewportWidth).toBe(width);
      expect(dimensions.viewportHeight).toBe(height);

      for (const size of [dimensions.width * dimensions.dpr, dimensions.height * dimensions.dpr]) {
        expect(size).toBeGreaterThanOrEqual(64); expect(size).toBeLessThanOrEqual(4096);
      }

      expect(dimensions.width * dimensions.height * dimensions.dpr ** 2).toBeLessThanOrEqual(8_000_000);
      testInfo.annotations.push({ type: 'capture', description: `Authentic unscaled full-page capture at browser viewport ${width}x${height}; ${JSON.stringify(dimensions)}` });
      const filename = `${name}-${encodeURIComponent(testInfo.project.name || 'default')}-retry${testInfo.retry}-repeat${testInfo.repeatEachIndex}.png`;
      const png = await page.screenshot({ path: join(captureDir, filename), fullPage: true });

      // Each six-layout set within this per-image budget totals <= 8 MB.
      expect(png.length).toBeLessThanOrEqual(1_333_333);
      expect(png.readUInt32BE(16)).toBe(dimensions.width * dimensions.dpr);
      expect(png.readUInt32BE(20)).toBe(dimensions.height * dimensions.dpr);
      expect([2, 6]).toContain(png[25]); // regular RGB/RGBA
    }

    await page.getByRole('button', { name: 'Continue to submission', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Finish and submit', exact: true })).toBeFocused();
    await page.getByRole('textbox', { name: 'Additional notes', exact: true }).fill('Final notes.');
    await page.getByRole('textbox', { name: 'Next instruction', exact: true }).fill('Discuss only.');
    await page.getByRole('button', { name: 'Submit just this form', exact: true }).click();
    await expect(page.getByLabel('Submitted payload', { exact: true })).toHaveText(JSON.stringify({ answers: {
      decision: { keep: true }, decision_more_info: 'Preserve my answer after rotation.',
      decision_keep_more_info: 'Preserve this choice note.', additional_notes: 'Final notes.', next_instruction: 'Discuss only.',
    }, intent: 'discussion' }));
    await expect(page.locator('fieldset')).toHaveAttribute('disabled', '');
    await expect(page.getByRole('textbox', { name: 'Next instruction', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Submit just this form', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'Previous question', exact: true }).click();
    await expect(checkbox).toBeChecked();
    await expect(checkbox).toBeDisabled();
    await expect(context).toBeDisabled();
    await expect(note).toBeDisabled();
  });
}
