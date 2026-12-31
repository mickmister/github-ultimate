import assert from 'node:assert/strict';

// Run in Chrome: canvas converts lab/oklab/color-mix to sRGB, including alpha.
// Walk every ancestor, compositing translucent surfaces and group opacity rather
// than assuming the nearest utility class is the painted background.
export async function assertContrast(page, label) {
  // Measure settled text, not the intentional 250ms message entrance fade.
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter(animation => Number.isFinite(animation.effect?.getComputedTiming().endTime))
    .map(animation => animation.finished.catch(() => {}))));
  const rows = await page.evaluate(() => {
    const canvas = document.createElement('canvas');

    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });

    const rgba = color => {
      ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1);
      const p = ctx.getImageData(0, 0, 1, 1).data;

      return [p[0] / 255, p[1] / 255, p[2] / 255, p[3] / 255];
    };

    const over = (a, b) => {
      const alpha = a[3] + b[3] * (1 - a[3]);

      return [...a.slice(0, 3).map((c, i) => alpha ? (c * a[3] + b[i] * b[3] * (1 - a[3])) / alpha : 0), alpha];
    };

    const luminance = c => c.slice(0, 3).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((n, v, i) => n + v * [.2126, .7152, .0722][i], 0);

    const measure = (el, pseudo) => {
      const style = getComputedStyle(el, pseudo);
      let ink = rgba(style.color);

      ink[3] *= pseudo ? Number(style.opacity) : 1;
      let surface = [0, 0, 0, 0];

      for (let node = el; node; node = node.parentElement) {
        const s = getComputedStyle(node); const bg = rgba(s.backgroundColor);

        ink = over(ink, bg); surface = over(surface, bg);
        ink[3] *= Number(s.opacity); surface[3] *= Number(s.opacity);
      }

      ink = over(ink, [1, 1, 1, 1]); surface = over(surface, [1, 1, 1, 1]);
      const a = luminance(ink), b = luminance(surface);

      return { ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05), color: style.color, surface: surface.slice(0, 3).map(v => Math.round(v * 255)) };
    };

    const rows = [];

    for (const el of document.querySelectorAll('#root *')) {
      const rect = el.getBoundingClientRect();

      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || rect.width === 0 || rect.height === 0 || rect.right <= 0 || rect.left >= innerWidth || rect.bottom <= 0 || rect.top >= innerHeight) continue;

      const text = [...el.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join('').trim();

      if (text) rows.push({ text: text.slice(0, 100), ...measure(el) });

      if (el.matches('input,textarea')) {
        // Check values AND placeholders even when one is not currently painted.
        rows.push({ text: `${el.getAttribute('aria-label') || el.id} value`, ...measure(el) });

        if (el.placeholder) rows.push({ text: `${el.getAttribute('aria-label') || el.id} placeholder`, ...measure(el, '::placeholder') });
      }
    }

    return rows;
  });

  assert.ok(rows.length > 0, `${label}: no text measured`);
  const failed = rows.filter(row => row.ratio < 4.5);

  console.log(JSON.stringify({ contrast: label, minimum: Math.min(...rows.map(r => r.ratio)), rows }));
  assert.deepEqual(failed, [], `${label}: normal text must have >=4.5:1 actual contrast`);

  return rows;
}
