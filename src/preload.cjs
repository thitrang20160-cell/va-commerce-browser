const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('browserUI', {
  subscribeDetached: callback => { const listener = (_event, state) => callback(state); ipcRenderer.on('detached-state', listener); return () => ipcRenderer.removeListener('detached-state', listener); },
  subscribeDeck: callback => { const listener = (_event, state) => callback(state); ipcRenderer.on('deck-state', listener); return () => ipcRenderer.removeListener('deck-state', listener); },
  subscribeMail: callback => { const listener = (_event, state) => callback(state); ipcRenderer.on('mail-state', listener); return () => ipcRenderer.removeListener('mail-state', listener); },
  command: async (name, args) => {
    const result = await ipcRenderer.invoke('browser-ui', name, args);
    // Structured errors cross contextBridge as data; Error custom properties are stripped.
    if (result?.__profile_error) return { __profile_error: true, code: result.code, cooldown_matches: result.cooldown_matches };
    if (result?.__deck_error) return { __deck_error: true, code: result.code };
    return result;
  },
  subscribeMonitor: callback => {const listener=(_event,state)=>callback(state);ipcRenderer.on('monitor-state',listener);return ()=>ipcRenderer.removeListener('monitor-state',listener);},
  subscribeUpdater: callback => {const listener=(_event,state)=>callback(state);ipcRenderer.on('updater-state',listener);return ()=>ipcRenderer.removeListener('updater-state',listener);},
  subscribe: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('browser-state', listener);
    return () => ipcRenderer.removeListener('browser-state', listener);
  },
  subscribeLayout: (callback) => {
    const listener = (_event, layout) => callback(layout);
    ipcRenderer.on('browser-layout', listener);
    return () => ipcRenderer.removeListener('browser-layout', listener);
  },
  subscribeShortcut: (callback) => {
    const listener = (_event, shortcut) => callback(shortcut);
    ipcRenderer.on('browser-shortcut', listener);
    return () => ipcRenderer.removeListener('browser-shortcut', listener);
  },
  subscribeDepProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('dep-progress', listener);
    return () => ipcRenderer.removeListener('dep-progress', listener);
  },
});
