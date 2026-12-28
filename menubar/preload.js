const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('huddle', {
  team: () => ipcRenderer.invoke('team'),
  activity: () => ipcRenderer.invoke('activity'),
  elsewhere: () => ipcRenderer.invoke('elsewhere'),
  turn: (id, last) => ipcRenderer.invoke('turn', id, last),
  openLink: (url) => ipcRenderer.invoke('open-link', url),
  seen: (id) => ipcRenderer.invoke('seen', id),
  focus: (m) => ipcRenderer.invoke('focus', m),
  unfocus: () => ipcRenderer.invoke('unfocus'),
  openSession: (id) => ipcRenderer.invoke('open-session', id),
  resetPosition: () => ipcRenderer.invoke('reset-position'),
  hide: () => ipcRenderer.invoke('hide'),
  setup: () => ipcRenderer.invoke('onboard-left'),
  voice: () => ipcRenderer.invoke('voice'),
  voiceKey: () => ipcRenderer.invoke('voice-key'),
  voiceGetKey: () => ipcRenderer.invoke('voice-get-key'),
  voiceUpgrade: () => ipcRenderer.invoke('voice-upgrade'),
  openSetup: () => ipcRenderer.invoke('onboard-open'),
  link: () => ipcRenderer.invoke('link'),
  linkRetry: () => ipcRenderer.invoke('link-retry'),
  on: (ch, fn) => ipcRenderer.on(ch, (_e, arg) => fn(arg)),
});
