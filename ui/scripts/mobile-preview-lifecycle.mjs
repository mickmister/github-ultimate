// Executes the actual native component with controlled React Native/WebView
// boundaries in Chromium. Captures are HTML surrogates, NOT device screenshots.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { chromium } from '@playwright/test';

const require = createRequire(new URL('../../package.json', import.meta.url));
const { build } = require('esbuild');
const evidence = process.env.EDITCOPY_EVIDENCE;

await mkdir(evidence, { recursive: true });
const nativeMock = `import React from 'react';
const node = tag => ({children, style, accessibilityLabel, accessibilityRole, onPress, onRequestClose, disabled}) => React.createElement(tag, {style: {...(Array.isArray(style)?Object.assign({},...style):style), ...(tag === 'button' ? {color:'#edf2fc',background:'#25334b',border:'1px solid #536781',font:'16px system-ui'} : {})}, 'aria-label':accessibilityLabel, role:accessibilityRole, onClick:onPress, disabled}, children);
export const View=node('div'), Text=node('span'), Pressable=node('button');
export const Modal=({children,onRequestClose})=>{window.modalBack=onRequestClose;return React.createElement('section',{'aria-label':'Controlled native modal',style:{display:'flex',flexDirection:'column',minHeight:'90vh'}},children)};
export const AppState={addEventListener:(_,fn)=>{window.background=fn;return {remove:()=>{window.background=undefined}}}};
export const BackHandler={addEventListener:(_,fn)=>{window.hardwareBack=fn;return {remove:()=>{window.hardwareBack=undefined}}}};`;
const webMock = `import React from 'react';
export const WebView=React.forwardRef((props,ref)=>{window.webProps=props;React.useImperativeHandle(ref,()=>({injectJavaScript:s=>window.injected.push(s),stopLoading:()=>window.stopped++}),[]);return React.createElement('div',{'aria-label':'Controlled WebView boundary',style:{height:350,background:'#edf2fa',color:'#182033',padding:20}},'Native WebView boundary mock — real HTML payload tested separately')});`;
const output = await build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import {MobilePreview} from './src/reviews/mobile-preview.native.tsx'; window.injected=[];window.stopped=0; function App(){const [open,setOpen]=React.useState(true);window.reopen=()=>setOpen(true);return <><input aria-label="Retained board state" defaultValue="Board notes remain local"/>{open&&<MobilePreview id="fixture" url="https://preview.invalid/exact?variant=1" onClose={()=>setOpen(false)}/>}</>};createRoot(document.getElementById('root')).render(<App/>);`, resolveDir: new URL('..', import.meta.url).pathname, loader: 'tsx' }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', plugins: [{ name: 'native-boundaries', setup(b) {
  b.onResolve({ filter: /^(react-native|react-native-webview|expo-crypto)$/ }, args => ({ path: args.path, namespace: 'mock' }));
  b.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: args.path === 'react-native' ? nativeMock : args.path === 'react-native-webview' ? webMock : 'export const randomUUID=()=>crypto.randomUUID();', loader: 'js', resolveDir: new URL('..', import.meta.url).pathname }));
} }] });

await writeFile(`${evidence}/controlled-component.js`, output.outputFiles[0].contents);
const server = createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/app.js'?'text/javascript':'text/html');res.end(req.url==='/app.js'?output.outputFiles[0].contents:'<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;background:#161b26;font:16px system-ui;color:#edf2fc}button{display:block;width:100%}span{display:block}input{width:95%;padding:8px}</style><div id="root"></div><script src="/app.js"></script>');});

await new Promise(done=>server.listen(0,'127.0.0.1',done));
const browser = await chromium.launch({headless:true,args:['--no-sandbox']});
const context = await browser.newContext({viewport:{width:390,height:844},recordVideo:{dir:evidence,size:{width:390,height:844}}});
const page = await context.newPage();
const errors=[];

page.on('pageerror',e=>{errors.push(e.message);console.error('BROWSER ERROR',e.message)});
const url='https://preview.invalid/exact?variant=1';

const load = async () => {
  await page.getByRole('button',{name:'I consent — load this exact preview'}).click();
  await page.evaluate(url=>{window.webProps.onLoadStart({nativeEvent:{url}});window.webProps.onLoad({nativeEvent:{url}})},url);
  await page.evaluate(url=>{
    const source=window.injected.at(-1),session=JSON.parse(source.match(/owner.session !== ("[^"]+")/)[1]),request=JSON.parse(source.match(/request: ("[^"]+")/)[1]);

    window.lastMessage=JSON.stringify({type:'editcopy-document',session,request,document:crypto.randomUUID()});
    window.webProps.onMessage({nativeEvent:{url,data:window.lastMessage}});
  },url);
  await page.getByRole('button',{name:'Activate local text editor',exact:true}).waitFor();
};

try{
 await page.goto(`http://127.0.0.1:${server.address().port}`);
 await page.getByRole('button',{name:'I consent — load this exact preview'}).waitFor();
 assert.equal(await page.evaluate(()=>!!window.webProps),false,'no load before consent');
 await page.screenshot({path:`${evidence}/01-native-consent-controlled.png`});
 await page.getByRole('textbox',{name:'Retained board state'}).fill('Unsaved board state retained');
 await load();
 await page.getByRole('button',{name:'Activate local text editor',exact:true}).click();
 assert.match(await page.evaluate(()=>window.injected.at(-1)),/Adapted from coreyrab/);
 const props = await page.evaluate(()=>({source:window.webProps.source,incognito:window.webProps.incognito,cookies:window.webProps.sharedCookiesEnabled,file:window.webProps.allowFileAccess,whitelist:window.webProps.originWhitelist,bridge:window.webProps.useExpoModulesBridge}));

 assert.deepEqual(props,{source:{uri:url},incognito:true,cookies:false,file:false,whitelist:['*'],bridge:undefined});
 await page.screenshot({path:`${evidence}/02-native-activated-controlled.png`});
 // A reload disables activation until a fresh probe, rejecting old messages.
 await page.evaluate(url=>{window.old=window.lastMessage;window.webProps.onLoadStart({nativeEvent:{url}});window.webProps.onMessage({nativeEvent:{url,data:window.old}})},url);
 assert.equal(await page.getByRole('button',{name:'Loading exact document…'}).isDisabled(),true);
 await page.evaluate(url=>window.webProps.onLoad({nativeEvent:{url}}),url);
 await page.evaluate(url=>window.webProps.onMessage({nativeEvent:{url,data:window.old}}),url);
 assert.equal(await page.getByRole('button',{name:'Loading exact document…'}).isDisabled(),true);
 assert.equal(await page.evaluate(()=>window.webProps.onShouldStartLoadWithRequest({url:'alohak-v3://review-canvas',isTopFrame:true})),false);
 await page.getByRole('alert').waitFor();
 await page.screenshot({path:`${evidence}/03-native-navigation-blocked-controlled.png`});
 await page.getByRole('button',{name:'Back to board / revoke'}).click();
 assert.equal(await page.getByRole('textbox',{name:'Retained board state'}).inputValue(),'Unsaved board state retained');
 await page.evaluate(()=>window.reopen());await load();
 await page.evaluate(()=>window.background('background'));
 await page.getByRole('alert').waitFor();
 await page.getByRole('button',{name:'Back to board / revoke'}).click();
 await page.evaluate(()=>window.reopen());await load();
 assert.equal(await page.evaluate(()=>window.hardwareBack()),true);
 await page.getByRole('button',{name:'Back to board / revoke'}).waitFor({state:'detached'});
 assert.equal(await page.evaluate(()=>window.hardwareBack),undefined);
 assert.equal(await page.getByRole('textbox',{name:'Retained board state'}).inputValue(),'Unsaved board state retained');
 assert.ok(await page.evaluate(()=>window.stopped)>0);
 assert.deepEqual(errors,[]);
 console.log('PASS actual native component with controlled boundaries: consent/no prior load, source/no credentials, activation, reload/stale message, unsafe app URL block, background revoke, hardware Back, cleanup, retained board sibling state. Captures are HTML surrogates, not native device evidence.');
}finally{await page.screenshot({path:`${evidence}/last-state.png`});await context.close();await browser.close();server.close();}
