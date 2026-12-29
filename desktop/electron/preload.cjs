const {contextBridge, ipcRenderer} = require('electron');

// No IPC object, filesystem access, or arbitrary channel names cross this seam.
const commands = new Set(['backend_health', 'workspace_ready', 'protected_audio_ready', 'open_vellum_window', 'open_conversation_window', 'set_overlay', 'skill_file', 'workspace_files', 'local_files', 'open_plugin_oauth', 'notify', 'login_item', 'pick_folder', 'open_folder', 'app_quit']);
contextBridge.exposeInMainWorld('VellumDesktop', Object.freeze({
  runtime: 'electron',
  backendURL: 'http://127.0.0.1:8000',
  files: Object.freeze({read(args){return ipcRenderer.invoke('vellum:desktop','workspace_files',args);}}),
  chrome: process.argv.includes('--vellum-workspace-chrome') ? Object.freeze({
    openMenu(menu,x,y) { return ipcRenderer.invoke('vellum:chrome',{kind:'menu',menu,x,y}); },
    zoom(mode){return ipcRenderer.invoke('vellum:chrome',{kind:'zoom',mode});},
    setCommands(enabled){return ipcRenderer.invoke('vellum:chrome',{kind:'commands',enabled});},
    subscribeCommands(callback){const listener=(_event,id)=>callback(id);ipcRenderer.on('vellum:app-command',listener);return()=>ipcRenderer.removeListener('vellum:app-command',listener);},
    setTheme(background,foreground) { return ipcRenderer.invoke('vellum:chrome',{kind:'theme',background,foreground}); },
  }) : null,
  browser: Object.freeze({
    mount(data) { return ipcRenderer.invoke('vellum:browser-mount', data); },
    navigate(data) { return ipcRenderer.invoke('vellum:browser-navigate', data); },
    subscribe(callback) {
      const handler=(_event,data)=>callback(data);
      ipcRenderer.on('vellum:browser-event',handler);
      return ()=>ipcRenderer.removeListener('vellum:browser-event',handler);
    },
  }),
  // Installed-app updates: state is {status:'unavailable'|'idle'|'ready'|'installing'|'failed', progress, available, error}.
  updates: Object.freeze({
    get() { return ipcRenderer.invoke('vellum:updates', 'get'); },
    install() { return ipcRenderer.invoke('vellum:updates', 'install'); },
    subscribe(callback) {
      const handler=(_event,state)=>callback(state);
      ipcRenderer.on('vellum:update-state',handler);
      return ()=>ipcRenderer.removeListener('vellum:update-state',handler);
    },
  }),
  // Native OS notifications (Windows toasts, bottom-right). A click brings Vellum
  // forward and hands the notification's target back to the page.
  notifications: Object.freeze({
    show(data) { return ipcRenderer.invoke('vellum:desktop', 'notify', data); },
    subscribe(callback) {
      const handler=(_event,target)=>callback(target);
      ipcRenderer.on('vellum:notification-click',handler);
      return ()=>ipcRenderer.removeListener('vellum:notification-click',handler);
    },
  }),
  invoke(command, args = {}) {
    if (!commands.has(command)) return Promise.reject(new Error('Unknown desktop command.'));
    return ipcRenderer.invoke('vellum:desktop', command, args);
  },
}));
