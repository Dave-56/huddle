const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bubble', {
  on: (fn) => ipcRenderer.on('voice', (_e, ev) => fn(ev)),
  size: (h) => ipcRenderer.invoke('bubble-size', h),
  expand: () => ipcRenderer.invoke('bubble-expand'),
  cancel: () => ipcRenderer.invoke('voice-cancel'),
  drag: (phase) => ipcRenderer.send('bubble-drag', phase),
});
