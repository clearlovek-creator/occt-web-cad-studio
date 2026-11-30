const field = (key, label, type, value, options) => ({
  key, label, type, required: true, ...(value === undefined ? {} : { default: value }), ...(options ? { options } : {}),
});
const type = (key, name, targetScope, fields, description = "") => ({
  key: "hfem3d." + key, name, targetScope, association: targetScope === "project" ? "none" : "required",
  ...(targetScope === "face" ? { targetMode: "multiple", splitPolicy: "all-descendants" } : {}), description, fields,
});
export const BUILTIN_SOLVER_MODES = Object.freeze([
  { id: "general", name: "通用模式", version: 1, solver: null, builtin: true, types: [] },
  { id: "hfem3d", name: "高频电磁 · hfem3d", version: 1, solver: "hfem3d", builtin: true, types: [
    type("analysis", "高频求解设置", "project", [
      field("frequency_hz", "频率 (Hz)", "double"),
      field("default_boundary", "未指定的外边界", "enum", "pec", ["pec", "pmc", "radiation"]),
    ], "每个工程只需一个设置实例。频率使用 Hz。"),
    type("body", "高频求解域", "body", [
      field("solve_inside", "求解体内部", "bool", true), field("is_pec", "理想导体", "bool", false),
      field("epsilon_r", "相对介电常数 εr", "double", 1), field("mu_r", "相对磁导率 μr", "double", 1),
      field("loss_tangent", "介质损耗角正切", "double", 0), field("conductivity", "体电导率 (S/m)", "double", 0),
    ], "每个参与剖分的实体需要一个求解域定义。导体壁不求解体内部。"),
    type("wave_port", "波端口", "face", [field("num_modes", "模式数", "int", 1)],
      "绑定求解域的外表面。JSON 路径要求端口位于主坐标平面，且各端口使用同一传播轴。"),
    type("boundary", "理想 / 开放边界", "face", [field("type", "边界类型", "enum", "pec", ["pec", "pmc", "radiation", "symmetry_e"])]),
    type("impedance", "表面阻抗", "face", [field("resistance", "电阻 (Ω)", "double", 50), field("reactance", "电抗 (Ω)", "double", 0)]),
    type("lumped_rlc", "集总 RLC 边界", "face", [
      field("resistance", "电阻 (Ω)", "double", 50), field("inductance", "电感 (H)", "double", 0), field("capacitance", "电容 (F)", "double", 0),
    ], "此类型是边界阻抗，不是集总端口或电压激励。"),
    type("finite_conductivity", "有限电导率边界", "face", [
      field("conductivity", "表面材料电导率 (S/m)", "double"), field("mu_r", "相对磁导率 μr", "double", 1),
    ]),
  ] },
]);
export const HFEM3D_SOURCE_REVISION = "a70b990017a26ede4f2343d2b38e19a1c3c1b2a3";
