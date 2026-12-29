// The general hand in the real app: the brain proposes a command that changes something, Huddle shows the question and the
// command and waits; "no" runs nothing; "yes" runs it once, says how it went and tells the brain. A made-up mic, speaker and
// brain, and a made-up `gh` (a script in the throwaway HOME), so nothing real is merged. It never takes the keyboard.
//
//   cd menubar && H=$(mktemp -d) && mkdir -p $H/Huddle && echo '{"optionKey":"off","chats":"off","onboarded":true}' > $H/Huddle/menubar.json \
//     && HOME=$H HUDDLE_DEV=hand-test.js npx electron . --user-data-dir=$(mktemp -d)
const { app } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

module.exports = async ({ act, voice, bubble, brainIs }) => {
  const HOME = os.homedir();
  if (fs.existsSync(path.join(HOME, 'Library', 'Keychains'))) { console.log('FAIL  run this with a throwaway HOME'); return app.exit(1); }
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  let fails = 0;
  const ok = (name, pass, extra) => { if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };
  const until = async (fn, ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(100); } return null; };
  const el = (id) => bubble.webContents.executeJavaScript(`(document.getElementById('${id}') || {}).textContent || ''`);
  const page = () => bubble.webContents.executeJavaScript('document.body.innerText');

  // The made-up gh: it writes down how it was called and from where; merging pull request 7 is refused.
  const calls = path.join(HOME, 'gh-calls.log'), repo = path.join(HOME, 'repo');
  fs.mkdirSync(path.join(HOME, '.local', 'bin'), { recursive: true }); fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(HOME, '.local', 'bin', 'gh'), `#!/bin/sh
echo "$* @ $(pwd)" >> "${calls}"
case "$*" in *' 7 '*) echo "X Pull request #7 is not mergeable: the merge commit cannot be cleanly created." >&2; exit 1;; esac
echo "✓ Squashed and merged pull request #26 (The wave card)"
`, { mode: 0o755 });
  const called = () => { try { return fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean); } catch { return []; } };

  const said = []; let finish = null;
  voice.say = (t, { done } = {}) => { said.push(t); finish = done || null; }; voice.stopSaying = () => { const f = finish; finish = null; f && f(); };
  voice.listen = (cb) => ({ stop() { setTimeout(() => cb({ t: 'final', text: '' }), 20); } }); voice.drop = () => {};
  const plan = (o) => ({ action: 'chat', to: null, from: null, members: [], message: '', note: '', job: null, answer: null, confident: true, question: '', reply: '', tool: null, folder: null, opened: [], ms: 1, ...o });
  let plans = []; const notes = [];
  brainIs({ understand: async () => plan(plans.shift() || { reply: 'ok' }), happened: async () => plan({ action: 'none' }), note(l) { notes.push(l); }, busy: () => false, close() {} });
  const merge = (n) => ({ id: 'H1', command: `gh pr merge ${n} --squash`, dir: repo, ask: `Merge pull request ${n}, the wave card, into main?` });
  const yes = { action: 'answer_pending', answer: { kind: 'yes', text: 'yes' } }, no = { action: 'answer_pending', answer: { kind: 'no', text: 'no' } };

  try {
    await sleep(1200);
    // 1. the command is shown and waits
    plans = [{ action: 'run', hand: merge(26) }];
    await act('merge that pull request');
    ok('the question is said, and it waits for a yes', (await el('status')) === 'Is this right?' && said.join('|') === 'Merge pull request 26, the wave card, into main?', { s: await el('status'), said });
    const shown = await page();
    ok('the screen shows the question and the command itself', /Merge pull request 26, the wave card, into main\?/.test(shown) && /gh pr merge 26 --squash/.test(shown), shown);
    await sleep(1500);
    ok('nothing has run', called().length === 0, called());

    // 2. no: nothing runs
    plans = [no]; await act('no');
    await sleep(800);
    ok('no: nothing runs, and Huddle says so', called().length === 0 && (await el('status')) === 'Okay, not started', await el('status'));

    // 3. yes: it runs once, in its folder, and the result is said and passed to the brain
    said.length = 0; plans = [{ action: 'run', hand: merge(26) }]; await act('merge that pull request');
    plans = [yes]; await act('yes');
    ok('yes: the command runs once, in the folder it was planned for', await until(() => called().length === 1) && new RegExp(`^pr merge 26 --squash @ .*${path.basename(repo)}$`).test(called()[0]), called());
    ok('Huddle says it is done, and shows what the command printed', await until(async () => said.includes('Done.') && (await el('status')) === 'Done') && /Squashed and merged pull request #26/.test(await page()), { said, page: await page() });
    ok('the brain is told what ran and how it went', notes.some(l => /said yes to "Merge pull request 26, the wave card, into main\?"\. Huddle ran `gh pr merge 26 --squash` in .*: it ended well\. It printed: .*Squashed and merged/.test(l)), notes);
    voice.stopSaying();
    plans = [yes]; await act('yes'); await sleep(800);
    ok('a second yes runs nothing more', called().length === 1 && (await el('status')) === 'Nothing to answer', { calls: called().length, s: await el('status') });

    // 4. a command that fails: said in its own words, never "done"
    said.length = 0; plans = [{ action: 'run', hand: merge(7) }]; await act('merge number seven');
    plans = [yes]; await act('yes');
    ok('a command that fails is said as failed, with why', await until(() => said.some(t => /^That didn't work: X Pull request #7 is not mergeable/.test(t))) && !said.includes('Done.') && (await el('status')) === "That didn't work", { said, s: await el('status') });
    ok('…and the brain is told it failed', notes.some(l => /`gh pr merge 7 --squash` in .*: it FAILED \(exit 1\)\. It printed: X Pull request #7 is not mergeable/.test(l)), notes.slice(-1));
    voice.stopSaying();

    // 5. a "run" plan with no saved command asks you to say it again
    said.length = 0; plans = [{ action: 'run', hand: null }]; await act('do the thing');
    ok('a plan whose command was lost runs nothing and says so', called().length === 2 && said.join() === 'I lost that. Tell me again what you want done.', said);
  } catch (err) { fails++; console.log('FAIL  crashed', err.stack); }
  console.log(fails ? `${fails} FAILED` : 'all passed');
  app.exit(fails ? 1 : 0);
};
