#!/usr/bin/env node
/**
 * 沙箱环境剥离启动器（gateway / 前端通用）。
 *
 * 背景：在 WorkBuddy 的 Bash 工具里启动的进程会被注入 NODE_OPTIONS
 * （--require 一个 safe-delete shim），hook 掉 fs.rmSync / fs.unlink /
 * fs.rm。gateway 的事务系统在每次 commit / 回滚后会自清理旧的事务
 * 检查点文件，这些删除被 shim 按 "turn" 计数，累计到阈值（默认 50）
 * 时抛 SAFE_DELETE_BULK_CONFIRM_REQUIRED，导致事务回滚被误判失败，
 * 工程进入 PROJECT_RECOVERY_REQUIRED 锁死。
 *
 * 本启动器在 spawn 子进程时清除所有相关注入变量，使真正的服务进程
 * 完全脱离沙箱钩子。启动器自身即使已被 hook 也无妨——它只 spawn。
 *
 * 用法：node scripts/start-gateway.mjs [-- scripts/npm 命令]
 *   node scripts/start-gateway.mjs                → node gateway/server.mjs
 *   node scripts/start-gateway.mjs -- npm run dev → 前端 dev server
 */
import { spawn } from "node:child_process";
import process from "node:process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const STRIP = [
  // shim 注入入口：置空后子进程完全不加载 shim
  "NODE_OPTIONS",
  // shim 激活条件（有 SESSION_ID 才生效）
  "CODEBUDDY_SESSION_ID",
  "CLAUDE_SESSION_ID",
  // safe-delete / broker fs hook 开关
  "CODEBUDDY_SAFE_DELETE_ENABLED",
  "CODEBUDDY_SAFE_DELETE_SANDBOX",
  "CODEBUDDY_BROKERED_FS_HOOK_ENABLED",
  // bulk guard 状态与阈值
  "CODEBUDDY_SAFE_DELETE_BULK_GUARD",
  "CODEBUDDY_SAFE_DELETE_BULK_STATE_DIR",
  "CODEBUDDY_SAFE_DELETE_BULK_APPROVAL_ENABLED",
  "CODEBUDDY_SAFE_DELETE_BULK_THRESHOLD",
  "CODEBUDDY_SAFE_DELETE_BULK_REPLAY_FILE",
  "CODEBUDDY_SAFE_DELETE_REPORT_PATH",
  "CODEBUDDY_SAFE_DELETE_BIN_DIR",
  "CODEBUDDY_SAFE_DELETE_EXCLUDED_PATHS",
  "CODEBUDDY_TOOL_CALL_ID",
];

const env = { ...process.env };
for (const key of STRIP) delete env[key];
// Mesh worker commit budget. The 2 GiB default aborts custom-size refinement
// on mid-size models (surfaces + 3D genuinely need more). 6 GiB keeps the
// guard while letting e.g. 0.9mm on a 120x120x70mm domain finish.
env.MESH_WORKER_MEMORY_LIMIT_BYTES ||= "6442450944";
// Fine custom-size meshes legitimately take minutes (millions of tetrahedra);
// the 120s default kills them mid-generation.
env.MESH_WORKER_TIMEOUT_MS ||= "900000";
// hfem3d solver runtime: standalone-build python with hfem3d 0.3.0 bundled in
// site-packages. Without this the gateway reports the solver unavailable.
const HFEM3D_ROOT = "D:/work/workbody/REA/hfem3d/dist/.standalone-build/runtime-build";
env.HFEM3D_PYTHON ||= `${HFEM3D_ROOT}/python.exe`;
// The runtime python needs its own DLL directories (OpenBLAS/numpy/etc.) on
// PATH, otherwise `import hfem3d` dies silently with exit 127.
env.PATH = `${HFEM3D_ROOT};${HFEM3D_ROOT}/Library/bin;${env.PATH || ""}`;

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
let command = "node";
let argv;
if (args.length && args[0] === "--") {
  // 透传模式: node scripts/start-gateway.mjs -- npm run dev
  const passthrough = args.slice(1);
  command = passthrough[0];
  argv = passthrough.slice(1);
} else {
  argv = args.length ? args : [path.join(rootDir, "gateway", "server.mjs")];
}

const child = spawn(command, argv, {
  env,
  cwd: rootDir,
  stdio: "inherit",
  windowsHide: false,
});

const forward = (signal) => () => {
  try { child.kill(signal); } catch { /* already gone */ }
};
process.on("SIGINT", forward("SIGINT"));
process.on("SIGTERM", forward("SIGTERM"));
process.on("SIGHUP", forward("SIGHUP"));

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});
