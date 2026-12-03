const field = (key, label, type, value, options) => ({
  key, label, type, required: true, ...(value === undefined ? {} : { default: value }), ...(options ? { options } : {}),
});
/** Optional field: empty saves fine; consumed only when the mode needs it. */
const optionalField = (key, label, type, value, options) => ({
  ...(field(key, label, type, value, options)), required: false,
});
const type = (key, name, targetScope, fields, description = "", category = "") => ({
  key: "hfem3d." + key, name, targetScope, association: targetScope === "project" ? "none" : "required",
  ...(targetScope === "face" ? { targetMode: "multiple", splitPolicy: "all-descendants" } : {}), description, fields,
  ...(category ? { category } : {}),
});
export const BUILTIN_SOLVER_MODES = Object.freeze([
  { id: "general", name: "通用模式", version: 1, solver: null, builtin: true, types: [] },
  { id: "hfem3d", name: "高频电磁 · hfem3d", version: 2, solver: "hfem3d", builtin: true, types: [
    type("analysis", "高频求解设置", "project", [
      field("frequency_ghz", "频率 (GHz)", "double"),
      field("default_boundary", "未指定的外边界", "enum", "pec", ["pec", "pmc", "radiation"]),
      field("sweep_kind", "扫频方式", "enum", "single", ["single", "linear", "log", "list"]),
      optionalField("sweep_start_ghz", "扫频起始 (GHz)", "double", 1),
      optionalField("sweep_stop_ghz", "扫频终止 (GHz)", "double", 2),
      optionalField("sweep_points", "扫频点数", "int", 11),
      optionalField("sweep_values_ghz", "自定义频点列表 (GHz，逗号分隔，仅列表模式)", "expression", ""),
      field("adaptive_enabled", "自适应加密", "bool", false),
      field("adaptive_max_delta_s", "自适应收敛 ΔS", "double", 0.02),
      field("adaptive_maximum_passes", "最大加密轮数", "int", 5),
      field("adaptive_percent_refinement", "每轮增长 (%)", "double", 30),
      field("incident_direction", "平面波入射方向 (单位向量)", "vector3", [0, 0, 1]),
      field("incident_polarization", "平面波极化方向 (单位向量)", "vector3", [1, 0, 0]),
      field("pml_enabled", "单轴 PML", "bool", false), field("pml_axis", "PML 轴向", "enum", "z", ["x", "y", "z"]),
      field("pml_thickness_m", "PML 厚度 (m)", "double", 0.005), field("pml_order", "PML 阶次", "int", 3),
      field("pml_r_ref", "PML 目标反射率", "double", 1e-6),
    ], "每个工程只需一个设置实例。频率/扫频/默认外边界/自适应/平面波入射/单轴PML取自此实例。材料从 CAD 材料库读取。", "求解设置"),
    type("wave_port", "波端口", "face", [field("num_modes", "模式数", "int", 1)],
      "绑定求解域的外表面。JSON 路径要求端口位于主坐标平面，且各端口使用同一传播轴。", "激励源"),
    type("lumped_port", "集总端口", "face", [field("impedance_ohm", "参考阻抗 (Ω)", "double", 50)],
      "内部间隙的集总电压源。需要一个沿间隙方向的积分线，且不能与波端口混用。", "激励源"),
    type("floquet_port", "Floquet 端口", "face", [
      field("lattice_a_m", "晶格向量 a (m)", "vector3", [0.01, 0, 0]),
      field("lattice_b_m", "晶格向量 b (m)", "vector3", [0, 0.01, 0]),
      field("theta_deg", "扫描角 θ (°)", "double", 0), field("phi_deg", "扫描角 φ (°)", "double", 0),
      field("num_modes", "模式数", "int", 2),
    ], "周期单元孔径激励。模式数确定后，TE/TM 谐波按确定性规则自动生成：第 1 个为 (0,0)TE，第 2 个为 (0,0)TM，之后逐阶配 TE/TM。", "激励源"),
    type("periodic_pair", "周期主/从边界", "face", [
      field("role", "角色", "enum", "master", ["master", "slave"]),
      field("pair_name", "配对名", "expression", "P1"),
      field("phase_deg", "固定相位差 (°)", "double", 0),
    ], "主边界与从边界须成对出现。同一 pair_name 下必须各有一个 master 和一个 slave，且两侧网格须可平移一一对应。", "边界条件"),
    type("boundary", "理想 / 开放边界", "face", [field("type", "边界类型", "enum", "pec", ["pec", "pmc", "radiation", "symmetry_e"])], "", "边界条件"),
    type("impedance", "表面阻抗", "face", [field("resistance", "电阻 (Ω)", "double", 50), field("reactance", "电抗 (Ω)", "double", 0)], "", "边界条件"),
    type("lumped_rlc", "集总 RLC 边界", "face", [
      field("resistance", "电阻 (Ω)", "double", 50), field("inductance", "电感 (H)", "double", 0), field("capacitance", "电容 (F)", "double", 0),
    ], "此类型是边界阻抗，不是集总端口或电压激励。", "边界条件"),
    type("finite_conductivity", "有限电导率边界", "face", [
      field("conductivity", "表面材料电导率 (S/m)", "double"), field("mu_r", "相对磁导率 μr", "double", 1),
    ], "", "边界条件"),
    type("far_field", "远场求解设置", "project", [
      field("kind", "远场类型", "enum", "gain", ["far_field", "gain", "rcs"]),
      field("theta_start_deg", "θ 起始 (°)", "double", -90), field("theta_stop_deg", "θ 终止 (°)", "double", 90),
      field("theta_points", "θ 采样数", "int", 37),
      field("phi_start_deg", "φ 起始 (°)", "double", 0), field("phi_stop_deg", "φ 终止 (°)", "double", 360),
      field("phi_points", "φ 采样数", "int", 37),
      field("input_power_w", "输入功率 (W)", "double", 1), field("einc_v_per_m", "入射场幅值 (V/m)", "double", 1),
    ], "远场后处理，需辐射（开放）边界。θ 与 φ 各自扫描一个剖面。求辐射方向图、增益(dBi)或双站 RCS(dBsm)。每个工程至多一个。", "求解设置"),
  ] },
]);
export const HFEM3D_SOURCE_REVISION = "a70b990017a26ede4f2343d2b38e19a1c3c1b2a3";
