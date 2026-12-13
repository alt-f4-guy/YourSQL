// 실제 MySQL에서 권한·시간 제한·문제별 정답과 오답을 검증한다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Engine } = require('../lib/engine.cjs');
const { validatePack, compareResults, hasFinalOrder } = require('../lib/core.cjs');
const {PracticeService}=require('../lib/service.cjs');
const {needsExecution}=require('../lib/learning.cjs');
const {solutionMutants,blankMutants}=require('./mutations.cjs');
const display=require('node:vm').createContext({});
require('node:vm').runInContext(require('node:fs').readFileSync(require('node:path').join(__dirname,'../ui/sql-format.js'),'utf8'),display);
const {formatSQL}=display;
const cards=require('../content/lessons.cjs').flatMap(unit=>unit.cards);

async function main() {
  const runtime=fs.mkdtempSync(path.join(os.tmpdir(),'yoursql-mysql-'));
  const engine = new Engine(path.join(runtime,'engine'));
  try {
    await engine.start();
    console.log('MySQL 시작:',engine.version);
    const fixture = {tables:[{name:'T',columns:[{name:'ID',type:'INT'}]}],datasets:[{rows:{T:[[1],[2]]}}]};
    await engine.prepare(fixture,0);
    assert.deepEqual((await engine.query('SELECT ID FROM T ORDER BY ID')).rows, [[1],[2]]);
    await assert.rejects(engine.query('DELETE FROM T'));
    await assert.rejects(engine.query('SELECT * FROM mysql.user'));
    await assert.rejects(engine.query('SELECT 1; SELECT 2'));
    const start = Date.now();
    await assert.rejects(engine.query('SELECT /*+ MAX_EXECUTION_TIME(0) */ SLEEP(30)'), /시간|중단|interrupted/i);
    assert.ok(Date.now()-start < 6000,'클라이언트의 강제 시간 제한');
    assert.deepEqual((await engine.query('SELECT COUNT(*) AS N FROM T')).rows, [['2']]);
    const huge = await engine.query('SELECT CAST(9007199254740993 AS UNSIGNED) AS N, CAST(1.20 AS DECIMAL(12,2)) AS D');
    assert.equal(huge.rows[0][0],'9007199254740993');
    assert.equal(huge.rows[0][1],'1.20');
    await assert.rejects(engine.query('SELECT a.ID FROM T a CROSS JOIN T b CROSS JOIN T c CROSS JOIN T d CROSS JOIN T e CROSS JOIN T f CROSS JOIN T g CROSS JOIN T h CROSS JOIN T i CROSS JOIN T j'), /1000/);
    // 테이블을 재사용해도 이전 행이 남지 않고, 실패하거나 구조가 바뀌면 다시 만든다.
    const second={...fixture,datasets:[...fixture.datasets,{rows:{T:[[3]]}},{rows:{T:[]}},{rows:{T:[[4],['숫자 아님']]}}]};
    const ids=async()=>(await engine.query('SELECT ID FROM T ORDER BY ID')).rows;
    await engine.prepare(second,1);assert.deepEqual(await ids(),[[3]]);
    await engine.prepare(second,2);assert.deepEqual(await ids(),[]);
    await assert.rejects(engine.prepare(second,3));
    await engine.prepare(second,0);assert.deepEqual(await ids(),[[1],[2]]);
    await engine.prepare({tables:[{name:'T',columns:[{name:'NAME',type:'VARCHAR(10)'}]}],datasets:[{rows:{T:[['가']]}}]},0);
    assert.deepEqual((await engine.query('SELECT NAME FROM T')).rows,[['가']]);
    console.log('읽기 권한·다중 문장·강제 시간 제한·숫자 정밀도·행 제한 확인');
    const directory = path.join(__dirname,'../content');
    const packs = fs.existsSync(directory) ? fs.readdirSync(directory).filter(f=>f.endsWith('.json') && f !== 'checks.json').map(f=>validatePack(JSON.parse(fs.readFileSync(path.join(directory,f),'utf8')))) : [];
    assert.ok(packs.length > 0,'기본 문제 팩 필요');
    const all = packs.flatMap(pack=>pack.problems);
    assert.equal(all.length,300);
    for (let level=1;level<=5;level++) assert.equal(all.filter(p=>p.level===level).length,60);
    assert.equal(new Set(all.map(p=>p.id)).size,300);
    const checksFile = path.join(directory,'checks.json');
    const checks = fs.existsSync(checksFile) ? JSON.parse(fs.readFileSync(checksFile,'utf8')) : [];
    let count = 0;
    const audit = [];
    const mutants = require('../content/mutants.cjs');
    const detected = new Set();
    for (const pack of packs) {
      for (let index=0;index<pack.datasets.length;index++) {
        await engine.prepare(pack,index);
        for (const problem of pack.problems) {
          let result;
          try { result = await engine.query(problem.solution); } catch (error) { throw new Error(`${problem.id} · 데이터 ${index}: ${error.message}`,{cause:error}); }
          assert.deepEqual(result.columns,problem.columns,`${problem.id}: 열 이름`);
          // 화면에 정리해 보여 주는 정답도 원문과 같은 결과를 내야 한다.
          const shown=await engine.query(formatSQL(problem.solution));
          assert.deepEqual([shown.columns,shown.rows],[result.columns,result.rows],`${problem.id}: 정리한 정답`);
          const check = checks.find(check=>check.id===problem.id);
          if (index === 0 && check) assert.equal(compareResults({...result,rows:check.rows},result,problem.ordered).passed,true,`${problem.id}: 독립 계산 예제`);
          if (problem.id==='level2_50'&&pack.datasets[index].name==='hidden_sparse') {
            assert.deepEqual(result.rows,[[41,'2']],'80점과 95점인 회원만 합격');
          }
          assert.equal(compareResults(result,result,problem.ordered).passed,true);
          const wrong = {columns:result.columns,rows:result.rows.length ? result.rows.slice(1) : [['명백한 오답']]};
          assert.equal(compareResults(result,wrong,problem.ordered).passed,false);
          audit.push({id:problem.id,dataset:index,rows:result.rows.length});
          for (const mutant of mutants.filter(m=>m.id===problem.id)) {
            const actual = await engine.query(mutant.sql);
            const differs=!compareResults(result,actual,problem.ordered).passed;
            const dataset=pack.datasets[index].name;
            if (mutant.hiddenOnly) {
              if (index===0) assert.equal(differs,false,`${mutant.id}: 공개 예제 통과`);
              if (dataset!==mutant.hiddenOnly) continue;
            }
            if (differs) detected.add(mutant);
          }
          count++;
        }
      }
      console.log(`${pack.title}: ${pack.problems.length}문제 × ${pack.datasets.length}개 데이터 확인`);
    }
    const empty = all.filter(p=>!audit.some(a=>a.id===p.id && a.rows>0));
    assert.deepEqual(empty.map(p=>p.id),[],'최소 한 데이터 세트에는 기대 행이 있어야 합니다');
    assert.equal(detected.size,mutants.length,`검출되지 않은 오답: ${mutants.filter(m=>!detected.has(m)).map(m=>`${m.id} (${m.reason})`).join(', ')}`);
    const service=new PracticeService(directory,path.join(runtime,'practice'),engine);
    const id='level2_50', {problem}=service.entry(id), mutant=mutants.find(m=>m.id===id&&m.hiddenOnly);
    assert.equal((await service.submit({id,sql:problem.solution})).status,'correct');
    const wrong=await service.submit({id,sql:mutant.sql});
    assert.equal(wrong.status,'wrong');
    assert.equal(wrong.cases[0].passed,true);
    assert.equal(wrong.comparison.kind,'equal');
    assert.equal(wrong.cases[service.entry(id).pack.datasets.findIndex(d=>d.name===mutant.hiddenOnly)].passed,false);
    assert.equal((await service.submit({id:'level1_01',sql:`(${service.entry('level1_01').problem.solution})`})).status,'correct','괄호로 감싼 조회');
    await checkBlanks(service);
    await checkMutations(packs,engine);
    assert.equal(service.store.logs()[0].result.comparison,undefined);
    await checkAnalysisPack(service,engine);
    // 마지막 ORDER BY를 지운 쿼리는 두 행 이상을 반환하는 모든 문제에서 실패해야 한다.
    let orderChecks=0;
    const orderStart=Date.now();
    for (const problem of all) {
      const sql=withoutFinalOrder(problem.solution);
      if (sql===null||!audit.some(a=>a.id===problem.id&&a.rows>1)) continue;
      assert.equal((await service.submit({id:problem.id,sql:problem.solution})).status,'correct',problem.id);
      assert.equal((await service.submit({id:problem.id,sql})).status,'wrong',`${problem.id}: ORDER BY 누락`);
      orderChecks++;
    }
    console.log(`ORDER BY 누락 오답 확인: ${orderChecks}문제 · 제출 1회 평균 ${Math.round((Date.now()-orderStart)/orderChecks/2)}ms`);
    fs.mkdirSync(path.join(__dirname,'../artifacts'),{recursive:true});
    fs.writeFileSync(path.join(__dirname,'../artifacts/mysql-audit.json'),JSON.stringify({version:engine.version,problems:300,cases:count,independentChecks:checks.length,mutantsDetected:detected.size,audit},null,2));
    console.log(`전체 통과: 300문제, ${count}개 실행, 독립 예제 ${checks.length}개`);
  } finally { await engine.stop();fs.rmSync(runtime,{recursive:true,force:true}); }
}

// 같은 결과를 내는 다른 빈칸 답은 통과하고 조건을 어긴 답은 실패한다.
async function checkBlanks(service) {
  const card=id=>cards.find(c=>c.id===id);
  for (const [id,answer,expected] of [
    ['blank37',"COUNT(CASE WHEN status='paid' THEN 1 END)",true],['unit11_variant2',"('부산','서울')",true],['unit2_variant1','score>79',true],['blank32',"NOT city='서울'",true],
    ['blank37',"SUM(status='canceled')",false],['unit2_variant1','score>80',false],['blank52','JOIN',false],['blank37','SUM(',false]
  ]) assert.equal(await service.checkBlank(card(id),answer),expected,`${id}: ${answer}`);
  console.log('빈칸 동치 답안 실행 확인');
}

// 알려진 동치 표기를 제외한 변이는 최소 한 데이터에서 오답이어야 한다.
async function checkMutations(packs,engine) {
  const baselineFile=path.join(__dirname,'mutation-baseline.json'), survivors=[];
  let total=0;
  for (const pack of packs) {
    const ids=new Set(pack.problems.map(p=>p.id));
    let pending=[...pack.problems.flatMap(solutionMutants),...cards.filter(c=>ids.has(c.problemId)).flatMap(c=>blankMutants(c).filter(m=>needsExecution(c,m.answer)))];
    total+=pending.length;
    for (let index=0;index<pack.datasets.length;index++) {
      await engine.prepare(pack,index);
      const references=new Map(), next=[];
      for (const mutant of pending) {
        if (!references.has(mutant.reference)) references.set(mutant.reference,await engine.query(mutant.reference));
        const expected=references.get(mutant.reference);
        let actual;
        try { actual=await engine.query(mutant.sql); } catch(error) { if (!error.answerError) throw error; continue; }
        const unordered=expected.rows.length>1&&hasFinalOrder(mutant.reference)&&!hasFinalOrder(mutant.sql);
        if (!unordered&&compareResults(expected,actual,true).passed) next.push(mutant);
      }
      pending=next;
    }
    survivors.push(...pending.map(m=>m.key));
  }
  if (process.env.UPDATE_MUTATION_BASELINE==='1') fs.writeFileSync(baselineFile,JSON.stringify(survivors.sort(),null,2)+'\n');
  const known=new Set(JSON.parse(fs.readFileSync(baselineFile,'utf8')));
  assert.deepEqual(survivors.filter(key=>!known.has(key)),[],'숨은 데이터가 구분하지 못하는 새 오답이 있습니다');
  console.log(`자동 변이 ${total}개 중 ${total-survivors.length}개 검출, 구분 불가 목록 ${survivors.length}개`);
}

function withoutFinalOrder(sql) {
  const index=sql.lastIndexOf(' ORDER BY ');
  if (index<0||!hasFinalOrder(sql)||hasFinalOrder(sql.slice(0,index))) return null;
  const limit=sql.slice(index).match(/ LIMIT .*$/);
  return sql.slice(0,index)+(limit?limit[0]:'');
}

async function checkAnalysisPack(service,engine){
  const imported=await service.importPack(path.join(__dirname,'../examples/seongsu-clothing-analysis.json'));
  assert.deepEqual(imported,{canceled:false,count:1});
  const id='seongsu_clothing_q2_growth', {pack,problem}=service.entry(id);
  const expected=[[[101,'성수중심',25,35,10,'40.00']],
    [[201,'성수중심',10,19,9,'90.00'],[202,'성수중심',0,9,9,null]],[]];
  for(const [index,rows] of expected.entries()){
    await engine.prepare(pack,index);
    const actual=await engine.query(problem.solution);
    assert.equal(compareResults({...actual,rows},actual,true).passed,true,pack.datasets[index].name);
  }
  assert.equal((await service.submit({id,sql:problem.solution})).status,'correct');
  const currentWithoutBaseline=`WHERE old.report_year = 2024 AND new.report_year = 2025
  UNION ALL
  SELECT new.district_id, 0, new.shops, new.shops
  FROM totals new
  WHERE new.report_year = 2025 AND NOT EXISTS (
    SELECT 1 FROM totals old WHERE old.report_year = 2024 AND old.district_id = new.district_id
  )`;
  const mutants=[
    [problem.solution+' LIMIT 1',1],
    [problem.solution.replace("AND industry_code IN ('A01', 'A02')",''),0],
    [problem.solution.replace('AND report_quarter = 2',''),0],
    [problem.solution.replace('NULLIF(c.stores_2024, 0)','GREATEST(c.stores_2024, 1)'),1],
    [problem.solution.replace('WHERE old.report_year = 2024 AND new.report_year = 2025',currentWithoutBaseline),0]
  ];
  for(const [sql,index] of mutants){
    assert.notEqual(sql,problem.solution);
    const actual=await service.submit({id,sql});
    assert.equal(actual.status,'wrong',actual.error);
    assert.equal(actual.cases[index].passed,false,`검출 데이터: ${pack.datasets[index].name}`);
  }
  console.log('성수 상권 시범 과제 가져오기·독립 검산·대표 오답 검사 통과');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
