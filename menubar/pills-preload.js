const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pills', {
  on: (fn) => ipcRenderer.on('pills', (_e, s) => fn(s)),
  size: (h) => ipcRenderer.invoke('pills-size', h),
  open: (id) => ipcRenderer.invoke('pills-open', id),
  reply: (m) => ipcRenderer.invoke('reply', m),
  openSession: (id) => ipcRenderer.invoke('open-session', id),
  hover: (on) => ipcRenderer.invoke('pills-hover', on),
  dismiss: (id) => ipcRenderer.invoke('pills-dismiss', id),
});
