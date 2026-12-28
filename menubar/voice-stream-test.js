// Huddle's voice: Gemini Live says each line and its sound plays as it arrives; when Gemini cannot, nothing
// is said and the app is told. A made-up Gemini, a made-up player and a made-up Mac voice: no sound, no network.   node menubar/voice-stream-test.js
const cp = require('node:child_process');
const mac = []; let macEnd = null;
cp.execFile = (cmd, args, cb) => { if (cmd === 'say') { mac.push(args[args.length - 1]); macEnd = cb; return { kill() { const f = macEnd; macEnd = null; f && f(); } }; } throw new Error('unexpected ' + cmd); };
const voice = require('./voice');
let n = 0, fails = 0;
const ok = (name, pass, extra) => { n++; if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const log = []; let pendingEnd = null;
const player = { start: () => log.push('start'), chunk: (id, b) => log.push('chunk ' + b.length), end: (id, done) => { log.push('end'); pendingEnd = done; }, stop: () => { log.push('stop'); const f = pendingEnd; pendingEnd = null; f && f(); } };
const gem = { on: true, lines: [], fail: null, cut: 0, pace: 20, key() { return this.on ? 'k' : null; },
  speak(text, { onAudio, onEnd }) { this.lines.push(text); let dead = false;
    (async () => { await sleep(this.pace); if (dead) return; if (this.fail) return onEnd(new Error(this.fail)); for (const b of [101, 99, 200]) { if (dead) return; onAudio(Buffer.alloc(b)); await sleep(this.pace); } if (!dead) onEnd(null); })();
    return { stop: () => { dead = true; this.cut++; } }; } };
voice.liveIs(gem); voice.usePlayer(player);
const firsts = []; voice.onFirst((o) => firsts.push(o));
const quiet = async (fn) => { const e = console.error; console.error = () => {}; try { await fn(); } finally { console.error = e; } };

(async () => {
  // 1. Gemini says it, and it starts on the first piece of sound
  let done = 0;
  voice.say('Tempo is your **payments** research.', { done: () => done++ }); await sleep(30);
  ok('the first piece plays while the rest is still on its way', log.join() === 'stop,start,chunk 100' && firsts.length === 1 && firsts[0].how === 'Gemini', { log, firsts });
  await sleep(100);
  ok('the line goes to Gemini tidied (no markdown), and to nothing else', gem.lines.join() === 'Tempo is your payments research.' && mac.length === 0, { lines: gem.lines, mac });
  ok('no half samples, and all 400 bytes are played', log.join() === 'stop,start,chunk 100,chunk 100,chunk 200,end', log);
  ok('"done" waits for the sound to finish playing', done === 0); pendingEnd(); pendingEnd = null; await sleep(5); ok('then it is done, once', done === 1);

  // 2. cut off while it talks (Esc, ⌥, ×)
  log.length = 0; done = 0; gem.cut = 0;
  voice.say('A long answer.', { done: () => done++ }); await sleep(30); voice.stopSaying(); await sleep(100);
  ok('cut off: Gemini is stopped, the player stops, nothing more is played', gem.cut === 1 && !log.slice(log.lastIndexOf('stop')).some(l => l.startsWith('chunk')) && log.filter(l => l.startsWith('chunk')).length < 3, { cut: gem.cut, log });
  ok('cut-off speech "ends" once', done === 1, done);

  // 3. new speech replaces old: the old one never reports done
  let a = 0, b = 0;
  voice.say('First.', { done: () => a++ }); await sleep(30); voice.say('Second.', { done: () => b++ }); await sleep(150); pendingEnd?.(); pendingEnd = null; await sleep(5);
  ok('new speech replaces the old: only the new one ends', a === 0 && b === 1, { a, b });

  a = 0; b = 0; voice.say('First.', { done: () => a++ }); await sleep(120); voice.say('Second.', { done: () => b++ }); await sleep(150); pendingEnd?.(); pendingEnd = null; await sleep(5);
  ok('…also when the old one had all its sound and was still playing', a === 0 && b === 1, { a, b });

  // 4. Gemini cannot say it: NOTHING is said. Never the Mac's own voice. The app is told, so it can say what to do.
  let told = 0; voice.onNoVoice(() => told++);
  for (const [why, set] of [['out of quota', () => { gem.fail = 'closed 1011 You exceeded your current quota'; }], ['no voice to be had (no key, and Huddle\'s own is used up)', () => { gem.fail = null; gem.on = false; }]]) {
    set(); mac.length = 0; log.length = 0; firsts.length = 0; done = 0; told = 0;
    await quiet(async () => { voice.say('Not said.', { done: () => done++ }); await sleep(70); });
    ok(`${why}: nothing is said, and the Mac's built-in voice is never used`, mac.length === 0 && !log.includes('start') && firsts.length === 0, { mac, log, firsts });
    ok('…the app is told once, and the speech ends so Huddle is not left waiting', told === 1 && done === 1, { told, done });
  }
  gem.on = true;

  // 5. no player (it could not start): the same
  voice.usePlayer(null); mac.length = 0; gem.lines.length = 0; told = 0;
  voice.say('No player.', {}); await sleep(30);
  ok('no sound player: nothing is said, the app is told, the Mac voice is not used', mac.length === 0 && told === 1 && gem.lines.length === 0, { mac, told });
  const src = require('node:fs').readFileSync(require.resolve('./voice'), 'utf8');
  ok('there is no other voice in the file: not ElevenLabs, not the Mac\'s `say`', !/elevenlabs|xi-api-key/i.test(src) && !/execFile\('say'/.test(src));

  console.log(fails ? `\n${fails} of ${n} FAILED` : `\n${n} checks passed`);
  process.exit(fails ? 1 : 0);
})();
