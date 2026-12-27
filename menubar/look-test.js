// Drives the dropdown's groups in the real app. Nothing real is touched: it needs a throwaway HOME, and plants sessions in it.
//   cd menubar && HOME=$(mktemp -d) HUDDLE_DEV=look-test.js npx electron . --user-data-dir=$(mktemp -d)
//   LOOK_SHOTS=<folder> saves PNGs.
const { app } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawn } = require('node:child_process');

module.exports = async ({ voice, win, mailbox, showDropdown }) => {
  const HOME = os.homedir();
  if (fs.existsSync(path.join(HOME, 'Library', 'Keychains'))) { console.log('FAIL  run this with a throwaway HOME'); return app.exit(1); }
  voice.say = () => {}; voice.listen = () => ({ stop() {} });
  const S = path.join(HOME, '.claude', 'sessions'), P = path.join(HOME, '.claude', 'projects', 'p'); fs.mkdirSync(S, { recursive: true }); fs.mkdirSync(P, { recursive: true });
  const sleep = (ms) => new Promise(r => setTimeout(r, ms)), MIN = 60000, kids = [];
  let fails = 0; const ok = (name, pass, extra) => { if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };
  const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(100); } return null; };
  const js = (c) => win.webContents.executeJavaScript(c);
  const shot = async (n) => { if (!process.env.LOOK_SHOTS) return; await sleep(400); fs.mkdirSync(process.env.LOOK_SHOTS, { recursive: true }); fs.writeFileSync(path.join(process.env.LOOK_SHOTS, n + '.png'), (await win.webContents.capturePage()).toPNG()); };
  const at = (min) => new Date(Date.now() - min * MIN).toISOString();
  const user = (min, text) => ({ type: 'user', timestamp: at(min), message: { role: 'user', content: text } });
  const tool = (min, name, input) => ({ type: 'assistant', timestamp: at(min), message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't', name, input }] } });
  const end = (min, text) => ({ type: 'assistant', timestamp: at(min), message: { stop_reason: 'end_turn', content: [{ type: 'text', text }] } });
  const stopped = (min) => ({ type: 'user', timestamp: at(min), message: { content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } });
  const session = (id, name, lines, live = null, entrypoint = 'cli') => {
    const ask = lines.filter(l => l.type === 'user' && typeof l.message.content === 'string').pop();
    fs.writeFileSync(path.join(P, id + '.jsonl'), [{ type: 'agent-name', agentName: name }, { type: 'last-prompt', lastPrompt: ask?.message.content }, ...lines.map(l => ({ cwd: HOME, entrypoint, ...l }))].map(l => JSON.stringify(l)).join('\n') + '\n');
    if (!live) return;
    let k = kids.find(x => x.id === id); if (!k) { k = { id, p: spawn('sleep', ['120']) }; kids.push(k); }
    fs.writeFileSync(path.join(S, k.p.pid + '.json'), JSON.stringify({ pid: k.p.pid, sessionId: id, name, cwd: HOME, entrypoint, statusUpdatedAt: Date.now() - MIN, ...live }));
  };
  const rows = () => js(`(() => { const out = {}; let g; for (const e of document.querySelectorAll('#list > *')) { if (e.matches('.head, #done, #older')) out[g = e.firstChild.textContent.split(' · ')[0].toUpperCase()] = []; else if (e.matches('.r')) out[g].push({ name: e.querySelector('.nm').textContent, sub: e.querySelector('.sub').innerText, t: e.querySelector('.t').textContent, dot: !!e.querySelector('.fresh') }); } return out; })()`);
  const click = (name) => js(`[...document.querySelectorAll('#list .r')].find(e => e.querySelector('.nm').firstChild.textContent === ${JSON.stringify(name)}).click()`);
  const detail = () => js(`(() => { const d = document.getElementById('detail'); return { open: !d.hidden, head: document.querySelector('#dHead .dn')?.innerText, body: document.getElementById('dBody').innerText }; })()`);
  const find = (r, n) => Object.entries(r).flatMap(([g, l]) => l.map(x => ({ g, ...x }))).filter(x => x.name === n);
  try {
    win.removeAllListeners('blur'); // stays up while you use the Mac
    fs.writeFileSync(path.join(HOME, 'Huddle', 'menubar.json'), '{}');
    session('w1', 'huddle paste box', [user(14, 'build the look closer layer'), tool(1, 'Bash', { description: 'Run the panel test in the real app' })], { status: 'busy' });
    session('w2', 'signals digest', [user(0.2, 'draft the digest')], { status: 'busy' });
    session('n1', 'print + x402', [user(9, 'publish the new version to npm'), tool(3, 'Bash', {})], { status: 'waiting', waitingFor: 'permission prompt' });
    session('d1', 'ai daw research', [user(50, 'compare the node editors'), tool(40, 'WebSearch', { query: 'x' }), end(-0.02, '## Findings\n\n**Soundverse already has a music node editor**, but nothing is built for songwriting.\n\n- one\n- two')], { status: 'idle' });
    session('d2', 'mac cleanup log check', [user(130, 'check the log'), end(125, 'Checked it.\n\nresult: Cleanup worked, 42 GB free')]);
    session('s1', 'holiday mobile game ideas', [user(30, 'build it'), tool(29, 'Edit', {}), stopped(28)], { status: 'idle' });
    session('o1', 'old pricing work', [user(5000, 'x'), end(4999, 'Prices are set.')]);
    session('x1', 'count slowly', [user(20, 'Count'), end(19, '1 2 3')], null, 'sdk-cli');
    const m = mailbox.create({ from: { id: null, name: 'You (menu bar)', cwd: HOME }, to: { id: 'd3', name: 'agentphone discord user research', cwd: HOME }, text: 'two taglines' });
    mailbox.update(m.id, { status: 'answered', answeredAt: at(20), say: 'Two taglines are ready, one about price and one about speed.', reply: 'Full text.', seen: true });
    showDropdown();
    await until(() => js(`!!document.getElementById('done')`)); await js(`document.getElementById('done').click()`); // Done is folded until you ask
    let r = await until(async () => { const x = await rows(); return x.DONE?.length >= 3 && x.WORKING && x; }) || await rows();
    ok('groups in order: needs you, working, done, others', Object.keys(r).join() === 'NEEDS YOU,WORKING,DONE,OTHERS', r);
    ok('needs you: what it wants', r['NEEDS YOU'].length === 1 && r['NEEDS YOU'][0].sub === 'Wants your permission to go on', r['NEEDS YOU']);
    ok('working: what it does now, and for how long', find(r, 'huddle paste box')[0].sub === 'Run the panel test in the real app' && find(r, 'huddle paste box')[0].t === '14m', r.WORKING);
    ok('working, no step yet', find(r, 'signals digest')[0].sub === 'Thinking' && find(r, 'signals digest')[0].t === 'now', r.WORKING);
    ok('done: its own words, no symbols or heading', /^Soundverse already has a music node editor, but/.test(find(r, 'ai daw research')[0].sub), r.DONE);
    ok('done: its result line when it has one', find(r, 'mac cleanup log check')[0].sub === 'Cleanup worked, 42 GB free');
    ok('done: an answer through Huddle', find(r, 'agentphone discord user research')[0]?.g === 'DONE' && /^Two taglines/.test(find(r, 'agentphone discord user research')[0].sub));
    ok('dot only on what finished since Huddle started', find(r, 'ai daw research')[0].dot && !find(r, 'mac cleanup log check')[0].dot);
    ok('stopped halfway, old, and script runs are not "done"', !['holiday mobile game ideas', 'old pricing work', 'count slowly'].some(n => find(r, n).some(x => x.g === 'DONE')), r);
    await shot('1-list');
    await js(`document.getElementById('older').click()`); r = await rows();
    ok('others: open one first, says it stopped', r.OTHERS[0].name === 'holiday mobile game ideas' && /^Stopped · build it/.test(r.OTHERS[0].sub), r.OTHERS);
    ok('every agent is in one group only', new Set(Object.values(r).flat().map(x => x.name)).size === Object.values(r).flat().length);
    await js(`document.getElementById('older').click()`);

    await click('ai daw research'); let d = await until(async () => { const x = await detail(); return x.open && x; });
    ok('click a done one: what you asked, all it said', /compare the node editors/.test(d.body) && /nothing is built for songwriting/.test(d.body) && /done/.test(d.head), d); await shot('2-detail-done');
    await js(`document.getElementById('dBack').click()`);
    ok('opened: its dot goes', await until(async () => !find(await rows(), 'ai daw research')[0].dot));
    await click('huddle paste box'); d = await until(async () => { const x = await detail(); return x.open && x; });
    ok('click a working one: what it is doing', /build the look closer layer/.test(d.body) && /Run the panel test/.test(d.body) && /working/.test(d.head), d);
    session('w1', 'huddle paste box', [user(14, 'build the look closer layer'), tool(1, 'Edit', {})], { status: 'busy' });
    ok('it updates while open', await until(async () => /Editing files/.test((await detail()).body))); await shot('3-detail-working');
    session('w1', 'huddle paste box', [user(14, 'build the look closer layer'), tool(1, 'Edit', {}), end(0, 'Built and tested.')], { status: 'idle' });
    ok('it finishes while open: shows the answer', await until(async () => /Built and tested/.test((await detail()).body) && /done/.test((await detail()).head)));
    await js(`document.getElementById('dBack').click()`);
    ok('and moves to done, no dot: you saw it', await until(async () => { const x = find(await rows(), 'huddle paste box')[0]; return x.g === 'DONE' && !x.dot; }));
    ok('menu bar agrees with the list', (await rows())['NEEDS YOU'].length === 1 && (await rows()).WORKING.length === 1);
  } catch (err) { fails++; console.log('FAIL  crashed', err.stack); }
  kids.forEach(k => k.p.kill());
  console.log(fails ? `${fails} FAILED` : 'all passed'); app.exit(fails ? 1 : 0);
};
