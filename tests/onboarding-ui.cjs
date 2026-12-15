// 새 설치 첫 실행 안내 창: 목표 저장, 재실행 시 생략, 설정에서 다시 보기를 확인한다.
const {_electron:electron}=require('@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const packaged=process.argv.includes('--packaged');
const executable=process.platform==='win32'?path.join(root,'dist','YourSQL-win32-x64','YourSQL.exe'):path.join(root,'dist','YourSQL-darwin-arm64','YourSQL.app','Contents','MacOS','YourSQL');
const shots=process.env.YOURSQL_ONBOARDING_SHOTS;
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'yoursql-onboarding-'));
fs.cpSync(path.join(root,'theme'),path.join(directory,'theme'),{recursive:true});
fs.writeFileSync(path.join(directory,'updates.json'),JSON.stringify({repository:''}));
const launch=()=>electron.launch({...(packaged?{executablePath:executable,args:[]}:{args:[root]}),
  env:{...process.env,SQL_PRACTICE_DATA_DIR:directory,YOURSQL_TEST_ONBOARDING:'1',YOURSQL_TEST_HIDDEN:process.platform==='darwin'?'1':'0'},timeout:60000});
const shot=async(page,name)=>{if(shots)await page.screenshot({path:path.join(shots,`${name}.png`)});};
(async()=>{
  let app;
  try{
    app=await launch();
    const guide=await app.firstWindow();
    assert.match(guide.url(),/onboarding\.html$/);
    assert.equal(app.windows().length,1,'안내를 마치기 전에는 본 창을 열지 않는다');
    await guide.getByRole('heading',{name:'매일 조금씩, 스스로 쓰는 SQL'}).waitFor();
    await shot(guide,'1-welcome');
    await guide.getByRole('button',{name:'시작하기'}).click();
    await guide.getByRole('button',{name:'빈칸을 눌러 정답 보기'}).click();
    assert.match(await guide.locator('#ob-demo-feedback').textContent(),/WHERE/);
    await shot(guide,'2-cycle');
    await guide.locator('#ob-next').click();
    await guide.getByRole('radio',{name:/2세트/}).click();
    assert.match(await guide.locator('#ob-goal-count').textContent(),/빈칸 12문제 \+ 쿼리 4문제/);
    assert.match(await guide.locator('#ob-goal-days').textContent(),/40개 단원을 20일/);
    await guide.locator('#ob-cycles').fill('0');
    await guide.locator('#ob-next').click();
    assert.equal(await guide.locator('#ob-goal-error').isVisible(),true,'잘못된 목표에서는 다음 단계로 가지 않는다');
    await guide.locator('#ob-cycles').fill('2');
    await shot(guide,'3-goal');
    await guide.locator('#ob-next').click();
    // 실제 OS 예약을 만들지 않도록 알림은 끈 채로 둔다.
    assert.equal(await guide.locator('#ob-reminder').isChecked(),false);
    await shot(guide,'4-reminder');
    await guide.locator('#ob-next').click();
    await guide.getByRole('tab',{name:'복습'}).click();
    assert.match(await guide.locator('#ob-tour-tips').textContent(),/3일 뒤·7일 뒤/);
    await shot(guide,'5-tour');
    await guide.locator('#ob-next').click();
    assert.match(await guide.locator('#ob-final-goal').textContent(),/2세트/);
    assert.match(await guide.locator('#ob-final-reminder').textContent(),/꺼짐/);
    await shot(guide,'6-ready');
    const opened=app.waitForEvent('window');
    await guide.getByRole('button',{name:'학습 시작하기'}).click();
    const page=await opened;
    await page.waitForFunction(()=>!document.getElementById('start-daily').disabled,null,{timeout:60000});
    assert.match(await page.locator('#daily-goal-detail').textContent(),/목표 2세트 중 0세트 완료/);
    for(let i=0;i<50&&app.windows().length>1;i++)await new Promise(r=>setTimeout(r,100));
    assert.equal(app.windows().length,1,'안내 창은 본 창이 열린 뒤 닫힌다');
    const saved=JSON.parse(fs.readFileSync(path.join(directory,'learning.json'),'utf8'));
    assert.equal(saved.settings.onboarded,true);assert.equal(saved.settings.dailyCycles,2);
    await app.close();

    app=await launch();
    const again=await app.firstWindow();
    assert.match(again.url(),/index\.html$/,'안내를 마친 뒤에는 바로 본 창을 연다');
    await again.waitForFunction(()=>!document.getElementById('start-daily').disabled,null,{timeout:60000});
    await again.locator('#open-settings').click();
    const replay=app.waitForEvent('window');
    await again.getByRole('button',{name:'튜토리얼 다시 보기'}).click();
    const tutorial=await replay;
    await tutorial.getByRole('heading',{name:'학습 방법을 다시 살펴볼까요?'}).waitFor();
    assert.equal(await tutorial.locator('#ob-cycles').inputValue(),'2');
    const closed=tutorial.waitForEvent('close');
    await tutorial.getByRole('button',{name:'닫기'}).click();
    await closed;
    assert.equal(JSON.parse(fs.readFileSync(path.join(directory,'learning.json'),'utf8')).settings.dailyCycles,2);
    await app.close();app=null;
    console.log('첫 실행 안내 검사 통과');
  }catch(error){console.error(error);process.exitCode=1;}
  finally{if(app)await app.close().catch(()=>{});fs.rmSync(directory,{recursive:true,force:true});}
})();
