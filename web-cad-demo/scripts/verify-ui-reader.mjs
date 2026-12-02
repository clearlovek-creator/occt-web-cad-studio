import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { withUiQualityBrowser } from '../tests/helpers/ui-quality-browser.mjs';

const log = process.env.WORKBENCH_NVDA_LOG;
assert.ok(log && fs.existsSync(log), 'Start NVDA with --debug-logging and set WORKBENCH_NVDA_LOG to its log file.');
const engine = process.env.WORKBENCH_UI_ENGINE || 'chromium';
const artifacts = path.resolve(process.env.WORKBENCH_UI_QUALITY_ARTIFACTS || `.artifacts/ui-quality/reader-${engine}`);
fs.mkdirSync(artifacts, { recursive: true });
const evidence = [];

async function heard(name, phrases, action, timeout = 8000) {
  const offset = fs.statSync(log).size;
  await action();
  const deadline = Date.now() + timeout;
  let speech;
  do {
    speech = fs.readFileSync(log).subarray(offset).toString('utf8').split(/\r?\n/)
      .filter(line => line.startsWith('Speaking '))
      .filter(line => phrases.some(phrase => line.includes(phrase)));
    if (phrases.every(phrase => speech.some(line => line.includes(phrase)))) {
      evidence.push({ name, speech });
      console.log('PASS ' + name);
      return;
    }
    await delay(150);
  } while (Date.now() < deadline);
  throw Error(`NVDA did not announce ${name}. Expected: ${phrases.join(', ')}. Heard: ${speech.join(' | ')}`);
}

await withUiQualityBrowser(async ({ page, api, workbench, browserVersion }) => {
  try {
    const response = await fetch(api + '/commands', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operation: 'primitive.box', documentId: 'default', parameters: { width: 20, depth: 30, height: 12, reset: true }, inputs: {}, baseRevision: 0 }),
    });
    const model = await response.json();
    assert.ok(response.ok && model.ok, model.error);
    await page.goto(workbench, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('feature-tree').locator(`[data-body-id="${model.bodyId}"] .body-tree-label`).first().waitFor();
    await page.evaluate(() => { document.title = 'OCCT Web Studio - NVDA verification'; });
    await page.bringToFront();
    console.log('Waiting for the NVDA verification window to receive desktop focus.');
    await page.waitForFunction(() => document.hasFocus(), undefined, { timeout: 45000 });

    const search = page.getByRole('button', { name: '查找命令', exact: true });
    await heard('Command search trigger', ['查找命令'], () => search.focus(), 45000);
    const commandDialog = page.getByRole('dialog', { name: '查找命令' });
    const input = commandDialog.getByRole('combobox');
    await heard('Command search dialog title', ['查找命令'], () => page.keyboard.press('Enter'));
    await commandDialog.waitFor();
    assert.equal(await input.evaluate(field => field === document.activeElement), true);
    await heard('Search field name in the dialog', ['命令名称或 ID'], async () => {
      await commandDialog.getByRole('button', { name: '关闭弹窗', exact: true }).focus();
      await page.keyboard.press('Tab');
    });
    await heard('Live no-match announcement', ['未找到匹配命令'], () => input.fill('ui-quality-unknown-command'));
    await input.fill('project.workspaces');
    await heard('Focused command result', ['恢复工程'], () => page.keyboard.press('ArrowDown'));
    await heard('Search Escape restores the trigger announcement', ['查找命令'], () => page.keyboard.press('Escape'));
    await commandDialog.waitFor({ state: 'hidden' });
    assert.equal(await search.evaluate(button => button === document.activeElement), true);

    await page.getByRole('tab', { name: '工程', exact: true }).click();
    const save = page.locator('[data-command="file.save"]');
    await save.focus();
    const naming = page.getByRole('dialog', { name: '保存前命名工程' });
    await heard('Save dialog, field label and description', ['保存前命名工程', '工程名称', '保存时将用此名称生成备份文件'], () => page.keyboard.press('Enter'));
    await naming.getByRole('textbox', { name: '工程名称' }).waitFor();
    await page.keyboard.press('Escape');
    await naming.waitFor({ state: 'hidden' });
    assert.equal(await save.evaluate(button => button === document.activeElement), true);
  } finally {
    fs.writeFileSync(path.join(artifacts, 'result.json'), JSON.stringify({ engine, browserVersion, evidence }, null, 2) + '\n');
  }
}, { engine, headed: true });
