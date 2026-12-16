// 학습 화면은 기존 편집기의 선택·초안 저장·실제 채점 경로에 연결한다.
(() => {
  const $=id=>document.getElementById(id),api=window.practice;
  let data,workspace,mode='today',session=[],sessionIndex=0,sessionKind='daily',card,working=false;
  const drafts=new Map();
  let lastDailyState,reminderPending,cyclePending;
  let selectedDate;
  let queryOrigin='catalog';
  let queryStatus='all';
  let queryLevel='all',querySearch='',catalogScroll=0;
  const node=(tag,text,className)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(className)el.className=className;return el;};
  const error=e=>{$('learning-error').textContent=e.message||String(e);$('learning-error').hidden=false;};
  const safely=fn=>async(...args)=>{try{await fn(...args);}catch(e){error(e);}};
  const allCards=()=>data.units.flatMap(unit=>unit.cards);
  const problem=id=>workspace?.problems.find(p=>p.id===id);
  const title=id=>allCards().find(c=>c.id===id)?.title||problem(id)?.title||id;
  // 불러오지 못한 문제팩의 복습은 기록을 유지하되 열 수 없는 동안 목록에서 제외한다.
  // 오래 밀린 문제부터 목록과 풀이 순서를 같게 정한다.
  const reviews=()=>data.due.filter(item=>item.kind==='blank'||!workspace||problem(item.id)).sort((a,b)=>a.due.localeCompare(b.due));
  const overdueDays=item=>Math.max(0,daysBetween(item.due,data.today.date));
  // 당일 복습 없음과 학습 기록 없음을 구분한다.
  const reviewEmpty=()=>{const next=Object.values(data.records).filter(r=>r.kind&&r.due>data.today.date).map(r=>r.due).sort()[0];return next?`오늘 복습할 문제는 없어요. 다음 복습: ${formatDate(next)}`:'예정된 복습이 없어요. 틀렸거나 정답을 보고 푼 문제만 복습에 등록됩니다.';};
  function reviewDetail(item,tag){
    // 짧은 제목만으로 어떤 문제인지 알 수 있게 단원이나 단계를 함께 보여 준다.
    const context=item.kind==='blank'?data.units[allCards().find(c=>c.id===item.id)?.unit]?.title||'단원 없음':problem(item.id)?`${problem(item.id).level}단계`:'문제 불러오는 중';
    const days=overdueDays(item),detail=node(tag),date=days?`${days}일 밀림`:item.due===data.today.date?'오늘 복습':`${formatDate(item.due)} 예정`;
    detail.append(`${item.kind==='blank'?'빈칸':'쿼리'} · `,node('span',date,days?'overdue':undefined),` · ${context} · ${Math.min(item.reviewCount+1,item.reviewTotal)}/${item.reviewTotal}회차${item.reviewFailed?' · 정답으로 마무리하면 다음 날 다시 복습':''}`);
    return detail;
  }
  const reviewNotice=id=>{
    const r=data.records[id];if(!r?.due)return '';
    const date=formatDate(r.due);
    return !r.reviewCount&&!r.reviewFailed?`복습에 등록되었습니다. 첫 복습: ${date} · 기본 ${r.reviewTotal}회`:`복습 일정: ${date} · 총 ${r.reviewTotal}회${r.reviewFailed?' · 1회 추가됨. 정답으로 마무리하면 다음 날 다시 복습합니다.':''}`;
  };
  const dailyGoal=()=>data.dailyGoal||{cycles:data.today.goalCycles||data.settings?.dailyCycles||1,blankCount:(data.today.goalCycles||1)*6,queryCount:(data.today.goalCycles||1)*2,total:(data.today.goalCycles||1)*8};
  function renderGoalPreview(value){
    const summary=$('daily-goal-summary');
    if(!Number.isSafeInteger(value)||value<1){summary.textContent='1 이상의 정수로 입력하세요.';return false;}
    summary.textContent=`${value}세트 · 빈칸 ${value*6}개 + 쿼리 ${value*2}개 · 총 ${value*8}문제`;
    return true;
  }
  function renderGoalSettings(){
    const input=$('daily-goal-cycles'),cycles=data.settings?.dailyCycles||data.today.goalCycles||1;
    if(document.activeElement!==input)input.value=String(cycles);
    renderGoalPreview(Number(input.value));
  }
  // 완료로 바뀐 순간만 알리고 표시 날짜를 저장해 추가 학습·재시작 중복을 막는다.
  function showReviewReminder(){
    if(reminderPending!==data.today.date||!workspace||document.querySelector('dialog[open]'))return;
    if(localStorage.getItem('review-reminder-date')===reminderPending){reminderPending=null;return;}
    // 목표 달성 창은 오늘 푼 양과 연속 학습일을 함께 보여 성취를 확인하게 한다.
    const t=data.today,goal=dailyGoal(),solved=data.history[t.date]?.total??t.done.length+t.queriesDone.length,cycles=t.completedCycleCount??goal.cycles;
    $('goal-praise').textContent=cycles>1?`${cycles}세트를 모두 끝냈어요. 정말 잘했어요!`:'오늘 목표를 끝냈어요. 정말 잘했어요!';
    const stat=(label,value)=>{const item=node('div');item.append(node('span',label),node('strong',value));return item;};
    const streak=stat('연속 학습','—');
    $('goal-stats').replaceChildren(stat('푼 문제',`${solved}문제`),stat('완료 세트',`${cycles}세트`),streak);
    void api.study().then(study=>{streak.lastChild.textContent=`${study.current}일`;}).catch(()=>{});
    $('review-reminder-copy').textContent=reviews().length?`오늘 복습할 문제 ${reviews().length}개가 있어요. 지금 이어서 풀어볼까요?`:reviewEmpty();
    $('reminder-start-review').hidden=!reviews().length;
    $('goal-home').classList.toggle('primary',!reviews().length);
    $('review-reminder-dialog').showModal();
    localStorage.setItem('review-reminder-date',reminderPending);reminderPending=null;
  }
  // 하루 목표 중간이나 추가 학습에서 세트를 마치면 홈을 거치지 않고 다음 세트를 고르게 한다.
  function showCycleDialog(){
    if(cyclePending!==data.today.date||!workspace||document.querySelector('dialog[open]'))return;
    cyclePending=null;
    if(!data.hasMore||data.today.courseComplete||!data.today.currentCycleComplete)return;
    const goal=dailyGoal(),done=data.today.completedCycleCount??0,extra=done>goal.cycles;
    $('cycle-dialog-eyebrow').textContent=extra?'추가 학습 완료':`목표 ${goal.cycles}세트 중 ${done}세트 완료`;
    $('cycle-dialog-title').textContent=extra?`추가 ${done-goal.cycles}세트를 마쳤어요!`:`${done}번째 세트를 마쳤어요!`;
    $('cycle-dialog-copy').textContent=extra?'한 세트 더 이어서 풀까요?':`오늘 목표까지 ${goal.cycles-done}세트 남았어요. 다음 세트를 바로 시작할까요?`;
    $('cycle-dialog').showModal();
  }
  async function refresh(){data=await api.learning();render();}
  function render(){
    const t=data.today,total=t.done.length+t.queriesDone.length,due=reviews(),goal=dailyGoal(),goalCycles=goal.cycles,completedCycles=t.completedCycleCount??0,currentComplete=Boolean(t.currentCycleComplete),goalComplete=Boolean(t.goalComplete??data.history[t.date]?.complete),courseComplete=Boolean(t.courseComplete),cycleNumber=(t.completedCycles?.length||0)+1,extraCycles=Math.max(0,completedCycles-goalCycles),goalProgress=Math.min(completedCycles,goalCycles);
    const carried=(t.carriedBlanks?.length||0)+(t.carriedQueries?.length||0);
    const newlyComplete=lastDailyState?.date===t.date&&!lastDailyState.complete&&goalComplete;
    if(newlyComplete)reminderPending=t.date;
    // 목표를 막 달성한 세트는 축하 창이 대신 맡는다.
    else if(lastDailyState?.date===t.date&&completedCycles>lastDailyState.cycles)cyclePending=t.date;
    lastDailyState={date:t.date,complete:goalComplete,cycles:completedCycles};
    $('today-date').textContent=formatDate(t.date);
    // 남은 문제 수 하나로 안내하고, 세트 정보는 하루에 여러 세트를 풀 때만 덧붙인다.
    const extra=goalComplete&&!currentComplete&&!courseComplete,remaining=courseComplete?0:(currentComplete?0:8-total)+(extra?0:Math.max(0,goalCycles-completedCycles-(currentComplete?0:1))*8),target=extra||goalComplete?8:goalCycles*8;
    $('daily-cycle').hidden=courseComplete||cycleNumber===1&&goalCycles===1;$('daily-cycle').textContent=`오늘 ${cycleNumber}번째 세트`;
    $('daily-goal-detail').hidden=!goalComplete&&goalCycles===1;
    $('daily-goal-detail').textContent=goalComplete?`오늘 목표 달성${extraCycles?` · 추가 ${extraCycles}세트 완료`:''}`:`목표 ${goalCycles}세트 중 ${goalProgress}세트 완료`;
    $('daily-title').textContent=courseComplete?'전체 과정을 완료했어요':goalComplete?'오늘의 목표를 모두 마쳤어요!':currentComplete?'이번 세트를 마쳤어요':data.units.find(u=>u.id===t.unit||u.queries.includes(t.queries[0]))?.title||'오늘의 SQL 연습';
    $('daily-copy').textContent=courseComplete?'모든 단원의 빈칸과 필수 쿼리를 마쳤어요. 복습과 단원별 다시 풀기로 기억을 다져 보세요.':goalComplete?(due.length?`오늘 복습할 문제 ${due.length}개가 있어요.`:'오늘 목표를 달성했어요. 복습하거나 추가 학습을 이어서 해 보세요.'):currentComplete?'다음 세트를 이어서 풀면 오늘 목표에 반영돼요.':carried?'지난번에 풀던 단원을 이어서 풀어요.':'빈칸 여섯 문제, 쿼리 두 문제. 오늘도 차근차근 쌓아가요.';
    $('daily-count').replaceChildren(node('span',String(remaining)),node('span','문제'));
    $('daily-progress-label').textContent=extra?'추가 학습 남은 문제':'오늘 남은 문제';
    $('daily-progress').max=target;$('daily-progress').value=target-remaining;$('daily-detail').textContent=`빈칸 ${t.done.length}/6 · 쿼리 ${t.queriesDone.length}/2`;
    $('start-daily').disabled=!workspace;$('start-daily').hidden=currentComplete&&!due.length&&data.hasMore;$('start-daily').textContent=currentComplete||courseComplete?(due.length?'복습 시작':'개념 목록 보기'):carried?'미완료 문제 이어 풀기':total?'오늘 학습 이어하기':'오늘의 학습 시작';
    $('start-extra').hidden=!currentComplete||!data.hasMore;$('start-extra').disabled=!workspace||!data.hasMore;
    $('start-extra').classList.toggle('secondary',due.length>0);
    $('start-extra').textContent=completedCycles<goalCycles?'다음 세트 시작':'추가 학습하기';
    const overdue=due.filter(item=>overdueDays(item)).length;
    $('review-badge').textContent=due.length;$('review-badge').classList.toggle('overdue',overdue>0);$('review-badge').title=overdue?`밀린 복습 ${overdue}문제`:'';
    renderGoalSettings();
    renderHome(t,due);
    renderQueryMission();
    renderCalendar();
    renderCatalog();
    const cards=allCards(),passed=cards.filter(c=>data.records[c.id]?.passed).length,finished=data.units.filter(u=>u.cards.every(c=>data.records[c.id]?.passed)).length;
    $('concept-progress-summary').textContent=`빈칸 진도 ${Math.round(passed/cards.length*100)}%`;
    $('concept-progress-bar').max=cards.length;$('concept-progress-bar').value=passed;
    $('concept-progress-detail').textContent=`${cards.length}문제 중 ${passed}문제 완료 · ${data.units.length}단원 중 ${finished}단원 완료`;
    $('concept-units').replaceChildren();
    data.units.forEach((unit,index)=>{
      if(index===0||data.units[index-1].level!==unit.level){const heading=node('h3',`${unit.level}단계 · ${workspace?.levels[unit.level-1]?.name||'개념 과정'}`,'curriculum-heading');$('concept-units').append(heading);}
      const count=unit.cards.filter(c=>data.records[c.id]?.passed).length;
      const b=node('button',undefined,'unit-card');b.type='button';b.append(node('span',String(index+1).padStart(2,'0'),'unit-number'));
      const reviewCount=due.filter(item=>unit.cards.some(c=>c.id===item.id)).length;
      // 단원마다 다른 정보만 보이도록 막대와 개수는 풀고 있는 단원에만 둔다.
      const copy=node('span',undefined,'unit-copy');copy.append(node('strong',unit.title));
      const state=node('span',undefined,'unit-state');
      // 완료와 복습 필요를 함께 띄우지 않고 지금 할 일 하나만 보여 준다.
      if(reviewCount&&count===unit.cards.length){state.textContent=`복습 ${reviewCount}문제`;state.classList.add('overdue');}
      else if(count===unit.cards.length){state.textContent='✓ 완료';state.classList.add('done');}
      else if(count){const bar=node('progress');bar.max=unit.cards.length;bar.value=count;bar.setAttribute('aria-label',`${unit.title} 완료율`);state.append(bar,node('span',`${unit.cards.length}문제 중 ${count}문제 완료`));}
      else state.textContent='시작 전';
      b.append(copy,state);
      b.addEventListener('click',safely(()=>startUnit(unit)));$('concept-units').append(b);
    });
    renderReview($('review-list'),due,true);
    renderReview($('upcoming-list'),Object.entries(data.records).filter(([,r])=>r.kind&&r.due>t.date).map(([id,r])=>({id,...r})).sort((a,b)=>a.due.localeCompare(b.due)),false);
    $('start-review').disabled=!due.length||!workspace;
    showReviewReminder();showCycleDialog();
  }
  function renderHome(today,due){
    const review=$('home-review');review.replaceChildren();
    const late=due.filter(item=>overdueDays(item)).length,blanks=due.filter(item=>item.kind==='blank').length;
    $('home-review-summary').textContent=due.length?'':'지금은 없음';
    if(!due.length)review.append(node('p',reviewEmpty(),'home-empty'));
    else{
      // 문제를 하나씩 고르게 하지 않고 밀린 양과 시작 버튼만 보여 준다.
      const row=node('div',undefined,'home-row'),copy=node('span'),actions=node('span',undefined,'home-review-actions');
      const detail=node('small');
      if(late)detail.append(node('span',`${late}문제 밀림 · 최대 ${overdueDays(due[0])}일`,'overdue'),' · ');
      detail.append([blanks&&`빈칸 ${blanks}`,due.length-blanks&&`쿼리 ${due.length-blanks}`].filter(Boolean).join(' · '));
      copy.append(node('strong',`복습 ${due.length}문제`),detail);
      const list=node('button','복습 목록 보기 →','link-button');list.type='button';list.addEventListener('click',safely(()=>show('review')));
      actions.append(list);
      // 사이클을 마쳐 위의 주 버튼이 복습 시작일 때는 같은 버튼을 반복하지 않는다.
      if(!today.currentCycleComplete&&!today.courseComplete){
        const start=node('button','복습 시작','button');start.type='button';start.id='home-start-review';start.disabled=!workspace;
        start.addEventListener('click',safely(async()=>{await refresh();await startReview();}));actions.append(start);
      }
      row.append(copy,actions);review.append(row);
    }
    const progress=$('home-progress');progress.replaceChildren();
    const levels=[...new Set(data.units.map(unit=>unit.level))];
    levels.forEach(level=>{
      const levelUnits=data.units.filter(unit=>unit.level===level),total=levelUnits.reduce((sum,unit)=>sum+unit.cards.length,0),done=levelUnits.reduce((sum,unit)=>sum+unit.cards.filter(card=>data.records[card.id]?.passed).length,0);
      const row=node('div',undefined,'home-row'),copy=node('span');copy.append(node('strong',`${level}단계 · ${workspace?.levels[level-1]?.name||'개념 과정'}`));row.append(copy,node('span',done===total?'✓ 완료':done?`${total}문제 중 ${done}문제 완료`:'시작 전','home-row-meta'));progress.append(row);
    });
    const activity=$('home-activity');activity.replaceChildren();
    const days=Object.entries(data.history).filter(([,entry])=>entry.total>0).sort(([a],[b])=>b.localeCompare(a)).slice(0,5);
    if(!days.length) activity.append(node('p','아직 저장된 학습 기록이 없습니다.','home-empty'));
    days.forEach(([date,entry])=>{const row=node('div',undefined,'home-row'),status=entry.complete?'목표 달성':`${entry.total}문제`;row.append(node('span',formatDate(date),'home-date'),node('span',status,'home-row-meta'));activity.append(row);});
  }
  function renderCalendar(){
    const today=data.today.date;
    if(!selectedDate||selectedDate>today)selectedDate=today;
    const [year,monthNumber]=selectedDate.split('-').map(Number);
    const month=calendarMonth(year,monthNumber-1,today,data.history);
    const heading=$('calendar-month'),label=`${year}년 ${monthNumber}월`;
    if(heading.textContent!==label)heading.textContent=label;
    $('calendar-next').disabled=selectedDate.slice(0,7)===today.slice(0,7);
    const studied=month.days.filter(d=>d.total>0&&d.status!=='future');
    $('activity-summary').textContent=`${studied.length}일 학습 · ${studied.reduce((sum,d)=>sum+d.total,0)}문제 완료 · 목표 달성 ${month.completed}일`;
    const grid=$('calendar-days');
    grid.replaceChildren();
    for(let i=0;i<month.offset;i++){
      const spacer=node('span');spacer.setAttribute('aria-hidden','true');grid.append(spacer);
    }
    for(const d of month.days){
      const b=node('button',undefined,'calendar-day');b.type='button';b.dataset.date=d.date;b.dataset.status=d.status;
      b.dataset.intensity=d.total>=16?'4':d.total>=8?'3':d.total>=4?'2':d.total?'1':'0';
      b.tabIndex=d.date===selectedDate?0:-1;
      b.disabled=d.status==='future';b.setAttribute('aria-pressed',String(d.date===selectedDate));
      if(d.date===today)b.setAttribute('aria-current','date');
      b.setAttribute('aria-label',`${formatDate(d.date)} · ${d.status==='future'?'예정':`${d.total}문제 완료${d.status==='complete'?' · 목표 달성':''}`}`);
      b.title=b.getAttribute('aria-label');
      b.append(node('span',Number(d.date.slice(-2)),'calendar-date'));
      if(d.status!=='future'&&(d.total||d.status==='complete')){
        b.append(node('small',`${d.total}${d.status==='complete'?' ✓':''}`,'calendar-count'));
      }
      b.addEventListener('click',()=>selectCalendarDay(d.date));
      grid.append(b);
    }
    const selected=month.days.find(d=>d.date===selectedDate);
    const detail=$('calendar-detail');
    detail.replaceChildren(node('h2',`${formatDate(selected.date)}의 기록`),node('p',selected.status==='complete'?'하루 목표 달성!':selected.total?'저장된 학습 내역':selected.recorded?'아직 맞힌 문제가 없어요':'저장된 학습 기록이 없어요'),node('strong',`${selected.total}문제 완료`),node('p',`빈칸 ${selected.blankCount}개 · 쿼리 ${selected.queryCount}개`));
    if(selected.recorded){
      const cycles=selected.goalCycles===null?'세트 상세를 확인할 수 없는 기존 기록입니다.':`목표 ${selected.goalCycles}세트 · ${selected.completedCycles??0}세트 완료`;
      detail.append(node('p',cycles));
    }
  }
  // 연속 학습일은 버튼 뒤에 숨기지 않고 학습 기록을 열 때 함께 보여 준다.
  async function renderStudy(){
    try{
      const study=await api.study();
      $('study-summary').replaceChildren(...[['현재 연속',study.current],['최장 연속',study.longest],['전체 학습일',study.total],['목표 달성',data.completedDays]].map(([label,value])=>{
        const item=node('div',undefined,'study-card');item.append(node('span',label),node('strong',`${value}일`));return item;
      }));
      $('study-today').textContent=study.today?'오늘도 문제를 제출해 연속 학습일에 포함됐어요.':'오늘 문제를 제출하면 연속 학습일에 포함돼요.';
      $('study-dates').textContent=study.dates.map(formatDate).reverse().join(' · ')||'아직 제출한 날짜가 없습니다.';
    }catch(e){$('study-today').textContent=e.message||'기록을 불러오지 못했습니다.';}
  }
  function selectCalendarDay(date){
    selectedDate=date;
    renderCalendar();
    $('calendar-days').querySelector('[aria-pressed="true"]').focus();
  }
  for(const [id,offset] of [['calendar-prev',-1],['calendar-next',1]])$(id).addEventListener('click',()=>{
    const [year,month]=selectedDate.split('-').map(Number);
    const first=new Date(year,month-1+offset,1);
    const date=calendarDateKey(first.getFullYear(),first.getMonth(),1),today=data.today.date;
    selectedDate=date.slice(0,7)===today.slice(0,7)?today:date;
    renderCalendar();
    if($(id).disabled)$('calendar-today').focus();
  });
  // 한 번의 탭으로 진입하고 방향키로 일·주 단위 이동한다.
  $('calendar-days').addEventListener('keydown',e=>{
    const offset={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[e.key];
    if(!offset||!e.target.dataset.date)return;
    e.preventDefault();
    const [year,month,day]=e.target.dataset.date.split('-').map(Number);
    const next=new Date(year,month-1,day+offset);
    const date=calendarDateKey(next.getFullYear(),next.getMonth(),next.getDate());
    if(date<=data.today.date)selectCalendarDay(date);
  });
  $('calendar-today').addEventListener('click',()=>selectCalendarDay(data.today.date));
  // 기존 문제·단계·풀이 상태를 재사용하고 목록 화면에서만 탐색한다.
  // 같은 풀이 화면도 들어온 경로에 따라 메뉴 위치와 다음 문제를 정한다.
  function queryKind(){
    if(!$('review-banner').hidden)return 'review';
    return queryOrigin==='daily'&&data.today.queries.includes(workspace?.current())?'daily':'catalog';
  }
  function renderNav(){
    const target=mode==='lesson'?{daily:'today',review:'review'}[sessionKind]||'concept':mode==='query'?{daily:'today',review:'review'}[queryKind()]||'query':mode==='catalog'?'query':mode;
    document.querySelectorAll('.learning-nav [data-mode]').forEach(b=>{if(b.dataset.mode===target)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
  }
  // 마지막 제출이 틀렸으면 전에 풀었던 문제도 다시 볼 오답으로 본다.
  const problemStatus=id=>{const p=workspace.progress()[id]||{};return ['wrong','error'].includes(p.lastStatus)?'wrong':p.solved?'done':'new';};
  const catalogProblems=()=>{
    const search=querySearch.trim().toLocaleLowerCase('ko');
    return (workspace?.problems||[]).filter(p=>(queryLevel==='all'||String(p.level)===queryLevel)&&(!search||`${p.title} ${p.topic}`.toLocaleLowerCase('ko').includes(search)));
  };
  // 목록에서 고른 단계·검색 조건을 유지하며 현재 문제 뒤의 안 푼 문제부터 찾는다.
  function nextCatalogProblem(){
    // 방금 푼 문제는 상태 조건에서 빠지므로 전체 순서를 기준으로 다음 위치를 찾는다.
    const problems=workspace.problems,current=workspace.current(),index=problems.findIndex(p=>p.id===current),matches=new Set(catalogProblems().filter(p=>queryStatus==='all'||problemStatus(p.id)===queryStatus));
    return [...problems.slice(index+1),...problems.slice(0,index)].find(p=>matches.has(p)&&problemStatus(p.id)!=='done');
  }
  function renderQueryMission(){
    const current=workspace?.current(),t=data.today;
    renderNav();
    // 나가는 길은 들어온 화면 하나만 보여 준다.
    const kind=queryKind();
    $('query-back').hidden=kind==='daily';$('query-return').hidden=kind!=='daily';
    $('query-back').textContent=kind==='review'?'← 복습 목록':'← 문제 목록';
    const reviewing=current&&!$('review-banner').hidden;
    if(reviewing){
      const pending=reviews().some(item=>item.id===current),next=reviews().find(item=>item.kind==='query'&&item.id!==current);
      $('query-mission').textContent='복습 중인 쿼리';
      $('next-query-label').textContent=next?'다음 복습 쿼리 →':'복습 목록으로 →';
      $('next-daily-query').hidden=pending;
      return;
    }
    const index=t.queries.indexOf(current);
    $('query-mission').textContent=index>=0?`오늘의 쿼리 ${index+1} / ${t.queries.length} · ${t.queriesDone.includes(current)?'완료':'정답 제출 시 하루 목표에 반영'}`:'';
    if(current&&queryKind()==='catalog'){
      $('next-query-label').textContent=nextCatalogProblem()?'다음 문제 →':'문제 목록으로 →';
      $('next-daily-query').hidden=problemStatus(current)!=='done';
      return;
    }
    $('next-query-label').textContent='다음 쿼리 풀기 →';
    $('next-daily-query').hidden=index<0||!t.queriesDone.includes(current)||t.queryDone;
  }
  function renderCatalog(){
    const levels=workspace?.levels||[];
    $('query-levels').replaceChildren();
    for(const [id,label] of [['all','전체 문제'],...levels.map((level,i)=>[String(i+1),`${i+1}단계 · ${level.name}`])]){
      const button=node('button',label,'query-level');button.type='button';button.dataset.queryLevel=id;button.setAttribute('aria-pressed',String(queryLevel===id));
      button.addEventListener('click',()=>{queryLevel=id;catalogScroll=0;renderCatalog();});$('query-levels').append(button);
    }
    const matched=catalogProblems(),filtered=matched.filter(p=>queryStatus==='all'||problemStatus(p.id)===queryStatus);
    for(const button of $('query-status').children){
      const status=button.dataset.queryStatus;button.setAttribute('aria-pressed',String(status===queryStatus));
      button.lastElementChild.textContent=status==='all'?matched.length:matched.filter(p=>problemStatus(p.id)===status).length;
    }
    $('catalog-count').textContent=`${filtered.length}개 문제`;$('catalog-rows').replaceChildren();
    for(const p of filtered){
      const row=node('tr'),status=problemStatus(p.id),name=node('td'),button=node('button',p.title,'catalog-title');
      button.type='button';button.dataset.problemId=p.id;
      row.addEventListener('click',safely(()=>openQuery(p.id)));name.append(button);
      row.append(node('td',{done:'완료',wrong:'오답',new:'미풀이'}[status],{done:'catalog-solved',wrong:'catalog-wrong'}[status]),name,node('td',`${p.level}단계`,'catalog-level'),node('td',workspace.progress()[p.id]?.solved?p.topic:'—'));$('catalog-rows').append(row);
    }
    if(!filtered.length){const row=node('tr'),cell=node('td',workspace?'조건에 맞는 문제가 없습니다.':'문제를 불러오는 중입니다.','catalog-empty');cell.colSpan=4;row.append(cell);$('catalog-rows').append(row);}
    $('open-daily-query').disabled=!workspace;
  }
  function renderReview(target,items,available){
    target.replaceChildren();
    if(!items.length){target.append(node('p',available?reviewEmpty():'예정된 복습이 없습니다.','review-empty'));return;}
    for(const item of items){
      const row=node('article',undefined,'review-item'),copy=node('div');copy.append(node('strong',title(item.id)),reviewDetail(item,'p'));row.append(copy);
      if(available){const b=node('button','다시 풀기','button');b.addEventListener('click',safely(()=>item.kind==='blank'?startSession([item.id],'review'):openQuery(item.id,true)));row.append(b);}target.append(row);
    }
  }
  async function show(next){
    if(working||workspace?.busy())return false;
    if(workspace&&!await workspace.saveDraft())return false;
    if(card&&$('blank-input'))drafts.set(card.id,$('blank-input').value);
    if(mode==='catalog')catalogScroll=$('learning-screen').scrollTop;
    mode=next;document.body.dataset.mode=next;
    $('workspace').hidden=next!=='query';$('query-learning-bar').hidden=next!=='query';$('learning-screen').hidden=next==='query';
    for(const name of ['today','concept','review','lesson','catalog','activity'])$(`${name}-screen`).hidden=name!==next;
    renderNav();
    if(next==='activity')await renderStudy();
    if(next!=='query'){$('learning-screen').scrollTop=next==='catalog'?catalogScroll:0;$('learning-screen').focus();}
    return true;
  }
  // 문제를 지정하지 않으면 오늘 배정된 쿼리를 연다.
  async function openQuery(id,review=false){
    if(!workspace)return;
    const origin=id===undefined?'daily':'catalog';
    id??=data.today.queries.find(id=>!data.today.queriesDone.includes(id))||data.today.queries[0];
    if(!await show('query'))return;
    queryOrigin=origin;
    await workspace.selectProblem(id,review);
    renderQueryMission();
  }
  // 풀던 단원은 첫 미완료 문제부터 잇고, 모두 마친 단원은 처음부터 다시 푼다.
  const startUnit=unit=>startSession(unit.cards.map(c=>c.id),'practice',Math.max(0,unit.cards.findIndex(c=>!data.records[c.id]?.passed)));
  async function startSession(ids,kind,index=0){
    if(!ids.length){await show('today');return;}
    if(working||workspace?.busy()||$('daily-concept-dialog').open)return;
    session=ids;sessionIndex=index;sessionKind=kind;
    const unit=data.units[allCards().find(c=>c.id===ids[0]).unit];
    // 아직 답한 적 없는 단원은 어디서 열어도 개념부터 읽는다.
    if(kind==='daily'&&!data.today.carriedBlanks||kind==='practice'&&!unit.cards.some(c=>data.records[c.id]?.lastStatus)){
      $('daily-concept-title').textContent=unit.title;$('daily-concept-copy').textContent=unit.concept;
      $('daily-concept-dialog').showModal();return;
    }
    if(await show('lesson'))renderCard();
  }
  $('begin-blanks').addEventListener('click',safely(async()=>{$('daily-concept-dialog').close();if(await show('lesson'))renderCard();}));
  function renderCard(){
    card=allCards().find(c=>c.id===session[sessionIndex]);
    const unit=data.units[card.unit];
    $('session-position').textContent=`${sessionKind==='review'?'복습':sessionKind==='daily'?'오늘의 빈칸':'단원 연습'} · ${sessionIndex+1} / ${session.length}`;
    $('leave-lesson').textContent={daily:'← 오늘의 학습',review:'← 복습 목록'}[sessionKind]||'← 개념 목록';
    $('session-progress').max=session.length;$('session-progress').value=sessionIndex;
    $('lesson-unit').textContent=unit.title;$('lesson-title').textContent=card.title;$('lesson-prompt').textContent=card.prompt;
    workspace?.renderTables(card.tables,$('lesson-schema'),$('lesson-samples'));
    $('lesson-concept').textContent=unit.concept;$('concept-note').open=false;
    const input=node('input');input.id='blank-input';input.setAttribute('aria-label','SQL 빈칸 정답');input.autocomplete='off';input.spellcheck=false;input.maxLength=200;input.value=drafts.get(card.id)||'';
    input.addEventListener('input',()=>{drafts.set(card.id,input.value);input.removeAttribute('aria-invalid');});
    // 편집기와 같은 문법색을 쓰고 빈칸이 든 조각만 입력칸 앞뒤로 나눈다.
    highlightSQL($('blank-code'),formatSQL(card.sql));
    const slot=[...$('blank-code').children].find(part=>part.textContent.includes('___')),[before,after]=slot.textContent.split('___');
    slot.replaceWith(node('span',before,slot.className),input,node('span',after,slot.className));
    $('blank-feedback').hidden=true;$('next-blank').hidden=true;$('blank-check').hidden=false;$('blank-check').disabled=false;$('blank-reveal').disabled=false;
    // 지시문부터 읽도록 맨 위에서 시작하고 입력 초점이 화면을 밀지 않게 한다.
    $('learning-screen').scrollTop=0;input.focus({preventScroll:true});input.scrollIntoView({block:'nearest'});
  }
  // 판정을 글자와 색으로 함께 알리고, 긴 SQL에서도 결과가 화면 안에 보이게 한다.
  function showBlankFeedback(result,label,text){
    const feedback=$('blank-feedback');feedback.hidden=false;feedback.dataset.result=result;
    feedback.replaceChildren(node('strong',label),node('span',text));
    if(result==='wrong')$('blank-input').setAttribute('aria-invalid','true');else $('blank-input').removeAttribute('aria-invalid');
  }
  const revealFeedback=()=>$('blank-input').scrollIntoView({block:'nearest'});
  async function daily(){await refresh();const ids=data.today.blanks.filter(id=>!data.today.done.includes(id));if(ids.length)await startSession(ids,'daily');else if(!data.today.queryDone)await openQuery();else if(reviews().length)await startReview();else if(data.today.courseComplete||data.today.currentCycleComplete)await show('concept');else await show('today');}
  async function startReview(){const items=reviews(),ids=items.filter(r=>r.kind==='blank').map(r=>r.id);if(ids.length)await startSession(ids,'review');else if(items.length)await openQuery(items[0].id,true);}
  async function next(){
    drafts.delete(card.id);
    if(++sessionIndex<session.length){renderCard();return;}
    await refresh();
    if(sessionKind==='daily'&&!data.today.queryDone)await openQuery();else await show({review:'review',practice:'concept'}[sessionKind]||'today');
  }
  $('blank-form').addEventListener('submit',safely(async e=>{
    e.preventDefault();if(working)return;working=true;$('blank-check').disabled=true;
    try{
      const result=await api.blankAnswer({id:card.id,answer:$('blank-input').value,review:sessionKind==='review'});data=result.snapshot;render();
      showBlankFeedback(result.correct?'correct':'wrong',result.correct?'정답이에요':'오답이에요',`${result.explanation} ${reviewNotice(card.id)}`);
      if(result.correct){$('blank-input').disabled=true;$('blank-reveal').disabled=true;$('blank-check').hidden=true;$('next-blank').hidden=false;$('next-blank').textContent=sessionIndex+1<session.length?'다음 문제 →':sessionKind==='daily'&&!data.today.queryDone?'전체 쿼리 작성으로 →':'학습 마치기';$('next-blank').focus();}else $('blank-input').focus({preventScroll:true});
      revealFeedback();
    }finally{working=false;$('blank-check').disabled=$('blank-input').disabled;}
  }));
  $('blank-reveal').addEventListener('click',safely(async()=>{
    if(working)return;working=true;
    try{const result=await api.blankReveal(card.id);showBlankFeedback('revealed',`정답: ${result.answer}`,`${result.explanation} 직접 입력해 마무리하세요.`);$('blank-input').focus({preventScroll:true});revealFeedback();}finally{working=false;}
  }));
  $('next-blank').addEventListener('click',safely(next));
  $('leave-lesson').addEventListener('click',safely(()=>show({daily:'today',review:'review'}[sessionKind]||'concept')));
  $('start-daily').addEventListener('click',safely(daily));
  async function startNextSet(){
    if(working||!workspace||workspace.busy())return;
    if(!await workspace.saveDraft())return;
    working=true;$('start-extra').disabled=true;
    try{data=await api.startExtra();render();}finally{working=false;}
    await daily();
  }
  $('start-extra').addEventListener('click',safely(startNextSet));
  $('cycle-next').addEventListener('click',safely(async()=>{$('cycle-dialog').close();await startNextSet();}));
  $('cycle-home').addEventListener('click',safely(async()=>{$('cycle-dialog').close();await refresh();await show('today');}));
  $('goal-home').addEventListener('click',safely(async()=>{$('review-reminder-dialog').close();await refresh();await show('today');}));
  $('start-blanks').addEventListener('click',safely(async()=>{await refresh();const ids=data.today.blanks.filter(id=>!data.today.done.includes(id));await startSession(ids.length?ids:data.today.blanks,'daily');}));
  $('start-review').addEventListener('click',safely(startReview));
  $('reminder-start-review').addEventListener('click',safely(async()=>{
    $('review-reminder-dialog').close();await refresh();
    if(reviews().length)await startReview();else await show('review');
  }));
  document.querySelectorAll('dialog').forEach(dialog=>dialog.addEventListener('close',safely(()=>{showReviewReminder();showCycleDialog();})));
  for(const button of $('query-status').children)button.addEventListener('click',()=>{queryStatus=button.dataset.queryStatus;catalogScroll=0;renderCatalog();});
  $('query-search').addEventListener('input',()=>{querySearch=$('query-search').value;catalogScroll=0;renderCatalog();});
  $('query-back').addEventListener('click',safely(async()=>{const target=queryKind()==='review'?'review':'catalog';await refresh();await show(target);}));
  // 버튼과 단축키는 같은 저장·이동 경로를 사용하고 중복 입력을 막는다.
  let movingQuery=false;
  async function nextQuery(){
    if(movingQuery||working||workspace?.busy()||mode!=='query'||$('next-daily-query').hidden||document.querySelector('dialog[open]'))return;
    movingQuery=true;
    try{
      if(!$('review-banner').hidden){
        const current=workspace.current();await refresh();
        const next=reviews().find(item=>item.kind==='query'&&item.id!==current);
        if(next)await openQuery(next.id,true);else await show('review');
      }else if(queryKind()==='catalog'){
        const next=nextCatalogProblem();
        if(next)await openQuery(next.id);else await show('catalog');
      }else await openQuery();
    }finally{movingQuery=false;}
  }
  $('next-daily-query').addEventListener('click',safely(nextQuery));
  document.addEventListener('keydown',safely(async e=>{
    if(e.isComposing||!(e.metaKey||e.ctrlKey)||!e.altKey||e.shiftKey||e.key!=='Enter'||mode!=='query')return;
    e.preventDefault();
    if(!e.repeat)await nextQuery();
  }));
  $('open-daily-query').addEventListener('click',safely(()=>openQuery()));
  $('query-return').addEventListener('click',safely(async()=>{await refresh();await show('today');}));
  document.querySelectorAll('.learning-nav [data-mode], [data-open]').forEach(b=>b.addEventListener('click',safely(async()=>{await refresh();const next=b.dataset.mode||b.dataset.open;await show(next==='query'?'catalog':next);}))); 
  $('daily-goal-cycles').addEventListener('input',()=>{const valid=renderGoalPreview(Number($('daily-goal-cycles').value));$('daily-goal-status').hidden=valid;});
  $('save-daily-goal').addEventListener('click',safely(async()=>{
    const input=$('daily-goal-cycles'),value=Number(input.value),status=$('daily-goal-status');
    if(!renderGoalPreview(value)){status.textContent='하루 목표는 1 이상의 정수로 입력해 주세요.';status.hidden=false;input.focus();return;}
    const button=$('save-daily-goal');button.disabled=true;
    try{data=await api.setDailyGoal(value);render();status.textContent='하루 목표를 저장했어요. 오늘부터 적용됩니다.';status.hidden=false;}
    catch(error){status.textContent=error.message||'하루 목표를 저장하지 못했습니다.';status.hidden=false;}
    finally{button.disabled=false;}
  }));
  let reminderState,reminderBusy=false;
  function renderReminder(value){
    reminderState=value;$('reminder-enabled').checked=value.enabled;
    const status=value.status==='registration-error'?'등록 실패':value.enabled?'권한 확인 필요 · 오후 8시 검사 사용 중':'꺼짐';
    $('reminder-status').textContent=value.lastError?`${status} · ${value.lastError}`:value.enabled?`${status} · 시스템 설정에서 YourSQL 알림을 허용해 주세요.`:status;
    $('retry-reminder').hidden=value.status!=='registration-error';
  }
  async function reminderAction(action){
    if(reminderBusy)return;reminderBusy=true;
    for(const id of ['reminder-enabled','test-reminder','retry-reminder'])$(id).disabled=true;
    try{await action();}catch(e){if(reminderState)$('reminder-enabled').checked=reminderState.enabled;$('reminder-status').textContent=`알림 설정을 확인하지 못했어요. ${e.message}`;}
    finally{reminderBusy=false;for(const id of ['reminder-enabled','test-reminder','retry-reminder'])$(id).disabled=false;}
  }
  $('reminder-enabled').addEventListener('change',()=>void reminderAction(async()=>renderReminder(await api.setReminderEnabled($('reminder-enabled').checked))));
  $('retry-reminder').addEventListener('click',()=>void reminderAction(async()=>renderReminder(await api.setReminderEnabled(reminderState?.enabled||!reminderState?.registeredPath))));
  $('test-reminder').addEventListener('click',()=>void reminderAction(async()=>{
    $('reminder-status').textContent='테스트 알림을 요청하고 있어요…';
    const result=await api.testReminder();renderReminder(await api.reminderState());
    if(result.requested)$('reminder-status').textContent='테스트 알림을 요청했어요. 보이지 않으면 시스템 알림 설정과 집중 모드를 확인해 주세요.';
  }));
  api.onReminderChanged(renderReminder);
  api.onReminderOpen(safely(async()=>{
    await refresh();
    if(await show('today'))for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();
  }));
  $('open-onboarding').addEventListener('click',safely(async()=>{
    $('settings-dialog').close();
    await api.openOnboarding();
    await refresh();renderReminder(await api.reminderState());
  }));
  $('open-settings').addEventListener('click',safely(async()=>{await refresh();renderReminder(await api.reminderState());$('settings-dialog').showModal();}));
  for(const id of ['hint','solution'])$(id).addEventListener('click',safely(async()=>{if(workspace?.current())await api.learningAssist(workspace.current());}));
  $('activity-history').addEventListener('click',()=>$('open-history').click());
  window.learningUI={
    // 학습 기록에서 복원할 때도 풀이 화면으로 이동한다.
    async openProblem(id){if(mode==='query')await workspace.selectProblem(id);else await openQuery(id);return mode==='query'&&workspace.current()===id;},
    ready(value){workspace=value;void safely(refresh)();},
    async reviewNotice(id){await refresh();return reviewNotice(id);},
    refresh:safely(refresh)
  };
  // 빈칸 학습은 MySQL 시작을 기다리지 않아도 표시한다. 자정 이후에는 새 배정을 읽는다.
  void api.storageState().then(s=>{if(s.status!=='blocked')void safely(refresh)();});
  window.addEventListener('focus',safely(refresh));
  function refreshAtMidnight(){
    const next=new Date();next.setHours(24,0,0,0);
    setTimeout(()=>{void safely(refresh)();refreshAtMidnight();},next.getTime()-Date.now());
  }
  refreshAtMidnight();
})();
