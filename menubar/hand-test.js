// The general hand in the real app: the brain proposes a command that changes something, Huddle shows the question and the
// command and waits; "no" runs nothing; "yes" runs it once. A command that ended well is not called done: the brain is woken
// to check the outcome, and you hear what it saw (or that it could not check). A command that failed is said as failed.
// A made-up mic, speaker and brain, and a made-up `gh` (a script in the throwaway HOME), so nothing real is merged.
// It never takes the keyboard.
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
  // woken with nobody speaking: `wake` plays the brain for the check after a command (a plan, or a function that returns or throws)
  let wake = { action: 'none' }; const woke = [];
  brainIs({ understand: async () => plan(plans.shift() || { reply: 'ok' }), happened: async (lines, who, now, places, o) => { woke.push({ lines, o }); return plan(typeof wake === 'function' ? await wake() : wake); }, note(l) { notes.push(l); }, busy: () => false, close() {} });
  const NOT_CHECKED = 'The command ended well, but I could not check the result.';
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

    const view = 'gh pr view 26 --json state,mergedAt'; // the read a real brain runs for the check; the made-up one only says it did
    // 3. yes: it runs once, in its folder; then the brain checks the outcome and you hear what it saw, not a bare "Done."
    said.length = 0; plans = [{ action: 'run', hand: merge(26) }]; await act('merge that pull request');
    wake = async () => { await sleep(700); return { action: 'chat', reply: 'Merged: pull request 26 is in main.', ran: [view] }; };
    said.length = 0; plans = [yes]; act('yes'); // not waited for: the check is still going while we look
    ok('yes: the command runs once, in the folder it was planned for', await until(() => called().length === 1) && new RegExp(`^pr merge 26 --squash @ .*${path.basename(repo)}$`).test(called()[0]), called());
    ok('while the brain checks, the screen says so and nothing is said yet', await until(async () => (await el('status')) === 'Checking', 3000) && said.length === 0, { s: await el('status'), said });
    ok('the brain is woken with what ran and how it ended, and has 30 seconds', woke.length === 1 && /said yes to "Merge pull request 26, the wave card, into main\?"\. Huddle ran `gh pr merge 26 --squash` in .*: it ended well\. It printed: .*Squashed and merged/.test(woke[0].lines[0]) && /^Nobody has told the user it is done\. Check with a command that only reads/.test(woke[0].lines[1]) && woke[0].o.timeout === 30000, woke);
    ok('the check confirms it: you hear the checked sentence, never a bare "Done."', await until(async () => said.includes('Merged: pull request 26 is in main.') && (await el('status')) === 'Checked') && !said.includes('Done.') && said.length === 1 && /Merged: pull request 26 is in main\./.test(await page()), { said, page: await page() });
    voice.stopSaying();
    plans = [yes]; await act('yes'); await sleep(800);
    ok('a second yes runs nothing more', called().length === 1 && (await el('status')) === 'Nothing to answer', { calls: called().length, s: await el('status') });

    // 3b. it ended well, but the check shows the outcome is not true: you hear that
    const again = async (w) => { said.length = 0; wake = w; const before = called().length; plans = [{ action: 'run', hand: merge(26) }]; await act('merge that pull request'); said.length = 0; plans = [yes]; await act('yes'); await until(() => said.length > 0); return called().length - before; };
    let ran = await again({ action: 'chat', reply: 'The command ended well, but GitHub still shows pull request 26 open.', ran: [view] });
    ok('ended well but the outcome is not true: you hear what the check saw', ran === 1 && said.join('|') === 'The command ended well, but GitHub still shows pull request 26 open.' && (await el('status')) === 'Checked', { said, s: await el('status') });
    voice.stopSaying();

    // 3c. the brain cannot check: the plain honest line, never "done"
    notes.length = 0; ran = await again(() => { throw new Error('The brain stopped.'); });
    ok('the brain fails: you hear that the command ended well but could not be checked', ran === 1 && said.join('|') === NOT_CHECKED && (await el('status')) === 'Not checked', { said, s: await el('status') });
    ok('…and the brain is told what ran, and that you were not told it was done', notes.some(l => /Huddle ran `gh pr merge 26 --squash` in .*: it ended well\..*Huddle could not check the result and told the user so/.test(l)), notes);
    voice.stopSaying();
    process.env.HUDDLE_CHECK_MS = '400'; const t0 = Date.now();
    ran = await again(() => new Promise(() => {})); // never answers
    ok('the brain takes too long: the same honest line, after the limit and not before', ran === 1 && said.join('|') === NOT_CHECKED && Date.now() - t0 >= 400, { said, ms: Date.now() - t0 });
    delete process.env.HUDDLE_CHECK_MS; voice.stopSaying();
    ran = await again({ action: 'none' });
    ok('the brain says nothing: still the honest line', ran === 1 && said.join('|') === NOT_CHECKED, said);
    voice.stopSaying();
    ran = await again({ action: 'chat', reply: 'Done.' }); // it ran no read
    ok('the brain says "done" without having read anything: that is not a check, so the honest line', ran === 1 && said.join('|') === NOT_CHECKED && (await el('status')) === 'Not checked', said);
    voice.stopSaying();

    // 3d. during the check nothing that needs a yes is run: a move the brain returns instead of words is dropped
    ran = await again({ action: 'run', hand: { id: 'H9', command: 'gh pr merge 99 --squash', dir: repo, ask: 'Merge pull request 99?' } });
    await sleep(1500);
    ok('a command the brain returns from the check is not run and not asked about', ran === 1 && !called().some(c => / 99 /.test(c)) && said.join('|') === NOT_CHECKED && (await el('status')) !== 'Is this right?', { calls: called(), said, s: await el('status') });
    voice.stopSaying();
    plans = [yes]; await act('yes'); await sleep(800);
    ok('…and a yes after it has nothing to run', !called().some(c => / 99 /.test(c)) && (await el('status')) === 'Nothing to answer', { calls: called(), s: await el('status') });

    // 4. a command that fails: said in its own words, never "done", and no check
    const merges = called().length, wakes = woke.length;
    said.length = 0; plans = [{ action: 'run', hand: merge(7) }]; await act('merge number seven');
    plans = [yes]; await act('yes');
    ok('a command that fails is said as failed, with why', await until(() => said.some(t => /^That didn't work: X Pull request #7 is not mergeable/.test(t))) && !said.includes('Done.') && (await el('status')) === "That didn't work" && woke.length === wakes, { said, s: await el('status'), woke: woke.length - wakes });
    ok('…and the brain is told it failed', notes.some(l => /`gh pr merge 7 --squash` in .*: it FAILED \(exit 1\)\. It printed: X Pull request #7 is not mergeable/.test(l)), notes.slice(-1));
    voice.stopSaying();

    // 5. a "run" plan with no saved command asks you to say it again
    said.length = 0; plans = [{ action: 'run', hand: null }]; await act('do the thing');
    ok('a plan whose command was lost runs nothing and says so', called().length === merges + 1 && said.join() === 'I lost that. Tell me again what you want done.', said);

    // 6. a chain (several commands joined with ;) ends with the code of its LAST part only: either way you hear what is true now
    voice.stopSaying();
    const chain = (ns) => ({ id: 'H2', command: ns.map(n => `gh pr merge ${n} --squash`).join('; '), dir: repo, ask: `Merge ${ns.length} pull requests?` });
    const go = async (h, w) => { said.length = 0; wake = w; const before = called().length; plans = [{ action: 'run', hand: h }]; await act('merge them all'); said.length = 0; plans = [yes]; await act('yes'); await until(() => said.length > 0); return called().length - before; };
    let wakes6 = woke.length;
    ran = await go(chain([26, 7]), { action: 'chat', reply: 'One is merged. Number 7 was refused: it cannot be merged cleanly.', ran: ['gh pr list'] });
    let w6 = woke[woke.length - 1];
    ok('a chain whose last part failed is still checked: you hear what worked and what did not, not "That didn\'t work"', ran === 2 && woke.length === wakes6 + 1 && said.join('|') === 'One is merged. Number 7 was refused: it cannot be merged cleanly.' && (await el('status')) === 'Checked', { ran, said, s: await el('status') });
    ok('…the brain is told it was a chain, that its last part failed, the whole chain and what it printed', /ran a chain of 2 commands in .*: its last part FAILED \(exit 1\)\. That says nothing about the parts before it\./.test(w6.lines[0]) && w6.lines[1] === 'The chain: gh pr merge 26 --squash; gh pr merge 7 --squash' && /Squashed and merged[\s\S]*#7 is not mergeable/.test(w6.lines[2]) && /^Nobody has told the user how it went\. The chain did not end well, but parts of it may have worked\./.test(w6.lines[3]), w6.lines);
    voice.stopSaying();
    ran = await go(chain([7, 26]), { action: 'chat', reply: 'One is merged. Number 7 was refused.', ran: ['gh pr list'] });
    w6 = woke[woke.length - 1];
    ok('a chain whose last part passed: the brain still gets what the refused part printed, and you hear what it saw', ran === 2 && said.join('|') === 'One is merged. Number 7 was refused.' && /its last part ended well\. That says nothing about the parts before it\./.test(w6.lines[0]) && /#7 is not mergeable[\s\S]*Squashed and merged/.test(w6.lines[2]) && /^Nobody has told the user it is done\./.test(w6.lines[3]), { said, lines: w6.lines });
    voice.stopSaying();
    notes.length = 0; ran = await go(chain([26, 7]), { action: 'chat', reply: 'All done.' }); // it ran no read
    ok('a failed chain the brain could not check is said as failed, with why, never as done', ran === 2 && said.length === 1 && /^That didn't work: X Pull request #7 is not mergeable/.test(said[0]) && (await el('status')) === "That didn't work" && notes.some(l => /it FAILED \(exit 1\)/.test(l)), { said, s: await el('status'), notes });
    voice.stopSaying();
    wakes6 = woke.length; ran = await go(merge(7), { action: 'chat', reply: 'x', ran: ['gh pr list'] });
    ok('one command that fails (no chain) is still said as failed with no check', ran === 1 && woke.length === wakes6 && /^That didn't work: X Pull request #7/.test(said[0]), { said, woke: woke.length - wakes6 });
  } catch (err) { fails++; console.log('FAIL  crashed', err.stack); }
  console.log(fails ? `${fails} FAILED` : 'all passed');
  app.exit(fails ? 1 : 0);
};
