import {z} from 'zod';
import {parse} from 'yaml';
import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';

const sha=z.string().regex(/^[a-f0-9]{40}$/),repository=z.string().regex(/^[\w.-]+\/[\w.-]+$/),resource=z.string().regex(/^[\w./-]+$/).refine(v=>!v.startsWith('/') && v.split('/').every(p=>p && p!=='.' && p!=='..'));

export const pinnedWorkflow=z.object({repository,commit:sha,path:resource}).strict();
export const pinnedWorkflowRequest=z.object({schemaVersion:z.literal(1),requestId:z.string().regex(/^[a-z0-9][a-z0-9-]{0,159}$/),mode:z.literal('workflow'),workflow:pinnedWorkflow,
  inputs:z.record(z.string(),z.unknown()),workspace:z.object({handle:z.string().min(1).max(160),ref:z.string().min(1).max(200)}).strict(),
  sources:z.array(z.object({repository,commit:sha,member:z.string().min(1)}).strict()).max(16),
  policy:z.object({capabilities:z.array(z.enum(['pi-native','pi-text','execute-tests'])).max(3),timeoutSeconds:z.number().int().min(1).max(21600)}).strict()}).strict();
const base={schemaVersion:z.literal(1),operationId:z.string().min(1).max(4096)},runId=z.string().regex(/^[a-f0-9]{64}$/);

export const genericOperation=z.union([
  z.object({...base,operation:z.literal('list')}).strict(),
  z.object({...base,operation:z.literal('describe'),workflow:pinnedWorkflow}).strict(),
  z.object({...base,operation:z.literal('describe'),name:z.enum(['list','describe','validate','run','task','status','inspect','evidence','wait','cancel'])}).strict(),
  z.object({...base,operation:z.literal('validate'),request:pinnedWorkflowRequest}).strict(),
  z.object({...base,operation:z.literal('run'),runtime:z.literal('github-actions'),request:pinnedWorkflowRequest}).strict(),
  z.object({...base,operation:z.enum(['status','inspect','evidence','cancel']),runId}).strict(),
  z.object({...base,operation:z.literal('wait'),runId,timeoutSeconds:z.number().min(0).max(86400)}).strict(),
]);
export const workspaceSeed=z.object({schema_version:z.literal(2),workspace:z.string(),workspace_ref:z.string().regex(/^ws-[a-f0-9]{32}$/),engagement:z.string().min(1).max(200)}).strict();
export type GenericRun={schemaVersion:1;runId:string;requestId:string;requestDigest:string;runtime:'github-actions';request:z.infer<typeof pinnedWorkflowRequest>;state:string;createdAt:string;updatedAt:string;provider?:{id:string;url?:string;status?:string;conclusion?:string|null};evidence?:any;cancellationRequested?:boolean;methodologyAcceptance:null};
type API=(path:string,method?:string,body?:unknown)=>Promise<any>;
export const genericWorkflowFile='workflow-process.yml';

export function canonicalWorkflow(value:unknown):string {
  if(Array.isArray(value))return '['+value.map(canonicalWorkflow).join(',')+']';

  if(value && typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonicalWorkflow((value as any)[k])).join(',')+'}';

  return JSON.stringify(value);
}

export const workflowDigest=(value:unknown)=>bytesToHex(sha256(new TextEncoder().encode(canonicalWorkflow(value))));

export async function genericCatalog(api:API,repo:string,ref:string,commit?:string) {
  const pin=commit ?? sha.parse((await api(`/repos/${repo}/commits/${encodeURIComponent(ref)}`)).sha);

  const read=async(path:string)=>{
    resource.parse(path);const value=await api(`/repos/${repo}/contents/${path}?ref=${pin}`);

    if(value.type!=='file' || value.encoding!=='base64' || value.size>128000)throw Error('Invalid pinned workflow resource');

    const binary=atob(value.content.replace(/\s/g,''));

    return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(binary,c=>c.charCodeAt(0)));
  };

  const entries=z.array(z.object({path:resource}).strict()).max(32).parse(JSON.parse(await read('.github/agent-workflows/catalog.json')));

  return Promise.all(entries.map(async(entry)=>{const graph=parse(await read(entry.path),{maxAliasCount:0});

    if(!graph['x-host']?.inputSchema)throw Error('Workflow has no supported hosted binding');

    return {id:graph.workflow.id,name:graph.workflow.name,workflow:{repository:repo,commit:pin,path:entry.path},inputSchema:graph['x-host'].inputSchema,capabilities:graph['x-host'].capabilities,tool:graph['x-host'].tool,runtimes:['github-actions']};}));
}

export type GenericHost={api:API;repository:string;ref:string;workspace:string;userId:number;installationId:number;context?:z.infer<typeof workspaceSeed>;allowSourceEffects:boolean;read(id:string):GenericRun|undefined;records?:()=>GenericRun[];save(record:GenericRun):Promise<void>;now():number};

export async function genericWorkflowOperation(raw:unknown,host:GenericHost):Promise<Record<string,any>> {
  const parsed=genericOperation.safeParse(raw);

  if(!parsed.success)return {schemaVersion:1,operationId:null,operation:null,methodologyAcceptance:null,ok:false,error:{code:'INVALID',message:'Invalid operation envelope'}};

  try {return await executeGenericWorkflow(parsed.data,host);}
  catch(error) {const conflict=error instanceof Error && error.message.startsWith('Request ID conflict');

    return {schemaVersion:1,operationId:parsed.data.operationId,operation:parsed.data.operation,methodologyAcceptance:null,ok:false,error:{code:conflict?'CONFLICT':'FAILED',message:conflict?'Request ID conflict; not replayed':'Operation failed; inspect retained host evidence before retrying'}};}
}

async function executeGenericWorkflow(raw:unknown,host:GenericHost) {
  const operation=genericOperation.parse(raw),api=host.api;
  const result=(value:unknown)=>({schemaVersion:1,operationId:operation.operationId,operation:operation.operation,methodologyAcceptance:null,ok:true,value});
  const catalog=(commit?:string)=>genericCatalog(api,host.repository,host.ref,commit);

  const validate=async(request:z.infer<typeof pinnedWorkflowRequest>)=>{
    if(request.workflow.repository!==host.repository || request.workspace.handle!==host.workspace || !host.context || request.workspace.ref!==host.context.workspace_ref || host.context.workspace!==host.workspace)throw Error('Host workspace/repository authority mismatch');

    if(request.sources.length || new Set(request.policy.capabilities).size!==request.policy.capabilities.length || new TextEncoder().encode(JSON.stringify(request.inputs)).length>64000)throw Error('Unsupported request inputs or capabilities');

    const entries=await catalog();const selected=entries.find(e=>e.workflow.path===request.workflow.path && e.workflow.commit===request.workflow.commit);

    if(!selected || !z.fromJSONSchema(selected.inputSchema).safeParse(request.inputs).success)throw Error('Workflow pin moved or inputs are invalid');

    if(selected.capabilities.some((c:string)=>!request.policy.capabilities.includes(c as any)))throw Error('Workflow capabilities missing');

    return {valid:true,...selected};
  };

  if(operation.operation==='list')return result({engine:'spec-kit',runtime:'github-actions',workflows:await catalog(),runs:host.records?.()??[],wait:'observation-only',cancellation:'request-not-confirmation'});

  if(operation.operation==='describe') {
    if('name' in operation)return result({name:operation.name,supported:operation.name!=='task',details:'Workflow acceptance and scheduling belong to the pinned graph'});

    const workflow=operation.workflow;

    if(workflow.repository!==host.repository)throw Error('Foreign workflow repository');

    const selected=(await catalog(workflow.commit)).find(e=>e.workflow.path===workflow.path);

    if(!selected)throw Error('Workflow not configured');

    return result(selected);
  }

  if(operation.operation==='validate')return result(await validate(operation.request));

  if(operation.operation==='run') {
    const request=operation.request,id=workflowDigest({requestId:request.requestId}),digest=workflowDigest({request,runtime:'github-actions',engine:{name:'spec-kit',commit:'980b3d027f4bd7958c35f97f618d854b41320e3f',piVersion:'1.5.2'}});
    const old=host.read(id);

    if(old){if(old.requestDigest!==digest)throw Error('Request ID conflict; not replayed');

      return result(old);}

    await validate(request);
    const record:GenericRun={schemaVersion:1,runId:id,requestId:request.requestId,requestDigest:digest,runtime:'github-actions',request,state:'dispatching',createdAt:new Date(host.now()).toISOString(),updatedAt:new Date(host.now()).toISOString(),methodologyAcceptance:null};

    await host.save(record);

    try {await api(`/repos/${host.repository}/actions/workflows/${genericWorkflowFile}/dispatches`,'POST',{ref:host.ref,inputs:{workspace:host.workspace,'workspace-context':JSON.stringify(host.context),request:JSON.stringify(request),'allow-source-effects':host.allowSourceEffects}});record.state='queued';}
    catch {record.state='uncertain';}

    await host.save(record);

    return result(record);
  }

  const record=host.read(operation.runId);

  if(!record)throw Error('No retained run in this actor/workspace binding');

  if(operation.operation==='inspect')return result(record);

  if(operation.operation==='evidence')return result({runId:record.runId,requestDigest:record.requestDigest,evidence:record.evidence??null,scope:'retained-observation',rawAccess:'authorized-host-only'});

  const observe=async(canSave=()=>true)=>{
    const next=structuredClone(record);
    const runs:any[]=[];

    if(record.provider?.url)runs.push(await api(`/repos/${host.repository}/actions/runs/${record.provider.id}`));
    else for(let page=1;page<=5;page++){const listed=await api(`/repos/${host.repository}/actions/workflows/${genericWorkflowFile}/runs?branch=${encodeURIComponent(host.ref)}&event=workflow_dispatch&per_page=100&page=${page}`);

      runs.push(...listed.workflow_runs);

      if(listed.workflow_runs.length<100)break;}

    const matches=runs.filter(run=>run.display_title===`Workflow ${record.requestId} · run` && run.head_sha===record.request.workflow.commit && run.head_branch===host.ref && run.actor?.id===host.userId && run.event==='workflow_dispatch' && Date.parse(run.created_at)>=Date.parse(record.createdAt)-60000);

    if(matches.length!==1){next.state='uncertain';next.evidence={correlation:matches.length?'ambiguous':'not-yet-visible',noReplay:true};

      if(canSave()){Object.assign(record,next);await host.save(record);}

      return record;}

    const run=matches[0];

    next.provider={id:String(run.id),url:`https://github.com/${host.repository}/actions/runs/${run.id}`,status:run.status,conclusion:run.conclusion};
    next.state=run.status==='completed'?(run.conclusion==='success'?'completed':run.conclusion==='cancelled'?'canceled':'failed'):run.status==='queued'?'queued':'running';
    const observed:any[]=[];

    for(let page=1;page<=10;page++){const checks=await api(`/repos/${host.repository}/commits/${run.head_sha}/check-runs?filter=all&per_page=100&page=${page}`);

      observed.push(...checks.check_runs.filter((check:any)=>check.name==='Workflow observation' && check.external_id===`workflow:${record.runId}:${run.id}` && check.app?.slug==='github-actions'));

      if(checks.check_runs.length<100)break;}

    if(observed.length===1 && observed[0].output?.summary){const value=JSON.parse(observed[0].output.summary);

      if(value.runId!==record.runId || value.requestDigest!==workflowDigest(record.request) || value.executionId!==`${run.id}-${run.run_attempt}`)throw Error('Workflow observation binding mismatch');

      next.evidence=value;}

    if(run.status==='completed' && !(observed.length===1 && observed[0].status==='completed' && ['completed','uncertain'].includes(next.evidence?.status))){next.state='uncertain';next.evidence={correlation:'verified',observation:'pending',noReplay:true};}

    if(canSave()){next.updatedAt=new Date(host.now()).toISOString();Object.assign(record,next);await host.save(record);}

    return record;
  };

   if(operation.operation==='cancel') {await observe();

    if(record.provider?.status!=='completed'){if(!record.provider?.url)throw Error('Cannot cancel an uncorrelated run');

      record.cancellationRequested=true;await host.save(record);await api(`/repos/${host.repository}/actions/runs/${record.provider.id}/cancel`,'POST');}

    return result(record);}

  if(operation.operation==='wait') {
    const deadline=host.now()+operation.timeoutSeconds*1000;

    while(!['completed','failed','canceled'].includes(record.state)){
      const remaining=deadline-host.now();

      if(remaining<=0)return result({schemaVersion:1,outcome:'timeout',record});

      // Observation races never cancel execution or persist a late read.
      let timer:ReturnType<typeof setTimeout>|undefined;
      const outcome=await Promise.race([observe(()=>host.now()<deadline),new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),remaining);})]).finally(()=>clearTimeout(timer));

      if(!outcome)return result({schemaVersion:1,outcome:'timeout',record});

      if(!['completed','failed','canceled'].includes(record.state))await new Promise(resolve=>setTimeout(resolve,Math.min(250,Math.max(0,deadline-host.now()))));
    }

    return result({schemaVersion:1,outcome:record.state,record});
  }

  return result(await observe());
}
