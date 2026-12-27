// With "followUp": "on" (off by default): after Huddle speaks, the mic opens by itself. Drives the real app with a made-up mic, speaker and brain.
// It never takes the keyboard: no box is focused, the ⌥ watcher and the browser are off (unlike decide-test.js / paste-test.js).
//
//   cd menubar && H=$(mktemp -d) && mkdir -p $H/Huddle && echo '{"optionKey":"off","chats":"off","onboarded":true,"followUp":"on"}' > $H/Huddle/menubar.json \
//     && HOME=$H HUDDLE_DEV=follow-test.js npx electron . --user-data-dir=$(mktemp -d)
const { app } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

module.exports = async ({ act, talk, voice, bubble, brainIs }) => {
  const HOME = os.homedir();
  if (fs.existsSync(path.join(HOME, 'Library', 'Keychains'))) { console.log('FAIL  run this with a throwaway HOME'); return app.exit(1); }
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  let fails = 0;
  const ok = (name, pass, extra) => { if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };
  const until = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(40); } return null; };
  const js = (code) => bubble.webContents.executeJavaScript(code);
  const hint = () => js(`document.getElementById('hint').textContent`), status = () => js(`document.getElementById('status').textContent`);

  // The speaker: remembers what was said; endSpeech() = it finished. The mic: each listen is kept, with how it was opened.
  const realSay = voice.say, realStop = voice.stopSaying;
  const said = []; let finish = null;
  voice.say = (t, { done } = {}) => { said.push(t); finish = done || null; }; voice.stopSaying = () => { const f = finish; finish = null; f && f(); }; // cut-off speech "ends" too, as the real one does
  const endSpeech = () => { const f = finish; finish = null; f && f(); };
  const mics = []; voice.listen = (cb, opts) => { const m = { cb, opts, stopped: false }; mics.push(m); return { stop() { m.stopped = true; setTimeout(() => cb({ t: 'final', text: m.heard || '' }), 20); } }; };
  voice.drop = () => {};
  const mic = () => mics[mics.length - 1], speak = (text) => { mic().heard = text; mic().cb({ t: 'partial', text }); mic().cb({ t: 'final', text }); };
  // The brain: answers from a list, and remembers what it was told.
  const heard = []; let plans = [];
  const plan = (o) => ({ action: 'chat', to: null, from: null, members: [], message: '', note: '', job: null, answer: null, confident: true, question: '', reply: '', tool: null, folder: null, opened: [], ms: 1, ...o });
  brainIs({ understand: async (text) => { heard.push(text); return plan(plans.shift() || { reply: 'ok' }); }, note() {}, busy: () => false, close() {} });

  await sleep(1500);
  try {
    // 0. the real player, with half a second of silence from a made-up Gemini: nothing is heard, the whole chain runs
    { const silence = { key: () => 'k', speak(text, { onAudio, onEnd }) { let dead = false; (async () => { for (let i = 0; i < 5 && !dead; i++) { await sleep(20); if (!dead) onAudio(Buffer.alloc(4800)); } if (!dead) onEnd(null); })(); return { stop() { dead = true; } }; } };
      voice.liveIs(silence); let ended = 0; const t0 = Date.now();
      realSay('Half a second of nothing.', { done: () => { ended = Date.now() - t0; } });
      ok('Huddle\'s voice is played by the hidden player as it arrives, until the sound is over', await until(() => ended, 4000) && ended > 450 && ended < 2500, { ended });
      let cut = 0; realSay('Cut off.', { done: () => cut++ }); await sleep(60); realStop();
      ok('cut off part way: it ends at once', await until(() => cut === 1, 1000), cut); }
    // 1. Huddle answers → the mic opens by itself → you talk → it answers again → you say nothing → it closes
    plans = [{ reply: 'Tempo is your payments research.' }, { reply: 'It wants a Monid account.' }];
    await act('what is tempo about?');
    ok('Huddle answers aloud; the mic is not open while it talks', said[0] === 'Tempo is your payments research.' && mics.length === 0, { said, mics: mics.length });
    endSpeech();
    ok('it stops talking: the mic opens by itself, no key', await until(() => mics.length === 1) && mic().opts.hold === false, mics.length);
    ok('the panel says so in plain words (your own wave says "listening": no word for it)', (await status()) === '' && (await hint()) === 'Just talk. Say nothing and it closes.' && bubble.isVisible(), { s: await status(), h: await hint() });
    speak('and what does it need?');
    ok('what you say next goes to Huddle, and it answers', await until(() => heard[1] === 'and what does it need?' && said[1] === 'It wants a Monid account.'), { heard, said });
    endSpeech();
    ok('…and the mic opens again', await until(() => mics.length === 2));
    const t0 = Date.now();
    ok('you say nothing: it closes by itself after about 5 seconds', await until(() => mic().stopped, 7000) && Date.now() - t0 > 4000 && Date.now() - t0 < 6500, Date.now() - t0);
    await sleep(400);
    ok('closing is quiet: nothing is worked out, nothing is said, no "didn\'t catch that"', heard.length === 2 && said.length === 2 && !/catch/i.test(await status()), { heard: heard.length, s: await status() });
    ok('and the panel goes away', await until(() => !bubble.isVisible(), 3000));

    // 2. Huddle asks you something → the mic opens for your answer
    plans = [{ action: 'ask', confident: false, question: 'Which tempo session, the research one or the setup one?' }, { reply: 'Got it.' }];
    await act('tell tempo yes');
    ok('Huddle asks which one, aloud', said[2] === 'Which tempo session, the research one or the setup one?' && mics.length === 2);
    endSpeech();
    ok('then listens for your answer with no key', await until(() => mics.length === 3));
    speak('the research one');
    ok('your answer goes to Huddle', await until(() => heard[3] === 'the research one'), heard);
    endSpeech(); await until(() => mics.length === 4); mic().cb({ t: 'final', text: '' }); await sleep(300);

    // 3. It only follows Huddle's own words
    const before = mics.length;
    plans = [{ action: 'cancel' }];
    await act('never mind that'); await sleep(900);
    ok('nothing spoken by Huddle: the mic stays closed', mics.length === before, mics.length - before);

    // 4. Speech that is cut off does not open the mic
    plans = [{ reply: 'A long answer about tempo that you cut off.' }];
    await act('what is tempo about again?');
    const talkingStill = () => finish !== null;
    await js(`window.bubble.cancel()`); // the × on the panel
    ok('you cancel while it talks: Huddle stops talking', await until(() => !talkingStill(), 1000));
    await sleep(900);
    ok('you close the panel while it talks: the mic stays closed', mics.length === before, mics.length - before);

    // 5. Holding ⌥ still works, and is not doubled
    plans = [{ reply: 'Another answer.' }, { reply: 'ok' }];
    await act('one more'); talk({ hold: true }); // you press ⌥ while it is still talking
    await sleep(900);
    ok('⌥ while it talks: one mic, opened by the key (it does not open a second one)', mics.length === before + 1 && mic().opts.hold === true, { n: mics.length - before, hold: mic().opts.hold });
    mic().cb({ t: 'final', text: '' }); await sleep(300);

    // 6. A summary Huddle wrote from your ChatGPT chats is read back first; nothing goes until you say yes
    mic().cb({ t: 'final', text: '' }); await sleep(300);
    const landing = { kind: 'session', id: 'no-such-session', name: 'landing page', state: 'asleep' };
    plans = [{ action: 'ask', to: landing, message: 'Many people share one AI room. Open: pricing.', chats: ['Researching Multiplayer', 'Group chats with AI'] }, { action: 'answer_pending', answer: { kind: 'no', text: 'no' } }];
    const n0 = said.length;
    await act('look at my ChatGPT chats about multiplayer AI and send the context to landing');
    const line = await js(`document.getElementById('text').textContent`);
    ok('it asks first, and says where the words came from and who they are for', (await status()) === 'Is this right?' && said[n0] === line && line === 'From 2 of your ChatGPT chats, for landing page: Many people share one AI room. Open: pricing.\n\nSend it?', { s: await status(), line });
    await sleep(2200);
    ok('no countdown: it is still waiting for your yes', (await status()) === 'Is this right?', await status());
    await act('no');
    ok('you say no: it is not sent', await until(async () => (await status()) === 'Okay, not started'), await status());
  } catch (err) { fails++; console.log('FAIL  crashed', err.stack); }
  console.log(fails ? `${fails} FAILED` : 'all passed');
  app.exit(fails ? 1 : 0);
};
