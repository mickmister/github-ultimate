import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { marked } from 'marked';

// Parser regression complements the actual sanitized production DOM exercised
// by form-description-code-blocks.spec.ts (DOMPurify requires a browser DOM).
test('fenced and inline code retain literal markup and indentation', () => {
  const code = 'function example() {\n    return "<unsafe>";\n}\n';
  const html = marked.parse('Keep `inline code`.\n\n```ts\n' + code + '```', { async: false });

  expect(html).toContain('<code>inline code</code>');
  expect(html).toContain('<pre><code class="language-ts">function example() {\n    return &quot;&lt;unsafe&gt;&quot;;\n}\n</code></pre>');
});

test('all three production description levels share the existing sanitization boundary', () => {
  const view = readFileSync('webapp/src/features/reviews/ReviewForm.view.tsx', 'utf8');

  for (const source of ['form.description', 'question.description', 'choice.description']) {
    expect(view).toContain(`<ReviewDescription source={${source}} />`);
  }

  const renderer = readFileSync('webapp/src/features/reviews/ReviewDescription.view.tsx', 'utf8');

  expect(renderer).toContain("import { renderDocumentMarkdown } from '../documents/markdown'");
  expect(renderer).toContain('renderDocumentMarkdown(source)');
  const css = readFileSync('webapp/src/features/reviews/review-description.css', 'utf8');

  expect(css).toContain('overflow-x: auto');
  expect(css).toContain('white-space: pre');
  expect(css).not.toMatch(/(?:^|\n)(?:pre|code)\s*\{/);
});
