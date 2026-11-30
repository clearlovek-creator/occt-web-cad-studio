import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { PI_SOURCE, piSourcePaths, piSourceProblem } from '../gateway/pi-source-runtime.mjs';

const workspace = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const checkOnly = args.length === 1 && args[0] === '--check';
if (args.length && !checkOnly) throw Error('Usage: npm run setup:pi [-- --check]');
const source = piSourcePaths(workspace);
const [major, minor] = process.versions.node.split('.').map(Number);
const env = process.env;

function invoke(program, parameters, {cwd, timeout, capture = false, environment = env} = {}) {
  const result = spawnSync(program, parameters, {cwd, timeout, env:environment, windowsHide:true, stdio:capture?'pipe':'inherit', encoding:'utf8'});
  if (result.error || result.status !== 0) {
    const message = result.error?.message || (capture?String(result.stderr||'').trim().slice(-1200):'');
    throw Error(`${path.basename(program)} 执行失败${message?' · '+message:''}`);
  }
  return result.stdout?.trim();
}

function verifyCli() {
  const after = piSourceProblem(source);
  if (after) throw Error(after.error);
  const version = invoke(process.execPath, [source.cliPath,source.entry,'--version'], {
    cwd:source.root, timeout:45000, capture:true,
    environment:{...env,PI_OFFLINE:'1',PI_SKIP_VERSION_CHECK:'1',TSX_TSCONFIG_PATH:source.tsconfig},
  });
  if (!version?.split(/\r?\n/).includes(PI_SOURCE.version)) throw Error('Pi CLI 版本确认失败。');
}

async function installSource() {
  const parent = path.dirname(source.root);
  fs.mkdirSync(parent, {recursive:true});
  const staging = fs.mkdtempSync(path.join(parent,'.pi-sdk-setup-'));
  try {
    const response = await fetch(PI_SOURCE.archive, {signal:AbortSignal.timeout(120000)});
    if (!response.ok || !response.body) throw Error('下载 Pi 官方源码包失败，HTTP '+response.status);
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > PI_SOURCE.bytes) throw Error('Pi 源码包超出固定大小。');
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks,size);
    if (size !== PI_SOURCE.bytes || createHash('sha256').update(bytes).digest('hex') !== PI_SOURCE.sha256) {
      throw Error('Pi 官方源码包校验失败，未解压或执行。');
    }
    const archive = path.join(staging,'pi-source.tar.gz');
    fs.writeFileSync(archive,bytes,{flag:'wx'});
    invoke('tar',['-xzf',archive,'-C',staging],{timeout:60000});
    const extracted = path.join(staging,PI_SOURCE.archiveRoot);
    if (!fs.statSync(path.join(extracted,'packages','ai','src','providers','data','.manifest.json'),{throwIfNoEntry:false})?.isFile()) {
      throw Error('Pi 源码包缺少官方模型数据。');
    }
    if (fs.existsSync(source.root)) throw Error('目标目录已存在，未覆盖 '+source.root);
    fs.renameSync(extracted,source.root);
  } finally {
    fs.rmSync(staging,{recursive:true,force:true});
  }
}

try {
  if (major < 22 || major === 22 && minor < 19) throw Error('Pi Agent 需要 Node.js 22.19 或更新版本。');
  if (!checkOnly && !fs.existsSync(source.root)) {
    console.log('安装 Pi '+PI_SOURCE.tag+' 到 '+source.root);
    await installSource();
  }
  const problem = piSourceProblem(source);
  if (problem?.code === 'PI_SDK_SOURCE_MISSING') throw Error(problem.error);
  const sdk = JSON.parse(fs.readFileSync(source.packagePath,'utf8'));
  if (sdk.name !== PI_SOURCE.packageName || sdk.version !== PI_SOURCE.version) {
    throw Error('此目录不是已验证的 Pi '+PI_SOURCE.tag+'。不会改写现有目录，请用 PI_SDK_ROOT 指定其他安装位置。');
  }
  try {
    verifyCli();
  } catch (error) {
    if (checkOnly) throw error;
    if (!process.env.npm_execpath) throw Error('请使用 npm run setup:pi，以便使用当前 npm 安装锁定依赖。');
    console.log('安装 Pi 锁定依赖，或修复不完整的 node_modules。');
    invoke(process.execPath, [process.env.npm_execpath,'ci','--ignore-scripts','--no-audit','--no-fund'], {cwd:source.root,timeout:300000});
    try { verifyCli(); }
    catch(error) {
      if(!fs.existsSync(path.join(source.root,'packages','ai','src','providers','data','.manifest.json')))
        throw Error('该源码目录没有官方发布包内的模型数据。请通过 PI_SDK_ROOT 选择一个尚未创建的目录，再运行 npm run setup:pi。');
      throw error;
    }
  }
  console.log('Pi Agent '+PI_SOURCE.version+' 就绪 · '+source.root);
} catch (error) {
  console.error('Pi Agent 准备失败 · '+error.message);
  process.exitCode = 1;
}
