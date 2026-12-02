import {Connections} from '../../src/connections';
import {MobileGitHub} from '../../src/mobile-github';
import {developmentHost} from '../../src/workflow-interface';
import {workflowDigest} from '../../src/workflow-generic';
import {previewFixture} from './preview-fixture';
export function genericWorkflowFixture(source:string) {
  const preview=previewFixture(source),record=preview.record,commit='a'.repeat(40);let posts=0;
  const runs:any[]=[];
  const fetcher:typeof fetch=async(input,init)=>{
    const url=new URL(String(input));
    if(url.pathname==='/user/installations')return Response.json({installations:[{id:7,app_id:123,account:{login:'owner'},permissions:{actions:'write',contents:'read'}}]});
    if(url.pathname==='/user/installations/7/repositories')return Response.json({repositories:[{full_name:preview.navigation.repository,private:true,default_branch:'main'},{full_name:developmentHost.repository,private:false,default_branch:developmentHost.ref}]});
    if(url.pathname.startsWith(`/repos/${developmentHost.repository}/contents/`)){
      const text=url.pathname.endsWith('catalog.json')?'[{"path":"review.yml"}]':JSON.stringify({schema_version:'1.0',workflow:{id:'review-test',name:'Review only'},'x-host':{capabilities:[],inputSchema:{type:'object',properties:{task:{type:'string'}},required:['task'],additionalProperties:false}}});
      return Response.json({type:'file',encoding:'base64',size:Buffer.byteLength(text),content:Buffer.from(text).toString('base64')});
    }
    if(url.pathname.endsWith('/dispatches')){posts++;const body=JSON.parse(String(init?.body)),request=JSON.parse(body.inputs.request);runs.push({id:100+posts,request,run_attempt:1,display_title:`Workflow ${request.requestId} · run`,head_sha:commit,head_branch:developmentHost.ref,event:'workflow_dispatch',actor:{id:1},created_at:new Date().toISOString(),status:'completed',conclusion:'success'});return new Response(null,{status:204});}
    if(url.pathname.endsWith('/runs'))return Response.json({workflow_runs:runs});
    if(/\/actions\/runs\/\d+$/.test(url.pathname))return Response.json(runs.find(run=>url.pathname.endsWith('/'+run.id)));
    if(url.pathname.startsWith(`/repos/${developmentHost.repository}/commits/`)){
      if(!url.pathname.endsWith('/check-runs'))return Response.json({sha:commit});
      return Response.json({check_runs:runs.map(run=>({name:'Workflow observation',status:'completed',app:{slug:'github-actions'},external_id:`workflow:${workflowDigest({requestId:run.request.requestId})}:${run.id}`,output:{summary:JSON.stringify({runId:workflowDigest({requestId:run.request.requestId}),requestDigest:workflowDigest(run.request),executionId:`${run.id}-1`,status:'completed',result:{acceptance:'accepted',reportUrl:'https://example.test/pinned-review'}})}}))});
    }
    return preview.fetcher(input,init);
  };
  const store={all:async()=>[record],get:async()=>record,put:async()=>{},remove:async()=>{}};
  return {host:new MobileGitHub(new Connections(store,fetcher)),workspace:preview.workspace,connectionRef:JSON.stringify({id:record.id,userId:1,installationId:7}),commit,posts:()=>posts};
}
