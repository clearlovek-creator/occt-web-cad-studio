# OCCT Web Studio UI / UX 审计

## 范围与方法

应用入口为 `app/page.tsx`。用户在同一工作台通过标题栏、Ribbon、工程树、视口、右侧命令区和消息区访问各工作流程。清点依据为页面路由、`ribbon-catalog.ts`、`CadDemo.tsx` 的操作窗口和入口，以及已有 `scripts/verify-*`。API 路由、内核算法和外部模型服务通过原有业务测试验证。

审查使用 Impeccable 的工作界面模式和技术审计手册、Web Interface Guidelines 的键盘、可访问名称、输入和溢出规则，以及现有 UI UX Pro Max 指南。Impeccable CLI 4.12.1 读取项目上下文并扫描改动文件。Playwright 记录几何边界、命中测试、可访问性快照、截图和异常请求。

参考资料 [Impeccable](https://github.com/pbakaus/impeccable) · [Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines/blob/main/command.md)

## 页面与交互矩阵

表中“专项”表示项目已有入口。只有下方执行记录列出的结果已在本轮运行。含写入的测试使用隔离网关、临时工程和本地样本。

| 区域或业务 | 正常路径 | 边界、异常和组合 | 验证入口 |
| --- | --- | --- | --- |
| 标题栏与工作台 | 快捷操作、查找、视口跳转、调整面板 | 长项目名、隐藏并恢复、窄窗、修改缩放、仅键盘 | `test:ui:quality`、`test:ui` |
| Ribbon（工程、建模、变换、布尔、特征、网格、检查、修复、分析、测量、视图、数据、工具、扩展） | 进入所有分类，检查命令组、标签、按钮和触发 | 禁用原因、滚动、Tab 顺序、方向键循环、查找无匹配 | `test:ui:quality`、`test:ui` |
| 公共浮层 | 工程树、视口、构造、面板设置；原生选择框 | 贴边、Tab／Shift+Tab、Esc、外部点击、原生选择框、同时打开、嵌套确认 | `test:ui:quality`、`test:ui` |
| 公共窗口 | 参数编辑、模态确认、关闭、最小化、还原、拖动、重定位 | 矮窗、焦点返回、取消时保留工程、草稿、忙碌、提交失败 | `test:ui:quality`、`test:ui` |
| 工程文件与恢复 | 新建、打开、命名、保存、另存、切换、备份、恢复 | 未导出更改、重复提交、后台加载、失败与重试、取消、只读材料 | `test:ui`、`test:ui:loading`、`verify-workspace-switch-ui.mjs`、`verify-project-backup-maintenance-ui.mjs` |
| STEP 与来源 | 导入、导出、来源核对、恢复记录 | 无效文件、实际转换取消、刷新、任务状态过期、原工程保留 | `test:ui:step`、`test:ui:sources`、`test:ui:source-restoration` |
| 视口与拖拽建模 | 投影、标准视图、着色、体面边、拾取、框选、构造、拖拽绘制、参数模式 | 无 Body、后台更新、拖拽取消、Esc、输入法、不可用拾取、模型与面板并用 | `test:ui:quality`、`test:ui`、`test:interaction` |
| 建模、变换和布尔 | 14 种基础体／面、移动和变换、阵列、交并差、分割和特征编辑 | 输入无效、单位和表达式、无有效选择、陈旧快照、草稿留存、撤销重做 | `test:ui`、`test:ui:lifecycle`、`test:ui:references` |
| 生成与拓扑 | 放样、扫掠、构造参考、导入拓扑、历史与引用修复 | 空源、断开的引用、抑制历史、重载、无法确认匹配 | `test:ui:coordinates`、`test:ui:generated`、`test:ui:imported`、`test:ui:constructed`、`test:ui:loft`、`test:ui:loft-holes`、`test:ui:loft-references`、`test:ui:curves`、`test:ui:sweep-references` |
| 工程树、模型树与属性 | 搜索、展开、选择、关联定位、隐藏、外观编辑、属性类型和实例、变量／材料／坐标编辑 | 长名称、空匹配、无效关联、内置记录只读、删除确认、跨标签陈旧写入 | `test:ui:quality`、`test:ui`、`test:ui:property-sets` |
| 网格、质量与仿真 | 边界、尺寸、策略、剖分、质量筛选、结果定位、工程模式与求解入口 | 无几何或任务、重试、取消、迟到应答、压力数据、只读快照 | `test:ui`、`verify-mesh-sizing-ui.mjs`、`verify-mesh-strategy-ui.mjs`、`verify-mesh-catalog-ui.mjs`、`verify-mesh-quality-policy-ui.mjs` |
| 输出与测量 | 消息、日志、表格、测量值、复制、分隔条 | 空表、长错误、极小数、陈旧数据、窄宽、后台执行 | `test:ui:quality`、`test:ui:measurements` |
| AI 与配置 | 显隐、展开思考与结果、配置增删、审批、会话恢复 | 密钥与账户不可用、断线、多个写入端、历史恢复、会话关闭 | `test:ui`、`test:ui:pi-recovery`、`verify-pi-stop-ui.mjs` |
| 环境与兼容 | Chromium、Firefox、WebKit 桌面窗口、无障碍树、Console／Network | 低高度、Chromium 原生缩放、模拟触控点按和捏合、NVDA 播报、实体设备 | `test:ui:quality`、`test:ui:reader` 与真机专项 |

## 问题、根因与处置

| 优先级 | 发现 | 处置和验证 |
| --- | --- | --- |
| P1 | 已部署版 3D 视口菜单按 Tab 后仍显示。工程树菜单、视口菜单和工具条面板分别维护关闭与键盘逻辑 | 统一 `WorkbenchContextMenu`，复用方向键、Esc、Tab／Shift+Tab 和焦点返回；真实浏览器对照 |
| P1 | 工具栏浮层采用绝对定位。视口菜单限制在视口面板，工程树菜单依赖 body portal 与固定高层级。裁剪与关闭规则分散 | 四类临时浮层统一使用浏览器顶层，采用视口限宽、限高、裁剪边界和上下避让。模态继续使用原生 dialog |
| P1 | 保存前读取工程状态时，保存按钮变为禁用，焦点丢失。确认取消后无法回到 Ribbon 命令。样式复位使确认框出现在窗口左上角 | 文件、工程切换和命令搜索显式传递触发控件。公共模态组件在关闭时使用该控件，样式恢复浏览器视口居中 |
| P1 | 浮动测量窗口的关闭控件覆盖“顶视图”，最小化后仍无法点选 | 视口为标准视图控件保留独立行，浮窗使用下方可拖移工作区。专项覆盖实际面、边拾取 |
| P1 | Chromium 200% 页面缩放时，工具条右组挤压投影控件，短视口的辅助提示与标准视图按钮叠放 | 工具条按中心区容器宽度分行。极短视口收起常驻提示，保留拖拽指示。缩放用例检查原生投影选择框完整显示 |
| P1 | 700 px 及以下，窄窗网格按剩余高度压缩中心轨道。外侧命令区和工程树叠在消息与视口上。停靠属性窗口的标题栏随长列表滚走 | 窄窗轨道按实际内容高度顺排，由工作台负责纵向滚动。高度不足时消息区先收缩，工具条保留完整行。停靠窗标题栏固定在编辑区上方，由内容区独立滚动 |
| P1 | 640×420 窗口从 Ribbon 打开停靠编辑器，焦点进入窗口，但关闭按钮仍位于 y=657 的屏外位置 | 打开停靠编辑器时将标题栏滚入可见区域，退出后焦点回到命令。通过实际点击区域验收 |
| P1 | STEP 来源报告和消息同时存在时，900×700 窗口的浮动报告正文被压到约 30 px，滚动后仍无法完整查看一条记录 | 中心网格在非模态浮窗打开时为编辑和阅读留出最小区域。中心区高度不足时可以继续滚动查看任务和消息。900×700 与 640×700 长记录场景通过 |
| P2 | 工程树标签缺少连续键盘导航，标题栏关闭面板后焦点落回文档 | 工程树添加可见节点导航。隐藏面板后回到面板设置，面板宽度变化时更新浮层位置 |
| P1 | 开发前端直连网关时，浏览器读不到网格显示的三个自定义响应头。剖分成功后仍无法显示网格 | 网关公开网格格式、网格线键和块索引头。保留现有 Origin 准入规则，继续核对回复分组、长度和内容摘要。完整工作台复测观察到实际渲染分组 |
| P2 | Vite 监听生成的隔离验收目录，扫描旧路径时出现 Windows `lstat UNKNOWN` 并退出 | 忽略生成的测试、构建发布和工程数据目录。使用启动当前源码的回归验证 |
| P2 | 原生测试运行时索引与当前 C++ 源码摘要不一致。原优化配置在本机遇到编译内存错误 | 隔离几何测试构建采用单编译池和低内存配置，重建成功。用例通过 `test:prepare` 校验 127 个源文件与工作产物。构建设置保存在测试产物目录 |
| P3 | Impeccable 标出选择信息卡片的装饰性侧条 | 常态使用完整中性轮廓。拾取状态使用全边框、标签和底色。改动文件复扫无报告项 |

## 执行与证据

- 基线使用当前已部署的本地前端和隔离后端。以 1440×900、1024×768、800×580、640×420、480×420 检查构造面板。通过 DOM 命中与截图观察，所测构造控件均可点击。视口菜单可访问树含两个禁用项，按 Tab 后仍显示，基线记录无 JavaScript、控制台或请求错误。
- 证据目录为 `.artifacts/ui-quality/`。基线日志与截图位于 `baseline.log`、`baseline/`。当前源码套件日志为 `current-source-quality.log`，结构化结果与截图位于 `regression/`。
- 同一轮最终验收的核心套件和完整工作台退出码均为 0，见 `final-gate-result.json`。
- Chromium 核心套件 12 组通过，包含真实 STEP 文件选择与追加、导入报告显隐、文件备份、503 后重试和下载、删除取消、树筛选、面板复位、操作窗口拖动、浮层焦点归还。覆盖窗口 1920×1080 到 480×360，原生浏览器页面缩放 125%、150%、200%，并另外验证视觉视口缩放。原生缩放使用一次性的 Chromium profile，断言 CSS 视口和 DPR 改变。唯一记录的网络及控制台错误来自明确注入的 503。 [Chromium 缩放配置实现](https://chromium.googlesource.com/chromium/src/+/lkgr/chrome/browser/ui/zoom/chrome_zoom_level_prefs.cc)
- STEP 导入截图在原有及新增 Body 均挂载、视口绘出三角面并读取到实际模型像素后生成。样件为原 Body 的同位置 STEP 副本，工程树和渲染计数均验证了两件几何体。见 `regression/step-import-complete.png`。
- 在 700×850 的 DOM 探针中，修复后消息区底边为 599 px，命令区从 604 px 开始，工程树在命令区结束后出现。另核对 640×420、480×360 的纵向顺序和 720×450 的工具条行高，详见 `layout-probe.log`。
- 完整真实浏览器工作台的 70 项通过，包括 14 种拖拽工具、网格、核验、属性、文件打开和保存、恢复、可取消任务及 WebGL 恢复。日志为 `direct-workbench.cjs.log`，截图位于 `.artifacts/workbench/`。
- 测量 8 项、Pi 恢复 11 项、属性集合 6 项、工程载入 5 项、生成拓扑 6 项、关联坐标 11 项、引用修复 13 项、真实扫掠 6 项、放样 5 项和 STEP 来源 9 项通过。截图在各专项的 `.artifacts/` 子目录中。
- 生产前端构建、TypeScript、交互回归 70 项、相关单元回归 108 项及网格读取和 CORS 专项 26 项通过。定向 ESLint 无错误，`CadDemo.tsx` 仍报告既有 Hook 依赖警告。
- 全前端 Impeccable 扫描另标出十处旧版助手、来源或网格状态的边框样式。它们对应角色或警示，状态另有文案。当前变更扫描及全量扫描原始结果分别位于 `impeccable-detect.json` 和 `impeccable-all.json`。

## 2026-12-02 跨浏览器、触控和读屏补验

| 优先级 | 复现与根因 | 本轮处置 |
| --- | --- | --- |
| P1 | Firefox、WebKit 在右键仍按下时发送 `contextmenu`。此时打开顶层菜单，抬起右键时浏览器会立即将其轻触关闭 | 视口和工程树共用右键释放处理。验证按下期间不展开、抬起后保留菜单，以及贴边、选择和焦点返回 |
| P1 | NVDA 打开命令搜索时播报首条结果和弹窗标题，漏报输入框名称。搜索框一进入就声明首项为活动后代 | 打开原生弹窗时直接聚焦预定控件，显式保留搜索触发源。方向键移动后才设置活动后代，Enter 仍可执行首个可用结果 |
| P1 | WebKit 用鼠标点 Ribbon 保存命令后，取消弹窗无法回到保存按钮。浏览器未始终把 DOM 焦点移到鼠标点击的控件 | Ribbon 显式传递触发按钮，非模态窗口从该按钮接续焦点。锚定浮层打开前聚焦触发按钮 |
| P2 | WebKit 拖动浮窗标题时触发文本选区，选区可以覆盖视口文字 | 从可拖动区域按下时阻止默认选中文字，继续使用指针捕获。用例同时检查窗口位移和选区为空 |
| P2 | 640 px 宽的粗指针视口上，触控尺寸增大后“参数建模”遭到同一行的工具组裁剪 | 粗指针工具条按内容自动换行，工具组使用实际内容高度，避免挤压控件或被画布覆盖 |
| P1 | Playwright 1.62.1 的 Windows WebKit 在 STEP 报告改变视口尺寸后，WebGL 仍能读回模型，合成画布却完全透明。前台与无头窗口均复现 | 将测试依赖更新到包含上游修复的 Playwright 1.65.2。STEP 回归同时校验 WebGL 读回和浏览器合成截图的模型像素 |

旧版画布复现证据为 `.artifacts/ui-quality/webkit-headed-before-read.png` 和 `webkit-headless-before-read.png`。上游定位到 Windows 软件合成路径在绘图缓冲区变化后丢失显示缓冲区通知。 [Playwright 缺陷与修复记录](https://github.com/microsoft/playwright/issues/42885)

使用 Playwright 1.65.2 提供的 Firefox 与 Windows WebKit。WebKit 结果适用于该内核在 Windows 上的构建。桌面尺寸包含 1920×1080、1280×720、1024×576、800×480、700×850、640×420 和 480×360。Chromium 原生页面缩放沿用 125%、150%、200% 检查。触控用例使用 640×700、`hasTouch: true`，验证浏览器收到 `pointerType=touch`，覆盖构造设置、面板切换、工程树操作入口、删除取消和几何保留。Chromium 额外发送两点缩放，断言透视相机距目标缩短。

| 最终浏览器 | 核心回归 | STEP 合成截图模型像素 | 证据目录 |
| --- | ---: | ---: | --- |
| Chromium 158.0.8127.89 | 13/13 | 2820 | `.artifacts/ui-quality/regression-chromium/` |
| Firefox 159.0 | 11/11 | 2810 | `.artifacts/ui-quality/regression-firefox/` |
| Windows WebKit 27.2 | 11/11 | 2809 | `.artifacts/ui-quality/regression-webkit/` |

三套回归均无意外页面、控制台和网络错误。每套恰好注入一次工程状态 503，并验证提示、重试和备份。Firefox 未为该状态额外输出控制台错误。TypeScript 通过，完整 Chromium 工作台 70 项通过，结果见 `.artifacts/ui-quality/direct-workbench.cjs.log` 和 `followup-workbench/`。

可复现入口使用临时本地网关和工程，并由测试保存截图、无障碍树和 JSON 结果。

```powershell
npm run test:prepare
npm run typecheck
npm run test:ui:quality
npx playwright install firefox webkit
$env:WORKBENCH_UI_ENGINE = 'firefox'
npm run test:ui:quality
$env:WORKBENCH_UI_ENGINE = 'webkit'
npm run test:ui:quality
Remove-Item Env:WORKBENCH_UI_ENGINE
```

可选 `WORKBENCH_URL` 用于显式候选前端。省略时，新套件在临时端口启动当前项目。可选 `WORKBENCH_CHROME_PATH` 指定 Chromium 可执行文件。

Windows 上的 NVDA 2026.3.1 与 Chrome 158.0.8127.89 在首次完整实测中通过六组播报断言，涵盖触发按钮、弹窗及搜索输入、无匹配实时提示、方向键结果、Escape 后返回触发按钮、工程命名及保存说明。对应 Playwright 驱动为 1.62.1，证据保存在 `.artifacts/ui-quality/reader-chromium/verified-speaking.json`。

升级驱动后的读屏复测观察到一次弹窗标题已播报、首焦输入框名称未播报。DOM 首焦已有独立断言，读屏用例另检查 Tab 回到输入框时的名称播报。最终前台复测在用户按 Escape 停止桌面操作时中断，需要在测试窗口置前后续跑，确认这一条播报路径。

复测时使用 NVDA 的 `--debug-logging --log-file=<路径>`，在 Windows 桌面打开临时浏览器窗口前将 `WORKBENCH_NVDA_LOG` 设置为该路径。执行 `npm run test:ui:reader`，保持测试浏览器在前台。回归只把匹配的应用播报行写入证据。 [NVDA 用户指南](https://api.nvaccess.org/releases/2026.3.1/documentation/userGuide.html)

### 实体设备待验收

本次 Windows 会话可用，但已连接设备枚举未发现触摸屏、Android 或 iOS 设备。需要一台可访问隔离测试实例的触屏设备。请记录设备、系统与浏览器版本，再执行以下操作。

1. 竖屏和横屏各打开一次构造设置。用手指展开平面原生选择器、选择 XZ、点空白处关闭，检查构造工具条和面板边界。
2. 从工程树通过省略号打开 Body 菜单，点删除并取消。确认可滚动到树、目标几何保留、确认按钮和软键盘无重叠。点开保存命名，输入临时名称后取消，检查软键盘弹出和关闭时的可见区域。
3. 视口中双指缩放、单指旋转与触点取消，确认几何仍可操作；对浮动窗口标题栏执行一次拖动。若为移动设备，再用设备上的 VoiceOver 或 TalkBack 核对同一路径的控件名称、状态变化和返回焦点。
