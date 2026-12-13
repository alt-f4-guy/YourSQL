// 정답 표시용 줄바꿈이 SQL의 뜻을 바꾸지 않고 읽을 수 있는 길이로 나누는지 확인한다.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {hasFinalOrder}=require('../lib/core.cjs');
const context=vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../ui/sql-format.js'),'utf8'),context);
const {formatSQL}=context;
const problems=['academy','shop'].flatMap(name=>require(`../content/${name}.json`).problems);
test('기본 정답 300개를 공백만 바꿔 여러 줄로 정리한다',()=>{
  const compact=sql=>sql.replace(/\s+/g,'');
  for(const {id,solution,hints} of problems){
    const formatted=formatSQL(solution);
    assert.equal(compact(formatted),compact(solution),id);
    assert.ok(formatted.includes('\n'),`${id}: 줄바꿈`);
    assert.ok(formatted.split('\n').every(line=>line.length<=130&&line===line.trimEnd()),`${id}: 줄 길이`);
    assert.equal(formatSQL(formatted),formatted,`${id}: 다시 정리해도 같음`);
    assert.equal(hasFinalOrder(formatted),hasFinalOrder(solution),`${id}: 최종 정렬`);
    if(hints)assert.equal(compact(formatSQL(hints[2])),compact(hints[2]),`${id}: 힌트`);
  }
});
test('서브쿼리·CTE·조인을 들여쓴다',()=>{
  assert.equal(formatSQL("WITH a AS (SELECT x FROM t), b AS (SELECT x FROM a) SELECT LEFT(x,1) AS c FROM b LEFT JOIN t ON t.x=b.x WHERE b.x BETWEEN 1 AND 2"),
    "WITH a AS (\n  SELECT x\n  FROM t\n),\nb AS (\n  SELECT x\n  FROM a\n)\nSELECT LEFT(x, 1) AS c\nFROM b\nLEFT JOIN t ON t.x = b.x\nWHERE b.x BETWEEN 1 AND 2");
});
test('문자열은 보존하고 이미 줄을 나누었거나 해석할 수 없는 SQL은 그대로 둔다',()=>{
  assert.equal(formatSQL("SELECT 'a  FROM,b' AS x FROM t"),"SELECT 'a  FROM,b' AS x\nFROM t");
  for(const sql of ['','SELECT 1\nFROM t','SELECT (1 FROM t','SELECT 1) FROM t','SELECT 1 -- 끝',"SELECT 'a FROM t"])assert.equal(formatSQL(sql),sql);
});
