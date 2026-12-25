// Metro does not yet package CSS-relative fonts. Inline the pinned stylesheet's
// four UI fonts so web and Expo DOM update bundles are self-contained alike.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const directory = dirname(require.resolve('@excalidraw/excalidraw'));
const css = readFileSync(resolve(directory, 'index.css'), 'utf8').replace(/url\("(\.\/fonts\/[^"]+\.woff2)"\)/g, (_, font) => `url("data:font/woff2;base64,${readFileSync(resolve(directory, font)).toString('base64')}")`);
const generated = new URL('../.generated/', import.meta.url);

mkdirSync(generated, { recursive: true });
writeFileSync(new URL('pilot-editor.css', generated), css);
