// 같은 소스로 Mac과 Windows 배포본을 만들고 개인 기록은 제외한다.
const path = require('node:path');
const fs = require('node:fs');
async function main() {
  const {packager} = await import('@electron/packager');
  const root=path.resolve(__dirname,'..');
  const name='YourSQL';
  const version=require('../package.json').version;
  const target=process.argv[2]||'all';
  if (!['all','mac','windows'].includes(target)) throw new Error('빌드 대상은 all, mac, windows 중 하나여야 합니다.');
  const staging=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'sql-package-'));
  try {
    const paths=[];
    for (const [label,platform,arch,icon] of [['mac','darwin','arm64','icon.icns'],['windows','win32','x64','icon.ico']]) {
      if (target!=='all' && target!==label) continue;
      paths.push(...await packager({dir:root,out:staging,name,platform,arch,
      appBundleId:'local.yoursql.practice',appVersion:version,buildVersion:version,asar:{unpack:'**/*.node'},overwrite:true,
      // 인증서 없이 내부 코드부터 임시 서명한다. 실패한 앱은 배포하지 않는다.
      ...(platform==='darwin'?{osxSign:{identity:'-',identityValidation:false,preAutoEntitlements:false,preEmbedProvisioningProfile:false,continueOnError:false,optionsForFile:()=>({hardenedRuntime:false,timestamp:'none'})}}:{}),
      extraResource:['macos-light.json','macos-dark.json'].map(file=>path.join(root,'theme',file)),
      icon:path.join(root,'assets',icon),
      ignore:[/^\/AGENTS\.md$/,/^\/\.(impeccable|vscode|superpowers|agents|codex|worktrees)(\/|$)/,/^\/yoursql-(design-improvement-report|redesign-spec)\.md$/,/^\/[^/]+\.app(\/|$)/,/^\/(dist|artifacts|tests|scripts|docs|examples|theme)(\/|$)/,/^\/assets\/icon\.iconset/,/^\/\..*runtime/,/^\/\.yoursql-update-/,/^\/content\/(build-content\.cjs|extra-[a-z]+\.cjs|hints\.cjs|boundary-data\.cjs|mutants\.cjs|checks\.json)$/],
      extendInfo:{NSHumanReadableCopyright:'로컬 SQL 코딩 테스트 연습장'}}));
    }
    for (const output of paths) {
      const destinationDirectory=path.join(root,'dist',path.basename(output));
      fs.rmSync(destinationDirectory,{recursive:true,force:true});
      fs.mkdirSync(destinationDirectory,{recursive:true});
      for (const file of fs.readdirSync(output)) {
        const destination=path.join(destinationDirectory,file);
        fs.rmSync(destination,{recursive:true,force:true});
        fs.cpSync(path.join(output,file),destination,{recursive:true,verbatimSymlinks:true});
      }
      console.log('앱 생성:',destinationDirectory);
      if(path.basename(output)==='YourSQL-win32-x64'){require('./windows-zip.cjs').createWindowsZip(destinationDirectory,path.join(root,'dist/YourSQL-Windows-x64.zip'));console.log('Windows 전체 폴더 ZIP 검증 완료');}
    }
  } finally { fs.rmSync(staging,{recursive:true,force:true}); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
