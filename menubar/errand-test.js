// An errand in the real app: you tell Huddle to have a session DO something, and Huddle follows it until the brain has seen
// that it is true. The session's answer is not read out: the brain is woken with it, and you hear what the brain saw.
// "On it" is followed into the session's later turn. No brain: the answer is read out as before. A plain question is as
// before. While woken the brain can only speak. A send that fails is said once.
// A made-up mic, speaker and brain, and a made-up `claude` and `gh` (scripts in the throwaway HOME), so no real session is
// messaged and nothing real is merged. It never takes the keyboard. About three minutes.
// Run it TWICE with the same HOME: the second run is Huddle after a restart (nothing said twice, nothing lost).
//
//   cd menubar && H=$(mktemp -d) && mkdir -p $H/Huddle && echo '{"optionKey":"off","chats":"off","onboarded":true}' > $H/Huddle/menubar.json \
//     && HOME=$H HUDDLE_DEV=errand-test.js npx electron . --user-data-dir=$(mktemp -d) \
//     && HOME=$H HUDDLE_DEV=errand-test.js npx electron . --user-data-dir=$(mktemp -d)
const { app } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

module.exports = async ({ act, voice, bubble, win, mailbox, brainIs }) => {
  const HOME = os.homedir();
  if (fs.existsSync(path.join(HOME, 'Library', 'Keychains'))) { console.log('FAIL  run this with a throwaway HOME'); return app.exit(1); }
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  let fails = 0;
  const ok = (name, pass, extra) => { if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };
  const until = async (fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(100); } return null; };
  const status = () => bubble.webContents.executeJavaScript(`document.getElementById('status').textContent`);
  const marker = path.join(HOME, 'errand-test-restarted'), restarted = fs.existsSync(marker);

  // The made-up claude: what the session "says" depends on what it was sent. The made-up gh only writes down that it was called.
  const calls = path.join(HOME, 'claude-calls.log'), ghCalls = path.join(HOME, 'gh-calls.log');
  fs.mkdirSync(path.join(HOME, '.local', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(HOME, '.local', 'bin', 'claude'), `#!/bin/sh
echo CALL >> "${calls}"
say() { printf '{"type":"result","is_error":false,"result":"Say: %s\\\\n\\\\nThe full notes.","session_id":"x"}\\n' "$1"; }
case "$*" in
  *'break'*) echo "not signed in" >&2; exit 1;;
  *'Merge your pull request'*) say "Done, I merged it.";;
  *'Deploy it'*) say "I can not deploy: the tests fail.";;
  *'Clean up the branches'*) say "On it.";;
  *) say "Port 3000.";;
esac
`, { mode: 0o755 });
  fs.writeFileSync(path.join(HOME, '.local', 'bin', 'gh'), `#!/bin/sh\necho "$*" >> "${ghCalls}"\n`, { mode: 0o755 });
  const count = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).length; } catch { return 0; } };

  const said = [];
  voice.say = (t, { done } = {}) => { said.push(t); done && setTimeout(done, 30); }; voice.stopSaying = () => {};
  voice.listen = (cb) => ({ stop() { setTimeout(() => cb({ t: 'final', text: '' }), 20); } }); voice.drop = () => {};
  const plan = (o) => ({ action: 'chat', to: null, from: null, members: [], message: '', note: '', job: null, answer: null, confident: true, question: '', reply: '', tool: null, folder: null, opened: [], ms: 1, ...o });
  let plans = [], onWake = []; const woke = [], notes = [];
  brainIs({ understand: async () => plan(plans.shift() || { reply: 'ok' }), happened: async (lines, who, now, places, o) => { woke.push({ lines, o }); const f = onWake.shift(); return plan(typeof f === 'function' ? await f() : f || { action: 'none' }); }, note(l) { notes.push(l); }, busy: () => false, close() {} });
  const ME = { id: null, name: 'You (menu bar)', cwd: HOME };
  const billing = { kind: 'session', id: 'sess-billing', name: 'billing', state: 'asleep', cwd: HOME }, tidy = { kind: 'session', id: 'sess-tidy', name: 'tidy', state: 'asleep', cwd: HOME };
  const sentTo = (id, re) => mailbox.all().find(m => m.to.id === id && re.test(m.text));
  const times = (t) => said.filter(x => x === t).length;
  const view = 'gh pr view 26 --json state,mergedAt'; // the read a real brain runs; the made-up one only says it did

  try {
    await sleep(1200);
    if (restarted) { // ---- the second run: Huddle was restarted. What was already said stays said; what was not is not lost.
      onWake = [{ action: 'chat', reply: 'Merged: pull request 30 is in main.', outcome: 'done', ran: [view] }];
      ok('after a restart: an answer that came in while Huddle was closed still wakes the brain', await until(() => woke.length === 1) && /The user said: "tell billing to merge number thirty"/.test(woke[0].lines[0]) && /has answered: "Done, thirty is merged\."/.test(woke[0].lines[1]), woke);
      ok('…and you hear what it saw', await until(() => times('Merged: pull request 30 is in main.') === 1), said);
      ok('a line that was worked out but not yet said before the restart is said now', await until(() => times('Checked: the release is out.') === 1), said);
      await sleep(8000);
      ok('each of them once, and nothing that was said before the restart is said again', said.length === 2 && woke.length === 1, { said, woke: woke.length });
      ok('both are off the record: closed, nothing left to say', mailbox.all().filter(m => m.errand).every(m => m.errand.state !== 'open' && !m.errand.say), mailbox.all().filter(m => m.errand && (m.errand.state === 'open' || m.errand.say)).map(m => m.errand));
      console.log(fails ? `${fails} FAILED` : 'all passed'); return app.exit(fails ? 1 : 0);
    }

    // 1. a plain question to a session: exactly as before
    plans = [{ action: 'ask', to: billing, message: 'What port do you use?' }];
    await act('ask billing what port it uses');
    ok('a plain question: its answer is read out, as before', await until(() => times('billing says: Port 3000.') === 1), said);
    await sleep(6000);
    ok('…the brain is not woken, and the record is no errand', woke.length === 0 && !sentTo('sess-billing', /port/).errand && said.length === 1, { woke, said });

    // 2. an instruction: the session says "done", the brain checks, and you hear what it saw instead of the answer
    said.length = 0; plans = [{ action: 'ask', to: billing, message: 'Merge your pull request.', errand: true }];
    onWake = [async () => { await sleep(600); return { action: 'chat', reply: 'Merged: pull request 26 is in main.', outcome: 'done', ran: [view] }; }];
    await act('tell billing to merge its pull request');
    let m = sentTo('sess-billing', /Merge your/);
    ok('an instruction: the message goes out as usual, and its record remembers your words', m && m.text === 'Merge your pull request.' && m.errand?.state === 'open' && m.errand.said === 'tell billing to merge its pull request', m);
    ok('the session answers: nobody spoke, and the brain is woken with your words, what was sent and what it said', await until(() => woke.length === 1) && /^An errand you own\. The user said: "tell billing to merge its pull request"\. Huddle sent session "billing" this: "Merge your pull request\."$/.test(woke[0].lines[0]) && woke[0].lines[1] === '"billing" has answered: "Done, I merged it."' && /look for yourself/.test(woke[0].lines[2]), woke);
    ok('while the brain checks, nothing is said', said.length === 0, said);
    ok('you hear the checked line', await until(() => times('Merged: pull request 26 is in main.') === 1), said);
    ok('nothing popped open: the list stays closed, the wave has no card, box or button', !win.isVisible() && await bubble.webContents.executeJavaScript(`!document.querySelector('.opts, .keys, textarea, button, input')`));
    await sleep(7000); m = mailbox.get(m.id);
    ok('once, and the session\'s own answer is not read out as well', said.length === 1 && woke.length === 1, { said, woke: woke.length });
    ok('the errand is closed as done; the full answer is still on the record for the list', m.errand.state === 'done' && !m.errand.say && m.errand.told.join() === `answer:${m.id}` && /The full notes/.test(m.reply) && m.heard === true, m);

    // 3. the session says it can't: you hear not done, why, and what Huddle would do next; it stays under NEEDS YOU
    said.length = 0; plans = [{ action: 'ask', to: billing, message: 'Deploy it.', errand: true }];
    onWake = [{ action: 'chat', reply: 'It could not deploy: the tests fail. I can ask it to fix them if you say so.', outcome: '', opened: ['billing'] }];
    await act('have billing deploy');
    ok('"I can\'t": you hear that it is not done, why, and what would come next', await until(() => times('It could not deploy: the tests fail. I can ask it to fix them if you say so.') === 1) && /has answered: "I can not deploy: the tests fail\."/.test(woke[1].lines[1]), { said, woke: woke[1] });
    m = mailbox.get(sentTo('sess-billing', /Deploy/).id);
    ok('you were told, so it is not followed further; its row is one that needs you until you open it', m.errand.state === 'told' && m.heard === false && !m.seen, m);
    await sleep(6500);
    ok('…said once', said.length === 1 && woke.length === 2, said);

    // 4. "on it", then the real result in a later turn of the same session: followed, and reported once
    const file = path.join(HOME, '.claude', 'projects', '-tidy', 'sess-tidy.jsonl'), at = (ms) => new Date(Date.now() + ms).toISOString();
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.mkdirSync(path.join(HOME, 'repo'), { recursive: true });
    fs.writeFileSync(file, [{ type: 'agent-name', agentName: 'tidy' }, { type: 'user', cwd: path.join(HOME, 'repo'), timestamp: at(-600000), message: { role: 'user', content: 'look at the branches' } },
      { type: 'assistant', timestamp: at(-590000), message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'There are three old branches.' }] } }].map(j => JSON.stringify(j)).join('\n') + '\n');
    said.length = 0; plans = [{ action: 'ask', to: tidy, message: 'Clean up the branches.', errand: true }];
    onWake = [{ action: 'chat', reply: 'Tidy has started on it. Nothing is cleaned up yet.', outcome: 'working' }];
    await act('tell tidy to clean up the old branches');
    ok('"on it" is not done: you hear that it has started', await until(() => times('Tidy has started on it. Nothing is cleaned up yet.') === 1) && /has answered: "On it\."/.test(woke[2].lines[1]), said);
    m = sentTo('sess-tidy', /Clean up/);
    ok('…and the errand stays open', mailbox.get(m.id).errand.state === 'open' && mailbox.get(m.id).errand.told.length === 1, mailbox.get(m.id).errand);
    await sleep(7000);
    ok('nothing more until the session does something', said.length === 1 && woke.length === 3, said);
    onWake = [{ action: 'chat', reply: 'Cleaned up: the three old branches are gone.', outcome: 'done', opened: ['tidy'] }];
    fs.appendFileSync(file, JSON.stringify({ type: 'assistant', timestamp: at(0), message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'All three old branches are deleted.' }] } }) + '\n');
    ok('the session ends a later turn: the brain is woken again, with what it said then', await until(() => woke.length === 4) && woke[3].lines[1] === '"tidy" has since ended another turn. It said: "All three old branches are deleted."' && /The user said: "tell tidy to clean up the old branches"/.test(woke[3].lines[0]), woke[3]);
    ok('you hear the later result', await until(() => times('Cleaned up: the three old branches are gone.') === 1), said);
    await sleep(7000);
    ok('once; the errand is done and that turn is not raised again', said.length === 2 && woke.length === 4 && mailbox.get(m.id).errand.state === 'done' && mailbox.get(m.id).errand.told.length === 2, { said, woke: woke.length, e: mailbox.get(m.id).errand });
    fs.appendFileSync(file, JSON.stringify({ type: 'assistant', timestamp: at(0), message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Something else entirely.' }] } }) + '\n');
    await sleep(7000);
    ok('a closed errand is not followed: what the session does next is its own business', said.length === 2 && woke.length === 4, { said, woke: woke.length });

    // 5. no brain: the session's answer is read out, as before. Never silence.
    const again = async (w, text = 'Merge your pull request.') => { said.length = 0; onWake = [w]; const n = woke.length; plans = [{ action: 'ask', to: billing, message: text, errand: true }]; await act('tell billing to merge its pull request'); await until(() => woke.length > n && said.length > 0, 25000); await sleep(600); return mailbox.all().find(x => x.to.id === 'sess-billing'); };
    notes.length = 0; m = await again(() => { throw new Error('The brain stopped.'); });
    ok('the brain fails: the session\'s answer is read out as before, and the errand is not left hanging', said.join('|') === 'billing says: Done, I merged it.' && m.errand.state === 'told' && m.heard === true, { said, e: m.errand });
    ok('…and the brain is told nobody checked', notes.some(l => /"billing" answered the errand "tell billing to merge its pull request" and Huddle read its answer to the user\. Nobody checked/.test(l)), notes);
    process.env.HUDDLE_CHECK_MS = '300';
    m = await again(() => new Promise(() => {})); // never answers
    ok('the brain takes too long: the same, after the limit', said.join('|') === 'billing says: Done, I merged it.' && m.errand.state === 'told' && woke[woke.length - 1].o.timeout === 600, { said, e: m.errand });
    delete process.env.HUDDLE_CHECK_MS;
    m = await again({ action: 'chat', reply: 'Done.', outcome: 'done' }); // it looked at nothing
    ok('the brain says "done" without having looked: not believed, the session\'s answer is read out', said.join('|') === 'billing says: Done, I merged it.' && m.errand.state === 'told', said);
    m = await again({ action: 'none' });
    ok('the brain says nothing about an answer you have not heard: it is read out', said.join('|') === 'billing says: Done, I merged it.' && m.errand.state === 'told', said);

    // 6. woken, the brain can only speak: a message, a command or a new session it returns is dropped
    let mail = mailbox.all().length + 1, ran = count(calls) + 1; // + the one errand each `again` sends
    m = await again({ action: 'ask', to: billing, message: 'Try again, harder.', errand: true });
    await sleep(2500);
    ok('a message the woken brain returns is not sent', mailbox.all().length === mail && count(calls) === ran && !sentTo('sess-billing', /harder/) && said.join('|') === 'billing says: Done, I merged it.', { mail: mailbox.all().length - mail, calls: count(calls) - ran, said });
    mail++; ran++;
    m = await again({ action: 'run', hand: { id: 'H9', command: 'gh pr merge 26 --squash', dir: HOME, ask: 'Merge pull request 26 myself?' } });
    await sleep(2500);
    ok('a command the woken brain returns is not run and not asked about', count(ghCalls) === 0 && (await status()) !== 'Is this right?' && said.join('|') === 'billing says: Done, I merged it.' && mailbox.all().length === mail, { gh: count(ghCalls), s: await status(), said });
    plans = [{ action: 'answer_pending', answer: { kind: 'yes', text: 'yes' } }]; await act('yes'); await sleep(800);
    ok('…and a yes after it has nothing to run or send', count(ghCalls) === 0 && count(calls) === ran && mailbox.all().length === mail && (await status()) === 'Nothing to answer', { gh: count(ghCalls), s: await status() });
    mail++; ran++;
    m = await again({ action: 'new', message: 'fix it', errand: true });
    await sleep(2500);
    ok('nor is a session started', mailbox.all().length === mail && count(calls) === ran, { mail: mailbox.all().length - mail, calls: count(calls) - ran });

    // 7. a send that fails is said, once, in plain words
    said.length = 0; const w7 = woke.length;
    plans = [{ action: 'ask', to: billing, message: 'break the build on purpose', errand: true }];
    await act('tell billing to break the build');
    ok('a send that fails is said aloud, without the technical reason', await until(() => times('I could not get your message to billing.') === 1), said);
    ok('…and the brain is told', notes.some(l => /Huddle could not get the user's message "break the build on purpose" to "billing": claude exited 1/.test(l)), notes.slice(-2));
    await sleep(7000);
    m = sentTo('sess-billing', /break the build/);
    ok('once; its errand is dropped and the brain is not woken for it', said.length === 1 && woke.length === w7 && m.status === 'failed' && m.errand.state === 'dropped', { said, e: m.errand });
    said.length = 0;
    const f = mailbox.create({ from: ME, to: { id: 'sess-billing', name: 'billing', cwd: HOME }, text: 'one more thing' });
    mailbox.update(f.id, { status: 'failed', error: 'It is still working, so your message was not sent. Send it again when it has finished.' });
    ok('a reason that is a plain sentence is said with it', await until(() => said.length === 1, 8000) && said[0] === 'I could not get your message to billing. It is still working, so your message was not sent. Send it again when it has finished.', said);
    await sleep(4000);
    ok('…once', said.length === 1, said);
    ok('the list was never opened by Huddle', !win.isVisible());

    // 8. for the second run (Huddle restarted): an errand answered with nobody told, and a line worked out but not yet said
    const errands = require('../pipe/errands'), now = new Date().toISOString();
    const a = mailbox.create({ from: ME, to: { id: 'sess-billing', name: 'billing', cwd: HOME }, text: 'Merge number thirty.' });
    const b = mailbox.create({ from: ME, to: { id: 'sess-release', name: 'release', cwd: HOME }, text: 'Ship the release.' });
    mailbox.update(a.id, { status: 'answered', answeredAt: now, say: 'Done, thirty is merged.', reply: 'Done, thirty is merged.', errand: errands.start('tell billing to merge number thirty') });
    mailbox.update(b.id, { status: 'answered', answeredAt: now, say: 'Shipped.', reply: 'Shipped.', errand: errands.told(errands.start('have release ship it'), `answer:${b.id}`, 'done', 'Checked: the release is out.') });
    fs.writeFileSync(marker, '1');
  } catch (err) { fails++; console.log('FAIL  crashed', err.stack); }
  console.log(fails ? `${fails} FAILED` : 'all passed, now run it again with the same HOME (the restart)');
  app.exit(fails ? 1 : 0);
};
