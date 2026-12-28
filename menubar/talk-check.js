// Can Huddle hear YOU while it talks, on this Mac's speakers? A real-sound check, run by hand. It needs you.
//   cd menubar && npx electron talk-check.js --quiet     you say NOTHING for the whole run (about 45 s)
//   cd menubar && npx electron talk-check.js --talk      you COUNT OUT LOUD, "one, two, three…", from the moment you
//                                                        start it until it ends (about 45 s), at your normal voice
// THIS PLAYS SOUND AND OPENS THE REAL MIC. With neither word it only says what it would do.
// One Huddle line (Gemini's voice, about 7 s) plays four times, each with the mic set up another way. Each time the mic's
// sound goes to Gemini exactly as in a conversation (pipe/live.js listen), and Gemini is asked the one thing that matters:
// did someone start talking, and what did they say? --quiet must give "no" every time (Huddle does not hear itself);
// --talk must give "yes" with your numbers (Huddle hears you over itself). Nothing the mic picks up is kept on this Mac.
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const LINE = 'The landing page is done and the tests pass. Two things are left before launch: the footer links, and the pricing table on small screens.';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const db = (bufs) => { let s = 0, n = 0; for (const b of bufs) for (let i = 0; i + 1 < b.length; i += 2) { const v = b.readInt16LE(i) / 32768; s += v * v; n++; } return n && s ? 10 * Math.log10(s / n) : -100; };
const mode = process.argv.includes('--talk') ? 'talk' : process.argv.includes('--quiet') ? 'quiet' : null;
app.on('window-all-closed', () => {});

if (!mode) { console.log('This check plays one Huddle line four times from the speakers (about 45 s) and opens the real microphone.\n--quiet: say nothing.  --talk: count out loud from start to end.  Nothing the mic picks up is kept on this Mac; it goes to Gemini, as in a conversation.'); app.exit(0); }
else app.whenReady().then(async () => {
  if (app.dock) app.dock.hide();
  const live = require('../pipe/live');
  if (!live.can()) { console.log('STOPPED: no voice to be had. Nothing was played.'); return app.exit(2); }
  const parts = [];
  const err = await new Promise((r) => live.speak(LINE, { onAudio: (b) => parts.push(b), onEnd: (e) => r(e) }));
  let line = Buffer.concat(parts); if (line.length % 2) line = line.subarray(0, line.length - 1);
  if (err || line.length < 48000) { console.log(`STOPPED: Gemini did not say the line (${err ? err.message : 'too little sound'}). Nothing was played.`); return app.exit(2); }
  const secs = line.length / 48000;
  const win = new BrowserWindow({ show: false, width: 200, height: 100, skipTaskbar: true, focusable: false, webPreferences: { preload: path.join(__dirname, 'speaker-preload.js'), contextIsolation: true, autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false } });
  await win.loadFile(path.join(__dirname, 'speaker.html'));
  const ears = require('./ears')(win);
  let id = 0;
  const play = () => new Promise((r) => { const my = ++id; ipcMain.once('spoken', () => r()); win.webContents.send('sound', { t: 'start', id: my, rate: 24000 }); win.webContents.send('sound', { t: 'chunk', id: my, rate: 24000, data: line }); win.webContents.send('sound', { t: 'end', id: my }); });
  console.log(`${mode === 'talk' ? 'YOU COUNT OUT LOUD the whole time.' : 'YOU SAY NOTHING the whole time.'} The line is ${secs.toFixed(1)} s, played four times.`);
  const WAYS = [['played as a call, noise suppression on (how Huddle is now)', 'call', true], ['played as a call, noise suppression off', 'call', false], ['played straight out, noise suppression on', 'direct', true], ['played straight out, noise suppression off', 'direct', false]];
  let good = [];
  try {
    for (const [name, how, ns] of WAYS) {
      for (let i = 0; i < 40 && !ears.route(); i++) await sleep(100);
      ears.play(how); await sleep(200);
      if (ears.route()?.how !== how) { console.log(`${name}: could not be played this way`); continue; }
      let got = [], ear = null, startAt = 0, words = '', t0 = 0;
      const m = ears.open({ pcm: (b) => { got.push(b); ear && ear.feed(b); }, ns });
      await m.ready; await sleep(1200); const room = db(got); got = [];
      const done = new Promise((r) => { ear = live.listen({ quietMs: (secs + 3) * 1000, onStart: () => { startAt = Date.now() - t0; }, onPartial: (t) => { words = t; }, onHeard: (t) => { words = t; r(); }, onEnd: () => r() }); });
      await sleep(400); t0 = Date.now(); got = [];
      await play(); const during = db(got);
      await Promise.race([done, sleep(2500)]); ear.cancel(); m.close(); await sleep(400);
      const heard = startAt ? `YES, ${(startAt / 1000).toFixed(1)} s into the line: "${words.slice(0, 90)}"` : 'no';
      console.log(`${name}\n    mic: room ${room.toFixed(1)} dB, while Huddle spoke ${during.toFixed(1)} dB · Gemini heard someone talk: ${heard}`);
      if ((mode === 'talk') === !!startAt) good.push(name);
    }
    console.log(mode === 'talk' ? `\nHeard you over Huddle: ${good.length ? good.join(' | ') : 'in no way. FAIL'}` : `\nDid not take Huddle for you: ${good.length ? good.join(' | ') : 'in no way. FAIL'}`);
    console.log('A way is good only if it is in this list for BOTH --quiet and --talk.');
    app.exit(good.length ? 0 : 1);
  } catch (e) { console.log(`STOPPED: ${e.message}`); app.exit(2); }
});
