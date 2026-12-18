// Explicit Playwright network replacement of extension-runtime.js, never shipped
// as a production fallback. Data survives reload in this test browser only.
export const controlledRuntime = `
const key = 'controlled-chat-history';
let records = JSON.parse(localStorage.getItem(key) || '{}');
const listeners = new Map();
function handle(id) {
 const state = records[id];
 const emit = () => { localStorage.setItem(key, JSON.stringify(records)); for (const fn of listeners.get(id) || []) fn(); };
 return { snapshot: () => state, subscribe: fn => { const set = listeners.get(id) || new Set(); listeners.set(id, set); set.add(fn); return () => set.delete(fn); },
 send: async text => { const params = new URLSearchParams(location.search); if (!state.workspace || state.workspace.repository !== params.get('repository') || state.workspace.workspace !== params.get('workspace')) throw Error('Controlled workspace mismatch'); if (state.phase !== 'idle' && text !== undefined) throw Error('Continue required'); state.busy = true; state.phase = 'pending'; state.messages.push({role:'user',content:text}); emit(); await new Promise(r => setTimeout(r, 1500)); state.messages.push({role:'assistant',content:'Controlled response: '+text}); state.busy = false; state.phase = 'idle'; state.reference = 'ref-'+id; emit(); }, stop: () => {}, retrySave: async () => {} };
}
window.piWebExtension = { protocolVersion:2,
 connections: async () => ({inference:[{id:'test-i',revision:'1',name:'Controlled inference',model:'test-model'}], storage:[{id:'test-s',revision:'1',name:'Controlled storage',allowRead:true,allowUpload:true}]}),
  storageId: () => 'controlled-account',
 workspaces: async () => { await new Promise(r => setTimeout(r, 100)); if (globalThis.__workspaceDiscoveryError) throw Error('Controlled workspace discovery unavailable'); return { workspaces:[{repository:'owner/repo',workspace:'main'},{repository:'another-long-owner/workspace-storage',workspace:'second-workspace-with-a-long-readable-name'}] }; },
 list: async () => { await new Promise(r => setTimeout(r, 2500)); return { chats:Object.values(records).filter(s => s.reference).map(s => ({sessionId:s.sessionId,reference:s.reference,label:s.title,updatedAt:'',messageCount:s.messages.length,workspace:s.workspace})) }; },
 create: (_i,_s,workspace) => { const id = 'chat-'+(Object.keys(records).length+1); records[id] = {sessionId:id,reference:'',title:'Chat '+(Object.keys(records).length+1),messages:[],busy:false,dirty:false,phase:'idle',workspace}; localStorage.setItem(key,JSON.stringify(records)); return handle(id); },
 restore: async (_i,_s,id) => { await new Promise(r => setTimeout(r, 1000)); if (!records[id]) throw Error('Chat missing'); return handle(id); }
};
`;
