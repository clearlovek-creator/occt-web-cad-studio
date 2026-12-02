"use client";

import { useEffect, useMemo, useState } from "react";
import type { DirectModelResult } from "./DirectModelingPanel";

type BooleanOperation = "fuse" | "cut" | "common" | "section" | "split" | "partition" | "fragments" | "imprint";
type BodySummary = { id: string; sourceFeatureId: string; topologyRevision: number; name?: string };
type Summary = { ok: true; revision: number; bodies: BodySummary[]; bodyMetadata?: { bodyId: string; name: string }[]; error?: string };
import {useEditorCommands} from "./modeling/CommandEditScope";


export function AdvancedBooleanPanel({ model, onModel, initialOperation = "cut", selectedBodyIds = [] }: { model: { revision: number } | null; onModel: (result: DirectModelResult) => void; initialOperation?: BooleanOperation; selectedBodyIds?: string[] }) {
  const {execute:command}=useEditorCommands();
  const [bodies, setBodies] = useState<BodySummary[]>([]);
  const [operation, setOperation] = useState<BooleanOperation>(initialOperation);
  const [targets, setTargets] = useState<string[]>([]);
  const [tools, setTools] = useState<string[]>([]);
  const [keepTool, setKeepTool] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const imprint = operation === "imprint";

  useEffect(() => {
    if (!model) return;
    let cancelled = false;
    void command<Summary>({ operation: "document.summary" }).then((summary) => {
      if (cancelled) return;
      const names = new Map((summary.bodyMetadata || []).map((item) => [item.bodyId, item.name]));
      const list = summary.bodies.map((body) => ({ ...body, name: names.get(body.id) || body.id }));
      setBodies(list);
    }).catch((reason) => { if (!cancelled) setMessage(reason instanceof Error ? reason.message : "无法读取 Body 列表。"); });
    return () => { cancelled = true; };
  }, [model]);

  // 把当前视口选中的 body 加入指定角色（去重，且同一 body 不能同时在 target 和 tool）。
  const addSelection = (role: "target" | "tool") => {
    if (!selectedBodyIds.length) { setMessage("请先在视口点选几何体（可 Ctrl+点选多个）。"); return; }
    setMessage(null);
    if (role === "target") {
      setTargets((current) => [...new Set([...current, ...selectedBodyIds])].filter((id) => !tools.includes(id)));
      setTools((current) => current.filter((id) => !selectedBodyIds.includes(id)));
    } else {
      setTools((current) => [...new Set([...current, ...selectedBodyIds])].filter((id) => !targets.includes(id)));
      setTargets((current) => current.filter((id) => !selectedBodyIds.includes(id)));
    }
  };
  const remove = (id: string, role: "target" | "tool") => {
    if (role === "target") setTargets((current) => current.filter((item) => item !== id));
    else setTools((current) => current.filter((item) => item !== id));
  };
  const nameOf = (id: string) => bodies.find((body) => body.id === id)?.name || id;

  const missing=[...targets,...tools].filter(id=>!bodies.some(body=>body.id===id));
  const ready = useMemo(() => Boolean(model && targets.length && tools.length && [...targets,...tools].every(id=>bodies.some(body=>body.id===id))), [model, targets, tools,bodies]);
  const execute = async () => {
    if (!model || !ready) return;
    setBusy(true); setMessage(null);
    try {
      const result = await command<DirectModelResult & { error?: string }>({ operation: `boolean.${operation}`, baseRevision: model.revision, inputs: { targetBodies: targets, toolBodies: tools }, parameters: { keepTool: imprint || keepTool } });
      setTargets(result.bodyId?[result.bodyId]:[]);setTools([]);onModel(result); setMessage(`Boolean ${operation} 完成，文档版本 R${result.revision}`);
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : "Boolean 操作失败。"); }
    finally { setBusy(false); }
  };

  const roleGroup = (role: "target" | "tool", label: string, ids: string[]) => (
    <div className="boolean-role-group">
      <div className="boolean-role-header"><strong>{label}</strong><button type="button" className="secondary-action" disabled={busy || !selectedBodyIds.length} onClick={() => addSelection(role)}>＋ 加入当前选中</button></div>
      <div className="boolean-role-tags">{ids.length ? ids.map((id) => <span className="boolean-role-tag" key={`${role}-${id}`}>{nameOf(id)}<button type="button" aria-label={`移除 ${nameOf(id)}`} disabled={busy} onClick={() => remove(id, role)}>×</button></span>) : <span className="boolean-role-empty">（空，点击上方按钮从视口选中加入）</span>}</div>
    </div>
  );

  return <section className="panel-section boolean-panel advanced-boolean" data-testid="advanced-boolean-panel">
    <div className="section-heading compact"><div><span className="eyebrow">OCCT BOOLEAN</span><h2>布尔运算</h2></div><span className="feature-badge amber">{bodies.length} Bodies</span></div>
    <select className="operation-select" aria-label="Boolean 操作" value={operation} onChange={(event) => setOperation(event.target.value as BooleanOperation)}>
      <option value="fuse">Fuse 并集</option><option value="cut">Cut 差集</option><option value="common">Common 交集</option><option value="section">Section 截交线</option><option value="split">Split 分割</option><option value="partition">Partition 分区</option><option value="fragments">Fragments 全碎片</option><option value="imprint">Imprint 压印</option>
    </select>
    <p className="boolean-role-hint">{operation === "cut" ? "先在视口点选几何体，再点击「加入当前选中」把它归入目标或工具。" : "先在视口点选几何体（可 Ctrl+多选），再点击「加入当前选中」归入目标或工具。"}</p>
    {missing.length>0 && <p className="property-error" role="alert">输入对象已不存在：{missing.join(", ")}。原角色选择已保留，请重新选择输入。</p>}
    {roleGroup("target", "目标 Target", targets)}
    {roleGroup("tool", "工具 Tool", tools)}
    <label className="check-field"><input type="checkbox" checked={imprint || keepTool} disabled={imprint} onChange={(event) => setKeepTool(event.target.checked)} /><span>运算后保留 Tool Body{imprint && "（压印固定保留）"}</span></label>
    <button className="secondary-action" disabled={busy || !ready} onClick={() => void execute()}>执行 Boolean {operation}</button>
    {bodies.length < 2 ? <p className="panel-copy">至少创建两个 Body 后才能执行布尔运算。</p> : !ready && <p className="panel-copy">请至少选择一个目标和一个工具。</p>}
    {message && <p className="exchange-message" role="status">{message}</p>}
  </section>;
}
