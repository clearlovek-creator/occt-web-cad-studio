import {BUILTIN_SOLVER_MODES} from '../shared/solver-modes.mjs';

const definitions=BUILTIN_SOLVER_MODES.find(mode=>mode.id==='hfem3d').types;
const roles={
  analysis:'工程求解设置，每个工程仅一个。频率/扫频、默认外边界、自适应、平面波入射和单轴 PML 取自此实例。',
  wave_port:'波端口，绑定求解域外表面。端口必须位于主坐标平面，各端口共用传播轴。',
  lumped_port:'集总端口，绑定求解域内部间隙面。积分线定义间隙方向和高度，与波端口互斥。',
  floquet_port:'Floquet 端口，绑定周期单元孔径面。晶格向量、扫描角和模式数由算法生成 TE/TM 谐波。',
  periodic_pair:'周期主/从边界，按 pair_name 配对，需主从各一个且两侧网格可平移对应。',
  boundary:'在求解域外表面设置理想或开放边界。',
  impedance:'在求解域外表面设置复表面阻抗，零阻抗请使用 PEC。',
  lumped_rlc:'RLC 阻抗边界，不是集总端口或电压激励。',
  finite_conductivity:'用表面电导率和磁导率描述有限导电边界。',
  far_field:'远场后处理：方向图、增益或 RCS。需辐射（开放）边界，每个工程至多一个。',
};
const rules={
  frequency_ghz:{unit:'GHz',exclusiveMinimum:0},
  sweep_kind:{},sweep_start_ghz:{unit:'GHz',exclusiveMinimum:0},sweep_stop_ghz:{unit:'GHz',exclusiveMinimum:0},sweep_points:{minimum:2,maximum:201},sweep_values_ghz:{},
  num_modes:{minimum:1,maximum:64},epsilon_r:{exclusiveMinimum:0},mu_r:{exclusiveMinimum:0},
  loss_tangent:{minimum:0},conductivity:{unit:'S/m',minimum:0},
  resistance:{unit:'Ω',minimum:0},reactance:{unit:'Ω'},inductance:{unit:'H',minimum:0},capacitance:{unit:'F',minimum:0},
  impedance_ohm:{unit:'Ω',exclusiveMinimum:0},
  adaptive_enabled:{},adaptive_max_delta_s:{exclusiveMinimum:0},adaptive_maximum_passes:{minimum:1,maximum:20,type:'int'},adaptive_percent_refinement:{exclusiveMinimum:0,maximum:100},
  pml_enabled:{},pml_axis:{},pml_thickness_m:{exclusiveMinimum:0},pml_order:{minimum:0},pml_r_ref:{exclusiveMinimum:0,maximum:1},
  theta_deg:{},phi_deg:{},role:{},pair_name:{},phase_deg:{},
  far_field:{},kind:{},theta_start_deg:{minimum:-90,maximum:90},theta_stop_deg:{minimum:-90,maximum:90},theta_points:{minimum:2,maximum:721},phi_start_deg:{},phi_stop_deg:{},phi_points:{minimum:2,maximum:721},input_power_w:{exclusiveMinimum:0},einc_v_per_m:{exclusiveMinimum:0},
};
export const lineParameter={
  key:'integrationLine',required:false,storage:'instance',unit:'mm',coordinateSystem:'global',supportsExpressions:true,
  description:'单 TEM 模态波端口的极性方向。每个端点接受三个数值或长度表达式，需要不同且整段位于端口面内。null 清除，省略则保留。',
};
export const lumpedLineParameter={
  key:'integrationLine',required:true,storage:'instance',unit:'mm',coordinateSystem:'global',supportsExpressions:true,
  description:'集总端口的间隙方向和高度。起点终点必须在间隙三角面内并沿间隙方向，两者不能重合。',
};

export function solverPropertyContract(mode,type){
  const definition=mode?.solver==='hfem3d'&&definitions.find(row=>row.key===type.key);
  if(!definition)return {consumedBySolver:false,role:type.description||null,fields:[]};
  const role=type.key.slice('hfem3d.'.length);
  const fields=definition.fields.map(field=>{
    const constraint={...rules[field.key]};
    if(role==='finite_conductivity'&&field.key==='conductivity'){delete constraint.minimum;constraint.exclusiveMinimum=0;}
    return {key:field.key,type:field.type,required:field.required!==false,supportsExpressions:false,...constraint,...(field.options?{options:field.options}:{})};
  });
  return {consumedBySolver:true,role:roles[role],fields,
    ...(role==='wave_port'?{instanceParameters:[lineParameter]}:{}),
    ...(role==='lumped_port'?{instanceParameters:[lumpedLineParameter]}:{})};
}

export function hfem3dTemplateIssues(schema){
  const issues=[];
  for(const definition of definitions){
    const type=schema.types.find(row=>row.key===definition.key);
    if(!type){
      if(['hfem3d.analysis','hfem3d.wave_port'].includes(definition.key))
        issues.push({typeKey:definition.key,fieldPath:'typeKey',message:'模板缺少运行 S 参数所需的属性类型。'});
      continue;
    }
    if(type.targetScope!==definition.targetScope)
      issues.push({typeKey:type.key,fieldPath:'targetScope',message:`需要 ${definition.targetScope} 关联范围。`});
    for(const expected of definition.fields){
      const field=type.fields.find(row=>row.key===expected.key);
      if(!field||field.type!==expected.type||expected.options&&field.options.some(option=>!expected.options.includes(option)))
        issues.push({typeKey:type.key,fieldPath:'value.'+expected.key,message:`求解器需要兼容的 ${expected.type} 字段。`});
    }
  }
  return issues;
}

const bad=(message,fieldPath)=>Object.assign(Error(message),{code:'PROPERTY_VALUE_INVALID',fieldPath});
export function validateSolverProperty(mode,instance){
  const contract=solverPropertyContract(mode,{key:instance.typeKey});
  for(const rule of contract.fields){
    const value=instance.value?.[rule.key];
    // Optional fields (required=false) may be absent; present values are still checked.
    if(rule.required===false&&(value===undefined||value===null))continue;
    const legal=rule.type==='bool'?typeof value==='boolean':
      rule.type==='enum'?rule.options.includes(value):
      rule.type==='expression'?typeof value==='string':
      rule.type==='vector3'?Array.isArray(value)&&value.length===3&&value.every(component=>Number.isFinite(component)):
      typeof value==='number'&&Number.isFinite(value)&&(rule.type!=='int'||Number.isSafeInteger(value))&&
      !(value<rule.minimum||value>rule.maximum||value<=rule.exclusiveMinimum);
    if(!legal)throw bad(instance.name+' 的 '+rule.key+' 不符合当前求解器的类型或取值范围。','value.'+rule.key);
  }
}

export function propertyAgentQuery(schema,query){
  const {kind,typeId,typeKey,instanceId,bodyId,topologyId,search}=query;
  const mode=schema.mode??null;
  const validFilter=(input,max,key)=>{if(input!==undefined&&(typeof input!=='string'||input.length>max))throw bad('查询条件无效。',key);};
  for(const [key,value] of Object.entries({typeId,typeKey,instanceId,bodyId,topologyId,search}))validFilter(value,160,key);
  const types=new Map(schema.types.map(type=>[type.typeId,type]));
  if(kind==='property-type'){
    const type=typeId?types.get(typeId):schema.types.find(row=>row.key===typeKey);
    if(!type||typeKey&&type.key!==typeKey)throw bad('未找到指定的属性类型。','typeId');
    const contract=solverPropertyContract(mode,type);
    const fields=type.fields.map(field=>({
      ...field,supportsExpressions:['expression','vector3'].includes(field.type),
      solver:contract.fields.find(row=>row.key===field.key)??null,
    }));
    return {mode,type:{...type,fields},solver:contract};
  }
  if(kind==='property-instance'){
    const instance=schema.instances.find(row=>row.instanceId===instanceId);
    if(!instance)throw bad('未找到指定的属性实例。','instanceId');
    const type=types.get(instance.typeId);
    const {association,...rest}=instance;
    return {mode,instance:{...rest,associationStatus:association?.status},consumedBySolver:solverPropertyContract(mode,type??{}).consumedBySolver};
  }
  const offset=query.offset??0,limit=query.limit??20;
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>50)throw bad('查询需要有效分页，每页最多 50 项。','limit');
  const searchTerm=search?.trim().toLowerCase();
  const page=total=>({offset,limit,total,nextOffset:offset+limit<total?offset+limit:null});
  if(kind==='property-type-search'){
    const counts=new Map();
    for(const instance of schema.instances)counts.set(instance.typeId,(counts.get(instance.typeId)??0)+1);
    const matching=schema.types.filter(type=>(!typeId||type.typeId===typeId)&&(!typeKey||type.key===typeKey)&&
      (!searchTerm||[type.key,type.name].some(text=>text.toLowerCase().includes(searchTerm))));
    return {mode,page:page(matching.length),types:matching.slice(offset,offset+limit).map(type=>({
      typeId:type.typeId,key:type.key,name:type.name,fieldCount:type.fields.length,targetScope:type.targetScope,
      instanceCount:counts.get(type.typeId)??0,consumedBySolver:solverPropertyContract(mode,type).consumedBySolver,
    }))};
  }
  const rows=schema.instances.filter(row=>{
    const type=types.get(row.typeId);
    return (!typeId||row.typeId===typeId)&&(!typeKey||type?.key===typeKey)&&
      (!bodyId&&!topologyId||(row.targets??[row.target]).some(target=>target&&(!bodyId||target.bodyId===bodyId)&&(!topologyId||target.topologyId===topologyId)))&&
      (!searchTerm||[row.name,row.instanceId,type?.key,type?.name].some(text=>text?.toLowerCase().includes(searchTerm)));
  });
  const instances=rows.slice(offset,offset+limit).map(row=>{
    const type=types.get(row.typeId);
    const targets=row.targets??(row.target?[row.target]:[]);
    return {instanceId:row.instanceId,name:row.name,typeId:row.typeId,typeKey:type?.key,state:row.state,stateReason:row.stateReason,
      targetCount:targets.length,targets:targets.slice(0,3),hasIntegrationLine:Boolean(row.integrationLine),consumedBySolver:solverPropertyContract(mode,type??{}).consumedBySolver};
  });
  return {mode,instances,page:page(rows.length)};
}
