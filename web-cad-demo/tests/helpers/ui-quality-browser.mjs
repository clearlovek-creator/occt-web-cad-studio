import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, firefox, webkit } from 'playwright';
import { backendTestArguments } from './backend-test-runtime.mjs';
import { stopTestChild } from './stop-test-child.mjs';
import { routeGeometryApi } from '../../scripts/browser-api-route.cjs';

const root = path.resolve(import.meta.dirname, '../..');

async function withBrowserZoom(zoom, executablePath, viewport, run) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-ui-zoom-'));
  let context;
  try {
    const directory = path.join(profile, 'Default');
    fs.mkdirSync(directory);
    // Chrome stores default browser zoom by storage partition. The default
    // partition has an empty relative path and is encoded as the key "x".
    const level = Math.log(zoom) / Math.log(1.2);
    fs.writeFileSync(path.join(directory, 'Preferences'), JSON.stringify({ partition: { default_zoom_level: { x: level } } }));
    context = await chromium.launchPersistentContext(profile, {
      executablePath: executablePath || chromium.executablePath(),
      viewport,
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    await run(context.pages()[0]);
  } finally {
    await context?.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

async function availablePort() {
  const socket = net.createServer();
  await new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', resolve);
  });
  const { port } = socket.address();
  await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  return port;
}

async function waitForHttp(url, service) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline && !service.failed()) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2500) });
      if (response.ok) return;
    } catch {
      // The local service may still be starting.
    }
    await delay(220);
  }
  throw Error(`Service failed to start at ${url}\n${service.log()}`);
}

export async function withUiQualityBrowser(run, {
  engine = 'chromium', viewport = { width: 1440, height: 900 }, headed = false,
} = {}) {
  const browserType = new Map([['chromium', chromium], ['firefox', firefox], ['webkit', webkit]]).get(engine);
  assert.ok(browserType, `Unsupported workbench browser: ${engine}`);
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-ui-quality-'));
  const processes = [];
  const start = (args, env) => {
    const child = spawn(process.execPath, args, { cwd: root, env: { ...process.env, ...env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    processes.push(child);
    let log = '', error;
    child.on('error', reason => { error = reason; log += reason.message; });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log = (log + chunk).slice(-10000); });
    return { failed: () => error || child.exitCode !== null, log: () => log };
  };
  let browser;
  try {
    const frontendPort = process.env.WORKBENCH_URL ? null : await availablePort();
    const workbench = process.env.WORKBENCH_URL || `http://127.0.0.1:${frontendPort}/`;
    const gatewayPort = await availablePort();
    const api = `http://127.0.0.1:${gatewayPort}/api`;
    const gateway = start(backendTestArguments(root), { GEOMETRY_HOST: '127.0.0.1', GEOMETRY_PORT: String(gatewayPort), GEOMETRY_DATA_DIR: data, WEB_ORIGIN: new URL(workbench).origin });
    await waitForHttp(api + '/health', gateway);
    if (frontendPort) {
      const frontend = start(['node_modules/vinext/dist/cli.js', 'dev', '--hostname', '127.0.0.1', '--port', String(frontendPort)], {
        CAD_FRONTEND_TARGET: 'node',
        NEXT_PUBLIC_CAD_API_MODE: 'direct',
        NEXT_PUBLIC_GEOMETRY_API_URL: api,
        NEXT_PUBLIC_MODELING_AGENT_BACKEND: 'gateway',
      });
      await waitForHttp(workbench, frontend);
    }
    const configuredChrome = process.env.WORKBENCH_CHROME_PATH;
    const windowsChrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
    const executablePath = configuredChrome || (process.platform === 'win32' && fs.existsSync(windowsChrome) ? windowsChrome : undefined);
    const launchOptions = { headless: !headed };
    if (engine === 'chromium') {
      launchOptions.executablePath = executablePath;
      launchOptions.args = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
    }
    browser = await browserType.launch(launchOptions);
    const configurePage = async (page) => {
      page.setDefaultTimeout(12000);
      const isolatedOrigin = new URL(api).origin;
      await page.route(url => url.origin !== isolatedOrigin && (url.pathname === '/api' || url.pathname.startsWith('/api/')),
        route => route.abort('blockedbyclient'));
      await routeGeometryApi(page, api, workbench);
      return page;
    };
    const withPage = async (contextOptions, use) => {
      const context = await browser.newContext({ viewport, acceptDownloads: true, ...contextOptions });
      try {
        await use(await configurePage(await context.newPage()));
      } finally {
        await context.close();
      }
    };
    const withZoom = (zoom, use) => withBrowserZoom(zoom, executablePath, viewport, async (page) => use(await configurePage(page)));
    await withPage({}, page => run({ page, api, workbench, withZoom, withPage, browserVersion: browser.version() }));
  } finally {
    await browser?.close();
    for (const child of processes.reverse()) {
      if (child.pid) await stopTestChild(child);
    }
    assert.equal(path.dirname(data), os.tmpdir());
    fs.rmSync(data, { recursive: true, force: true });
  }
}
