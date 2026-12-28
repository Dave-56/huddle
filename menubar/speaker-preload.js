const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('speaker', {
  on: (fn) => ipcRenderer.on('sound', (_e, ev) => fn(ev)),
  done: (id) => ipcRenderer.send('spoken', id),
  pcm: (buf) => ipcRenderer.send('mic-pcm', buf), // what the mic heard: 16-bit, 16 kHz mono
  mic: (ev) => ipcRenderer.send('mic-state', ev), // { t: 'open' | 'error' | 'closed' }
});
