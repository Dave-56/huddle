// Voice: runs HuddleListen.app (on-device speech), works out who you mean, speaks answers aloud.
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sessions = require('../pipe/sessions');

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

// Turn what was said into an action.
// ctx.last = { id, name } of the session that answered most recently (within a few minutes), ctx.lastReply = its text.
function understand(said, ctx) {
  const text = said.trim();
  if (!text) return { kind: 'nothing' };
  // Only a short stand-alone "cancel" cancels; "stop showing the number…" is a real request.
  if (/^(cancel|never ?mind|stop|forget it)\b[\s.!,]*(that|it|this)?[\s.!]*$/i.test(text)) return { kind: 'cancel' };
  let m = text.match(/^(?:send|forward|share)\s+(?:that|this|it)\s+(?:to|with)\s+(.+)$/i);
  if (m && ctx.lastReply) {
    const r = sessions.resolve(strip(m[1]));
    const to = r.match || r.candidates[0];
    if (to) return { kind: 'send', to, message: `Forwarded from ${ctx.last.name}:\n\n${ctx.lastReply}` };
  }
  // "send agentphone's last answer to branch" / "tell agentphone to send its answer to the chatgpt chat"
  m = text.match(/^(?:hey\s+)?(?:send|forward|pass|share)\s+(?:the\s+)?(.+?)(?:'s|s'|s)?\s+(?:last\s+|latest\s+)?(?:answer|reply|response|message)\s+(?:over\s+)?(?:to|into|with)\s+(?:the\s+|my\s+)?(.+?)[.!?]*$/i)
    || text.match(/^(?:hey\s+)?(?:tell|ask)\s+(?:the\s+)?(.+?)\s+to\s+(?:send|forward|pass|share)\s+(?:its|their|his|her|the|that)?\s*(?:last\s+|latest\s+)?(?:answer|reply|response|message)?\s*(?:over\s+)?(?:to|into|with)\s+(?:the\s+|my\s+)?(.+?)[.!?]*$/i);
  if (m) return { kind: 'forward', from: strip(m[1]), to: strip(m[2]) };
  const body = text.replace(/^(?:hey\s+)?(?:ask|tell|message|check with|send to)\s+/i, '');
  const asked = body !== text;
  // "ask signals and agentphone to agree on X" / "ask farza, signals and layer whether …" → a group room.
  // Names = short pieces joined by "," / "and", ending where the question starts.
  const room = asked && /^((?:[\w.-]+(?:\s+[\w.-]+){0,3})(?:\s*,\s*[\w.-]+(?:\s+[\w.-]+){0,3})*\s*,?\s+and\s+(?:the\s+)?[\w.-]+(?:\s+[\w.-]+){0,3}?)(?:\s+sessions?)?\s*(?:[,:]\s*|\s+(?=(?:to|about|whether|if|what|how|why|who|which|when|should|do|does|did|is|are|can|could|would|will)\b))([\s\S]+)$/i.exec(body);
  if (room) {
    const names = room[1].split(/\s*,\s*|\s+and\s+/i).map(n => strip(n.replace(/^the\s+/i, '').replace(/\s+sessions?$/i, ''))).filter(Boolean);
    const message = room[2].replace(/^(?:to\s+|that\s+|whether\s+|if\s+)/i, '').trim();
    if (names.length >= 2 && names.length <= 5 && message) return { kind: 'room', names, message };
  }
  const words = body.replace(/^(?:the\s+)/i, '').split(/\s+/);
  for (let n = Math.min(5, words.length - 1); n >= 1; n--) {
    const name = strip(words.slice(0, n).join(' ').replace(/\s+session$/i, ''));
    const r = sessions.resolve(name);
    if (r.match) {
      let msg = words.slice(n).join(' ').replace(/^(?:session\s+)?(?:to\s+|that\s+|whether\s+|if\s+)?/i, '').trim();
      return { kind: 'send', to: r.match, message: msg || text };
    }
  }
  if (asked) {
    const r = sessions.resolve(strip(words.slice(0, 2).join(' ')));
    if (r.candidates.length) return { kind: 'choose', candidates: r.candidates.slice(0, 3), message: words.slice(1).join(' ') };
  }
  if (ctx.last) return { kind: 'send', to: ctx.last, message: text, reply: true };
  // No name: a new session. A short fragment with no name is almost always speech-to-text mishearing ("Aba for sure"),
  // so don't start a session for it. Saying "new session …" first always starts one.
  const forced = /^(?:start\s+)?(?:a\s+)?new session[,:]?\s+/i.exec(text);
  if (forced) return { kind: 'who', message: text.slice(forced[0].length) || text };
  if (text.split(/\s+/).length < 4) return { kind: 'unclear', heard: text };
  return { kind: 'who', message: text };
}

// Speak an answer: Gemini Live's voice (the same key that hears you), else the Mac's built-in voice. No other service.
let speaking = null, aborter = null;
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
        onHeard(text) { if (hearing === h) { hearing = null; hooks.heard(text, short); } },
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
function stopSaying() { if (aborter) { aborter.abort(); aborter = null; } if (speaking) { speaking.kill(); speaking = null; } said++; try { player?.stop(); } catch {} }

const drop = (audio) => { if (audio) fs.rmSync(audio, { force: true }); };
module.exports = { listen, understand, say, stopSaying, drop, usePlayer, RATE, cutIn: (hooks) => { cutHooks = hooks; }, endCutIn, onFirst: (fn) => { onFirst = fn; }, onNoVoice: (fn) => { noVoice = fn; }, liveIs: (l) => { gem = l; } /* tests */ };
