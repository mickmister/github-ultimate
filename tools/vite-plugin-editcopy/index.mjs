import { readFileSync } from 'node:fs';

const prefix = '/@editcopy-local/';

/** Dev-only: loading the launcher does not activate editing. */
export default function editcopy() {
  return {
    name: 'editcopy-local',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = req.url?.split('?')[0];
        const assets = {
          [`${prefix}launcher.js`]: 'browser/launcher.js',
          [`${prefix}editor.js`]: 'extension/editor.js',
        };

        if (!Object.hasOwn(assets, file)) return next();

        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(readFileSync(new URL(assets[file], import.meta.url), 'utf8'));
      });
    },
    transformIndexHtml() {
      return [{ tag: 'script', attrs: { type: 'module', src: `${prefix}launcher.js` }, injectTo: 'body' }];
    },
  };
}
