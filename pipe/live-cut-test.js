// node pipe/live-cut-test.js — cutting in on Gemini's voice (pipe/live.js speak), with a stand-in for the connection.
// Offline: no key, no network, no sound. The message order is the one real calls gave on 12-24.
process.env.GEMINI_API_KEY = 'test';
const live = require('./live');
let fails = 0;
const ok = (name, pass, extra) => { if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const audio = (n = 480) => ({ serverContent: { modelTurn: { parts: [{ inlineData: { data: Buffer.alloc(n).toString('base64') } }] } } });
function socket() { const s = { sent: [], closed: false, send(t) { s.sent.push(JSON.parse(t)); }, close() { s.closed = true; }, say(o) { s.onmessage(JSON.stringify(o)); } }; return s; }
const run = (opts) => { const s = socket(), ev = []; const h = live.speak('Two things are left before launch.', { dial: async () => s, onAudio: (b) => ev.push('audio ' + b.length), onEnd: (e) => ev.push('end ' + (e ? e.message : 'ok')), ...opts(ev) }); return { s, ev, h }; };
const cutting = (ev) => ({ onCutIn: () => ev.push('cut'), onHeard: (t) => ev.push('heard ' + t) });

(async () => {
  // 1. you talk over it while it reads
  let { s, ev, h } = run(cutting); await sleep(5);
  ok('it asks Gemini for your words too', !!s.sent[0].setup.inputAudioTranscription && !s.sent[0].setup.realtimeInputConfig, s.sent[0]);
  s.say({ setupComplete: {} }); s.say(audio()); h.hear(Buffer.alloc(320));
  ok('the mic goes to the same connection', s.sent.some(m => m.realtimeInput?.audio?.mimeType === 'audio/pcm;rate=16000'));
  s.say({ voiceActivity: { type: 'ACTIVITY_START' } }); s.say({ serverContent: { interrupted: true } }); s.say({ serverContent: { turnComplete: true } });
  ok('you start talking: it is cut, once, and the line is not reported as said', ev.join() === 'audio 480,cut', ev);
  s.say({ serverContent: { inputTranscription: { text: 'Stop. Wait a second,' } } }); s.say({ serverContent: { inputTranscription: { text: ' what about the footer?' } } });
  s.say({ voiceActivity: { type: 'ACTIVITY_END' } }); s.say(audio()); // what Gemini says back to you
  await sleep(200);
  ok('you stop: your words are handed over, and its reply to you is never played', ev.join() === 'audio 480,cut,heard Stop. Wait a second, what about the footer?' && s.closed, ev);

  // 2. the whole line is read, and you talk while it is still PLAYING on this Mac
  ({ s, ev, h } = run(cutting)); await sleep(5);
  s.say({ setupComplete: {} }); s.say(audio()); s.say({ serverContent: { generationComplete: true } }); s.say({ serverContent: { turnComplete: true } });
  ok('all read: the line is said, the connection stays open to hear you', ev.join() === 'audio 480,end ok' && !s.closed, ev);
  s.say({ voiceActivity: { type: 'ACTIVITY_START' } }); s.say({ serverContent: { inputTranscription: { text: 'say that again' } } }); s.say({ voiceActivity: { type: 'ACTIVITY_END' } }); await sleep(200);
  ok('you talk while it plays: cut, then your words', ev.join() === 'audio 480,end ok,cut,heard say that again' && s.closed, ev);

  // 3. nobody talks: stop() closes it, nothing more is called
  ({ s, ev, h } = run(cutting)); await sleep(5);
  s.say({ setupComplete: {} }); s.say(audio()); s.say({ serverContent: { turnComplete: true } }); h.stop(); s.say({ voiceActivity: { type: 'ACTIVITY_START' } });
  ok('the sound is over: closed, and a late voice does nothing', ev.join() === 'audio 480,end ok' && s.closed, ev);

  // 4. a voice before any sound (the mic was already noisy) is not a cut-in
  ({ s, ev, h } = run(cutting)); await sleep(5);
  s.say({ setupComplete: {} }); s.say({ voiceActivity: { type: 'ACTIVITY_START' } }); s.say(audio());
  ok('nothing was playing yet: not a cut-in', ev.join() === 'audio 480', ev); h.stop();

  // 5. without cutting in it is as before: no transcript asked for, closed when the line is read
  ({ s, ev, h } = run(() => ({}))); await sleep(5);
  s.say({ setupComplete: {} }); s.say(audio()); s.say({ voiceActivity: { type: 'ACTIVITY_START' } }); s.say({ serverContent: { turnComplete: true } });
  ok('cutting in off: read to the end and closed', !s.sent[0].setup.inputAudioTranscription && ev.join() === 'audio 480,end ok' && s.closed, ev);

  // 6. was it Huddle's own voice?
  const LINE = 'The landing page is done and the tests pass. Two things are left before launch.';
  ok('the start of its own line is an echo', live.echo(LINE, 'The landing') && live.echo(LINE, 'the landing page is'));
  ok('your words are not', !live.echo(LINE, 'Stop.') && !live.echo(LINE, 'wait what about the footer') && !live.echo(LINE, 'the footer'));
  ok('nothing heard is not an echo', !live.echo(LINE, ''));
  const KROS = "It's for testing KrosAI: log in at cockpit dot krosai dot com, then do the identity check.";
  ok('its own line misheard is still an echo ("KrosAI" came back as "cross")', live.echo(KROS, 'cross') && live.echo(KROS, "it's for testing cross"));
  ok('your short words over that line are not', !live.echo(KROS, 'stop') && !live.echo(KROS, 'wait') && !live.echo(KROS, 'no') && !live.echo(KROS, 'okay thanks'));
  console.log(fails ? `${fails} FAILED` : 'all passed'); process.exit(fails ? 1 : 0);
})();
