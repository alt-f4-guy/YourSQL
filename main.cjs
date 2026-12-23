// 앱 창, 네이티브 파일 대화상자, 로컬 엔진의 생명주기를 연결한다.
const {app,BrowserWindow,ipcMain,dialog,Menu,session,shell,Notification,powerMonitor,nativeTheme} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const {pathToFileURL} = require('node:url');
const {Engine} = require('./lib/engine.cjs');
const {PracticeService} = require('./lib/service.cjs');
const {readThemes,deleteTheme,seedThemes} = require('./lib/themes.cjs');
const {themeDirectories} = require('./lib/platform.cjs');
const {Updater}=require('./lib/updates.cjs');
const {createReminderRuntime}=require('./lib/reminder-runtime.cjs');
const {assertAvailable}=require('./lib/storage.cjs');
const appName='YourSQL';
app.setName(appName);
app.setPath('userData',path.join(app.getPath('appData'),'YourSQL')); 
if (process.env.SQL_PRACTICE_DATA_DIR) app.setPath('userData',path.resolve(process.env.SQL_PRACTICE_DATA_DIR));
let window,engine,service,themeWatcher,themeTimer,closing=false,stopped=false;
let reminderMode=process.argv.includes('--reminder-check'),reminderRuntime,normalStarting,exitTimer,createWindow;
const hidden=process.env.YOURSQL_TEST_HIDDEN==='1';
if((reminderMode||hidden)&&process.platform==='darwin')app.setActivationPolicy('accessory');
async function openToday(){
  await startNormal();
  if(!hidden){window.show();window.focus();}
  window.webContents.send('practice:reminderOpen');
}
function startNormal(){
  const wasReminder=reminderMode;reminderMode=false;clearTimeout(exitTimer);
  if(!hidden&&process.platform==='darwin')app.setActivationPolicy('regular');
  if(!normalStarting){if(wasReminder)reminderRuntime.reminders.reload(true);normalStarting=createWindow().then(()=>{void reminderRuntime.monitor();});}
  return normalStarting;
}
const page = path.join(__dirname,'ui/index.html');
const pageURL = pathToFileURL(page).href;
const onboardingPage=path.join(__dirname,'ui/onboarding.html');
const onboardingURL=pathToFileURL(onboardingPage).href;
// 검사용 데이터 폴더에서는 기존 화면 검사를 위해 첫 실행 안내를 건너뛴다. 안내 검사만 명시적으로 연다.
const onboardingAllowed=!process.env.SQL_PRACTICE_DATA_DIR||process.env.YOURSQL_TEST_ONBOARDING==='1';
let onboardingWindow;

const uninstallExit=process.argv.includes('--quit-for-uninstall');
if ((!uninstallExit&&require('./lib/uninstall-guard.cjs').isUninstalling(process.execPath))||!app.requestSingleInstanceLock({executable:process.execPath})||uninstallExit) app.quit();
else {
  app.on('second-instance',(_event,argv,_cwd,extra)=>{
    if(argv.includes('--quit-for-uninstall')){if(extra?.executable===process.execPath)app.quit();return;}
    void app.whenReady().then(async()=>{
      if(argv.includes('--reminder-check')){await reminderRuntime.check();return;}
      await startNormal();
      if(!hidden){window?.show();window?.focus();}
    });
  });
  app.on('activate',()=>{if(reminderRuntime)void startNormal();});
  createWindow=async function(){
    const directory=app.getPath('userData');
    const packagedThemes=app.isPackaged?themeDirectories(process.execPath,directory):null;
    const themeDirectory=process.env.SQL_PRACTICE_DATA_DIR ? path.join(directory,'theme') :
      packagedThemes?.active || path.join(__dirname,'theme');
    if(app.isPackaged) seedThemes(themeDirectory,[packagedThemes.legacy,process.resourcesPath]);
    else fs.mkdirSync(themeDirectory,{recursive:true});
    engine=new Engine(path.join(directory,'engine'));
    const {Learning,needsExecution}=require('./lib/learning.cjs');
    let learning,storageFailure;
    const loadStores=()=>{
      storageFailure=null;
      try{
        service=new PracticeService(path.join(__dirname,'content'),directory,engine);
        learning=new Learning(directory,undefined,service.store.logs());
      }catch(error){storageFailure={status:'blocked',issues:[{file:directory,code:error.code||'EREAD',message:error.message}]};}
    };
    const storageState=()=>{
      const stores=[storageFailure,service?.store.storage,learning?.storage,reminderRuntime.reminders.storage].filter(Boolean);
      return {status:stores.some(s=>s.status==='blocked')?'blocked':stores.some(s=>s.status==='recovered')?'recovered':'ok',
        issues:[...stores.flatMap(s=>s.issues),...(service?.store.logIssues||[]),...(service?.packIssues||[])],directory};
    };
    loadStores();
    const updater=new Updater(app,value=>{
      if (window && !window.isDestroyed()) window.webContents.send('practice:updateChanged',value);
    },url=>shell.openExternal(url));
    const starting=storageState().status==='blocked'?Promise.resolve():engine.start().catch(()=>{});
    session.defaultSession.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
    session.defaultSession.setPermissionCheckHandler(()=>false);
    const handle=(name,callback)=>ipcMain.handle(`practice:${name}`,async(event,arg)=>{
      if (event.sender !== window?.webContents || event.senderFrame?.url !== pageURL) throw new Error('허용되지 않은 요청입니다.');
      const safe=['storageState','retryStorage','openStorageFolder','themes','updateState','checkUpdates','openUpdatePage','openMySQLPage','reminderState'];
      if(!safe.includes(name))assertAvailable(storageState());
      try{return await callback(arg);}catch(error){
        // 사용자가 고른 파일·테마·외부 페이지의 오류는 학습 기록 손상이 아니다.
        const external=['exportLog','importPack','themes','deleteTheme','openThemeFolder','openStorageFolder','openUpdatePage','openMySQLPage'];
        if(!external.includes(name)&&['EACCES','ENOSPC','EPERM','EIO','EROFS','EINVALID'].includes(error.code)){
          storageFailure={status:'blocked',issues:[{file:error.path||directory,code:error.code,message:error.message}]};
          window.webContents.send('practice:storageChanged',storageState());
        }
        throw error;
      }
    });
    // 첫 실행 안내 창은 학습 목표·알림·테마 조회만 허용하는 별도 통로를 사용한다.
    const handleOnboarding=(name,callback)=>ipcMain.handle(`onboarding:${name}`,async(event,arg)=>{
      if(!onboardingWindow||event.sender!==onboardingWindow.webContents||event.senderFrame?.url!==onboardingURL)throw new Error('허용되지 않은 요청입니다.');
      return callback(arg);
    });
    let onboardingDone;
    handleOnboarding('state',()=>({...learning.onboardingState(),reminderEnabled:reminderRuntime.reminders.state().enabled,platform:process.platform}));
    handleOnboarding('themes',()=>readThemes(themeDirectory));
    handleOnboarding('finish',async value=>{
      assertAvailable(storageState());
      const result=learning.completeOnboarding(value?.dailyCycles);
      let reminder=reminderRuntime.reminders.state();
      if(typeof value?.reminder==='boolean'&&value.reminder!==reminder.enabled)reminder=await reminderRuntime.reminders.setEnabled(value.reminder);
      return {...result,reminder};
    });
    handleOnboarding('testReminder',()=>reminderRuntime.check({test:true}));
    handleOnboarding('close',()=>{onboardingDone?.();});
    // 안내가 끝나거나 창을 닫으면 해결한다. 첫 실행에서는 본 창이 열릴 때까지 숨긴 채 유지하여 앱이 종료되지 않게 한다.
    const showOnboarding=parent=>new Promise(resolve=>{
      const win=onboardingWindow=new BrowserWindow({width:760,height:660,resizable:false,maximizable:false,fullscreenable:false,title:`${appName} 시작하기`,backgroundColor:'#15141b',show:!hidden,parent,modal:Boolean(parent),
        webPreferences:{preload:path.join(__dirname,'onboarding-preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true}});
      win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
      win.webContents.on('will-navigate',event=>event.preventDefault());
      let done=false;
      const finish=()=>{
        if(done)return;done=true;onboardingDone=null;
        // 안내를 끝내지 않고 닫아도 다음 실행에서 다시 묻지 않는다. 기본 목표는 설정에서 바꿀 수 있다.
        try{if(learning?.needsOnboarding())learning.completeOnboarding();}catch{}
        if(!win.isDestroyed())win.hide();
        resolve(win);
      };
      onboardingDone=finish;
      win.on('close',event=>{if(!parent&&!done)event.preventDefault();finish();});
      win.on('closed',()=>{if(onboardingWindow===win)onboardingWindow=null;finish();});
      void win.loadFile(onboardingPage);
    });
    const releaseOnboarding=win=>{if(onboardingWindow===win)onboardingWindow=null;if(win&&!win.isDestroyed())win.destroy();};
    handle('openOnboarding',async()=>{
      if(onboardingWindow){onboardingWindow.focus();return;}
      releaseOnboarding(await showOnboarding(window));
      return learning.snapshot().settings;
    });
    handle('storageState',storageState);
    handle('openStorageFolder',async()=>{const error=await shell.openPath(directory);if(error)throw new Error(error);});
    handle('retryStorage',async()=>{
      if(service?.busy)throw new Error('현재 실행이 끝난 뒤 복구를 다시 시도해 주세요.');
      await reminderRuntime.reminders.exclusive(()=>reminderRuntime.reminders.reload(true));
      loadStores();
      if(storageState().status!=='blocked'&&!engine.ready)await engine.start().catch(()=>{});
      return storageState();
    });
    handle('bootstrap',()=>service.bootstrap());
    handle('updateState',()=>({...updater.state}));
    handle('checkUpdates',()=>updater.check());
    handle('openUpdatePage',()=>updater.open());
    // 화면에서 받은 주소를 열지 않고 공식 MySQL 서버 설치 페이지만 허용한다.
    handle('openMySQLPage',()=>shell.openExternal('https://dev.mysql.com/downloads/mysql/8.4.html'));
    handle('themes',deleted=>{
      // 이전 버전에서 숨긴 테마도 한 번만 실제 파일 삭제로 이관한다.
      if (Array.isArray(deleted) && deleted.length <= 1000 && deleted.every(id=>typeof id==='string')) {
        for (const theme of readThemes(themeDirectory).themes) {
          if (deleted.includes(theme.id) && readThemes(themeDirectory).themes.length > 1) deleteTheme(themeDirectory,theme.id);
        }
      }
      return readThemes(themeDirectory);
    });
    handle('deleteTheme',id=>deleteTheme(themeDirectory,id));
    handle('openThemeFolder',async()=>{
      const error=await shell.openPath(themeDirectory);
      if (error) throw new Error(error);
    });
    handle('saveDraft',value=>service.saveDraft(value));
    handle('run',value=>service.run(value));
    handle('submit',async value=>{const result=await service.submit(value);learning.queryResult(value.id,result,value.review);return result;});
    handle('learning',()=>learning.snapshot());
    handle('learningSettings',()=>learning.snapshot().settings);
    handle('reminderState',()=>reminderRuntime.reminders.state());
    handle('setReminderEnabled',value=>reminderRuntime.reminders.setEnabled(value));
    handle('testReminder',()=>reminderRuntime.check({test:true}));
    handle('setDailyGoal',value=>learning.setDailyGoal(value));
    handle('startExtra',()=>learning.startExtra());
    handle('blankAnswer',async value=>{
      const card=learning.card(value.id);
      return learning.answer(value,needsExecution(card,value.answer)?await service.checkBlank(card,value.answer.trim()):false);
    });
    handle('blankReveal',id=>learning.reveal(id));
    handle('learningAssist',id=>{service.entry(id);learning.assist(id);});
    handle('study',()=>service.store.study(new Date(),learning.studyDates()));
    handle('history',()=>service.store.logs());
    handle('solution',id=>{const p=service.entry(id).problem;learning.revealed(id);return {sql:p.solution,explanation:p.explanation};});
    handle('retryEngine',()=>service.exclusive(async()=>{
      try {await engine.start();} catch {}
      return engine.state();
    }));
    handle('exportLog',async id=>{
      const log=service.store.logs().find(item=>item.id===id);
      if (!log) throw new Error('오답 기록을 찾을 수 없습니다.');
      const result=await dialog.showSaveDialog(window,{title:'오답 기록 저장',defaultPath:`오답_${log.problemId}_${log.createdAt.slice(0,10)}.json`,filters:[{name:'JSON 기록',extensions:['json']}]});
      if (result.canceled) return {canceled:true};
      fs.writeFileSync(result.filePath,JSON.stringify(log,null,2),{mode:0o600});
      return {canceled:false,path:result.filePath};
    });
    handle('importPack',async()=>{
      const result=await dialog.showOpenDialog(window,{title:'문제 팩 추가',properties:['openFile'],filters:[{name:'SQL 연습장 문제 팩',extensions:['json']}]});
      if (result.canceled) return {canceled:true};
      return service.importPack(result.filePaths[0]);
    });
    ipcMain.on('practice:closeReady',event=>{
      if (event.sender === window?.webContents) {closing=true;window.close();}
    });
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      {label:appName,submenu:[{label:`${appName} 정보`,role:'about'},{type:'separator'},...(process.platform==='darwin'?[{label:'가리기',role:'hide'},{label:'다른 앱 가리기',role:'hideOthers'},{type:'separator'}]:[]),{label:'종료',role:'quit'}]},
      {label:'편집',submenu:[{label:'실행 취소',role:'undo'},{label:'다시 실행',role:'redo'},{type:'separator'},{label:'잘라내기',role:'cut'},{label:'복사',role:'copy'},{label:'붙여넣기',role:'paste'},{label:'모두 선택',role:'selectAll'}]},
      {label:'보기',submenu:[{label:'확대',role:'zoomIn'},{label:'축소',role:'zoomOut'},{label:'실제 크기',role:'resetZoom'},{label:'전체 화면',role:'togglefullscreen'}]}
    ]));
    const firstRun=onboardingAllowed&&storageState().status!=='blocked'&&learning?.needsOnboarding()?await showOnboarding():null;
    window=new BrowserWindow({width:1440,height:940,minWidth:1100,minHeight:750,title:appName,backgroundColor:'#15141b',show:process.env.YOURSQL_TEST_HIDDEN!=='1',
      webPreferences:{preload:path.join(__dirname,'preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true}});
    window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    window.webContents.on('will-navigate',event=>event.preventDefault());
    themeWatcher=fs.watch(themeDirectory,()=>{
      clearTimeout(themeTimer);
      themeTimer=setTimeout(()=>{
        if (window && !window.isDestroyed()) window.webContents.send('practice:themesChanged');
      },150);
    });
    themeWatcher.on('error',()=>{
      if (window && !window.isDestroyed()) window.webContents.send('practice:themesChanged');
    });
    // 중단된 화면은 초안 저장 응답을 보낼 수 없으므로 종료를 막지 않는다.
    let unavailable=false,lastCrash=0;
    window.webContents.on('render-process-gone',()=>{
      unavailable=true;
      const now=Date.now(),repeated=now-lastCrash<10000;lastCrash=now;
      if(!closing&&!repeated)setImmediate(()=>{if(!closing&&!window.isDestroyed())window.webContents.reload();});
    });
    window.webContents.on('did-finish-load',()=>{unavailable=false;});
    window.on('unresponsive',()=>{unavailable=true;});
    window.on('responsive',()=>{unavailable=false;});
    window.on('close',event=>{if(unavailable)closing=true;if (!closing) {event.preventDefault();window.webContents.send('practice:beforeClose');}});
    await window.loadFile(page);
    if(firstRun)releaseOnboarding(firstRun);
    const sendEngine=()=>{if(window&&!window.isDestroyed())window.webContents.send('practice:engineChanged',engine.state());};
    engine.onDisconnect=sendEngine;
    void starting.then(sendEngine);
  };
  // Windows는 실행 파일 아이콘이 하나뿐이라 실행 중인 창의 아이콘만 시스템 모드에 맞춘다.
  if(process.platform==='win32'){
    const setIcon=win=>win.setIcon(path.join(__dirname,'assets',nativeTheme.shouldUseDarkColors?'icon-dark.ico':'icon.ico'));
    app.on('browser-window-created',(_event,win)=>setIcon(win));
    nativeTheme.on('updated',()=>BrowserWindow.getAllWindows().forEach(setIcon));
  }
  app.whenReady().then(async()=>{
    reminderRuntime=createReminderRuntime({app,Notification,powerMonitor,shell,recover:!reminderMode,onOpen:()=>void openToday(),onChanged:value=>{if(window&&!window.isDestroyed())window.webContents.send('practice:reminderChanged',value);}});
    await reminderRuntime.start();
    if(reminderMode){
      const result=await reminderRuntime.check();
      if(reminderMode)exitTimer=setTimeout(()=>{if(reminderMode)app.quit();},result.requested?10000:0);
    }else await startNormal();
  }).catch(error=>{if(!reminderMode&&!hidden)dialog.showErrorBox('앱 시작 실패',error.message);else console.error(error);closing=true;app.quit();});
  app.on('window-all-closed',()=>{clearTimeout(themeTimer);themeWatcher?.close();app.quit();});
  app.on('before-quit',event=>{
    if (engine) {
      event.preventDefault();
      // 종료가 보류되면 감시와 엔진을 유지한다. 정리는 확정된 종료에만 실행한다.
      if (stopped) return;
      if (!closing && window && !window.isDestroyed()) {window.close();return;}
      stopped=true;
      clearTimeout(exitTimer);reminderRuntime?.dispose();
      engine.stop().finally(()=>app.exit(0));
    }else if(!stopped){
      stopped=true;clearTimeout(exitTimer);reminderRuntime?.dispose();
    }
  });
}
