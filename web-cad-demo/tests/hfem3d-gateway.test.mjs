import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { crc32 } from "node:zlib";
import {randomUUID} from 'node:crypto';
import {createCadMcpHandler} from '../gateway/cad-mcp-server.mjs';
import { gatedGeometryGateway } from "./helpers/gated-geometry-gateway.mjs";
import { routeGeometryApi } from "../scripts/browser-api-route.cjs";

function unpack(data) {
  const entries={};
  for(let offset=0;data.readUInt32LE(offset)===0x04034b50;){
    const size=data.readUInt32LE(offset+18),nameLength=data.readUInt16LE(offset+26);
    const name=data.toString("utf8",offset+30,offset+30+nameLength);
    const entry=data.subarray(offset+30+nameLength,offset+30+nameLength+size);
    assert.equal(crc32(entry),data.readUInt32LE(offset+14));
    entries[name]=entry.toString("utf8");offset+=30+nameLength+size;
  }
  return entries;
}

for(const useCustom of [false,true])
test(`hfem3d ${useCustom?'custom':'built-in'} mode and MCP on real square coax CAD mesh`,{timeout:150000},async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),"hfem3d-cad-smoke-"));
  let f;
  const web=useCustom?null:process.env.HFEM3D_TEST_WEB_URL;
  try{
    f=await gatedGeometryGateway(data,{GEOMETRY_WORKER_TIMEOUT_MS:"60000",MESH_WORKER_TIMEOUT_MS:"100000",...(web?{WEB_ORIGIN:new URL(web).origin}:{})});
    const current=()=>f.get("/documents/default");
    const handle=createCadMcpHandler({apiRoot:f.api});
    const invoke=async(name,args,expectedCode)=>{
      const reply=await handle({id:1,method:'tools/call',params:{name,arguments:args}});
      const payload=JSON.parse(reply.result.content[0].text);
      assert.equal(reply.result.isError,Boolean(expectedCode),JSON.stringify(payload));
      if(expectedCode)assert.equal(payload.code,expectedCode,JSON.stringify(payload));
      return payload;
    };
    const catalog=await f.get("/simulation/modes");
    const hf=catalog.modes.find(row=>row.id==="hfem3d");
    assert.ok(hf?.builtin&&hf.types.length>=7);
    const seed=await f.cad("property.type.create",{key:"Old",targetScope:"project"});
    await f.cad("property.instance.create",{typeId:seed.type.typeId,name:"Old value",value:{}});
    const typeList=()=>f.cad("property.type.list");
    const baseline=await typeList();
    const conflict=await f.post("/commands",{operation:"property.mode.switch",documentId:"default",baseStateToken:baseline.stateToken,parameters:{modeId:hf.id,version:hf.version}});
    assert.equal(conflict.value.code,"SOLVER_MODE_CONFIRM_REQUIRED",JSON.stringify(conflict));
    const switched=await f.cad("property.mode.switch",{modeId:hf.id,version:hf.version,confirmed:true});
    assert.equal(switched.propertySchema.mode.solver,"hfem3d");
    assert.equal(switched.propertySchema.instances.length,0);
    const immutable=await f.post("/commands",{operation:"property.type.create",documentId:"default",parameters:{key:"No",targetScope:"project"}});
    assert.equal(immutable.value.code,"SOLVER_MODE_TYPE_LOCKED");
    const customTypes=hf.types.map(type=>type.key==='hfem3d.wave_port'?{...type,name:'用户波端口',fields:[...type.fields,
      {key:'quality_score',type:'double',label:'内部评分',description:'工程备注，不参与仿真',minimum:0,maximum:100,default:50}]}:type);
    const custom=await f.post("/simulation/modes",{name:"Custom HF",solver:"hfem3d",types:customTypes});
    assert.equal(custom.status,200,JSON.stringify(custom));
    const saved=custom.value.mode;
    await f.cad("property.mode.switch",{modeId:saved.id,version:saved.version});
    const updated=await f.post("/simulation/modes",{id:saved.id,name:saved.name,version:1,solver:"hfem3d",types:hf.types});
    assert.equal(updated.value.mode.version,2);
    assert.equal((await typeList()).propertySchema.mode.version,1);
    if(!useCustom)await f.cad("property.mode.switch",{modeId:hf.id,version:1});
    const described=await invoke('simulation__describe',{});
    assert.equal(described.mode.id,useCustom?saved.id:hf.id);
    assert.equal(described.mode.version,1);
    assert.equal(described.capabilities.adaptiveMesh,true);
    assert.deepEqual(described.templateIssues,[]);
    const outer=await f.cad("primitive.box",{width:4,depth:4,height:10});
    const inner=await f.cad("primitive.box",{width:1,depth:1,height:12,x:1.5,y:1.5,z:-1});
    const cut=await f.cad("boolean.cut",{}, {targetBody:outer.bodyId,toolBody:inner.bodyId});
    const faceIds=[...new Set((await f.cad("body.presentation",{}, {bodyId:cut.bodyId})).triangleFaceIds)];
    const endFaces=[];
    for(const topologyId of faceIds){
      const measured=await f.cad("geometry.measure",{}, {bodyId:cut.bodyId,selectionType:"face",selectionId:topologyId});
      if(Math.abs(measured.area-15)<1e-6&&[0,10].some(z=>Math.abs(measured.centroid[2]-z)<1e-6))endFaces.push({kind:"face",bodyId:cut.bodyId,topologyId,z:measured.centroid[2]});
    }
    assert.equal(endFaces.length,2);endFaces.sort((a,b)=>a.z-b.z);
    const types=new Map((await typeList()).types.map(type=>[type.key,type.typeId]));
    const add=(key,name,value,targets={})=>f.cad("property.instance.create",{typeId:types.get("hfem3d."+key),name,value,...targets});
    await add("analysis","Setup",{frequency_hz:4.951e9,default_boundary:"pec"});
    await f.cad("material.set",{name:"Air",category:"dielectric",relativePermittivity:1,relativePermeability:1,lossTangent:0,conductivity:0});
    await f.cad("body.update",{material:"Air"},{bodyId:cut.bodyId});
    for(const [i,{z,...face}] of endFaces.entries())await add("wave_port","P"+(i+1),{num_modes:1},{targets:[face]});
    const submitted=await f.post("/documents/default/mesh/jobs",{background:true,repairMode:"conservative",maxSize:0.75,qualityThreshold:.12});
    assert.equal(submitted.status,202,JSON.stringify(submitted));
    const id=submitted.value.meshJob.jobId;
    await f.until(async()=>{
      const res=await f.get("/mesh/jobs/"+id);
      if(res.meshJob?.state==="failed")throw Error(JSON.stringify(res.meshJob));
      return res.meshJob?.state==="complete";
    },"Square coax mesh not completed",90000);
    const exportJob=async(sweep,integrationLines)=>fetch(f.api+"/documents/default/simulation/hfem3d/export",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({jobId:id,baseStateToken:(await current()).stateToken,sweep,integrationLines})});
    const response=await exportJob();
    if(response.status!==200)assert.fail(await response.text());
    const entries=unpack(Buffer.from(await response.arrayBuffer()));
    assert.deepEqual(Object.keys(entries),["spec.json","model.hfmesh"]);
    const spec=JSON.parse(entries["spec.json"]);
    assert.equal(spec.frequency_hz,4.951e9);assert.equal(spec.ports.length,2);assert.equal(spec.bodies.length,1);
    assert.match(entries["model.hfmesh"],/\$Vertices\n[1-9]/);assert.match(entries["model.hfmesh"],/\$Tetrahedra\n[1-9]/);assert.match(entries["model.hfmesh"],/\$Faces\n[1-9]/);
    const sweep={kind:"linear",startHz:4.5e9,stopHz:5.5e9,points:3};
    const sweepZip=await exportJob(sweep);assert.equal(sweepZip.status,200);
    const withSweep=unpack(Buffer.from(await sweepZip.arrayBuffer()));
    assert.deepEqual(JSON.parse(withSweep["spec.json"]).sweep,{frequencies_hz:[4.5e9,5e9,5.5e9]});
    assert.equal(withSweep["model.hfmesh"],entries["model.hfmesh"]);
    const bad=await exportJob({...sweep,points:0});assert.equal(bad.status,422);
    const variable=(name,type,expression)=>f.cad("variable.set",{name,type,expression});
    await variable("coax_span","length","4 mm");
    await variable("inner_edge","length","0.15 cm");
    await variable("line_angle","angle","2 deg");
    const formulaLine={port:"P1",start_mm:[0,"coax_span / 2",0],end_mm:["inner_edge","coax_span / 2","0 mm"]};
    const {port:_,...instanceLine}=formulaLine;
    const ports=await f.cad("property.instance.list");
    const p1=ports.instances.find(record=>record.name==="P1"),p2=ports.instances.find(record=>record.name==="P2");
    const saveLine=(integrationLine,instanceId=p1.instanceId)=>f.cad("property.instance.update",{integrationLine},{instanceId});
    const line={port:"P1",start_mm:[0,2,0],end_mm:[1.5,2,0]};
    await saveLine(instanceLine);
    const checkedLine=async(expected)=>{
      const exported=await exportJob(sweep);
      if(!exported.ok)assert.fail(await exported.text());
      const files=unpack(Buffer.from(await exported.arrayBuffer()));
      assert.deepEqual(JSON.parse(files["spec.json"]).wave_port_integration_lines,[expected]);
      assert.equal(files["model.hfmesh"],entries["model.hfmesh"],"Unrelated variables do not require remeshing");
    };
    await checkedLine(line);
    await variable("coax_span","length","4.25 mm");
    await checkedLine({...line,start_mm:[0,2.125,0],end_mm:[1.5,2.125,0]});
    await variable("coax_span","length","4 mm");
    await saveLine({start_mm:[0,2,10],end_mm:[1.5,2,10]},p2.instanceId);
    const both=await exportJob(sweep);
    assert.deepEqual(JSON.parse(unpack(Buffer.from(await both.arrayBuffer()))["spec.json"]).wave_port_integration_lines,[
      line,{port:"P2",start_mm:[0,2,10],end_mm:[1.5,2,10]},
    ]);
    await saveLine(null,p2.instanceId);
    const rename=await f.cad("property.instance.update",{name:"P1-renamed"},{instanceId:p1.instanceId});
    assert.deepEqual(rename.instance.integrationLine,instanceLine);
    await checkedLine({...line,port:"P1-renamed"});
    await f.cad("property.instance.update",{name:"P1"},{instanceId:p1.instanceId});
    const page=await invoke('query_model',{kind:'property-search',typeKey:'hfem3d.wave_port',bodyId:cut.bodyId,limit:1});
    assert.equal(page.page.total,2);assert.equal(page.instances[0].instanceId,p1.instanceId);
    const next=await invoke('query_model',{kind:'property-search',typeKey:'hfem3d.wave_port',limit:1,offset:page.page.nextOffset,baseStateToken:page.stateToken});
    assert.equal(next.instances[0].instanceId,p2.instanceId);
    const typeRead=await invoke('query_model',{kind:'property-type',typeId:p1.typeId,baseStateToken:page.stateToken});
    const typeSearch=await invoke('query_model',{kind:'property-type-search',typeKey:'hfem3d.wave_port',baseStateToken:page.stateToken});
    assert.equal(typeSearch.types[0].instanceCount,2);
    assert.equal(typeRead.solver.consumedBySolver,true);
    assert.equal(typeRead.solver.instanceParameters[0].unit,'mm');
    if(useCustom)assert.equal(typeRead.type.fields.find(field=>field.key==='quality_score').solver,null);
    const editArgs=(baseStateToken,parameters)=>({baseStateToken,inputs:{instanceId:p1.instanceId},parameters});
    const preview=async(parameters,expected)=>invoke('property__instance__preview',editArgs((await current()).stateToken,{action:'update',...parameters}),expected);
    for(const term of ["line_angle","missing_line_variable"]){
      const payload=await preview({integrationLinePatch:{start_mm:[0,term,0]}},'HFEM3D_INTEGRATION_LINE_INVALID');
      assert.equal(payload.fieldPath,'integrationLine.start_mm');assert.match(payload.error,/P1 积分线起点.*Y:/);
    }
    await preview({integrationLinePatch:{start_mm:[1.5,2,0]}},'HFEM3D_INTEGRATION_LINE_INVALID');
    const tokenBeforePreview=(await current()).stateToken;
    const validation=await preview({integrationLinePatch:{start_mm:['0 mm','coax_span / 2',0]}});
    assert.deepEqual(validation.resolvedIntegrationLine,line);
    assert.equal(validation.meshCheck,'not-checked');
    assert.equal((await current()).stateToken,tokenBeforePreview);
    if(useCustom){
      assert.equal((await preview({valuePatch:{quality_score:101}},'PROPERTY_VALUE_INVALID')).fieldPath,'value.quality_score');
      const rejected=await invoke('property__instance__update',editArgs(tokenBeforePreview,{valuePatch:{quality_score:101}}),'PROPERTY_VALUE_INVALID');
      assert.equal(rejected.fieldPath,'value.quality_score');
    }
    const edited=await invoke('property__instance__update',editArgs(tokenBeforePreview,{integrationLinePatch:{start_mm:['0 mm','coax_span / 2',0]},
      ...(useCustom?{valuePatch:{quality_score:64}}:{})}));
    assert.deepEqual(edited.instance.integrationLine.end_mm,instanceLine.end_mm);
    if(useCustom)assert.deepEqual(edited.instance.value,{num_modes:1,quality_score:64});
    assert.equal((await invoke('query_model',{kind:'property-instance',instanceId:p2.instanceId})).instance.integrationLine,undefined);
    await invoke('query_model',{kind:'property-instance',instanceId:p1.instanceId,baseStateToken:tokenBeforePreview},'PROJECT_STATE_CONFLICT');
    await saveLine(null);
    const without=await exportJob(sweep);
    assert.equal(JSON.parse(unpack(Buffer.from(await without.arrayBuffer()))["spec.json"]).wave_port_integration_lines,undefined);
    assert.equal((await exportJob(sweep,[formulaLine])).status,422,"Run requests cannot override instance settings");
    const runsRoute="/documents/default/simulation/hfem3d/runs";
    let mcpCompletedRequestId;
    if(process.env.HFEM3D_PYTHON){
      assert.equal((await f.get(runsRoute)).available,true);
      const started=await f.post(runsRoute,{jobId:id,baseStateToken:(await current()).stateToken,sweep});
      assert.equal(started.status,202,JSON.stringify(started));
      const complete=await f.until(async()=>{
        const info=await f.get(runsRoute);
        if(info.run?.status==="failed")throw Error(info.run.error);
        return info.run?.status==="complete"?info.run:null;
      },"hfem3d sweep did not complete",60000);
      assert.equal(complete.completed,3);assert.equal(complete.result.channelCount,2);
      assert.deepEqual(complete.result.frequencies_hz,[4.5e9,5e9,5.5e9]);
      assert.ok(complete.result.s_magnitude.every(matrix=>matrix[1][0]>.94));
      await saveLine(instanceLine);
      await saveLine({start_mm:[-2,2,0],end_mm:[1.5,2,0]});
      const invalidMesh=await invoke('simulation__validate',{jobId:id,baseStateToken:(await current()).stateToken,sweep},'HFEM3D_NATIVE_VALIDATION_FAILED');
      assert.equal(invalidMesh.issues[0].instanceId,p1.instanceId);
      await saveLine(instanceLine);
      const configuration={jobId:id,baseStateToken:(await current()).stateToken,sweep};
      assert.equal((await invoke('simulation__validate',configuration)).frequencyCount,3);
      assert.equal((await f.get(runsRoute)).run.runId,complete.runId,'preflight must not create a run');
      const requestId=randomUUID();
      mcpCompletedRequestId=requestId;
      const reversed=await invoke('simulation__start',{...configuration,requestId});
      assert.equal((await invoke('simulation__start',{...configuration,requestId})).run.runId,reversed.run.runId);
      assert.equal((await invoke('simulation__get_run',{requestId})).run.runId,reversed.run.runId);
      const lined=await f.until(async()=>{
        const info=await f.get(runsRoute);
        if(info.run?.status==="failed")throw Error(info.run.error);
        return info.run?.status==="complete"?info.run:null;
      },"hfem3d reversed-line sweep did not complete",60000);
      assert.deepEqual(lined.result.wave_port_integration_lines,[line]);
      assert.deepEqual(lined.integrationLineInputs[0].end_mm,formulaLine.end_mm);
      const observed=await invoke('simulation__get_run',{runId:reversed.run.runId});
      assert.equal(observed.run.status,'complete');
      assert.equal(observed.run.resultSummary.channelCount,2);
      assert.equal(observed.run.result,undefined);
      assert.equal((await invoke('simulation__get_run',{runId:complete.runId})).run.status,'complete');
      for(const [i,matrix] of complete.result.s_real.entries()){
        assert.ok(Math.abs(matrix[1][0]+lined.result.s_real[i][1][0])<1e-10);
        assert.ok(Math.abs(matrix[0][0]-lined.result.s_real[i][0][0])<1e-10);
      }
    }
    if(process.env.HFEM3D_ACCEPTANCE_OUTPUT){
      const out=path.resolve(process.env.HFEM3D_ACCEPTANCE_OUTPUT);
      fs.mkdirSync(out,{recursive:true});for(const [name,value] of Object.entries(entries))fs.writeFileSync(path.join(out,name),value);
    }
    if(web){
      const {chromium}=await import("playwright");
      const browser=await chromium.launch({executablePath:process.env.WORKBENCH_CHROME_PATH??"C:/Program Files/Google/Chrome/Application/chrome.exe",headless:true,args:["--use-angle=swiftshader","--enable-unsafe-swiftshader"]});
      try{
        const page=await browser.newPage({viewport:{width:1280,height:860}});page.setDefaultTimeout(10000);
        await routeGeometryApi(page,f.api,web);
        await page.goto(web);
        const tree=page.getByTestId("project-tree");
        const viewport=page.getByTestId("cad-viewport");
        const waitForArrow=(port,coordinates)=>page.waitForFunction(({port,coordinates})=>{
          const mount=document.querySelector('[data-testid="cad-viewport"]');
          return mount?.getAttribute("data-wave-port-line-port")===port&&mount.getAttribute("data-wave-port-line")===coordinates;
        },{port,coordinates:JSON.stringify(coordinates)});
        if(process.env.HFEM3D_PYTHON){
          await tree.getByText("P1",{exact:true}).click();
          await waitForArrow("P1",[[0,2,0],[1.5,2,0]]);
          assert.equal(await page.getByTestId("property-schema-panel").count(),0,"Single click should not open the instance editor");
        }
        await tree.getByText("P1",{exact:true}).dblclick();
        const editor=page.getByTestId("property-schema-panel");
        const start=editor.getByRole("textbox",{name:"积分线起点",exact:true});
        await start.waitFor();
        if(process.env.HFEM3D_PYTHON)assert.equal(await start.inputValue(),"0, coax_span / 2, 0");
        await start.fill("0 mm，coax_span / 2，0");
        await editor.getByRole("textbox",{name:"积分线终点",exact:true}).fill("inner_edge, coax_span / 2, 0 mm");
        await editor.getByRole("button",{name:"保存实例",exact:true}).click();
        await editor.getByRole("status").filter({hasText:"实例已保存"}).waitFor();
        await waitForArrow("P1",[[0,2,0],[1.5,2,0]]);
        const canvasImage=await viewport.locator("canvas").screenshot();
        const arrowPixels=await page.evaluate(async encoded=>{
          const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],{type:"image/png"}));
          const context=new OffscreenCanvas(bitmap.width,bitmap.height).getContext("2d");
          context.drawImage(bitmap,0,0);
          const {data}=context.getImageData(0,0,bitmap.width,bitmap.height);
          let count=0;
          for(let i=0;i<data.length;i+=4)
            if(Math.abs(data[i]-235)<12&&Math.abs(data[i+1]-89)<12&&Math.abs(data[i+2]-11)<12)count++;
          bitmap.close();
          return count;
        },canvasImage.toString("base64"));
        assert.ok(arrowPixels>=5,"Viewport should render the orange arrow on the port");
        await tree.getByText("P2",{exact:true}).dblclick();
        const p2Start=editor.getByRole("textbox",{name:"积分线起点",exact:true});
        await p2Start.waitFor();
        assert.equal(await p2Start.inputValue(),"");
        await page.waitForFunction(()=>!document.querySelector('[data-wave-port-line-port]'));
        assert.equal(await viewport.getAttribute("data-wave-port-line"),null);
        const p2End=editor.getByRole("textbox",{name:"积分线终点",exact:true});
        const save=editor.getByRole("button",{name:"保存实例",exact:true});
        await p2Start.fill("0, 2, 10");
        await p2End.fill("1.5, 2, 10");
        await save.click();
        await waitForArrow("P2",[[0,2,10],[1.5,2,10]]);
        await tree.getByText("P1",{exact:true}).click();
        await waitForArrow("P1",[[0,2,0],[1.5,2,0]]);
        await tree.getByText("P2",{exact:true}).click();
        await waitForArrow("P2",[[0,2,10],[1.5,2,10]]);
        await p2Start.fill("");
        await p2End.fill("");
        await save.click();
        await page.waitForFunction(()=>!document.querySelector('[data-wave-port-line-port]'));
        await f.until(async()=>!(await invoke('query_model',{kind:'property-instance',instanceId:p2.instanceId})).instance.integrationLine,
          'Browser did not commit clearing P2');
        await tree.getByRole("button",{name:/仿真管理$/}).click();
        await tree.getByRole("button",{name:/工程模式.*hfem3d/}).click();
        const panel=page.getByTestId("simulation-mode-panel");
        if(process.env.HFEM3D_PYTHON){
          assert.equal(await panel.getByText("设置积分线",{exact:true}).count(),0);
          await panel.getByRole("combobox",{name:"求解方式"}).selectOption("list");
          await panel.getByRole("textbox",{name:"频点列表 (GHz)"}).fill("4.8, 5.1");
          const submitted=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith(runsRoute));
          await panel.getByRole("button",{name:"开始仿真",exact:true}).click();
          const accepted=await submitted;
          assert.equal(accepted.status(),202,await accepted.text());
          await panel.getByRole("status").filter({hasText:"求解完成 · 2 / 2"}).waitFor({timeout:45000});
          await panel.getByRole("cell",{name:"5.1",exact:true}).waitFor();
          const saved=await f.get(runsRoute);
          assert.deepEqual(saved.run.integrationLineInputs[0].start_mm,["0 mm","coax_span / 2",0]);
          assert.deepEqual(saved.run.result.wave_port_integration_lines,[line]);
        }
        const download=page.waitForEvent("download");
        await panel.getByRole("button",{name:"导出 hfem3d 输入",exact:true}).click();
        assert.equal((await download).suggestedFilename(),"hfem3d-input.zip");
        await panel.getByRole("combobox",{name:"工程模式",exact:true}).selectOption("general");
        const dialog=page.getByRole("dialog",{name:"切换工程模式并移除旧属性"});
        await dialog.getByText(/4 个实例/).first().waitFor();
        await page.keyboard.press("Escape");
        await dialog.waitFor({state:"hidden"});
        assert.equal(await panel.getByRole("combobox",{name:"工程模式",exact:true}).inputValue(),"hfem3d");
        assert.equal((await typeList()).propertySchema.mode.solver,"hfem3d");
      }finally{await browser.close();}
    }
    if(process.env.HFEM3D_PYTHON){
      const requestId=randomUUID();
      const options={jobId:id,baseStateToken:(await current()).stateToken,requestId,sweep:{...sweep,points:201}};
      const plan=createCadMcpHandler({apiRoot:f.api,mode:'plan'});
      const denied=await plan({id:1,method:'tools/call',params:{name:'simulation__start',arguments:options}});
      assert.equal(denied.result.isError,true);
      assert.equal((await invoke('simulation__get_run',{requestId})).run,null);
      const {run}=await invoke('simulation__start',options);
      await invoke('simulation__cancel',{runId:run.runId});
      await f.until(async()=>{
        const status=(await invoke('simulation__get_run',{requestId})).run.status;
        assert.ok(['running','cancelling','cancelled'].includes(status),status);
        return status==='cancelled';
      },'Original simulation did not stop');
      assert.equal((await invoke('simulation__get_run',{requestId:mcpCompletedRequestId})).run.status,'complete');
    }
    await f.cad("transform.translate",{dx:1,dy:0,dz:0},{bodyId:cut.bodyId});
    const stale=await exportJob();assert.equal(stale.status,409,await stale.text());
  }finally{
    if(f)assert.equal(await f.stop(),0);
    assert.equal(path.dirname(data),path.resolve(os.tmpdir()));assert.match(path.basename(data),/^hfem3d-cad-smoke-/);
    fs.rmSync(data,{recursive:true,force:true});
  }
});
