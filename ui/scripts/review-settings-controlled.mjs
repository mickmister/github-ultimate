import { build } from '../../node_modules/esbuild/lib/main.js';
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdtemp, readFile, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';

const evidence = process.env.REVIEW_CAPTURE_DIR;

if (!evidence) throw Error('Set private REVIEW_CAPTURE_DIR.');

await mkdir(evidence, { recursive: true });
const temp = await mkdtemp(join(tmpdir(), 'review-settings-'));
const access = `export const reviewPrincipal='https://alohak-v3.invalid/reviews/';
const id='a6075abf-226e-4c88-977c-e11404e59f32';
window.calls=[]; window.connections=[];
export const reviewGitHub={settings:async request=>{ window.calls.push(request);
if(request.operation==='list') return window.connections;
if(request.operation==='addPat'||request.operation==='add') window.connections=[{id,name:request.name,authType:request.operation==='addPat'?'pat':'app',connected:request.operation==='addPat',hostedGrants:[],installation:{id:9,account:'fixture'},user:{login:'fixture'}}];
if(request.operation==='start') window.connections[0].pending={userCode:'TEST-CODE',nextPollAt:Date.now()+60000,expiresAt:Date.now()+120000};
if(request.operation==='poll') {window.connections[0].pending=undefined; window.connections[0].connected=true;}
if(request.operation==='installations') return [{id:9,account:{login:'fixture'}}];
if(request.operation==='selectInstallation') window.connections[0].installation={id:request.installationId,account:'fixture'};
if(request.operation==='grantOrigin') window.connections[0].hostedGrants=[{origin:request.origin,subpath:request.subpath}];
if(request.operation==='revokeOrigin') window.connections[0].hostedGrants=[];
if(request.operation==='disconnect') {window.connections[0].connected=false;window.connections[0].hostedGrants=[];}
if(request.operation==='remove') window.connections=[];
}};`;

await writeFile(join(temp, 'access.js'), access);
const source = `import React from 'react'; import {createRoot} from 'react-dom/client'; import {GitHubSettings} from ${JSON.stringify(resolve('src/reviews/github-settings.tsx'))}; createRoot(document.getElementById('root')).render(<GitHubSettings/>);`;

await build({ stdin: { contents: source, loader: 'tsx', resolveDir: resolve('.') }, outfile: join(temp, 'bundle.js'), bundle: true, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"test"', __DEV__: 'true' }, alias: { 'react-native': resolve('node_modules/react-native-web'), react: resolve('node_modules/react'), 'react-dom': resolve('node_modules/react-dom') }, plugins: [{ name: 'controlled-access', setup(build) { build.onResolve({ filter: /^\.\/access$/ }, () => ({ path: join(temp, 'access.js') })); } }] });
const server = createServer(async (req, res) => { res.setHeader('content-type', req.url === '/bundle.js' ? 'text/javascript' : 'text/html'); res.end(req.url === '/bundle.js' ? await readFile(join(temp, 'bundle.js')) : '<div id="root"></div><script src="/bundle.js"></script>'); });

await new Promise(done => server.listen(0, '127.0.0.1', done));
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome' });

try {
 const context = await browser.newContext({viewport:{width:390,height:844},recordVideo:{dir:evidence}});
 const page = await context.newPage(); const errors=[];

 page.on('pageerror', e=>errors.push(e.message));
 await page.goto(`http://127.0.0.1:${server.address().port}`);
 await page.getByLabel('GitHub name',{exact:true}).fill('Controlled PAT');
 await page.getByLabel('GitHub token',{exact:true}).fill('controlled-not-a-credential');
 await page.getByRole('button',{name:'Add PAT connection',exact:true}).click();
 await page.getByRole('button',{name:'Verify PAT',exact:true}).waitFor();
 assert.equal(await page.getByLabel('GitHub token',{exact:true}).inputValue(),'');
 await page.getByRole('button',{name:'Allow this app to read Git-backed reviews',exact:true}).click();
 await page.getByRole('button',{name:'Revoke https://alohak-v3.invalid/reviews/',exact:true}).click();
 await page.getByRole('button',{name:'Disconnect',exact:true}).click();
 await page.getByRole('button',{name:'Remove connection',exact:true}).click();
 await page.getByLabel('GitHub name',{exact:true}).fill('Controlled App');
 await page.getByLabel('GitHub appId',{exact:true}).fill('123');
 await page.getByLabel('GitHub clientId',{exact:true}).fill('fixture-client');
 await page.getByRole('button',{name:'Add GitHub App connection',exact:true}).click();
 await page.getByRole('button',{name:'Start device sign-in',exact:true}).click();
 await page.getByText(/Code: TEST-CODE/).waitFor();
 await page.getByRole('button',{name:'Check sign-in',exact:true}).click();
 await page.getByRole('button',{name:'Load installations',exact:true}).click();
 await page.getByRole('button',{name:'Select fixture (9)',exact:true}).click();
 await page.getByRole('button',{name:'Allow this app to read Git-backed reviews',exact:true}).click();
 const calls=await page.evaluate(()=>window.calls);

 assert.deepEqual(calls.find(c=>c.operation==='addPat'),{operation:'addPat',name:'Controlled PAT',token:'controlled-not-a-credential'});
 assert.deepEqual(calls.find(c=>c.operation==='add'),{operation:'add',name:'Controlled App',appId:123,clientId:'fixture-client'});
 for(const operation of ['start','poll','installations','selectInstallation','grantOrigin','revokeOrigin','disconnect','remove']) assert.ok(calls.some(c=>c.operation===operation),operation);
 assert.deepEqual(errors,[]);
 await page.screenshot({path:join(evidence,'controlled-production-settings.png'),fullPage:true});
 await context.close();
 console.log('PASS actual exported GitHubSettings production component: App/PAT controls, pending device flow, installation, grant/revoke/disconnect; controlled engine boundary, no credentials or remote writes');
} finally {await browser.close(); server.close();}
