import {routeGeometryApi,geometryApiUrl} from './browser-api-route.cjs';
/* Native disposable projects plus explicit progress-protocol UI fixtures. No user project writes. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
const root=path.resolve(import.meta.dirname,'..'),data=fs.mkdtempSync(path.join(os.tmpdir(),'cad-project-loading-ui-')),api='http://127.0.0.1:8902/api',screenshots=path.join(root,'.artifacts/project-loading');fs.mkdirSync(screenshots,{recursive:true});
const states=new Map(),passed=[],errors=[];let gateway,browser,page;
async function start(){gateway=spawn(process.execPath,['gateway/server.mjs'],{cwd:root,env:{...process.env,GEOMETRY_PORT:'8902',GEOMETRY_DATA_DIR:data},windowsHide:true,stdio:['ignore','pipe','pipe']});await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Project load UI gateway startup timeout')),20000);gateway.once('error',reject);gateway.stdout.on('data',chunk=>{if(chunk.includes('Geometry gateway ready')){clearTimeout(timer);resolve();}});});}
async function stop(){if(!gateway)return;const old=gateway;gateway=null;const done=new Promise(resolve=>old.once('exit',resolve));old.kill();await done;}
async function http(route,body){const response=await fetch(api+route,{...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});return {status:response.status,...await response.json()};}
async function cad(id,operation,parameters={},inputs={}){const old=states.get(id),result=await http('/commands',{documentId:id,operation,parameters,inputs,baseRevision:old?.revision||0,...(old?.stateToken?{baseStateToken:old.stateToken}:{})});assert.equal(result.ok,true,JSON.stringify({code:result.code,error:result.error}));states.set(id,result);return result;}
async function check(name,fn){await fn();passed.push(name);console.log('PASS '+name);}
const manager=()=>page.getByTestId('workspace-manager');
async function openManager(){await page.locator('.workspace-identity').click();await manager().waitFor();}
const row=id=>manager().locator(`[data-workspace-id=${id}]`);
async function restoreFromUnsavedFixture(id) {
  await row(id).getByRole('button', { name: '恢复', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: '当前工程有未保存的更改' });
  await confirmation.getByRole('button', { name: '直接切换', exact: true }).click();
}
try{
  await start();for(const id of ['default','cold_ui','broken_ui','shared_ui','repair_ui'])await cad(id,'primitive.box',{width:12,depth:16,height:24});const repairType=await cad('repair_ui','property.type.create',{key:'Setup',fields:[{key:'frequency',type:'double'}]});await cad('repair_ui','property.instance.create',{typeId:repairType.type.typeId,name:'RecoveredSetup',value:{frequency:3}});const cold=await cad('cold_ui','document.summary');await stop();
  const directory=path.join(data,'history','broken_ui'),manifestFile=path.join(directory,'manifest.json'),manifest=JSON.parse(fs.readFileSync(manifestFile,'utf8')),brokenFile=path.join(directory,manifest.current),brokenBytes=Buffer.from('BINFILE'+'invalid-native-data'.repeat(20));fs.writeFileSync(brokenFile,brokenBytes);manifest.checksums[manifest.current]=crypto.createHash('sha256').update(brokenBytes).digest('hex');delete manifest.projectData[manifest.current];manifest.undo=[];manifest.redo=[];fs.writeFileSync(manifestFile,JSON.stringify(manifest));await start();
  const propertyFile=path.join(data,'property-schemas','repair_ui.json');await stop();fs.writeFileSync(propertyFile,'{torn property file');await start();assert.equal((await http('/health')).runtime.documentRestoreRequests,0);
  browser=await chromium.launch({executablePath:process.env.WORKBENCH_CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  page=await browser.newPage({viewport:{width:1440,height:960}});page.setDefaultTimeout(12000);page.on('pageerror',error=>errors.push(error.message));await routeGeometryApi(page,api);await page.goto(process.env.WORKBENCH_URL||'http://localhost:3000/',{waitUntil:'networkidle'});await page.getByTestId('feature-tree').locator('[data-body-id]').first().waitFor();
  await check('the workspace list distinguishes an unrequested checkpoint from a loaded native project',async()=>{
    await openManager();await row('cold_ui').getByText('等待按需载入',{exact:true}).waitFor();assert.equal((await http('/health')).runtime.documentRestoreRequests,1,'Only the active default project should have loaded');await row('default').getByText('已载入',{exact:true}).waitFor();await page.screenshot({path:path.join(screenshots,'deferred-list.png'),fullPage:true});
  });
  await check('progress phases stay readable while the actual activation is pending, then native restoration happens once',async()=>{
    let release;const hold=new Promise(resolve=>release=resolve);let waiting=true,activations=0;
    // Deliberately delay the HTTP activation and supply a loading-phase UI fixture;
    // the final geometry, identities and restore count still come from the real worker.
    await page.route('**/api/documents/cold_ui/load-status',route=>waiting?route.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':new URL(page.url()).origin},body:JSON.stringify({ok:true,documentId:'cold_ui',load:{state:'loading',phase:'restoring-geometry',elapsedMs:2500}})}):route.fallback());
    await page.route('**/api/projects/cold_ui/activate',async route=>{activations++;await hold;await route.continue({url:geometryApiUrl(route.request().url(),api)});});
    try{await restoreFromUnsavedFixture('cold_ui');const progress=manager().getByRole('status',{name:'工程载入状态'});await progress.getByText('恢复 BRep 几何',{exact:true}).waitFor();assert.ok(await progress.getByText(/已等待 2 秒/).isVisible());assert.equal(await row('cold_ui').getByRole('button',{name:'恢复',exact:true}).isDisabled(),true);assert.equal((await http('/documents/cold_ui/load-status')).load.state,'unloaded');await page.screenshot({path:path.join(screenshots,'progress.png'),fullPage:true});waiting=false;release();await page.waitForFunction(()=>document.querySelector('main.cad-shell')?.dataset.documentId==='cold_ui');await page.getByTestId('feature-tree').locator('[data-body-id]').first().waitFor();assert.equal(activations,1);const after=await cad('cold_ui','document.summary');assert.deepEqual(after.entityIdentities,cold.entityIdentities);assert.equal(after.stateToken,cold.stateToken);assert.equal((await http('/health')).runtime.documentRestoreRequests,2);}finally{waiting=false;release();await page.unroute('**/api/projects/cold_ui/activate');await page.unroute('**/api/documents/cold_ui/load-status');}
  });
  await check('a corrupt project reports a local failure without switching or clearing the current healthy project',async()=>{
    const before=await cad('cold_ui','document.summary');await openManager();await restoreFromUnsavedFixture('broken_ui');await row('broken_ui').getByText('载入失败',{exact:true}).waitFor();await manager().getByRole('alert').getByText(/当前工程保持不变/).waitFor();await page.waitForFunction(()=>{const node=document.querySelector('[data-testid=workspace-manager] [role=alert]'),window=document.querySelector('[data-testid=operation-window]');if(!node||!window)return false;const rect=node.getBoundingClientRect();return rect.top>=0&&rect.bottom<=window.getBoundingClientRect().bottom;});assert.equal(await row('broken_ui').getByRole('button',{name:'恢复',exact:true}).isDisabled(),true);assert.equal(await page.locator('main.cad-shell').getAttribute('data-document-id'),'cold_ui');assert.equal((await cad('cold_ui','document.summary')).stateToken,before.stateToken);assert.ok(fs.readFileSync(brokenFile).equals(brokenBytes));await page.screenshot({path:path.join(screenshots,'isolated-failure.png'),fullPage:true});
  });
  await check('workspace failure messages and controls remain reachable at narrow widths',async()=>{
    await page.setViewportSize({width:700,height:850});await row('broken_ui').scrollIntoViewIfNeeded();assert.ok(await row('broken_ui').locator('.workspace-recovery-error').isVisible());assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));const close=page.getByRole('button',{name:'关闭操作窗口',exact:true});assert.equal(await close.evaluate(node=>{const r=node.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')===node;}),true);await page.screenshot({path:path.join(screenshots,'narrow.png'),fullPage:true});
  });
  await check('a certified checkpoint can repair torn properties through the visible recovery action without dropping values',async()=>{
    await page.setViewportSize({width:1440,height:960});await row('repair_ui').scrollIntoViewIfNeeded();await row('repair_ui').getByText(/绑定的完整检查点恢复/).waitFor();assert.equal(await row('repair_ui').getByRole('button',{name:'恢复',exact:true}).isDisabled(),false);await restoreFromUnsavedFixture('repair_ui');await page.waitForFunction(()=>document.querySelector('main.cad-shell')?.dataset.documentId==='repair_ui');const instances=await cad('repair_ui','property.instance.list');assert.equal(instances.instances[0].value.frequency,3);assert.equal(instances.instances[0].name,'RecoveredSetup');assert.ok(fs.readdirSync(path.dirname(propertyFile)).some(name=>name.startsWith('repair_ui.json.')&&name.endsWith('.corrupt')&&fs.readFileSync(path.join(path.dirname(propertyFile),name),'utf8')==='{torn property file'));await openManager();await row('repair_ui').getByText('已载入',{exact:true}).waitFor();await page.screenshot({path:path.join(screenshots,'repaired-properties.png'),fullPage:true});
  });
  assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:passed.length,browserErrors:errors,screenshots},null,2));
}catch(error){if(page){await page.screenshot({path:path.join(screenshots,'failure.png'),fullPage:true});console.error((await page.locator('body').innerText()).slice(-5000));}throw error;}
finally{await browser?.close();await stop();assert.ok(path.resolve(data).startsWith(path.resolve(os.tmpdir())+path.sep));fs.rmSync(data,{recursive:true,force:true});}
