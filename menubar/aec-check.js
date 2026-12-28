// Does echo cancelling take Huddle's own voice out of the mic, on this Mac's speakers? A real-sound check, run by hand.
//   cd menubar && npx electron aec-check.js --play
// THIS PLAYS SOUND AND OPENS THE REAL MIC. Without --play it only says what it would do.
// What happens: macOS may ask once for microphone access (for "Electron", or for the terminal it was started from). One
// short Huddle line (Gemini's voice, about 4 s) plays six times from the speakers at the current volume, about 45 s in
// all: once with the mic raw, then with echo cancelling on and the line played three different ways, then two of those
// again with Chromium's older echo canceller. No window, the keyboard is not touched, nothing the mic picked up is kept:
// only how loud it heard the line is printed, each way. Stay quiet while it plays, or your voice is counted too.
//
// First run, 12-28, the app's own way of playing (Web Audio straight out) with all of getUserMedia's cleaning on:
// only 3.9 dB taken out. FAIL. So this now also tries the ways of playing that a call uses.
const { app, BrowserWindow } = require('electron');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const LINE = 'This is Huddle, checking that I do not hear my own voice.';
const f = (x) => `${x >= 0 ? ' ' : ''}${x.toFixed(1)} dB`;
const arg = (name) => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const older = process.argv.includes('--older'); // a second start of this same script, with Chromium's older echo canceller (in the page, not the sound service)
if (older) app.commandLine.appendSwitch('disable-features', 'ChromeWideEchoCancellation');
app.on('window-all-closed', () => {});

if (!process.argv.includes('--play')) {
  console.log(`This check plays one short Huddle line six times from the speakers (about 45 s) and opens the real microphone.\nmacOS may ask once for microphone access. Nothing the mic picks up is kept. Run it with --play when that is fine.`);
  app.exit(0);
} else app.whenReady().then(async () => {
  if (app.dock) app.dock.hide();
  let file = arg('line'), rawDuring = Number(arg('raw')), rawLate = Number(arg('rawlate'));
  try {
    if (!file) { // the line, from Gemini, fetched whole before anything plays
      const live = require('../pipe/live');
      if (!live.can()) { console.log('STOPPED: no voice to be had (no Gemini key saved, and Huddle\'s own voice cannot be used). Nothing was played.'); return app.exit(2); }
      const parts = [];
      const err = await new Promise((r) => live.speak(LINE, { onAudio: (b) => parts.push(b), onEnd: (e) => r(e) }));
      let line = Buffer.concat(parts); if (line.length % 2) line = line.subarray(0, line.length - 1);
      if (err || line.length < 24000) { console.log(`STOPPED: Gemini did not say the line (${err ? err.message : 'too little sound'}). Nothing was played.`); return app.exit(2); }
      console.log(`the line is ${(line.length / 48000).toFixed(1)} s long`);
      file = path.join(os.tmpdir(), `huddle-aec-line-${process.pid}.pcm`); fs.writeFileSync(file, line); // Huddle's line, not the mic; removed at the end
    }
    const b64 = fs.readFileSync(file).toString('base64');
    const win = new BrowserWindow({ show: false, width: 200, height: 100, skipTaskbar: true, focusable: false, webPreferences: { contextIsolation: true, autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false } });
    await win.loadFile('aec-check.html');
    const run = (route, ec) => win.webContents.executeJavaScript(`run(${JSON.stringify({ b64, route, ec })})`);
    const results = [];
    const show = (name, r) => { const cut = rawLate - r.late; results.push(cut); console.log(`${name.padEnd(46)} · room ${f(r.room)} · Huddle ${f(r.during)} (second half ${f(r.late)}) · taken out ${f(cut)}`); };
    if (!older) {
      const raw = await run('direct', false); rawDuring = raw.during; rawLate = raw.late;
      console.log(`${'mic raw, no echo cancelling'.padEnd(46)} · room ${f(raw.room)} · Huddle ${f(raw.during)} (second half ${f(raw.late)})`);
      if (raw.during - raw.room < 6) { console.log('NOT DECIDED: the raw mic hardly heard Huddle (headphones on, or the volume very low?). Run it again on speakers.'); fs.rmSync(file, { force: true }); return app.exit(1); }
      show('echo cancelling · played straight out (today)', await run('direct', true));
      show('echo cancelling · played by an audio element', await run('element', true));
      show('echo cancelling · played as a call\'s far side', await run('call', true));
      win.destroy();
      const kid = spawnSync(process.execPath, [__filename, '--play', '--older', `--line=${file}`, `--raw=${rawDuring}`, `--rawlate=${rawLate}`, `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-aec-'))}`], { encoding: 'utf8' });
      const lines = (kid.stdout || '').split('\n').filter(l => l.includes('taken out')); for (const l of lines) { console.log(l); results.push(Number(/taken out\s+(-?[\d.]+)/.exec(l)[1])); }
      if (lines.length < 2) console.log(`the older echo canceller could not be tried: ${(kid.stderr || '').trim().split('\n').pop() || 'no answer'}`);
      fs.rmSync(file, { force: true });
      const best = Math.max(...results);
      console.log(best >= 15 ? `PASS: one way takes out ${best.toFixed(1)} dB; with it the mic hardly hears Huddle.` : `FAIL: the most any way takes out is ${best.toFixed(1)} dB; the mic still hears Huddle.`);
      return app.exit(best >= 15 ? 0 : 1);
    }
    show('older canceller · played straight out', await run('direct', true));
    show('older canceller · played as a call\'s far side', await run('call', true));
    app.exit(0);
  } catch (e) { console.log(`STOPPED: ${e.message}`); if (!older && file) fs.rmSync(file, { force: true }); app.exit(2); }
});
