// 실제 앱에서 일일 학습·화면 분리·설정창·MySQL 채점·재시작을 확인한다.
const {_electron:electron}=require('@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..'),data=fs.mkdtempSync(path.join(root,'.0.0.2-ui-runtime-'));
fs.cpSync(path.join(root,'theme'),path.join(data,'theme'),{recursive:true});
fs.writeFileSync(path.join(data,'updates.json'),JSON.stringify({repository:''}));
const rootCopy=process.argv.includes('--root-copy');
const packaged=rootCopy||process.argv.includes('--packaged');
// 각 운영체제에서 동일한 화면·채점 검사를 실행한다.
const executable=process.platform==='win32'?path.join(root,'dist','YourSQL-win32-x64','YourSQL.exe'):rootCopy?path.join(root,'YourSQL.app','Contents','MacOS','YourSQL'):path.join(root,'dist','YourSQL-darwin-arm64','YourSQL.app','Contents','MacOS','YourSQL');
const hidden=process.platform==='darwin';
const launch=(directory=data)=>electron.launch({...(process.env.YOURSQL_TEST_EXECUTABLE||packaged?{executablePath:process.env.YOURSQL_TEST_EXECUTABLE||executable,args:[]}:{args:[root]}),env:{...process.env,SQL_PRACTICE_DATA_DIR:directory,YOURSQL_TEST_HIDDEN:hidden?'1':'0'},timeout:60000});

async function checkCarryoverAndComparison(directory){
  fs.mkdirSync(directory);
  fs.writeFileSync(path.join(directory,'updates.json'),JSON.stringify({repository:''}));
  const {Learning}=require('../lib/learning.cjs'),{PracticeStore}=require('../lib/core.cjs');
  const unit=require('../content/lessons.cjs')[0];
  const clock=new Date();clock.setHours(12,0,0,0);clock.setDate(clock.getDate()-1);
  const learning=new Learning(directory,()=>clock);
  for(const card of unit.cards)learning.answer({id:card.id,answer:card.answer});
  // 두 SQL 중 두 번째를 먼저 푼 경우에도 남은 첫 번째의 초안을 연다.
  learning.queryResult(unit.queries[1],{status:'correct'});
  const draft="SELECT customer_id,name FROM customers WHERE city='서울' AND customer_id=1 ORDER BY customer_id";
  new PracticeStore(directory).saveDraft(unit.queries[0],draft);
  const app=await launch(directory);
  try{
    const page=await app.firstWindow();
    await page.waitForFunction(()=>document.getElementById('engine-text').textContent.includes('로컬 전용'),null,{timeout:60000});
    const start=page.getByRole('button',{name:'미완료 문제 이어 풀기'});
    await start.waitFor();
    assert.equal(await page.locator('#daily-progress').getAttribute('value'),'7');
    assert.match(await page.locator('#daily-count').textContent(),/^1문제$/);
    await start.click();
    assert.equal(await page.locator('#editor').inputValue(),draft);
    const compare=page.locator('.grade-comparison');
    const submit=async sql=>{
      await page.locator('#editor').fill(sql);
      await page.locator('#submit').click();
      await page.waitForFunction(()=>!document.getElementById('submit').disabled);
      await compare.waitFor();
    };
    await submit(draft);
    assert.equal(await compare.locator('.grade-tables caption').count(),2);
    assert.match(await compare.textContent(),/누락 [1-9]행/);
    await submit("SELECT c.customer_id,c.name FROM customers c JOIN (SELECT 1 UNION ALL SELECT 2) d WHERE c.city='서울' ORDER BY c.customer_id");
    assert.match(await compare.textContent(),/중복 추가12/);
    await submit("SELECT customer_id,name FROM customers WHERE city='서울' ORDER BY customer_id DESC");
    assert.match(await compare.textContent(),/1번째 행부터 순서가 다릅니다/);
    await submit("SELECT customer_id AS id,name FROM customers WHERE city='서울' ORDER BY customer_id");
    assert.match(await compare.textContent(),/열 이름 또는 순서가 다릅니다/);
    await submit("SELECT customer_id,name FROM customers WHERE city='서울' ORDER BY customer_id");
    assert.match(await page.locator('#grade-panel').textContent(),/정답입니다/);
    await page.locator('#review-reminder-dialog').waitFor({state:'visible'});
    await page.locator('#review-reminder-dialog [data-close-dialog]').first().click();
    await page.locator('#query-return').click();
    assert.match(await page.locator('#daily-detail').textContent(),/빈칸 6\/6 · 쿼리 2\/2/);
    assert.match(await page.locator('#daily-goal-detail').textContent(),/오늘 목표 달성/);
    await app.evaluate(({dialog},file)=>{
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});
    },path.join(root,'examples','seongsu-clothing-analysis.json'));
    await page.locator('.learning-nav [data-mode="query"]').click();
    await page.locator('#import-pack').click();
    await page.getByText('1개 문제를 가져왔습니다.').waitFor();
    await page.locator('#query-search').fill('성수');
    await page.getByRole('button',{name:'성수에서 의류 점포 수가 가장 많이 늘어난 상권'}).click();
    assert.match(await page.locator('#problem-description').textContent(),/증가율 분모/);
    // 자유 연습은 정답 뒤 목록 조건에 맞는 다음 안 푼 문제로 이어지고 해설 탭은 닫힌다.
    await page.locator('#query-back').click();
    await page.locator('#query-search').fill('');
    await page.locator('[data-query-level="2"]').click();
    const rows=page.locator('#catalog-rows button');
    const freeId=await rows.first().getAttribute('data-problem-id'),followingTitle=await rows.nth(1).textContent();
    await rows.first().click();
    assert.equal(await page.locator('.learning-nav [aria-current]').getAttribute('data-mode'),'query');
    assert.equal(await page.locator('#next-daily-query').isVisible(),false);
    // 풀이 기법을 알려 주는 주제는 맞힌 뒤에만 보인다.
    assert.equal(await page.locator('#problem-topic').isVisible(),false);
    await page.locator('#solution').click();
    await page.locator('#solution-panel').waitFor({state:'visible'});
    await page.locator('#editor').fill((await page.evaluate(id=>window.practice.solution(id),freeId)).sql);
    await page.locator('#submit').click();
    // 정답 뒤에는 결과 옆의 다음 문제가 유일한 주 버튼이고 통과한 테스트는 접혀 있다.
    await page.locator('#output #next-daily-query.primary').waitFor({state:'visible'});
    assert.equal(await page.locator('#problem-topic').isVisible(),true);
    assert.equal(await page.locator('#submit').evaluate(e=>e.classList.contains('primary')),false);
    assert.equal(await page.locator('#grade-panel .case').first().isVisible(),false);
    await page.locator('#editor').press('End');await page.keyboard.type(' ');
    assert.equal(await page.locator('#submit').evaluate(e=>e.classList.contains('primary')),true);
    await page.locator('#next-daily-query').click();
    await page.waitForFunction(title=>document.getElementById('problem-title').textContent===title,followingTitle);
    // 풀이 상태로 목록을 거르고, 오답만 보는 중에는 푼 뒤 다음 오답으로 이동한다.
    const status=name=>page.locator(`[data-query-status="${name}"]`),wrongIds=[];
    for(let i=0;i<2;i++){
      await page.locator('#query-back').click();
      await rows.nth(i+1).click();
      wrongIds.push(await page.evaluate(()=>window.practice.learning().then(()=>document.querySelector('.problem-item.selected').dataset.id)));
      await page.locator('#editor').fill('SELECT 1');await page.locator('#submit').click();
      await page.waitForFunction(()=>document.getElementById('grade-panel').textContent.includes('오답입니다'));
      await page.waitForFunction(()=>!document.getElementById('submit').disabled);
    }
    await page.locator('#query-back').click();
    assert.notEqual(await rows.first().locator('xpath=ancestor::tr/td[4]').textContent(),'—');
    assert.equal(await rows.nth(1).locator('xpath=ancestor::tr/td[4]').textContent(),'—');
    for(const [name,count] of [['wrong',2],['done',1],['new',57],['all',60]]){
      await status(name).click();
      assert.equal(await rows.count(),count,name);
      assert.equal(await status(name).locator('span').textContent(),String(count));
    }
    await status('wrong').click();await rows.first().click();
    await page.locator('#editor').fill((await page.evaluate(id=>window.practice.solution(id),wrongIds[0])).sql);
    await page.locator('#submit').click();await page.locator('#next-daily-query').click();
    await page.waitForFunction(id=>document.querySelector('.problem-item.selected').dataset.id===id,wrongIds[1]);
    await page.locator('#query-back').click();
    assert.equal(await rows.count(),1);
    await status('all').click();await rows.nth(2).click();
    assert.equal(await page.locator('#solution-tab').isVisible(),false);
    // 조건에 맞는 문제를 모두 풀었으면 목록으로 돌아간다.
    await page.locator('#query-back').click();
    await page.locator('#query-search').fill(await rows.first().textContent());
    assert.equal(await rows.count(),1);
    await rows.first().click();
    assert.match(await page.locator('#next-daily-query').textContent(),/문제 목록으로/);
    await page.locator('#next-daily-query').click();
    await page.locator('#catalog-screen').waitFor({state:'visible'});
  }finally{await app.close();}
}
async function main(){
  let app;
  const errors=[];
  try{
    app=await launch();
    let page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));
    assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),!hidden);
    assert.equal(await page.locator('.brand small').textContent(),require('../package.json').version);
    await page.waitForFunction(()=>!document.getElementById('start-daily').disabled,null,{timeout:60000});
    await page.waitForFunction(()=>document.getElementById('engine-text').textContent.includes('로컬 전용'),null,{timeout:60000});
    for(const unit of require('../content/lessons.cjs')){
      for(const card of unit.cards){
        const result=await page.evaluate(value=>window.practice.run(value),{id:card.problemId||unit.query,sql:card.sql.replace('___',card.answer)});
        assert.equal(result.status,'success',`${card.id}: ${result.error||''}`);
      }
    }
    const today=(await page.evaluate(()=>window.practice.learning())).today.date;
    // 화면의 현지 날짜에서 다음 날을 구해 빈칸·SQL 재오답의 실제 예약을 확인한다.
    const nextDate=new Date(`${today}T12:00:00`);nextDate.setDate(nextDate.getDate()+1);
    const tomorrow=`${nextDate.getFullYear()}-${String(nextDate.getMonth()+1).padStart(2,'0')}-${String(nextDate.getDate()).padStart(2,'0')}`;
    assert.equal(await page.locator('#start-extra').isVisible(),false);
    assert.equal(await page.locator('#today-screen #calendar-days').count(),0);
    assert.equal(await page.locator('#daily-count span').first().evaluate(el=>getComputedStyle(el).fontSize),'28px');
    assert.equal(await page.locator('.mode-cards, #home-units').count(),0);
    await page.locator('.learning-nav [data-mode="activity"]').click();
    assert.equal(await page.locator('#activity-screen').isVisible(),true);
    const [year,month,day]=today.split('-').map(Number);
    const days=page.locator('#calendar-days button');
    const selectedDay=page.locator('#calendar-days [aria-pressed="true"]');
    const heading=page.locator('#calendar-month');
    const currentDay=page.locator(`[data-date="${today}"]`);
    assert.equal(await heading.textContent(),`${year}년 ${month}월`);
    assert.equal(await days.count(),new Date(year,month,0).getDate());
    assert.equal(await page.locator('#calendar-days > span').count(),new Date(year,month-1,1).getDay());
    assert.equal(await currentDay.textContent(),String(day));
    assert.equal(await selectedDay.getAttribute('data-date'),today);
    assert.equal(await page.locator('#calendar-next').isDisabled(),true);
    if(tomorrow.slice(0,7)===today.slice(0,7)){
      assert.equal(await page.locator(`[data-date="${tomorrow}"]`).isDisabled(),true);
    }
    await currentDay.focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await selectedDay.getAttribute('data-date'),today);
    await page.keyboard.press('ArrowLeft');
    const previousDay=new Date(year,month-1,day-1);
    assert.equal(await selectedDay.textContent(),String(previousDay.getDate()));
    await page.locator('#calendar-today').click();
    await page.screenshot({path:path.join(root,'artifacts','learning-heatmap.png')});
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1100,750));
    assert.ok(await page.locator('.calendar-layout').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.screenshot({path:path.join(root,'artifacts','learning-heatmap-compact.png')});
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1440,940));
    assert.equal(await page.locator(`[data-date="${today}"]`).getAttribute('data-status'),'none');
    await page.locator('#calendar-prev').click();
    const previousMonth=new Date(year,month-2,1);
    assert.equal(await heading.textContent(),`${previousMonth.getFullYear()}년 ${previousMonth.getMonth()+1}월`);
    await selectedDay.focus();
    await page.keyboard.press('ArrowLeft');
    assert.equal(await selectedDay.textContent(),String(new Date(year,month-2,0).getDate()));
    await page.locator('#calendar-next').click();
    await page.locator('#calendar-next').click();
    assert.equal(await heading.textContent(),`${year}년 ${month}월`);
    assert.equal(await selectedDay.getAttribute('data-date'),today);
    await page.locator('.learning-nav [data-mode="concept"]').click();
    assert.equal(await page.locator('#concept-units .unit-card').count(),40);
    assert.equal(await page.locator('#concept-units .curriculum-heading').count(),5);
    assert.match(await page.locator('#concept-units .unit-card').first().textContent(),/시작 전/);
    // 처음 여는 단원은 빈칸보다 개념을 먼저 보여 준다.
    await page.locator('#concept-units .unit-card').last().click();
    await page.locator('#daily-concept-dialog').waitFor({state:'visible'});
    assert.equal(await page.locator('#lesson-screen').isVisible(),false);
    assert.equal(await page.locator('#daily-concept-copy').textContent(),require('../content/lessons.cjs').at(-1).concept);
    await page.locator('#begin-blanks').click();
    assert.ok(await page.locator('#lesson-tables .schema-column').count()>0);
    assert.ok(await page.locator('#lesson-tables table').count()>0);
    assert.match(await page.locator('#session-position').textContent(),/1 \/ 6/);
    await page.screenshot({path:path.join(root,'artifacts','0.0.2-advanced-concept.png')});
    await page.locator('.learning-nav [data-mode="today"]').click();
    assert.equal(await page.locator('#workspace').isVisible(),false);
    assert.equal(await page.locator('#theme-select').isVisible(),false);
    await page.locator('#open-settings').click();
    assert.equal(await page.locator('#theme-select').isVisible(),true);
    assert.equal(await page.locator('#daily-goal-cycles').inputValue(),'1');
    await page.locator('#daily-goal-cycles').fill('0');await page.locator('#save-daily-goal').click();
    assert.match(await page.locator('#daily-goal-status').textContent(),/1 이상의 정수/);
    assert.equal((await page.evaluate(()=>window.practice.learning())).settings.dailyCycles,1);
    await page.locator('#daily-goal-cycles').fill('1');await page.locator('#save-daily-goal').click();
    assert.match(await page.locator('#daily-goal-summary').textContent(),/1세트 · 빈칸 6개 \+ 쿼리 2개 · 총 8문제/);
    await page.locator('#theme-select').selectOption('macos-dark');
    await page.screenshot({path:path.join(root,'artifacts','0.0.2-settings-dark.png')});
    await page.locator('#theme-select').selectOption('macos-light');
    await page.locator('[aria-label="설정 닫기"]').click();
    await page.screenshot({path:path.join(root,'artifacts','0.0.2-today.png')});
    // 홈의 마지막 단원까지 실제 스크롤하고, 난이도 목록에서 풀이 화면으로 진입한다.
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1100,750));
    const screen=await page.locator('#learning-screen').evaluate(el=>({height:el.clientHeight,content:el.scrollHeight,bottom:el.getBoundingClientRect().bottom,viewport:innerHeight}));
    assert.ok(screen.content>screen.height,'홈에 독립된 스크롤 영역이 있어야 한다');
    assert.ok(screen.bottom<=screen.viewport+1,'홈 아래쪽이 창 밖으로 넘치지 않아야 한다');
    await page.locator('#learning-screen').hover();await page.mouse.wheel(0,1800);
    await page.waitForFunction(()=>document.getElementById('learning-screen').scrollTop>0);
    await page.locator('[data-open="activity"]').scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(root,'artifacts','0.0.2-home-scroll.png')});
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1440,940));
    await page.locator('.learning-nav [data-mode="query"]').click();
    assert.equal(await page.locator('#workspace').isVisible(),false);
    assert.equal(await page.locator('#catalog-rows tr').count(),300);
    for(let level=1;level<=5;level++){
      await page.locator(`[data-query-level="${level}"]`).click();
      assert.equal(await page.locator('#catalog-rows tr').count(),60);
      assert.ok((await page.locator('#catalog-rows .catalog-level').allTextContents()).every(text=>text===`${level}단계`));
    }
    await page.locator('[data-query-level="2"]').click();
    await page.locator('#query-search').fill('없는문제검색');
    assert.equal(await page.locator('#catalog-rows button').count(),0);
    await page.locator('#query-search').fill('');
    await page.screenshot({path:path.join(root,'artifacts','0.0.2-query-catalog.png')});
    await page.locator('#catalog-rows button').first().click();
    assert.equal(await page.locator('#workspace').isVisible(),true);
    assert.equal(await page.locator('#sidebar').isVisible(),false);
    // 가장 작은 창에서도 열 설명을 숨기지 않고 글자는 12px 이상, 가로로 넘치지 않아야 한다.
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1100,750));
    await page.waitForFunction(()=>innerWidth<=1100);
    assert.equal(await page.locator('#schema-list .schema-column span').first().isVisible(),true);
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('body *')].filter(el=>el.checkVisibility()&&[...el.childNodes].some(n=>n.nodeType===3&&n.data.trim())&&parseFloat(getComputedStyle(el).fontSize)<12).map(el=>el.id||el.className)),[]);
    for(const selector of ['.topbar','.nav-row','.editor-toolbar'])assert.ok(await page.locator(selector).evaluate(el=>el.scrollWidth<=el.clientWidth+1),selector);
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1440,940));
    await page.locator('#editor').fill('SELECT 321 AS saved_draft');
    // 해설의 정답은 여러 줄과 문법색으로 읽을 수 있어야 한다.
    await page.locator('#solution').click();
    await page.locator('#solution-panel').waitFor({state:'visible'});
    assert.equal(await page.locator('#editor').isVisible(),true);
    assert.match(await page.locator('#solution-sql').textContent(),/^SELECT[\s\S]+\nFROM /);
    assert.ok(await page.locator('#solution-sql .sql-keyword').count()>1);
    // 힌트는 문제와 편집기를 가리지 않고 한 단계씩 열리며, 다른 탭을 다녀와도 남는다.
    await page.locator('#hint').click();
    assert.equal(await page.locator('dialog[open]').count(),0);
    assert.equal(await page.locator('#hint-list .hint-step').count(),1);
    await page.locator('#next-hint').click();
    await page.locator('#result-tab').click();await page.locator('#hint-tab').click();
    assert.equal(await page.locator('#hint-list .hint-step').count(),2);
    // 리셋은 알림의 실행 취소로 되돌릴 수 있어야 한다.
    await page.locator('#reset-sql').click();
    assert.notEqual(await page.locator('#editor').inputValue(),'SELECT 321 AS saved_draft');
    await page.locator('.toast').getByRole('button',{name:'실행 취소'}).click();
    assert.equal(await page.locator('#editor').inputValue(),'SELECT 321 AS saved_draft');
    await page.locator('#query-back').click();
    assert.equal(await page.locator('[data-query-level="2"]').getAttribute('aria-pressed'),'true');
    await page.locator('#catalog-rows button').first().click();
    assert.equal(await page.locator('#editor').inputValue(),'SELECT 321 AS saved_draft');
    await page.locator('.learning-nav [data-mode="today"]').click();
    await page.locator('#start-daily').click();
    await page.locator('#daily-concept-dialog').waitFor({state:'visible'});
    assert.equal(await page.locator('#lesson-screen').isVisible(),false);
    assert.match(await page.locator('#daily-concept-copy').textContent(),/SELECT.*FROM/);
    await page.screenshot({path:path.join(root,'artifacts','daily-concept.png')});
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#today-screen').isVisible(),true);
    await page.locator('#start-daily').click();
    await page.locator('#begin-blanks').click();
    // 오늘의 학습에서 시작한 빈칸은 오늘의 학습으로 표시하고 같은 곳으로 돌아간다.
    assert.equal(await page.locator('.learning-nav [aria-current]').getAttribute('data-mode'),'today');
    await page.locator('#leave-lesson').click();
    assert.equal(await page.locator('#today-screen').isVisible(),true);
    await page.locator('#start-daily').click();await page.locator('#begin-blanks').click();
    // 초점 테두리가 빈칸 바로 옆의 따옴표·괄호를 덮지 않아야 한다.
    await page.locator('#blank-input').focus();
    assert.ok(await page.locator('#blank-input').evaluate(el=>{const s=getComputedStyle(el),ring=parseFloat(s.outlineWidth)+parseFloat(s.outlineOffset);return ring>0&&Math.min(parseFloat(s.marginLeft),parseFloat(s.marginRight))>=ring;}),'빈칸 옆 글자가 초점 테두리에 가리지 않아야 한다');
    await page.locator('#blank-input').fill('WRONG');await page.locator('#blank-check').click();
    await page.locator('#blank-feedback').waitFor({state:'visible'});
    assert.match(await page.locator('#blank-feedback').textContent(),/복습에 등록.*첫 복습:/);
    // 가장 작은 창에서도 지시문과 오답 판정이 함께 보이고 색·글자로 오답을 구분한다.
    assert.match(await page.locator('#blank-feedback strong').textContent(),/오답/);
    assert.equal(await page.locator('#blank-input').getAttribute('aria-invalid'),'true');
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1100,750));
    for(const id of ['lesson-prompt','blank-input','blank-feedback']){
      assert.ok(await page.locator(`#${id}`).evaluate(el=>{const r=el.getBoundingClientRect(),s=document.getElementById('learning-screen').getBoundingClientRect();return r.top>=s.top&&r.bottom<=s.bottom;}),`${id}가 화면 안에 보여야 한다`);
    }
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1440,940));
    assert.equal(await page.locator('#review-badge').textContent(),'0');
    await page.locator('.learning-nav [data-mode="review"]').click();
    assert.equal(await page.locator('#review-screen').isVisible(),true);
    assert.equal(await page.locator('#start-review').isDisabled(),true);
    assert.equal(await page.locator('#upcoming-list .review-item').count(),1);
    await page.locator('.learning-nav [data-mode="today"]').click();
    await page.locator('#start-daily').click();await page.locator('#begin-blanks').click();
    await page.locator('#blank-reveal').click();
    await page.waitForFunction(()=>document.getElementById('blank-feedback').textContent.includes('SELECT'));
    await page.locator('#blank-input').fill('select');await page.locator('#blank-check').click();await page.locator('#next-blank').click();
    await page.locator('.learning-nav [data-mode="today"]').click();
    assert.match(await page.locator('#daily-detail').textContent(),/빈칸 1\/6/);
    await page.locator('#start-daily').click();
    await page.locator('#begin-blanks').click();
    await page.locator('#blank-input').fill('FROM');
    await page.screenshot({path:path.join(root,'artifacts','0.0.2-lesson.png')});
    await page.locator('#blank-check').click();await page.locator('#next-blank').click();
    await page.locator('#blank-input').fill('WHERE');await page.locator('#blank-check').click();await page.locator('#next-blank').click();
    for(const card of require('../content/lessons.cjs')[0].cards.slice(3)){
      await page.locator('#blank-input').fill(card.answer);await page.locator('#blank-check').click();await page.locator('#next-blank').click();
    }
    assert.equal(await page.locator('#workspace').isVisible(),true);
    assert.equal(await page.locator('.problem-item').count(),300);
    assert.equal(await page.locator('.learning-nav [aria-current]').getAttribute('data-mode'),'today');
    await page.locator('#editor').fill("SELECT customer_id,name FROM customers WHERE city='서울' ORDER BY customer_id");
    await page.locator('#submit').click();
    await page.waitForFunction(()=>document.getElementById('grade-panel').textContent.includes('정답입니다'),null,{timeout:60000});
    await page.locator('#next-daily-query').waitFor({state:'visible'});
    assert.match(await page.locator('#daily-detail').textContent(),/빈칸 6\/6 · 쿼리 1\/2/);
    assert.equal(await page.locator('#daily-progress').getAttribute('max'),'8');
    assert.equal(await page.locator(`[data-date="${today}"]`).getAttribute('data-status'),'partial');
    // 자동 반복과 열린 대화상자에서는 다음 문제로 이동하지 않는다.
    await page.locator('#editor').evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,altKey:true,repeat:true,bubbles:true})));
    assert.match(await page.locator('#query-mission').textContent(),/오늘의 쿼리 1 \/ 2/);
    await page.locator('#open-settings').click();
    await page.keyboard.press(process.platform==='darwin'?'Meta+Alt+Enter':'Control+Alt+Enter');
    assert.match(await page.locator('#query-mission').textContent(),/오늘의 쿼리 1 \/ 2/);
    await page.keyboard.press('Escape');
    // 편집기에서 다음 쿼리 단축키를 눌러 이동하고 입력 초점을 유지한다.
    await page.locator('#editor').focus();
    await page.keyboard.press(process.platform==='darwin'?'Meta+Alt+Enter':'Control+Alt+Enter');
    await page.waitForFunction(()=>document.getElementById('query-mission').textContent.includes('오늘의 쿼리 2 / 2'));
    assert.equal(await page.locator('#editor').evaluate(el=>el===document.activeElement),true);
    assert.match(await page.locator('#query-mission').textContent(),/오늘의 쿼리 2 \/ 2/);
    const secondQuery=await page.evaluate(async()=>{const {today}=await window.practice.learning();return window.practice.solution(today.queries[1]);});
    await page.locator('#editor').fill(secondQuery.sql);await page.locator('#submit').click();
    await page.waitForFunction(()=>document.getElementById('grade-panel').textContent.includes('정답입니다'),null,{timeout:60000});
    await page.locator('#review-reminder-dialog').waitFor({state:'visible'});
    assert.match(await page.locator('#review-reminder-copy').textContent(),/다음 복습:/);
    await page.locator('#review-reminder-dialog [data-close-dialog]').first().click();
    await page.screenshot({path:path.join(root,'artifacts','0.0.2-query.png')});
    await page.locator('#query-return').click();
    await page.waitForFunction(()=>document.getElementById('daily-title').textContent.includes('모두 마쳤어요'));
    assert.equal(await page.locator('#start-daily').isVisible(),false);
    assert.equal(await page.locator('#start-extra').isVisible(),true);
    assert.match(await page.locator('#home-review').textContent(),/다음 복습:/);
    assert.equal(await page.locator(`[data-date="${today}"]`).getAttribute('data-status'),'complete');
    await page.locator('.learning-nav [data-mode="activity"]').click();
    await page.locator(`[data-date="${today}"]`).click();
    assert.match(await page.locator('#calendar-detail').textContent(),/8문제 완료/);
    assert.match(await page.locator('#activity-summary').textContent(),/1일 학습 · 8문제 완료 · 목표 달성 1일/);
    assert.equal(await page.locator(`[data-date="${today}"]`).getAttribute('data-intensity'),'3');
    await page.screenshot({path:path.join(root,'artifacts','0.0.2-calendar-complete.png')});
    await page.locator('.learning-nav [data-mode="review"]').click();
    // 틀린 빈칸과 해설을 보고 푼 쿼리가 다음 날 복습으로 남는다.
    assert.equal(await page.locator('#upcoming-list .review-item').count(),2);
    await page.screenshot({path:path.join(root,'artifacts','0.0.2-review.png')});
    // Mac과 Windows의 같은 단축키로 완료한 복습 쿼리를 연속해서 이동한다.
    const reviewQueries=await page.evaluate(async()=>{
      const [{problems},{today}]=await Promise.all([window.practice.bootstrap(),window.practice.learning()]);
      const selected=problems.filter(problem=>!today.queries.includes(problem.id)).slice(-2);
      for(const problem of selected)await window.practice.submit({id:problem.id,sql:'SELECT FROM',review:false});
      return selected.map(problem=>({id:problem.id,title:problem.title}));
    });
    // 사용자 데이터 대신 검사 전용 기록의 복습일만 당겨 실제 복습 IPC를 검증한다.
    await app.close();
    const learningFile=path.join(data,'learning.json'),saved=JSON.parse(fs.readFileSync(learningFile,'utf8'));
    const yesterday=new Date(`${today}T12:00:00`);yesterday.setDate(yesterday.getDate()-1);
    const overdue=`${yesterday.getFullYear()}-${String(yesterday.getMonth()+1).padStart(2,'0')}-${String(yesterday.getDate()).padStart(2,'0')}`;
    for(const query of reviewQueries)saved.records[query.id].due=overdue;
    saved.records.blank1.due=today;
    fs.writeFileSync(learningFile,JSON.stringify(saved));
    app=await launch();page=await app.firstWindow();
    await page.waitForFunction(()=>document.getElementById('engine-text').textContent.includes('로컬 전용'),null,{timeout:60000});
    // 밀린 복습은 날수와 함께 먼저 보이고, 시작 버튼은 빈칸부터 이어진다.
    await page.locator('.learning-nav [data-mode="review"]').click();
    assert.match(await page.locator('#review-list .review-item').first().textContent(),/1일 밀림/);
    assert.equal(await page.locator('#review-list .overdue').count(),reviewQueries.length);
    assert.match(await page.locator('#review-list .review-item').last().textContent(),/빈칸 · 오늘 복습/);
    assert.equal(await page.locator('#review-badge.overdue').count(),1);
    // 학습 기록에서 오답을 열어 복원하면 풀이 화면으로 옮기고, 복원은 취소할 수 있다.
    await page.locator('.learning-nav [data-mode="activity"]').click();
    await page.locator('#study-summary .study-card').first().waitFor();
    assert.doesNotMatch(await page.locator('#study-today').textContent(),/완료/);
    assert.equal(await page.locator('#study-summary .study-card').count(),4);
    await page.locator('#activity-history').click();
    const restoring=page.locator('#history-list .history-item').filter({hasText:reviewQueries[0].title}).first();
    assert.match(await restoring.textContent(),/\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}/);
    await restoring.getByRole('button',{name:'SQL 복원'}).click();
    await page.waitForFunction(()=>document.body.dataset.mode==='query'&&document.getElementById('editor').value==='SELECT FROM');
    await page.locator('#editor').fill('SELECT 1');
    await page.locator('#open-history').click();
    await restoring.getByRole('button',{name:'SQL 복원'}).click();
    await page.waitForFunction(()=>document.getElementById('editor').value==='SELECT FROM');
    await page.locator('#toast-region').getByRole('button',{name:'실행 취소'}).click();
    await page.waitForFunction(()=>document.getElementById('editor').value==='SELECT 1');
    await page.locator('.learning-nav [data-mode="review"]').click();
    await page.locator('#start-review').click();
    await page.locator('#blank-input').fill('WRONG');await page.locator('#blank-check').click();
    await page.locator('#blank-feedback').waitFor({state:'visible'});
    await page.locator('#blank-input').fill('SELECT');await page.locator('#blank-check').click();
    await page.locator('#next-blank').waitFor({state:'visible'});
    assert.ok((await page.locator('#blank-feedback').textContent()).includes(tomorrow.replaceAll('-','.')));
    await page.screenshot({path:path.join(root,'artifacts','review-blank-next-day.png')});
    await page.locator('#next-blank').click();
    const blankReview=(await page.evaluate(()=>window.practice.learning())).records.blank1;
    assert.equal(blankReview.reviewCount,1);assert.equal(blankReview.reviewTotal,4);
    assert.equal(blankReview.due,tomorrow);
    await page.locator('#review-list .review-item').filter({hasText:reviewQueries[0].title}).getByRole('button',{name:'다시 풀기'}).click();
    // 나가는 길은 들어온 복습 목록 하나만 보인다.
    assert.equal(await page.locator('#query-back').textContent(),'← 복습 목록');
    assert.equal(await page.locator('#query-return').isVisible(),false);
    // 다른 복습 문제를 열고 돌아오거나 앱을 재시작해도 진행 중인 초안을 복원한다.
    await page.locator('#editor').fill('SELECT 123 AS review_draft');
    await page.locator('.learning-nav [data-mode="review"]').click();
    await page.locator('#review-list .review-item').filter({hasText:reviewQueries[1].title}).getByRole('button',{name:'다시 풀기'}).click();
    await page.locator('.learning-nav [data-mode="review"]').click();
    await page.locator('#review-list .review-item').filter({hasText:reviewQueries[0].title}).getByRole('button',{name:'다시 풀기'}).click();
    assert.equal(await page.locator('#editor').inputValue(),'SELECT 123 AS review_draft');
    await app.close();app=await launch();page=await app.firstWindow();
    await page.waitForFunction(()=>document.getElementById('engine-text').textContent.includes('로컬 전용'),null,{timeout:60000});
    await page.locator('.learning-nav [data-mode="review"]').click();
    await page.locator('#review-list .review-item').filter({hasText:reviewQueries[0].title}).getByRole('button',{name:'다시 풀기'}).click();
    assert.equal(await page.locator('#editor').inputValue(),'SELECT 123 AS review_draft');
    for(const [index,query] of reviewQueries.entries()){
      assert.equal(await page.locator('#problem-title').textContent(),query.title);
      assert.equal(await page.locator('#problem-topic').isVisible(),false);
      assert.equal(await page.locator('.learning-nav [aria-current]').getAttribute('data-mode'),'review');
      if(index===0){
        await page.locator('#editor').fill('SELECT FROM');await page.locator('#submit').click();
        await page.waitForFunction(()=>!document.getElementById('submit').disabled);
        await page.locator('#grade-panel .auto-log').first().waitFor();
        assert.match(await page.locator('#grade-panel').textContent(),/복습 일정:/);
        assert.equal(await page.locator('#grade-panel > :first-child').evaluate(el=>el.classList.contains('result-banner')),true);
        assert.equal(await page.locator('#submit kbd').count(),1);
        assert.equal((await page.evaluate(id=>window.practice.learning().then(d=>d.records[id]),query.id)).reviewTotal,4);
      }
      const solution=await page.evaluate(id=>window.practice.solution(id),query.id);
      await page.locator('#editor').fill(solution.sql);await page.locator('#submit').click();
      await page.waitForFunction(()=>document.getElementById('grade-panel').textContent.includes('정답입니다'),null,{timeout:60000});
      await page.locator('#next-daily-query').waitFor({state:'visible'});
      assert.equal((await page.evaluate(id=>window.practice.learning().then(d=>d.records[id]),query.id)).reviewCount,1);
      if(index===0){
        assert.equal((await page.evaluate(id=>window.practice.learning().then(d=>d.records[id]),query.id)).due,tomorrow);
        assert.ok((await page.locator('#grade-panel').textContent()).includes(tomorrow.replaceAll('-','.')));
        await page.screenshot({path:path.join(root,'artifacts','review-query-next-day.png')});
      }
      await page.locator('#editor').focus();
      if(index===0)await page.locator('#editor').evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,altKey:true,bubbles:true})));
      else await page.keyboard.press(process.platform==='darwin'?'Meta+Alt+Enter':'Control+Alt+Enter');
      if(index+1<reviewQueries.length)await page.waitForFunction(title=>document.getElementById('problem-title').textContent===title,reviewQueries[index+1].title);
      else await page.locator('#review-screen').waitFor({state:'visible'});
    }
    await app.close();
    // 다음 회차를 검사 날짜로 당겨 이전 회차의 정답이 자동 입력되지 않는지 확인한다.
    const nextRound=JSON.parse(fs.readFileSync(learningFile,'utf8'));
    nextRound.records[reviewQueries[0].id].due=today;fs.writeFileSync(learningFile,JSON.stringify(nextRound));
    app=await launch();page=await app.firstWindow();
    await page.waitForFunction(()=>document.getElementById('daily-title').textContent.includes('모두 마쳤어요'),null,{timeout:60000});
    await page.locator('.learning-nav [data-mode="review"]').click();
    await page.locator('#review-list .review-item').filter({hasText:reviewQueries[0].title}).getByRole('button',{name:'다시 풀기'}).click();
    assert.equal(await page.locator('#editor').inputValue(),'');
    await page.locator('.learning-nav [data-mode="today"]').click();
    assert.equal(await page.locator('#theme-select').inputValue(),'macos-light');
    assert.equal(await page.locator(`[data-date="${today}"]`).getAttribute('data-status'),'complete');
    // 완료 버튼 옆에서 두 사이클을 더 풀고 중간 재시작·누적 달력을 확인한다.
    await page.locator('#open-settings').click();
    await page.locator('#daily-goal-cycles').fill('3');await page.locator('#save-daily-goal').click();
    assert.match(await page.locator('#daily-goal-detail').textContent(),/목표 3세트 중 1세트 완료/);
    assert.equal(await page.locator('#daily-count').textContent(),'16문제');
    await page.locator('[aria-label="설정 닫기"]').click();
    const answers=new Map(require('../content/lessons.cjs').flatMap(u=>u.cards).map(c=>[c.id,c.answer]));
    for(let cycle=2;cycle<=3;cycle++){
      // 2세트는 홈의 버튼으로, 3세트는 세트 완료 확인 창의 '예'로 바로 시작한다.
      if(cycle===2){
        assert.equal(await page.locator('#start-extra').isVisible(),true);
        await page.screenshot({path:path.join(root,'artifacts',`extra-cycle-${cycle}-start.png`)});
        await page.locator('#start-extra').click();
      }
      await page.locator('#begin-blanks').click();
      const assigned=(await page.evaluate(()=>window.practice.learning())).today;
      for(let i=0;i<assigned.blanks.length;i++){
        await page.locator('#blank-input').fill(answers.get(assigned.blanks[i]));
        await page.locator('#blank-check').click();
        await page.locator('#next-blank').waitFor({state:'visible'});
        if(cycle===2&&i===0){
          await app.close();app=await launch();page=await app.firstWindow();
          await page.waitForFunction(()=>!document.getElementById('start-daily').disabled,null,{timeout:60000});
          assert.equal(await page.locator('#start-extra').isVisible(),false);
          assert.match(await page.locator('#calendar-detail').textContent(),/9문제 완료/);
          assert.equal(await page.locator(`[data-date="${today}"]`).getAttribute('data-status'),'partial');
          assert.match(await page.locator('#daily-goal-detail').textContent(),/목표 3세트 중 1세트 완료/);
          assert.equal(await page.locator('#daily-count').textContent(),'15문제');
          await page.locator('#start-daily').click();
          await page.locator('#begin-blanks').click();
        }else await page.locator('#next-blank').click();
      }
      for(const [index,id] of assigned.queries.entries()){
        if(index)await page.locator('#next-daily-query').click();
        const solution=await page.evaluate(id=>window.practice.solution(id),id);
        await page.locator('#editor').fill(solution.sql);await page.locator('#submit').click();
        await page.waitForFunction(()=>document.getElementById('grade-panel').textContent.includes('정답입니다'),null,{timeout:60000});
      }
      if(cycle===2){
        await page.locator('#cycle-dialog').waitFor({state:'visible'});
        assert.match(await page.locator('#cycle-dialog-title').textContent(),/2번째 세트를 마쳤어요/);
        assert.match(await page.locator('#cycle-dialog-copy').textContent(),/1세트 남았어요/);
        assert.equal(await page.locator('#cycle-next').evaluate(el=>el===document.activeElement),true);
        await page.screenshot({path:path.join(root,'artifacts','cycle-dialog.png')});
        await page.locator('#cycle-next').click();
      }else await page.locator('#query-return').click();
      await page.waitForFunction(total=>document.getElementById('calendar-detail').textContent.includes(`${total}문제 완료`),cycle*8);
      assert.equal(await page.locator(`[data-date="${today}"] small`).textContent(),cycle===3?`${cycle*8} ✓`:`${cycle*8}`);
      assert.equal((await page.evaluate(()=>window.practice.learning())).completedDays,cycle===3?1:0);
    }
    await page.screenshot({path:path.join(root,'artifacts','extra-calendar-24.png')});
    await app.close();app=await launch();page=await app.firstWindow();
    await page.waitForFunction(()=>document.getElementById('calendar-detail').textContent.includes('24문제 완료'));
    // 개념 목록에서 직접 푼 문제도 진도 막대와 일별 누적에 즉시 반영한다.
    await page.locator('.learning-nav [data-mode="concept"]').click();
    assert.equal(await page.locator('#concept-progress-bar').getAttribute('value'),'18');
    await page.locator('#concept-units .unit-card').last().click();await page.locator('#begin-blanks').click();
    const freeCard=require('../content/lessons.cjs').at(-1).cards[0];
    // 긴 SQL은 여러 줄로 보이고, 스크롤해도 지시문과 버튼은 화면 안에 남는다.
    assert.ok((await page.locator('#blank-code').textContent()).includes('\n'));
    assert.ok(await page.locator('#blank-code .sql-keyword').count()>1);
    for(const top of [0,200]){
      await page.locator('#learning-screen').evaluate((e,top)=>{e.scrollTop=top;},top);
      for(const id of ['lesson-prompt','blank-check'])assert.ok(await page.locator(`#${id}`).evaluate(e=>{const a=e.getBoundingClientRect(),b=document.getElementById('learning-screen').getBoundingClientRect();return a.top>=b.top-1&&a.bottom<=b.bottom+1;}),id);
    }
    await page.locator('#blank-input').fill(freeCard.answer);
    await page.locator('#blank-check').click();
    await page.locator('#next-blank').waitFor({state:'visible'});
    await page.locator('#leave-lesson').click();
    assert.equal(await page.locator('#concept-progress-bar').getAttribute('value'),'19');
    assert.equal(await page.locator('#concept-units .unit-card').last().locator('progress').getAttribute('value'),'1');
    assert.match(await page.locator('#calendar-detail').textContent(),/25문제 완료/);
    await page.screenshot({path:path.join(root,'artifacts','concept-progress.png')});
    // 풀던 단원은 개념을 다시 띄우지 않고 첫 미완료 문제부터 잇는다.
    await page.locator('#concept-units .unit-card').last().click();
    assert.match(await page.locator('#session-position').textContent(),/2 \/ 6/);
    assert.equal(await page.locator('#daily-concept-dialog').isVisible(),false);
    // 입력칸은 긴 답도 잘리지 않게 늘어나고 코드 상자를 넘지 않는다.
    const blank=page.locator('#blank-input'),longest=require('../content/lessons.cjs').flatMap(u=>u.cards).map(c=>c.answer).sort((a,b)=>b.length-a.length)[0];
    assert.equal(await blank.evaluate(e=>Math.round(e.getBoundingClientRect().width)),180);
    await blank.fill(longest);
    assert.ok(await blank.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    assert.ok(await page.locator('#blank-code').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    await blank.fill('');
    // 다 푼 단원은 처음부터 다시 풀 수 있다.
    await page.locator('#leave-lesson').click();
    await page.locator('#concept-units .unit-card').first().click();
    assert.match(await page.locator('#session-position').textContent(),/1 \/ 6/);
    await page.locator('#leave-lesson').click();
    // 연결 중에는 재연결을 숨기고, 서버가 도중에 종료되면 다시 표시해 복구할 수 있어야 한다.
    await page.waitForFunction(()=>document.getElementById('engine-text').textContent.includes('로컬 전용'),null,{timeout:60000});
    assert.equal(await page.locator('#retry-engine').isVisible(),false);
    process.kill(Number(fs.readFileSync(path.join(data,'engine','mysql.pid'),'utf8')),'SIGKILL');
    await page.locator('#retry-engine').click();
    await page.waitForFunction(()=>document.getElementById('engine-text').textContent.includes('로컬 전용'),null,{timeout:60000});
    await page.locator('#retry-engine').waitFor({state:'hidden'});
    // 외부 브라우저와 설치 상태만 대체해 자동 안내·중복 방지·재연결을 확인한다.
    await app.evaluate(({app,shell})=>{
      global.mysqlOpened=[];shell.openExternal=async url=>{global.mysqlOpened.push(url);};
      global.mysqlEngine=process.getBuiltinModule('module').createRequire(app.getAppPath()+'/main.cjs')('./lib/engine.cjs').Engine;
      const Engine=global.mysqlEngine;global.originalStart=Engine.prototype.start;
      Engine.prototype.start=async function(){this.ready=false;this.missing=true;this.message='MySQL 서버 실행 파일을 찾을 수 없습니다.';};
    });
    await page.locator('#retry-engine').dispatchEvent('click');
    await page.locator('#mysql-notice').waitFor({state:'visible'});
    assert.deepEqual(await app.evaluate(()=>global.mysqlOpened),['https://dev.mysql.com/downloads/mysql/8.4.html']);
    await page.locator('#retry-engine').click();
    assert.equal(await app.evaluate(()=>global.mysqlOpened.length),1);
    await page.locator('#open-mysql-page').click();
    assert.equal(await app.evaluate(()=>global.mysqlOpened.length),2);
    await app.evaluate(()=>{
      const Engine=global.mysqlEngine;
      Engine.prototype.start=async function(){this.ready=false;this.missing=false;this.message='서버 시작 오류';};
    });
    await page.locator('#retry-engine').click();
    await page.locator('#mysql-notice').waitFor({state:'hidden'});
    assert.equal(await app.evaluate(()=>global.mysqlOpened.length),2);
    await app.evaluate(()=>{global.mysqlEngine.prototype.start=global.originalStart;});
    assert.deepEqual(errors,[]);
    await app.close();app=null;
    await checkCarryoverAndComparison(path.join(data,'carryover'));
    console.log(`버전 ${require('../package.json').version} 화면·설정창·6+2 학습·복습·MySQL 채점·재시작 검사 통과`);
  }catch(error){
    // Windows 재시작 실패 시 검사 전용 서버 상태를 남겨 시간 초과의 원인을 확인한다.
    const page=app?await app.firstWindow().catch(()=>null):null;
    if(page)console.error('검사 중 엔진 상태:',await page.locator('#engine-text').textContent().catch(()=>''));
    const log=path.join(data,'engine','mysql.log');
    if(fs.existsSync(log))console.error('검사 전용 MySQL 로그:',fs.readFileSync(log,'utf8').slice(-8000));
    throw error;
  }finally{
    if(app)await app.close().catch(()=>{});
    fs.rmSync(data,{recursive:true,force:true});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
