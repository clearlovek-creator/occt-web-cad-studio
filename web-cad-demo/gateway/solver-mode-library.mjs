import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { BUILTIN_SOLVER_MODES } from "../shared/solver-modes.mjs";

const fail=message=>{throw Object.assign(Error(message),{code:"SOLVER_MODE_INVALID"});};
export class SolverModeLibrary {
  constructor(dataDir,schemas){this.file=path.join(dataDir,"solver-mode-library.json");this.schemas=schemas;}
  list(){
    let custom=[];
    try{custom=JSON.parse(fs.readFileSync(this.file,"utf8"));}catch(error){if(error.code!=="ENOENT")throw error;}
    if(!Array.isArray(custom)||custom.length>64)fail("求解器模板库格式无效。");
    return [...BUILTIN_SOLVER_MODES,...custom];
  }
  get(id,version){
    const profile=this.list().find(profile=>profile.id===id);
    if(!profile||profile.version!==version)fail("模板已变化或不存在，请刷新模板列表后重试。");
    return profile;
  }
  save(input){
    const list=this.list(),custom=list.filter(x=>!x.builtin);
    const old=input.id?list.find(x=>x.id===input.id):null;
    if(input.id&&(!old||old.builtin||input.version!==old.version))fail("内置模板只读，或自定义模板版本已变化。");
    if(!old&&custom.length>=64)fail("自定义模式数量超过上限。");
    if(typeof input.name!=="string"||!input.name.trim()||input.name.trim().length>160||list.some(x=>x!==old&&x.name===input.name.trim()))fail("请输入唯一的模式名称。");
    if(![null,"hfem3d"].includes(input.solver)||!Array.isArray(input.types)||input.types.length>100)fail("求解器绑定或类型清单无效。");
    const record={schemaVersion:1,types:[],instances:[]};
    for(const type of input.types)this.schemas.createTypeIn(record,type);
    const types=this.schemas.validateSnapshot(record).types.map(({typeId,version,origin,createdAt,updatedAt,...definition})=>definition);
    const profile={id:old?.id??"user-"+randomUUID(),version:(old?.version??0)+1,name:input.name.trim(),solver:input.solver,builtin:false,types};
    const temporary=this.file+"."+randomUUID()+".tmp";
    try{fs.writeFileSync(temporary,JSON.stringify([...custom.filter(x=>x!==old),profile],null,2),{flag:"wx",flush:true});fs.renameSync(temporary,this.file);}
    finally{fs.rmSync(temporary,{force:true});}
    return profile;
  }
}
