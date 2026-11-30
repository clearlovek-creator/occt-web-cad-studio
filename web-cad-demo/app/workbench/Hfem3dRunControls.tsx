"use client";

import { useEffect, useState, type FormEvent } from "react";
import { hfem3dFrequencies, MAX_HFEM3D_POINTS, type SweepSettings } from "../../shared/hfem3d-sweep.mjs";
import { API_ROOT } from "../api-config";
import { startBackupDownload } from "../modeling/backup-download-action";

type Result={frequencies_hz:number[];channelCount:number;s_magnitude:number[][]|number[][][];s_real:unknown;s_imag:unknown;ports:string[]};
type Run={runId:string;jobId:string;baseStateToken:string;status:"running"|"cancelling"|"complete"|"failed"|"cancelled"|"interrupted";settings?:SweepSettings;completed:number;total:number;result?:Result;error?:string;persistenceWarning?:string};
type Draft={kind:SweepSettings["kind"];start:string;stop:string;points:string;list:string};
const ghz=(hz:number)=>String(Number((hz/1e9).toPrecision(12)));
function initial(frequency:number|undefined,settings?:SweepSettings):Draft{
  const f=frequency&&frequency>0?frequency:5e9;
  const base:Draft={kind:settings?.kind??"single",start:ghz(f*.9),stop:ghz(f*1.1),points:"11",list:ghz(f*.9)+", "+ghz(f)+", "+ghz(f*1.1)};
  if(settings?.kind==="list")return {...base,list:settings.valuesHz.map(ghz).join(", ")};
  if(settings?.kind==="linear"||settings?.kind==="log")return {...base,start:ghz(settings.startHz),stop:ghz(settings.stopHz),points:String(settings.points)};
  return base;
}
const running=(run:Run|null)=>run?.status==="running"||run?.status==="cancelling";
const states:Record<Run["status"],string>={running:"求解中",cancelling:"正在取消",complete:"求解完成",failed:"求解失败",cancelled:"已取消",interrupted:"已中断"};
export function Hfem3dRunControls({documentId,jobId,baseStateToken,frequency,disabled}:{
  documentId:string;jobId?:string;baseStateToken?:string;frequency?:number;disabled:boolean;
}){
  const [run,setRun]=useState<Run|null>(null);
  const [availability,setAvailability]=useState<boolean|null>(null);
  const [draft,setDraft]=useState<Draft|null>(null);
  const [action,setAction]=useState<"run"|"cancel"|"export"|null>(null);
  const [error,setError]=useState("");
  const [status,setStatus]=useState("");
  const [channels,setChannels]=useState<[number,number]|null>(null);
  const root=API_ROOT+"/documents/"+encodeURIComponent(documentId)+"/simulation/hfem3d";
  const active=running(run);
  useEffect(()=>{
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>|undefined;
    const read=async()=>{
      try{
        const response=await fetch(root+"/runs",{signal:controller.signal,cache:"no-store"});
        const payload=await response.json();
        if(!response.ok||!payload.ok)throw Error(payload.error||"无法读取仿真状态。");
        if(controller.signal.aborted)return;
        setAvailability(payload.available);setRun(payload.run);
      }catch(reason){
        if(!controller.signal.aborted)setStatus(reason instanceof Error?reason.message:"无法读取仿真状态。");
      }finally{
        if(!controller.signal.aborted)timer=setTimeout(()=>void read(),active?1000:3500);
      }
    };
    void read();
    return ()=>{controller.abort();if(timer)clearTimeout(timer);};
  },[root,active]);
  const values=draft??initial(frequency,run?.settings);
  const edit=(update:Partial<Draft>)=>{setDraft({...values,...update});setError("");};
  const ready=Boolean(jobId&&baseStateToken&&!disabled);
  const sweep=():SweepSettings=>{
    if(values.kind==="single")return {kind:"single"};
    if(values.kind==="list")return {kind:"list",valuesHz:values.list.trim().split(/[\s,，;；]+/).map(v=>Number(v)*1e9)};
    return {kind:values.kind,startHz:Number(values.start)*1e9,stopHz:Number(values.stop)*1e9,points:Number(values.points)};
  };
  const request=async(current:"run"|"cancel"|"export")=>{
    if(action||current==="cancel"&&!run?.runId||current!=="cancel"&&!ready)return;
    setAction(current);setError("");setStatus("");
    try{
      let body;
      if(current!=="cancel"){
        const settings=sweep();
        hfem3dFrequencies(settings,frequency??NaN);
        body=JSON.stringify({jobId,baseStateToken,sweep:settings});
      }
      const path=current==="cancel"?"/runs/"+run!.runId+"/cancel":current==="run"?"/runs":"/export";
      const response=await fetch(root+path,{method:"POST",headers:{"Content-Type":"application/json"},body});
      if(response.ok&&current==="export"){
        if(!response.headers.get("Content-Type")?.includes("application/zip"))throw Error("响应不是求解输入包。");
        startBackupDownload(await response.blob(),"hfem3d-input.zip");setStatus("已启动输入包下载。");return;
      }
      const payload=await response.json();
      if(!response.ok||!payload.ok)throw Error(payload.error||"操作失败。");
      setRun(payload.run);setChannels(null);
      if(current==="run")setDraft(null);
    }catch(reason){setError(reason instanceof Error?reason.message:"仿真操作失败。");}finally{setAction(null);}
  };
  const submit=(event:FormEvent<HTMLFormElement>)=>{event.preventDefault();if(availability&&ready&&!active)void request("run");};
  const result=run?.result,n=result?.channelCount??0;
  const [row,col]=channels&&channels.every(i=>i<n)?channels:[n>1?1:0,0];
  const series=result?(result.frequencies_hz.length===1?[result.s_magnitude as number[][]]:result.s_magnitude as number[][][]):[];

  return <section aria-label="hfem3d 仿真" className="hfem3d-run-controls">
    <form onSubmit={submit}>
      <fieldset disabled={disabled||Boolean(action)||active}>
        <legend>仿真频率与 Sweep</legend>
        <label className="single-field"><span>求解方式</span><select aria-label="求解方式" value={values.kind} onChange={e=>edit({kind:e.target.value as Draft["kind"]})}>
          <option value="single">单频点</option><option value="linear">线性扫频</option><option value="log">对数扫频</option><option value="list">自定义频点列表</option>
        </select></label>
        {values.kind==="single"?<p className="panel-copy">{frequency?"求解频率 "+ghz(frequency)+" GHz（来自高频求解设置）":"请先创建高频求解设置并输入频率。"}</p>:null}
        {(values.kind==="linear"||values.kind==="log")&&<div className="compact-fields">
          <label><span>起始频率 (GHz)</span><input aria-label="起始频率 (GHz)" type="number" step="any" required value={values.start} onChange={e=>edit({start:e.target.value})}/></label>
          <label><span>终止频率 (GHz)</span><input aria-label="终止频率 (GHz)" type="number" step="any" required value={values.stop} onChange={e=>edit({stop:e.target.value})}/></label>
          <label><span>总点数（含两端）</span><input aria-label="扫频点数" type="number" min={2} max={MAX_HFEM3D_POINTS} required value={values.points} onChange={e=>edit({points:e.target.value})}/></label>
        </div>}
        {values.kind==="list"&&<label className="single-field"><span>频点列表 (GHz)</span><textarea aria-label="频点列表 (GHz)" rows={2} required value={values.list} onChange={e=>edit({list:e.target.value})}/></label>}
        {values.kind!=="single"&&<p className="panel-copy">离散扫频，每个频点实际求解。范围扫频包含起止频率。</p>}
      </fieldset>
      <div className="exchange-actions">
        <button type="submit" className="dialog-primary" disabled={!availability||!ready||active||Boolean(action)}>开始仿真</button>
        {active&&<button type="button" disabled={!!action||run?.status==="cancelling"} onClick={()=>void request("cancel")}>取消仿真</button>}
        <button type="button" disabled={!ready||Boolean(action)} onClick={()=>void request("export")}>导出 hfem3d 输入</button>
      </div>
    </form>
    {availability===false&&<p className="panel-copy">此服务未配置 hfem3d Python。仍可导出输入包并用本地脚本求解。</p>}
    {error&&<p role="alert" className="property-error">{error}</p>}
    {status&&<p role="status">{status}</p>}
    {run&&<div className="hfem3d-run-result">
      <p role="status">{states[run.status]}{run.total>0&&" · "+run.completed+" / "+run.total+" 个频点"}</p>
      {active&&<progress aria-label="求解进度" max={run.total} value={run.completed}/>}
      {run.error&&<p className="property-error" role="alert">{run.error}</p>}
      {run.persistenceWarning&&<p role="alert">{run.persistenceWarning}</p>}
      {result&&<>
        {(run.baseStateToken!==baseStateToken||run.jobId!==jobId)&&<p className="panel-copy">以下是上次输入快照的结果，不代表当前设置。</p>}
        <p className="panel-copy">波端口 · {result.ports.join(", ")}。Sij 按求解器模态通道顺序编号。</p>
        <div className="compact-fields"><label><span>响应通道 i</span><select aria-label="响应通道" value={row} onChange={e=>setChannels([+e.target.value,col])}>
          {Array.from({length:n},(_,i)=><option key={i} value={i}>{i+1}</option>)}
        </select></label><label><span>激励通道 j</span><select aria-label="激励通道" value={col} onChange={e=>setChannels([row,+e.target.value])}>
          {Array.from({length:n},(_,i)=><option key={i} value={i}>{i+1}</option>)}
        </select></label></div>
        <p>当前显示 S{row+1},{col+1}</p>
        <table className="hfem3d-result-table"><thead><tr><th>频率 (GHz)</th><th>|S|</th><th>dB</th></tr></thead><tbody>
          {result.frequencies_hz.map((f,i)=>{const value=series[i]?.[row]?.[col];return <tr key={f}><td>{ghz(f)}</td><td>{value?.toPrecision(6)??"—"}</td><td>{value===0?"−∞":value?(20*Math.log10(value)).toFixed(3):"—"}</td></tr>;})}
        </tbody></table>
        <button type="button" onClick={()=>startBackupDownload(new Blob([JSON.stringify(result,null,2)],{type:"application/json"}),"hfem3d-result.json")}>下载 S 参数 JSON</button>
      </>}
    </div>}
  </section>;
}
