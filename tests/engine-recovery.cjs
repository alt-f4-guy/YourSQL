// 같은 데이터 폴더의 서버가 남아 있어도 중복 서버를 시작하지 않고 복구해야 한다.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {Engine}=require('../lib/engine.cjs');
const directory=fs.mkdtempSync(path.join(__dirname,'../.engine-recovery-runtime-'));
async function main(){
  const original=new Engine(directory),recovered=new Engine(directory);
  let recovering,timer;
  try{
    // mysqld가 아닌 실행 파일로 초기화를 실패시킨 뒤 같은 폴더에서 재연결한다.
    const configured=process.env.YOURSQL_MYSQLD;
    process.env.YOURSQL_MYSQLD=process.execPath;
    try{await assert.rejects(original.start());}
    finally{if(configured===undefined)delete process.env.YOURSQL_MYSQLD;else process.env.YOURSQL_MYSQLD=configured;}
    assert.equal(fs.existsSync(path.join(directory,'mysql-data')),false);
    await original.start();
    assert.deepEqual(fs.readdirSync(directory).filter(name=>name.startsWith('mysql-initializing')),[]);
    console.log('초기화 실패 뒤 재연결 확인');
    assert.deepEqual((await original.query("SELECT '연결 성공' AS value")).rows,[['연결 성공']]);
    recovering=recovered.start();
    await Promise.race([recovering,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('기존 서버 복구가 5초 안에 끝나지 않았습니다.')),5000);})]);
    assert.equal(recovered.ready,true);
    assert.deepEqual((await recovered.query("SELECT '연결 성공' AS value")).rows,[['연결 성공']]);
    assert.equal(recovered.socketPath,original.socketPath);
    console.log('남아 있는 전용 서버 재사용 및 쿼리 실행 확인');
    // 종료 직후 재시작해 Windows 감시 프로세스 뒤에 서버가 남지 않는지 확인한다.
    await original.stop();await recovered.stop();
    await original.start();
    assert.deepEqual((await original.query("SELECT '재시작 성공' AS value")).rows,[['재시작 성공']]);
    console.log('정상 종료 직후 서버 재시작 확인');
    await original.stop();
    const starting=original.start();
    await Promise.all([starting,original.stop()]);
    assert.equal(original.ready,false);
    assert.equal(original.admin,null);
    assert.equal(original.child,null);
    await original.start();
    assert.deepEqual((await original.query("SELECT '시작 중 종료 확인' AS value")).rows,[['시작 중 종료 확인']]);
    console.log('서버 시작 중 종료 및 재시작 확인');
  }finally{
    clearTimeout(timer);
    await original.stop();
    if(recovering)await recovering.catch(()=>{});
    await recovered.stop();
    fs.rmSync(directory,{recursive:true,force:true});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
