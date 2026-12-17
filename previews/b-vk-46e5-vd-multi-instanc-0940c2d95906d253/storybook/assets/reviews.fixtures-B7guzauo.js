import{k as j,f as N}from"./host-DtWKEBtF.js";import{j as w}from"./jsx-runtime-u17CrQMm.js";import{r as h}from"./Reviews.copy-YOgDhKIq.js";function C(e,r,t,s="rendered-markdown"){const o=t.kind==="document"?t.target:t.dsl;return{elementId:`review:${r.request.request_id}:${t.id}`,label:t.label,uiPath:["Reviews",r.request.title,t.label],featureId:"reviews.member",representation:s,resource:{kind:"document",id:`${o.version}:${o.resource}`,repository:e.repository,workspace:e.workspace,path:o.resource,revision:o.version}}}function W(e,r,t){return t.map(s=>{const o=r.request.members.find(a=>a.id===s.member_id);if(!o)throw new Error("Saved comment refers to another review request.");return{id:s.id,version:s.version??1,kind:s.kind??"content-comment",comment:s.text,context:{target:C(e,r,o,s.selection?.representation),selection:s.selection??null,capturedAt:s.captured_at??"",appBuild:s.app_build??""}}})}function B(e,r,t){return t.map(s=>{const o=r.request.members.find(c=>C(e,r,c).elementId===s.context.target.elementId);if(!o)throw new Error("Comment belongs to another review request.");const{pageUrl:a,...l}=s.context;return{id:s.id,version:s.version,member_id:o.id,text:s.comment,kind:s.kind,selection:l.selection?{...l.selection,ranges:l.selection.ranges?.map(c=>({...c}))}:null,captured_at:l.capturedAt,app_build:l.appBuild}})}function A(e,r){return r.filter(t=>t.value.kind==="review-response"&&t.value.request.id===e.request.request_id&&t.value.request.version===e.pin.version)}function T(e,r,t){if(e.request.status!=="published")return e.request.status==="draft"?"Draft":"Withdrawn";const s=A(e,r).filter(a=>!t||a.value.reviewer===t),o=e.request.members.filter(a=>a.kind==="form");return s.length&&o.every(a=>s.some(l=>l.value.forms.some(c=>c.member_id===a.id)))?"Responded":s.length?"Partially responded":r.some(a=>a.value.kind==="review-draft"&&(!t||a.value.reviewer===t)&&a.value.request.id===e.request.request_id&&a.value.request.version===e.pin.version)?"In review":"Needs response"}function P(e,r){return r.artifacts.find(t=>t.value.kind==="review-queue-state"&&t.value.request.id===e.request.request_id&&t.value.reviewer===r.reviewer)}function D(e,r){const t=P(e,r);return t?.value.kind==="review-queue-state"&&t.value.category==="dismissed"?"dismissed":e.request.status==="withdrawn"||T(e,r.artifacts,r.reviewer)==="Responded"?"completed":e.request.status==="draft"?"draft":"active"}function K(e,r,t){return t==="all"||D(e,r)===t}async function M(e,r,t,s,o){const a={kind:"review-queue-state",schema_version:1,transport:"workspace-resources",id:`queue-${crypto.randomUUID()}`,request:{id:s.request.request_id,version:s.pin.version,snapshot:s.pin.snapshot},reviewer:t.reviewer,category:o,forms:[],comments:[],progress:[]},l=P(s,t),c=await e.save(r,a,l?.pin.version??null);if(c.resource!==j(a)||c.reviewer!==t.reviewer)throw new Error("Saved review category receipt does not match this request and reviewer. Refresh the queue.");return{value:a,pin:{resource:c.resource,version_kind:"git-blob",version:c.version,snapshot:c.snapshot}}}function V(e,r){return{...e,artifacts:[...e.artifacts.filter(t=>t.pin.resource!==r.pin.resource),r]}}function G(e,r){const t=new URLSearchParams({connection:e.connectionId,repository:e.repository,workspace:e.workspace});return r&&(t.set("version",r.pin.version),t.set("snapshot",r.pin.snapshot)),`#/reviews${r?`/${r.request.request_id}`:""}?${t}`}function U({value:e,onChange:r}){return w.jsxs("label",{children:[h.queueFilter.text,w.jsxs("select",{"aria-label":h.queueFilter.text,value:e,onChange:t=>r(t.target.value),children:[w.jsx("option",{value:"active",children:h.queueActive.text}),w.jsx("option",{value:"dismissed",children:h.queueDismissed.text}),w.jsx("option",{value:"completed",children:h.queueCompleted.text}),w.jsx("option",{value:"all",children:h.queueAll.text})]})]})}U.__docgenInfo={description:"",methods:[],displayName:"ReviewQueueFilterView",props:{value:{required:!0,tsType:{name:"union",raw:"'active' | 'dismissed' | 'completed' | 'all'",elements:[{name:"literal",value:"'active'"},{name:"literal",value:"'dismissed'"},{name:"literal",value:"'completed'"},{name:"literal",value:"'all'"}]},description:""}}};const _={connectionId:"a6075abf-226e-4c88-977c-e11404e59f32",installationId:1,repository:"example/storage",workspace:"reader-workspace"},v=(e,r)=>({resource:e,version_kind:"git-blob",version:r.repeat(40),snapshot:"1".repeat(40)}),q=v("threads/task-reader/plan.md","a"),k=v("threads/task-reader/plan.md","b"),I=v("forms/reader.json","c"),E=v("forms/review.json","d"),X=`# Reader plan

The full target document is pinned to this packet.

## Changes

Remote drafts survive reopening.
`,F=`# Reader plan

The baseline had browser-only drafts.
`,S=(e,r)=>JSON.stringify({format:"standard",id:e,task_id:"task-reader",title:r,goal:"Choose the next steps for this implementation.",questions:[{id:"decision",type:"choices",title:"Next steps",description:"The author suggests selecting one option. You can choose multiple.",choices:[{id:"keep",label:"Keep this approach",description:"Continue with the implementation shown in the pinned document.",is_recommended_reason:"Preserves the reviewed scope.",prosAndCons:{pros:["Retains the verified behavior"],cons:["Defers broader improvements"]}},{id:"revise",label:"Revise this approach",description:"Use your notes to describe the changes you want."}],choiceGroups:[{id:"suggested-choice",title:"Single select question",mode:e==="reader_decisions"?"exactlyOne":"atMostOne",choiceIds:["keep","revise"]}]},{id:"additional_notes",type:"textarea",title:"Additional notes"}]}),J=new Map([[q.version,X],[k.version,F],[I.version,S("reader_decisions","Reader decisions")],[E.version,S("review_feedback","Review experience feedback")]]),Y={path:"threads/task-reader/plan.md",before:`# Reader plan

Keep **local drafts** in this [workspace][guide].

## Next steps

- Save in the browser
- Reopen this tab

| Storage | Lifetime |
| --- | --- |
| Local | One tab |

> This warning was removed.

\`\`\`ts
const storage = "local";
\`\`\`

\`\`\`mermaid
flowchart LR
  Draft --> Review
\`\`\`

[guide]: https://example.com/guide
`,after:`# Reader plan

Keep **remote drafts** in this [workspace][guide].

## Next steps

- Save remotely
- Reopen any tab

| Storage | Lifetime |
| --- | --- |
| Remote | Persistent |

\`\`\`ts
const storage = "remote";
\`\`\`

## Added section

Read the *updated* guidance. [Unsafe](javascript:alert(1))

<script>window.markdownDiffInjected = true<\/script>

\`\`\`mermaid
flowchart LR
  Draft --> Review
\`\`\`

[guide]: https://example.com/guide
`};function z({remote:e=!1,remoteScope:r,missingBaseline:t=!1,comparison:s,process:o=!1,picker:a=!1,deferConnection:l=!1}={}){let c={artifacts:[],revision:1,missingBaseline:t};const m=async(i,n="state",d)=>{if(!e)return c;const u=await fetch("/__review-fixture",{headers:{"X-Review-Operation":n,...r?{"X-Review-Scope":r}:{},...d?{"X-Review-Request":d}:{},...i?{"X-Review-Resource":JSON.stringify(i)}:{}}});if(!u.ok)throw new Error(`HTTP ${u.status}: ${await u.text()}`);return u.json()},O=async i=>{if(!e){c=i;return}const n=await fetch("/__review-fixture",{method:"POST",headers:r?{"X-Review-Scope":r}:{},body:JSON.stringify(i)});if(!n.ok)throw new Error(`HTTP ${n.status}: ${await n.text()}`)};function g(i,n){const d={kind:"review-request",schema_version:1,request_id:i,revision_id:`revision-${n}`,workspace:_.workspace,bead_id:"task-reader",related_beads:[],thread:"threads/task-reader",title:i==="reader-01"?"Reader follow-up":"Independent reader review",purpose:"Review the pinned reader plan and two forms.",question:n===1?"What should we do next?":"Updated question: which changes should we make?",status:"published",change_kind:"implemented",members:[{id:"plan",kind:"document",label:"Reader plan",target:{...q,resource:s?.path??q.resource},baseline:{...k,resource:s?.path??k.resource}},{id:"reader",kind:"form",label:"Reader decisions",bead_id:"task-reader",form_id:"reader_decisions",dsl:I},{id:"experience",kind:"form",label:"Review experience",bead_id:"task-reader",form_id:"review_feedback",dsl:E}]};return o&&(d.process={kind:"qrspi",id:"hosted-pilot",workspace_ref:"nugs://workspace/reader-workspace",thread_id:d.thread,config:v("threads/task-reader/config.md","9")}),{request:d,pin:{resource:`review-requests/${i}/request.json`,version_kind:"git-blob",version:(n===1?"e":"f").repeat(40),snapshot:"1".repeat(40)}}}const y=async(i,n)=>{if(n.resource.endsWith("/config.md"))return`---
pipeline: full
route: [goals, questions, research, design, plan, implement]
---
`;if((await m(n)).missingBaseline&&n.version===k.version)throw new Error("Historical baseline is unavailable.");if(s&&n.version===q.version)return s.after;if(s&&n.version===k.version)return s.before;const d=J.get(n.version);if(d===void 0)throw new Error("Pinned resource unavailable.");return d};return{contractVersion:1,modules:{documents:{version:1,connect:async()=>(l&&await fetch("/__review-connect-fixture"),[{id:_.connectionId,name:"Fixture reviewer",installationId:1,account:"example"},...a?[{id:"b6075abf-226e-4c88-977c-e11404e59f32",name:"Second reviewer",installationId:2,account:"second"}]:[]]),repositories:async i=>a?(await fetch("/__review-picker-fixture",{headers:{"X-Picker-Operation":"repositories","X-Picker-Connection":i}})).json():[{fullName:_.repository,private:!0}],discover:async i=>a?(await fetch("/__review-picker-fixture",{headers:{"X-Picker-Operation":"workspaces","X-Picker-Connection":i.connectionId,"X-Picker-Repository":i.repository}})).json():[{id:_.workspace,hasDocuments:!0}],open:async()=>{throw new Error("Use review fixture transport.")},read:async()=>"",dispose(){}},reviews:{async list(i,n){const d=await m(void 0,"list",n),u=[g("reader-01",d.revision),g("reader-02",1)];if(d.nextCheckpoint){const f=g("reader-03",1);f.request.previous_request="reader-01",f.request.title="Next Goals checkpoint",u.push(f)}return{requests:u.filter(f=>!n||f.request.request_id===n),artifacts:d.artifacts,reviewer:"github:1",acknowledgements:[]}},async progress(){const i=await m(void 0,"progress");if(i.workflowError)throw Error("Actions unavailable");return i.workflow??{state:"unknown",checked_at:new Date().toISOString(),message:"Fixture workflow progress unavailable."}},async open(i,n){return await m(void 0,"open",n.resource.split("/")[1]),g(n.resource.split("/")[1],n.version==="f".repeat(40)?2:1)},read:y,async current(i,n){return n.endsWith("/config.md")?{pin:v(n,"9"),text:`---
pipeline: full
route: [goals, questions, research, design, plan, implement]
---
`}:{pin:v(n,"8"),text:`---
status: draft
phase: design
---
`}},async save(i,n,d){const u=await m();if(u.failSecond&&n.kind==="review-response"&&n.forms.some(p=>p.member_id==="experience"))throw new Error("Second form transport unavailable. Your first form receipt is retained.");const f=g(n.request.id,n.request.version==="f".repeat(40)?2:1).request;await N(f,n,p=>y(i,p));const x=j(n),b=u.artifacts.find(p=>p.pin.resource===x);if(b&&JSON.stringify(b.value)===JSON.stringify(n))return{...b.pin,reviewer:n.reviewer,...o?{dispatch:{state:"dispatched",message:"Dispatch accepted; start unknown."}}:{}};if((b?.pin.version??null)!==d)throw new Error("Review save conflict. Reload the remote draft.");const $=[...new Uint8Array(await crypto.subtle.digest("SHA-1",new TextEncoder().encode(JSON.stringify(n))))].map(p=>p.toString(16).padStart(2,"0")).join(""),R={value:n,pin:{resource:x,version_kind:"git-blob",version:$,snapshot:"2".repeat(40)}};return await O({...u,artifacts:[...u.artifacts.filter(p=>p.pin.resource!==x),R]}),{...R.pin,reviewer:n.reviewer,...o&&n.kind==="review-response"?{dispatch:u.workflow?.dispatch??{state:"failed",message:"Missing installed-source Actions write route. Response is saved."}}:{}}}}}}}export{U as R,T as a,D as b,z as c,G as d,Y as e,W as f,A as g,B as h,C as i,K as m,_ as r,M as s,V as w};
