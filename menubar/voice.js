// Voice: runs HuddleListen.app (on-device speech) and speaks answers aloud.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const APP = require('./paths').listenApp;

// Start listening. onEvent gets {t:'ready'|'level'|'partial'|'final'|'error', ...}. Returns {stop()}.
// opts.pcm(buf): also get the sound itself as it arrives (16-bit, 16 kHz), for the streaming way (pipe/live.js). With it,
// 'final' comes at once with the Mac's own text and { audio }: the caller uses that text if Gemini heard nothing, and
// removes the recording when done (drop()).
function listen(onEvent, opts = {}) {
  if (!fs.existsSync(APP)) { setTimeout(() => onEvent({ t: 'error', msg: 'Speech helper not built. Run menubar/listen/build.sh' }), 0); return { stop() {} }; }
  const out = path.join(os.tmpdir(), `huddle-listen-${Date.now()}.jsonl`);
  fs.writeFileSync(out, '');
  // `open` makes HuddleListen its own app, so macOS asks for mic + speech permission for it once.
  // hold mode (push-to-talk): never stop on a pause; the key release stops it.
  const extra = opts.hold ? ['--silence', '600'] : opts.silence ? ['--silence', String(opts.silence)] : []; // opts.silence: seconds of quiet that end it (hands-free: shorter than the helper's own 2.5)
  const audio = out.replace(/\.jsonl$/, '.caf');
  extra.push('--audio', audio);
  if (opts.hints?.length) { fs.writeFileSync(out + '.hints', opts.hints.join('\n')); extra.push('--hints', out + '.hints'); }
  const p = spawn('open', ['-n', '-g', '-W', APP, '--args', '--out', out, ...extra], { stdio: 'ignore' });
  const follow = opts.pcm ? require('../pipe/caf').follow(audio, opts.pcm) : null; // the recording grows as you speak: follow it
  let pos = 0, done = false, heard = '';
  const tick = setInterval(() => {
    let buf;
    try { buf = fs.readFileSync(out, 'utf8'); } catch { return; }
    const chunk = buf.slice(pos); const nl = chunk.lastIndexOf('\n');
    if (nl < 0) return;
    pos += nl + 1;
    for (const line of chunk.slice(0, nl).split('\n')) {
      let ev; try { ev = JSON.parse(line); } catch { continue; }
      if (done) break;
      if (ev.t === 'partial' && ev.text) heard = ev.text;
      if (ev.t === 'final' && !ev.text) ev.text = heard; // never drop words we already showed
      if (ev.t === 'final' || ev.t === 'error') { done = true; clearInterval(tick); follow?.stop(); setTimeout(() => { fs.rmSync(out, { force: true }); fs.rmSync(out + '.hints', { force: true }); }, 2000); }
      if (ev.t === 'final' && follow) { onEvent({ ...ev, audio, hints: opts.hints }); continue; } // Gemini is listening too: the caller drops the recording
      if (ev.t === 'final') fs.rmSync(audio, { force: true });
      onEvent(ev);
    }
  }, 60);
  p.on('exit', () => setTimeout(() => { if (!done) { done = true; clearInterval(tick); follow?.stop(); onEvent({ t: 'final', text: heard, ...(follow && { audio, hints: opts.hints }) }); } }, 400));
  return { stop: () => { try { fs.writeFileSync(out + '.stop', ''); setTimeout(() => fs.rmSync(out + '.stop', { force: true }), 3000); } catch {} } };
}


const strip = (s) => s.replace(/[.!?,]+$/, '').trim();

// Speak an answer: Gemini Live's voice (the same key that hears you). No other service, and never the Mac's built-in voice.
let aborter = null;
// A player for sound that arrives in pieces (main.js gives one: a hidden window): { start(id), chunk(id, bytes), end(id, done), stop() }.
// With it the answer starts playing as soon as its first piece arrives, instead of after the whole file is fetched.
let player = null, said = 0, onFirst = null;
const usePlayer = (p) => { player = p; };
const first = (t0, how) => { try { onFirst && onFirst({ ms: Date.now() - t0, how }); } catch {} }; // how long until you hear something
const RATE = 24000;
// Gemini Live is Huddle's voice when a Gemini key is saved (the same service that hears you): one service, one key.
// → true when it spoke (or was cut off); false when Gemini could not say it (no key, offline, out of quota): then the
// Mac's own voice says it. Huddle is never left silent, and needs no second service.
let gem = require('../pipe/live');
// Cutting in: while Gemini reads a line aloud it also hears the mic, so you can just start talking and it stops.
// main.js gives the hooks: start(feed) when a line starts playing (open the mic, hand its sound to feed), stop() when the
// line is over or cut off, cutIn() → false to ignore it, heard(words, line) with what you said.
let cutHooks = null, hearing = null; // hearing = the connection that is still listening to you after it stopped reading
const endCutIn = () => { if (hearing) { const h = hearing; hearing = null; h.stop(); } };
function gemini(short, ac, done, t0) {
  if (!(gem.can ? gem.can() : gem.key())) return Promise.resolve(false);
  return new Promise((resolve) => {
    const id = ++said; let started = false, odd = null, cut = false;
    const hooks = cutHooks, over = () => { if (hooks && started && !cut) hooks.stop(); };
    const h = gem.speak(short, {
      onAudio(b) {
        if (ac !== aborter) return;
        if (odd) { b = Buffer.concat([odd, b]); odd = null; }
        if (b.length % 2) { odd = b.subarray(b.length - 1); b = b.subarray(0, b.length - 1); }
        if (!b.length) return;
        if (!started) { started = true; player.start(id); first(t0, 'Gemini'); resolve(true); if (hooks) hooks.start((pcm) => h.hear(pcm)); }
        player.chunk(id, b);
      },
      onEnd(err) {
        if (ac !== aborter) return resolve(true);
        if (!started) { h.stop(); if (err) console.error('[voice]', err.message); return resolve(false); }
        player.end(id, () => setTimeout(() => { if (cut) return; h.stop(); over(); if (ac === aborter) aborter = null; ended(done); }, 0)); // a beat later: speech that is being replaced must not report done
      },
      ...(hooks && {
        onCutIn() { // you started talking over it: the sound stops at once, the connection stays to hear you out
          if (ac !== aborter || cut || hooks.cutIn() === false) return;
          cut = true; aborter = null; hearing = h; said++; try { player.stop(); } catch {}
          setTimeout(() => ended(done), 0);
        },
        onHeard(text, ms) { if (hearing === h) { hearing = null; hooks.heard(text, short, ms); } },
      }),
    });
    ac.signal.addEventListener('abort', () => { if (cut) return; h.stop(); over(); setTimeout(() => ended(done), 0); resolve(true); }); // cut off: it "ends", as a stopped file does
  });
}
let onEnd = null;
const ended = (f) => { if (onEnd !== f) return; onEnd = null; f && f(); }; // speech cut off by newer speech must not end the newer one
// No voice to be had (no key of your own, and Huddle's own is used up or cannot be reached): nothing is said. Huddle never
// falls back to the Mac's built-in voice. The app is told, so it can say on screen what to do.
let noVoice = () => {};
async function say(text, { max = 900, done = null } = {}) {
  stopSaying(); onEnd = done;
  const clean = text.replace(/\s*\(\d+\)(?=\s)/g, "").replace(/https?:\/\/\S+/g, 'link').replace(/[*_`#>|]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // keep the breaks so it pauses like a person: a line break ends a sentence, a blank line is a longer pause
    .replace(/^\s*(?:[-•]|\d+\.)\s+/gm, '').replace(/([^.!?:\n])\n/g, '$1.\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  const short = clean.length > max ? clean.slice(0, clean.lastIndexOf('.', max) + 1 || max) + ' Say more to hear the rest.' : clean;
  const t0 = Date.now(), ac = aborter = new AbortController();
  if (player && await gemini(short, ac, done, t0)) return;
  if (ac === aborter) { aborter = null; try { noVoice(); } catch {} ended(done); }
}
function stopSaying() { if (aborter) { aborter.abort(); aborter = null; } said++; try { player?.stop(); } catch {} }

const drop = (audio) => { if (audio) fs.rmSync(audio, { force: true }); };
module.exports = { listen, say, stopSaying, drop, usePlayer, RATE, cutIn: (hooks) => { cutHooks = hooks; }, endCutIn, onFirst: (fn) => { onFirst = fn; }, onNoVoice: (fn) => { noVoice = fn; }, liveIs: (l) => { gem = l; } /* tests */ };
