// 화면에는 공개 문제만 보내고, 채점과 문제 가져오기는 하나씩 실행한다.
const fs = require('node:fs');
const path = require('node:path');
const {assertAvailable}=require('./storage.cjs');
const { validatePack, compareResults, hasFinalOrder, describeResultDifference, PracticeStore, atomicJSON } = require('./core.cjs');

class PracticeService {
  constructor(contentDirectory, directory, engine) {
    this.contentDirectory = contentDirectory;
    this.directory = directory;
    this.engine = engine;
    this.store = new PracticeStore(directory);
    this.packDirectory = path.join(directory,'problem-packs');
    fs.mkdirSync(this.packDirectory,{recursive:true,mode:0o700});
    this.reload();
  }
  reload() {
    const packs = [], issues = [], ids = new Set(), packIds = new Set();
    const load = file => {
      const pack=validatePack(JSON.parse(fs.readFileSync(file,'utf8')));
      if (packIds.has(pack.id)) throw new Error(`문제 팩 ID가 중복됩니다: ${pack.id}`);
      const duplicate=pack.problems.find(p=>ids.has(p.id));
      if (duplicate) throw new Error(`문제 ID가 중복됩니다: ${duplicate.id}`);
      packIds.add(pack.id);
      for (const p of pack.problems) ids.add(p.id);
      packs.push(pack);
    };
    const files = directory => fs.readdirSync(directory).filter(file=>file.endsWith('.json') && file !== 'checks.json').map(file=>path.join(directory,file));
    for (const file of files(this.contentDirectory)) load(file);
    // 가져온 팩 하나의 오류로 기본 문제와 학습 기록까지 막지 않는다. 원본 파일은 그대로 둔다.
    for (const file of files(this.packDirectory)) {
      try { load(file); }
      catch(error) { issues.push({kind:'pack',file,message:error instanceof SyntaxError ? 'JSON 문법을 확인하세요.' : error.message}); }
    }
    this.packs = packs;
    this.packIssues = issues;
    this.entries = packs.flatMap(pack=>pack.problems.map(problem=>({pack,problem}))).sort((a,b)=>a.problem.level-b.problem.level || a.problem.id.localeCompare(b.problem.id));
  }
  entry(id) {
    const entry = this.entries.find(e=>e.problem.id===id);
    if (!entry) throw new Error('문제를 찾을 수 없습니다.');
    return entry;
  }
  bootstrap() {
    assertAvailable(this.store.storage);
    return {problems:this.entries.map(({pack,problem:p})=>({id:p.id,level:p.level,title:p.title,topic:p.topic,description:p.description,columns:p.columns,ordered:p.ordered,starter:p.starter,hints:p.hints,
      tables:pack.tables.filter(t=>p.tables.includes(t.name)).map(t=>({...t,rows:pack.datasets[0].rows[t.name]}))})),
      progress:this.store.progress,logs:this.store.logs(),engine:{ready:this.engine.ready,message:this.engine.message,missing:this.engine.missing},dataPath:this.directory};
  }
  async exclusive(action) {
    if (this.busy) throw new Error('현재 실행이 끝난 뒤 다시 시도하세요.');
    // ponytail: 단일 사용자 앱이므로 한 번에 한 쿼리만 처리한다. 다중 사용자 전환 시 인스턴스를 분리한다.
    this.busy = true;
    try { return await action(); } finally { this.busy=false; }
  }
  saveDraft({id,sql,review=false,reviewDue=null}) { this.entry(id); return this.store.saveDraft(id,sql,review,reviewDue); }
  async run({id,sql}) {
    const {pack} = this.entry(id);
    return this.exclusive(async()=>{
      const start = Date.now();
      try {
        await this.engine.prepare(pack,0);
        return {status:'success',...await this.engine.query(sql)};
      } catch(error) { return {status:'error',columns:[],rows:[],elapsedMs:Date.now()-start,error:error.message}; }
    });
  }
  async submit({id,sql,review=false,reviewDue=null}) {
    const {pack,problem} = this.entry(id);
    return this.exclusive(async()=>{
      this.store.saveDraft(id,sql,review,reviewDue);
      const start = Date.now();
      const result = {status:'correct',passed:0,total:pack.datasets.length,cases:[],engineVersion:this.engine.version};
      let answering=false;
      let comparison;
      try {
        for (let i=0;i<pack.datasets.length;i++) {
          await this.engine.prepare(pack,i);
          const expected = await this.engine.query(problem.solution);
          if (JSON.stringify(expected.columns) !== JSON.stringify(problem.columns)) throw new Error('문제의 기준 쿼리와 출력 열 정의가 일치하지 않습니다.');
          answering=true;
          const actual = await this.engine.query(sql);
          answering=false;
          let check = compareResults(expected,actual,problem.ordered);
          // 행이 우연히 맞는 순서로 나와도 정렬을 지정하지 않으면 순서는 보장되지 않는다.
          if (check.passed&&problem.ordered&&expected.rows.length>1&&hasFinalOrder(problem.solution)&&!hasFinalOrder(sql)) {
            check={passed:false,message:'값은 맞지만 최종 결과에 ORDER BY가 없어 순서가 보장되지 않습니다.'};
          }
          result.cases.push({name:i===0?'공개 예제':`숨겨진 테스트 ${i}`, ...check});
          if (i===0) comparison=describeResultDifference(expected,actual,problem.ordered);
          if (check.passed) result.passed++;
        }
        result.status = result.passed === result.total ? 'correct' : 'wrong';
      } catch(error) {
        const index=result.cases.length;
        result.status='error'; result.error=index===0?error.message:'숨겨진 테스트를 실행하는 중 오류가 발생했습니다.';
        // 서버 준비·기준 쿼리 오류는 학습자의 오답으로 처리하지 않는다.
        result.answerError=answering&&error.answerError===true;
        result.cases.push({name:index===0?'공개 예제':`숨겨진 테스트 ${index}`,passed:false,message:result.error});
      }
      result.elapsedMs=Date.now()-start;
      // 서버 장애는 시도·오답·학습일로 남기지 않는다. 초안은 이미 저장했다.
      if (result.status==='error'&&!result.answerError) return {...result,progress:this.store.progress[id],comparison};
      return {...this.store.record(problem,sql,result),comparison};
    });
  }
  // 표기가 다른 빈칸 답을 모든 데이터에서 실행해 비교한다. 확인할 수 없으면 null을 반환한다.
  async checkBlank(card,answer) {
    if (!this.engine.ready) return null;
    const {pack}=this.entry(card.problemId);
    const fill=value=>card.sql.replace('___',()=>value);
    const reference=fill(card.answer), submitted=fill(answer), ordered=hasFinalOrder(reference);
    if (ordered&&!hasFinalOrder(submitted)) return false;
    return this.exclusive(async()=>{
      let answering=false;
      try {
        for (let i=0;i<pack.datasets.length;i++) {
          await this.engine.prepare(pack,i);
          const expected=await this.engine.query(reference);
          answering=true;
          const actual=await this.engine.query(submitted);
          answering=false;
          // 별칭 없는 식의 열 이름은 답안 표기를 그대로 따라가므로 비교하지 않는다.
          const columns=actual.columns.map((name,index)=>/^[\w\u0080-\uFFFF]+$/.test(expected.columns[index]??'')?name:expected.columns[index]);
          if (!compareResults(expected,{...actual,columns},ordered).passed) return false;
        }
        return true;
      } catch(error) { return answering&&error.answerError===true?false:null; }
    });
  }
  async importPack(file) {
    return this.exclusive(async()=>{
      if (fs.statSync(file).size > 5*1024*1024) throw new Error('문제 파일은 5MB 이하여야 합니다.');
      const pack=validatePack(JSON.parse(fs.readFileSync(file,'utf8')));
      if (this.packs.some(p=>p.id===pack.id)) throw new Error('이미 등록된 문제 팩 ID입니다.');
      if (pack.problems.some(p=>this.entries.some(e=>e.problem.id===p.id))) throw new Error('이미 등록된 문제 ID가 포함되어 있습니다.');
      // 가져온 SQL도 읽기 전용 계정으로 실행하여 정답이 실제로 실행 가능한지 확인한다.
      for (let i=0;i<pack.datasets.length;i++) {
        await this.engine.prepare(pack,i);
        for (const p of pack.problems) {
          const expected = await this.engine.query(p.solution);
          if (JSON.stringify(expected.columns)!==JSON.stringify(p.columns)) throw new Error(`${p.title}: 정답 쿼리의 출력 열이 정의와 다릅니다.`);
        }
      }
      const target=path.join(this.packDirectory,`${pack.id}.json`);
      // 불러오지 못한 같은 이름의 팩은 보존하고 새 팩으로 교체한다.
      if (fs.existsSync(target)) fs.renameSync(target,`${target}.excluded-${Date.now()}`);
      atomicJSON(target,pack);
      this.reload();
      return {canceled:false,count:pack.problems.length};
    });
  }
}
module.exports = {PracticeService};
