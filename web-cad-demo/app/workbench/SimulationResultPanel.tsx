"use client";
import { useEffect, useState } from "react";
import { API_ROOT } from "../api-config";

type LogEntry = { at: string; text: string };
type Hfem3dRunRecord = {
  runId: string; jobId?: string; status: string; error?: string;
  startedAt?: string; finishedAt?: string; completed?: number; total?: number;
  log?: LogEntry[];
  result?: {
    solver?: string; solver_version?: string; frequency_hz?: number;
    nodes?: number; tetrahedra?: number; ports?: string[];
    frequencies_hz?: number[]; channelCount?: number;
    s_magnitude?: number[][] | number[][][];
  };
};

const fmtTime = (iso?: string) => iso ? new Date(iso).toLocaleString("zh-CN", { hour12: false }) : "—";
const ghz = (hz: number) => String(Number((hz / 1e9).toPrecision(12)));

/** Simulation result viewer: process log, adaptive passes, and result summary. */
export function SimulationResultPanel({ documentId, onError }: { documentId: string; onError?: (message: string) => void }) {
  const [run, setRun] = useState<Hfem3dRunRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const root = API_ROOT + "/documents/" + encodeURIComponent(documentId) + "/simulation/hfem3d";
  useEffect(() => {
    const controller = new AbortController();
    const read = async () => {
      try {
        const response = await fetch(root + "/runs", { signal: controller.signal, cache: "no-store" });
        const payload = await response.json();
        if (!response.ok || !payload.ok) throw Error(payload.error || "无法读取仿真记录。");
        if (!controller.signal.aborted) setRun(payload.run ?? null);
      } catch (reason) {
        if (!controller.signal.aborted && onError) onError(reason instanceof Error ? reason.message : "无法读取仿真记录。");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void read();
    return () => controller.abort();
  }, [root, onError]);

  if (loading) return <p className="panel-copy">正在读取仿真记录…</p>;
  if (!run) return <p className="panel-copy">当前工程尚无仿真记录。请先在仿真面板发起求解。</p>;

  const result = run.result;
  const log = run.log ?? [];
  const statusLabel: Record<string, string> = { running: "运行中", complete: "已完成", failed: "失败", cancelled: "已取消", cancelling: "正在取消", interrupted: "已中断" };
  const magnitudes = result?.s_magnitude;
  const firstRow = Array.isArray(magnitudes?.[0]?.[0]) ? (magnitudes as number[][][])[0] : (magnitudes as number[][] | undefined);
  return <section className="panel-section simulation-result-panel" data-testid="simulation-result-panel">
    <div className="section-heading compact"><div><h2>仿真结果</h2><small>最近一次 hfem3d 求解的完整记录</small></div></div>

    <div className="sim-result-summary">
      <p><strong>状态</strong><span className={`sim-status-${run.status}`}>{statusLabel[run.status] ?? run.status}</span></p>
      <p><strong>运行编号</strong><span>{run.runId.slice(0, 13)}…</span></p>
      <p><strong>网格任务</strong><span>{run.jobId?.slice(0, 20) ?? "—"}</span></p>
      <p><strong>开始</strong><span>{fmtTime(run.startedAt)}</span></p>
      <p><strong>结束</strong><span>{fmtTime(run.finishedAt)}</span></p>
      <p><strong>频点</strong><span>{run.completed ?? 0} / {run.total ?? 0}</span></p>
    </div>

    {run.error && <p className="property-error" role="alert">{run.error}</p>}

    {result && <div className="sim-result-output">
      <h3>结果输出</h3>
      <div className="sim-result-summary">
        <p><strong>求解器</strong><span>{result.solver ?? "hfem3d"} {result.solver_version ?? ""}</span></p>
        <p><strong>节点 / 四面体</strong><span>{result.nodes ?? "—"} / {result.tetrahedra ?? "—"}</span></p>
        <p><strong>端口</strong><span>{result.ports?.join("、") ?? "—"}</span></p>
        <p><strong>通道数</strong><span>{result.channelCount ?? "—"}</span></p>
      </div>
      {result.frequencies_hz && result.frequencies_hz.length > 0 && firstRow && <table className="hfem3d-result-table">
        <thead><tr><th>频率 (GHz)</th>{(result.ports ?? []).map((_, i) => <th key={i}>|S1,{i + 1}|</th>)}</tr></thead>
        <tbody>{result.frequencies_hz.map((f, i) => <tr key={f}><td>{ghz(f)}</td>{(result.ports ?? []).map((_, j) => <td key={j}>{firstRow[i]?.[j]?.toPrecision(6) ?? "—"}</td>)}</tr>)}</tbody>
      </table>}
    </div>}

    <div className="sim-result-log">
      <h3>求解过程日志</h3>
      {log.length ? <ol className="sim-log-list" aria-label="求解过程日志">{log.map((entry, index) => <li key={index}><small>{fmtTime(entry.at).slice(11)}</small><span>{entry.text}</span></li>)}</ol> : <p className="panel-copy">无过程日志（旧记录或尚未开始求解）。</p>}
    </div>
  </section>;
}
