// A goal from "yes" to the last report, in the real app: the plan is read back, groups start one after the other, and Huddle
// wakes its brain by itself when a group's session stops or fails. A made-up mic, speaker and brain, and a made-up `claude`
// (a script in the throwaway HOME), so no real session is started. It never takes the keyboard. Takes about a minute.
//
//   cd menubar && H=$(mktemp -d) && mkdir -p $H/Huddle && echo '{"optionKey":"off","chats":"off","onboarded":true}' > $H/Huddle/menubar.json \
//     && HOME=$H HUDDLE_DEV=goal-test.js npx electron . --user-data-dir=$(mktemp -d)
const { app } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

module.exports = async ({ act, voice, bubble, mailbox, brainIs, goals }) => {
  const HOME = os.homedir();
  if (fs.existsSync(path.join(HOME, 'Library', 'Keychains'))) { console.log('FAIL  run this with a throwaway HOME'); return app.exit(1); }
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  let fails = 0;
  const ok = (name, pass, extra) => { if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };
  const until = async (fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(100); } return null; };
  const status = () => bubble.webContents.executeJavaScript(`document.getElementById('status').textContent`);

  // The made-up claude: a new session ends its turn after a second with a spoken line; the "Timer" group's run dies.
  const calls = path.join(HOME, 'claude-calls.log');
  fs.mkdirSync(path.join(HOME, '.local', 'bin'), { recursive: true }); fs.mkdirSync(path.join(HOME, '.claude', 'projects'), { recursive: true });
  fs.writeFileSync(path.join(HOME, '.local', 'bin', 'claude'), `#!/bin/sh
echo CALL >> "${calls}"
case "$*" in *'Your part is "Timer"'*) echo "not signed in" >&2; exit 1;; esac
sleep 1
n=$(grep -c CALL "${calls}")
printf '{"type":"result","is_error":false,"result":"Say: Everything in my part is closed.\\\\n\\\\nThe full notes.","session_id":"sess-%s"}\\n' "$n"
`, { mode: 0o755 });
  const started = () => { try { return fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean).length; } catch { return 0; } };

  const said = []; let finish = null;
  voice.say = (t, { done } = {}) => { said.push(t); finish = done || null; }; voice.stopSaying = () => { const f = finish; finish = null; f && f(); };
  const endSpeech = () => { const f = finish; finish = null; f && f(); };
  const mics = []; voice.listen = (cb, opts) => { const m = { cb, opts }; mics.push(m); return { stop() { setTimeout(() => cb({ t: 'final', text: '' }), 20); } }; };
  voice.drop = () => {};
  const plan = (o) => ({ action: 'chat', to: null, from: null, members: [], message: '', note: '', job: null, answer: null, confident: true, question: '', reply: '', tool: null, folder: null, opened: [], ms: 1, ...o });
  let plans = []; const woke = [], notes = []; let onWake = [];
  brainIs({ understand: async () => plan(plans.shift() || { reply: 'ok' }), happened: async (lines) => { woke.push(lines); const f = onWake.shift(); return plan(f ? await f(lines) : { action: 'none' }); }, note(l) { notes.push(l); }, busy: () => false, close() {} });

  try {
    await sleep(1200);
    const g = goals.plan({ goal: 'make sure these four items get closed', groups: [{ title: 'Easy fixes', items: ['fix the typo', 'rename the button'] }, { title: 'Timer', items: ['fix the timer'] }, { title: 'Pricing', items: ['add pricing'] }] });
    const now = () => goals.get(g.id), grp = (n) => now().groups[n - 1];

    // 1. the plan is read back; nothing starts before yes
    plans = [{ action: 'start_goal', goal: g }];
    await act('make sure these four items get closed');
    ok('the plan is read back and waits for a yes', (await status()) === 'Is this right?' && said[0] === '3 groups: Easy fixes, 2 items. Timer, 1 item. Pricing, 1 item. One session each, one after the other. Go?', { s: await status(), said });
    await sleep(2500);
    ok('nothing has started: no session, no mail, the goal is still a plan', started() === 0 && mailbox.all().length === 0 && now().state === 'planned');

    // 2. yes: the first group starts, the others wait their turn
    plans = [{ action: 'answer_pending', answer: { kind: 'yes', text: 'yes' } }];
    await act('yes');
    ok('yes: the goal is open and group 1 has a session working', await until(() => now().state === 'open' && grp(1).state === 'working' && started() === 1, 5000), now());
    const m1 = mailbox.get(grp(1).msg);
    ok('its task went out through the mailbox, marked as this goal\'s, with the goal and only its own items', m1 && m1.goal === g.id && m1.group === 1 && m1.to.name === 'Easy fixes' && /this goal: "make sure these four items get closed"/.test(m1.text) && /1\. fix the typo\n2\. rename the button/.test(m1.text) && !/timer/.test(m1.text), m1);
    ok('one at a time: groups 2 and 3 have not started', grp(2).state === 'not started' && grp(3).state === 'not started');
    ok('the brain is told the goal started', notes.some(l => new RegExp(`said yes to goal ${g.id}\\. Huddle started group 1 "Easy fixes"`).test(l)), notes);
    endSpeech();

    // 3. group 1's session ends its turn: Huddle notices by itself, wakes the brain, says its report, starts group 2
    onWake = [async () => { goals.setGroup(g.id, 1, { state: 'done' }, 'done'); return { action: 'chat', reply: 'The easy fixes are done. Two groups left.' }; },
      async () => { throw new Error('took too long'); }, async () => ({ action: 'none' })];
    const micsBefore = mics.length;
    ok('nobody spoke, and the brain is woken with what happened', await until(() => woke.length >= 1) && /group 1 "Easy fixes" \(session "Easy fixes"\) ended its turn\. It said: "Everything in my part is closed\."$/.test(woke[0][0]), woke);
    ok('its report is said aloud', await until(() => said.includes('The easy fixes are done. Two groups left.'), 5000), said);
    ok('the session\'s own answer is not read out as well', !said.some(t => /says:/.test(t)), said);
    ok('the record: group 1 done, with its session; that event will not be raised again', grp(1).state === 'done' && grp(1).session.id === 'sess-1' && grp(1).seen === `ended:${grp(1).msg}`, grp(1));
    ok('the next group started by itself', await until(() => started() >= 2 && grp(2).msg, 8000), now());
    endSpeech(); await sleep(800);
    ok('Huddle spoke first, so the mic does not open by itself', mics.length === micsBefore, mics.length - micsBefore);

    // 4. group 2's run dies, and the brain does not answer: the plain facts are said, and group 3 starts
    ok('a run that died is noticed: the group is "failed"', await until(() => grp(2).state === 'failed'), grp(2));
    ok('the brain gave no answer: Huddle says the plain facts itself', await until(() => said.some(t => /^"Timer" could not run: claude exited 1/.test(t)), 12000), said);
    endSpeech();
    ok('the group after it started', await until(() => started() === 3 && grp(3).state !== 'not started', 8000), now());

    // 5. group 3 ends; the brain returns "none". Its answer was kept from being read out, so the plain facts are said
    const n0 = said.length;
    ok('group 3 ends its turn and the brain is woken a third time', await until(() => woke.length === 3) && /group 3 "Pricing"/.test(woke[2][0]), woke);
    ok('the brain said nothing, but you have not heard this answer: Huddle says the plain facts, and the event is marked as told', await until(() => said.length === n0 + 1, 4000) && said[n0] === '"Pricing" ended its turn. It said: "Everything in my part is closed."' && grp(3).seen === `ended:${grp(3).msg}` && grp(3).state === 'stopped', { said: said.slice(n0), g3: grp(3) });
    endSpeech();

    // 6. you ask a goal's session something yourself: its answer is read to you as always, and the brain is told you heard it
    onWake = [async () => ({ action: 'none' })];
    const n1 = said.length, old = { kind: 'session', id: grp(3).session.id, name: 'Pricing', state: 'asleep', cwd: os.homedir() };
    plans = [{ action: 'ask', to: old, message: 'where does it stand?' }];
    await act('ask pricing where it stands');
    ok('your own question to a goal\'s session: its answer is read out to you directly', await until(() => said.slice(n1).some(t => /^Pricing says: Everything in my part is closed\.$/.test(t)), 12000), said.slice(n1));
    endSpeech();
    ok('the brain is woken too, told that you already heard it', await until(() => woke.length === 4, 12000) && /Huddle already read this answer to them/.test(woke[3][0]), woke[3]);
    await sleep(1500);
    ok('it said nothing more, and nothing more is said', said.slice(n1).length === 1, said.slice(n1));
    await sleep(6500);
    ok('nothing is raised twice, and no group is started twice', woke.length === 4 && started() === 4, { woke: woke.length, started: started() });
    ok('the goal stays open until every group is done', now().state === 'open');
    goals.setGroup(g.id, 2, { state: 'done' }); goals.setGroup(g.id, 3, { state: 'done' });
    ok('every group done: the goal is closed', now().state === 'done');
  } catch (err) { fails++; console.log('FAIL  crashed', err.stack); }
  console.log(fails ? `${fails} FAILED` : 'all passed');
  app.exit(fails ? 1 : 0);
};
