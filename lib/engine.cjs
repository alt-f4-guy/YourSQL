// 기존 MySQL 실행 파일로 앱 전용 서버를 구동하고 읽기 쿼리만 실행한다.
const fs = require('node:fs');
const path = require('node:path');
const {mysqlCandidates,validSocket} = require('./platform.cjs');
const windows = process.platform === 'win32';
const { spawn, execFile } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const mysql = require('mysql2');
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
const quoted = name => '`'+name+'`';
// 번호순 삽입은 ORDER BY 누락을 가린다. 숨은 데이터는 세트마다 정해진 다른 순서로 넣는다.
const scrambled = (rows,index) => index===0 ? rows : index%2 ? [...rows].reverse() :
  [...rows.filter((_,i)=>i%2),...rows.filter((_,i)=>i%2===0)];

class Engine {
  constructor(directory) {
    this.directory = directory;
    this.ready = false;
    this.missing = false;
    this.message = 'MySQL 준비 중';
  }
  // 화면은 연결됐을 때 재연결 버튼을 숨기므로 사용 중 끊기면 바로 알린다.
  lost() {
    if (!this.ready) return;
    this.ready=false;
    this.message='MySQL 연결이 끊겼습니다. 재연결해 주세요.';
    if (!this.stopRequested) this.onDisconnect?.();
  }
  state() { return {ready:this.ready,message:this.message,missing:this.missing,starting:Boolean(this.starting)}; }
  async start() {
    if (this.stopping) await this.stopping;
    if (this.ready) return;
    if (this.starting) return this.starting;
    this.stopRequested=false;
    this.initialization=this.initialize();
    this.starting = this.initialization.catch(async error=>{
      this.message = `MySQL을 시작하지 못했습니다: ${error.message}`;
      if (!this.stopping) await this.stop();
      throw error;
    }).finally(()=>{this.starting=null;});
    return this.starting;
  }
  async initialize() {
    const candidates = mysqlCandidates();
    const binary = candidates.find(file=>fs.existsSync(file));
    this.missing = !binary;
    if (!binary) throw new Error('MySQL 서버 실행 파일을 찾을 수 없습니다. MySQL 8.0 이상을 설치하세요.');
    fs.mkdirSync(this.directory,{recursive:true,mode:0o700});
    const data = path.join(this.directory,'mysql-data');
    const staging = path.join(this.directory,'mysql-initializing');
    const log = path.join(this.directory,'mysql.log');
    if (!fs.existsSync(data)) {
      // 강제 종료로 남은 미완성 폴더에는 학습 기록이 없다. 남은 프로세스와 경로가 겹치지 않게 옮긴 뒤 지운다.
      if (fs.existsSync(staging)) {
        const leftover=`${staging}-${randomBytes(6).toString('hex')}`;
        try { fs.renameSync(staging,leftover); }
        catch { throw new Error('이전 초기화를 정리하지 못했습니다. 잠시 후 재연결하거나 컴퓨터를 다시 시작하세요.'); }
        try { fs.rmSync(leftover,{recursive:true,force:true,maxRetries:5}); } catch {}
      }
      fs.mkdirSync(staging,{mode:0o700});
      this.message = '처음 실행을 위한 연습 데이터베이스를 준비하고 있습니다.';
      await new Promise((resolve,reject)=>{
        let child;
        child=execFile(binary,['--no-defaults','--initialize-insecure',`--datadir=${staging}`,`--log-error=${log}`],{timeout:90000,windowsHide:true},error=>{
          if(this.initializing===child) this.initializing=null;
          error?reject(error):resolve();
        });
        this.initializing=child;
      });
      if (this.stopRequested) return;
      fs.renameSync(staging,data);
    }
    // 비정상 종료 뒤 남은 서버는 저장된 소켓과 실제 데이터 경로를 확인한 뒤 재사용한다.
    const socketFile=path.join(this.directory,'mysql-socket');
    if (fs.existsSync(socketFile)) {
      try {
        const socket=fs.readFileSync(socketFile,'utf8');
        if (!validSocket(socket)) throw new Error('잘못된 전용 소켓 경로');
        this.admin=await this.connectAdmin(socket,data);
        this.socketPath=socket;this.socketDirectory=windows?null:path.dirname(socket);
      } catch {this.admin=null;}
    }
    if (!this.admin) {
    // Unix 소켓 경로 길이 제한 때문에 짧은 임시 폴더를 사용한다. 권한은 소유자만 허용한다.
    if (windows) {
      // 같은 사용자로 실행한 MySQL의 로컬 명명 파이프를 사용한다. TCP는 열지 않는다.
      this.socketPath = '\\\\.\\pipe\\yoursql-'+randomBytes(16).toString('hex');
    } else {
      this.socketDirectory = fs.mkdtempSync(path.join('/tmp','aura-sql-'));
      fs.chmodSync(this.socketDirectory,0o700);
      this.socketPath = path.join(this.socketDirectory,'mysql.sock');
    }
    fs.writeFileSync(socketFile,this.socketPath,{mode:0o600});
    this.child = spawn(binary,['--no-defaults',`--datadir=${data}`,`--socket=${windows?this.socketPath.slice('\\\\.\\pipe\\'.length):this.socketPath}`,...(windows?['--enable-named-pipe']:[]),`--pid-file=${path.join(this.directory,'mysql.pid')}`,`--log-error=${log}`,
      '--skip-networking','--mysqlx=OFF','--skip-log-bin','--performance-schema=OFF','--innodb-buffer-pool-size=67108864','--loose-innodb-redo-log-capacity=33554432','--max-allowed-packet=4194304','--local-infile=OFF','--secure-file-priv=NULL'],{stdio:'ignore',windowsHide:true});
    let spawnError;
    this.child.on('error',error=>{spawnError=error;});
    this.child.on('exit',()=>this.lost());
    for (let attempt=0;attempt<200;attempt++) {
      if (spawnError) throw spawnError;
      if (this.child.exitCode !== null) throw new Error(`서버가 종료되었습니다. ${log}에서 오류를 확인하세요.`);
      try {
        this.admin = await this.connectAdmin(this.socketPath,data);
        break;
      } catch { if (this.admin) this.admin.destroy(); this.admin=null; await delay(150); }
    }
    if (!this.admin) throw new Error('연습 서버 시작 시간이 초과되었습니다.');
    }
    if (this.stopRequested) return;
    this.schema=null;
    const [version] = await this.admin.query('SELECT VERSION() AS version');
    this.version = version[0].version;
    this.password = randomBytes(24).toString('hex');
    await this.admin.query("CREATE USER IF NOT EXISTS 'learner'@'localhost' IDENTIFIED BY ?",[this.password]);
    await this.admin.query("ALTER USER 'learner'@'localhost' IDENTIFIED BY ?",[this.password]);
    await this.admin.query('CREATE DATABASE IF NOT EXISTS practice CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci');
    await this.admin.query("GRANT SELECT ON practice.* TO 'learner'@'localhost'");
    this.ready = !this.stopRequested;
    this.message = `MySQL ${this.version} · 로컬 전용`;
  }
  async connectAdmin(socketPath,data) {
    const raw=mysql.createConnection({socketPath,user:'root',connectTimeout:1000});
    raw.on('error',()=>this.lost());
    const connection=raw.promise();
    try {
      const [rows]=await connection.query({sql:'SELECT @@datadir AS directory',timeout:2000});
      if (fs.realpathSync(rows[0].directory)!==fs.realpathSync(data)) throw new Error('다른 데이터베이스 서버에는 연결하지 않습니다.');
      return connection;
    } catch(error) {connection.destroy();throw error;}
  }
  async prepare(pack, index) {
    if (!this.ready) throw new Error('MySQL 연결을 먼저 확인하세요.');
    // 이 데이터베이스는 앱이 직접 시작한 전용 서버 안에만 존재한다.
    // 테이블 생성은 Windows에서 특히 느리다. 구조가 같으면 테이블은 두고 행만 바꾼다.
    const schema=JSON.stringify(pack.tables), reuse=this.schema===schema;
    this.schema=null;
    if (!reuse) {
      await this.admin.query('DROP DATABASE IF EXISTS practice');
      await this.admin.query('CREATE DATABASE practice CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci');
      for (const table of pack.tables) {
        await this.admin.query(`CREATE TABLE practice.${quoted(table.name)} (${table.columns.map(c=>`${quoted(c.name)} ${c.type}`).join(', ')})`);
      }
    }
    await this.admin.query('START TRANSACTION');
    try {
      for (const table of pack.tables) {
        if (reuse) await this.admin.query(`DELETE FROM practice.${quoted(table.name)}`);
        const rows = scrambled(pack.datasets[index].rows[table.name],index);
        if (rows.length) await this.admin.query(`INSERT INTO practice.${quoted(table.name)} VALUES ?`,[rows]);
      }
      await this.admin.query('COMMIT');
    } catch(error) {
      try { await this.admin.query('ROLLBACK'); } catch {}
      throw error;
    }
    // 중간에 실패하면 값이 비어 있어 다음 준비 때 처음부터 다시 만든다.
    this.schema=schema;
  }
  async query(sql) {
    if (!this.ready) throw new Error('MySQL 연결이 끊겼습니다. 다시 연결해 주세요.');
    if (typeof sql !== 'string' || sql.length > 50000 || !sql.trim()) throw Object.assign(new Error('SQL을 1~50,000자 사이로 작성하세요.'),{answerError:true});
    const leading = sql.replace(/^(?:[\s(]|--[^\n]*(?:\n|$)|#[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/,'');
    // (SELECT ...) UNION (SELECT ...)도 조회문이다. 쓰기는 읽기 전용 계정과 트랜잭션이 막는다.
    if (!/^(SELECT|WITH)\b/i.test(leading)) throw Object.assign(new Error('조회용 SELECT 또는 WITH 쿼리만 실행할 수 있습니다.'),{answerError:true});
    const connection = mysql.createConnection({socketPath:this.socketPath,user:'learner',password:this.password,database:'practice',
      // Windows 파이프는 Unix 소켓과 달리 비밀번호의 RSA 교환이 필요하다.
      authPlugins:windows?{caching_sha2_password:mysql.authPlugins.caching_sha2_password({overrideIsSecure:false})}:undefined,
      multipleStatements:false,rowsAsArray:true,supportBigNumbers:true,bigNumberStrings:true,dateStrings:true,connectTimeout:2000});
    // 취소 직후 쿼리 응답보다 늦게 도착한 연결 종료 이벤트도 처리한다.
    connection.on('error',()=>{});
    const started = Date.now();
    try {
      await connection.promise().query('SET SESSION max_execution_time=3100');
      await connection.promise().query('SET SESSION cte_max_recursion_depth=1000');
      await connection.promise().query('START TRANSACTION READ ONLY');
      return await new Promise((resolve,reject)=>{
        let done = false, bytes = 0, fields = [], rows = [];
        const finish = (error) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (error) reject(error);
          else resolve({columns:fields.map(f=>f.name),numeric:fields.map(f=>[0,1,2,3,4,5,8,9,13,246].includes(f.columnType)),rows,elapsedMs:Date.now()-started});
        };
        const abort = async message => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          // 서버 제한을 힌트로 해제하거나 SLEEP을 호출해도 실제 연결을 강제로 종료한다.
          try { await this.admin.query(`KILL CONNECTION ${Number(connection.threadId)}`); } catch {}
          connection.destroy();
          reject(Object.assign(new Error(message),{answerError:true}));
        };
        const timer = setTimeout(()=>{void abort('실행 제한 시간 3초를 초과하여 중단했습니다.');},3000);
        const query = connection.query(sql);
        query.on('fields',value=>{fields=value;});
        query.on('result',row=>{
          if (done) return;
          bytes += Buffer.byteLength(JSON.stringify(row));
          if (rows.length >= 1000 || bytes > 2*1024*1024) { void abort('결과 제한(1000행 또는 2MB)을 초과했습니다.'); return; }
          rows.push(row);
        });
        // SQLSTATE가 있는 문장 오류만 오답이며 연결·프로토콜 오류는 제외한다.
        query.on('error',error=>finish(Object.assign(new Error(error.errno === 3024 || error.errno === 1317 ? '실행 제한 시간 3초를 초과하여 중단했습니다.' : `MySQL 오류: ${error.message}`),{answerError:Boolean(error.sqlState)&&!error.sqlState.startsWith('08')&&!error.fatal})));
        query.on('end',()=>finish());
      });
    } finally { connection.destroy(); }
  }
  stop() {
    if (this.stopping) return this.stopping;
    this.stopRequested=true;
    this.stopping=(async()=>{
    this.ready = false;
    const initializing=this.initializing;
    if (initializing && initializing.exitCode === null && initializing.signalCode === null) {
      await new Promise(resolve=>{
        const timer=setTimeout(()=>initializing.kill('SIGKILL'),5000);
        initializing.once('exit',()=>{clearTimeout(timer);resolve();});
        initializing.kill('SIGTERM');
      });
    }
    // 이 실행이 소유한 초기화 자식의 종료를 확인한 뒤에만 미완성 데이터를 지운다.
    if (initializing) fs.rmSync(path.join(this.directory,'mysql-initializing'),{recursive:true,force:true});
    if (this.initializing===initializing) this.initializing=null;
    // 연결 대기가 끝나기 전에 자식을 죽이면 Windows 감시 프로세스 뒤에 서버가 남는다.
    // 시작 오류의 정리와 서로 기다리지 않도록 원래 초기화 작업만 기다린다.
    if (this.initialization) await this.initialization.catch(()=>{});
    this.ready=false;
    let shutdown=false;
    if (this.admin) {
      try { await this.admin.query({sql:'SHUTDOWN',timeout:2000}); shutdown=true; } catch {}
      this.admin.destroy();
      this.admin=null;
    }
    const child = this.child;
    if (child && child.exitCode === null && child.signalCode === null) {
      await new Promise(resolve=>{
        const timer=setTimeout(()=>child.kill('SIGKILL'),5000);
        child.once('exit',()=>{clearTimeout(timer);resolve();});
        // Windows에서는 감시 프로세스를 먼저 죽이면 실제 서버가 종료 중인 채 남는다.
        if (!windows || !shutdown) child.kill('SIGTERM');
      });
    }
    this.child=null;
    if (this.socketDirectory && (!child || child.exitCode !== null || child.signalCode !== null)) {
      fs.rmSync(this.socketDirectory,{recursive:true,force:true});
      this.socketDirectory=null;
    }
    })().finally(()=>{this.stopping=null;});
    return this.stopping;
  }
}
module.exports = {Engine};
