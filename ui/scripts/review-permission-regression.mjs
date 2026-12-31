import { chromium } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { staticPreview } from './static-preview.mts';
import { controlledRuntime } from './controlled-runtime.mjs';

const root = resolve(process.env.UI_EXPORT_DIR || 'dist');
const evidence = process.env.REVIEW_CAPTURE_DIR;

if (!evidence) throw Error('Set REVIEW_CAPTURE_DIR to private evidence storage.');

await mkdir(evidence, { recursive: true });
const prefix = process.env.EXPO_BASE_URL || '/ui';
const server = staticPreview(root, prefix);

await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome' });
const hash = value => createHash('sha1').update(value).digest('hex');
const blobs = {}, tree = [];

const add = (resource, text) => {
 const sha = hash(`blob ${Buffer.byteLength(text)}\0${text}`);

 blobs[sha] = { sha, encoding: 'base64', size: Buffer.byteLength(text), content: Buffer.from(text).toString('base64') };
 tree.push({ path: 'documents/' + resource, type: 'blob', mode: '100644', sha, size: Buffer.byteLength(text) });

 return sha;
};

const snapshot = hash('controlled snapshot');
const compact = 'https://mickmister.github.io/ui/storybook/iframe.html?id=controlled--compact&viewMode=story';
const comfortable = 'https://mickmister.github.io/ui/storybook/iframe.html?id=controlled--comfortable&viewMode=story';
const external = 'https://example.org/controlled-external';
const links = `[Compact preview](${compact})\n\n[Comfortable preview](${comfortable})\n\n[Compact again](${compact})\n\n[External safe link](${external})`;
const doc = add('threads/task/doc.md', '# Controlled pinned document\n\nLocal production browser proof, not a live account.\n\n'+links+'\n\n[Unsafe operation](alohak-v3://remove-everything)\n\n<script>window.bad = true</script>\n\n```ts\nconst exact = true;\n```\n\n' + Array.from({ length: 55 }, (_, n) => `## Section ${n}\n\nExact pinned document content. Reader continuity across members.`).join('\n\n'));

add('workspace/manifest.json', JSON.stringify({ schema_version: 1, workspace: 'controlled', purpose: 'Private controlled fixture', observed_at: '2026-11-12T00:00:00Z' }));
const fixture = JSON.parse(await readFile(resolve(process.env.REVIEW_FIXTURE || 'tests/fixtures/exact-review.json'), 'utf8'));

fixture.questions[2].description = links;
const form = add('forms/acceptance.json', JSON.stringify(fixture));
const pin = { resource: 'threads/task/doc.md', version_kind: 'git-blob', version: doc, snapshot };
const request = { kind: 'review-request', schema_version: 1, request_id: 'controlled-request', revision_id: 'r1', workspace: 'controlled', bead_id: 'task-0wr.15.10.17', thread: 'threads/task-0wr.15.10.17', title: 'Controlled private exact review', purpose: 'Read exact bytes. '+`[Compact](${compact})`, question: 'Review document and four questions', status: 'published', change_kind: 'proposal', members: [{ id: 'doc', label: 'Pinned scenario', kind: 'document', target: pin }, { id: 'form', label: 'Four-question observations', kind: 'form', bead_id: fixture.task_id, form_id: fixture.id, dsl: { ...pin, resource: 'forms/acceptance.json', version: form } }] };

request.members.push({...request.members[1],id:'form2',label:'Second observations'});
const version = add('review-requests/controlled-request/request.json', JSON.stringify(request));
const params = new URLSearchParams({ repository: 'owner/storage', workspace: 'controlled', request: 'controlled-request', version, snapshot });
const entryURL = `${origin}${prefix}/review-canvas/?${params}`;
const initialFixture = { blobs, tree, snapshot, treeSha: hash('tree') };

async function setup(context, fixtureData = initialFixture) {
 await context.route('**/extension-runtime.js', route => route.fulfill({ contentType: 'text/javascript', body: controlledRuntime }));
 await context.route('**/storybook/iframe.html?**', route => route.fulfill({ contentType:'text/html',body:'<html style="background:#edf2fa;color:#172033;font:18px system-ui;padding:24px"><h1>Controlled public preview component</h1><button onclick="this.textContent=\'Preview interacted\'">Interact with preview</button><input aria-label="Preview input" placeholder="Try input"/></html>' }));
 await context.route(external, route=>route.fulfill({contentType:'text/html',body:'Controlled external destination'}));
 await context.addInitScript(initial => {
  const stored = sessionStorage.getItem('controlled-git');
  const state = stored ? JSON.parse(stored) : { ...initial, commits: { [initial.snapshot]: initial.treeSha }, trees: { [initial.treeSha]: initial.tree }, head: initial.snapshot };

  window.fixtureCalls = [];
  window.fixtureState = state;
  window.fixtureMode = '';

  const sha = async text => { const bytes = new TextEncoder().encode(text); const digest=await crypto.subtle.digest('SHA-1',bytes);

return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join(''); };

  const persist = () => sessionStorage.setItem('controlled-git',JSON.stringify(state));

  window.addEventListener('message', async event => {
   const message=event.data;

   if(event.source!==window||message?.channel!=='github-ultimate-page-v1') return;

   const request=message.request;

window.fixtureCalls.push(request);let result,error;

   try {
    if(request.operation==='connections') result=[{id:'a6075abf-226e-4c88-977c-e11404e59f32',name:'Controlled account',user:{id:1,login:'fixture'},installation:{id:9,account:'fixture'}}];
    else if(request.operation==='discover') result={capabilities:['reviewWrite']};
    else if(request.operation==='gitRefs') result=request.prefix==='documents/'?[{ref:'refs/documents/controlled',object:{sha:state.head}}]:[];
    else if(request.operation==='gitCommit') result={sha:request.oid,tree:{sha:state.commits[request.oid]||initial.treeSha}};
    else if(request.operation==='gitTree') result={sha:request.oid,truncated:false,tree:state.trees[request.oid]||initial.tree};
    else if(request.operation==='gitBlob') {result=state.blobs[request.oid];

if(!result)throw Error('Unknown controlled blob');}
    else if(request.operation==='reviewWrite') {
     if(window.fixtureMode==='conflict')throw Error('Review save conflict. Reload remote draft; no changes overwritten.');

     const value=JSON.parse(request.text);

     if(value.reviewer!=='github:1')throw Error('Wrong reviewer');

     const root=`review-requests/${value.request.id}`;
     const resource=value.kind==='review-draft'?`${root}/drafts/1/${value.request.version}.json`:`${root}/responses/${value.id}.json`;
     const tree=structuredClone(state.trees[state.commits[state.head]]||initial.tree);
     const existing=tree.find(entry=>entry.path==='documents/'+resource);

     if((existing?.sha||null)!==request.expected)throw Error('Review save conflict');

     const bytes=new TextEncoder().encode(request.text);const version=await sha(`blob ${bytes.length}\0${request.text}`);

     state.blobs[version]={sha:version,encoding:'base64',size:bytes.length,content:btoa(unescape(encodeURIComponent(request.text)))};
     const entry={path:'documents/'+resource,type:'blob',mode:'100644',sha:version,size:bytes.length};

     if(existing)tree[tree.indexOf(existing)]=entry;else tree.push(entry);

     const treeSha=await sha(JSON.stringify(tree));const snapshot=await sha(treeSha+state.head);

state.trees[treeSha]=tree;state.commits[snapshot]=treeSha;state.head=snapshot;persist();

     if(window.fixtureMode==='uncertain')throw Error('Controlled lost receipt after Git acceptance');

     result={resource,version,snapshot,reviewer:'github:1'};
    } else throw Error('Forbidden controlled operation: '+request.operation);
   } catch(cause){error=cause.message;}

   window.postMessage({channel:'github-ultimate-extension-v1',version:1,relayRevision:5,requestId:message.requestId,ok:!error,result,error},location.origin);
  });
 }, fixtureData);
}

async function controls(page) { const show=page.getByRole('button',{name:'Show board controls',exact:true});const hide=page.getByRole('button',{name:'Hide board controls',exact:true});

await show.or(hide).waitFor();

if(await show.count())await show.click(); }

async function select(page,name,mobile) { await controls(page);await page.getByRole('button',{name,exact:true}).first().click();

if(!mobile){const hide=page.getByRole('button',{name:'Hide board controls',exact:true});

if(await hide.count())await hide.click();}}

async function visible(page,selector) {return page.locator(selector).filter({visible:true}).last();}

async function back(page,mobile){if(mobile)await page.getByRole('button',{name:'← Back to review board',exact:true}).click();}

async function complete(page, name, approval) {
 await select(page, name, true);
 await page.getByRole('checkbox',{name:'The pinned document is readable',exact:true}).filter({visible:true}).check();
 await page.getByRole('button',{name:'Next question',exact:true}).filter({visible:true}).click();
 await page.getByRole('textbox',{name:'What happens when you page, resize, and return?',exact:true}).filter({visible:true}).fill('Confirmed snapshot answer');
 await page.getByRole('button',{name:'Next question',exact:true}).filter({visible:true}).click();
 await page.getByRole('button',{name:'Next question',exact:true}).filter({visible:true}).click();
 await page.getByRole('button',{name:'Continue to submission',exact:true}).filter({visible:true}).click();

 if (approval) {
  const permission=page.getByRole('checkbox',{name:'Allow code changes for the approved next steps',exact:true}).filter({visible:true});

  await permission.check();
  await page.waitForTimeout(200);
  assert.equal(await permission.isChecked(),true);
 }
}

try {
 for (const revoke of [false,true]) {
  const context=await browser.newContext({viewport:{width:390,height:844}});

await setup(context);
  const page=await context.newPage();

await page.goto(entryURL,{waitUntil:'networkidle'});
  await complete(page,'Form: Four-question observations',true);
  await back(page,true);await complete(page,'Form: Second observations',false);
  await page.getByRole('button',{name:'Submit full review…',exact:true}).filter({visible:true}).click();
  const dialog=page.getByRole('dialog',{name:'Confirm Git-only submission'}).filter({visible:true});
  const first=dialog.getByRole('checkbox',{name:'Allow code changes for approved next steps — Four-question observations',exact:true});
  const second=dialog.getByRole('checkbox',{name:'Allow code changes for approved next steps — Second observations',exact:true});

  await page.waitForTimeout(200);
  console.log('Confirmation:',await dialog.innerText());
  assert.equal(await first.isChecked(),true);assert.equal(await second.isChecked(),false);

  if(revoke)await first.uncheck();

  await page.screenshot({path:`${evidence}/permission-confirm-${revoke}.png`});
  await dialog.getByRole('button',{name:'Confirm Git-only submission',exact:true}).click();
  await page.getByText(/Git response saved and verified/).filter({visible:true}).first().waitFor();
  const calls=await page.evaluate(()=>window.fixtureCalls);
  const writes=calls.filter(c=>c.operation==='reviewWrite');

assert.equal(writes.length,1);
  const value=JSON.parse(writes[0].text);

  assert.deepEqual(value.forms.map(f=>f.intent),[revoke?'discussion':'approved-next-steps','discussion']);
  assert.ok(value.forms.every(f=>f.answers.paging_notes==='Confirmed snapshot answer'));
  assert.ok(calls.every(c=>['connections','discover','gitRefs','gitCommit','gitTree','gitBlob','reviewWrite'].includes(c.operation)));
  console.log('PASS actual response bytes: mixed permission / revoke previous approval',revoke);
  await page.screenshot({path:`${evidence}/permission-success-${revoke}.png`});
  await context.close();
 }
}finally{await browser.close();server.close();}
