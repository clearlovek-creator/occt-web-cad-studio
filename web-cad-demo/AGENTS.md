# Web CAD 工作台

## UI 开发与验收

- 修改界面前阅读 [DESIGN.md](DESIGN.md) 和 [INTERACTION.md](INTERACTION.md)。审查或调整工作台公共交互时使用 [Web UI Quality](.agents/skills/web-ui-quality/SKILL.md)。
- 保持命令、模型、工程版本与事务语义。复用已有组件和令牌。确认、非模态窗口、临时菜单分别接入已有公共组件。处理溢出、尺寸和浮层时修正布局、容器或定位规则，避免给局部控件不断累加层级和尺寸补丁。
- 键盘与鼠标路径均需验证。检查焦点可见、顺序、关闭和返回，检查中文长文本、忙碌、禁用、失败和重复操作。涉及工作台布局的改动须验证不同实际桌面窗口或等效 CSS 视口，并记录真实浏览器缩放的测试方式与结果。
- 运行 `npm run typecheck` 与 `npm run test:ui:quality`。根据 [UI 审计报告](UI-AUDIT-REPORT.md) 的测试矩阵选择相关专项。隔离工程写入，避免模型收费调用。验收记录须包含浏览器、尺寸或缩放、可复现步骤、截图或断言，以及 Console／Network 的异常处理方式。
