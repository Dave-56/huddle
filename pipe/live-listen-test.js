// node pipe/live-listen-test.js — Gemini as the open ear of a hands-free conversation (pipe/live.js listen), with a stand-in
// for the connection. Offline: no key, no network, no sound. The message order is the one real calls gave on 12-28
// (a clip of "Yes." and of a sentence fed in as the mic: ACTIVITY_START, the words, ACTIVITY_END; silence and noise: nothing).
process.env.GEMINI_API_KEY = 'test'; process.env.HUDDLE_NO_KEYCHAIN = '1'; // never the real key
const live = require('./live');
let fails = 0;
const ok = (name, pass, extra) => { if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function socket() { const s = { sent: [], closed: false, send(t) { s.sent.push(JSON.parse(t)); }, close() { s.closed = true; }, say(o) { s.onmessage(JSON.stringify(o)); } }; return s; }
const run = (more = {}) => { const s = socket(), ev = []; const h = live.listen({ dial: async () => s, onStart: () => ev.push('start'), onPartial: (t) => ev.push('partial ' + t), onHeard: (t) => ev.push('heard ' + t), onEnd: (w) => ev.push('end ' + w), ...more }); return { s, ev, h }; };
const sound = (s) => s.sent.filter(m => m.realtimeInput?.audio).length;
const start = { voiceActivity: { type: 'ACTIVITY_START' } }, stop = { voiceActivity: { type: 'ACTIVITY_END' } }, words = (text) => ({ serverContent: { inputTranscription: { text } } });

(async () => {
  // 1. a short answer
  let { s, ev, h } = run();
  h.feed(Buffer.alloc(3200)); h.feed(Buffer.alloc(3200)); await sleep(5); // the 2.5 s from before, handed over before it is ready
  ok('it asks for your words, lets Gemini say when you start and stop, and is told only to listen', !!s.sent[0].setup.inputAudioTranscription && !s.sent[0].setup.realtimeInputConfig && /only listen/.test(s.sent[0].setup.systemInstruction.parts[0].text), s.sent[0]);
  ok('nothing is sent before it is ready', sound(s) === 0);
  s.say({ setupComplete: {} });
  ok('ready: the sound that was waiting goes first, as 16 kHz', sound(s) === 2 && s.sent[1].realtimeInput.audio.mimeType === 'audio/pcm;rate=16000');
  h.feed(Buffer.alloc(3200));
  ok('then the mic as it comes', sound(s) === 3);
  s.say(start); s.say(words('Yes.')); s.say(stop);
  s.say({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'AAAA' } }] } } }); // what Gemini says back: never used
  ok('you start, your words show', ev.join() === 'start,partial Yes.', ev);
  await sleep(250);
  ok('you stop: "Yes." is handed over once, and the connection is closed', ev.join() === 'start,partial Yes.,heard Yes.' && s.closed, ev);
  h.feed(Buffer.alloc(3200)); s.say(start);
  ok('after that nothing more is sent or called', sound(s) === 3 && ev.length === 3);

  // 2. words in pieces, and a last piece just after it says you stopped
  ({ s, ev, h } = run()); await sleep(5); s.say({ setupComplete: {} });
  s.say(start); s.say(words('Wait, what about')); s.say(words(' the footer?')); s.say(stop); s.say(words(' Before launch.'));
  await sleep(250);
  ok('the pieces are joined, the late one too', ev[ev.length - 1] === 'heard Wait, what about the footer? Before launch.', ev);

  // 3. the mic got loud but nobody spoke
  ({ s, ev, h } = run({ quietMs: 80 })); await sleep(5); s.say({ setupComplete: {} }); h.feed(Buffer.alloc(3200));
  await sleep(150);
  ok('no speech in the set time: closed, "nothing said", and no words', ev.join() === 'end nothing said' && s.closed, ev);

  // 4. words with no start (Gemini writes something for a noise) are not yours
  ({ s, ev, h } = run({ quietMs: 80 })); await sleep(5); s.say({ setupComplete: {} }); s.say(words('(door)'));
  await sleep(150);
  ok('a transcript with no "you started" is not handed over', ev.join() === 'end nothing said', ev);

  // 5. you let go of the key mid-sentence: what there is, is handed over
  ({ s, ev, h } = run()); await sleep(5); s.say({ setupComplete: {} }); s.say(start); s.say(words('send it')); h.stop();
  ok('stop(): not at once (the last words get a moment)', ev.join() === 'start,partial send it');
  s.say(words(' now')); await sleep(500);
  ok('then all of it, once', ev.join() === 'start,partial send it,partial send it now,heard send it now' && s.closed, ev);

  // 6. cancel: closed, nothing is called
  ({ s, ev, h } = run()); await sleep(5); s.say({ setupComplete: {} }); s.say(start); h.cancel(); s.say(words('x')); s.say(stop); await sleep(250);
  ok('cancel(): closed, and nothing after it', ev.join() === 'start' && s.closed, ev);

  // 7. the connection drops
  ({ s, ev, h } = run()); await sleep(5); s.say({ setupComplete: {} }); s.onclose(1011, 'gone');
  ok('dropped before you spoke: it says why', ev.length === 1 && ev[0].startsWith('end closed 1011'), ev);
  ({ s, ev, h } = run()); await sleep(5); s.say({ setupComplete: {} }); s.say(start); s.say(words('half a')); s.onclose(1011, 'gone');
  ok('dropped while you spoke: what it had is handed over', ev[ev.length - 1] === 'heard half a', ev);

  // 8. no voice to be had
  delete process.env.GEMINI_API_KEY; live.forget(); live.cloudIs({ hope: () => false, take: async () => null, used() {} });
  ({ s, ev, h } = run()); await sleep(20);
  ok('no voice: it ends saying so, and connects to nothing', ev.join() === 'end no voice' && s.sent.length === 0, ev);
  console.log(fails ? `${fails} FAILED` : 'all passed'); process.exit(fails ? 1 : 0);
})();
