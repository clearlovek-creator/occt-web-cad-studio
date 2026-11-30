import fs from 'node:fs';
import path from 'node:path';

export const PI_SOURCE = Object.freeze({
  archive: 'https://github.com/earendil-works/pi/releases/download/v0.84.2/pi-0.84.2-source.tar.gz',
  archiveRoot: 'pi-0.84.2',
  bytes: 6189106,
  sha256: '96a9efad258fa6fa89f661bbf830c356dd3baf6cd06c6543ce4e8253c143460e',
  tag: 'v0.84.2',
  version: '0.84.2',
  packageName: '@earendil-works/pi-coding-agent',
});

export function piSourcePaths(workbench, env = process.env) {
  const root = env.PI_SDK_ROOT ? path.resolve(env.PI_SDK_ROOT) : path.resolve(workbench, '../pi');
  return {
    root,
    cliPath: path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
    entry: path.join(root, 'packages', 'coding-agent', 'src', 'cli.ts'),
    packagePath: path.join(root, 'packages', 'coding-agent', 'package.json'),
    tsconfig: path.join(root, 'tsconfig.json'),
  };
}

const isFile = file => fs.statSync(file, {throwIfNoEntry:false})?.isFile() === true;

export function piSourceProblem(source) {
  if (![source.entry, source.packagePath, source.tsconfig, path.join(source.root, 'package-lock.json')].every(isFile)) {
    return {code:'PI_SDK_SOURCE_MISSING', error:'缺少 Pi Agent 源码。请在 web-cad-demo 目录运行 npm run setup:pi；使用已有 SDK 时请核对 PI_SDK_ROOT。'};
  }
  if (!isFile(source.cliPath)) {
    return {code:'PI_SDK_DEPENDENCIES_MISSING', error:'Pi Agent 依赖未安装。请在 web-cad-demo 目录运行 npm run setup:pi。'};
  }
  return null;
}
