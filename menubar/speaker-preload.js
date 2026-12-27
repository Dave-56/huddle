const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('speaker', {
  on: (fn) => ipcRenderer.on('sound', (_e, ev) => fn(ev)),
  done: (id) => ipcRenderer.send('spoken', id),
});
