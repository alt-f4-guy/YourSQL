// 현지 날짜 문자열로 비교해 시간대 변경과 윤년의 월 경계를 처리한다.
function calendarDateKey(year,month,day){
  return `${year}-${String(month+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
}

// 화면에 쓰는 날짜는 모두 2026.01.02 형식으로 맞춘다.
const formatDate=date=>date.replaceAll('-','.');
function formatDateTime(value){
  const d=new Date(value);
  return `${formatDate(calendarDateKey(d.getFullYear(),d.getMonth(),d.getDate()))} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
}
// 날짜끼리의 간격이므로 일광절약시간에 영향받지 않게 UTC 일수로 센다.
const daysBetween=(from,to)=>Math.round((Date.parse(to)-Date.parse(from))/86400000);

function calendarMonth(year,month,today,history){
  const first=new Date(year,month,1);year=first.getFullYear();month=first.getMonth();
  const days=Array.from({length:new Date(year,month+1,0).getDate()},(_,i)=>{
    const date=calendarDateKey(year,month,i+1),record=history[date];
    const blankCount=record?.blankCount||0,queryCount=record?.queryCount??Number(Boolean(record?.queryDone)),queryDone=queryCount>0,total=blankCount+queryCount;
    const goalCycles=record?.goalCycles??null,completedCycles=record?.completedCycles??record?.completedCycleCount??null,complete=record?.goalComplete??record?.complete??total>=4;
    return {date,blankCount,queryCount,queryDone,total,goalCycles,completedCycles,recorded:Boolean(record),status:date>today?'future':complete?'complete':total?'partial':'none'};
  });
  return {year,month,offset:first.getDay(),days,completed:days.filter(d=>d.status==='complete').length};
}
if(typeof module!=='undefined')module.exports={calendarMonth,formatDate,formatDateTime,daysBetween};
