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
await page.waitForTimeout(250);

if(await show.count())await show.click(); }

async function select(page,name,mobile) { await controls(page);await page.getByRole('button',{name,exact:true}).first().click();

if(!mobile){const hide=page.getByRole('button',{name:'Hide board controls',exact:true});

if(await hide.count())await hide.click();}}

async function visible(page,selector) {return page.locator(selector).filter({visible:true}).last();}

async function back(page,mobile){if(mobile)await page.getByRole('button',{name:'← Back to review board',exact:true}).click();}

try {
 for(const viewport of (process.env.REVIEW_ADVERSE_ONLY ? [] : [{width:1440,height:1000},{width:390,height:844}])) {
  const mobile=viewport.width<768;
  const context=await browser.newContext({viewport, ...(process.env.REVIEW_VIDEO ? {recordVideo:{dir:evidence,size:viewport}} : {})});

await setup(context);
  const page=await context.newPage();const errors=[];

page.on('pageerror',e=>errors.push(e.message));
  await page.goto(entryURL,{waitUntil:'networkidle'});

  if (!mobile) await page.getByRole('heading',{name:'Controlled pinned document',exact:true}).filter({visible:true}).first().waitFor();
  else await page.getByTestId('canonical-review').waitFor();

  await page.waitForTimeout(1500);
  const initialPixels=await page.screenshot({path:`${evidence}/controlled-board-${viewport.width}.png`});

  if(!mobile){
   const boxes=await page.locator('.canonical-card').evaluateAll(cards=>cards.slice(0,2).map(card=>{const r=card.getBoundingClientRect();

return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width};}));

   assert.equal(boxes.length,2);
   assert.ok(boxes.every(box=>box.x>=0&&box.right<=1440&&box.y>=0&&box.bottom<=1000&&box.width>=500),JSON.stringify(boxes));
   assert.ok(boxes[0].right+100<boxes[1].x,'Initial document and form have room between them');
   const expand=page.getByRole('button',{name:'Focus Pinned scenario',exact:true});
   const handle=await expand.boundingBox();

   assert.ok(handle.y+handle.height<=boxes[0].y, 'Focus is outside the card');
   await page.mouse.click(boxes[0].right+10,boxes[0].y-10);
   await page.locator('.review-focus-card[open]').waitFor();
   assert.equal(context.pages().length,1,'The former external link opens focus in place');
   await page.keyboard.press('Escape');
   await controls(page);
   const panel=page.getByRole('dialog',{name:'Board controls'});

   await panel.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)));
   const drawer=await panel.boundingBox();

   assert.ok(drawer.x===0&&drawer.y===0&&drawer.height===viewport.height,'Drawer spans left edge');
   await page.screenshot({path:`${evidence}/board-drawer.png`});
   await page.keyboard.press('Escape');
   await panel.waitFor({state:'hidden'});
   const pixels=await page.evaluate(async base64=>{
    const image=new Image();

image.src='data:image/png;base64,'+base64;await image.decode();
    const canvas=document.createElement('canvas');

canvas.width=image.width;canvas.height=image.height;
    const ctx=canvas.getContext('2d');

ctx.drawImage(image,0,0);

    return [[15,500],[700,900]].map(([x,y])=>[...ctx.getImageData(x,y,1,1).data]);
   },initialPixels.toString('base64'));

   assert.ok(pixels.every(pixel=>pixel[0]<40&&pixel[1]<40&&pixel[2]<40),'Final composited canvas must be dark: '+JSON.stringify(pixels));
   console.log('PASS initial side-by-side fit and final composited dark pixels',boxes,pixels);
  }

  await select(page,'Document: Pinned scenario',mobile);
  const docHeading=page.getByRole('heading',{name:'Controlled pinned document',exact:true}).filter({visible:true});

await docHeading.waitFor();
  assert.equal(await page.evaluate(()=>window.bad),undefined);assert.equal(await page.getByRole('link',{name:'Unsafe operation',exact:true}).count(),0);
  await page.screenshot({path:`${evidence}/controlled-document-${viewport.width}.png`});

  if (!mobile) {
   await page.getByRole('button',{name:'Focus Pinned scenario',exact:true}).click();
   await page.locator('.review-focus-card[open]').waitFor();
   const margins=await docHeading.evaluate(el=>{const r=el.getBoundingClientRect();

return {left:r.left,right:innerWidth-r.right}});

   assert.ok(margins.left>200&&margins.right>200,JSON.stringify(margins));
   await page.screenshot({path:`${evidence}/focused-document.png`});
   await page.keyboard.press('Escape');
   await page.locator('.review-focus-card[open]').waitFor({state:'hidden'});
  }

  const heading=page.getByRole('heading',{name:'Section 25',exact:true}).filter({visible:true});

await heading.scrollIntoViewIfNeeded();const before=await heading.evaluate(el=>el.closest('.canonical-reader').scrollTop);

  if (!mobile) {
   await page.setViewportSize({width:390,height:844});
   await select(page,'Document: Pinned scenario',true);
   const phoneScroll=await heading.evaluate(el=>el.closest('.canonical-reader').scrollTop);

   assert.ok(before > 0 && Math.abs(before - phoneScroll) < 5, `Breakpoint to mobile: ${before} => ${phoneScroll}`);
   await page.screenshot({path:`${evidence}/independent-reader-breakpoint.png`});
   await back(page,true);await page.setViewportSize({width:1440,height:1000});
   await select(page,'Document: Pinned scenario',false);
   const desktopScroll=await heading.evaluate(el=>el.closest('.canonical-reader').scrollTop);

   assert.ok(Math.abs(before - desktopScroll) < 5, `Breakpoint roundtrip: ${before} => ${desktopScroll}`);
   await heading.scrollIntoViewIfNeeded();
  }

  await back(page,mobile);await select(page,'Form: Four-question observations',mobile);
  await page.getByRole('heading',{name:'Which parts of the canvas layout work? (required)',exact:true}).filter({visible:true}).waitFor();
  await back(page,mobile);await select(page,'Document: Pinned scenario',mobile);const after=await heading.evaluate(el=>el.closest('.canonical-reader').scrollTop);

assert.ok(before>0&&Math.abs(before-after)<5,`Member-switch reader continuity ${before} => ${after}`);

  if(!mobile) await page.getByRole('button',{name:'Focus Pinned scenario',exact:true}).click();

  await page.getByRole('link',{name:'Compact preview',exact:true}).filter({visible:true}).click();
  const previewButton=page.frameLocator('iframe[title*="controlled--compact"]').getByRole('button',{name:'Interact with preview',exact:true});

await previewButton.click();await page.frameLocator('iframe[title*="controlled--compact"]').getByRole('button',{name:'Preview interacted',exact:true}).waitFor();
  await page.screenshot({path:`${evidence}/controlled-preview-${viewport.width}.png`});

  if(!mobile){
   assert.equal(await page.locator('.review-focus-card[open] iframe').count(),1,'Linked preview retains focus mode');
   const fluidBox=await page.locator('.review-focus-card[open] iframe').boundingBox();

   assert.deepEqual(fluidBox,{x:0,y:0,width:viewport.width,height:viewport.height},'Fluid preview fills the application viewport');
   await page.screenshot({path:`${evidence}/focused-preview.png`});
   const preview=page.locator('.review-focus-card[open]');

   await preview.getByRole('button',{name:'Compare',exact:true}).click();
   const desktopFrame=preview.frameLocator('iframe[title^="Live preview:"]');
   const mobileFrame=preview.frameLocator('iframe[title^="Mobile preview:"]');

   await desktopFrame.getByText('Preview interacted').waitFor();
   // Frame coordinates are CSS pixels inside the emulated viewport. Click the
   // corresponding point on the scaled board, as a pointer user would.
   const phoneButton=await mobileFrame.getByRole('button',{name:'Interact with preview'}).evaluate(el=>{
    const rect=el.getBoundingClientRect();

    return {x:(rect.left+rect.width/2)/innerWidth,y:(rect.top+rect.height/2)/innerHeight};
   });
   const phoneBox=await preview.locator('iframe[title^="Mobile preview:"]').boundingBox();

   assert.ok(phoneBox.x+phoneBox.width<=viewport.width && phoneBox.y+phoneBox.height<=viewport.height,JSON.stringify(phoneBox));
   await page.mouse.click(phoneBox.x+phoneButton.x*phoneBox.width,phoneBox.y+phoneButton.y*phoneBox.height);
   await mobileFrame.getByText('Preview interacted').waitFor();
   assert.equal(await desktopFrame.locator('body').evaluate(()=>window.innerWidth),1440);
   assert.equal(await mobileFrame.locator('body').evaluate(()=>window.innerWidth),390);
   await page.screenshot({path:`${evidence}/compare.png`});
   await preview.getByRole('button',{name:'Fluid',exact:true}).click();
   await preview.frameLocator('iframe').getByRole('button',{name:'Preview interacted',exact:true}).click();
   await page.keyboard.press('Escape');
   await page.waitForTimeout(200);
   const nativeEscapeClosed=await page.locator('.review-focus-card[open]').count()===0;

   console.log(`Cross-origin interacted iframe native Escape delivered: ${nativeEscapeClosed}`);

   if(nativeEscapeClosed) await page.getByRole('button',{name:'Focus controlled--compact',exact:true}).click();

   // Non-cooperating cross-origin frames may retain Escape in the browser.
   // The overlay must remain pointer- and keyboard-accessible in either case.
   await page.locator('.review-focus-card[open]').frameLocator('iframe').getByRole('button',{name:/Interact with preview|Preview interacted/}).click();
   await page.getByRole('button',{name:'Exit focus mode',exact:true}).click();
   assert.equal(await page.locator('.review-focus-card[open]').count(),0,'Pointer overlay exits after iframe interaction');
   await select(page,'Preview: controlled--compact',false);
   await page.getByRole('button',{name:'Focus controlled--compact',exact:true}).click();
   await page.locator('.review-focus-card[open]').frameLocator('iframe').getByRole('button',{name:/Interact with preview|Preview interacted/}).click();

   for(let i=0;i<12;i++) {
    await page.keyboard.press('Tab');

    if(await page.getByRole('button',{name:'Exit focus mode',exact:true}).evaluate(el=>el===document.activeElement)) break;
   }

   assert.ok(await page.getByRole('button',{name:'Exit focus mode',exact:true}).evaluate(el=>el===document.activeElement),'Tab from iframe reaches overlay exit');
   await page.keyboard.press('Enter');
   assert.equal(await page.locator('.review-focus-card[open]').count(),0,'Keyboard overlay exits after iframe interaction');
   await select(page,'Preview: controlled--compact',false);
   const boardPreview=page.getByRole('article',{name:'controlled--compact',exact:true});

   await boardPreview.getByRole('button',{name:'Compare',exact:true}).click();
   await boardPreview.getByRole('button',{name:/Widen/}).click();
   await page.waitForFunction(()=>{
     const scene=JSON.parse(localStorage.getItem(Object.keys(localStorage).find(key=>key.startsWith('alohak-review-layout:'))));

     return scene.elements.some(item=>item.id.includes('controlled--compact')&&item.width>=1900);
   });
   assert.equal(await boardPreview.locator('iframe').count(),2);
   await page.screenshot({path:`${evidence}/wide-board-preview.png`});
   await boardPreview.getByRole('button',{name:'Fluid',exact:true}).click();
   await page.reload({waitUntil:'networkidle'});
   await select(page,'Preview: controlled--compact',false);
   assert.ok(await boardPreview.evaluate(el=>el.offsetWidth>1900),'Widened preview survives reload');
   await controls(page);
   await page.getByRole('button',{name:'Reset card layout'}).click();
   await page.getByRole('dialog',{name:'Board controls'}).waitFor({state:'hidden'});
   await page.waitForFunction(()=>{
    const layout=JSON.parse(localStorage.getItem(Object.keys(localStorage).find(key=>key.startsWith('alohak-review-layout:'))));

    return layout.elements.filter(item=>!item.isDeleted).every((item,index)=>item.x===(index<2?index*690:0)&&item.y===(index<2?0:920+(index-2)*1280)&&item.width===(index<2?560:1496)&&item.height===(index<2?740:960));
   });
   await page.screenshot({path:`${evidence}/reset-layout.png`});
  }

  await back(page,mobile);await select(page,'Form: Four-question observations',mobile);
  const check=page.getByRole('checkbox',{name:'The pinned document is readable',exact:true}).filter({visible:true});

await check.check();
  const notes=page.getByRole('textbox',{name:'Additional Notes',exact:true}).filter({visible:true});
  const shared='Shared notes retained '+ 'unbroken'.repeat(110);

  if(!mobile){
   await page.waitForTimeout(650);
   const camera=await page.evaluate(()=>JSON.parse(localStorage.getItem(Object.keys(localStorage).find(key=>key.startsWith('alohak-review-layout:')))).camera);

   await page.getByRole('button',{name:'Focus Four-question observations',exact:true}).click();
   await page.locator('.review-focus-card[open]').waitFor();
   await page.screenshot({path:`${evidence}/focused-form.png`});
   await page.keyboard.press('Escape');
   await page.locator('.review-focus-card[open]').waitFor({state:'hidden'});
   assert.equal(await page.getByRole('button',{name:'Focus Four-question observations',exact:true}).evaluate(el=>el===document.activeElement),true,'Keyboard focus returns to expand button');
   const returned=await page.evaluate(()=>JSON.parse(localStorage.getItem(Object.keys(localStorage).find(key=>key.startsWith('alohak-review-layout:')))).camera);

   assert.deepEqual(returned,camera,'Focus leaves board camera unchanged');
   assert.ok(await check.isChecked(),'Focus retains edits');
   await page.getByRole('button',{name:'Focus Four-question observations',exact:true}).click();
  }

  await notes.fill(shared);
  await notes.evaluate(el=>el.closest('.canonical-reader').scrollTop=0);
  await page.screenshot({path:`${evidence}/scrolled-up-notes-${viewport.width}.png`});
  assert.equal(await notes.count(),1);
  assert.equal(await page.locator('.review-question-comment').count(),0,'Optional context has no comment icon');
  const optional=page.getByRole('textbox',{name:'Optional context for Which parts of the canvas layout work?',exact:true}).filter({visible:true});

  await optional.fill('Question context retained');
  assert.equal(await optional.evaluate(el=>el===document.activeElement),true);
  await page.locator('.review-choice-block').filter({hasText:'The pinned document is readable'}).filter({visible:true}).locator('summary').click();
  await page.getByRole('textbox',{name:'Notes for The pinned document is readable',exact:true}).filter({visible:true}).fill('Controlled choice note');
  await notes.evaluate(el => {
    const reader = el.closest('.canonical-reader');

    reader.scrollTop = reader.scrollHeight;
  });
  await page.getByRole('button',{name:'Next question',exact:true}).filter({visible:true}).click();
  const answer = page.getByRole('textbox',{name:'What happens when you page, resize, and return?',exact:true}).filter({visible:true});

  await answer.waitFor(); // Measure before fill() can scroll the answer into view.
  assert.equal(await notes.inputValue(),shared);
  const geometry=await page.locator('.review-question-heading').filter({visible:true}).evaluate(el=>{
   const reader=el.closest('.canonical-reader');const notes=reader.querySelector('textarea[aria-label="Additional Notes"]');
   const title=el.getBoundingClientRect();const area=reader.getBoundingClientRect();

   const body = reader.querySelector('fieldset > section > .review-markdown').getBoundingClientRect();

   return {top:title.top,readerTop:area.top,notesBottom:notes.getBoundingClientRect().bottom,scroll:reader.scrollTop,headingBottom:title.bottom,bodyTop:body.top,readerBottom:area.bottom};
  });

  assert.ok(geometry.scroll>0&&Math.abs(geometry.top-geometry.readerTop)<3&&geometry.notesBottom<=geometry.top,JSON.stringify(geometry));
  assert.ok(geometry.bodyTop >= geometry.headingBottom - 1 && geometry.bodyTop < geometry.readerBottom, JSON.stringify(geometry));
  await page.screenshot({path:`${evidence}/after-paging-${viewport.width}.png`});
  await answer.fill('First controlled line\nSecond retained line');
  await page.screenshot({path:`${evidence}/controlled-form-${viewport.width}.png`});
  await notes.fill(shared+'x'.repeat(1500));
  const wrapping=await notes.evaluate(el=>({scroll:el.scrollWidth,client:el.clientWidth,whiteSpace:getComputedStyle(el).whiteSpace,wrap:getComputedStyle(el).overflowWrap}));

  assert.ok(wrapping.scroll<=wrapping.client+2,'Long strings wrap: '+JSON.stringify(wrapping));
  await notes.fill(shared);

  if(!mobile){await page.getByRole('button',{name:'Exit focus mode',exact:true}).click();await page.locator('.review-focus-card[open]').waitFor({state:'hidden'});}

  if (!mobile) {
   await controls(page);await page.getByRole('button',{name:'Arrange / resize cards',exact:true}).click();await page.getByRole('button',{name:'Hide board controls',exact:true}).click();
   await page.waitForTimeout(700);
   const getLayout=()=>page.evaluate(()=>JSON.parse(localStorage.getItem(Object.keys(localStorage).find(key=>key.startsWith('alohak-review-layout:')))));
   const beforeLayout=await getLayout();const element=beforeLayout.elements.find(item=>item.id==='form');
   const canvas=await page.locator('.excalidraw__canvas.interactive').boundingBox();const camera=beforeLayout.camera;
   const x=canvas.x+(element.x+element.width/2+camera.scrollX)*camera.zoom.value;
   const y=canvas.y+(element.y+35+camera.scrollY)*camera.zoom.value;

   await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+70,y+35,{steps:15});await page.mouse.up();await page.waitForTimeout(700);
   const moved=await getLayout();const next=moved.elements.find(item=>item.id==='form');

assert.ok(next.x!==element.x||next.y!==element.y,'Actual canonical Excalidraw card moved');
   const right=canvas.x+(next.x+next.width+moved.camera.scrollX)*moved.camera.zoom.value+4;
   const bottom=canvas.y+(next.y+next.height+moved.camera.scrollY)*moved.camera.zoom.value+4;

   await page.mouse.move(right,bottom);await page.mouse.down();await page.mouse.move(right-65,bottom-45,{steps:15});await page.mouse.up();await page.waitForTimeout(700);
   const resized=(await getLayout()).elements.find(item=>item.id==='form');

assert.ok(resized.width!==next.width||resized.height!==next.height,'Actual canonical Excalidraw card resized');
   await controls(page);await page.getByRole('button',{name:'Interact with cards',exact:true}).click();await page.getByRole('button',{name:'Hide board controls',exact:true}).click();
   assert.equal(await page.getByRole('textbox',{name:'What happens when you page, resize, and return?',exact:true}).filter({visible:true}).inputValue(),'First controlled line\nSecond retained line');
   await page.screenshot({path:`${evidence}/controlled-moved-resized-${viewport.width}.png`});
  }

  if (!mobile) {
   await page.setViewportSize({width:390,height:844});
   await select(page,'Form: Four-question observations',true);
   const resizedText = await page.getByRole('textbox',{name:'What happens when you page, resize, and return?',exact:true}).filter({visible:true}).inputValue();

   console.log('INDEPENDENT resize answer preserved:',resizedText==='First controlled line\nSecond retained line');
   await page.getByRole('button',{name:'Previous question',exact:true}).filter({visible:true}).click();
   await page.getByRole('checkbox',{name:'The pinned document is readable',exact:true}).filter({visible:true}).uncheck();
   await page.setViewportSize({width:1440,height:1000});
   await select(page,'Form: Four-question observations',false);
   console.log('INDEPENDENT phone-to-desktop cursor question1:',await page.getByRole('heading',{name:'Which parts of the canvas layout work? (required)',exact:true}).filter({visible:true}).count());
   console.log('INDEPENDENT phone-to-desktop answer unchecked:',!await page.getByRole('checkbox',{name:'The pinned document is readable',exact:true}).filter({visible:true}).isChecked());
   await page.screenshot({path:`${evidence}/independent-resize-stale.png`});
   await page.getByRole('checkbox',{name:'The pinned document is readable',exact:true}).filter({visible:true}).check();
   await page.getByRole('button',{name:'Next question',exact:true}).filter({visible:true}).click();
  }

  await page.getByRole('button',{name:'Previous question',exact:true}).filter({visible:true}).click();assert.ok(await check.isChecked());assert.equal(await page.getByRole('textbox',{name:'Notes for The pinned document is readable',exact:true}).filter({visible:true}).inputValue(),'Controlled choice note');
  await page.getByRole('button',{name:'Save draft to Git',exact:true}).filter({visible:true}).last().click();await page.getByText(/Git draft saved and verified/).filter({visible:true}).first().waitFor();
  const saved=await page.evaluate(()=>window.fixtureCalls.filter(c=>c.operation==='reviewWrite'));

assert.equal(saved.length,1);const draft=JSON.parse(saved[0].text);

assert.equal(draft.forms[0].answers.paging_notes,'First controlled line\nSecond retained line');assert.equal(draft.forms[0].intent,'discussion');
assert.equal(draft.forms[0].answers.additional_notes,shared);assert.equal(draft.forms[0].answers.layout_observations_more_info,'Question context retained');assert.ok(!('additional_notes_more_info' in draft.forms[0].answers));
  await page.reload({waitUntil:'networkidle'});await select(page,'Form: Four-question observations',mobile);await check.waitFor();assert.ok(await check.isChecked());await page.getByRole('button',{name:'Next question',exact:true}).filter({visible:true}).click();assert.equal(await page.getByRole('textbox',{name:'What happens when you page, resize, and return?',exact:true}).filter({visible:true}).inputValue(),'First controlled line\nSecond retained line');
  await page.getByRole('button',{name:'Next question',exact:true}).filter({visible:true}).click();await page.getByRole('checkbox',{name:'Repeated compact links focus one existing card',exact:true}).filter({visible:true}).check();
  await page.getByRole('button',{name:'Next question',exact:true}).filter({visible:true}).click();
  assert.equal(await notes.count(),0,'No duplicate editor on authored additional_notes question');
  assert.equal(await page.getByRole('textbox',{name:'Test build, platform, and remaining observations',exact:true}).filter({visible:true}).inputValue(),shared);
  assert.equal(await page.getByRole('textbox').filter({visible:true}).count(),1,'Reserved notes question has no more_info editor');
  await page.getByRole('textbox',{name:'Test build, platform, and remaining observations',exact:true}).filter({visible:true}).fill('Controlled local /ui production export; viewport emulation, no actual credentials.');

  if(!mobile) await page.getByRole('button',{name:'Focus Four-question observations',exact:true}).click();

  await page.getByRole('button',{name:'Continue to submission',exact:true}).filter({visible:true}).click();await page.getByRole('button',{name:'Submit just this form…',exact:true}).filter({visible:true}).click();await page.getByRole('dialog',{name:'Confirm Git-only submission',exact:true}).filter({visible:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.fixtureCalls.filter(c=>c.operation==='reviewWrite').length),0,'Paging and confirmation never write');
  await page.screenshot({path:`${evidence}/controlled-confirm-${viewport.width}.png`});

  if(!mobile){
   assert.equal(await page.locator('.review-focus-card[open] [role="dialog"]').count(),1,'Confirmation inside focused top layer');
   await page.keyboard.press('Escape');
   await page.getByRole('dialog',{name:'Confirm Git-only submission',exact:true}).waitFor({state:'hidden'});
   assert.equal(await page.locator('.review-focus-card[open]').count(),1,'Confirmation Escape retains focus mode');
   await page.getByRole('button',{name:'Submit just this form…',exact:true}).filter({visible:true}).click();
   await page.getByRole('dialog',{name:'Confirm Git-only submission',exact:true}).waitFor();
  }

  await page.getByRole('button',{name:'Confirm Git-only submission',exact:true}).filter({visible:true}).click();await page.getByText(/Git response saved and verified/).filter({visible:true}).first().waitFor();
  const calls=await page.evaluate(()=>window.fixtureCalls);const writes=calls.filter(c=>c.operation==='reviewWrite');

assert.equal(writes.length,1);const response=JSON.parse(writes[0].text);

assert.equal(response.kind,'review-response');assert.equal(response.forms[0].intent,'discussion');assert.equal(response.forms[0].answers.layout_observations_document_more_info,'Controlled choice note');assert.ok(calls.every(c=>['connections','discover','gitRefs','gitCommit','gitTree','gitBlob','reviewWrite'].includes(c.operation)),'No dispatch operations');
  await page.reload({waitUntil:'networkidle'});await select(page,'Form: Four-question observations',mobile);
  while(await page.getByRole('button',{name:'Previous question',exact:true}).filter({visible:true}).isEnabled())await page.getByRole('button',{name:'Previous question',exact:true}).filter({visible:true}).click();
  const lockedNote=page.locator('.canonical-card').filter({visible:true}).locator('.review-choice-note').filter({has:page.locator('summary[aria-label="Notes for The pinned document is readable (note entered)"]')});

  await lockedNote.locator('summary').focus();
  await page.keyboard.press('Enter');
  assert.equal(await lockedNote.locator('textarea').isVisible(),false,'Entered locked note can collapse');
  await lockedNote.locator('summary').focus();
  await page.keyboard.press('Enter');
  assert.equal(await lockedNote.locator('textarea').inputValue(),'Controlled choice note','Keyboard reopens locked note for inspection');
  assert.ok(await lockedNote.locator('textarea').isDisabled());
  assert.ok(await check.isDisabled());assert.ok(await notes.isDisabled());assert.ok(await page.getByRole('textbox',{name:'Optional context for Which parts of the canvas layout work?',exact:true}).filter({visible:true}).isDisabled());await page.screenshot({path:`${evidence}/controlled-submitted-${viewport.width}.png`});
  assert.deepEqual(errors,[]);
  await page.goto(`${origin}${prefix}/review-canvas/?repository=owner/storage&workspace=controlled&request=controlled-request`,{waitUntil:'networkidle'});await page.getByText(/An exact review needs/).waitFor();assert.equal(await page.getByTestId('canonical-review').count(),0);
  await context.close();console.log(`PASS controlled actual /ui production export ${viewport.width}: exact document, member reader continuity, dedup preview interaction, four-question paging/notes, canonical draft bytes/reload, explicit submit/receipt/reload lock, no dispatch`);
 }

 if (!process.env.REVIEW_ADVERSE_ONLY) {
  const longLabel='Long unbroken title '+ 'AdaptiveTitle'.repeat(28);
  const changed={...request,members:request.members.map(member=>({...member,label:longLabel+' '+member.kind}))};
  const text=JSON.stringify(changed), sha=hash(`blob ${Buffer.byteLength(text)}\0${text}`);
  const data=structuredClone(initialFixture);

  data.blobs[sha]={sha,encoding:'base64',size:Buffer.byteLength(text),content:Buffer.from(text).toString('base64')};
  const entry=data.tree.find(entry=>entry.sha===version);

  entry.sha=sha;entry.size=Buffer.byteLength(text);
  const url=new URL(entryURL);

  url.searchParams.set('version',sha);
  const context=await browser.newContext({viewport:{width:1440,height:1000},...(process.env.REVIEW_VIDEO?{recordVideo:{dir:evidence,size:{width:1440,height:1000}}}:{})});

  await setup(context,data);
  const page=await context.newPage();

  await page.goto(url.href,{waitUntil:'networkidle'});
  await page.locator('.board-label strong').first().waitFor();
  await page.waitForFunction(()=>Object.keys(localStorage).some(key=>key.startsWith('alohak-review-layout:')));

  async function assertLabelsVisible(name) {
   await page.waitForTimeout(750);
   const boxes=await page.locator('.board-label').evaluateAll(nodes=>nodes.slice(0,2).map(node=>{
    const r=node.getBoundingClientRect(),clip=node.parentElement.getBoundingClientRect();
    const title=node.querySelector('strong'),t=title.getBoundingClientRect();

    return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,clip:{top:clip.top,bottom:clip.bottom,left:clip.left,right:clip.right},overflow:title.scrollWidth>title.clientWidth+1,titleHeight:t.height};
   }));

   for(const box of boxes) assert.ok(box.top>=box.clip.top && box.bottom<=box.clip.bottom && box.left>=box.clip.left && box.right<=box.clip.right && !box.overflow && box.titleHeight>30,`${name}: ${JSON.stringify(box)}`);

   await page.screenshot({path:`${evidence}/long-title-${name}.png`});
  }

  await assertLabelsVisible('initial');
  await page.setViewportSize({width:1050,height:1000});
  await assertLabelsVisible('resize');
  await controls(page);await page.getByRole('button',{name:'Reset card layout'}).click();
  await assertLabelsVisible('reset-1050');
  await page.setViewportSize({width:1440,height:1000});
  await controls(page);await page.getByRole('button',{name:'Reset card layout'}).click();
  await assertLabelsVisible('reset-1440');

  // No reload between repeated Reset/resize and actual iframe pointer use.
  // Long labels push the preview off-canvas: Excalidraw may hide its ancestor
  // even though the native modal dialog is open and the frame has loaded.
  await page.getByRole('button',{name:'Focus '+changed.members[0].label,exact:true}).click();
  await page.locator('.review-focus-card[open]').getByRole('link',{name:'Compact preview',exact:true}).click();
  const focused=page.locator('.review-focus-card[open]');
  const frame=focused.frameLocator('iframe');

  await frame.getByRole('button',{name:'Interact with preview',exact:true}).click();
  await frame.getByRole('button',{name:'Preview interacted',exact:true}).waitFor();
  await frame.getByRole('textbox',{name:'Preview input'}).fill('Retained through resize');
  await page.screenshot({path:`${evidence}/focused-preview-after-reset.png`});

  for(const width of [1050,1440]) {
   await page.setViewportSize({width,height:1000});
   await frame.getByRole('button',{name:'Preview interacted',exact:true}).click();
   assert.deepEqual(await focused.locator('iframe').boundingBox(),{x:0,y:0,width,height:1000});
   assert.equal(await frame.getByRole('textbox',{name:'Preview input'}).inputValue(),'Retained through resize');
  }

  await page.getByRole('button',{name:'Exit focus mode',exact:true}).click();
  assert.equal(await focused.count(),0);
  await controls(page);await page.getByRole('button',{name:'Reset card layout'}).click();
  await assertLabelsVisible('reset-after-preview');
  await page.getByRole('button',{name:'Focus controlled--compact',exact:true}).click();
  await frame.getByRole('button',{name:'Preview interacted',exact:true}).click();
  assert.equal(await frame.getByRole('textbox',{name:'Preview input'}).inputValue(),'Retained through resize','Reset and refocus retain the live frame');
  await page.getByRole('button',{name:'Exit focus mode',exact:true}).click();
  assert.equal(await focused.count(),0);
  console.log('PASS genuine focused-preview clicks after repeated Reset/resize, live resize and Reset/refocus without reload');

  for(const [width,zoom] of [[1440,1],[1050,.65],[1440,1.4]]) {
   await page.setViewportSize({width,height:1000});
   await page.evaluate(zoom=>{
    const key=Object.keys(localStorage).find(key=>key.startsWith('alohak-review-layout:'));
    const layout=JSON.parse(localStorage.getItem(key));

    layout.camera={scrollX:92,scrollY:180,zoom:{value:zoom}};localStorage.setItem(key,JSON.stringify(layout));
   },zoom);
   await page.reload({waitUntil:'networkidle'});
   await page.locator('.board-label strong').first().waitFor();
   const geometry=await page.locator('.board-label').first().evaluate(node=>{
    const title=node.querySelector('strong'), kicker=node.querySelector('.review-kicker');
    const t=title.getBoundingClientRect(),k=kicker.getBoundingClientRect();

    return {text:title.textContent,wrap:getComputedStyle(title).overflowWrap,clipped:title.scrollWidth>title.clientWidth+1,above:k.bottom<=t.top,height:t.height,width:t.width,kicker:kicker.textContent};
   });

   assert.equal(geometry.text,longLabel+' document');assert.equal(geometry.clipped,false);assert.equal(geometry.above,true);assert.equal(geometry.kicker,'Document');assert.ok(geometry.height>30,JSON.stringify(geometry));
   await page.screenshot({path:`${evidence}/long-title-${width}-${zoom}.png`});
  }

  await context.close();console.log('PASS actual request long unbroken titles at resized and saved canvas zoom geometries');
 }

 for (const mode of (process.env.REVIEW_ADVERSE_ONLY ? process.env.REVIEW_ADVERSE_ONLY.split(',') : ['validation','conflict','uncertain','bound','withdrawn'])) {
  const context=await browser.newContext({viewport:{width:390,height:844}});
  let targetURL=entryURL;
  let adverseFixture=initialFixture;

  if(mode==='bound'||mode==='withdrawn') {
   const changed={...request,...(mode==='bound'?{response_effect:{kind:'vk-session',workspace_id:'11111111-1111-4111-8111-111111111111',session_id:'22222222-2222-4222-8222-222222222222'}}:{status:'withdrawn'})};
   const text=JSON.stringify(changed);const sha=hash(`blob ${Buffer.byteLength(text)}\0${text}`);

   adverseFixture=structuredClone(initialFixture);adverseFixture.blobs[sha]={sha,encoding:'base64',size:Buffer.byteLength(text),content:Buffer.from(text).toString('base64')};
   const entry=adverseFixture.tree.find(entry=>entry.sha===version);

entry.sha=sha;entry.size=Buffer.byteLength(text);
   const next=new URL(entryURL);

next.searchParams.set('version',sha);targetURL=next.href;
  }

  await setup(context,adverseFixture);
  const page=await context.newPage();

await page.goto(targetURL,{waitUntil:'networkidle'});await select(page,'Form: Four-question observations',true);

  if(mode==='withdrawn') {
   await page.getByRole('button',{name:'Save draft to Git',exact:true}).filter({visible:true}).last().click();await page.getByRole('alert').filter({visible:true}).last().waitFor();assert.equal(await page.evaluate(()=>window.fixtureCalls.filter(c=>c.operation==='reviewWrite').length),0);
  } else if(mode==='validation'||mode==='bound') {
   if(mode==='bound')await page.getByRole('checkbox',{name:'The pinned document is readable',exact:true}).filter({visible:true}).check();

   await page.getByRole('button',{name:'Next question',exact:true}).filter({visible:true}).click();

   if(mode==='bound')await page.getByRole('textbox',{name:'What happens when you page, resize, and return?',exact:true}).filter({visible:true}).fill('Controlled bound response test');

   await page.getByRole('button',{name:'Next question',exact:true}).filter({visible:true}).click();await page.getByRole('button',{name:'Next question',exact:true}).filter({visible:true}).click();await page.getByRole('button',{name:'Continue to submission',exact:true}).filter({visible:true}).click();await page.getByRole('button',{name:'Submit full review…',exact:true}).filter({visible:true}).click();await page.getByRole('alert').filter({visible:true}).last().waitFor();assert.equal(await page.getByRole('dialog',{name:'Confirm Git-only submission',exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.fixtureCalls.filter(c=>c.operation==='reviewWrite').length),0);
  } else {
   await page.getByRole('checkbox',{name:'The pinned document is readable',exact:true}).filter({visible:true}).check();await page.evaluate(mode=>{window.fixtureMode=mode},mode);
   await page.getByRole('button',{name:'Save draft to Git',exact:true}).filter({visible:true}).last().click();await page.getByRole('alert').filter({visible:true}).last().waitFor();assert.ok(await page.getByRole('checkbox',{name:'The pinned document is readable',exact:true}).filter({visible:true}).isDisabled());assert.equal(await page.evaluate(()=>window.fixtureCalls.filter(c=>c.operation==='reviewWrite').length),1);
   await page.evaluate(()=>{window.fixtureMode=''});await page.getByRole('button',{name:'Reload canonical saved state…',exact:true}).filter({visible:true}).last().click();await page.getByRole('checkbox',{name:'The pinned document is readable',exact:true}).filter({visible:true}).waitFor();

   if(mode==='uncertain')assert.ok(await page.getByRole('checkbox',{name:'The pinned document is readable',exact:true}).filter({visible:true}).isChecked());
  }

  await page.screenshot({path:`${evidence}/controlled-adverse-${mode}.png`});await context.close();console.log('PASS production adverse '+mode+'; controlled Git only, no automatic retry or dispatch');
 }
}finally{await browser.close();server.close();}
