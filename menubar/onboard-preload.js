const { contextBridge, ipcRenderer } = require('electron');

// The onboarding page's only way out: named calls to onboarding.js (main process). Nothing else is exposed.
const CALLS = ['boot', 'found', 'tools', 'step', 'answers', 'chats', 'connect', 'voice', 'allow', 'pane', 'suggest', 'run', 'run-state', 'run-reset', 'finish', 'close'];
contextBridge.exposeInMainWorld('onboard', {
  call: (name, arg) => (CALLS.includes(name) ? ipcRenderer.invoke('onboard-' + name, arg) : Promise.reject(new Error('unknown call ' + name))),
});
