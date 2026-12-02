---
name: web-ui-quality
description: 审查、修复和验证 OCCT Web Studio 工作台的布局、浮层、键盘、焦点、表单和交互回归。适用于工作台公共组件和 CAD 工程操作的界面改动。
---

# Web UI Quality

1. 读取项目根目录的 `DESIGN.md`、`INTERACTION.md` 和 `UI-AUDIT-REPORT.md`。通过 `app/page.tsx`、`app/CadDemo.tsx`、`app/workbench/ribbon-catalog.ts` 定位工作台入口和相关业务面板。
2. 从测试矩阵选取适用场景。先用 Playwright 复现并保存证据。组合检查 DOM 边界、实际命中、可访问名称、焦点、截图及浏览器／请求错误。用隔离工程，保留异常状态、待处理任务和旧草稿场景的业务语义。
3. 共性缺陷在 `WorkbenchDialog`、`WorkbenchPopover`、`OperationWindow` 或所属布局层修复。沿用原生按钮与选择框、现有 React 组件、设计令牌和命令入口。关掉浮层后验证 Tab 与 Esc，检查禁用项、窄窗、放大和长内容。
4. 执行 `npm run test:ui:quality`，再执行矩阵里的受影响专项。核对当前前端、隔离网关和原生测试运行时的身份。审核截图及 Console／Network 结果，并记录尚未验证的场景。
