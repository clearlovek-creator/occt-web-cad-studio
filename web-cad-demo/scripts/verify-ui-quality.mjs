import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { withUiQualityBrowser } from '../tests/helpers/ui-quality-browser.mjs';

const engine = process.env.WORKBENCH_UI_ENGINE || 'chromium';
assert.ok(['chromium', 'firefox', 'webkit'].includes(engine), `Unsupported workbench browser: ${engine}`);
const defaultArtifacts = engine === 'chromium' ? 'regression' : `regression-${engine}`;
const artifacts = path.resolve(process.env.WORKBENCH_UI_QUALITY_ARTIFACTS || `.artifacts/ui-quality/${defaultArtifacts}`);
fs.mkdirSync(artifacts, { recursive: true });

const passed = [];
await withUiQualityBrowser(async ({ page, api, workbench, withZoom, withPage, browserVersion }) => {
  console.log(`Testing ${engine} ${browserVersion}`);
  const problems = { page: [], console: [], network: [] };
  const expectedFailures = [];
  const rendering = {};
  const monitor = (target) => {
    target.on('pageerror', error => problems.page.push(error.message));
    target.on('console', message => { if (message.type() === 'error') problems.console.push(message.text()); });
    target.on('response', response => {
      if (response.status() >= 400) problems.network.push(`${response.status()} ${new URL(response.url()).pathname}`);
    });
    target.on('requestfailed', request => {
      const error = request.failure()?.errorText;
      if (error !== 'net::ERR_ABORTED') problems.network.push(`${error} ${new URL(request.url()).pathname}`);
    });
  };
  monitor(page);
  const check = async (name, run) => {
    await run();
    passed.push(name);
    console.log('PASS ' + name);
  };
  const shot = (name, target = page) => target.screenshot({ path: path.join(artifacts, name + '.png'), animations: 'disabled' });
  const focused = (locator) => locator.evaluate(element => element === document.activeElement);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const menu = (name) => page.getByRole('menu', { name, exact: true });
  const group = (name) => page.getByRole('group', { name, exact: true });
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const geometry = page.getByTestId('feature-tree');
  const viewport = page.getByTestId('cad-viewport');
  const construction = button('构造设置');
  const panelSettings = button('面板设置');
  const constructionPanel = group('构造平面设置');
  const panelOptions = group('面板可见性');
  const closeWindow = button('关闭操作窗口');
  const bodyId = await fetch(api + '/commands', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ operation: 'primitive.box', documentId: 'default', parameters: { width: 20, depth: 30, height: 12, reset: true }, inputs: {}, baseRevision: 0 }),
  }).then(async response => {
    const payload = await response.json();
    assert.ok(response.ok && payload.ok, payload.error);
    return payload.bodyId;
  });
  const body = geometry.locator(`[data-body-id="${bodyId}"] .body-tree-label`).first();
  const openViewMenu = async () => {
    await viewport.focus();
    await page.keyboard.press('Shift+F10');
    await menu('视口操作').waitFor();
  };
  async function assertInViewport(locator) {
    await locator.waitFor();
    assert.deepEqual(await locator.evaluate(element => {
      const r = element.getBoundingClientRect(), vv = visualViewport;
      const x = vv?.offsetLeft ?? 0, y = vv?.offsetTop ?? 0;
      const width = vv?.width ?? innerWidth, height = vv?.height ?? innerHeight;
      return [
        r.left >= x - 1 && r.top >= y - 1 && r.right <= x + width + 1 && r.bottom <= y + height + 1,
        element.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
      ];
    }), [true, true], 'Control must be within the visible viewport and receive pointer events');
  }

  try {
    await page.goto(workbench, { waitUntil: 'domcontentloaded' });
    await body.waitFor({ timeout: 30000 });
    await viewport.locator('canvas').waitFor();
    await shot('desktop');

    await check('Ribbon tabs expose their active panel and respond to keyboard navigation', async () => {
      const tabs = page.getByRole('tablist', { name: '功能分类' }).getByRole('tab');
      const names = await tabs.allTextContents();
      assert.ok(names.length >= 11);
      await tab('建模').focus();
      await page.keyboard.press('Home');
      assert.equal(await focused(tab('工程')), true);
      for (const name of names) {
        const active = tab(name);
        assert.equal(await active.getAttribute('aria-selected'), 'true', name);
        const content = page.getByRole('tabpanel', { name });
        assert.ok(await content.getByRole('button').count(), name);
        await page.keyboard.press('ArrowRight');
      }
      assert.equal(await focused(tab('工程')), true);
      await page.keyboard.press('End');
      assert.equal(await focused(tabs.last()), true);
    });

    await check('Anchored controls handle selection, exclusive opening, Escape and click outside', async () => {
      await construction.click();
      await assertInViewport(constructionPanel);
      const plane = constructionPanel.getByLabel('构造平面', { exact: true });
      await plane.focus();
      await page.keyboard.press('ArrowDown');
      assert.equal(await plane.inputValue(), 'XZ');
      await page.keyboard.press('ArrowUp');
      assert.equal(await plane.inputValue(), 'XY');
      await panelSettings.click();
      await constructionPanel.waitFor({ state: 'hidden' });
      await assertInViewport(panelOptions);
      await panelOptions.getByRole('checkbox').first().focus();
      await page.keyboard.press('Escape');
      await panelOptions.waitFor({ state: 'hidden' });
      assert.equal(await focused(panelSettings), true);
      const commandDock = page.getByRole('region', { name: '命令参数' });
      await button('隐藏命令面板').click();
      await commandDock.waitFor({ state: 'hidden' });
      assert.equal(await focused(panelSettings), true);
      await panelSettings.click();
      const menuBounds = await panelOptions.boundingBox();
      await panelOptions.getByRole('checkbox', { name: '命令 / 参数', exact: true }).check();
      await commandDock.waitFor();
      await page.waitForFunction(previous => document.querySelector('#studio-panel-menu').getBoundingClientRect().right < previous - 4, menuBounds.x + menuBounds.width);
      await page.keyboard.press('Escape');
      await panelOptions.waitFor({ state: 'hidden' });
      await construction.click();
      await page.keyboard.press('Tab');
      assert.equal(await focused(constructionPanel.getByLabel('构造坐标系', { exact: true })), true);
      await button('适应窗口').click();
      await constructionPanel.waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: '构造设置', exact: true, expanded: false }).waitFor();
    });

    await check('Tree navigation and context menus support keyboard, pointer and focus return', async () => {
      const project = page.getByTestId('project-tree');
      const search = project.getByRole('searchbox', { name: '查找几何体' });
      await body.focus();
      await page.keyboard.press('ArrowDown');
      assert.equal(await focused(geometry.locator('.feature-tree-label').first()), true);
      await page.keyboard.press('ArrowUp');
      assert.equal(await focused(body), true);
      await page.keyboard.press('Home');
      const first = project.locator('.managed-tree-label').first();
      assert.equal(await focused(first), true);
      await search.fill('this-model-will-not-exist');
      await geometry.getByText('没有匹配的几何或已抑制特征').waitFor();
      await search.fill('');
      await body.waitFor();
      const more = project.getByRole('button', { name: '变量操作', exact: true });
      await more.focus();
      await page.keyboard.press('Shift+F10');
      const treeMenu = menu('变量操作');
      await assertInViewport(treeMenu);
      assert.match(await treeMenu.ariaSnapshot(), /menuitem/);
      await page.keyboard.press('End');
      assert.equal(await focused(treeMenu.getByRole('menuitem').last()), true);
      await page.keyboard.press('Escape');
      await treeMenu.waitFor({ state: 'hidden' });
      assert.equal(await focused(more), true);
      const protectedRow = project.getByRole('button', { name: 'Global操作', exact: true });
      await protectedRow.click();
      const protectedMenu = menu('Global操作');
      assert.equal(await protectedMenu.getByRole('menuitem', { name: /删除/ }).isDisabled(), true);
      await page.keyboard.press('End');
      assert.equal(await protectedMenu.evaluate(popup => popup.contains(document.activeElement) && !document.activeElement.matches(':disabled')), true);
      await page.keyboard.press('Escape');
      await protectedMenu.waitFor({ state: 'hidden' });
      await protectedRow.click();
      await protectedMenu.waitFor();
      await viewport.hover();
      await page.mouse.wheel(0, 80);
      await protectedMenu.waitFor({ state: 'hidden' });
      await openViewMenu();
      const viewMenu = menu('视口操作');
      await page.keyboard.press('End');
      assert.equal(await focused(viewMenu.getByRole('menuitem', { name: '清除选择' })), true);
      await page.keyboard.press('Tab');
      await viewMenu.waitFor({ state: 'hidden' });
      assert.equal(await focused(button('顶视图')), true, 'Tab should continue from the viewport');
      await openViewMenu();
      await page.keyboard.press('Shift+Tab');
      await viewMenu.waitFor({ state: 'hidden' });
      assert.equal(await focused(panelSettings), true);
      const canvas = viewport.locator('canvas');
      const box = await canvas.boundingBox();
      await page.mouse.move(Math.floor(box.x + box.width) - 8, Math.floor(box.y + box.height) - 8);
      await page.mouse.down({ button: 'right' });
      assert.equal(await viewMenu.isVisible(), false, 'The context menu must wait for right-button release');
      await page.mouse.up({ button: 'right' });
      await assertInViewport(viewMenu);
      await shot('viewport-menu');
      await viewMenu.getByRole('menuitem', { name: '体选择 / 框选' }).click();
      await viewMenu.waitFor({ state: 'hidden' });
      assert.equal(await focused(viewport), true);
    });

    await check('Command search owns modal focus and exposes an empty result', async () => {
      const trigger = button('查找命令');
      await trigger.click();
      const dialog = page.getByRole('dialog', { name: '查找命令', exact: true });
      const input = dialog.getByRole('combobox');
      assert.equal(await focused(input), true);
      await trigger.evaluate(button => button.focus());
      assert.equal(await focused(input), true, 'Modal focus prevents focusing the background');
      await input.fill('ui-quality-unknown-command');
      await dialog.getByRole('status').filter({ hasText: '未找到匹配命令' }).waitFor();
      assert.equal(await dialog.getByRole('option').count(), 0);
      assert.equal(await input.getAttribute('aria-activedescendant'), null);
      await input.fill('project.workspaces');
      await page.keyboard.press('ArrowDown');
      const active = dialog.getByRole('option', { name: /恢复工程/, selected: true });
      assert.equal(await active.getAttribute('id'), await input.getAttribute('aria-activedescendant'));
      const snapshot = await dialog.ariaSnapshot();
      assert.match(snapshot, /dialog "查找命令"/);
      assert.match(snapshot, /combobox "命令名称或 ID"/);
      assert.match(snapshot, /option.*恢复工程/);
      fs.writeFileSync(path.join(artifacts, 'command-search.aria.yml'), snapshot + '\n');
      await shot('command-search');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await focused(trigger), true);
    });

    await check('Project save and delete cancellation preserve the isolated project', async () => {
      await tab('工程').click();
      const save = page.locator('[data-command="file.save"]');
      await save.click();
      const naming = page.getByRole('dialog', { name: '保存前命名工程', exact: true });
      const name = naming.getByLabel('工程名称', { exact: true });
      await name.waitFor();
      assert.equal(await focused(name), true);
      const snapshot = await naming.ariaSnapshot();
      assert.match(snapshot, /textbox "工程名称"/);
      assert.match(snapshot, /button "命名并保存" \[disabled\]/);
      fs.writeFileSync(path.join(artifacts, 'save-project.aria.yml'), snapshot + '\n');
      assert.equal(await naming.getByRole('button', { name: '命名并保存' }).isDisabled(), true);
      await name.fill('UI 质量回归工程');
      assert.equal(await naming.getByRole('button', { name: '命名并保存' }).isEnabled(), true);
      await page.setViewportSize({ width: 640, height: 420 });
      await assertInViewport(naming.getByRole('button', { name: '命名并保存' }));
      const modal = await naming.boundingBox();
      assert.ok(Math.abs(modal.x + modal.width / 2 - 320) < 2 && Math.abs(modal.y + modal.height / 2 - 210) < 2);
      await shot('save-narrow');
      await page.keyboard.press('Escape');
      await naming.waitFor({ state: 'hidden' });
      assert.equal(await focused(save), true);
      const titlebarSave = page.locator('.titlebar-actions').getByRole('button', { name: '保存工程', exact: true });
      await titlebarSave.click();
      await naming.waitFor();
      await page.keyboard.press('Escape');
      await naming.waitFor({ state: 'hidden' });
      assert.equal(await focused(titlebarSave), true);
      await page.setViewportSize({ width: 1440, height: 900 });
      await body.click({ button: 'right' });
      const actions = page.getByRole('menu');
      await actions.getByRole('menuitem', { name: /^删除(?: Body)?$/ }).click();
      const deletion = page.getByRole('dialog', { name: /^删除 Body/ });
      await deletion.waitFor();
      assert.equal(await page.locator('[popover]:popover-open').count(), 0);
      await page.keyboard.press('Escape');
      await deletion.waitFor({ state: 'hidden' });
      assert.equal(await body.isVisible(), true);
    });

    await check('Keyboard splitter and operation window preserve usable content and drafts', async () => {
      await body.click();
      await button('对象信息').click();
      await button('几何信息').click();
      await page.getByRole('heading', { name: '几何对象', exact: true }).waitFor();
      await page.locator('.studio-property-section dd').filter({ hasText: bodyId }).first().waitFor();
      const separator = page.getByRole('separator', { name: '调整消息面板高度' });
      await separator.focus();
      await page.keyboard.press('Home');
      const min = Number(await separator.getAttribute('aria-valuemin'));
      assert.equal(Number(await separator.getAttribute('aria-valuenow')), min);
      await page.keyboard.press('ArrowUp');
      assert.ok(Number(await separator.getAttribute('aria-valuenow')) > min);
      const dock = page.getByRole('complementary', { name: '右侧工作区' });
      const dockSplitter = page.getByRole('separator', { name: 'Resize command dock width' });
      const previousDockWidth = (await dock.boundingBox()).width;
      await dockSplitter.press('ArrowLeft');
      await page.waitForFunction(width => document.querySelector('.studio-right-dock').getBoundingClientRect().width > width, previousDockWidth);
      const splitterBounds = await dockSplitter.boundingBox();
      const dockBounds = await dock.boundingBox();
      assert.ok(splitterBounds.x + splitterBounds.width <= dockBounds.x + 1, 'The splitter must stay between the viewport and the command dock');
      await dockSplitter.press('ArrowRight');
      await page.locator('[data-command="project.workspaces"]').click();
      const editor = page.getByTestId('operation-window');
      const search = editor.getByLabel('查找工程', { exact: true });
      await search.fill('保留已输入搜索词');
      await button('最小化操作窗口').click();
      const topView = button('顶视图');
      await assertInViewport(topView);
      await topView.click();
      await button('展开操作窗口').click();
      const header = editor.locator('.operation-window-header');
      const caption = header.locator('strong');
      const before = await editor.boundingBox(), title = await caption.boundingBox();
      await page.evaluate(() => window.getSelection().removeAllRanges());
      await page.mouse.move(title.x + 10, title.y + 6);
      await page.mouse.down();
      await page.mouse.move(title.x - 170, title.y + 20, { steps: 5 });
      await page.mouse.up();
      await page.waitForFunction(x => document.querySelector('[data-testid="operation-window"]').getBoundingClientRect().x < x - 20, before.x);
      assert.equal(await page.evaluate(() => window.getSelection().toString()), '');
      await button('最小化操作窗口').click();
      assert.equal(await search.isVisible(), false);
      await assertInViewport(topView);
      await topView.click();
      await button('展开操作窗口').click();
      assert.equal(await search.inputValue(), '保留已输入搜索词');
      await closeWindow.click();
    });

    await check('Narrow and short windows retain panel controls and scroll ownership', async () => {
      for (const [width, height] of [[1920, 1080], [1280, 720], [1024, 576], [800, 480], [700, 850], [640, 420], [480, 360]]) {
        await page.setViewportSize({ width, height });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        const regions = await page.locator('.workbench').evaluate(workbench => {
          const bounds = name => workbench.querySelector(name).getBoundingClientRect();
          const stage = bounds('.center-stage'), model = bounds('.viewport-panel'), output = bounds('.output-dock');
          const dock = bounds('.studio-right-dock'), tree = bounds('.project-dock');
          return { model: model.toJSON(), output: output.toJSON(), stage: stage.toJSON(), dock: dock.toJSON(), tree: tree.toJSON() };
        });
        assert.ok(regions.model.bottom <= regions.output.top + 1, JSON.stringify(regions));
        if (width <= 700) {
          assert.ok(regions.output.bottom <= regions.dock.top + 1 && regions.dock.bottom <= regions.tree.top + 1, JSON.stringify(regions));
        }
        await construction.click();
        await assertInViewport(constructionPanel);
        const align = constructionPanel.getByRole('button', { name: '正视构造面' });
        await align.scrollIntoViewIfNeeded();
        await assertInViewport(align);
        if (width === 480) await shot('construction-short');
        await page.keyboard.press('Escape');
        await constructionPanel.waitFor({ state: 'hidden' });
        assert.equal(await focused(construction), true);
        await panelSettings.click();
        await assertInViewport(panelOptions);
        await page.keyboard.press('Escape');
        await panelOptions.waitFor({ state: 'hidden' });
      }
    });

    await check('Opening docked parameters brings the editor into view in a short window', async () => {
      await page.setViewportSize({ width: 640, height: 420 });
      await tab('建模').click();
      const trigger = page.locator('[data-command="primitive.box"]');
      await trigger.click();
      await assertInViewport(closeWindow);
      await page.keyboard.press('Escape');
      await closeWindow.waitFor({ state: 'hidden' });
      assert.equal(await focused(trigger), true);
    });

    if (engine === 'chromium') await check('Browser visual zoom keeps anchored controls within the visual viewport', async () => {
      await page.setViewportSize({ width: 1024, height: 900 });
      const cdp = await page.context().newCDPSession(page);
      try {
        for (const pageScaleFactor of [1.25, 1.5, 2]) {
          await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor });
          assert.equal(await page.evaluate(() => visualViewport.scale), pageScaleFactor);
          await construction.evaluate(trigger => trigger.click());
          await assertInViewport(constructionPanel);
          await construction.focus();
          await page.keyboard.press('Escape');
        }
      } finally {
        await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
        await cdp.detach();
      }
    });

    if (engine === 'chromium') await check('Native Chromium page zoom changes layout and preserves critical controls', async () => {
      for (const zoom of [1.25, 1.5, 2]) await withZoom(zoom, async zoomPage => {
        monitor(zoomPage);
        await zoomPage.goto(workbench, { waitUntil: 'domcontentloaded' });
        await zoomPage.getByTestId('cad-viewport').locator('canvas').waitFor();
        const layout = await zoomPage.evaluate(() => ({
          dpr: devicePixelRatio, width: innerWidth, documentWidth: document.documentElement.scrollWidth, visualScale: visualViewport.scale,
        }));
        assert.ok(Math.abs(layout.dpr - zoom) < 0.01, JSON.stringify(layout));
        assert.ok(Math.abs(layout.width - 1440 / zoom) < 2 && layout.documentWidth <= layout.width, JSON.stringify(layout));
        assert.equal(layout.visualScale, 1);
        const projection = zoomPage.getByLabel('投影方式', { exact: true });
        await assertInViewport(projection);
        assert.equal(await projection.evaluate(select => {
          const control = select.getBoundingClientRect(), group = select.closest('.view-tabs').getBoundingClientRect();
          return control.right <= group.right && control.bottom <= group.bottom && control.top >= group.top;
        }), true);
        const trigger = zoomPage.getByRole('button', { name: '构造设置', exact: true });
        await trigger.click();
        const popup = zoomPage.getByRole('group', { name: '构造平面设置' });
        await assertInViewport(popup);
        await shot('browser-zoom-' + Math.round(zoom * 100), zoomPage);
        await zoomPage.keyboard.press('Escape');
        assert.equal(await focused(trigger), true);
        await zoomPage.getByRole('button', { name: '查找命令', exact: true }).click();
        await assertInViewport(zoomPage.getByRole('combobox', { name: '命令名称或 ID', exact: true }));
      });
    });

    await check('A failed save is visible and retry downloads a valid backup in the isolated project', async () => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await tab('工程').click();
      const save = page.locator('[data-command="file.save"]');
      const title = 'UI 质量测试工程';
      const errorText = '测试工程状态暂时不可读取';
      const documentId = await page.locator('main.cad-shell').getAttribute('data-document-id');
      const endpoint = '/api/projects/' + encodeURIComponent(documentId);
      const before = structuredClone(problems);
      await page.route('**' + endpoint, route => route.fulfill({
        status: 503,
        headers: { 'access-control-allow-origin': new URL(workbench).origin },
        json: { ok: false, error: errorText },
      }), { times: 1 });
      await save.click();
      await page.locator('#workbench-messages').getByText(errorText, { exact: true }).waitFor();
      assert.equal(await body.isVisible(), true);
      assert.deepEqual(problems.network.slice(before.network.length), ['503 ' + endpoint]);
      const knownConsole = problems.console.slice(before.console.length);
      assert.ok(knownConsole.length <= 1 && knownConsole.every(message => /503|Service Unavailable/.test(message)), JSON.stringify(knownConsole));
      expectedFailures.push({ network: problems.network.pop(), console: problems.console.splice(before.console.length) });
      await save.click();
      const prompt = page.getByRole('dialog', { name: '保存前命名工程' });
      await prompt.getByLabel('工程名称').fill(title);
      const downloaded = page.waitForEvent('download');
      await prompt.getByRole('button', { name: '命名并保存' }).click();
      const backup = await downloaded;
      assert.equal(await backup.failure(), null);
      assert.match(backup.suggestedFilename(), /^UI 质量测试工程.*\.cadproj$/);
      assert.ok(fs.statSync(await backup.path()).size > 100);
      const project = await fetch(api + '/projects/' + documentId).then(response => response.json());
      assert.equal(project.project.name, title);
      assert.equal(await body.isVisible(), true);
    });

    await check('The STEP file chooser appends real geometry and its report can be hidden and restored', async () => {
      const documentId = await page.locator('main.cad-shell').getAttribute('data-document-id');
      const exported = await fetch(api + '/documents/' + documentId + '/exports/step', { method: 'POST' }).then(response => response.json());
      assert.equal(exported.ok, true, exported.error);
      const file = await fetch(new URL(exported.downloadUrl, api));
      assert.equal(file.ok, true);
      const buffer = Buffer.from(await file.arrayBuffer());
      assert.match(buffer.toString('utf8', 0, 80), /ISO-10303-21/);
      const before = await geometry.locator('[data-body-id]').count();
      const chooser = page.waitForEvent('filechooser');
      await page.locator('[data-command="file.importStep"]').click();
      await (await chooser).setFiles({ name: 'ui-quality.step', mimeType: 'application/step', buffer });
      const report = page.getByTestId('step-import-status');
      await page.locator('[data-testid="step-import-status"][data-phase="complete"]').waitFor({ timeout: 45000 });
      assert.equal(await report.getByText('ui-quality.step', { exact: true }).isVisible(), true);
      await page.waitForFunction(count => document.querySelectorAll('[data-testid="feature-tree"] [data-body-id]').length === count + 1, before);
      assert.equal(await body.isVisible(), true);
      await report.getByRole('button', { name: '隐藏 STEP 导入报告' }).click();
      await report.waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: /^显示 STEP 导入报告/ }).click();
      await report.waitFor();
      await page.waitForFunction(expected => {
        const view = document.querySelector('[data-testid="cad-viewport"]');
        return Number(view?.dataset.attachedBodies) === expected &&
          Number(view?.dataset.visibleBodies) === expected &&
          Number(view?.dataset.renderedTriangles) > 0;
      }, before + 1);
      const pixels = await viewport.evaluate(node => {
        node.dispatchEvent(new Event('cad:verify-frame'));
        return Number(node.dataset.renderedBodyPixels);
      });
      assert.ok(pixels > 100, `Expected visible model pixels after STEP import, received ${pixels}`);
      rendering.stepBodyPixels = pixels;
      const canvasImage = await viewport.locator('canvas').screenshot({ path: path.join(artifacts, 'step-import-canvas.png') });
      const compositedPixels = await page.evaluate(async png => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + png;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 128;
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const { data } = context.getImageData(32, 32, 64, 64);
        let modelPixels = 0;
        for (let index = 0; index < data.length; index += 4) {
          const [red, green, blue] = data.subarray(index, index + 3);
          // The fixture has a blue-gray Body against the light construction grid.
          if (red < 180 && green - red >= 8 && blue - green >= 10) modelPixels++;
        }
        return modelPixels;
      }, canvasImage.toString('base64'));
      rendering.stepCompositedPixels = compositedPixels;
      assert.ok(compositedPixels > 100, `Expected the STEP model in the composited viewport, received ${compositedPixels} pixels`);
      await shot('step-import-complete');
    });

    await check('Emulated touch activates controls, dismisses overlays and cancels without deleting', async () => {
      await withPage({ viewport: { width: 640, height: 700 }, hasTouch: true }, async touch => {
        monitor(touch);
        await touch.addInitScript(() => {
          document.addEventListener('pointerdown', event => {
            document.documentElement.dataset.lastPointerType = event.pointerType;
          }, true);
        });
        await touch.goto(workbench, { waitUntil: 'domcontentloaded' });
        const model = touch.getByTestId('feature-tree').locator(`[data-body-id="${bodyId}"]`);
        await model.waitFor();
        assert.equal(await touch.evaluate(() => matchMedia('(pointer: coarse)').matches), true);
        await assertInViewport(touch.getByRole('button', { name: '参数建模', exact: true }));
        const construct = touch.getByRole('button', { name: '构造设置', exact: true });
        await assertInViewport(construct);
        const panel = touch.getByRole('group', { name: '构造平面设置' });
        await construct.tap();
        assert.equal(await touch.locator('html').getAttribute('data-last-pointer-type'), 'touch');
        await assertInViewport(panel);
        await touch.getByRole('button', { name: '适应窗口', exact: true }).tap();
        await panel.waitFor({ state: 'hidden' });
        await touch.getByRole('button', { name: '构造设置', exact: true, expanded: false }).waitFor();

        const settings = touch.getByRole('button', { name: '面板设置', exact: true });
        const options = touch.getByRole('group', { name: '面板可见性' });
        const commands = options.getByRole('checkbox', { name: '命令 / 参数', exact: true });
        const dock = touch.getByRole('region', { name: '命令参数' });
        await settings.tap();
        await assertInViewport(options);
        await commands.tap();
        await dock.waitFor({ state: 'hidden' });
        await commands.tap();
        await dock.waitFor();
        await shot('touch-panels', touch);
        await touch.getByRole('button', { name: '适应窗口', exact: true }).tap();
        await options.waitFor({ state: 'hidden' });

        const modelActions = model.locator(':scope > .managed-tree-row > .tree-more');
        await modelActions.scrollIntoViewIfNeeded();
        await assertInViewport(modelActions);
        await modelActions.tap();
        const actions = touch.getByRole('menu');
        await assertInViewport(actions);
        await actions.getByRole('menuitem', { name: /^删除(?: Body)?$/ }).tap();
        const dialog = touch.getByRole('dialog', { name: /^删除 Body/ });
        await assertInViewport(dialog.getByRole('button', { name: '取消', exact: true }));
        await shot('touch-delete-confirmation', touch);
        await dialog.getByRole('button', { name: '取消', exact: true }).tap();
        await dialog.waitFor({ state: 'hidden' });
        assert.equal(await model.isVisible(), true);

        if (engine === 'chromium') {
          const view = touch.getByTestId('cad-viewport');
          const canvas = view.locator('canvas');
          await canvas.scrollIntoViewIfNeeded();
          const box = await canvas.boundingBox();
          const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
          const cameraDistance = () => view.evaluate(node => {
            node.dispatchEvent(new Event('cad:verify-frame'));
            const [px, py, pz, tx, ty, tz] = JSON.parse(node.dataset.cameraPose);
            return Math.hypot(px - tx, py - ty, pz - tz);
          });
          const previous = await cameraDistance();
          const cdp = await touch.context().newCDPSession(touch);
          const contacts = gap => [{ x: x - gap, y, id: 0 }, { x: x + gap, y, id: 1 }];
          try {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: contacts(25) });
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: contacts(50) });
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: contacts(75) });
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          } finally {
            await cdp.detach();
          }
          assert.ok(await cameraDistance() < previous * 0.9, 'Pinching out should move the perspective camera closer');
          assert.equal(await touch.getByRole('menu', { name: '视口操作' }).isVisible(), false);
          await shot('touch-pinch', touch);
        }
      });
    });

    assert.deepEqual(problems, { page: [], console: [], network: [] });
  } catch (error) {
    await shot('failure').catch(screenshotError => console.error('Failure screenshot unavailable:', screenshotError.message));
    throw error;
  } finally {
    fs.writeFileSync(path.join(artifacts, 'result.json'), JSON.stringify({ engine, browserVersion, passed, problems, expectedFailures, rendering }, null, 2) + '\n');
  }
}, { engine, headed: process.env.WORKBENCH_UI_HEADED === '1' });
console.log(`PASS ${passed.length} scenarios. Evidence: ${artifacts}`);
