const {_electron:electron}=require('@playwright/test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const root=path.resolve(__dirname,'..');
// 문제팩 손상과 내보내기 실패는 해당 기능만 실패하고 학습 기록을 잠그지 않는다.
async function checkIsolatedFailures(){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'yoursql-isolated-ui-'));let app;
 try{
  fs.mkdirSync(path.join(directory,'problem-packs'));fs.writeFileSync(path.join(directory,'problem-packs','broken.json'),'{');
  fs.writeFileSync(path.join(directory,'updates.json'),JSON.stringify({repository:''}));
  // 제외된 팩의 예정 복습은 기록을 지우지 않고 목록에서만 뺀다.
  fs.writeFileSync(path.join(directory,'learning.json'),JSON.stringify({days:{},records:{missing_query:{kind:'query',reviewCount:0,reviewTotal:3,reviewFailed:false,due:'2024-01-01'}}}));
  app=await electron.launch({args:[root],env:{...process.env,SQL_PRACTICE_DATA_DIR:directory,YOURSQL_TEST_HIDDEN:process.platform==='darwin'?'1':'0'},timeout:60000});
  const page=await app.firstWindow();await page.waitForFunction(()=>!document.getElementById('start-daily').disabled,null,{timeout:60000});
  assert.match(await page.locator('#storage-notice').textContent(),/문제팩.*broken\.json/s);
  assert.equal(await page.locator('#review-badge').textContent(),'0');
  assert.equal((await page.evaluate(()=>window.practice.learning())).records.missing_query.due,'2024-01-01');
  await page.waitForFunction(()=>document.getElementById('engine-dot').classList.contains('ready'),null,{timeout:90000});
  const {logId}=await page.evaluate(()=>window.practice.submit({id:'level1_01',sql:'SELECT 1'}));
  await app.evaluate(({dialog},filePath)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath});},directory);
  // 권한 오류를 운영체제와 관계없이 재현한다.
  await app.evaluate(()=>{const fs=process.getBuiltinModule('node:fs'),write=fs.writeFileSync;fs.writeFileSync=(...args)=>{fs.writeFileSync=write;throw Object.assign(new Error('EACCES: permission denied'),{code:'EACCES'});};});
  assert.match(await page.evaluate(id=>window.practice.exportLog(id).then(()=>'',e=>e.message),logId),/EACCES/);
  assert.equal((await page.evaluate(()=>window.practice.storageState())).status,'ok');
  assert.deepEqual(await page.evaluate(()=>window.practice.saveDraft({id:'level1_01',sql:'SELECT 2'})),{ok:true});
  // 화면이 중단되면 한 번 다시 불러오고, 곧바로 또 중단되면 종료를 막지 않는다.
  const crash=()=>app.evaluate(({BrowserWindow})=>{BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer();});
  const loaded=app.evaluate(({BrowserWindow})=>new Promise(resolve=>BrowserWindow.getAllWindows()[0].webContents.once('did-finish-load',()=>resolve(true))));
  await crash();assert.equal(await loaded,true);
  const child=app.process(),exited=new Promise(resolve=>child.once('exit',()=>resolve(true)));
  await crash();await new Promise(resolve=>setTimeout(resolve,1000));
  await app.evaluate(({app})=>{setTimeout(()=>app.quit(),0);}).catch(()=>{});
  assert.equal(await Promise.race([exited,new Promise(resolve=>setTimeout(()=>resolve(false),20000))]),true,'중단된 화면에서 종료');
  app=null;
 }finally{if(app)await app.close();fs.rmSync(directory,{recursive:true,force:true});}
 console.log('손상된 문제팩 제외·내보내기 실패 후 학습 유지·화면 중단 복구와 종료 PASS');
}
(async()=>{
 for(const name of ['learning.json','progress.json']){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'yoursql-recovery-ui-')),file=path.join(directory,name);
  let app;try{
   fs.writeFileSync(file,'{');fs.writeFileSync(path.join(directory,'updates.json'),JSON.stringify({repository:''}));
   app=await electron.launch({args:[root],env:{...process.env,SQL_PRACTICE_DATA_DIR:directory,YOURSQL_TEST_HIDDEN:process.platform==='darwin'?'1':'0'},timeout:60000});
   const page=await app.firstWindow();await page.locator('#storage-notice').waitFor();
   assert.match(await page.locator('#storage-notice').textContent(),/복구/);assert.match(await page.locator('#storage-notice').textContent(),new RegExp(name.replace('.','\\.')));
   assert.equal(await page.locator('#start-daily').isEnabled(),false);assert.equal(fs.existsSync(path.join(directory,'engine/mysql-data')),false);
   const denied=await page.evaluate(()=>window.practice.bootstrap().then(()=>false,e=>e.message));assert.match(denied,/복구/);
   assert.equal(fs.readFileSync(file,'utf8'),'{');
   fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});await page.screenshot({path:path.join(root,'artifacts',`recovery-${name}.png`)});
   fs.writeFileSync(file+'.bak',JSON.stringify(name==='learning.json'?{days:{},records:{blank1:{passed:true}}}:{level1_01:{sql:'SELECT 789 AS preserved'}}));
   await page.locator('#retry-storage').click();await page.waitForFunction(()=>!document.getElementById('start-daily').disabled,null,{timeout:60000});
   assert.match(await page.locator('#storage-notice').textContent(),/최신 기록/);assert.match(await page.locator('#storage-notice').textContent(),/복원/);
   if(name==='progress.json')assert.equal((await page.evaluate(()=>window.practice.bootstrap())).progress.level1_01.sql,'SELECT 789 AS preserved');
   else assert.equal((await page.evaluate(()=>window.practice.learning())).records.blank1.passed,true);
   assert.ok(fs.readdirSync(directory).some(n=>n.startsWith(name+'.corrupt-')));
   await page.screenshot({path:path.join(root,'artifacts',`recovered-${name}.png`)});
  }catch(error){
   if(app)console.error('복구 화면 상태',await app.firstWindow().then(page=>page.locator('body').innerText()).catch(()=>''));
   const log=path.join(directory,'engine/mysql.log');if(fs.existsSync(log))console.error(fs.readFileSync(log,'utf8').split('\n').slice(-20).join('\n'));
   throw error;
  }finally{if(app)await app.close();fs.rmSync(directory,{recursive:true,force:true});}
 }
 await checkIsolatedFailures();
 console.log('기록 손상 시 창 유지·변경 차단·폴더 안내·재시도·백업 복원·초안 보존 PASS');
})().catch(e=>{console.error(e);process.exitCode=1;});
