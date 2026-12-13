// 정답 SQL을 한 곳씩 어긴 쿼리를 만들어 숨은 데이터가 흔한 오답을 구분하는지 검사한다.
const swaps=[
  [/>=/g,'>','>= → >'],[/<=(?!>)/g,'<','<= → <'],[/(?<![<>=!])>(?!=)/g,'>=','> → >='],[/(?<![<>=!])<(?![=>])/g,'<=','< → <='],
  [/\bLEFT JOIN\b/g,'JOIN','LEFT JOIN → JOIN'],[/\bCOUNT\(DISTINCT /g,'COUNT(','COUNT의 DISTINCT 삭제'],[/\bSELECT DISTINCT\b/g,'SELECT','SELECT의 DISTINCT 삭제'],
  [/\bUNION ALL\b/g,'UNION','UNION ALL → UNION'],[/\bDENSE_RANK\(\)/g,'RANK()','DENSE_RANK → RANK'],[/(?<!_)\bRANK\(\)/g,'DENSE_RANK()','RANK → DENSE_RANK'],
  [/(?<!_)\bRANK\(\)/g,'ROW_NUMBER()','RANK → ROW_NUMBER'],[/\bDESC\b/g,'','DESC 삭제'],
  [/\b(?:[a-z]+\.)?(?:kind|status)='(?:study|paid|canceled|login)' AND /g,'','상태 조건 삭제'],
  [/ AND [a-z_.]+ IS NOT NULL/g,'','AND IS NOT NULL 삭제'],[/ WHERE [a-z_.]+ IS NOT NULL(?! AND)/g,'','WHERE IS NOT NULL 삭제'],
  [/,[a-z_.]+$/g,'','마지막 정렬 기준 삭제']
];
function solutionMutants(problem){
  const sql=problem.solution,ordered=/ ORDER BY [^()]*$/.test(sql);
  return swaps.flatMap(([pattern,replacement,label])=>label==='마지막 정렬 기준 삭제'&&!ordered?[]:[...sql.matchAll(pattern)].map((match,i)=>({
    key:`${problem.id}|${label}|${i+1}`,id:problem.id,reference:sql,sql:sql.slice(0,match.index)+replacement+sql.slice(match.index+match[0].length)
  })));
}
// 빈칸에 넣기 쉬운 다른 문법. 실제로 같은 뜻인 경우는 동치 목록에서 제외한다.
const confusions=[
  ['JOIN','LEFT JOIN','CROSS JOIN'],['ROW_NUMBER()','RANK()','DENSE_RANK()'],['COUNT','SUM','AVG','MAX','MIN'],['EXISTS','NOT EXISTS'],['DESC','ASC'],
  ['WHERE','HAVING','AND'],['LAG','LEAD'],['IS NULL','IS NOT NULL'],['ROUND','FLOOR','CEIL'],['DISTINCT','ALL'],['UNION ALL','UNION'],['NTILE(3)','NTILE(4)'],
  ['AND','OR'],['UNBOUNDED FOLLOWING','CURRENT ROW'],['1 PRECEDING','2 PRECEDING'],['6 PRECEDING','7 PRECEDING'],['LAST_VALUE','FIRST_VALUE'],['GREATEST','LEAST'],
  ['__','_','%'],['김%','%김','%김%'],['SQL%','%SQL','%SQL%'],['COALESCE','NULLIF'],['LIMIT 3','LIMIT 2','LIMIT 4']
];
function blankMutants(card){
  const answers=new Set();
  for(const [pattern,replacement] of swaps)for(const match of card.answer.matchAll(pattern))answers.add(card.answer.slice(0,match.index)+replacement+card.answer.slice(match.index+match[0].length));
  for(const group of confusions)if(group.includes(card.answer))for(const other of group)answers.add(other);
  for(const [from,to] of [['SUM(','COUNT('],['COUNT(','SUM('],['AVG(','MAX('],['MAX(','MIN('],['MIN(','MAX('],['DISTINCT ',''],['=','<>'],[' AND ',' OR ']])if(card.answer.includes(from))answers.add(card.answer.replace(from,to));
  if(/^[A-Za-z_.]+(?:,[A-Za-z_.]+)+$/.test(card.answer))answers.add(card.answer.slice(0,card.answer.lastIndexOf(',')));
  answers.delete(card.answer);
  return [...answers].filter(a=>a.trim()).map(answer=>({key:`${card.id}|${answer}`,answer,id:card.problemId,reference:card.sql.replace('___',()=>card.answer),sql:card.sql.replace('___',()=>answer)}));
}
module.exports={solutionMutants,blankMutants};
