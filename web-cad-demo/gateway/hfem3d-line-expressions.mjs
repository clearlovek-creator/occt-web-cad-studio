import {isPropertyVector,propertyLengthCoordinates} from "../shared/property-vector.mjs";

const invalid=(message,fieldPath='integrationLine')=>{throw Object.assign(Error(message),{code:"HFEM3D_INTEGRATION_LINE_INVALID",fieldPath});};

export function normalizeHfem3dIntegrationLine(line,typeKey,numModes){
  if(line===null||line===undefined)return undefined;
  if(typeKey!=="hfem3d.wave_port"&&typeKey!=="hfem3d.lumped_port")
    invalid("积分线只可保存到 WavePort 或集总端口实例。");
  if(typeKey==="hfem3d.wave_port"&&Number(numModes)!==1)
    invalid("积分线只可保存到单模 WavePort 实例。");
  if(typeof line!=='object'||Array.isArray(line)||Object.keys(line).some(key=>!['start_mm','end_mm'].includes(key)))
    invalid("积分线必须包含起点和终点。");
  for(const [key,label] of [['start_mm','起点'],['end_mm','终点']])
    if(!isPropertyVector(line[key]))invalid("积分线"+label+"需要三个数字或长度表达式。",'integrationLine.'+key);
  const normalize=(parts,key)=>{
    try{propertyLengthCoordinates(parts);}catch(error){invalid(error.message,'integrationLine.'+key);}
    return parts.map(part=>typeof part==="string"?part.trim():part);
  };
  const start_mm=normalize(line.start_mm,'start_mm'),end_mm=normalize(line.end_mm,'end_mm');
  if(start_mm.every((part,i)=>part===end_mm[i]))invalid("积分线起点和终点不能相同。");
  return {start_mm,end_mm};
}

export async function evaluateHfem3dIntegrationLine(instance,numModes,evaluate){
  const {start_mm:start,end_mm:end}=normalizeHfem3dIntegrationLine(instance.integrationLine,instance.typeKey,numModes);
  const endpoint=async(parts,key,label)=>{
    try{
      const xyz=propertyLengthCoordinates(parts);
      const values=xyz.every(value=>typeof value==="number")?xyz:await evaluate(xyz);
      if(!Array.isArray(values)||values.length!==3||!values.every(value=>Number.isFinite(value)&&Math.abs(value)<=1e9))
        throw Error("端点必须为范围内的三个有效长度坐标。");
      return values;
    }catch(error){
      invalid(instance.name+" 积分线"+label+"："+error.message,'integrationLine.'+key);
    }
  };
  const a=await endpoint(start,'start_mm','起点'),b=await endpoint(end,'end_mm','终点');
  if(a.every((value,index)=>value===b[index]))invalid(instance.name+' 的积分线起点和终点求值后重合。');
  return {port:instance.name,start_mm:a,end_mm:b};
}

/** Runs inside the document action that checks the request state token and
 * captures the solver inputs. Numeric coordinates go directly to the solver. */
export async function resolveHfem3dLineExpressions(ports,schema,evaluate){
  const waveTypes=new Set(schema.types.filter(type=>type.key==="hfem3d.wave_port").map(type=>type.typeId));
  const instances=new Map(schema.instances.filter(item=>item.state==="active"&&waveTypes.has(item.typeId)).map(item=>[item.name,item]));
  const resolved=[],inputs=[];
  for(const solverPort of ports){
    const port=solverPort.name,instance=instances.get(port);
    if(!instance?.integrationLine)continue;
    resolved.push(await evaluateHfem3dIntegrationLine(instance,solverPort.num_modes,evaluate));
    inputs.push({instanceId:instance.instanceId,port,...instance.integrationLine});
  }
  return {lines:resolved,inputs};
}

/** Lumped (gap) ports need a mandatory integration line that defines the gap
 * direction/height directly in the spec (metres), unlike the optional wave-port
 * polarity line. Returns `{lines:[{port,start_m,end_m}], inputs}`. */
export async function resolveHfem3dLumpedLines(ports,schema,evaluate){
  const lumpedTypes=new Set(schema.types.filter(type=>type.key==="hfem3d.lumped_port").map(type=>type.typeId));
  const instances=new Map(schema.instances.filter(item=>item.state==="active"&&lumpedTypes.has(item.typeId)).map(item=>[item.name,item]));
  const lines=[],inputs=[];
  for(const solverPort of ports){
    if(solverPort.type!=="lumped")continue;
    const instance=instances.get(solverPort.name);
    if(!instance?.integrationLine)
      invalid(`${solverPort.name} 集总端口缺少间隙积分线。`,'integrationLine');
    const line=await evaluateHfem3dIntegrationLine(instance,1,evaluate);
    const toMeters=p=>p.map(v=>v*0.001);
    lines.push({port:solverPort.name,start_m:toMeters(line.start_mm),end_m:toMeters(line.end_mm)});
    inputs.push({instanceId:instance.instanceId,port:solverPort.name,...instance.integrationLine});
  }
  return {lines,inputs};
}
