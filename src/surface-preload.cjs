const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('vamoon', {
  submit(payload) {
    const encoded = JSON.stringify(payload, (_key, value) => {
      if (['undefined','function','symbol','bigint'].includes(typeof value) || (typeof value === 'number' && !Number.isFinite(value))) throw Error('SURFACE_INPUT_INVALID');
      return value;
    });
    if (typeof encoded !== 'string' || new TextEncoder().encode(encoded).byteLength > 65536) return Promise.reject(Error('SURFACE_INPUT_INVALID'));
    return ipcRenderer.invoke('surface-submit', encoded);
  },
  surfaceInfo: () => ipcRenderer.invoke('surface-info'),
  onUpdate(handler) {
    if (typeof handler !== 'function') throw Error('SURFACE_INPUT_INVALID');
    const listener = (_event, data) => handler(data);
    ipcRenderer.on('surface-update', listener);
    return () => ipcRenderer.removeListener('surface-update', listener);
  },
});
