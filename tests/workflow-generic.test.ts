import {test,expect} from 'vitest';
import {genericWorkflowOperation,workflowDigest,type GenericRun} from '../src/workflow-generic';

const commit='a'.repeat(40),context={schema_version:2 as const,workspace:'fixture',workspace_ref:'ws-'+'b'.repeat(32),engagement:'test'};
const request={schemaVersion:1,requestId:'review',mode:'workflow',workflow:{repository:'owner/repo',commit,path:'review.yml'},workspace:{handle:'fixture',ref:context.workspace_ref},sources:[],inputs:{task:'Review'},policy:{capabilities:[],timeoutSeconds:60}};

test('generic browser operations preserve durable lost-ack identity, input schema, exact observations and wait semantics',async()=>{
  let record:GenericRun|undefined,posts=0,visible=false,delayed=false,observationVisible=false;

  const api=async(path:string,method='GET')=>{
    if(path.endsWith('/dispatches')){posts++;expect(record?.state).toBe('dispatching');

      throw Error('lost acknowledgement');}

    if(path.includes('check-runs'))return {check_runs:!observationVisible?[]:path.endsWith('page=1')?Array.from({length:100},()=>({name:'Unrelated'})):[{name:'Workflow observation',status:'completed',app:{slug:'github-actions'},external_id:`workflow:${record!.runId}:42`,output:{summary:JSON.stringify({runId:record!.runId,requestDigest:workflowDigest(request),executionId:'42-1',status:'completed',result:{acceptance:'exhausted'}})}}]};

    if(path.includes('/commits/'))return {sha:commit};

    if(path.includes('/contents/')){const text=path.includes('catalog.json')?'[{"path":"review.yml"}]':JSON.stringify({workflow:{id:'review-only',name:'Review'},'x-host':{capabilities:[],inputSchema:{type:'object',required:['task'],properties:{task:{type:'string'}},additionalProperties:false}}});

      return {type:'file',encoding:'base64',size:text.length,content:btoa(text)};}

    if(path.includes('/runs?')){if(delayed)await new Promise(resolve=>setTimeout(resolve,50));

      return {workflow_runs:visible?[{id:42,run_attempt:1,display_title:'Workflow review · run',head_sha:commit,head_branch:'main',event:'workflow_dispatch',actor:{id:7},created_at:record!.createdAt,status:'completed',conclusion:'success'}]:[]};}

    if(path.endsWith('/actions/runs/42'))return {id:42,run_attempt:1,display_title:'Workflow review · run',head_sha:commit,head_branch:'main',event:'workflow_dispatch',actor:{id:7},created_at:record!.createdAt,status:'completed',conclusion:'success'};

    throw Error('Unexpected API path');
  };

  const host={api,repository:'owner/repo',ref:'main',workspace:'fixture',userId:7,installationId:8,context,allowSourceEffects:false,now:()=>Date.now(),read:()=>record?structuredClone(record):undefined,save:async(r:GenericRun)=>{record=structuredClone(r);}};
  const op=(operation:string,rest={})=>({schemaVersion:1,operationId:'call',operation,...rest});

  expect((await genericWorkflowOperation(op('list'),host)).value).toMatchObject({workflows:[{id:'review-only'}]});
  const launch=await genericWorkflowOperation(op('run',{runtime:'github-actions',request}),host);

  expect(launch.value).toMatchObject({state:'uncertain'});
  expect((await genericWorkflowOperation(op('run',{runtime:'github-actions',request}),host)).value).toEqual(launch.value);expect(posts).toBe(1);
  expect(await genericWorkflowOperation(op('run',{runtime:'github-actions',request:{...request,inputs:{task:'Changed'}}}),host)).toMatchObject({ok:false,error:{code:'CONFLICT'}});
  delayed=true;visible=true;
  expect((await genericWorkflowOperation(op('wait',{runId:record!.runId,timeoutSeconds:0.005}),host)).value).toMatchObject({outcome:'timeout'});
  await new Promise(resolve=>setTimeout(resolve,70));expect(record!.state,'late observation must not persist after wait timeout').toBe('uncertain');
  delayed=false;expect((await genericWorkflowOperation(op('status',{runId:record!.runId}),host)).value).toMatchObject({state:'uncertain',evidence:{observation:'pending'}});
  observationVisible=true;expect((await genericWorkflowOperation(op('status',{runId:record!.runId}),host)).value).toMatchObject({state:'completed',evidence:{result:{acceptance:'exhausted'}}});
  expect(posts).toBe(1);
});
