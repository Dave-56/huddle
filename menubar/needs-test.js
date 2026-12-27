// What needs you, with no card: an answer that ends on a choice is said aloud once with its question, nothing but the wave
// shows, and what you say next is its answer. Opening its row in the list does the same without the speech.
// Drives the real app with a made-up mic, speaker, brain and `claude`. It never takes the keyboard.
//
//   cd menubar && H=$(mktemp -d) && mkdir -p $H/Huddle && echo '{"optionKey":"off","chats":"off","onboarded":true}' > $H/Huddle/menubar.json \
//     && HOME=$H HUDDLE_DEV=needs-test.js npx electron . --user-data-dir=$(mktemp -d)
const { app, ipcMain } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

module.exports = async ({ act, voice, bubble, win, mailbox, brainIs, decision }) => {
  const HOME = os.homedir();
  if (fs.existsSync(path.join(HOME, 'Library', 'Keychains'))) { console.log('FAIL  run this with a throwaway HOME'); return app.exit(1); }
  fs.mkdirSync(path.join(HOME, '.local', 'bin'), { recursive: true }); fs.writeFileSync(path.join(HOME, '.local', 'bin', 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 }); // no real session is ever started
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  let fails = 0;
  const ok = (name, pass, extra) => { if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };
  const until = async (fn, ms = 6000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(50); } return null; };
  const said = []; let finish = null;
  voice.say = (t, { done } = {}) => { said.push(t); finish = done || null; }; voice.stopSaying = () => { const f = finish; finish = null; f && f(); };
  voice.listen = () => ({ stop() {} }); voice.drop = () => {};
  let plans = [];
  const plan = (o) => ({ action: 'chat', to: null, from: null, members: [], message: '', note: '', job: null, answer: null, confident: true, question: '', reply: '', tool: null, folder: null, opened: [], ms: 1, ...o });
  brainIs({ understand: async () => plan(plans.shift() || { reply: 'ok' }), note() {}, busy: () => false, close() {} });
  const ME = { id: null, name: 'You (menu bar)', cwd: HOME }, at = (min) => new Date(Date.now() - min * 60000).toISOString();
  const ask = (id, name, title) => { const m = mailbox.create({ from: ME, to: { id, name, cwd: HOME }, text: 'check the launch email' });
    mailbox.update(m.id, { status: 'answered', answeredAt: at(0), say: 'The subject says Friday, but the email says Thursday.', reply: 'The subject says Friday, but the email says Thursday.', decide: { title, choices: [{ label: 'Thursday' }, { label: 'Friday' }] } }); return m; };
  const sentTo = (id) => mailbox.all().filter(m => m.to.id === id && /The user's answer:/.test(m.text));
  const page = (code) => bubble.webContents.executeJavaScript(code);

  await sleep(1500);
  try {
    // 1. an answer to something you asked ends on a choice: said once, with the question; only the wave shows
    const m = ask('s-launch', 'launch plan', 'Which day is right?');
    ok('it is said aloud with its question', await until(() => said.some(t => /launch says: The subject says Friday/.test(t) && /Which day is right\?/.test(t))), said);
    ok('only the wave shows: no card, no choices, no box', bubble.isVisible() && await page(`!document.querySelector('.opts, .keys, textarea, button, input') && !document.getElementById('wave').hidden`));
    ok('the panel never takes the keyboard', !bubble.isFocusable() && !bubble.isFocused());
    ok('your next words answer it', decision()?.key === 'm:' + m.id);
    finish && finish(); await sleep(400);
    ok('it stopped talking: the mic stays closed, the wave goes', await until(() => !bubble.isVisible()));
    const n = said.length; await sleep(3500);
    ok('it is not said a second time', said.length === n, said.slice(n));
    plans = [{ action: 'answer_pending', answer: { kind: 'pick', text: 'Thursday', choice: 1 } }];
    await act('Thursday');
    ok('"Thursday" goes to that session as your answer', await until(() => sentTo('s-launch').length === 1 && /answer: Thursday/.test(sentTo('s-launch')[0].text)), sentTo('s-launch').map(x => x.text));
    ok('and the question is settled', !decision() && mailbox.get(m.id).decided === true);

    // 2. the list: open its row and it becomes what your words answer, with nothing said
    voice.say = (t, { done } = {}) => { said.push(t); done && setTimeout(done, 10); };
    const m2 = ask('s-price', 'pricing page', 'Twelve dollars, or ten?'); await sleep(2500); // said once, then left alone
    plans = [{ action: 'unclear' }]; await act('start something else entirely'); await sleep(300); // a new request, not an answer and not a question for Huddle
    ok('you said something else: it stays under NEEDS YOU, not yours to answer by accident', !decision());
    const focus = ipcMain._invokeHandlers?.get('focus'); // the handler the list's row view calls
    if (!focus) ok('(could not reach the list handler in this Electron: skipped)', true);
    else {
      const q = await focus({}, { id: 's-price', name: 'pricing page', reply: '' });
      ok('opening its row hands back its question and choices', q?.kind === 'answer' && q.title === 'Twelve dollars, or ten?' && q.choices.join() === 'Thursday,Friday', q);
      ok('and makes it what your words answer', decision()?.key === 'm:' + m2.id);
      plans = [{ action: 'answer_pending', answer: { kind: 'correct', text: 'ten dollars' } }];
      await act('ten dollars');
      ok('your own words go to it as the answer', await until(() => sentTo('s-price').length === 1 && /answer: ten dollars/.test(sentTo('s-price')[0].text)), sentTo('s-price').map(x => x.text));
    }
    ok('the list was never opened by Huddle', !win.isVisible());
  } catch (err) { fails++; console.log('FAIL  crashed', err.stack); }
  console.log(fails ? `${fails} FAILED` : 'all passed'); app.exit(fails ? 1 : 0);
};
