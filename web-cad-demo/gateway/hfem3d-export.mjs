import { crc32 } from "node:zlib";

const fail = message => { throw Object.assign(new Error(message), { code: "HFEM3D_INPUT_INVALID" }); };
export const MAX_HFEM_MSH_BYTES = 24 * 1024 * 1024;
const maximumRows = 400000;
const integer = (value, min = 0) => {
  if (typeof value !== "string" || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < min) fail("网格包含无效的节点或实体编号。");
  return Number(value);
};
const count = value => { const n=integer(value); if(n>maximumRows)fail("网格超过当前 hfem3d 导出容量。"); return n; };
const words = line => line?.trim().split(/\s+/) || [];
const sorted = nodes => [...nodes].sort((a,b) => a-b).join(",");
const variants = new Set(["analysis","wave_port","lumped_port","floquet_port","periodic_pair","boundary","impedance","lumped_rlc","finite_conductivity","far_field"]);

/** Deterministic TE/TM Floquet harmonic list for a requested mode count.
 * Index 0 -> (0,0,TE), 1 -> (0,0,TM), then higher-order harmonics in ascending
 * |m|+|n| (with m before n at equal order), each emitting TE then TM, until the
 * requested count is reached. */
export function floquetModes(numModes) {
  const count=Number(numModes);
  if(!Number.isSafeInteger(count)||count<1||count>64) fail("Floquet 模式数须为 1 到 64 的整数。");
  const modes=[];
  const emit=(m,n)=>{ if(modes.length<count)modes.push([m,n,"TE"]); if(modes.length<count)modes.push([m,n,"TM"]); };
  emit(0,0);
  const order=[];
  for(let s=1;order.length<count&&s<=12;s++){
    const layer=[];
    for(let m=-s;m<=s;m++)for(let n=-s;n<=s;n++){
      if(Math.max(Math.abs(m),Math.abs(n))===s)layer.push([m,n]);
    }
    layer.sort((a,b)=>(Math.abs(a[0])+Math.abs(a[1]))-(Math.abs(b[0])+Math.abs(b[1]))||a[0]-b[0]||a[1]-b[1]);
    for(const [m,n] of layer){emit(m,n);if(modes.length>=count)break;}
  }
  return modes;
}

export function readHfemGmsh(bytes) {
  if (Buffer.byteLength(bytes) > MAX_HFEM_MSH_BYTES) fail("网格超过当前 hfem3d 导出容量（24 MiB）。");
  const blocks = new Map(), lines = bytes.toString().split(/\r?\n/);
  for (let i=0;i<lines.length;i++) {
    const line=lines[i].trim(); if(!line)continue;
    if(!/^\$[A-Za-z]+$/.test(line)||blocks.has(line))fail("网格节标记不完整或重复。");
    const end=lines.findIndex((v,j)=>j>i&&v.trim()==="$End"+line.slice(1));
    if(end<0)fail("网格缺少节结束标记。");
    blocks.set(line,lines.slice(i+1,end));i=end;
  }
  if(words(blocks.get("$MeshFormat")?.[0]).join(" ")!=="4.1 0 8")fail("hfem3d 导出只接受 Web CAD 的 Gmsh 4.1 ASCII 体网格。");
  for(const section of ["$PhysicalNames","$Entities","$Nodes","$Elements"])if(!blocks.has(section))fail("网格缺少 "+section+"，无法追溯体或面。");
  const names=new Map(),physical=blocks.get("$PhysicalNames");
  if(count(physical[0])!==physical.length-1)fail("物理组数量不匹配。");
  for(const line of physical.slice(1)){
    const found=/^\s*(\d+)\s+(\d+)\s+"([^"]*)"\s*$/.exec(line);
    if(!found||names.has(found[1]+":"+found[2]))fail("网格物理组无法识别。");
    names.set(found[1]+":"+found[2],found[3]);
  }
  const entities=blocks.get("$Entities"),sizes=words(entities[0]).map(count),owners=new Map();
  if(sizes.length!==4||sizes.reduce((a,b)=>a+b,0)!==entities.length-1)fail("网格实体清单不完整。");
  for(const line of entities.slice(1+sizes[0]+sizes[1]+sizes[2])) {
    const row=words(line),tag=integer(row[0],1),n=count(row[7]);
    const ids=row.slice(8,8+n).map(id=>names.get("3:"+id)).filter(name=>name?.startsWith("Body/")).map(name=>name.slice(5));
    if(row.length<8+n||owners.has(tag)||ids.length!==1)fail("存在无唯一 CAD Body 来源的体网格，不能分配求解材料。");
    owners.set(tag,ids[0]);
  }
  const nodeTokens=blocks.get("$Nodes").join(" ").trim().split(/\s+/);
  let cursor=0;const next=()=>nodeTokens[cursor++],groups=count(next()),nodeCount=count(next());
  integer(next());integer(next());const points=[],nodeMap=new Map();
  for(let i=0;i<groups;i++){
    const dimension=integer(next()),entity=integer(next(),1),parametric=integer(next()),n=count(next());
    if(dimension>3||parametric>1||!entity||points.length+n>nodeCount)fail("网格节点块无效。");
    for(let j=0;j<n;j++){const node=integer(next(),1);if(nodeMap.has(node))fail("网格节点编号重复。");nodeMap.set(node,points.length+j);}
    for(let j=0;j<n;j++){
      const p=[next(),next(),next()].map(Number);
      if(!p.every(Number.isFinite))fail("网格坐标无效。");
      points.push(p.map(x=>x/1000)); // OCCT/Gmsh millimetres -> hfem3d metres.
      if(parametric)for(let d=0;d<dimension;d++)if(!Number.isFinite(Number(next())))fail("节点参数无效。");
    }
  }
  if(cursor!==nodeTokens.length||points.length!==nodeCount||!points.length)fail("网格节点数量不匹配。");
  const elements=blocks.get("$Elements"),header=words(elements[0]),blocksCount=count(header[0]),elementCount=count(header[1]);
  const tets=[],faces=new Map(),tetKeys=new Set();cursor=1;let seen=0;
  for(let i=0;i<blocksCount;i++){
    const row=words(elements[cursor++]);if(row.length!==4)fail("网格单元块无效。");
    const dim=integer(row[0]),tag=integer(row[1],1),kind=integer(row[2],1),n=count(row[3]);
    if(dim>3||seen+n>elementCount||cursor+n>elements.length)fail("网格单元数量不匹配。");
    if(dim===3&&kind!==4)fail("hfem3d 路径只接受四节点线性四面体，请按一阶网格重新剖分。");
    if(dim===2&&kind!==2)fail("hfem3d 路径只接受三节点线性边界三角形。");
    for(let j=0;j<n;j++){
      const line=elements[cursor++];if(dim!==2&&dim!==3)continue;
      const tokens=words(line),width=dim===3?4:3;
      integer(tokens[0],1);
      const nodes=tokens.slice(1).map(v=>nodeMap.get(integer(v,1)));
      if(nodes.length!==width||nodes.includes(undefined)||new Set(nodes).size!==width)fail("网格单元连接无效。");
      if(dim===3){
        const owner=owners.get(tag),key=sorted(nodes);
        if(!owner||tetKeys.has(key))fail("重复四面体或无法确定其 CAD Body。");
        tetKeys.add(key);tets.push({nodes,owner});
      }else{
        if(!faces.has(tag))faces.set(tag,[]);
        faces.get(tag).push(nodes);
      }
    }
    seen+=n;
  }
  if(cursor!==elements.length||seen!==elementCount||!tets.length)fail("网格中没有完整的体四面体。");
  return {points,tets,faces};
}

export function buildHfem3dInput(bytes, mapping, schema, view) {
  const {points,tets,faces}=readHfemGmsh(bytes);
  // CAD material library: bodyId -> {material, category, relativePermittivity, conductivity}.
  const cadMaterials=new Map((view?.materials||[]).map(m=>[m.name,m]));
  const cadBodyMaterial=new Map((view?.bodyMetadata||[]).map(b=>[b.bodyId,b.material]));
  const cadFor=(bodyId)=>{
    const name=cadBodyMaterial.get(bodyId)||"";
    const def=cadMaterials.get(name);
    if(!def)return null;
    const eps=typeof def.relativePermittivity==="number"&&Number.isFinite(def.relativePermittivity)?def.relativePermittivity:1;
    const mu=typeof def.relativePermeability==="number"&&Number.isFinite(def.relativePermeability)?def.relativePermeability:1;
    const loss=typeof def.lossTangent==="number"&&Number.isFinite(def.lossTangent)?def.lossTangent:0;
    const sigma=typeof def.conductivity==="number"&&Number.isFinite(def.conductivity)?def.conductivity:0;
    const isPec=def.category==="conductor"||name.toLowerCase()==="pec"||name.toLowerCase()==="perfect_e";
    return {name,isPec,epsilonR:eps,muR:mu,lossTangent:loss,conductivity:sigma};
  };
  const types=new Map(schema.types.map(type=>[type.typeId,type.key]));
  const items=new Map(), targets=item=>item.targets??(item.target?[item.target]:[]);
  for(const item of schema.instances){
    const type=types.get(item.typeId);
    if(!type?.startsWith("hfem3d."))continue;
    const key=type.slice(7);if(!variants.has(key))continue;
    if(item.state!=="active")fail("请先修复属性关联："+item.name);
    if(!items.has(key))items.set(key,[]);
    items.get(key).push(item);
  }
  const values=(key)=>items.get(key)||[];
  const numeric=(item,key,condition)=>{const v=item.value?.[key];if(typeof v!=="number"||!Number.isFinite(v)||!condition(v))fail(item.name+" 的 "+key+" 缺失或无效。");return v;};
  /** GHz field with Hz-era migration: instances saved before the GHz switch
   * keep their old *_hz keys; read them and convert once. Returns Hz. */
  const giga=(item,key,condition)=>{
    const ghz=item.value?.[key+"_ghz"],legacy=item.value?.[key+"_hz"];
    const hz=typeof ghz==="number"?ghz*1e9:typeof legacy==="number"?legacy:NaN;
    if(!Number.isFinite(hz)||!condition(hz))fail(item.name+" 的 "+key+"_ghz 缺失或无效。");
    return hz;
  };
  const bool=(item,key)=>{const v=item.value?.[key];if(typeof v!=="boolean")fail(item.name+" 的 "+key+" 缺失或无效。");return v;};
  const positive=v=>v>0,nonnegative=v=>v>=0,any=()=>true;
  const analyses=values("analysis");
  if(analyses.length!==1)fail("请在工程属性中创建且只创建一个「高频求解设置」实例。");
  const spec={frequency_hz:giga(analyses[0],"frequency",positive),mesh:"model.hfmesh",
    default_boundary:analyses[0].value.default_boundary,materials:{},bodies:[],boundaries:[],ports:[],periodic_pairs:[]};
  if(!["pec","pmc","radiation"].includes(spec.default_boundary))fail("请选择有效的默认外边界。");
  const sweepKind=analyses[0].value.sweep_kind||"single";
  if(sweepKind==="single"){
    spec.frequency_hz=giga(analyses[0],"frequency",positive);
  }else{
    const makeSweep=()=>{
      if(sweepKind==="linear"||sweepKind==="log"){
        const start=giga(analyses[0],"sweep_start",positive),stop=giga(analyses[0],"sweep_stop",positive),pts=numeric(analyses[0],"sweep_points",v=>Number.isSafeInteger(v)&&v>=2&&v<=201);
        if(start>=stop)fail("扫频起始频率须小于终止频率。");
        return {kind:sweepKind,startHz:start,stopHz:stop,points:pts};
      }
      if(sweepKind==="list"){
        // GHz list first; fall back to a legacy Hz-era list value.
        const rawGhz=String(analyses[0].value.sweep_values_ghz??"").trim();
        const legacyHz=String(analyses[0].value.sweep_values_hz??"").trim();
        const useGhz=rawGhz.length>0;
        const raw=useGhz?rawGhz:legacyHz;
        const scale=useGhz?1e9:1;
        const values=raw.split(/[,，\s]+/).filter(Boolean).map(Number).map(v=>v*scale);
        if(!values.length||values.some(v=>!Number.isFinite(v)||v<=0))fail("自定义频点列表须为非空的正频率（GHz），逗号分隔。");
        return {kind:"list",valuesHz:values};
      }
      return {kind:"single"};
    };
    spec.sweep=makeSweep();
  }
  if(analyses[0].value.adaptive_enabled){
    spec.analysis={type:"s_parameters",adaptive:{
      frequency_hz:giga(analyses[0],"frequency",positive),
      max_delta_s:numeric(analyses[0],"adaptive_max_delta_s",nonnegative),
      maximum_passes:numeric(analyses[0],"adaptive_maximum_passes",v=>Number.isSafeInteger(v)&&v>0),
      percent_refinement:numeric(analyses[0],"adaptive_percent_refinement",v=>v>0&&v<=100),
    }};
  }
  const farFields=values("far_field");
  if(farFields.length>1)fail("远场求解设置至多一个。");
  if(farFields.length===1){
    const ff=farFields[0],kind=ff.value.kind;
    if(!["far_field","gain","rcs"].includes(kind))fail("远场类型无效："+ff.name);
    const t0=numeric(ff,"theta_start_deg",any),t1=numeric(ff,"theta_stop_deg",any),tp=numeric(ff,"theta_points",v=>Number.isSafeInteger(v)&&v>=2&&v<=721);
    const p0=numeric(ff,"phi_start_deg",any),p1=numeric(ff,"phi_stop_deg",any),pp=numeric(ff,"phi_points",v=>Number.isSafeInteger(v)&&v>=2&&v<=721);
    spec.far_field={
      kind,
      theta_start_deg:t0,theta_stop_deg:t1,theta_points:tp,
      phi_start_deg:p0,phi_stop_deg:p1,phi_points:pp,
      ...(kind==="gain"?{input_power_w:numeric(ff,"input_power_w",positive)}:{}),
      ...(kind==="rcs"?{einc_v_per_m:numeric(ff,"einc_v_per_m",positive)}:{}),
    };
    if(kind==="rcs"){
      const inc=analyses[0].value;
      const dir=inc.incident_direction,pol=inc.incident_polarization;
      const vec=v=>Array.isArray(v)&&v.length===3&&v.every(x=>Number.isFinite(x));
      if(!vec(dir)||!vec(pol))fail("RCS 需要数值形式的入射方向与极化向量。");
      spec.analysis={...(spec.analysis||{}),type:"s_parameters",incident:{direction:dir,polarization:pol}};
    }
  }
  const ownerIds=[...new Set(tets.map(t=>t.owner))].sort();
  const info=new Map();
  // PML is a project-level setting now (on the analysis instance); it applies
  // to every solved body when enabled. Material comes from the CAD library.
  const pmlEnabled=analyses[0].value.pml_enabled;
  const pmlProfile=()=>pmlEnabled?{
    axis:analyses[0].value.pml_axis,
    inner_m:0,
    thickness_m:numeric(analyses[0],"pml_thickness_m",positive),
    order:numeric(analyses[0],"pml_order",v=>Number.isSafeInteger(v)&&v>=0),
    r_ref:numeric(analyses[0],"pml_r_ref",v=>v>0&&v<1),
  }:null;
  for(const [index,owner] of ownerIds.entries()){
    const cad=cadFor(owner);
    if(!cad)fail("网格实体缺少 CAD 材料赋值："+owner);
    const id=index+1,material="body_"+id,is_pec=cad.isPec,solve_inside=!cad.isPec;
    spec.materials[material]={epsilon_r:cad.epsilonR,mu_r:cad.muR,loss_tangent:cad.lossTangent,conductivity:cad.conductivity};
    const body={id,name:cad.name||("body_"+id),material,solve_inside,is_pec};
    if(pmlProfile()&&solve_inside)body.pml=pmlProfile();
    spec.bodies.push(body);info.set(owner,body);
  }
  if(!spec.bodies.some(b=>b.solve_inside))fail("需要至少一个启用「求解体内部」的实体。");
  const associations=new Map((mapping?.sourceFaces??[]).map(row=>[row.source.bodyId+"/"+row.source.cadFaceId,row]));
  const selected=new Map(), portNames=new Set();let tag=0,portAxis;
  const resolveFaces=(item,gap=false)=>{
    const assigned=new Set();
    if(!targets(item).length)fail("请绑定端口或边界的 CAD 面："+item.name);
    for(const face of targets(item)){
      const row=associations.get(face.bodyId+"/"+face.topologyId);
      if(face.kind!=="face"||!row?.surfaceTags?.length||row.source.bodyIdentity!==face.bodyIdentity||row.source.topologyIdentity!==face.topologyIdentity)fail("属性面没有可验证的网格来源："+item.name);
      for(const surface of row.surfaceTags)assigned.add(surface);
    }
    const label=++tag,nodes=new Set();
    for(const surface of assigned){
      if(!faces.get(surface)?.length)fail("CAD 面未产生可用网格三角形："+item.name);
      for(const nodeList of faces.get(surface)){
        const key=sorted(nodeList);
        if(selected.has(key))fail("同一网格面被重复分配给端口或边界："+item.name);
        selected.set(key,{nodes:nodeList,tag:label,item:item.name,inside:0,...(gap?{gap:true}:{})});
        for(const n of nodeList)nodes.add(n);
      }
    }
    return {label,nodes};
  };
  for(const kind of ["wave_port","lumped_port","boundary","impedance","lumped_rlc","finite_conductivity"])for(const item of values(kind)){
    const {label,nodes:nodesForPort}=resolveFaces(item,kind==="lumped_port");
    if(kind==="wave_port"){
      if(portNames.has(item.name))fail("波端口名称不得重复："+item.name);
      portNames.add(item.name);
      const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
      for(const n of nodesForPort)for(let i=0;i<3;i++){min[i]=Math.min(min[i],points[n][i]);max[i]=Math.max(max[i],points[n][i]);}
      const span=min.map((v,i)=>max[i]-v),axis=span.indexOf(Math.min(...span));
      if(span[axis]>Math.max(Math.max(...span)*1e-9,1e-12)||portAxis!==undefined&&portAxis!==axis)fail("波端口必须位于主坐标平面且使用同一传播轴："+item.name);
      portAxis=axis;
      spec.ports.push({id:spec.ports.length+1,name:item.name,faces:[label],num_modes:numeric(item,"num_modes",v=>Number.isSafeInteger(v)&&v>0&&v<=64)});
    }else if(kind==="lumped_port"){
      if(portNames.has(item.name))fail("集总端口名称不得重复："+item.name);
      portNames.add(item.name);
      spec.ports.push({type:"lumped",name:item.name,faces:[label],impedance_ohm:numeric(item,"impedance_ohm",positive)});
    }else{
      const type=kind==="boundary"?item.value.type:kind,boundary={type,faces:[label]};
      if(kind==="boundary"&&!["pec","pmc","radiation","symmetry_e"].includes(type))fail("边界类型无效："+item.name);
      if(kind==="impedance")Object.assign(boundary,{resistance:numeric(item,"resistance",nonnegative),reactance:numeric(item,"reactance",any)});
      if(kind==="lumped_rlc"){
        Object.assign(boundary,{resistance:numeric(item,"resistance",nonnegative),inductance:numeric(item,"inductance",nonnegative),capacitance:numeric(item,"capacitance",nonnegative)});
        const w=2*Math.PI*spec.frequency_hz;
        const reactance=w*boundary.inductance-(boundary.capacitance>0?1/(w*boundary.capacitance):0);
        if(!Number.isFinite(reactance)||!boundary.resistance&&!reactance)fail("该频率下 RLC 阻抗为零或无效："+item.name);
      }
      if(kind==="finite_conductivity")Object.assign(boundary,{conductivity:numeric(item,"conductivity",positive),mu_r:numeric(item,"mu_r",positive)});
      if(kind==="impedance"&&!boundary.resistance&&!boundary.reactance)fail("零阻抗请使用 PEC："+item.name);
      spec.boundaries.push(boundary);
    }
  }
  const hasWave=spec.ports.some(p=>p.type!=="lumped"),hasLumped=spec.ports.some(p=>p.type==="lumped");
  if(hasWave&&hasLumped)fail("集总端口不能与波端口混用。");

  // --- Floquet ports: aperture + lattice + scan angle + auto TE/TM harmonics ---
  for(const item of values("floquet_port")){
    if(portNames.has(item.name))fail("端口名称不得重复："+item.name);
    portNames.add(item.name);
    const {label,nodes:nodesForPort}=resolveFaces(item);
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for(const n of nodesForPort)for(let i=0;i<3;i++){min[i]=Math.min(min[i],points[n][i]);max[i]=Math.max(max[i],points[n][i]);}
    const span=min.map((v,i)=>max[i]-v),axis=span.indexOf(Math.min(...span));
    if(span[axis]>Math.max(Math.max(...span)*1e-9,1e-12))fail("Floquet 端口必须位于主坐标平面："+item.name);
    if(portAxis!==undefined&&portAxis!==axis)fail("Floquet 端口与波端口使用同一传播轴："+item.name);
    portAxis=axis;
    const modes=floquetModes(item.value.num_modes);
    spec.ports.push({
      name:item.name,type:"floquet",faces:[label],
      lattice_a_m:item.value.lattice_a_m,lattice_b_m:item.value.lattice_b_m,
      theta_deg:numeric(item,"theta_deg",any),phi_deg:numeric(item,"phi_deg",any),
      modes,
    });
  }
  // --- Periodic (master/slave) boundary pairs ---
  const pairs=new Map();
  for(const item of values("periodic_pair")){
    const role=item.value.role,pairName=String(item.value.pair_name||"").trim();
    if(role!=="master"&&role!=="slave")fail("周期边界角色无效："+item.name);
    if(!pairName)fail("周期边界需要配对名："+item.name);
    const {label}=resolveFaces(item);
    if(!pairs.has(pairName))pairs.set(pairName,{});
    const entry=pairs.get(pairName);
    if(entry[role])fail(`周期配对 ${pairName} 存在重复的 ${role} 边界。`);
    entry[role]={label,item,phase:numeric(item,"phase_deg",any)};
  }
  spec.periodic_pairs=[];
  for(const [name,entry] of pairs){
    if(!entry.master||!entry.slave)fail(`周期配对 ${name} 必须各有一个主边界和一个从边界。`);
    spec.periodic_pairs.push({
      name,
      master_faces:[entry.master.label],
      slave_faces:[entry.slave.label],
      ...(entry.master.phase||entry.slave.phase?{phase_deg:entry.master.phase}:{}),
    });
  }

  if(selected.size)for(const {nodes,owner} of tets)if(info.get(owner).solve_inside){
    const [a,b,c,d]=nodes;
    for(const tri of [[a,b,c],[a,b,d],[a,c,d],[b,c,d]]){const v=selected.get(sorted(tri));if(v)v.inside++;}
  }
  for(const row of selected.values()){
    if(row.gap){if(row.inside!==2)fail("集总端口面必须是内部间隙面："+row.item);}
    else if(row.inside!==1)fail("端口或边界不在求解域外表面："+row.item);
  }
  const mesh=["$Vertices",String(points.length),...points.map(p=>p.join(" ")),
    "$Tetrahedra",String(tets.length),...tets.map(t=>t.nodes.join(" ")+" "+info.get(t.owner).id)];
  if(selected.size){
    mesh.push("$Faces",String(selected.size));
    for(const row of selected.values())mesh.push(row.nodes.join(" ")+" "+row.tag);
  }
  return {spec,mesh:mesh.join("\n")+"\n"};
}

// ZIP store method, with fixed filenames. Both solver files travel together.
export function packHfem3dInput({spec,mesh}){
  const parts=[],entries=[];let offset=0;
  for(const [filename,text] of [["spec.json",JSON.stringify(spec,null,2)+"\n"],["model.hfmesh",mesh]]){
    const name=Buffer.from(filename),data=Buffer.from(text),checksum=crc32(data);
    const h=Buffer.alloc(30),c=Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50);h.writeUInt16LE(20,4);h.writeUInt16LE(33,12);
    h.writeUInt32LE(checksum,14);h.writeUInt32LE(data.length,18);h.writeUInt32LE(data.length,22);h.writeUInt16LE(name.length,26);
    c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(33,14);
    c.writeUInt32LE(checksum,16);c.writeUInt32LE(data.length,20);c.writeUInt32LE(data.length,24);c.writeUInt16LE(name.length,28);c.writeUInt32LE(offset,42);
    parts.push(h,name,data);entries.push(c,name);offset+=h.length+name.length+data.length;
  }
  const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(2,8);end.writeUInt16LE(2,10);
  end.writeUInt32LE(entries.reduce((n,b)=>n+b.length,0),12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...parts,...entries,end]);
}
