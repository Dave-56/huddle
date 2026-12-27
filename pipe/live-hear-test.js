// Gemini as the ears only (live.hear): a made-up socket, no network, no key.   node pipe/live-hear-test.js
process.env.GEMINI_API_KEY = 'test-key';
const live = require('./live');
let n = 0, fails = 0;
const ok = (name, pass, extra) => { n++; if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// The stand-in for Google: script(msg, reply) decides what comes back for each message Huddle sends.
function fake(script) {
  const got = []; let closed = 0;
  const dial = async () => { const ws = { onmessage: null, onclose: null, send: (t) => { const m = JSON.parse(t); got.push(m); script(m, (o) => setTimeout(() => ws.onmessage?.(JSON.stringify(o)), 5)); }, close: () => { closed++; } }; return ws; };
  return { dial, got, closed: () => closed };
}
const pcm = Buffer.alloc(3200);
const names = ['tempo stablecoin chain', 'landing page', 'landing page', ''];

(async () => {
  // 1. the words come back as a function call, the socket closes, nothing but names went out
  let g = fake((m, reply) => { if (m.setup) reply({ setupComplete: {} }); if (m.realtimeInput?.activityEnd) { reply({ serverContent: { inputTranscription: { text: 'tell landing page yes' } } }); reply({ toolCall: { functionCalls: [{ id: '1', name: 'heard', args: { heard: 'Tell landing page yes.' } }] } }); } });
  let lv = live.hear({ names, dial: g.dial }); await sleep(20); lv.feed(pcm); lv.feed(pcm);
  let r = await lv.stop();
  const setup = g.got[0].setup, said = setup.systemInstruction.parts[0].text;
  ok('your words come back, as Gemini wrote them with the names in view', r && r.heard === 'Tell landing page yes.' && !r.plain && !r.action, r);
  ok('Gemini is given one small function and told not to answer', setup.tools[0].functionDeclarations.length === 1 && setup.tools[0].functionDeclarations[0].name === 'heard' && /Do not talk and do not answer/.test(said));
  ok('only the names of your sessions go to Google (once each), nothing about what they say or need', said.endsWith('tempo stablecoin chain\nlanding page') && !/about:|NEEDS YOU|last said/.test(said), said.slice(-120));
  ok('you decide when you are done: its own pause detection is off, and the sound goes between start and end', setup.realtimeInputConfig.automaticActivityDetection.disabled === true && !!g.got[1].realtimeInput.activityStart && g.got.filter(m => m.realtimeInput?.audio).length === 2 && !!g.got[g.got.length - 1].realtimeInput.activityEnd, g.got.map(m => Object.keys(m.realtimeInput || m)[0]));
  ok('the line is closed once the words are back', g.closed() === 1);

  // 2. no function call: its plain transcript is used
  g = fake((m, reply) => { if (m.setup) reply({ setupComplete: {} }); if (m.realtimeInput?.activityEnd) reply({ serverContent: { inputTranscription: { text: ' what is tempo about' } } }); });
  lv = live.hear({ names, dial: g.dial, timeout: 80 }); await sleep(20); lv.feed(pcm); r = await lv.stop();
  ok('no function call in time: its plain transcript is used instead', r && r.heard === 'what is tempo about' && r.plain === true, r);

  // 3. nothing at all: null, so Huddle uses the Mac's hearing
  g = fake((m, reply) => { if (m.setup) reply({ setupComplete: {} }); });
  lv = live.hear({ names, dial: g.dial, timeout: 60 }); await sleep(20); lv.feed(pcm); r = await lv.stop();
  ok('Gemini says nothing: null, and Huddle falls back to the usual hearing', r === null);
  lv = live.hear({ names, dial: async () => { throw new Error('offline'); } }); await sleep(10); lv.feed(pcm); r = await lv.stop();
  ok('no connection: null, never a throw', r === null);

  // 4. the old way (Gemini decides) is untouched when asked for
  g = fake((m, reply) => { if (m.setup) reply({ setupComplete: {} }); });
  lv = live.start({ who: [], dial: g.dial, timeout: 30 }); await sleep(20); lv.feed(pcm); await lv.stop();
  ok('the old step still gets the "plan" function when the brain is off', g.got[0].setup.tools[0].functionDeclarations[0].name === 'plan' && !g.got[0].setup.inputAudioTranscription);
  // 5. Gemini as the voice: one line in, its sound out, then the line is closed
  { const sound = (n) => ({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: Buffer.alloc(n).toString('base64') } }] } } });
    g = fake((m, reply) => { if (m.setup) reply({ setupComplete: {} }); if (m.clientContent) { reply(sound(100)); reply(sound(300)); reply({ serverContent: { turnComplete: true } }); } });
    let bytes = 0, ended = 'not yet';
    live.speak('Send it?', { dial: g.dial, onAudio: (b) => { bytes += b.length; }, onEnd: (e) => { ended = e; } }); await sleep(60);
    ok('the line is sent marked as text to read (between triple quotes), and Gemini is told to read it exactly and never answer it', g.got[1].clientContent.turns[0].parts[0].text === 'Read this line aloud exactly:\n"""Send it?"""' && g.got[1].clientContent.turnComplete === true && /exactly as written/.test(g.got[0].setup.systemInstruction.parts[0].text) && /never answer it/.test(g.got[0].setup.systemInstruction.parts[0].text), g.got[1]);
    ok('its sound is handed over as it arrives; when the line is said the connection is closed', bytes === 400 && ended === null && g.closed() === 1, { bytes, ended });
    // out of quota: closed before any sound
    const dead = { dial: async () => { const ws = { send() { setTimeout(() => ws.onclose?.(1011, 'You exceeded your current quota'), 5); }, close() {} }; return ws; } };
    let err = null; live.speak('x', { dial: dead.dial, onEnd: (e) => { err = e; } }); await sleep(40);
    ok('out of quota or refused: it says so, so another voice can take the line', err && /1011 You exceeded your current quota/.test(err.message), err && err.message);
    g = fake((m, reply) => { if (m.setup) reply({ setupComplete: {} }); });
    err = 'none'; live.speak('x', { dial: g.dial, timeout: 40, onEnd: (e) => { err = e; } }); await sleep(90);
    ok('no sound in time: an error, never a hang', err && /no sound in 40 ms/.test(err.message), err && err.message);
    g = fake((m, reply) => { if (m.setup) reply({ setupComplete: {} }); if (m.clientContent) { reply(sound(100)); setTimeout(() => reply(sound(100)), 30); } });
    let after = 0, called = 0; const h = live.speak('x', { dial: g.dial, onAudio: () => after++, onEnd: () => called++ }); await sleep(25); h.stop(); await sleep(60);
    ok('cut off: nothing more is handed over and nothing is called', after === 1 && called === 0, { after, called }); }
  console.log(fails ? `\n${fails} of ${n} FAILED` : `\n${n} checks passed`);
  process.exit(fails ? 1 : 0);
})();
