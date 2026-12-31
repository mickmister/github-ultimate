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
// Bundle the single shared vanilla editor as a local string for runtime native
// injection. This runs automatically whenever Metro loads, including exports.
const editor = readFileSync(new URL('../../tools/vite-plugin-editcopy/extension/editor.js', import.meta.url), 'utf8');

writeFileSync(new URL('editcopy-source.js', generated), `export default ${JSON.stringify(editor)};\n`);
