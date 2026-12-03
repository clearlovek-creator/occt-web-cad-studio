"use client";

import { useEffect, useState, type FormEvent } from "react";
import { type SweepSettings } from "../../shared/hfem3d-sweep.mjs";
import { API_ROOT } from "../api-config";
import { startBackupDownload } from "../modeling/backup-download-action";

type Result={frequencies_hz:number[];channelCount:number;s_magnitude:number[][]|number[][][];s_real:unknown;s_imag:unknown;ports:string[];far_field_kind?:string;far_field_theta_axis_deg?:number[];far_field_phi_axis_deg?:number[];far_field_gain_dbi?:number[][];far_field_rcs_dbsm?:number[][];far_field_re?:number[][][];far_field_imag?:number[][][]};
type Run={runId:string;jobId:string;baseStateToken:string;status:"running"|"cancelling"|"complete"|"failed"|"cancelled"|"interrupted";settings?:SweepSettings;completed:number;total:number;result?:Result;error?:string;persistenceWarning?:string};
const ghz=(ghzValue:number)=>String(Number(ghzValue.toPrecision(12)));

function FarFieldGrid({ result }: { result: Result }) {
  const theta = result.far_field_theta_axis_deg || [];
  const phi = result.far_field_phi_axis_deg || [];
  const data = result.far_field_kind === "rcs" ? result.far_field_rcs_dbsm : result.far_field_gain_dbi;
  if (!data?.length || !theta.length || !phi.length) return null;
  return <div className="mesh-quality-table-scroll">
    <table className="hfem3d-result-table" aria-label="远场方向图"><thead><tr><th>θ＼φ</th>{phi.map(p=><th key={p}>{p.toFixed(0)}°</th>)}</tr></thead><tbody>
      {theta.map((t, i)=><tr key={t}><th>{t.toFixed(1)}°</th>{phi.map((_p, j)=><td key={j}>{(data[i]?.[j] ?? Number.NaN).toFixed(3)}</td>)}</tr>)}
    </tbody></table>
  </div>;
}
const running=(run:Run|null)=>run?.status==="running"||run?.status==="cancelling";
const states:Record<Run["status"],string>={running:"求解中",cancelling:"正在取消",complete:"求解完成",failed:"求解失败",cancelled:"已取消",interrupted:"已中断"};
export function Hfem3dRunControls({documentId,jobId,baseStateToken,frequency,disabled}:{
  documentId:string;jobId?:string;baseStateToken?:string;frequency?:number;disabled:boolean;
}){
  const [run,setRun]=useState<Run|null>(null);
  const [availability,setAvailability]=useState<boolean|null>(null);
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
  const ready=Boolean(jobId&&baseStateToken&&!disabled);
  const request=async(current:"run"|"cancel"|"export")=>{
    if(action||current==="cancel"&&!run?.runId||current!=="cancel"&&!ready)return;
    setAction(current);setError("");setStatus("");
    try{
      // Sweep comes from the "高频求解设置" instance, not a transient form.
      const body=current==="cancel"?undefined:JSON.stringify({jobId,baseStateToken});
      const path=current==="cancel"?"/runs/"+run!.runId+"/cancel":current==="run"?"/runs":"/export";
      const response=await fetch(root+path,{method:"POST",headers:{"Content-Type":"application/json"},body});
      if(response.ok&&current==="export"){
        if(!response.headers.get("Content-Type")?.includes("application/zip"))throw Error("响应不是求解输入包。");
        startBackupDownload(await response.blob(),"hfem3d-input.zip");setStatus("已启动输入包下载。");return;
      }
      const payload=await response.json();
      if(!response.ok||!payload.ok)throw Error(payload.error||"操作失败。");
      setRun(payload.run);setChannels(null);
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
        <p className="panel-copy">{frequency?"求解频率 "+ghz(frequency)+" GHz（来自高频求解设置）":"请先创建高频求解设置并输入频率与扫频。"}</p>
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
      {result&&!result.far_field_kind&&<>
        {(run.baseStateToken!==baseStateToken||run.jobId!==jobId)&&<p className="panel-copy">以下是上次输入快照的结果，不代表当前设置。</p>}
        <p className="panel-copy">波端口 · {result.ports.join(", ")}。Sij 按求解器模态通道顺序编号。</p>
        <div className="compact-fields"><label><span>响应通道 i</span><select aria-label="响应通道" value={row} onChange={e=>setChannels([+e.target.value,col])}>
          {Array.from({length:n},(_,i)=><option key={i} value={i}>{i+1}</option>)}
        </select></label><label><span>激励通道 j</span><select aria-label="激励通道" value={col} onChange={e=>setChannels([row,+e.target.value])}>
          {Array.from({length:n},(_,i)=><option key={i} value={i}>{i+1}</option>)}
        </select></label></div>
        <p>当前显示 S{row+1},{col+1}</p>
        <table className="hfem3d-result-table"><thead><tr><th>频率 (GHz)</th><th>|S|</th><th>dB</th></tr></thead><tbody>
          {result.frequencies_hz.map((f,i)=>{const value=series[i]?.[row]?.[col];return <tr key={f}><td>{ghz(f/1e9)}</td><td>{value?.toPrecision(6)??"—"}</td><td>{value===0?"−∞":value?(20*Math.log10(value)).toFixed(3):"—"}</td></tr>;})}
        </tbody></table>
        <button type="button" onClick={()=>startBackupDownload(new Blob([JSON.stringify(result,null,2)],{type:"application/json"}),"hfem3d-result.json")}>下载 S 参数 JSON</button>
      </>}
      {result?.far_field_kind&&<>
        {(run.baseStateToken!==baseStateToken||run.jobId!==jobId)&&<p className="panel-copy">以下是上次输入快照的结果，不代表当前设置。</p>}
        <p className="panel-copy">远场方向图 · θ×φ 二维剖面 · {result.far_field_kind==="rcs"?"双站 RCS (dBsm)":"增益 (dBi)"}</p>
        {(result.far_field_kind==="rcs"?result.far_field_rcs_dbsm:result.far_field_gain_dbi)?.length ? <FarFieldGrid result={result}/> : (result.far_field_kind==="far_field" ? <p className="panel-copy">远场向量已生成（复数 F，θ×φ 网格）。</p> : <p className="panel-copy">无远场数据。</p>)}
        <button type="button" onClick={()=>startBackupDownload(new Blob([JSON.stringify(result,null,2)],{type:"application/json"}),"hfem3d-result.json")}>下载远场 JSON</button>
      </>}
    </div>}
  </section>;
}
