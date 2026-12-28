// The mic in the speaker window (ears.js + speaker.html), with Chromium's made-up microphone: no real mic is opened, macOS
// asks nothing, no sound is played and the keyboard is not touched.
//   cd menubar && npx electron ears-test.js --user-data-dir=$(mktemp -d)
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
app.commandLine.appendSwitch('use-fake-device-for-media-stream'); // a beep every second in place of the mic
app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
app.on('window-all-closed', () => {}); // the last check closes the window: the test still ends by itself
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (name, pass, extra) => { if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };
const loud = (bufs) => { let s = 0, n = 0; for (const b of bufs) for (let i = 0; i + 1 < b.length; i += 2) { const v = b.readInt16LE(i); s += v * v; n++; } return n ? Math.sqrt(s / n) : 0; };

app.whenReady().then(async () => {
  if (app.dock) app.dock.hide();
  const win = new BrowserWindow({ show: false, webPreferences: { preload: path.join(__dirname, 'speaker-preload.js'), contextIsolation: true, autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false } });
  await win.loadFile('speaker.html');
  const ears = require('./ears')(win, { ask: false }); // ask: false = macOS is not asked (there is no real mic here)
  try {
    // 1. it opens, with echo cancelling on, and sound arrives as 16-bit 16 kHz
    let got = [], ends = [];
    const t0 = Date.now(), m = ears.open({ pcm: (b) => got.push(b), closed: (why) => ends.push(why) });
    const s = await Promise.race([m.ready, sleep(5000).then(() => null)]);
    ok('the mic opens', !!s, s);
    ok('echo cancelling and noise suppression are on; gain control is off (it turns Huddle\'s leftover voice back up)', s && s.echoCancellation === true && s.noiseSuppression === true && s.autoGainControl === false, s);
    ok('the voice is played as a call\'s far side, the way echo cancelling works best', (await (async () => { for (let i = 0; i < 50 && !ears.route(); i++) await sleep(100); return ears.route(); })())?.how === 'call', ears.route());
    ok('it is 16 kHz', s && s.rate === 16000, s);
    const t1 = Date.now(); got = []; await sleep(2000);
    const bytes = got.reduce((a, b) => a + b.length, 0), rate = bytes / ((Date.now() - t1) / 1000);
    ok('sound arrives 0.1 s at a time (3200 bytes each)', got.length > 10 && got.every(b => Buffer.isBuffer(b) && b.length === 3200), { n: got.length, sizes: [...new Set(got.map(b => b.length))] });
    ok('at the speed of 16 kHz, 16-bit, one channel (32000 bytes a second)', rate > 27000 && rate < 37000, Math.round(rate));
    ok('and it is not silence (the made-up mic beeps)', loud(got) > 20, Math.round(loud(got)));
    ok('the mic counts as open', ears.isOpen() === true);

    // 2. closing stops it
    m.close(); await sleep(300); const n = got.length; await sleep(700);
    ok('closed: no more sound arrives, and it says so once', got.length === n && ends.join() === 'closed' && !ears.isOpen(), { more: got.length - n, ends });

    // 3. opened again while open: the first one is told, the second one gets the sound
    const a = [], b = [], endA = [];
    const ma = ears.open({ pcm: (x) => a.push(x), closed: (w) => endA.push(w) }); await ma.ready;
    const mb = ears.open({ pcm: (x) => b.push(x) }); await mb.ready; const na = a.length; await sleep(800);
    ok('a second open replaces the first: one mic at a time', endA.join() === 'replaced' && a.length === na && b.length > 3, { endA, a: a.length - na, b: b.length });
    ma.close(); await sleep(300); const nb = b.length; await sleep(500);
    ok('closing the old handle does not close the new mic', b.length > nb && ears.isOpen());

    // 4. echo cancelling can be switched off (only aec-check.js does: to measure what it takes out)
    const raw = await ears.open({ clean: false }).ready;
    ok('clean: false opens the raw mic', raw && raw.echoCancellation === false, raw);

    // 5. the speaker still plays in the same page while the mic is open (the page did not break)
    const done = new Promise((r) => require('electron').ipcMain.once('spoken', (_e, id) => r(id)));
    win.webContents.send('sound', { t: 'start', id: 7, rate: 24000 });
    win.webContents.send('sound', { t: 'chunk', id: 7, rate: 24000, data: Buffer.alloc(2400) }); // 0.05 s of silence
    win.webContents.send('sound', { t: 'end', id: 7 });
    ok('a line still plays to its end with the mic open', (await Promise.race([done, sleep(3000).then(() => null)])) === 7);

    // 6. the window dies: whoever holds the mic is told
    const gone = []; ears.open({ closed: (w) => gone.push(w) }); await sleep(300);
    win.destroy(); await sleep(200);
    ok('the window goes away: the mic says closed, with the reason', gone.join() === 'the window is gone', gone);
  } catch (e) { fails++; console.log('FAIL  crashed: ' + (e.stack || e)); }
  console.log(fails ? `\n${fails} failed` : '\nall passed');
  app.exit(fails ? 1 : 0);
});
