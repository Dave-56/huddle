// The mic, in the same hidden window that plays Huddle's voice (speaker.html), so Chromium's echo cancelling can take
// Huddle's own sound out of what the mic hears: you can talk over it on speakers and only you are heard.
//   const ears = require('./ears')(win)            win = the window showing speaker.html, with speaker-preload.js
//   const m = ears.open({ pcm(buf), closed(why) }) pcm: 16-bit, 16 kHz mono Buffers, 0.1 s each, until m.close()
//   await m.ready  → { echoCancellation, … }       rejects with the reason in plain words (no permission, no mic)
// One mic at a time: opening again closes the one before (its closed('replaced') is called).
// macOS asks for microphone access for the app itself, once ("Huddle", or "Electron" when run from source).
const { ipcMain, session, systemPreferences } = require('electron');

const WHY = { NotAllowedError: 'Huddle may not use the microphone. Allow it in System Settings → Privacy & Security → Microphone.', NotFoundError: 'No microphone was found.', NotReadableError: 'The microphone is in use or cannot be read.' };

module.exports = function ears(win, { ask = true } = {}) {
  let cur = null, route = null;
  const mine = (e) => !win.isDestroyed() && e.sender === win.webContents;
  const to = (ev) => { if (!win.isDestroyed()) win.webContents.send('sound', ev); };
  // The mic is for this window only. Everything else is answered as before (Electron says yes when nobody is asked).
  const ses = win.webContents.session || session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, cb) => cb(permission !== 'media' || wc === win.webContents));
  ses.setPermissionCheckHandler((wc, permission) => permission !== 'media' || (!!wc && wc === win.webContents));
  const onPcm = (e, buf) => { if (cur && mine(e)) cur.pcm(Buffer.from(buf.buffer || buf, buf.byteOffset || 0, buf.byteLength)); };
  const onState = (e, ev) => {
    if (ev.t === 'route') { if (mine(e)) route = ev; return; } // how the voice is played: 'call' (echo cancelling works best) or 'direct'
    const c = cur; if (!c || !mine(e)) return;
    if (ev.t === 'open') return c.ok(ev);
    cur = null;
    if (ev.t === 'error') c.no(new Error(WHY[ev.name] || `The microphone did not open: ${ev.msg}`));
    c.closed(ev.t === 'error' ? 'the mic did not open' : ev.why);
  };
  ipcMain.on('mic-pcm', onPcm); ipcMain.on('mic-state', onState);
  win.on('closed', () => { ipcMain.off('mic-pcm', onPcm); ipcMain.off('mic-state', onState); const c = cur; cur = null; c && c.closed('the window is gone'); });

  return {
    // clean: false = no echo cancelling (only to measure what it does: aec-check.js)
    open({ pcm = () => {}, closed = () => {}, clean = true, ns = true } = {}) { // ns: false = no noise suppression
      if (cur) { const was = cur; cur = null; was.closed('replaced'); }
      const c = cur = { pcm, closed };
      const ready = new Promise((ok, no) => { c.ok = ok; c.no = no; });
      ready.catch(() => {});
      (async () => {
        // macOS: the question is put by the system, once. Refused → said in words, never a silent dead mic.
        if (ask && process.platform === 'darwin' && systemPreferences.getMediaAccessStatus('microphone') !== 'granted' && !(await systemPreferences.askForMediaAccess('microphone'))) {
          if (cur === c) { cur = null; c.no(new Error(WHY.NotAllowedError)); c.closed('no permission'); }
          return;
        }
        if (cur === c) to({ t: 'mic', on: true, clean, ns });
      })();
      return { ready, close() { if (cur !== c) return; cur = null; to({ t: 'mic', on: false }); c.closed('closed'); } };
    },
    isOpen: () => !!cur,
    route: () => route,
    play(how) { to({ t: 'route', how }); }, // 'call' (through a connection to itself) | 'direct' (straight out)
  };
};
