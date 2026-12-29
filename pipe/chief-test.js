// node pipe/chief-test.js : Huddle's brain, with made-up sessions and a stand-in for the Claude Agent SDK.
// Nothing real is read, no Claude is started. Its goal record and kept thread go in a throwaway folder.
const assert = require('node:assert');
const HOME = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'huddle-chief-test-'));
process.env.HUDDLE_HOME = HOME;
const chief = require('./chief');
let n = 0; const ok = (name, pass, extra) => { n++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); assert.ok(pass, name); };
const T = Date.now();
const tempo = { kind: 'session', id: 'id-tempo', source: 'claude', name: 'tempo', state: 'waiting', lastActive: T - 60000, about: 'Payments research: buying a phone number', needs: 'Create a Monid account?', said: 'I need an account.' };
const landing = { kind: 'session', id: 'id-landing', source: 'codex', name: 'landing page', state: 'asleep', lastActive: T - 3600000, topic: 'ship it', said: 'Shipped.' };
const chat = { kind: 'chat', id: 'chat:1', site: 'chatgpt', name: 'Pricing ideas', said: 'Try $9.' };
const who = [tempo, landing, chat], folders = [{ name: 'huddle', dir: '/dev/huddle' }, { name: 'bible-trivia', dir: '/dev/bible-trivia' }];

// The stand-in: `script(text, useTool)` plays Claude for one thing said and returns its last message.
function fake(script) {
  const seen = { started: 0, closed: 0, got: [], options: null };
  return { seen,
    tool: (name, description, schema, handler) => ({ name, handler }),
    createSdkMcpServer: (o) => o,
    query: ({ prompt, options }) => {
      seen.started++; seen.options = options;
      const useTool = (a) => options.mcpServers.brain.tools[0].handler(a).then(r => r.content[0].text);
      const g = (async function* () { for await (const m of prompt) { seen.got.push(m.message.content); const r = await script(m.message.content, useTool); if (r !== undefined) yield typeof r === 'string' ? { type: 'result', subtype: 'success', result: r } : r; } })();
      g.close = () => { seen.closed++; };
      return g;
    } };
}
const last = (sdk) => sdk.seen.got[sdk.seen.got.length - 1];

(async () => {
  // 1. a question about a session: it reads the session and answers itself
  const reads = [], looked = [];
  let tooled = '';
  let sdk = fake(async (text, useTool) => {
    if (/what is tempo about/.test(text)) { tooled = await useTool({ session: 'S1' }); return 'Here: {"action": "chat", "reply": "Tempo is your payments research. It wants a Monid account, and I would say yes.", "confident": true}'; }
    if (/tell it yes/.test(text)) return '{"action": "answer_pending", "answer": {"kind": "yes", "text": "yes"}, "confident": true}';
    if (/ask landing/.test(text)) return '{"action": "ask", "to": "S2", "message": "add pricing", "confident": true}';
    if (/get them to agree/.test(text)) return '{"action": "huddle", "members": ["S1", "s3"], "message": "agree on price", "job": {"doer": "S2", "task": "update the page"}, "confident": true}';
    if (/start codex/.test(text)) return '{"action": "new", "tool": "codex", "folder": "P2", "message": "fix the timer", "confident": true}';
    return '{"action": "chat", "reply": "ok", "confident": true}';
  });
  let c = chief.start({ sdk, read: (id, o) => { reads.push([id, o.part]); return { text: 'You: research payments\n\nIt: I need a Monid account. Create one?' }; }, onRead: (w) => looked.push(w.name) });

  let p = await c.understand('what is tempo about, what should I do?', who, { pending: { text: 'tempo asks: Create a Monid account?' } }, folders);
  const o = sdk.seen.options;
  ok('the agent has six tools of its own (three read, two write the goal record, one is the hand); every built-in tool is off', Array.isArray(o.tools) && o.tools.length === 0 && o.allowedTools.join() === 'mcp__brain__read_session,mcp__brain__find_chats,mcp__brain__read_chat,mcp__brain__plan_goal,mcp__brain__update_goal,mcp__brain__run_command' && Object.keys(o.mcpServers).join() === 'brain' && o.mcpServers.brain.tools.map(t => t.name).join() === 'read_session,find_chats,read_chat,plan_goal,update_goal,run_command' && o.strictMcpConfig === true, o.allowedTools);
  ok('it reads no settings and its conversation is not saved by Claude Code, so it is never listed as a session', o.settingSources.length === 0 && o.persistSession === false && /huddle-chief$/.test(o.cwd));
  ok('what it is told to be: the moves and the reply format of the old step, and never to pass a question on', o.systemPrompt === chief.SYSTEM && chief.SYSTEM.includes(require('./brain').CAN) && chief.SYSTEM.includes(require('./brain').FORMAT) && /NEVER pass their question on to the session/.test(chief.SYSTEM));
  ok('the first thing said carries the whole list, with labels, and the folders', /Sessions and chats:\nS1\. \[Claude session\] "tempo" \| waiting.*needs the user: Create a Monid account\?.*\nS2\. \[Codex session\] "landing page".*\nS3\. \[ChatGPT chat\] "Pricing ideas"/.test(sdk.seen.got[0]) && /P1\. huddle\nP2\. bible-trivia/.test(sdk.seen.got[0]), sdk.seen.got[0]);
  ok('it is told what Huddle is waiting on, and what was said', /HUDDLE IS WAITING ON THE USER: tempo asks: Create a Monid account\?/.test(sdk.seen.got[0]) && /The user said: "what is tempo about, what should I do\?"$/.test(sdk.seen.got[0]));
  ok('a question: it opens that session (by its real id) and reads the conversation', reads.length === 1 && reads[0][0] === 'id-tempo' && reads[0][1] === 1 && /I need a Monid account/.test(tooled) && looked.join() === 'tempo', reads);
  ok('…and answers itself: the "chat" move with words to speak. Nothing is addressed to the session', p.action === 'chat' && /payments research/.test(p.reply) && p.to === null && p.opened.join() === 'tempo' && typeof p.ms === 'number', p);

  // 2. the thread is kept; only what changed is sent again
  p = await c.understand('tell it yes', who, {}, folders);
  ok('the next thing said goes to the SAME agent, and the list is not sent again', sdk.seen.started === 1 && last(sdk) === 'The user said: "tell it yes"', last(sdk));
  ok('an instruction comes back as the usual plan, for the old code to carry out', p.action === 'answer_pending' && p.answer.kind === 'yes' && p.opened.length === 0, p);
  const landing2 = { ...landing, state: 'working', lastActive: T }, brandNew = { kind: 'session', id: 'id-new', source: 'grok', name: 'names', state: 'asleep', lastActive: T, topic: 'name it' };
  p = await c.understand('ask landing to add pricing', [landing2, brandNew, { ...tempo, lastActive: T - 600000 }, chat], {}, folders);
  ok('only rows that changed are sent, under the label they already had; time passing alone is no change', /^Changed since you last heard:\nS2\. \[Codex session\] "landing page" \| working.*\nS4\. \[Grok session\] "names"[^\n]*\n\nThe user said/.test(last(sdk)) && !/tempo|Pricing|Project folders/.test(last(sdk)), last(sdk));
  ok('a label in the plan is the real session, as it is now', p.action === 'ask' && p.to === landing2 && p.message === 'add pricing', p.to);
  p = await c.understand('get them to agree', [landing2, brandNew, tempo, chat], { picked: ['3 (tempo)', '4 (Pricing ideas)'], last: 'landing page', open: 'tempo', handsFree: true }, folders);
  ok('what you clicked is said by label', /CLICKED these in the dropdown: S1 \(tempo\), S3 \(Pricing ideas\)\./.test(last(sdk)) && /just talking with: landing page/.test(last(sdk)), last(sdk));
  ok('the row open on screen is told in plain words: "this" is that row, never "which one?"', /The user has "tempo" OPEN on their screen right now[^\n]*"this", "it"[^\n]*= tempo\. Never ask which one they mean\./.test(last(sdk)), last(sdk));
  ok('hands-free: it is told the mic stays open, how to say you are done ("close") and that talk meant for someone else is "none"', /HANDS-FREE IS ON[^\n]*\{"action": "close"\}[^\n]*\{"action": "none"\}/.test(last(sdk)), last(sdk));
  ok('members and the one who does the job are real sessions and chats', p.action === 'huddle' && p.members[0] === tempo && p.members[1] === chat && p.job.doer === landing2 && p.job.task === 'update the page', p.members.map(m => m.name));
  p = await c.understand('start codex in bible trivia', [landing2, brandNew, tempo, chat], {}, folders);
  ok('a folder number is the real folder', p.action === 'new' && p.tool === 'codex' && p.folder === folders[1] && p.message === 'fix the timer', p.folder);

  // 3. what it did not hear itself is told with the next thing said, once
  c.note('The user said "more" and the old step handled it.'); c.note('Sending to tempo failed: asleep in the home folder.');
  await c.understand('hello', [landing2, brandNew, tempo, chat], {}, folders);
  ok('notes ride along with the next thing said', /^Since you last heard:\nThe user said "more" and the old step handled it\.\nSending to tempo failed: asleep in the home folder\.\n\nThe user said: "hello"$/.test(last(sdk)), last(sdk));
  await c.understand('hello again', [landing2, brandNew, tempo, chat], {}, folders);
  ok('…once', last(sdk) === 'The user said: "hello again"');

  // 4. the tool says in plain words what it cannot do
  const tool = sdk.seen.options.mcpServers.brain.tools[0].handler, text = async (a) => (await tool(a)).content[0].text;
  ok('a browser chat cannot be opened; a label that is not on the list is refused', /chat in the browser/.test(await text({ session: 'S3' })) && /No session has the label "S9"/.test(await text({ session: 'S9' })) && /No session has the label/.test(await text({ session: '../../x' })));
  ok('an older part can be asked for', (await text({ session: 'S1', part: 2 }), reads[reads.length - 1].join() === 'id-tempo,2'));
  c.close();
  ok('closing lets the agent go', sdk.seen.closed === 1);

  // 5. when it goes wrong: a plain error, and a fresh agent next time
  let turn = 0;
  sdk = fake(async () => (++turn === 1 ? 'I am not sure what you mean.' : turn === 3 ? { type: 'result', subtype: 'error_during_execution', is_error: true } : '{"action": "chat", "reply": "ok", "confident": true}'));
  c = chief.start({ sdk, read: () => null });
  let err = null; try { await c.understand('mumble', who, {}, folders); } catch (e) { err = e; }
  ok('an answer that is not a plan: it throws, and that agent is let go', !!err && sdk.seen.closed === 1 && !c.busy(), err && err.message);
  p = await c.understand('hello', who, {}, folders);
  ok('the next thing said starts a new agent, which gets the whole list again', sdk.seen.started === 2 && p.reply === 'ok' && /\n\nSessions and chats:\nS1\. /.test(last(sdk)), last(sdk));
  err = null; try { await c.understand('hello', who, {}, folders); } catch (e) { err = e; }
  ok('Claude reports an error: it throws', !!err && sdk.seen.closed === 2, err && err.message);

  sdk = fake(() => new Promise(() => {})); // never answers
  c = chief.start({ sdk, read: () => null });
  err = null; try { await c.understand('hello', who, {}, folders, { timeout: 30 }); } catch (e) { err = e; }
  ok('no answer in time: it throws "took too long" and the agent is let go', err?.message === 'took too long' && sdk.seen.closed === 1 && !c.busy(), err && err.message);

  // 6. one at a time, in the order you spoke
  const order = [];
  sdk = fake(async (text) => { const w = /"(\w+)"$/.exec(text)[1]; order.push('in ' + w); await new Promise(r => setTimeout(r, w === 'one' ? 30 : 1)); order.push('out ' + w); return `{"action": "chat", "reply": "${w}", "confident": true}`; });
  c = chief.start({ sdk, read: () => null });
  const [a, b] = await Promise.all([c.understand('one', who), c.understand('two', who)]);
  ok('two things said close together are answered one after the other', order.join() === 'in one,out one,in two,out two' && a.reply === 'one' && b.reply === 'two', order);
  c.close();

  // 7. your ChatGPT history: found by topic, read, summed up, and handed to a session as ONE usual plan
  {
    const asked = [], status = [];
    const web = { find: async (t) => { asked.push('find ' + t); if (/broken/.test(t)) throw new Error('ChatGPT is signed out in Comet. Sign in to ChatGPT there and try again.'); if (/nothing/.test(t)) return [];
        return [{ id: 'c-1', title: 'Researching Multiplayer', when: '2026-12-20', snippet: 'one AI room', project: true }, { id: 'c-2', title: 'Group chats with AI', when: '2026-11-02', snippet: '', project: false }]; },
      read: async (id, o) => { asked.push(`read ${id} ${o.part}`); return { text: 'You: what is multiplayer ai?\n\nIt: Many people, one AI room.' }; } };
    let seenList = '', seenChat = '';
    const sdk2 = fake(async (text, useTool) => {
      const t = (i) => (a) => sdk2.seen.options.mcpServers.brain.tools[i].handler(a).then(r => r.content[0].text);
      if (/multiplayer/.test(text)) { seenList = await t(1)({ topic: 'multiplayer ai' }); seenChat = await t(2)({ chat: 'C1' }); await t(2)({ chat: 'c2', part: 2 });
        return '{"action": "ask", "to": "S2", "message": "From two ChatGPT chats: many people share one AI room. Open: pricing.", "confident": true}'; }
      return '{"action": "chat", "reply": "ok", "confident": true}';
    });
    const c2 = chief.start({ sdk: sdk2, chats: web, onRead: (w) => status.push(w.name) });
    const p = await c2.understand('look at my ChatGPT chats about multiplayer AI and send the context to landing', who, {}, folders);
    ok('it searches by topic and is shown each chat by label, date and what matched; you named no chat', asked[0] === 'find multiplayer ai' && seenList.includes('C1. "Researching Multiplayer" (in a project), 2026-12-20: one AI room') && seenList.includes('C2. "Group chats with AI", 2026-11-02'), seenList);
    ok('it reads the chats in full by label, older parts too', asked.slice(1).join() === 'read c-1 1,read c-2 2' && /^The ChatGPT chat "Researching Multiplayer"/.test(seenChat) && seenChat.includes('Many people, one AI room.'), asked);
    ok('the result is ONE usual plan: its own summary, addressed to the session you named', p.action === 'ask' && p.to.name === 'landing page' && /two ChatGPT chats/.test(p.message), p);
    ok('the plan says which ChatGPT chats it read (so Huddle reads the summary back before sending)', p.chats.join() === 'Researching Multiplayer,Group chats with AI' && p.opened.length === 0, p.chats);
    ok('what it is doing can be shown while it works', status.join() === 'your ChatGPT chats,Researching Multiplayer,Group chats with AI', status);
    const tool = (i, a) => sdk2.seen.options.mcpServers.brain.tools[i].handler(a).then(r => r.content[0].text);
    ok('ChatGPT cannot be reached: it is told why, in plain words, not "no chats"', (await tool(1, { topic: 'broken' })) === 'Could not search ChatGPT: ChatGPT is signed out in Comet. Sign in to ChatGPT there and try again.');
    ok('nothing found: it is told to try other words', /found no chat for "nothing"\. Try other words/.test(await tool(1, { topic: 'nothing' })));
    ok('a label that find_chats never gave is refused', /No chat has the label "C9"/.test(await tool(2, { chat: 'C9' })) && /No chat has the label/.test(await tool(2, { chat: '../x' })));
    const q = await c2.understand('thanks', who, {}, folders);
    ok('the next plan starts clean: no chats read', q.chats.length === 0);
    c2.close();

    // each read gives it more time: three slow reads longer than the limit, and it still answers
    const slow = { find: async () => { await new Promise(r => setTimeout(r, 60)); return [{ id: 'c-1', title: 'A', when: '', snippet: '', project: false }]; }, read: async () => { await new Promise(r => setTimeout(r, 60)); return { text: 'x' }; } };
    const sdk3 = fake(async (text) => { const t = (i, a) => sdk3.seen.options.mcpServers.brain.tools[i].handler(a); await t(1, { topic: 'a' }); await t(2, { chat: 'C1' }); await t(2, { chat: 'C1' }); return '{"action": "chat", "reply": "done", "confident": true}'; });
    const c3 = chief.start({ sdk: sdk3, chats: slow });
    const r = await c3.understand('sum up my chats', who, {}, folders, { timeout: 100 });
    ok('several reads take longer than one answer may: each read gives it more time', r.reply === 'done' && r.ms > 150, r.ms);
    c3.close();
  }

  // 8. goals: a plan is saved on disk, started only by Huddle, and a new agent is given the record and the thread
  {
    const goals = require('./goals'), mem = { list: [], load() { return this.list; }, save(l) { this.list = l; } };
    let planned = '', updated = '';
    const script = async (all, tools) => {
      const text = /The user said: "(.*)"$/.exec(all)[1]; // only what was just said, not the thread it was given
      if (/get these closed/.test(text)) { planned = await tools.plan_goal({ goal: 'get these four items closed', groups: [
          { title: 'Easy fixes', items: ['fix the typo', 'rename the button'], folder: 'P1' }, { title: 'Timer', items: ['fix the timer'], tool: 'codex', folder: 'P2' }, { title: 'Pricing', items: ['add pricing'], session: 'S2' }] });
        return `{"action": "start_goal", "goal": "${/Saved as (G\d+)/.exec(planned)[1]}", "confident": true}`; }
      if (/easy ones are done/.test(text)) { updated = await tools.update_goal({ goal: 'g1', group: 1, state: 'done', note: 'both merged' }); return '{"action": "chat", "reply": "Noted.", "confident": true}'; }
      if (/boom/.test(text)) return 'not a plan';
      return '{"action": "chat", "reply": "Two groups left.", "confident": true}';
    };
    const fake2 = () => { const f = fake((text) => script(text, Object.fromEntries(f.seen.options.mcpServers.brain.tools.map(t => [t.name, (a) => t.handler(a).then(r => r.content[0].text)])))); return f; };
    let s8 = fake2(), c8 = chief.start({ sdk: s8, read: () => null, thread: mem });
    let p = await c8.understand('get these closed: typo, button, timer, pricing', who, {}, folders);
    const g = goals.get('G1');
    ok('a goal is saved as a plan: the user\'s words, the groups, and nothing started', g && g.state === 'planned' && g.goal === 'get these four items closed' && g.groups.length === 3 && g.groups.every(x => x.state === 'not started' && !x.msg) && /Saved as G1: a plan, nothing is started/.test(planned), planned);
    ok('a group knows its folder, its tool, or the session that already exists and takes it', g.groups[0].dir === '/dev/huddle' && g.groups[0].own && g.groups[1].tool === 'codex' && g.groups[1].dir === '/dev/bible-trivia' && g.groups[2].session.id === 'id-landing' && !g.groups[2].own, g.groups);
    ok('the plan comes back as the start_goal move with the record, for Huddle to read back and start', p.action === 'start_goal' && p.goal.id === 'G1' && p.goal.groups.length === 3, p);
    const tool = (name, a) => s8.seen.options.mcpServers.brain.tools.find(t => t.name === name).handler(a).then(r => r.content[0].text);
    ok('a label that is not on the list is refused in words, and nothing is saved', /"S9" is not a session on the list/.test(await tool('plan_goal', { goal: 'x', groups: [{ title: 'a', items: ['b'], session: 'S9' }] })) && /No project folder has the label "P9"/.test(await tool('plan_goal', { goal: 'x', groups: [{ title: 'a', items: ['b'], folder: 'P9' }] })) && /needs at least one group/.test(await tool('plan_goal', { goal: 'x', groups: [] })) && goals.all().length === 1);
    ok('a plan cannot be marked done before it has started, and a group with nothing to change is refused', /a plan that has not started/.test(await tool('update_goal', { goal: 'G1', group: 1, state: 'done' })) && /Say what changed for that group/.test(await tool('update_goal', { goal: 'G1', group: 1 })) && goals.get('G1').groups[0].state === 'not started');
    goals.start('G1');
    p = await c8.understand('the easy ones are done', who, {}, folders);
    ok('once started, the record is put in front of it', /Goals you look after \(Huddle's record on disk\):\nG1\. "get these four items closed" \| open, started 0m ago \| 0 of 3 groups done\n  group 1 "Easy fixes" \| not started \| a new session \| items: \(1\) fix the typo \(2\) rename the button/.test(last(s8)), last(s8));
    ok('it writes down that a group is done, with a note', goals.get('G1').groups[0].state === 'done' && goals.get('G1').groups[0].note === 'both merged' && /Written down\.\nG1\. .*1 of 3 groups done/.test(updated), updated);
    await c8.understand('thanks', who, {}, folders);
    ok('the record is sent again only when it changed', /1 of 3 groups done/.test(last(s8)));
    await c8.understand('thanks again', who, {}, folders);
    ok('…and not when only time passed', last(s8) === 'The user said: "thanks again"', last(s8));
    ok('a goal or group that does not exist, or a state it may not set, is refused in words', /There is no goal "G9"/.test(await tool('update_goal', { goal: 'G9', group: 1, state: 'done' })) && /has no group 7/.test(await tool('update_goal', { goal: 'G1', group: 7, state: 'done' })) && /state is "done" or "not done"/.test(await tool('update_goal', { goal: 'G1', group: 2, state: 'working' })) && /Say what changed/.test(await tool('update_goal', { goal: 'G1' })) && /There is no goal/.test(await tool('update_goal', { goal: '../x', close: 'done' })));
    let err = null; try { await c8.understand('boom', who, {}, folders); } catch (e) { err = e; }
    p = await c8.understand('where are we?', who, {}, folders);
    ok('after an error the new agent is given the goals again, and how the conversation went', !!err && s8.seen.started === 2 && /^You were restarted and remember nothing of this conversation\. This is how it went \(oldest first\):\n0m ago the user said: "get these closed: typo, button, timer, pricing" → you planned goal G1 and Huddle asked them to say yes\n0m ago the user said: "the easy ones are done" → you answered: "Noted\."/.test(last(s8)) && /Goals you look after[^]*1 of 3 groups done/.test(last(s8)) && p.reply === 'Two groups left.', last(s8));
    ok('what failed is not kept as said-and-answered', !mem.list.some(t => t.said === 'boom') && mem.list.length === 5, mem.list);
    c8.close();
    // a restart of the app: a new brain, the same disk
    s8 = fake2(); c8 = chief.start({ sdk: s8, read: () => null, thread: mem });
    await c8.understand('and now?', who, {}, folders);
    ok('after a restart of Huddle the new brain gets the thread and the goals from disk', /You were restarted[^]*the user said: "where are we\?" → you answered: "Two groups left\."/.test(s8.seen.got[0]) && /Goals you look after[^]*G1\. /.test(s8.seen.got[0]), s8.seen.got[0]);
    mem.list = mem.list.map(t => ({ ...t, at: Date.now() - 3 * 3600000 }));
    const s9 = fake2(), c9 = chief.start({ sdk: s9, read: () => null, thread: mem });
    await c9.understand('hello', who, {}, folders);
    ok('a thread older than two hours is not brought back', !/You were restarted/.test(s9.seen.got[0]));
    goals.setGroup('G1', 2, { state: 'done' }); goals.setGroup('G1', 3, { state: 'done' });
    await c9.understand('hello again', who, {}, folders);
    ok('every group done closes the goal, and it is told there are none left', goals.get('G1').state === 'done' && /Goals you look after: none are open now\./.test(last(s9)), last(s9));
    c8.close(); c9.close();

    // 9. woken with nobody speaking: it is told what happened and returns what the user should hear, or nothing
    const mem2 = { list: [], load() { return this.list; }, save(l) { this.list = l; } };
    const s10 = fake(async (all) => /NOBODY SPOKE/.test(all) ? (/quiet one/.test(all) ? '{"action": "none"}' : '{"action": "chat", "reply": "The easy fixes are done. Two groups left.", "confident": true}') : '{"action": "chat", "reply": "ok", "confident": true}');
    const c10 = chief.start({ sdk: s10, read: () => null, thread: mem2 });
    let w = await c10.happened(['G1 group 1 "Easy fixes" (session "easy") ended its turn. It said: "Both closed."', 'G1 group 2 "Timer" could not run: x'], who, {}, folders);
    ok('it is given the list as usual, then what happened, marked as nobody speaking', /^Sessions and chats:\nS1\. /.test(s10.seen.got[0]) && /\n\nNOBODY SPOKE\. Huddle woke you because this happened:\n- G1 group 1 "Easy fixes" \(session "easy"\) ended its turn\. It said: "Both closed\."\n- G1 group 2 "Timer" could not run: x$/.test(s10.seen.got[0]) && !/The user said/.test(s10.seen.got[0]), s10.seen.got[0]);
    ok('what it returns is words for the user; no words of theirs are made up as a message', w.action === 'chat' && w.reply === 'The easy fixes are done. Two groups left.' && w.message === '', w);
    w = await c10.happened(['G1 group 3 "quiet one" ended its turn.'], who, {}, folders);
    ok('it may choose to say nothing', w.action === 'none' && !w.reply, w);
    await c10.understand('what was that?', who, {}, folders);
    ok('it is the same agent as the one you talk to, so it knows what it just told you', s10.seen.started === 1 && last(s10) === 'The user said: "what was that?"');
    ok('the kept thread says that Huddle woke it, not that you spoke', /^\(nobody spoke; Huddle woke you\) G1 group 1/.test(mem2.list[0].said) && /you answered: "The easy fixes are done/.test(mem2.list[0].did) && mem2.list[1].did === 'you chose to say nothing', mem2.list);
    ok('how to behave when woken is part of what it is told to be', /NOBODY SPOKE/.test(chief.SYSTEM) && /never return any other move/.test(chief.SYSTEM));
    c10.close();
  }
  // the answer as it is written: the reply so far is handed over while the plan is still coming
  {
    const ev = (text) => ({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });
    const whole = '{"action": "chat", "reply": "It is waiting on you. It asks \\"which price?\\" and nothing else.", "confident": true}';
    const sdk11 = { tool: (name, d, sch, handler) => ({ name, handler }), createSdkMcpServer: (o) => o, query: ({ prompt }) => {
      const g = (async function* () { for await (const m of prompt) { void m; yield { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start' } }; for (let i = 0; i < whole.length; i += 7) yield ev(whole.slice(i, i + 7)); yield { type: 'result', subtype: 'success', result: whole }; } })();
      g.close = () => {}; return g; } };
    const c11 = chief.start({ sdk: sdk11, read: () => null, thread: { load: () => [], save() {} } });
    const heard = [];
    const p11 = await c11.understand('what is tempo waiting on', [tempo], {}, [], { onReply: (t) => heard.push(t) });
    ok('the reply is handed over as it is written: it only grows, quotes are unescaped, and it ends as the whole reply', heard.length > 3 && heard.every((t, i) => !i || t.startsWith(heard[i - 1])) && heard[heard.length - 1] === p11.reply && /asks "which price\?"/.test(p11.reply) && !heard.some(t => /\\/.test(t)), heard.slice(-2));
    ok('when its first words and first sentence were there is on the plan', typeof p11.first === 'number' && typeof p11.sentence === 'number' && p11.first <= p11.sentence && p11.sentence <= p11.ms, [p11.first, p11.sentence, p11.ms]);
    const sdk12 = { ...sdk11, query: ({ prompt }) => { const w = '{"action": "ask", "to": 1, "message": "go", "confident": true}'; const g = (async function* () { for await (const m of prompt) { void m; yield ev(w); yield { type: 'result', subtype: 'success', result: w }; } })(); g.close = () => {}; return g; } };
    const c12 = chief.start({ sdk: sdk12, read: () => null, thread: { load: () => [], save() {} } });
    const heard12 = []; const p12 = await c12.understand('tell tempo go', [tempo], {}, [], { onReply: (t) => heard12.push(t) });
    ok('nothing is handed over for a plan that is not Huddle\'s own answer', p12.action === 'ask' && heard12.length === 0 && p12.first === null);
    c11.close(); c12.close();
  }
  // 13. started ahead of time (warm): the first thing said does not wait for the agent to start
  {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const slow = (sdk, ms) => ({ ...sdk, seen: sdk.seen, tool: (...a) => { const t = Date.now(); while (Date.now() - t < ms) {} return sdk.tool(...a); } }); // starting takes a moment (the first tool is where it shows)
    const said = async () => '{"action": "chat", "reply": "ok", "confident": true}';
    let sdk = fake(said), logs = [], c = chief.start({ sdk: slow(sdk, 60), read: () => null, log: (m) => logs.push(m) });
    let p = await c.understand('hello', who, {}, folders);
    ok('not started ahead: the first thing said waits for the agent to start, and says how long', sdk.seen.started === 1 && p.started >= 50, p.started);
    p = await c.understand('again', who, {}, folders);
    ok('the next one waits for nothing', p.started < 20 && sdk.seen.started === 1, p.started);
    c.close();
    sdk = fake(said); logs = []; c = chief.start({ sdk: slow(sdk, 60), read: () => null, log: (m) => logs.push(m) });
    c.warm(); await sleep(120);
    ok('warm(): the agent is started, and nothing is said to it (no Claude call)', sdk.seen.started === 1 && sdk.seen.got.length === 0 && logs.includes('warm: the agent is started'), { started: sdk.seen.started, got: sdk.seen.got.length, logs });
    p = await c.understand('hello', who, {}, folders);
    ok('the first thing said then goes to that same agent, with no wait, and still gets the whole list', sdk.seen.started === 1 && p.started < 20 && p.reply === 'ok' && /Sessions and chats:\nS1\. /.test(sdk.seen.got[0]), { started: sdk.seen.started, wait: p.started });
    c.warm(); c.warm(); await sleep(20);
    ok('warm() again while it is running starts nothing', sdk.seen.started === 1);
    c.close();
    sdk = fake(said); c = chief.start({ sdk: slow(sdk, 60), read: () => null });
    c.warm(); p = await c.understand('at once', who, {}, folders); // said while it is still starting
    ok('said while it is still starting: one agent, not two', sdk.seen.started === 1 && p.reply === 'ok', sdk.seen.started);
    c.close(); c.warm(); await sleep(120);
    ok('after it was let go, warm() starts a new one', sdk.seen.started === 2);
    c.close();
    const bad = chief.start({ sdk: { tool() { throw new Error('no SDK here'); }, createSdkMcpServer: (o) => o, query() {} }, read: () => null, log: (m) => logs.push(m) });
    let threw = null; try { bad.warm(); await sleep(30); } catch (e) { threw = e; }
    ok('warm() never throws: the reason is logged', !threw && logs.some(l => l === 'warm: no SDK here'), logs.slice(-2));
    let err = null; try { await bad.understand('hello', who, {}, folders); } catch (e) { err = e; }
    ok('and the first thing said meets the same failure, as before', !!err && /no SDK here/.test(err.message), err && err.message);
  }
  // 13. the hand (pipe/hand.js): a command that only reads runs at once; any other waits for the user's yes
  {
    const runs = [], looked = [], saved = []; let prState = '{"mergedAt":"2026-12-28T10:00:00Z","state":"MERGED"}'; // what the made-up GitHub says of pull request 26
    const hand = { judge: require('./hand').judge, run: async (command, o) => { runs.push([command, o.cwd]); return /pr view/.test(command) ? { code: 0, out: prState, timedOut: false } : /pr list/.test(command) ? { code: 0, out: '26\tThe wave card\twave-card\tOPEN', timedOut: false } : /sleepy/.test(command) ? { code: 137, out: '', timedOut: true } : { code: 1, out: 'no such thing', timedOut: false }; } };
    const dir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'huddle-chief-hand-'));
    const here = { ...tempo, cwd: dir }, f2 = [{ name: 'huddle', dir }, { name: 'gone', dir: require('node:path').join(dir, 'nope') }];
    let tools = null; const out = [];
    const sdkH = { ...fake(async (text) => {
      const t = (a) => tools.run_command(a);
      if (/merge that pull request/.test(text)) { out.push(await t({ command: 'gh pr list', where: 'S1' })); out.push(await t({ command: 'gh pr merge 26 --squash', where: 'S1' })); out.push(await t({ command: 'gh pr merge 26 --squash', where: 'S1', ask: 'Merge pull request 26,   the wave card, into main?' })); return '{"action": "run", "hand": "h1", "confident": true}'; }
      if (/which are open/.test(text)) { out.push(await t({ command: 'gh pr list', where: 'P1' })); return '{"action": "chat", "reply": "One is open: the wave card.", "confident": true}'; }
      if (/odd ones/.test(text)) { for (const a of [{ command: 'ls', where: 'S3' }, { command: 'ls', where: 'S9' }, { command: 'ls', where: 'P2' }, { command: ' ' }, { command: 'ls sleepy' }, { command: 'cat x' }, { command: 'ls', where: '/etc' }]) out.push(await t(a)); return '{"action": "run", "hand": "H9", "confident": true}'; }
      if (/NOBODY SPOKE[^]*Huddle ran `gh pr merge 26/.test(text)) { // woken after the command ran: it looks for itself, and (wrongly) tries the merge again
        const saw = await t({ command: 'gh pr view 26 --json state,mergedAt', where: 'S1' }); out.push(saw); out.push(await t({ command: 'gh pr merge 26 --squash', where: 'S1', ask: 'Merge it again?' }));
        if (/merge it again/.test(text)) return '{"action": "run", "hand": "H3", "confident": true}';
        return /"state":"MERGED"/.test(saw) ? '{"action": "chat", "reply": "Merged: pull request 26 is in main.", "confident": true}' : '{"action": "chat", "reply": "The command ended well, but GitHub still shows pull request 26 open.", "confident": true}'; }
      if (/NOBODY SPOKE/.test(text)) { out.push(await t({ command: 'rm -rf build', ask: 'Delete the build folder?' })); return '{"action": "chat", "reply": "The build folder is in the way.", "confident": true}'; }
      return '{"action": "chat", "reply": "ok", "confident": true}';
    }) };
    const q0 = sdkH.query; sdkH.query = (a) => { tools = Object.fromEntries(a.options.mcpServers.brain.tools.map(t => [t.name, (x) => t.handler(x).then(r => r.content[0].text)])); return q0(a); };
    const cH = chief.start({ sdk: sdkH, read: () => null, hand, onRead: (w) => looked.push(w), thread: { load: () => [], save: (l) => saved.push(l) } });
    let p = await cH.understand('merge that pull request', [here, landing, chat], {}, f2);
    ok('a command that only reads is run at once, in the folder of the session it names, and its output comes back', runs.length === 1 && runs[0][0] === 'gh pr list' && runs[0][1] === dir && /^Ran in .*: exit 0\.\n26\tThe wave card/.test(out[0]) && looked.some(w => w.kind === 'command' && w.name === 'gh pr list'), out[0]);
    ok('a command that changes something is NOT run; without the question for the user it is not even saved', runs.length === 1 && /^NOT run: "gh pr merge" is not known to only read, so it needs the user\'s yes\. Call run_command again/.test(out[1]), out[1]);
    ok('with the question it is saved under a label, and the agent is told to return the "run" move', /^NOT run: .*Saved as H1\.\n\nNow reply with \{"action": "run", "hand": "H1", "confident": true\}/.test(out[2]) && runs.length === 1, out[2]);
    ok('the plan carries the command as saved (command, folder, question), for Huddle to show and run after yes', p.action === 'run' && p.hand.command === 'gh pr merge 26 --squash' && p.hand.dir === dir && p.hand.ask === 'Merge pull request 26, the wave card, into main?' && p.ran.join() === 'gh pr list', p.hand);
    ok('a new agent would be told what was proposed, not that it was done', /you proposed the command `gh pr merge 26 --squash` and Huddle asked them "Merge pull request 26, the wave card, into main\?"/.test(saved[saved.length - 1].slice(-1)[0].did), saved[saved.length - 1]);
    out.length = 0; p = await cH.understand('which are open?', [here, landing, chat], {}, f2);
    ok('a question about the Mac: it reads with a command (a project folder by label) and answers itself', p.action === 'chat' && /wave card/.test(p.reply) && p.ran.join() === 'gh pr list' && runs[1][1] === dir && !p.hand, p);
    out.length = 0; runs.length = 0; p = await cH.understand('odd ones', [here, landing, chat], {}, f2);
    ok('what it cannot do it says in words: a browser chat or an unknown label has no folder, a folder that is gone, no command, a path instead of a label', /"Pricing ideas" has no folder on this Mac/.test(out[0]) && /"S9" is not a session or project folder/.test(out[1]) && /nope is not on this Mac any more/.test(out[2]) && out[3] === 'Give the command to run.' && /"\/etc" is not a session or project folder/.test(out[6]), out);
    ok('a read that took too long, or failed, comes back as that; with no "where" it runs in the home folder', /stopped, it took too long\.\n\(it printed nothing\)/.test(out[4]) && /exit 1\.\nno such thing/.test(out[5]) && runs[0][1] === require('node:os').homedir(), out.slice(4, 6));
    ok('a "run" move for a label that was never saved carries no command', p.action === 'run' && p.hand === null, p.hand);
    out.length = 0; runs.length = 0; p = await cH.happened(['Group 1 "Build" stopped: the build folder is in the way.'], [here, landing, chat], {}, f2);
    ok('woken with nobody speaking, a command that changes something is still only saved', runs.length === 0 && /^NOT run:/.test(out[0]) && p.action === 'chat', out[0]);
    // the eyes: after a command the user said yes to ended well, it is woken and checks the outcome with a read before anything is called done
    const ranLine = (more = '') => `The user said yes to "Merge pull request 26, the wave card, into main?". Huddle ran \`gh pr merge 26 --squash\` in ${dir}: it ended well. It printed: ✓ Squashed and merged pull request #26${more}`;
    out.length = 0; runs.length = 0; p = await cH.happened([ranLine()], [here, landing, chat], {}, f2);
    ok('woken after a command ran: it looks at the real state with a read, in that folder, which runs without a yes', runs.length === 1 && runs[0][0] === 'gh pr view 26 --json state,mergedAt' && runs[0][1] === dir && /^Ran in .*: exit 0\.\n\{"mergedAt"/.test(out[0]) && p.ran.join() === 'gh pr view 26 --json state,mergedAt', { runs, out: out[0] });
    ok('the outcome is true: what comes back is its checked sentence for the user', p.action === 'chat' && p.reply === 'Merged: pull request 26 is in main.', p);
    ok('during the check a command that needs a yes is not run, only saved', runs.length === 1 && /^NOT run: "gh pr merge" is not known to only read/.test(out[1]), out[1]);
    prState = '{"mergedAt":null,"state":"OPEN"}'; out.length = 0; runs.length = 0; p = await cH.happened([ranLine()], [here, landing, chat], {}, f2);
    ok('the command ended well but the outcome is NOT true: it says what it saw, not "done"', p.action === 'chat' && p.reply === 'The command ended well, but GitHub still shows pull request 26 open.' && runs.length === 1, p);
    out.length = 0; runs.length = 0; p = await cH.happened([ranLine(' (merge it again)')], [here, landing, chat], {}, f2);
    ok('a move it returns when woken is only a plan: nothing ran but the read, and the caller drops it', p.action === 'run' && runs.length === 1 && runs[0][0] === 'gh pr view 26 --json state,mergedAt', { action: p.action, runs });
    {
      const never = fake(() => new Promise(() => {})), cN = chief.start({ sdk: never, read: () => null, hand, thread: { load: () => [], save() {} } });
      let err = null; try { await cN.happened([ranLine()], [here], {}, f2, { timeout: 30 }); } catch (e) { err = e; }
      ok('a check that gets no answer in time throws "took too long", so the caller can say it could not check', err?.message === 'took too long' && !cN.busy(), err && err.message);
    }
    ok('it is told the rule: done means the outcome is true; after a command ran, check with a read and say what you saw', /DONE MEANS THE OUTCOME IS TRUE, not that a command ended well/.test(chief.SYSTEM) && /Look for yourself with a command that only reads/.test(chief.SYSTEM) && /says what you saw/.test(chief.SYSTEM) && /never call run_command with a command that needs a yes/.test(chief.SYSTEM));
    ok('it is told how the hand works: reads at once, the rest through the "run" move after a yes, never "done"', /HANDS\. You have one hand on the Mac itself/.test(chief.SYSTEM) && /\{"action": "run", "hand": "H2", "confident": true\}/.test(chief.SYSTEM) && /Never say it was done/.test(chief.SYSTEM));
    cH.close(); require('node:fs').rmSync(dir, { recursive: true, force: true });
  }
  // 14. errands (pipe/errands.js): an instruction passed to a session is followed until the outcome is true
  {
    const errands = require('./errands'), runs = [], saved = [], out = []; let prState = '{"state":"MERGED"}';
    const hand = { judge: require('./hand').judge, run: async (command, o) => { runs.push([command, o.cwd]); return { code: 0, out: prState, timedOut: false }; } };
    const dir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'huddle-chief-errand-'));
    const billing = { ...tempo, name: 'billing', state: 'asleep', needs: null, cwd: dir };
    let tools = null;
    const sdkE = { ...fake(async (text) => {
      if (/merge its pull request"$/.test(text)) return '{"action": "ask", "to": "S1", "message": "Merge your pull request.", "errand": true, "confident": true}';
      if (/what port/.test(text)) return '{"action": "ask", "to": "S1", "message": "What port do you use?", "confident": true}';
      if (/start one to fix/.test(text)) return '{"action": "new", "message": "fix the timer", "errand": "true", "confident": true}';
      if (/how are you/.test(text)) return '{"action": "chat", "reply": "Fine.", "errand": true, "outcome": "done", "confident": true}';
      if (/NOBODY SPOKE[^]*An errand you own/.test(text)) {
        if (/has since ended another turn[^]*lunch/.test(text)) return '{"action": "none", "outcome": "working"}';
        if (/has answered: "On it/.test(text)) return '{"action": "chat", "reply": "Billing has started on it. Nothing is merged yet.", "outcome": "working"}';
        const saw = await tools.run_command({ command: 'gh pr view 26 --json state', where: 'S1' }); out.push(saw);
        out.push(await tools.run_command({ command: 'gh pr merge 26 --squash', where: 'S1', ask: 'Merge pull request 26 myself?' }));
        if (/send it again/.test(text)) return '{"action": "ask", "to": "S1", "message": "Try again.", "errand": true, "confident": true}';
        return /MERGED/.test(saw) ? '{"action": "chat", "reply": "Merged: pull request 26 is in main.", "outcome": "done"}'
          : '{"action": "chat", "reply": "It could not merge: the branch is behind main. I can merge it myself if you say so.", "outcome": "not done"}'; }
      return '{"action": "chat", "reply": "ok", "confident": true}';
    }) };
    const q0 = sdkE.query; sdkE.query = (a) => { tools = Object.fromEntries(a.options.mcpServers.brain.tools.map(t => [t.name, (x) => t.handler(x).then(r => r.content[0].text)])); return q0(a); };
    const cE = chief.start({ sdk: sdkE, read: () => null, hand, thread: { load: () => [], save: (l) => saved.push(l) } });
    let p = await cE.understand('tell billing to merge its pull request', [billing, landing], {}, folders);
    ok('an instruction for a session comes back as the usual "ask", marked as an errand', p.action === 'ask' && p.to === billing && p.message === 'Merge your pull request.' && p.errand === true, p);
    ok('a new agent would be told that errand is its own', /you returned "ask" to "billing": "Merge your pull request\." \(an errand: yours until the outcome is true\)/.test(saved[saved.length - 1].slice(-1)[0].did), saved[saved.length - 1]);
    p = await cE.understand('ask billing what port it uses', [billing, landing], {}, folders);
    ok('a plain question to a session is not an errand', p.action === 'ask' && p.errand === false && !/errand/.test(saved[saved.length - 1].slice(-1)[0].did), p);
    p = await cE.understand('start one to fix the timer', [billing, landing], {}, folders);
    ok('a new session given a job can be an errand too', p.action === 'new' && p.errand === true);
    p = await cE.understand('how are you', [billing, landing], {}, folders);
    ok('no other move can be an errand, and "outcome" is read as written', p.action === 'chat' && p.errand === false && p.outcome === 'done');
    const m = { id: 'm1', text: 'Merge your pull request.', to: { id: 'id-tempo', name: 'billing' }, errand: errands.start('tell billing to merge its pull request') };
    const wake = (ev) => cE.happened(errands.lines(m, ev), [billing, landing], {}, folders);
    p = await wake({ kind: 'answer', text: 'Done, I merged it.' });
    ok('woken with the session\'s answer: it is given the user\'s words, what was sent and what the session said', /NOBODY SPOKE[^]*An errand you own\. The user said: "tell billing to merge its pull request"\. Huddle sent session "billing" this: "Merge your pull request\."\n- "billing" has answered: "Done, I merged it\."\n- Nobody has told the user how the errand went\. An answer is not the outcome/.test(last(sdkE)), last(sdkE));
    ok('it looks for itself with a read in the session\'s folder, and says what it saw: done', runs.length === 1 && runs[0][0] === 'gh pr view 26 --json state' && runs[0][1] === dir && p.action === 'chat' && p.reply === 'Merged: pull request 26 is in main.' && p.outcome === 'done' && p.ran.length === 1, p);
    ok('woken about an errand, a command that needs a yes is not run, only saved', runs.length === 1 && /^NOT run: "gh pr merge" is not known to only read/.test(out[1]), out[1]);
    prState = '{"state":"OPEN"}'; runs.length = 0; p = await wake({ kind: 'answer', text: 'I can\'t merge: the branch is behind main.' });
    ok('the session could not: not done, why, and what it would do next (in words only)', p.action === 'chat' && /^It could not merge: the branch is behind main\. I can merge it myself if you say so\.$/.test(p.reply) && p.outcome === '' && runs.length === 1, p);
    p = await wake({ kind: 'answer', text: 'On it.' });
    ok('"on it" is not done: it says so and keeps the errand ("working")', p.action === 'chat' && p.outcome === 'working' && /Nothing is merged yet/.test(p.reply), p);
    p = await wake({ kind: 'turn', text: 'Back from lunch.', heard: true });
    ok('a later turn is put to it as one, with whether the user already heard it; nothing to say is "none"', /"billing" has since ended another turn\. It said: "Back from lunch\." \(The user sent it something else themselves and Huddle already read this answer to them/.test(last(sdkE)) && p.action === 'none' && p.outcome === 'working', last(sdkE));
    runs.length = 0; p = await wake({ kind: 'answer', text: 'It failed (send it again).' });
    ok('a move it returns when woken is only a plan: nothing ran but the read, and the caller drops it', p.action === 'ask' && runs.length === 1 && runs[0][0] === 'gh pr view 26 --json state', { action: p.action, runs });
    ok('it is told what an errand is, how it is woken, what to reply, and that woken it only speaks', /ERRANDS\. When the user has you tell a session to DO something/.test(chief.SYSTEM) && /"errand": true/.test(chief.SYSTEM) && /A plain question to a session[^\n]*is not an errand/.test(chief.SYSTEM) && /An answer is not the outcome/.test(chief.SYSTEM) && /"done": you saw/.test(chief.SYSTEM) && /"not done":/.test(chief.SYSTEM) && /"working":/.test(chief.SYSTEM) && /Woken like this you only SPEAK/.test(chief.SYSTEM));
    cE.close(); require('node:fs').rmSync(dir, { recursive: true, force: true });
  }
  // 15. know-how (pipe/know-how, ~/Huddle/know-how): the brain is told which notes there are, reads one with its hand, and follows it
  {
    const fs = require('node:fs'), path = require('node:path'), theHand = require('./hand');
    const mine = path.join(HOME, 'know-how'), shipped = path.join(__dirname, 'know-how'); fs.mkdirSync(mine, { recursive: true });
    fs.writeFileSync(path.join(mine, 'deploy the site.md'), '\n# Deploying the site: how the site goes live\n\nRun the deploy.\n');
    fs.writeFileSync(path.join(mine, 'api tokens.md'), '# Where the tokens are\n'); fs.writeFileSync(path.join(mine, 'notes.txt'), 'not a note'); fs.writeFileSync(path.join(mine, "it's.md"), '# odd name\n');
    let list = chief.knowHow();
    const clean = list.find(k => k.name === 'clean-up-sessions'), deploy = list.find(k => k.name === 'deploy the site');
    ok('the notes shipped with Huddle and the user\'s own are listed: a name, its first line, and the command that reads it', !!clean && /^Cleaning up sessions: /.test(clean.about) && clean.read === `cat ${path.join(shipped, 'clean-up-sessions.md')}` && !!deploy && deploy.about === 'Deploying the site: how the site goes live' && deploy.read === `cat '${path.join(mine, 'deploy the site.md')}'`, list);
    ok('every listed note is read by a command that runs freely, with a full path and nothing for the shell to fill in', list.length >= 2 && list.every(k => theHand.judge(k.read).free && !/[$~]/.test(k.read) && path.isAbsolute(k.read.replace(/^cat '?/, ''))), list);
    ok('a note the hand would ask about (its name touches keys, or has a quote) is left out, and so is a file that is not a note', !list.some(k => /tokens|notes|it's/.test(k.name)), list.map(k => k.name));
    fs.writeFileSync(path.join(mine, 'clean-up-sessions.md'), '# Cleaning up sessions, my way\n');
    list = chief.knowHow();
    ok('a note of the user\'s with the same file name replaces the shipped one', list.filter(k => k.name === 'clean-up-sessions').length === 1 && list.find(k => k.name === 'clean-up-sessions').read === `cat ${path.join(mine, 'clean-up-sessions.md')}`, list);
    fs.rmSync(path.join(mine, 'clean-up-sessions.md'));

    const runs = [], out = [], saved = []; let tools = null;
    const hand = { judge: theHand.judge, run: async (command, o) => { runs.push([command, o.cwd]); return /^cat /.test(command) ? theHand.run(command, o) : { code: 0, out: '2026-12-29T02:00:00Z\naaaa1111\tdone\t2026-12-01T00:22\t-\tinstaller\nbbbb2222\tdone\t2026-12-20T10:00\t-\ttimeline screen\ncccc3333\tworking\t2026-12-29T01:59\t-\tbilling', timedOut: false }; } };
    const jq = `date -u +%FT%TZ; jq -r '[(input_filename | split("/")[-2]), .state, .updatedAt[0:16], (if .worktreePath then "working-copy" else "-" end), .name] | @tsv' .claude/jobs/*/state.json`;
    const rm = 'claude rm aaaa1111; claude rm bbbb2222';
    const sdkK = { ...fake(async (text) => {
      if (/clean up my sessions/.test(text)) { const read = (/^  (cat .*clean-up-sessions\.md)$/m.exec(text) || [])[1]; out.push(await tools.run_command({ command: read })); out.push(await tools.run_command({ command: jq })); out.push(await tools.run_command({ command: rm, ask: 'Remove 2 finished sessions that have been quiet for over a day, installer and timeline screen?' })); return '{"action": "run", "hand": "H1", "confident": true}'; }
      return '{"action": "chat", "reply": "ok", "confident": true}';
    }) };
    const q0 = sdkK.query; sdkK.query = (a) => { tools = Object.fromEntries(a.options.mcpServers.brain.tools.map(t => [t.name, (x) => t.handler(x).then(r => r.content[0].text)])); return q0(a); };
    const cK = chief.start({ sdk: sdkK, read: () => null, hand, thread: { load: () => [], save: (l) => saved.push(l) } });
    let p = await cK.understand('clean up my sessions', who, {}, folders);
    const first = sdkK.seen.got[0];
    ok('with the first thing said the agent is given the list of notes, each with the command that reads it, and the home folder', /\n\nKnow-how: notes on how a job is done on this Mac\. [^\n]*read the note first[^\n]*\n- clean-up-sessions: Cleaning up sessions: [^\n]+\n  cat \/[^\n]*\/pipe\/know-how\/clean-up-sessions\.md\n- deploy the site: Deploying the site: how the site goes live\n  cat '[^\n]*deploy the site\.md'\nThe home folder is \/[^\n]+\. run_command with no "where" runs there\.\n\n/.test(first) && !/tokens/.test(first), first);
    ok('it reads the note with its hand at once (a read), and gets the whole note', runs[0][0] === `cat ${path.join(shipped, 'clean-up-sessions.md')}` && /^Ran in .*: exit 0\.\n# Cleaning up sessions/.test(out[0]) && /What this cannot do yet/.test(out[0]) && !/left out\) …/.test(out[0]), out[0].slice(0, 200));
    ok('the read the note teaches runs at once in the home folder; the removal is NOT run, it is saved for one yes', runs.length === 2 && runs[1][0] === jq && runs[1][1] === require('node:os').homedir() && /^Ran in /.test(out[1]) && /^NOT run: "claude rm aaaa1111" is not known to only read, so it waits for the user's yes\. Saved as H1\./.test(out[2]), out[2]);
    ok('the plan is ONE command for all of them, with the question that says how many and names them', p.action === 'run' && p.hand.command === rm && p.hand.dir === require('node:os').homedir() && /^Remove 2 finished sessions .*installer and timeline screen\?$/.test(p.hand.ask) && p.ran.length === 2, p.hand);
    await cK.understand('thanks', who, {}, folders);
    ok('the list is sent once, not with every thing said', !/Know-how/.test(last(sdkK)), last(sdkK));
    fs.writeFileSync(path.join(mine, 'release.md'), '# Releasing: tag, build, publish\n');
    await cK.understand('and now?', who, {}, folders);
    ok('a note that is added is told with the next thing said', /Know-how: [^]*\n- release: Releasing: tag, build, publish\n  cat /.test(last(sdkK)), last(sdkK));
    cK.close();
    const none = fake(() => '{"action": "chat", "reply": "ok", "confident": true}'), cN = chief.start({ sdk: none, read: () => null, know: () => [], thread: { load: () => [], save() {} } });
    await cN.understand('hello', who, {}, folders);
    ok('no notes: nothing is said of know-how', !/Know-how/.test(none.seen.got[0]), none.seen.got[0]); cN.close();
    ok('it is told the hand is for any job a command can do, and what to do before saying it cannot', /It is for ANY job on this Mac that a shell command can do and no move above does/.test(chief.SYSTEM) && /BEFORE YOU SAY "I can't": ask yourself whether a few reads and then one command could do it/.test(chief.SYSTEM) && /If a note under "Know-how" covers the job, read that note first/.test(chief.SYSTEM) && /A chain joined with ; or && is one command and takes one yes/.test(chief.SYSTEM));
    ok('…that a question about many things says how many and names a few, and that a chain is checked even when it did not end well', /the question says how many and names a few/.test(chief.SYSTEM) && /Keep it under 200 characters/.test(chief.SYSTEM) && /A chain is checked the same way even when it did not end well/.test(chief.SYSTEM) && /One command per yes/.test(chief.SYSTEM) && /Huddle's code decides which is which, not you/.test(chief.SYSTEM));
  }
  require('node:fs').rmSync(HOME, { recursive: true, force: true });

  console.log(`\n${n} checks passed`);
})().catch(e => { console.error('\nFAILED:', e.message); process.exit(1); });
