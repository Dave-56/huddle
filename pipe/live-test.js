// node pipe/live-test.js — is streaming audio faster? A timing test, not part of the app.
//
// Today (the "pictures" way): you stop talking → the clip is transcribed → a fresh `claude` works out who it is for.
// The streaming way: one open connection to Gemini's Live API hears the audio AS you speak; the moment you let go it
// returns who the message is for (a function call), with no separate transcribe or understand step.
//
//   node pipe/live-test.js            stream 3 spoken requests to Gemini Live and time each (needs a key: `node pipe/key.js`)
//   node pipe/live-test.js --baseline time today's understanding step (`claude -p`) on the same 3 requests, as text
//   LIVE_MODEL=gemini-live-1          the Live model (default)
//
// No mic and no speaker: the requests are spoken into a FILE by the Mac's `say`, then sent at talking speed.
// Your real session names go to Gemini (that is what it picks from); nothing else from the sessions does.
// Protocol read from Google's docs on 2026-12-22 (Live API, raw WebSockets): setup → setupComplete → realtimeInput
// audio (16-bit PCM, 16 kHz, base64) between activityStart / activityEnd → toolCall.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const sessions = require('./sessions');

const MODEL = process.env.LIVE_MODEL || 'gemini-live-1';
const SAY = [
  (a) => `Ask ${a} what is left to do before we can ship.`,
  (a, b) => `Tell ${b} to stop for now, and send me a short summary of where it got to.`,
  () => 'Start a new session and find out who sells camera monitoring to grocery stores in the US.',
];
const ms = (t) => `${Math.round(performance.now() - t)} ms`;
const spoken = (name) => String(name).replace(/[^a-zA-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

function who() {
  const list = sessions.list().filter(s => s.name).slice(0, 15);
  if (list.length < 2) throw new Error('This test needs at least two named sessions on this Mac.');
  return list;
}

// The Mac's own voice into a file (never the speaker) → raw 16-bit, 16 kHz, mono samples.
function clip(text, dir, i) {
  const aiff = path.join(dir, `s${i}.aiff`), wav = path.join(dir, `s${i}.wav`);
  execFileSync('say', ['-o', aiff, text]);
  execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', aiff, wav]);
  const b = fs.readFileSync(wav), at = b.indexOf('data');
  return b.subarray(at + 8);
}

async function baseline() {
  const brain = require('./brain'), list = who(), people = list.map(s => ({ kind: 'session', ...s, said: '' }));
  console.log(`Today's understanding step (a fresh \`claude -p\` each time), ${list.length} sessions on the list\n`);
  for (const [i, make] of SAY.entries()) {
    const said = make(spoken(list[0].name), spoken(list[1].name)), t = performance.now();
    const p = await brain.understand(said, people, {}, []).catch(e => ({ action: 'FAILED: ' + e.message }));
    console.log(`${i + 1}. ${ms(t).padStart(8)}  "${said}"\n             → ${p.action}${p.to ? ' → ' + p.to.name : ''}`);
  }
  console.log('\nNot counted here: the re-transcribe before it ("Getting every word…") and the 1.6 s countdown after it.');
}

// The real path, end to end, minus the mic: the request is spoken into a recording file that GROWS at talking speed (the
// way the mic helper writes it), pipe/caf.js follows it, pipe/live.js streams it to Gemini and returns the plan.
function record(text, dir, i) { // → a function that writes the recording at talking speed and resolves when "you stop"
  const aiff = path.join(dir, `s${i}.aiff`), full = path.join(dir, `s${i}.full.caf`), file = path.join(dir, `s${i}.caf`);
  execFileSync('say', ['-o', aiff, text]);
  execFileSync('afconvert', ['-f', 'caff', '-d', 'LEF32@48000', '-c', '1', aiff, full]);
  const all = fs.readFileSync(full), STEP = 19200; // 100 ms of 48 kHz float sound
  return { file, secs: all.length / 192000, play: () => new Promise((resolve) => {
    let at = Math.min(all.length, 8192); fs.writeFileSync(file, all.subarray(0, at));
    const t = setInterval(() => { if (at >= all.length) { clearInterval(t); return resolve(); } fs.appendFileSync(file, all.subarray(at, at + STEP)); at += STEP; }, 100);
  }) };
}

async function streaming() {
  const live = require('./live'), caf = require('./caf'), projects = require('./projects');
  if (!live.key()) { console.log('No Gemini key. Save one with:  node pipe/key.js'); process.exit(2); }
  const list = who(), people = list.map(s => ({ kind: 'session', ...s, said: '' })), places = projects.list(sessions.list({ all: true })).slice(0, 40);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-live-')), a = spoken(list[0].name), b = spoken(list[1].name);
  const place = places.find(p => /^[a-z]+(-[a-z]+)?$/.test(p.name)) || places[0];
  const asks = [...SAY.map(f => f(a, b)),
    `Send ${a}'s latest answer to ${b} and ask it to check the numbers.`,
    place ? `Start a Codex session in ${spoken(place.name)} and tell me what the read me says.` : null,
    'Start a Claude session in the zebra project and add dark mode.'].filter(Boolean);
  console.log(`Gemini Live (${live.MODEL}), the app's real path: a growing recording → pipe/caf.js → pipe/live.js. Node ${process.versions.node}${process.versions.electron ? ' (Electron ' + process.versions.electron + ')' : ''}\n`);
  let fails = 0;
  for (const [i, said] of asks.entries()) {
    const rec = record(said, dir, i), notes = [];
    const s = live.start({ who: people, now: {}, projects: places, log: (m) => notes.push(m) });
    const f = caf.follow(rec.file, (pcm) => s.feed(pcm));
    await rec.play(); f.stop();
    const p = await s.stop();
    console.log(`${i + 1}. said (${rec.secs.toFixed(1)} s): "${said}"`);
    if (!p) { fails++; console.log(`   NO PLAN: ${notes.join('; ')}\n`); continue; }
    const more = [p.from && `from ${p.from.name}`, p.to && `to ${p.to.name}`, p.tool, p.folder && `in ${p.folder.name}`, p.note && `note "${p.note}"`, !p.confident && `asks: "${p.question}"`].filter(Boolean).join(', ');
    console.log(`   ${String(p.ms).padStart(5)} ms after you stop → ${p.action}${more ? ' (' + more + ')' : ''}: "${p.message}"`);
    console.log(`   heard: "${p.heard}"   [${notes.join('; ')}]\n`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  if (fails) process.exit(1);
}

(process.argv.includes('--baseline') ? baseline() : streaming()).catch(e => { console.error('FAILED:', e.message); process.exit(1); });
