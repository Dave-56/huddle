// Does echo cancelling take Huddle's own voice out of the mic, on this Mac's speakers? A real-sound check, run by hand.
//   cd menubar && npx electron aec-check.js --play
// THIS PLAYS SOUND AND OPENS THE REAL MIC. Without --play it only says what it would do.
// What happens: macOS may ask once for microphone access (for "Electron", or for the terminal it was started from). One
// short Huddle line (Gemini's voice) plays twice from the speakers at the current volume: first with the mic raw, then
// with echo cancelling on. About 15 s. No window, the keyboard is not touched, nothing that was recorded is kept: only the
// loudness of what the mic picked up is printed, both ways. Stay quiet while it plays, or your voice is counted too.
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const LINE = 'This is Huddle, checking that I do not hear my own voice. One, two, three, four, five.';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const db = (bufs) => { let s = 0, n = 0; for (const b of bufs) for (let i = 0; i + 1 < b.length; i += 2) { const v = b.readInt16LE(i) / 32768; s += v * v; n++; } return n && s ? 10 * Math.log10(s / n) : -100; };
const f = (x) => `${x.toFixed(1)} dB`;
app.on('window-all-closed', () => {});

if (!process.argv.includes('--play')) {
  console.log(`This check plays one Huddle line twice from the speakers (about 15 s) and opens the real microphone.\nmacOS may ask once for microphone access. Nothing recorded is kept. Run it with --play when that is fine.`);
  app.exit(0);
} else app.whenReady().then(async () => {
  if (app.dock) app.dock.hide();
  const live = require('../pipe/live');
  if (!live.can()) { console.log('STOPPED: no voice to be had (no Gemini key saved, and Huddle\'s own voice cannot be used). Nothing was played.'); return app.exit(2); }
  // 1. the line, from Gemini, fetched whole before anything plays
  const parts = [];
  const err = await new Promise((r) => live.speak(LINE, { onAudio: (b) => parts.push(b), onEnd: (e) => r(e) }));
  let line = Buffer.concat(parts); if (line.length % 2) line = line.subarray(0, line.length - 1);
  if (err || line.length < 24000) { console.log(`STOPPED: Gemini did not say the line (${err ? err.message : 'too little sound'}). Nothing was played.`); return app.exit(2); }
  const secs = line.length / 48000;
  console.log(`the line is ${secs.toFixed(1)} s long`);

  const win = new BrowserWindow({ show: false, width: 200, height: 100, skipTaskbar: true, focusable: false, webPreferences: { preload: path.join(__dirname, 'speaker-preload.js'), contextIsolation: true, autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false } });
  await win.loadFile('speaker.html');
  const ears = require('./ears')(win);
  let id = 0;
  const play = () => new Promise((r) => { const my = ++id; ipcMain.once('spoken', () => r()); win.webContents.send('sound', { t: 'start', id: my, rate: 24000 }); win.webContents.send('sound', { t: 'chunk', id: my, rate: 24000, data: line }); win.webContents.send('sound', { t: 'end', id: my }); });
  // One pass: open the mic, listen to the room for 1.5 s, play the line and listen to that.
  const pass = async (clean) => {
    let got = [];
    const m = ears.open({ pcm: (b) => got.push(b), clean });
    const s = await m.ready;
    await sleep(700); got = []; await sleep(1500); const room = db(got);
    got = []; await play(); const all = got.slice(), during = db(all), late = db(all.slice(Math.floor(all.length / 2))); // late = the second half, once the cancelling has settled
    m.close(); await sleep(300);
    return { s, room, during, late };
  };
  try {
    const raw = await pass(false);
    console.log(`mic raw            · room ${f(raw.room)} · while Huddle spoke ${f(raw.during)} (second half ${f(raw.late)})`);
    await sleep(500);
    const cl = await pass(true);
    console.log(`echo cancelling on · room ${f(cl.room)} · while Huddle spoke ${f(cl.during)} (second half ${f(cl.late)})   [echoCancellation=${cl.s.echoCancellation}]`);
    const heard = raw.during - raw.room, cut = raw.during - cl.during, cutLate = raw.late - cl.late;
    console.log(`Huddle's voice was ${f(heard)} above the room in the raw mic. Echo cancelling took out ${f(cut)} of it (${f(cutLate)} in the second half).`);
    if (heard < 6) console.log('NOT DECIDED: the raw mic hardly heard Huddle (headphones on, or the volume very low?). Run it again on speakers.');
    else console.log(cutLate >= 15 ? 'PASS: with echo cancelling on, the mic hardly hears Huddle.' : 'FAIL: the mic still hears Huddle with echo cancelling on.');
    app.exit(heard >= 6 && cutLate >= 15 ? 0 : 1);
  } catch (e) { console.log(`STOPPED: ${e.message}`); app.exit(2); }
});
