// Cutting in: you start talking while Huddle speaks, it stops and listens, your words go to the brain. No key.
// Drives the real app with a made-up Gemini voice, mic and brain. It never takes the keyboard and makes no sound.
//
//   cd menubar && H=$(mktemp -d) && mkdir -p $H/Huddle && echo '{"optionKey":"off","chats":"off","onboarded":true}' > $H/Huddle/menubar.json \
//     && GEMINI_API_KEY=test HOME=$H HUDDLE_DEV=cutin-test.js npx electron . --user-data-dir=$(mktemp -d)
const { app } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

module.exports = async ({ act, talk, voice, bubble, brainIs }) => {
  const HOME = os.homedir();
  if (fs.existsSync(path.join(HOME, 'Library', 'Keychains'))) { console.log('FAIL  run this with a throwaway HOME'); return app.exit(1); }
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  let fails = 0;
  const ok = (name, pass, extra) => { if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };
  const until = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(40); } return null; };
  const hint = () => bubble.webContents.executeJavaScript(`document.getElementById('hint').textContent`);
  // Gemini's voice: each line is kept; it sends silence until told to finish. The mic: each one opened is kept.
  const lines = [];
  voice.liveIs({ key: () => 'k', speak(text, o) { const l = { text, o, stopped: false, got: 0, more: true }; lines.push(l);
    (async () => { while (l.more && !l.stopped) { o.onAudio(Buffer.alloc(4800)); await sleep(50); } if (!l.stopped && !l.cut) o.onEnd(null); })();
    return { stop() { l.stopped = true; }, hear(b) { l.got += b.length; } }; } });
  const line = () => lines[lines.length - 1];
  const mics = []; voice.listen = (cb, opts) => { const m = { cb, opts, stopped: false }; mics.push(m); return { stop() { m.stopped = true; setTimeout(() => cb({ t: 'final', text: '' }), 10); } }; };
  voice.drop = () => {};
  const heard = []; let plans = [];
  const plan = (o) => ({ action: 'chat', to: null, from: null, members: [], message: '', note: '', job: null, answer: null, confident: true, question: '', reply: '', tool: null, folder: null, opened: [], ms: 1, ...o });
  brainIs({ understand: async (text) => { heard.push(text); return plan(plans.shift() || { reply: 'Okay.' }); }, note() {}, busy: () => false, close() {} });
  const LONG = 'The landing page is done and the tests pass. Two things are left before launch.';

  await sleep(1500);
  try {
    // 1. Huddle speaks and nobody cuts in
    plans = [{ reply: LONG }]; await act('where are we');
    ok('Huddle speaks, and Gemini is asked to listen while it does', await until(() => lines.length === 1 && typeof line().o.onCutIn === 'function'));
    ok('the mic opens beside it, with no key', await until(() => mics.length === 1 && mics[0].opts.hold && typeof mics[0].opts.pcm === 'function'));
    mics[0].opts.pcm(Buffer.alloc(640));
    ok('the mic\'s sound goes to the connection that is reading', line().got === 640);
    line().more = false;
    ok('the line ends with nothing said: the mic closes, nothing is worked out', await until(() => mics[0].stopped && line().stopped, 5000) && heard.length === 1, { heard });

    // 2. you talk over it
    plans = [{ reply: LONG }, { reply: 'The footer is the second thing.' }]; await act('where are we');
    await until(() => lines.length === 2 && mics.length === 2);
    line().cut = true; line().o.onCutIn();
    ok('you start talking: the wave is yours', await until(async () => bubble.isVisible() && (await hint()) === 'Stop talking to send'));
    ok('the mic stays open, the connection stays to hear you out', !mics[1].stopped && !line().stopped);
    line().o.onHeard('Wait, what about the footer?');
    ok('you stop: your words go to the brain', await until(() => heard[heard.length - 1] === 'Wait, what about the footer?'), heard);
    ok('and the mic closes', mics[1].stopped);
    ok('Huddle answers that', await until(() => lines.length === 3 && line().text === 'The footer is the second thing.'), lines.map(l => l.text));

    // 3. ⌥ while it speaks: the key wins, one mic for you
    await until(() => mics.length === 3);
    talk(); await sleep(200);
    ok('⌥ while it talks: its mic closes, yours opens, the line stops', mics[2].stopped && mics.length === 4 && line().stopped, { n: mics.length });
    mics[3].cb({ t: 'final', text: '' }); await sleep(300);

    // 4. the mic hears Huddle itself (speakers): the "words" are the start of its own line
    const before = heard.length;
    plans = [{ reply: LONG }]; await act('where are we');
    await until(() => lines.length === 4 && mics.length === 5);
    line().cut = true; line().o.onCutIn(); line().o.onHeard('The landing page');
    ok('its own voice is not taken as yours: nothing goes to the brain', (await sleep(300), heard.length === before + 1), heard.slice(before));
    ok('it says the line again', await until(() => lines.length === 5 && line().text === LONG), lines.map(l => l.text));
    await sleep(400);
    ok('and stops listening while it talks, until restarted', mics.length === 5, { n: mics.length });
    line().more = false; await sleep(600);
  } catch (err) { fails++; console.log('FAIL  crashed', err.stack); }
  console.log(fails ? `${fails} FAILED` : 'all passed'); app.exit(fails ? 1 : 0);
};
