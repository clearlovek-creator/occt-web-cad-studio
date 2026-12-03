import fs from "node:fs";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {execFile,spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {writeAtomicRecord} from "./atomic-record-file.mjs";

const MAX_RESULT=24*1024*1024;
// Adaptive refinement re-solves the whole domain each pass (5 passes × +30%
// growth ≈ 9× the single-solve cost), so fine meshes legitimately need tens of
// minutes. 40 min covers adaptive + multi-frequency sweeps on mid-size models.
const TIMEOUT=40*60*1000;
const runner=fileURLToPath(new URL("../scripts/run-hfem3d.py",import.meta.url));
const closed=()=>({ok:false,code:"HFEM3D_RUN_UNAVAILABLE",error:"当前服务未配置 hfem3d Python 运行环境。"});
const stamp=()=>new Date().toISOString();
const validId=id=>typeof id==="string"&&/^[A-Za-z0-9_-]{1,64}$/.test(id);
const MAX_RECEIPTS=20;
export function hfem3dRunSummary(job){
  if(!job?.runId)return null;
  const {documentId,runId,requestId,jobId,baseStateToken,status,startedAt,finishedAt,completed,total,error,result}=job;
  const frequencies=result?.frequencies_hz;
  return {documentId,runId,requestId,jobId,baseStateToken,status,startedAt,finishedAt,completed,total,
    ...(error?{error:String(error).slice(0,800)}:{}),
    ...(frequencies?{resultSummary:{channelCount:result.channelCount,frequencyCount:frequencies.length,firstHz:frequencies[0],lastHz:frequencies.at(-1)}}:
      job.resultSummary?{resultSummary:job.resultSummary}:{})};
}

function checkedResult(bytes,frequencies){
  const result=JSON.parse(bytes);
  const multi=frequencies.length>1;
  const echoed=multi?result.frequencies_hz:[result.frequency_hz];
  if(!Array.isArray(echoed)||echoed.length!==frequencies.length||echoed.some((value,i)=>value!==frequencies[i])||result.solver!=="hfem3d"||result.solver_version!=="0.3.0")
    throw Error("求解器返回的频点或版本与当前任务不一致。");
  // Far-field-only runs (RCS without ports) have no S matrix; validate the far field instead.
  if(result.far_field_kind){
    const theta=result.far_field_theta_axis_deg,phi=result.far_field_phi_axis_deg;
    if(!Array.isArray(theta)||theta.length<1||!theta.every(Number.isFinite)||!Array.isArray(phi)||phi.length<1||!phi.every(Number.isFinite))throw Error("求解器未返回有效的远场角度。");
    return {...result,frequencies_hz:frequencies,channelCount:0};
  }
  const matrices=key=>multi?result[key]:[result[key]];
  const real=matrices("s_real"),imag=matrices("s_imag"),magnitude=matrices("s_magnitude");
  const n=real?.[0]?.length;
  if(!Number.isInteger(n)||n<1||[real,imag,magnitude].some(set=>!Array.isArray(set)||set.length!==frequencies.length||
    set.some(matrix=>!Array.isArray(matrix)||matrix.length!==n||matrix.some(row=>!Array.isArray(row)||row.length!==n||row.some(value=>!Number.isFinite(value))))))
    throw Error("求解器没有返回完整的 S 参数矩阵。");
  return {...result,frequencies_hz:frequencies,channelCount:n};
}

export class Hfem3dRuns {
  constructor(dataDir,{python=process.env.HFEM3D_PYTHON,pythonPath=process.env.HFEM3D_PYTHONPATH}={}){
    this.dir=path.join(dataDir,"hfem3d-runs");this.python=python;this.pythonPath=pythonPath;this.ended=false;this.active=null;this.validation=null;this.last=new Map();
  }
  available(){
    if(!this.python||!path.isAbsolute(this.python))return false;
    try{return fs.statSync(this.python).isFile()&&fs.statSync(runner).isFile();}catch{return false;}
  }
  file(id){if(!validId(id))throw Error("Invalid document id.");return path.join(this.dir,id+".json");}
  read(id){
    if(this.last.has(id))return this.last.get(id);
    try{
      const file=this.file(id),stat=fs.statSync(file);if(!stat.isFile()||stat.size>MAX_RESULT+65536)throw Error("Invalid solver record.");
      const job=JSON.parse(fs.readFileSync(file,"utf8"));
      if(job.documentId!==id||typeof job.runId!=="string")throw Error("Invalid solver record.");
      if(["running","cancelling"].includes(job.status))Object.assign(job,{status:"interrupted",error:"服务已重启，原求解进程未恢复。",finishedAt:stamp()});
      this.last.set(id,job);return job;
    }catch(error){
      if(error.code==="ENOENT")return null;
      return {status:"failed",documentId:id,error:"无法读取上次仿真记录。"};
    }
  }
  persist(job){writeAtomicRecord(this.file(job.documentId),job,{maxBytes:MAX_RESULT+65536});}
  receiptFile(id){return this.file(id).replace(/\.json$/,'.receipts.json');}
  receipts(id){
    try{
      const file=this.receiptFile(id);
      if(fs.statSync(file).size>65536)throw Error('仿真任务摘要超出容量。');
      const rows=JSON.parse(fs.readFileSync(file,'utf8'));
      if(!Array.isArray(rows)||rows.length>MAX_RECEIPTS||rows.some(row=>row.documentId!==id))throw Error('仿真任务摘要无效。');
      return rows;
    }catch(error){if(error.code==='ENOENT')return [];throw error;}
  }
  find(id,{runId,requestId}={}){
    const job=this.read(id);
    if(!runId&&!requestId)return hfem3dRunSummary(job);
    const matches=row=>row&&(runId?row.runId===runId:row.requestId===requestId);
    return hfem3dRunSummary(matches(job)?job:this.receipts(id).find(matches));
  }
  check({input,frequencies}){
    if(!input.spec.ports?.length)return {status:422,payload:{ok:false,code:"HFEM3D_PORT_REQUIRED",error:"计算 S 参数前请至少配置一个端口。"}};
    const channels=input.spec.ports.reduce((sum,port)=>sum+(port.type==="lumped"?1:(port.type==="floquet"?port.modes.length:(port.num_modes||1))),0);
    if(!Number.isFinite(channels)||channels<1||channels*channels*frequencies.length>220000)return {status:422,payload:{ok:false,code:"HFEM3D_RESULT_LIMIT",error:"扫频点数与端口模态数的组合超出结果容量，请减少点数或模式数。"}};
    return null;
  }
  start(documentId,jobId,baseStateToken,configured,{requestId,requestHash}={}){
    const {input,settings,frequencies,integrationLines,integrationLineInputs}=configured;
    const previous=this.read(documentId);
    if(requestId){
      const same=previous?.requestId===requestId?previous:this.receipts(documentId).find(row=>row.requestId===requestId);
      if(same)return same.requestHash===requestHash?{status:202,payload:{ok:true,run:hfem3dRunSummary(same)}}:
        {status:409,payload:{ok:false,code:'HFEM3D_REQUEST_CONFLICT',error:'该请求编号已绑定到另一份仿真配置。'}};
    }
    if(this.ended||!this.available())return {status:503,payload:closed()};
    if(this.active)return {status:409,payload:{ok:false,code:"HFEM3D_RUN_BUSY",error:"已有 hfem3d 任务正在运行。"}};
    const problem=this.check(configured);if(problem)return problem;
    fs.mkdirSync(this.dir,{recursive:true});
    if(previous?.runId)writeAtomicRecord(this.receiptFile(documentId),[{...hfem3dRunSummary(previous),requestHash:previous.requestHash},
      ...this.receipts(documentId).filter(row=>row.runId!==previous.runId)].slice(0,MAX_RECEIPTS),{maxBytes:65536});
    const job={runId:randomUUID(),documentId,jobId,baseStateToken,...(requestId?{requestId,requestHash}:{}),status:"running",settings,integrationLines,integrationLineInputs,startedAt:stamp(),completed:0,total:frequencies.length,log:[{at:stamp(),text:"求解已启动：python run-hfem3d.py spec.json --progress --verbose"}]};
    const work={job,child:null,stop:null};
    this.persist(job);this.last.set(documentId,job);this.active=work;
    work.done=this.execute(work,input,frequencies);
    return {status:202,payload:{ok:true,run:job}};
  }
  env(){
    const env={...process.env,PYTHONUTF8:"1",OPENBLAS_NUM_THREADS:"1",OMP_NUM_THREADS:"1",MKL_NUM_THREADS:"1",BLIS_NUM_THREADS:"1"};
    if(this.pythonPath)env.PYTHONPATH=this.pythonPath;
    return env;
  }
  async validate(configured,signal){
    const problem=this.check(configured);if(problem)return problem;
    if(this.ended||!this.available())return {status:503,payload:closed()};
    if(this.validation)return {status:409,payload:{ok:false,code:'HFEM3D_VALIDATION_BUSY',error:'已有一项仿真预检正在运行。'}};
    const controller=new AbortController();
    const work=this.validation={controller};
    work.done=this.validateInput(configured,signal?AbortSignal.any([controller.signal,signal]):controller.signal);
    try{return await work.done;}finally{this.validation=null;}
  }
  async validateInput({input,frequencies},signal){
    let temp;
    try{
      fs.mkdirSync(this.dir,{recursive:true});
      temp=await fs.promises.mkdtemp(path.join(this.dir,'validate-'));
      const spec=path.join(temp,'spec.json');
      await Promise.all([fs.promises.writeFile(spec,JSON.stringify(input.spec)),fs.promises.writeFile(path.join(temp,'model.hfmesh'),input.mesh)]);
      await new Promise((resolve,reject)=>{
        execFile(this.python,['-B','-u',runner,spec,'--validate-only'],{cwd:temp,env:this.env(),windowsHide:true,
          signal,timeout:45000,maxBuffer:131072},(error,_stdout,stderr)=>{
          if(!error){resolve();return;}
          const message=stderr?.trim().split(/\r?\n/).at(-1)?.slice(0,500);
          reject(Object.assign(Error(message||'无法在预检时限内完成原生检查。'),{incomplete:signal.aborted||error.killed||typeof error.code!=='number'}));
        });
      });
      return {status:200,payload:{ok:true,valid:true,frequencyCount:frequencies.length,portCount:input.spec.ports.length}};
    }catch(error){
      return {status:error.incomplete?503:422,payload:{ok:false,code:error.incomplete?'HFEM3D_VALIDATION_INCOMPLETE':'HFEM3D_NATIVE_VALIDATION_FAILED',error:error.message}};
    }finally{
      if(temp){
        for(const name of ['spec.json','model.hfmesh'])await fs.promises.unlink(path.join(temp,name)).catch(()=>{});
        await fs.promises.rmdir(temp).catch(()=>{});
      }
    }
  }
  cancel(documentId,runId){
    const work=this.active;
    if(work?.job.documentId!==documentId||work?.job.runId!==runId)return {status:409,payload:{ok:false,code:"HFEM3D_RUN_NOT_ACTIVE",error:"该求解任务已结束或不存在。"}};
    work.stopProcess("cancelled","求解已取消。");
    return {status:202,payload:{ok:true,run:work.job}};
  }
  async execute(work,input,frequencies){
    let temp,timer;
    const {job}=work;
    work.stopProcess=(status,message)=>{
      if(work.stop)return;
      work.stop={status,message};job.status="cancelling";
      if(work.child){try{work.child.kill();}catch{/* Close event remains authoritative. */}}
    };
    try{
      temp=await fs.promises.mkdtemp(path.join(this.dir,"solve-"));
      const spec=path.join(temp,"spec.json");
      await Promise.all([fs.promises.writeFile(spec,JSON.stringify(input.spec)),fs.promises.writeFile(path.join(temp,"model.hfmesh"),input.mesh)]);
      if(work.stop)throw Error(work.stop.message);
      const env=this.env();
      const child=work.child=spawn(this.python,["-B","-u",runner,spec,"--progress","--verbose"],{cwd:temp,env,windowsHide:true,stdio:["ignore","pipe","pipe"]});
      timer=setTimeout(()=>work.stopProcess("failed","求解超过 15 分钟，进程已停止。"),TIMEOUT);timer.unref?.();
      let chunks=[],length=0,lastError="",stderrPending="",spawnError;
      const MAX_LOG_LINES=400;
      child.stdout.on("data",chunk=>{
        length+=chunk.length;
        if(length>MAX_RESULT){chunks=[];work.stopProcess("failed","求解输出超过结果容量。");}else chunks.push(chunk);
      });
      child.stderr.setEncoding("utf8");child.stderr.on("data",text=>{
        const lines=(stderrPending+text).split(/\r?\n/);stderrPending=(lines.pop()??"").slice(-1500);
        for(const line of lines){
          const event=/^HFEM3D_PROGRESS (\d+)$/.exec(line),point=event?Number(event[1]):0;
          if(point>job.completed&&point<=job.total)job.completed=point;
          else if(!event&&line.trim()){
            lastError=line.trim().slice(0,800);
            // Bounded process log: adaptive passes, port solves, warnings.
            job.log=[...(job.log||[]),{at:stamp(),text:line.trim().slice(0,400)}].slice(-MAX_LOG_LINES);
          }
        }
      });
      const code=await new Promise(resolve=>{child.once("error",error=>{spawnError=error;});child.once("close",resolve);});
      if(work.stop)throw Error(work.stop.message);
      if(spawnError)throw Error("无法启动配置的 hfem3d Python。");
      if(code!==0)throw Error(lastError||stderrPending||"hfem3d 求解失败。");
      job.result=checkedResult(Buffer.concat(chunks).toString("utf8"),frequencies);
      job.completed=job.total;job.status="complete";
      job.log=[...(job.log||[]),{at:stamp(),text:`求解完成：${job.total} 个频点。`}]
    }catch(error){
      job.status=work.stop?.status??"failed";job.error=work.stop?.message??error.message;
      job.log=[...(job.log||[]),{at:stamp(),text:"求解失败："+job.error}];
    }finally{
      clearTimeout(timer);job.finishedAt=stamp();
      if(temp){
        for(const name of ["spec.json","model.hfmesh"])try{await fs.promises.unlink(path.join(temp,name));}catch{/* Files may not have been created. */}
        try{await fs.promises.rmdir(temp);}catch{/* Do not delete unrecognised files. */}
      }
      try{this.persist(job);}catch{job.persistenceWarning="结果未写入磁盘，重启后可能无法查看。";}
      this.active=null;
    }
  }
  ownedChildren(){return this.active?.child?[this.active.child]:[];}
  async closeAndWait(){
    this.ended=true;
    if(this.validation){this.validation.controller.abort();await this.validation.done;}
    if(this.active){this.active.stopProcess("interrupted","服务已停止，求解任务中断。");await this.active.done;}
  }
}
