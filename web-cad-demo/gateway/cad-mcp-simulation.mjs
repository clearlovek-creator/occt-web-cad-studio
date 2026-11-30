const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const TOKEN=/^[a-f0-9]{64}$/;
const MESH=/^mesh-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const id={type:'string',pattern:UUID.source},hz={type:'number',exclusiveMinimum:0};
const sweep={oneOf:[
  object({kind:{const:'single'}},['kind']),
  object({kind:{enum:['linear','log']},startHz:hz,stopHz:hz,points:{type:'integer',minimum:2,maximum:201}},['kind','startHz','stopHz','points']),
  object({kind:{const:'list'},valuesHz:{type:'array',minItems:2,maxItems:201,items:hz}},['kind','valuesHz']),
]};
const runConfig={jobId:{type:'string',pattern:MESH.source},baseStateToken:{type:'string',pattern:TOKEN.source},sweep};
export const SIMULATION_MCP_TOOLS=[
  {name:'simulation__describe',readOnly:true,inputSchema:object({}),description:'Read the current project solver and template version, supported sweep kinds and template incompatibilities. Use query_model property-type for parameter meanings.'},
  {name:'simulation__validate',readOnly:true,inputSchema:object(runConfig,['jobId','baseStateToken']),description:'Preflight the selected completed tetrahedral mesh and saved simulation properties. Checks native region and integration lines without solving S parameters or changing the project. Sweep frequencies are in Hz; single uses the saved frequency.'},
  {name:'simulation__start',readOnly:false,inputSchema:object({...runConfig,requestId:id},['jobId','baseStateToken','requestId']),description:'Only when requested, start one simulation using the saved properties and observed mesh/state. No temporary property overrides. Return runId immediately; accepted is not completed. Keep the requestId and look up that request on a lost reply; do not start a new run to retry.'},
  {name:'simulation__get_run',readOnly:true,inputSchema:{...object({runId:id,requestId:id}),oneOf:[{required:['runId']},{required:['requestId']}]},description:'Find a run or recent receipt by runId or the original requestId in this document. Returns progress and a bounded result summary, not complete S matrices. A missing receipt does not prove a lost request did not run.'},
  {name:'simulation__cancel',readOnly:false,inputSchema:object({runId:id},['runId']),description:'Cancel a running simulation only when requested. Use the observed runId and check the final state; a cancel acknowledgement is not confirmation the process has stopped.'},
];
const failure=(code,message,extra={})=>Object.assign(Error(message),{code,...extra});
function verifyArgs(tool,args){
  const properties=tool.inputSchema.properties;
  if(!args||Array.isArray(args)||typeof args!=='object'||Object.keys(args).some(key=>!Object.hasOwn(properties,key))||
    tool.inputSchema.required.some(key=>!Object.hasOwn(args,key))||
    tool.name==='simulation__get_run'&&Boolean(args.runId)===Boolean(args.requestId))
    throw failure('MCP_SIMULATION_ARGUMENT_INVALID','仿真工具字段不受支持或缺少必填项。',{outcome:'not-started'});
  for(const [key,pattern] of Object.entries({runId:UUID,requestId:UUID,jobId:MESH,baseStateToken:TOKEN})){
    if(args[key]!==undefined&&(typeof args[key]!=='string'||!pattern.test(args[key])))
      throw failure('MCP_SIMULATION_ARGUMENT_INVALID','仿真工具标识无效。',{fieldPath:key,outcome:'not-started'});
  }
}

export async function callSimulationMcpTool({tool,args,root,documentId,fetchImpl,piHeaders,signal}){
  verifyArgs(tool,args);
  const action=tool.name.slice('simulation__'.length);
  const get=['describe','get_run'].includes(action);
  const base=root+'/documents/'+encodeURIComponent(documentId)+'/simulation/hfem3d';
  const route=action==='describe'?'/describe':action==='validate'?'/validate':action==='start'?'/runs':
    action==='cancel'?'/runs/'+args.runId+'/cancel?summary=1':
    args.runId?'/runs/'+args.runId:'/runs?summary=1&requestId='+args.requestId;
  const requestIdentity={documentId,runId:args.runId,requestId:args.requestId};
  const transport=AbortSignal.timeout(80000);
  let response,payload;
  try{
    response=await fetchImpl(base+route,{method:get?'GET':'POST',redirect:'error',
      headers:{...piHeaders,...(!get?{'Content-Type':'application/json'}:{})},
      ...(!get?{body:JSON.stringify(action==='cancel'?{}:args)}:{}),
      signal:signal?AbortSignal.any([signal,transport]):transport});
    payload=await response.json();
    if(!payload||typeof payload.ok!=='boolean')throw Error('Invalid simulation response');
  }catch{
    throw failure('MCP_SIMULATION_OUTCOME_UNCONFIRMED',tool.readOnly?'仿真查询或预检未完成。':'未确认原仿真请求结果，请按原请求或任务编号查询；不要重新提交。',
      {outcome:tool.readOnly?'unchanged':'unknown',simulationRequest:requestIdentity});
  }
  if(!response.ok||!payload.ok)throw failure(payload.code||'MCP_SIMULATION_REJECTED',String(payload.error||'仿真操作被拒绝。').slice(0,800),
    {fieldPath:payload.fieldPath,issues:payload.issues,outcome:tool.readOnly?'unchanged':response.status<500?'not-started':'unknown',simulationRequest:requestIdentity});
  if((['describe','validate','get_run'].includes(action)&&payload.documentId!==documentId)||
    (payload.run&&(payload.run.documentId!==documentId||args.runId&&payload.run.runId!==args.runId||args.requestId&&payload.run.requestId!==args.requestId))||
    (['start','cancel'].includes(action)&&!payload.run?.runId)||
    (action==='validate'&&(payload.stateToken!==args.baseStateToken||payload.jobId!==args.jobId||payload.valid!==true)))
    throw failure('MCP_SIMULATION_RECEIPT_MISMATCH','响应与当前工程、网格或请求不一致。',{outcome:tool.readOnly?'unchanged':'unknown',simulationRequest:requestIdentity});
  return payload;
}
