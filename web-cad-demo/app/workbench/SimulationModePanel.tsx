"use client";

import { useEffect, useState } from "react";
import { API_ROOT } from "../api-config";
import { schemaCommand, usePropertySchema, type PropertySchema } from "../model/property-schema";
import type { MeshJobDescriptor } from "../model/mesh";
import { WorkbenchDialog } from "./WorkbenchDialog";
import { Hfem3dRunControls } from "./Hfem3dRunControls";

type Profile = { id: string; name: string; version: number; solver: "hfem3d" | null; builtin: boolean; types: unknown[] };
type Draft = { id?: string; version?: number; name: string; solver: Profile["solver"]; definitions: string };

export function SimulationModePanel({documentId,jobs,onTypes,onMesh}:{documentId:string;jobs:MeshJobDescriptor[];onTypes:()=>void;onMesh:()=>void}) {
  const schema=usePropertySchema(undefined,documentId);
  const [profiles,setProfiles]=useState<Profile[]>([]);
  const [candidate,setCandidate]=useState<{profile:Profile;schema:PropertySchema}|null>(null);
  const [draft,setDraft]=useState<Draft|null>(null);
  const [jobId,setJobId]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const mode=schema.mode;
  const currentId=mode?.id??"general";
  const latest=profiles.find(p=>p.id===currentId);
  useEffect(()=>{
    const controller=new AbortController();
    fetch(API_ROOT+"/simulation/modes",{signal:controller.signal}).then(async response=>{
      const payload=await response.json();if(!response.ok||!payload.ok)throw Error(payload.error||"无法读取求解器模板。");
      if(!controller.signal.aborted)setProfiles(payload.modes);
    }).catch(reason=>{if(!controller.signal.aborted)setError(reason.message);});
    return ()=>controller.abort();
  },[]);
  const applicableJobs=jobs.filter(job=>job.documentId===documentId&&job.kind==="mesh"&&job.state==="complete"&&job.freshness?.status==="current");
  const currentJob=applicableJobs.find(job=>job.jobId===jobId)??applicableJobs[0];
  const analysisType=schema.types.find(type=>type.key==="hfem3d.analysis");
  const analysisValue=schema.instances.find(item=>item.typeId===analysisType?.typeId&&item.state==="active")?.value;
  const frequency=analysisValue?.frequency_ghz ?? (typeof analysisValue?.frequency_hz==="number"?analysisValue.frequency_hz/1e9:undefined);
  const switchMode=async(profile:Profile, baseline:PropertySchema, confirmed=false)=>{
    if(busy||!baseline.stateToken)return;
    setBusy(true);setNotice("");setError("");
    try{
      await schemaCommand("property.mode.switch",{}, {modeId:profile.id,version:profile.version,confirmed},baseline.stateToken);
      await schema.refresh();setCandidate(null);setNotice("已切换至 "+profile.name+"。几何、材料和网格未修改。");
    }catch(reason){
      const message=reason instanceof Error?reason.message:"切换失败。";
      if((reason as {code?:string})?.code==="PROJECT_STATE_CONFLICT")setCandidate(null);
      setError(message);
    }finally{setBusy(false);}
  };
  const choose=(profile:Profile)=>{
    if(!profile||profile.id===currentId&&profile.version===(mode?.version??1))return;
    setError("");
    if(schema.instances.length)setCandidate({profile,schema});else void switchMode(profile,schema);
  };
  const edit=(profile?:Profile)=>{
    setNotice("");setError("");
    setDraft({...(profile&&!profile.builtin?{id:profile.id,version:profile.version}:{}),
      name:profile?(profile.builtin?profile.name+" · 副本":profile.name):"",
      solver:profile?.solver??null,definitions:JSON.stringify(profile?.types??[],null,2)});
  };
  const saveDraft=async()=>{
    if(!draft||busy)return;setError("");setBusy(true);
    try{
      const types=JSON.parse(draft.definitions);
      const response=await fetch(API_ROOT+"/simulation/modes",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({id:draft.id,version:draft.version,name:draft.name,solver:draft.solver,types:types.types??types})});
      const payload=await response.json();
      if(!response.ok||!payload.ok)throw Error(payload.error||"模板保存失败。");
      setProfiles(profiles=>[...profiles.filter(p=>p.id!==payload.mode.id),payload.mode]);setDraft(null);
      setNotice("模板已保存。当前工程仍使用原版本，未改动工程属性。");
    }catch(reason){setError(reason instanceof Error?reason.message:"模板保存失败。");}finally{setBusy(false);}
  };
  return <section className="panel-section solver-mode-panel" aria-label="仿真运行状态" aria-busy={busy} data-testid="simulation-mode-panel">
    <div className="section-heading compact"><div><h2>{mode?.solver==="hfem3d"?"hfem3d 仿真":mode?"自定义属性模式":"求解器未接入"}</h2>
      <small>当前模式 · {mode?.name??"通用模式"}{mode&&" · V"+mode.version}</small></div></div>
    <label className="single-field"><span>工程模式</span><select aria-label="工程模式" disabled={busy||!schema.stateToken||!profiles.length} value={currentId}
      onChange={event=>{const choice=profiles.find(p=>p.id===event.target.value);if(choice)choose(choice);}}>
      {profiles.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
    </select></label>
    {latest&&mode&&latest.version>mode.version&&<div className="solver-template-update">
      <p>发现模板 V{latest.version}。当前工程仍为 V{mode.version}。</p>
      <details><summary>查看类型差异</summary><ul>{latest.types.map((raw)=>{
        const next=raw as {key:string;fields:{key:string;type:string}[]};
        const held=schema.types.find(t=>t.key===next.key);
        const fields=new Map(held?.fields.map(f=>[f.key,f.type])??[]);
        const edits=next.fields.filter(f=>fields.get(f.key)!==f.type).map(f=>f.key+" (“"+f.type+"”)");
        const removed=held?.fields.filter(f=>!next.fields.some(n=>n.key===f.key)).map(f=>f.key)??[];
        return <li key={next.key}>{next.key} · {held?edits.length||removed.length?`字段新增或改型 ${edits.join(", ")||"无"}，移除 ${removed.join(", ")||"无"}`:"字段键与类型未变":"新增类型"}</li>;
      })}{schema.types.filter(t=>!latest.types.some(next=>(next as {key:string}).key===t.key)).map(t=><li key={t.key}>{t.key} · 移除类型</li>)}</ul></details>
      <button type="button" disabled={busy} onClick={()=>choose(latest)}>加载新版模板</button>
    </div>}
    <div className="exchange-actions">
      <button type="button" disabled={busy} onClick={onTypes}>查看工程属性类型</button>
      <button type="button" disabled={busy} onClick={()=>edit()}>新建模板</button>
      {latest&&latest.id!=="general"&&<button type="button" disabled={busy} onClick={()=>edit(latest)}>{latest.builtin?"复制当前模板":"编辑当前模板"}</button>}
    </div>
    {mode?.solver==="hfem3d"&&<>
      <p className="panel-copy">先建立高频求解设置，给每个网格实体分配高频求解域，再绑定需要的端口与边界。导出包含 JSON 和米制 ASCII 四面体网格。</p>
      {currentJob ? <label className="single-field"><span>体网格</span><select aria-label="hfem3d 体网格" value={currentJob.jobId} onChange={event=>setJobId(event.target.value)} disabled={busy}>{applicableJobs.map(job=><option key={job.jobId} value={job.jobId}>R{job.revision} · {new Date(job.createdAt).toLocaleString("zh-CN")} · {job.jobId.slice(5,13)}</option>)}</select></label>
        : <p className="panel-copy">没有当前几何对应的原生 CAD 体网格。</p>}
      {!currentJob&&<div className="exchange-actions"><button type="button" onClick={onMesh} disabled={busy}>打开网格工具</button></div>}
      <Hfem3dRunControls documentId={documentId} jobId={currentJob?.jobId} baseStateToken={schema.stateToken}
        frequency={typeof frequency==="number"?frequency:undefined} disabled={busy}/>
    </>}
    {!candidate&&!draft&&(error||schema.error)&&<p className="property-error" role="alert">{error||schema.error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {candidate&&<WorkbenchDialog title="切换工程模式并移除旧属性" busy={busy} onCancel={()=>{setCandidate(null);setError("");}} actions={<>
      <button type="button" data-initial-focus onClick={()=>{setCandidate(null);setError("");}}>取消</button>
      <button type="button" className="feature-delete-confirm" onClick={()=>void switchMode(candidate.profile,candidate.schema,true)}>移除旧属性并切换</button>
    </>}>
      <p>切换到 {candidate.profile.name} 后，将清除当前工程的 {candidate.schema.types.length} 个类型和 {candidate.schema.instances.length} 个实例。</p>
      <ul>{candidate.schema.types.map(t=><li key={t.typeId}>{t.name} · {candidate.schema.instances.filter(i=>i.typeId===t.typeId).length} 个实例</li>)}</ul>
      <p>几何、材料、网格及模式模板不变。切回原模式不会重新加载原来的实例。</p>
      {error&&<p className="property-error" role="alert">{error}</p>}
    </WorkbenchDialog>}
    {draft&&<WorkbenchDialog title={draft.id?"编辑自定义模板":"新建自定义模板"} busy={busy} onCancel={()=>{setDraft(null);setError("");}} actions={<>
      <button type="button" onClick={()=>{setDraft(null);setError("");}}>取消</button>
      <button type="submit" form="solver-template-form" className="dialog-primary" disabled={!draft.name.trim()}>保存模板</button>
    </>}>
      <form id="solver-template-form" className="solver-template-form" onSubmit={event=>{event.preventDefault();void saveDraft();}}>
        <label className="single-field"><span>模板名称</span><input aria-label="模板名称" data-initial-focus value={draft.name} required maxLength={160} disabled={busy} onChange={event=>setDraft({...draft,name:event.target.value})}/></label>
        <label className="single-field"><span>求解器</span><select aria-label="模板求解器" value={draft.solver??""} disabled={busy} onChange={event=>setDraft({...draft,solver:event.target.value==="hfem3d"?"hfem3d":null})}><option value="">不绑定</option><option value="hfem3d">hfem3d</option></select></label>
        <p>支持类型定义 JSON 数组，也可粘贴通用模式导出的类型文件内容。</p>
        <textarea aria-label="属性类型 JSON" rows={12} value={draft.definitions} disabled={busy} onChange={event=>setDraft({...draft,definitions:event.target.value})}/>
        {error&&<p className="property-error" role="alert">{error}</p>}
      </form>
    </WorkbenchDialog>}
  </section>;
}
