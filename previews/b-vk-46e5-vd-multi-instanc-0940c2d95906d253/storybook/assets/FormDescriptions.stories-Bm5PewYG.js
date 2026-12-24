import{j as t}from"./jsx-runtime-u17CrQMm.js";import{r as o}from"./iframe-CtUiUiKs.js";import{R as n}from"./reviews-D35M7FkF.js";import"./preload-helper-PPVm8Dsz.js";import"./AttachableContext-DU1PgKu5.js";import"./index-CvyfZhvK.js";import"./index-erR_yoZX.js";import"./Presentation-Cztiy5TV.js";import"./choices-Cn-nCkcT.js";import"./form-Cb7O3DdU.js";import"./markdown-s4e2zeIi.js";import"./Reviews.copy-YOgDhKIq.js";const i=e=>`${e} description with \`inline code\`.

\`\`\`ts
function example() {
    return "${e}";
}
// ${"long-code-".repeat(16)}
\`\`\`

[Safe link](https://example.com) <script>window.descriptionInjected = true<\/script><img src=x onerror="window.descriptionInjected = true">[Unsafe link](javascript:alert(1))`,r={format:"standard",version:1,id:"code-descriptions",title:"Controlled test data",description:i("Form"),questions:[{id:"decision",type:"choices",title:"Choose an option",description:i("Question"),required:!0,choices:[{id:"keep",label:"Keep existing behavior",description:i("Choice")}]}]};function l(){const[e,a]=o.useState({member_id:"test",bead_id:"test",form_id:r.id,dsl:{resource:"test.json",version_kind:"git-blob",version:"a".repeat(40),snapshot:"b".repeat(40)},answers:{},intent:"discussion"}),[s,p]=o.useState("");return t.jsxs("main",{children:[t.jsx(n,{form:r,answer:e,busy:!1,submitted:!!s,onAnswer:(c,d)=>a(m=>({...m,answers:c,intent:d})),onSubmit:()=>p(JSON.stringify({answers:e.answers,intent:e.intent}))}),t.jsx("output",{"aria-label":"Submitted payload",children:s})]})}const y={title:"Web app/Form descriptions",component:n,parameters:{layout:"fullscreen"}},C={render:()=>t.jsx(l,{})},F=["CodeBlocks"];export{C as CodeBlocks,F as __namedExportsOrder,y as default};
