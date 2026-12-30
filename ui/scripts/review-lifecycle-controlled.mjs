import { build } from '../../node_modules/esbuild/lib/main.js';
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdtemp, readFile, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';

const evidence=process.env.REVIEW_CAPTURE_DIR;

if(!evidence) throw Error('Set REVIEW_CAPTURE_DIR');

await mkdir(evidence,{recursive:true});
const temp=await mkdtemp(join(tmpdir(),'review-lifecycle-'));
const router=`import React from 'react'; export const Stack={Screen:()=>null}; export const useRouter=()=>({push:()=>window.dispatchEvent(new Event('test-blur'))}); export function useLocalSearchParams(){return {repository:'owner/storage',workspace:'controlled',request:'controlled',version:'a'.repeat(40),snapshot:'b'.repeat(40)}}; export function useFocusEffect(effect){React.useEffect(()=>{let clean;const focus=()=>{clean=effect()};const blur=()=>{clean?.();clean=undefined};window.addEventListener('test-focus',focus);window.addEventListener('test-blur',blur);focus();return()=>{blur();window.removeEventListener('test-focus',focus);window.removeEventListener('test-blur',blur)}},[effect])};export const Link=({children})=><button onClick={()=>window.dispatchEvent(new Event('test-blur'))}>{children}</button>;`;
const exact=`export function parseReviewLocation(){return {repository:'owner/storage',workspace:'controlled',request:'controlled',version:'a'.repeat(40),snapshot:'b'.repeat(40)}} export function resolveReviewConnection(){return {id:'fixture'}};export function reviewAppLink(){return 'alohak-v3://review-canvas'}; export async function openExactReview(){if(window.deferRead) await new Promise(resolve=>window.releaseRead=resolve); return {reviewer:'github:1',pin:{version:'a'.repeat(40)},request:{title:'Controlled exact review',status:'published',members:[{id:'doc',label:'Pinned document',kind:'document',target:{resource:'doc.md'}},{id:'form',label:'Pinned form',kind:'form',dsl:{resource:'form.json'}}]},readMember:async()=> '# Controlled document\\n\\n[External safe link](https://example.org/controlled)\\n\\n[Unsafe operation](alohak-v3://remove)\\n\\n'+Array.from({length:55},(_,n)=>'## Section '+n+'\\n\\nReader continuity test.').join('\\n\\n')};}`;
const access=`export async function reviewSend(){return [{id:'fixture',name:'Controlled'}]}`;
const drawer=`import React from 'react';export function DrawerLayout({open,drawerContent,children}){return <><div style={{display:open?'none':'block'}}>{children}</div><div style={{position:'fixed',inset:0,display:open?'flex':'none',background:'#161d2a'}}>{drawerContent}</div></>}`;

const workspace=`import React from 'react';export function ReviewWorkspace(){return <div>Authorized workspace mounted</div>}`;

for(const [name,body] of Object.entries({router,exact,access,drawer,workspace})) await writeFile(join(temp,name+'.tsx'),body);
await build({stdin:{contents:`import React from 'react'; import {createRoot} from 'react-dom/client'; import ReviewCanvas from ${JSON.stringify(resolve('src/app/review-canvas.tsx'))};createRoot(document.getElementById('root')).render(<ReviewCanvas/>);`,loader:'tsx',resolveDir:resolve('.')},outfile:join(temp,'bundle.js'),bundle:true,jsx:'automatic',define:{'process.env.NODE_ENV':'"test"',__DEV__:'true'},alias:{'react-native':resolve('node_modules/react-native-web'),react:resolve('node_modules/react'),'react-dom':resolve('node_modules/react-dom')},plugins:[{name:'controlled',setup(build){for(const [filter,name] of [[/^expo-router$/,'router'],[/reviews\/exact-review$/,'exact'],[/reviews\/access$/,'access'],[/components\/drawer-layout$/,'drawer'],[/reviews\/review-workspace$/,'workspace']])build.onResolve({filter},()=>({path:join(temp,name+'.tsx')}));}}]});
const server=createServer(async(req,res)=>{res.setHeader('content-type',req.url==='/bundle.js'?'text/javascript':'text/html');res.end(req.url==='/bundle.js'?await readFile(join(temp,'bundle.js')):'<div id="root" style="height:100vh;display:flex"></div><script src="/bundle.js"></script>')});

await new Promise(done=>server.listen(0,'127.0.0.1',done));
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome'});

try {
 const context=await browser.newContext({viewport:{width:390,height:844},recordVideo:{dir:evidence}});
 const page=await context.newPage();

 await page.goto(`http://127.0.0.1:${server.address().port}`);
 await page.getByText('Authorized workspace mounted',{exact:true}).waitFor();
 await page.evaluate(()=>{window.deferRead=true;window.dispatchEvent(new Event('test-blur'));window.dispatchEvent(new Event('test-focus'))});
 await page.waitForFunction(()=>typeof window.releaseRead==='function');
 await page.evaluate(()=>window.dispatchEvent(new Event('test-blur')));
 await page.evaluate(()=>window.releaseRead());
 await page.waitForTimeout(150);
 assert.equal(await page.getByText('Authorized workspace mounted',{exact:true}).count(),0);
 await page.screenshot({path:join(evidence,'controlled-production-blur-cancelled.png')});
 await page.evaluate(()=>{window.deferRead=false;window.dispatchEvent(new Event('test-focus'))});
 await page.getByText('Authorized workspace mounted',{exact:true}).waitFor();
 await context.close();
 console.log('PASS final production ReviewCanvas retained-stack focus generation: delayed exact read after blur cannot mount authorized workspace; return retries exact setup. Router/transport/workspace controlled boundaries, not installed native proof.');
} finally { await browser.close();server.close(); }
