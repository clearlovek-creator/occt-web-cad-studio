export const MAX_HFEM3D_POINTS = 201;
const invalid=message=>{throw Object.assign(Error(message),{code:"HFEM3D_SWEEP_INVALID"});};
const positive=f=>typeof f==="number"&&Number.isFinite(f)&&f>0;

/** Canonical settings use Hz. Both endpoints are included for range sweeps. */
export function hfem3dFrequencies(config, singleFrequency) {
  if(config!==undefined){
    const allowed={single:['kind'],list:['kind','valuesHz'],linear:['kind','startHz','stopHz','points'],log:['kind','startHz','stopHz','points']};
    if(!config||typeof config!=='object'||Array.isArray(config)||!Object.hasOwn(allowed,config.kind)||
      Object.keys(config).some(key=>!allowed[config.kind].includes(key)))invalid("求解方式或扫频字段不受支持。");
  }
  if(config===undefined||config?.kind==="single"){
    if(!positive(singleFrequency))invalid("请在高频求解设置中输入有效单点频率。");
    return [singleFrequency];
  }
  if(config?.kind==="list"){
    const values=config.valuesHz;
    if(!Array.isArray(values)||values.length<2||values.length>MAX_HFEM3D_POINTS||values.some((f,i)=>!positive(f)||(i>0&&f<=values[i-1])))
      invalid("频点列表须严格递增，包含 2 至 201 个正频率。");
    return values.slice();
  }
  const start=config?.startHz,stop=config?.stopHz,n=config?.points;
  if(!["linear","log"].includes(config?.kind)||!positive(start)||!positive(stop)||start>=stop||!Number.isInteger(n)||n<2||n>MAX_HFEM3D_POINTS)
    invalid("起始频率须小于终止频率，扫频点数为 2 至 201。");
  const a=Math.log(start),b=Math.log(stop);
  const list=Array.from({length:n},(_,i)=>i===0?start:i===n-1?stop:
    config.kind==="log"?Math.exp(a+(b-a)*i/(n-1)):start+(stop-start)*(i/(n-1)));
  if(list.some((f,i)=>!positive(f)||(i>0&&f<=list[i-1])))invalid("频点无法区分，请扩大扫频范围或减少点数。");
  return list;
}

export function configureHfem3dInput(input,config,integrationLines,lumpedLines) {
  // Fall back to the sweep captured from the "高频求解设置" instance when the
  // request did not supply an explicit sweep override.
  let effectiveConfig=config;
  let singleFrequency=input.spec.frequency_hz;
  if(effectiveConfig===undefined&&input.spec.sweep){
    const s=input.spec.sweep;
    if(s.kind==="single")effectiveConfig=undefined;
    else if(s.kind==="list")effectiveConfig={kind:"list",valuesHz:s.valuesHz};
    else effectiveConfig={kind:s.kind,startHz:s.startHz,stopHz:s.stopHz,points:s.points};
  }
  const frequencies=hfem3dFrequencies(effectiveConfig,singleFrequency);
  const lines=hfem3dIntegrationLines(integrationLines,input.spec.ports??[]);
  let spec={...input.spec};
  if(!spec.frequency_hz)spec={...spec,frequency_hz:frequencies[0]};
  if(lines.length)spec={...spec,wave_port_integration_lines:lines};
  if(lumpedLines?.length)spec={...spec,ports:spec.ports.map(port=>{
    const line=lumpedLines.find(l=>l.port===port.name&&port.type==="lumped");
    return line?{...port,integration_line_m:[line.start_m,line.end_m]}:port;
  })};
  const adaptive=Boolean(spec.analysis?.adaptive);
  if(adaptive)spec={...spec,analysis:{...spec.analysis,frequencies_hz:frequencies}};
  input={...input,spec};
  if(frequencies.length===1)return {input,frequencies,settings:{kind:"single"},integrationLines:lines};
  const settings=effectiveConfig?.kind==="list"?{kind:"list",valuesHz:frequencies}:(effectiveConfig?.kind?{kind:effectiveConfig.kind,startHz:effectiveConfig.startHz,stopHz:effectiveConfig.stopHz,points:effectiveConfig.points}:{kind:"list",valuesHz:frequencies});
  return {input:{...input,spec:adaptive?spec:{...spec,sweep:{frequencies_hz:frequencies}}},frequencies,settings,integrationLines:lines};
}

function hfem3dIntegrationLines(lines,ports){
  if(lines===undefined)return [];
  const fail=message=>{throw Object.assign(Error(message),{code:"HFEM3D_INTEGRATION_LINE_INVALID"});};
  if(!Array.isArray(lines)||lines.length>ports.length)fail("每个波端口最多设置一条积分线。");
  const seen=new Set();
  const point=p=>Array.isArray(p)&&p.length===3&&p.every(v=>typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<=1e9);
  return lines.map(line=>{
    const port=ports.find(p=>p.name===line?.port);
    if(!port||port.num_modes!==1||seen.has(line.port)||!point(line.start_mm)||!point(line.end_mm)||line.start_mm.every((v,i)=>v===line.end_mm[i]))
      fail("积分线须关联现有单模波端口，并给出两个不同的三维坐标（mm）。");
    seen.add(line.port);
    return {port:line.port,start_mm:line.start_mm.slice(),end_mm:line.end_mm.slice()};
  });
}
