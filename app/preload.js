const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('huddle', {
  state: () => ipcRenderer.invoke('state'),
  thread: (root) => ipcRenderer.invoke('thread', root),
  attachment: (a) => ipcRenderer.invoke('attachment', a),
  pickFiles: () => ipcRenderer.invoke('pickFiles'),
  addBuddy: (b) => ipcRenderer.invoke('addBuddy', b),
  updateBuddy: (b) => ipcRenderer.invoke('updateBuddy', b),
  addProject: (p) => ipcRenderer.invoke('addProject', p),
  updateProject: (p) => ipcRenderer.invoke('updateProject', p),
  deleteProject: (id) => ipcRenderer.invoke('deleteProject', id),
  newChat: (c) => ipcRenderer.invoke('newChat', c),
  send: (m) => ipcRenderer.invoke('send', m),
  archive: (root) => ipcRenderer.invoke('archive', root),
  pathFor: (file) => webUtils.getPathForFile(file),
  on: (fn) => ipcRenderer.on('huddle', (_e, ev) => fn(ev)),
});
