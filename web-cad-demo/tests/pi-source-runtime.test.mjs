import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {piSourcePaths,piSourceProblem} from '../gateway/pi-source-runtime.mjs';
import {gatedGeometryGateway} from './helpers/gated-geometry-gateway.mjs';

test('a clone without Pi serves CAD and explains missing source and dependencies in the Agent API',async()=>{
  const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'web-cad-pi-source-'));
  const root=path.join(scratch,'pi-with-spaces 测试');
  let fixture;
  try{
    fixture=await gatedGeometryGateway(path.join(scratch,'data'),{PI_SDK_ROOT:root,PI_CLI_PATH:''});
    assert.equal((await fixture.get('/health')).ok,true);
    const create=()=>fixture.post('/pi/sessions',{documentId:'default',sessionId:'clean-clone'});
    const missing=await create();
    assert.equal(missing.status,503);
    assert.equal(missing.value.code,'PI_SDK_SOURCE_MISSING');
    assert.match(missing.value.error,/npm run setup:pi/);
    const paths=piSourcePaths(path.resolve('unused'),{PI_SDK_ROOT:root});
    for(const file of [paths.entry,paths.packagePath,paths.tsconfig,path.join(root,'package-lock.json')]){
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(file,'{}');
    }
    const dependencies=await create();
    assert.equal(dependencies.status,503);
    assert.equal(dependencies.value.code,'PI_SDK_DEPENDENCIES_MISSING');
    assert.match(dependencies.value.error,/npm run setup:pi/);
  }finally{
    if(fixture)assert.equal(await fixture.stop(),0);
    assert.equal(path.dirname(scratch),path.resolve(os.tmpdir()));
    assert.match(path.basename(scratch),/^web-cad-pi-source-/);
    fs.rmSync(scratch,{recursive:true,force:true});
  }
});

test('an explicitly provisioned source runtime can start a real Pi RPC session',
  {skip:!process.env.CAD_TEST_CLEAN_PI_ROOT,timeout:90000},async()=>{
    const data=fs.mkdtempSync(path.join(os.tmpdir(),'web-cad-pi-source-real-'));
    const root=path.resolve(process.env.CAD_TEST_CLEAN_PI_ROOT);
    let fixture;
    try{
      assert.equal(piSourceProblem(piSourcePaths(path.resolve('unused'),{PI_SDK_ROOT:root})),null);
      fixture=await gatedGeometryGateway(data,{PI_SDK_ROOT:root,PI_CLI_PATH:'',PI_CLI_CWD:'',
        PI_OFFLINE:'1',PI_SKIP_VERSION_CHECK:'1'});
      const reply=await fixture.post('/pi/sessions',{documentId:'default',sessionId:'clean-clone'});
      assert.equal(reply.status,200,JSON.stringify(reply));
      assert.equal(reply.value.ok,true);
      assert.equal(typeof reply.value.streamId,'string');
    }finally{
      if(fixture)assert.equal(await fixture.stop(),0);
      assert.equal(path.dirname(data),path.resolve(os.tmpdir()));
      assert.match(path.basename(data),/^web-cad-pi-source-real-/);
      fs.rmSync(data,{recursive:true,force:true});
    }
  });
