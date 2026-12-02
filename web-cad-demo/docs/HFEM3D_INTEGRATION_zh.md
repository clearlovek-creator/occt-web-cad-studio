# 高频电磁模式与 hfem3d 接口

平台支持通用模式和 hfem3d 高频电磁模式。模板可复制或从空白新建，自定义模板可以不绑定求解器。工程记录加载的模板版本，模板更新不会改写已有工程。切换时替换当前自定义类型及实例，有实例须确认，几何、材料和网格保留。

## 使用

1. 打开「工程管理 → 仿真管理」，进入「求解器状态」，将工程模式切换至「高频电磁 · hfem3d」。
2. 在工程树的类型节点右键「新增实例」。建一个「高频求解设置」，每个有体网格的 Body 建一个「高频求解域」，再把波端口或边界绑定到对应 CAD 面。材料参数从求解域实例读取，不覆盖 CAD 材料库。
3. 在网格工具完成原生 CAD 体剖分。回到仿真页选择与当前几何匹配且通过验收的网格。
4. 在「仿真频率与 Sweep」选择单频点、线性或对数扫频，或者输入自定义频点列表。网页使用 GHz。线性和对数方式按总点数分配，包含起止频率。
5. 点击「开始仿真」。求解在后台运行，可以取消。完成后选 S 参数通道查看每个频点的幅度和 dB，也可下载完整复数矩阵 JSON。刷新页面可查看上一任务，结果不写回几何和属性。

启动网关时可设置 `HFEM3D_PYTHON` 为已安装 hfem3d 0.3.0、NumPy 和 SciPy 的 Python 可执行文件绝对路径。使用源码目录时，可另设 `HFEM3D_PYTHONPATH` 为包含 `hfem3d` 包的目录。服务未配置时可继续导出。

## 导出后在命令行运行

点击「导出 hfem3d 输入」，解压 `hfem3d-input.zip`，让 `spec.json` 和 `model.hfmesh` 保持在同一目录。若已设置扫频，导出的 JSON 会附带离散频点，单位为 Hz。

```powershell
python scripts/run-hfem3d.py .\spec.json --validate-only
python scripts/run-hfem3d.py .\spec.json
python scripts/run-hfem3d.py .\spec.json --sweep-linear 4.5e9 5.5e9 11
```

后台与命令行使用同一个二阶多模 S 参数入口。Sweep 逐点求解，不做插值。RLC 和有限电导率边界的阻抗随频率更新，不沿用求解域初始频率上的阻抗。输出为求解器的模态散射矩阵，未重归一化成固定 50 Ω。

在工程树双击要设置的 WavePort 实例，在右侧「命令 / 参数」中编辑并保存积分线。每个实例独立保存一条可选积分线，改名不影响绑定。起点和终点使用全局 XYZ（mm），整条线必须在端口网格内，且两端具有非零模态电压差。它用于确定模态参考极性，不改变端口截面或 S 参数幅度。留空沿用求解器默认极性。仿真和导出直接读取已保存的实例设置。TE/TM 和多模端口不使用此设置。

积分线每个坐标可以是纯数字（mm）、工程长度变量，或求值为长度的表达式，例如 `innerWidth / 2, portY + 0.5 mm, 0`。先在工程变量中定义所引用的变量。保存时核对变量、单位和起终点。运行和导出时由几何内核按当时的工程状态重新求值，导出包只包含求值后的数值。最近一次仿真记录同时保留原表达式和数值快照，重新求解会读取最新变量。

## 通过建模助手或 MCP 使用

工具属于当前工程会话。内置模板和自定义兼容模板共用这组工具。只有与 hfem3d 适配器匹配的类型键及字段会进入求解，额外的项目字段仍可读写。模板可以为数值字段声明 `minimum`、`maximum`，也可以为字段提供 `unit` 和 `description`。单位说明不触发自动单位转换。

| 工具 | 用法 |
| --- | --- |
| `query_model` | `property-type-search` 分页找类型，`property-search` 按名称、类型或几何分页找实例。用 `property-type` 查看字段规则和求解用途，用 `property-instance` 查看一个实例的原值。跨页或查详情可带首个结果的 `stateToken`。 |
| `property__instance__preview` | 传 `baseStateToken` 和拟修改的参数，`parameters.action` 为 `create` 或 `update`。对更新传 `inputs.instanceId`。只校验当前工程和表达式，不写入，也不检查网格。 |
| `property__instance__update` | 传 `inputs.instanceId`、`baseStateToken` 和 `parameters`。用 `valuePatch` 保留未修改的字段，或用 `integrationLinePatch` 更新已有积分线的单个端点。新积分线必须同时提供起终点。`integrationLine: null` 清除。 |
| `simulation__describe` | 读取当前模板版本、支持的求解方式和模板兼容问题。 |
| `simulation__validate` | 使用 `jobId`、`baseStateToken` 和可选 `sweep` 核对已完成网格、工程实例和原生求解输入，不求解 S 参数。 |
| `simulation__start` | 使用同样的配置，另传本次请求的 `requestId`（UUID）。返回 `runId` 表示已受理，不代表求解完成。丢失回复时按原 `requestId` 查询。 |
| `simulation__get_run` / `simulation__cancel` | 查询任务进度和结果摘要，或按 `runId` 取消。本接口不返回完整 S 矩阵，完整结果在网页仿真结果中下载。 |

例如修改 P1 时，先用 `property-search` 找到 P1 的实例 ID，再用 `integrationLinePatch: {start_mm: ["feed_x", 0, 0]}` 预检并保存。P1 的终点和 P2 的设置保持不变。求解使用当前工程已保存的属性，不接受临时端口覆盖。MCP 的扫频参数用 Hz，线性扫频示例为 `{kind: "linear", startHz: 4.5e9, stopHz: 5.5e9, points: 11}`。当前仍是固定四面体网格扫频，不支持自适应加密或收敛轮数设置。

## 支持范围

| 属性 | 绑定 | JSON 映射 |
| --- | --- | --- |
| 高频求解设置 | 工程，唯一实例 | `frequency_hz`（Hz）、`sweep`（扫频）、`default_boundary`、`adaptive`、`incident`（平面波） |
| （材料） | 从 CAD 材料库读取 | `bodies`、`materials`。εr、σ 取自 CAD 材料；μr=1、损耗角=0；导体→理想导体 |
| 高频求解域（可选 PML） | 仅需 PML 的 Body | `bodies[].pml`（`axis`、`inner_m`、`thickness_m`、`order`、`r_ref`） |
| 波端口 | 求解域外表面的一个或多个 CAD 面 | `ports[].name`、`num_modes`、`faces` |
| 理想 / 开放边界 | 求解域外表面 | PEC、PMC、radiation、symmetry_e |
| 阻抗 / 集总 RLC / 有限电导率 | 求解域外表面 | 对应 `boundaries[].type`。阻抗为 Ω、电感为 H、电容为 F |
| 集总端口 | 求解域内部间隙面（一个或多个 CAD 面） | `ports[].type=lumped`、`integration_line_m`、`impedance_ohm`，与波端口互斥 |
| Floquet 端口 | 周期单元孔径面 | `ports[].type=floquet`、`lattice_a_m`、`lattice_b_m`、`theta_deg`、`phi_deg`、`modes`（由模式数自动生成 TE/TM） |
| 周期主/从边界 | 两个成对的外表面（`periodic_pair` 实例，`role=master/slave`） | `periodic_pairs[].master_faces/slave_faces`，按 `pair_name` 配对 |
| 自适应加密 | 高频求解设置中的自适应开关 | `analysis.adaptive`（`max_delta_s`、`maximum_passes`、`percent_refinement`） |
| 远场求解设置 | 工程，至多一个 | `far_field`（`kind`=far_field/gain/rcs、θ 剖面、φ、输入功率/入射场幅值） |

`$Vertices` 使用米，节点从 0 编号。`$Tetrahedra` 使用 4 节点连接和唯一求解域整数编号。`$Faces` 将有属性的网格三角形交给 JSON 的端口和边界标签。过期结果、未通过验收的结果、无唯一 CAD Body 的体单元和未解析的面关联不导出。波端口必须位于主坐标平面且使用同一传播轴。导出暂支持不超过 24 MiB 的 Web CAD 原生 Gmsh 4.1 ASCII 四面体网格。

这是独立 JSON 输入路径。已接入波端口、集总端口、Floquet 端口、周期主/从边界、各类边界、单轴 PML、自适应加密以及远场（方向图/增益/RCS）。材料从 CAD 材料库读取，无需逐个实体建求解域实例。**任意朝向端口**仅在 AEDT 曲边路径支持，JSON 独立路径强制端口位于主坐标平面；**涡流 A‑φ 和 T‑Ω** 尚无已验证接口，未添加占位求解器。

### Floquet 端口与周期边界

Floquet 端口通过「模式数」自动生成 TE/TM 谐波：第 1 个为 (0,0)TE，第 2 个为 (0,0)TM，之后按 |m|+|n| 递增逐阶补 TE/TM。周期主/从边界用 `periodic_pair` 类型表达，`role` 选 `master` 或 `slave`，`pair_name` 相同的两个实例自动配对，`phase_deg` 为固定相位差（Floquet 扫描角场景由 `use_scan_angle` 语义接管，此处固定相位用于非扫描周期）。主、从两侧网格须可平移一一对应，否则求解器拒绝。

接口依据为 [hfem3d a70b990](https://github.com/clearlovek-creator/hfem3d/tree/a70b990017a26ede4f2343d2b38e19a1c3c1b2a3) 的 `build_region_from_json`、`read_ascii_mesh` 和 `json_demo.py`。验证版是 0.3.0，最小 Python 依赖为 NumPy 和 SciPy。
