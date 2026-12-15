// 첫 실행 안내 창에는 목표·알림 설정과 테마 조회만 노출한다.
const {contextBridge,ipcRenderer} = require('electron');
const invoke = channel => argument => ipcRenderer.invoke(channel,argument);
contextBridge.exposeInMainWorld('onboarding',{
  state:invoke('onboarding:state'),themes:invoke('onboarding:themes'),
  finish:invoke('onboarding:finish'),testReminder:invoke('onboarding:testReminder'),close:invoke('onboarding:close')
});
