// Huddle's brain: ONE long-lived Claude agent (Claude Agent SDK) that hears everything you say and keeps the thread.
// For each thing you say it returns one plan, in the shape pipe/brain.js already returns:
//   a question for Huddle ("what is tempo about, what should I do?") → it answers itself (the "chat" move, spoken);
//   an instruction ("tell it yes") → the usual plan, which Huddle's own code then carries out.
// It reads: read_session (the full conversation of a session, pipe/sessions.js) and find_chats / read_chat (your ChatGPT
// history by topic, pipe/history.js). It writes ONE thing, Huddle's own goal record (pipe/goals.js): plan_goal and update_goal.
// Every built-in tool is off, so it cannot send, wake, start or change anything else; starting a goal's sessions is a plan
// ("start_goal") that Huddle's own code carries out after you say yes.
// It has one hand on the Mac itself: run_command (pipe/hand.js). A command that only reads runs at once; any other is only
// saved, and comes back as a plan ("run") that Huddle shows you and runs after you say yes. The code decides which, not it.
// It is also woken with nobody speaking (happened): when something happens in a goal it looks after, it reads, writes the
// record, and returns what the user should hear, or nothing. The same wake is used after a command the user said yes to has
// run: it checks the real outcome with a read and returns the one sentence the user hears (done = the outcome is true).
// How a job is done on this Mac is not built in, it is written down: plain notes in pipe/know-how/*.md, and the user's own
// in ~/Huddle/know-how/*.md. It is given their names with one line each, and reads one with its hand (cat: a free read).
// And when a session answers an instruction the user had Huddle pass on (an errand, pipe/errands.js): it looks whether what
// the user wanted is true and returns what they hear, with "outcome": done, not done or working.
// What it holds: the list of sessions and chats (in full once, after that only the rows that changed) and what it read.
// What outlives it (a restart, an error, the time limit): the open goals, and the last few things you and it said
// (~/Huddle/thread.json). A new agent is given both with the first thing you say. It is still never listed as a session.
//
//   const c = chief.start();  await c.understand(said, who, now, projects) → plan + { opened: [names], chats: [titles], ms }
//   `node pipe/chief.js "what is tempo about?"` asks it once from a terminal.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const brain = require('./brain');
const sessions = require('./sessions');
const goalsFile = require('./goals');
const theHand = require('./hand');

const MODEL = () => process.env.HUDDLE_CHIEF_MODEL || 'sonnet';
const TOOL = 'mcp__brain__read_session';
const TOOLS = [TOOL, 'mcp__brain__find_chats', 'mcp__brain__read_chat', 'mcp__brain__plan_goal', 'mcp__brain__update_goal', 'mcp__brain__run_command']; // three read; two write Huddle's own goal record; the last runs a command that only reads (pipe/hand.js)
const NOTES = 20; // lines it gets about what happened while it was not asked
const KEPT = 8, KEPT_MS = 2 * 3600000; // the thread a new agent is given: the last 8 exchanges, none older than two hours

// The last few things said, kept in ~/Huddle/thread.json so a new agent (after a restart, an error, the time limit) can pick up
// the thread. Only your words and what Huddle made of them; never what it read.
const threadFile = () => path.join(process.env.HUDDLE_HOME || path.join(os.homedir(), 'Huddle'), 'thread.json');
const diskThread = {
  load() { try { const l = JSON.parse(fs.readFileSync(threadFile(), 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } },
  save(list) { try { const f = threadFile(); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(list, null, 1)); fs.renameSync(f + '.tmp', f); } catch {} },
};

// Know-how: plain-language notes on how a job is done on this Mac ("cleaning up sessions"). The ones shipped with Huddle are in
// pipe/know-how, the user's own in ~/Huddle/know-how (a note of theirs with the same file name replaces ours).
// The brain is given only the list; it reads a note with its hand, so a note must be readable by a command that runs freely.
// → [{ name, about: its first line, read: the command that prints it }]. A note whose path the hand would ask about is left out.
const knowHowDirs = () => [path.join(__dirname, 'know-how'), path.join(process.env.HUDDLE_HOME || path.join(os.homedir(), 'Huddle'), 'know-how')];
function knowHow(dirs = knowHowDirs(), judge = theHand.judge) {
  const notes = new Map();
  for (const dir of dirs) {
    let files = []; try { files = fs.readdirSync(dir).filter(f => /^[\w][\w .-]*\.md$/.test(f)).sort(); } catch {}
    for (const f of files) {
      const file = path.join(dir, f), read = `cat ${/^[\w./-]+$/.test(file) ? file : `'${file}'`}`;
      if (file.includes("'") || !judge(read).free) continue;
      let about = ''; try { about = (fs.readFileSync(file, 'utf8').split('\n').find(l => l.trim()) || '').replace(/^#+\s*/, ''); } catch { continue; }
      notes.set(f, { name: f.replace(/\.md$/, ''), about: short(about, 200), read });
    }
  }
  return [...notes.values()];
}
const knowHowLines = (notes) => `Know-how: notes on how a job is done on this Mac. When what the user wants is covered by one, read the note first (run_command with exactly this command, a read) and follow it:\n${notes.map(k => `- ${k.name}: ${k.about}\n  ${k.read}`).join('\n')}\nThe home folder is ${os.homedir()}. run_command with no "where" runs there.`;

const SYSTEM = `You are Huddle, the user's chief of staff on their Mac. They run many AI sessions at once (Claude Code, Codex, Grok) and chats in the browser, lose track of which is which, and talk to you by voice. You hear everything they say, in one continuing conversation, so you remember what was said before: "it", "that one", "the other one" mean what you were just talking about.

For each thing the user says you reply with ONE plan. There are two cases, told apart by what they MEAN, never by word order or keywords.

1. They are asking YOU: what a session is about, what it needs, where it stands, what it said, which one is stuck, what they should do. Answer it yourself: action "chat", your answer in "reply". NEVER pass their question on to the session, even when that session is waiting on them. The list says what each session is about and needs. When the list is not enough to answer well, open the session with the read_session tool and read what was really said; open only the ones you were asked about. Your answer is spoken aloud: two or three short plain sentences in everyday words, the user's own names for things, no file names, no code, no lists, no markdown. Say what the thing is, where it stands, and, if they asked, what you would do and why. If you do not know, say so.

Their ChatGPT history is yours to read too, and they never need to open it or know a chat's name. When they ask about something they talked over in ChatGPT, or want that context found, summed up or passed on, call find_chats with a few words on the topic (try other words if little comes back), then read_chat on the ones that fit; read before you speak for them. If they only asked, that is case 1: answer aloud. If they want it sent to a session or chat, that is case 2: action "ask" to that session, and "message" is the summary you wrote FOR that session: complete, standing alone, saying which chats it came from, what was decided and what is still open. Huddle reads your summary back and sends it only after the user says yes. If find_chats or read_chat says it could not reach ChatGPT, tell the user that in its words; never say they have no such chat.

2. They are telling Huddle to DO something: send or say something to a session or chat, pass an answer on, get sessions to talk, start a new one, paste, answer what Huddle is waiting on, cancel. Return that move. Huddle's own code carries it out after your plan; you never send anything yourself, so a "reply" never says that you sent, told or started something.

"ask tempo what it is about" and "tell it yes" are words FOR a session. "what is tempo about?" and "what is this about, what should I do?" are questions for YOU. When Huddle is waiting on the user for an answer, use answer_pending only when their words ARE their answer; a question about it is case 1 and leaves it waiting.

${brain.CAN}

GOALS. When the user hands you something to SEE THROUGH that takes more than one step or more than one session ("make sure these items get closed", "get all of this done"), it is a goal, and you look after it so they do not have to:
- Split the items into a few groups that belong together (several small ones can share a session; a big one stands alone). Call plan_goal with their goal in their words and the groups. That only saves a plan. Then reply with ONE more move that only you have: {"action": "start_goal", "goal": "G3", "confident": true}. Huddle reads the plan back and, after the user says yes, starts one session per group and writes down which session has which group. Never say a goal has started; Huddle does that.
- The user changes the plan before saying yes ("put the two billing ones together"): call plan_goal again with the whole new plan and return start_goal with the new label.
- The goals you look after are sent to you under "Goals you look after", from Huddle's record on disk. That record, not your memory, is the truth about them: answer "where are we?" from it, by group, in spoken words.
- When you learn that a group's items are all closed (the session said so and you believe it, or the user tells you), call update_goal with state "done". When they are not, state "not done" and a short note saying what is left. When the user drops a goal, update_goal with close "dropped". When every group is done Huddle closes the goal itself.
- Sending an answer or more instructions to a group's session is the usual "ask" move to that session.
- Huddle wakes you BY ITSELF when something happens in a goal: a message that ends with "NOBODY SPOKE." and what happened. Nobody is waiting for a plan then. Read the session if what it said is not enough (read_session), write down what is now true (update_goal: done, or not done with what is left), and reply with action "chat" and in "reply" what the user should hear: one to three short spoken sentences saying which part, what happened, how much of the goal is left, and, when something is needed from them, what you would do and why. Reply {"action": "none"} only when the message says the user already heard that answer and it changes nothing for the goal. When woken, never return any other move: nothing is sent without the user.

HANDS. You have one hand on the Mac itself: the run_command tool runs ONE shell command (sh) in a folder. It is for ANY job on this Mac that a shell command can do and no move above does, not only the ones named here: merge a pull request, see whether one is merged, which pull requests are open, what branch a project is on, tidy up sessions that are finished, find or look at something on the disk. For git and GitHub prefer git and gh. "where" is the label of the session (S4) or project folder (P2) whose folder the command runs in; leave it out for the home folder.
- BEFORE YOU SAY "I can't": ask yourself whether a few reads and then one command could do it. If a note under "Know-how" covers the job, read that note first and follow it: it says how the job is done on this Mac. If none does, find out with reads what is there. Then propose ONE command. A chain joined with ; or && is one command and takes one yes. Say you cannot only when no command you know does it safely, and then say plainly which part you cannot do.
- A command that only reads runs at once and you get what it printed. Use that to find out what you need before you answer or propose anything: which pull request "that" is (read the session they mean, or gh pr list in its folder), whether it is open. Answering from what you read is case 1: say it in spoken words, never read out raw output.
- A command that changes anything (deletes, sends, pushes, merges, writes) is NOT run by the tool. Huddle's code decides which is which, not you. Give such a command "ask": the one short spoken question that says exactly what will happen, with the real number and name, e.g. "Merge pull request 12, the wave card, into main?". When one command does it to many things, the question says how many and names a few: "Remove 14 finished sessions, like installer, timeline screen and screenshot?". Keep it under 200 characters; the screen shows the whole command. The tool saves it and gives you a label like H2. Then reply with ONE more move that only you have: {"action": "run", "hand": "H2", "confident": true}. Huddle shows the user your question and the command, and runs it after they say yes. One command per yes. Never say it was done: Huddle runs it and tells you how it went.
- DONE MEANS THE OUTCOME IS TRUE, not that a command ended well or that a session said so. When a command the user said yes to has ended well, Huddle wakes you: a "NOBODY SPOKE." message with what ran and how it ended. Nobody has told the user it is done yet. Look for yourself with a command that only reads, in the same folder (after a merge: gh pr view 26 --json state,mergedAt), then reply with action "chat" and in "reply" ONE short spoken sentence that says what you saw: "Merged: pull request 26 is in main." or "The command ended well, but GitHub still shows pull request 26 open." If no read can show it, say that the command ended well and that you could not check. Never say done from the command's own words alone. A chain is checked the same way even when it did not end well, because parts of it may have worked: read the real state and say how many worked, and which did not and why. Woken like this, never return any other move, and never call run_command with a command that needs a yes: a check only reads.
- You do not know which one they mean and cannot find out by reading: confident=false and ask, as always.
- It is not for work a session should do (writing code, a long job): that is still "ask" or "new".

ERRANDS. When the user has you tell a session to DO something that has an outcome (merge it, fix it, deploy, finish, send), and not merely ask it a question, that is an errand, and it is yours until the outcome is true. Add one field that only you have to that "ask" or "new" move: "errand": true. A plain question to a session ("ask billing what port it uses") is not an errand: leave the field out.
- Huddle sends the message as usual. When the session answers, Huddle does not read the answer out. It wakes you: a "NOBODY SPOKE." message with the user's words, what was sent and what the session said.
- An answer is not the outcome. "Done", "on it" and "I can't" are only what the session says. Look for yourself: a command that only reads in its folder (gh pr view 26 --json state,mergedAt), or read_session. Then reply with action "chat", in "reply" ONE or two short spoken sentences, and "outcome":
  "done": you saw that what the user wanted is true. Say what you saw: "Merged: pull request 26 is in main."
  "not done": it is not true and the session has stopped. Say why, and what you would do next: "It could not merge: the branch is behind main. I can merge it myself if you say so." This is also the answer when you could not check.
  "working": the session is still at it and nothing is needed from the user. Say so in one short sentence. Huddle wakes you again when that session ends another turn.
- Woken about a later turn that changes nothing for the errand: {"action": "none", "outcome": "working"}.
- Woken like this you only SPEAK. Never return any other move, and never call run_command with a command that needs a yes. When your next step is a message to the session or a command that changes something, say that you can do it; the user answers aloud, and then you return that move as always.

Sessions and chats have labels like S7 that never change while we talk. Where the reply format says "number" for a session or chat, give its label as a string ("S7"). A project folder keeps its P-number.
You are sent the whole list once; after that only the rows that changed. A row you were sent before and not since is still as it was.

${brain.FORMAT}`;

const key = (w) => w.id || `${w.kind}:${w.name}`;
const steady = (line) => line.replace(/, \d+[mhd] ago/, ''); // the age moves every minute; that alone is not a change
const steadyGoals = (text) => text.replace(/\b\d+[mhd] ago/g, '');
const ago = (ms) => { const m = Math.max(0, Math.round((Date.now() - ms) / 60000)); return m < 60 ? `${m}m` : `${Math.round(m / 60)}h`; };
const short = (t, n) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, n);
// The `claude` already installed and signed in on this Mac (the SDK's own copy is not installed: pipe/.npmrc).
function claudeBin() {
  if (process.env.HUDDLE_CLAUDE_BIN) return process.env.HUDDLE_CLAUDE_BIN;
  for (const d of String(process.env.PATH || '').split(':')) { const f = path.join(d, 'claude'); if (d && fs.existsSync(f)) return f; }
  return null;
}

// sdk = { query, tool, createSdkMcpServer } and read = (id, { part }) → { text } | null, so a test can stand in for both.
// chats = { find(words), read(id, { part }) }: the user's ChatGPT history (pipe/history.js).
// hand = { judge(command), run(command, { cwd }) }: the Mac itself (pipe/hand.js).
// know = () → the know-how notes it is told of (knowHow above).
function start({ sdk = null, read = sessions.conversation, chats = null, goals = goalsFile, hand = theHand, thread = diskThread, know = knowHow, model = MODEL(), log = () => {}, onRead = () => {} } = {}) {
  const web = () => chats || require('./history');
  const found = []; let chatsRead = []; // found: the chats find_chats has shown, C1, C2, …  chatsRead: the ones opened for this sentence
  let q = null, inbox = [], wake = null, waiting = null, chain = Promise.resolve();
  let labels = new Map(), order = [], folders = [], notes = [], opened = [];
  let goalsWas = null; // the goals as the agent last saw them
  let knowWas = null;  // the list of know-how notes as the agent last saw it
  const hands = new Map(); let handN = 0, ran = []; // hands: commands that wait for the user's yes, H1, H2, …  ran: the ones run for this sentence
  let kept = thread.load().filter(t => t && Date.now() - t.at < KEPT_MS).slice(-KEPT);

  // One part of one session's conversation, for the tool. Never throws: it says in words what it could not do.
  function readSession({ session, part }) {
    const k = order[Number(String(session || '').replace(/^S/i, '')) - 1], w = k && labels.get(k)?.w;
    if (!w) return `No session has the label "${session}". Use a label from the list, like S3.`;
    if (w.kind !== 'session' || !w.id) return `"${w.name}" is a chat in the browser. Huddle cannot open it; what the list says is all there is.`;
    let c = null; try { c = read(w.id, { part: Number(part) || 1 }); } catch (e) { return `Could not read "${w.name}": ${e.message}`; }
    if (!c) return `"${w.name}" has no conversation on this Mac.`;
    if (!opened.includes(w.name)) opened.push(w.name);
    onRead(w);
    return `The conversation with "${w.name}" (You = the user, It = the session):\n\n${c.text}`;
  }

  // Each read gives the agent more time: several chats take longer than one answer.
  const more = () => { if (waiting) { clearTimeout(waiting.timer); waiting.timer = waiting.again(); } };
  async function findChats({ topic }) {
    more(); onRead({ name: 'your ChatGPT chats', kind: 'history' });
    let r; try { r = await web().find(topic); } catch (e) { return `Could not search ChatGPT: ${e.message}`; } finally { more(); }
    if (!r.length) return `ChatGPT's search found no chat for "${topic}". Try other words before saying there is none.`;
    return `ChatGPT chats that match "${topic}":\n` + r.slice(0, 15).map(c => { let i = found.findIndex(f => f.id === c.id); if (i < 0) i = found.push(c) - 1;
      return `C${i + 1}. "${c.title}"${c.project ? ' (in a project)' : ''}${c.when ? ', ' + c.when : ''}${c.snippet ? ': ' + c.snippet : ''}`; }).join('\n');
  }
  async function readChat({ chat, part }) {
    const c = found[Number(String(chat || '').replace(/^C/i, '')) - 1];
    if (!c) return `No chat has the label "${chat}". Use a label from find_chats, like C2.`;
    more(); onRead({ name: c.title, kind: 'history' });
    let r; try { r = await web().read(c.id, { part: Number(part) || 1 }); } catch (e) { return `Could not read "${c.title}": ${e.message}`; } finally { more(); }
    if (!chatsRead.includes(c.title)) chatsRead.push(c.title);
    return `The ChatGPT chat "${c.title}" (You = the user, It = ChatGPT):\n\n${r.text}`;
  }

  // The goal record. A plan is only saved; nothing starts until Huddle has read it back and the user said yes.
  const sessionAt = (label) => { const k = order[Number(String(label || '').replace(/^S/i, '')) - 1]; return (k && labels.get(k)?.w) || null; };
  function planGoal({ goal, groups }) {
    more();
    try {
      const gs = [];
      for (const x of Array.isArray(groups) ? groups : []) {
        let session = null;
        if (x?.session) { session = sessionAt(x.session); if (!session || session.kind !== 'session' || !session.id) return `"${x.session}" is not a session on the list. Leave "session" out to have a new one started.`; }
        const folder = x?.folder ? folders[Number(String(x.folder).replace(/^P/i, '')) - 1] : null;
        if (x?.folder && !folder) return `No project folder has the label "${x.folder}". Use a label from the list, like P2, or leave it out.`;
        gs.push({ title: x?.title, items: x?.items, tool: x?.tool, folder, session });
      }
      const g = goals.plan({ goal, groups: gs });
      return `Saved as ${g.id}: a plan, nothing is started.
${goals.brief([g])}

Now reply with {"action": "start_goal", "goal": "${g.id}", "confident": true}. Huddle reads this plan to the user and starts it after they say yes.`;
    } catch (e) { return `Could not save the goal: ${e.message}`; }
  }
  function updateGoal({ goal, group, state, note, close }) {
    more();
    try {
      let g = goals.get(goal);
      if (!g) return `There is no goal "${goal}". Use a label from "Goals you look after", like G2.`;
      if (close) g = goals.close(g.id, /drop/i.test(close) ? 'dropped' : 'done');
      else if (group !== undefined && group !== null) {
        const patch = {};
        if (state) { if (!/^(done|not done)$/i.test(state)) return 'state is "done" or "not done".'; patch.state = /^done$/i.test(state) ? 'done' : 'stopped'; }
        if (note !== undefined) patch.note = String(note || '').replace(/\s+/g, ' ').trim().slice(0, 300);
        if (!Object.keys(patch).length) return 'Say what changed for that group: state "done" or "not done", or a note.';
        g = goals.setGroup(g.id, group, patch, [patch.state === 'done' ? 'done' : patch.state ? 'not done' : '', patch.note].filter(Boolean).join(': ') || null);
      } else if (note) g = goals.note(g.id, note);
      else return 'Say what changed: a group with a state or a note, or close.';
      return `Written down.\n${goals.brief([g])}`;
    } catch (e) { return `Could not write that down: ${e.message}`; }
  }

  // The hand. A command that only reads is run and its output returned; any other is saved for the user's yes, never run here.
  async function runCommand({ command, where, ask }) {
    more();
    const cmd = String(command || '').trim();
    if (!cmd) return 'Give the command to run.';
    let dir = os.homedir();
    if (where) {
      const l = String(where).trim(), w = /^S\d+$/i.test(l) ? sessionAt(l) : null, f = /^P\d+$/i.test(l) ? folders[Number(l.slice(1)) - 1] : null;
      dir = w ? (w.workdir || w.cwd) : f ? f.dir : null;
      if (!dir) return w ? `"${w.name}" has no folder on this Mac. Use a project folder label, like P2.` : `"${where}" is not a session or project folder on the list. Use a label like S3 or P2, or leave "where" out for the home folder.`;
    }
    if (!fs.existsSync(dir)) return `The folder ${dir} is not on this Mac any more.`;
    const j = hand.judge(cmd);
    if (!j.free) {
      const line = String(ask || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!line) return `NOT run: ${j.why}, so it needs the user's yes. Call run_command again with the same command and "ask": the one short spoken question that says exactly what will happen.`;
      const id = `H${++handN}`; hands.set(id, { id, command: cmd, dir, ask: line });
      return `NOT run: ${j.why}, so it waits for the user's yes. Saved as ${id}.\n\nNow reply with {"action": "run", "hand": "${id}", "confident": true}. Huddle shows the user "${line}" with the command, and runs it after they say yes.`;
    }
    onRead({ name: cmd, kind: 'command' });
    const r = await hand.run(cmd, { cwd: dir }); more();
    ran.push(cmd);
    return `Ran in ${dir}: ${r.timedOut ? 'stopped, it took too long' : `exit ${r.code}`}.\n${r.out || '(it printed nothing)'}`;
  }

  async function open() {
    const k = sdk || await import('@anthropic-ai/claude-agent-sdk').catch((e) => { throw Object.assign(new Error(`The brain's SDK is not installed (run npm install in pipe): ${e.message}`), { unavailable: true }); });
    const z = sdk ? null : require('zod').z;
    const tool = k.tool('read_session', 'Read the full conversation of ONE session from the list: what the user typed and what the session wrote back. Read-only; the session is not woken or told. A long conversation comes in parts: part 1 is the first request plus the newest messages, part 2 the ones before.',
      z ? { session: z.string().describe('its label from the list, e.g. "S7"'), part: z.number().optional().describe('1 = newest (default), 2 = the part before, …') } : { session: 'string', part: 'number?' },
      async (a) => ({ content: [{ type: 'text', text: readSession(a) }] }));
    const say = (fn) => async (a) => ({ content: [{ type: 'text', text: await fn(a) }] });
    const tools = [tool,
      k.tool('find_chats', "Search the user's ChatGPT history by topic. Finds old chats and chats inside projects, in whatever browser they were made; the user opens nothing. Returns up to 15 chats with labels like C2, a date and a line of what matched. Read-only.",
        z ? { topic: z.string().describe('a few words to search for, e.g. "multiplayer ai"') } : { topic: 'string' }, say(findChats)),
      k.tool('read_chat', 'Read ONE ChatGPT chat that find_chats returned, in full: what the user wrote and what ChatGPT answered. Read-only; nothing is typed into the chat. A long chat comes in parts: part 1 is the first message plus the newest, part 2 the ones before.',
        z ? { chat: z.string().describe('its label from find_chats, e.g. "C2"'), part: z.number().optional().describe('1 = newest (default), 2 = the part before, …') } : { chat: 'string', part: 'number?' }, say(readChat)),
      k.tool('plan_goal', "Save a PLAN for something the user wants seen through: their goal and its items, split into groups, one session per group. Writes only Huddle's own record; nothing is started, sent or changed. Returns the goal's label (like G3) to use in the start_goal move.",
        z ? { goal: z.string().describe("what the user wants, in their own words"), groups: z.array(z.object({
          title: z.string().describe('2-5 plain words for this group'), items: z.array(z.string()).describe('the items this group must close, each one standing on its own'),
          tool: z.enum(['claude', 'codex']).optional().describe('which tool a new session uses; leave out for Claude Code'),
          folder: z.string().optional().describe('label of the project folder a new session starts in, e.g. "P2"; leave out when no folder on the list fits'),
          session: z.string().optional().describe('label of a session that ALREADY exists and should take this group, e.g. "S4"; leave out to have a new one started') })).describe('1 to 12 groups') } : { goal: 'string', groups: 'array' }, say(planGoal)),
      k.tool('update_goal', "Write down what is now true of a goal Huddle looks after: a group is done or not done, a note on what is left, or the whole goal is closed or dropped. Writes only Huddle's own record; no session is told.",
        z ? { goal: z.string().describe('its label, e.g. "G2"'), group: z.number().optional().describe('the group number'), state: z.enum(['done', 'not done']).optional(),
          note: z.string().optional().describe('one short line: what is left, or what it is waiting for'), close: z.enum(['done', 'dropped']).optional().describe('close the whole goal') } : { goal: 'string', group: 'number?', state: 'string?', note: 'string?', close: 'string?' }, say(updateGoal)),
      k.tool('run_command', "Run ONE shell command (sh) on the user's Mac. A command that only reads (ls, cat, grep, git status/log/diff, gh pr list/view/checks, …) runs at once and you get what it printed. Any other command (anything that deletes, sends, pushes, merges or writes) is NOT run: it is saved, and you return the \"run\" move so Huddle can show it to the user and run it after their yes. Huddle's code decides which is which.",
        z ? { command: z.string().describe('the command, e.g. "gh pr list" or "gh pr merge 12 --squash"'), where: z.string().optional().describe('label of the session ("S4") or project folder ("P2") whose folder it runs in; leave out for the home folder'),
          ask: z.string().optional().describe('needed when the command changes anything: the one short spoken question that says exactly what will happen, e.g. "Merge pull request 12 into main?"') } : { command: 'string', where: 'string?', ask: 'string?' }, say(runCommand))];
    const dir = path.join(os.tmpdir(), 'huddle-chief'); fs.mkdirSync(dir, { recursive: true }); // a "-T-huddle-" folder: never listed as a session
    const bin = sdk ? null : claudeBin();
    if (!sdk && !bin) throw Object.assign(new Error('The claude command is not installed on this Mac.'), { unavailable: true });
    const mine = { closed: false };
    async function* said() { while (!mine.closed) { if (!inbox.length) await new Promise(r => (wake = r)); while (inbox.length) yield inbox.shift(); } }
    q = k.query({ prompt: said(), options: {
      model, systemPrompt: SYSTEM, cwd: dir,
      tools: [], mcpServers: { brain: k.createSdkMcpServer({ name: 'brain', tools }) }, allowedTools: TOOLS, strictMcpConfig: true, // its own six tools, nothing else
      includePartialMessages: true, // its answer as it is written, so Huddle can start speaking at the first sentence (onReply)
      settingSources: [], persistSession: false, effort: process.env.HUDDLE_CHIEF_EFFORT || 'low',
      ...(bin && { pathToClaudeCodeExecutable: bin }),
      env: Object.fromEntries(Object.entries(process.env).filter(([n]) => !n.startsWith('CLAUDE'))),
      stderr: (d) => log(`claude: ${String(d).trim().slice(0, 200)}`),
    } });
    q.mine = mine;
    const me = q;
    (async () => {
      try { for await (const m of me) if (m.type === 'stream_event') partial(me, m); else if (m.type === 'result') settle(me, m.subtype === 'success' && !m.is_error ? null : new Error(String(m.result || m.subtype).slice(0, 200)), String(m.result || '')); settle(me, new Error('The brain stopped.')); }
      catch (e) { settle(me, e); }
    })();
  }
  // The answer as it is being written. Only the top-level text of the message in progress; a new message starts over
  // (after it used a tool, what it wrote before is not the plan).
  let writing = '';
  function partial(from, m) {
    if (from !== q || m.parent_tool_use_id || !waiting?.onText) return;
    const e = m.event || {};
    if (e.type === 'message_start') { writing = ''; return; }
    if (e.type !== 'content_block_delta' || e.delta?.type !== 'text_delta' || !e.delta.text) return;
    writing += e.delta.text;
    try { waiting.onText(writing); } catch {}
  }
  function settle(from, err, text) {
    if (from !== q) return; // an agent that was already let go
    const w = waiting; waiting = null;
    if (w) { clearTimeout(w.timer); err ? w.reject(err) : w.resolve(text); }
    if (err) reset();
  }
  // The agent, started once. Called before the first thing you say (warm) and by that first thing: both get the same one.
  let opening = null;
  const ready = () => (q ? Promise.resolve() : (opening = opening || open().finally(() => { opening = null; })));
  // Let the agent go. The next thing you say starts a new one, which gets the whole list again.
  function reset() {
    const old = q; q = null; inbox = []; labels = new Map(); order = []; folders = []; notes = []; found.length = 0; goalsWas = null; knowWas = null;
    if (old) { old.mine.closed = true; wake?.(); try { old.close(); } catch {} }
    if (waiting) { const w = waiting; waiting = null; clearTimeout(w.timer); w.reject(new Error('The brain was stopped.')); }
  }
  function ask(text, timeout, onText = null) {
    return new Promise((resolve, reject) => {
      const again = () => setTimeout(() => { log(`no answer in ${timeout} ms`); const w = waiting; waiting = null; reset(); w?.reject(new Error('took too long')); }, timeout);
      writing = ''; waiting = { resolve, reject, again, timer: again(), onText };
      inbox.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null }); wake?.();
    });
  }

  // What goes in with each thing you say: new and changed rows, the folders if they changed, what is going on right now.
  function message(tail, who, now, projects) {
    const first = !order.length, rows = [];
    for (const w of who) {
      const k = key(w), line = brain.row(w);
      let l = labels.get(k);
      if (!l) { order.push(k); l = { n: order.length, was: null }; labels.set(k, l); }
      if (l.was !== steady(line)) rows.push(`S${l.n}. ${line}`);
      l.was = steady(line); l.w = w;
    }
    const out = [];
    // A new agent remembers nothing: it is given the last few things said, so "it" and "that one" still mean something.
    if (first && kept.length) out.push(`You were restarted and remember nothing of this conversation. This is how it went (oldest first):\n${kept.map(t => `${ago(t.at)} ago the user said: "${t.said}" → ${t.did}`).join('\n')}`);
    if (rows.length) out.push(`${first ? 'Sessions and chats:' : 'Changed since you last heard:'}\n${rows.join('\n')}`);
    if (projects.map(p => p.name).join('\n') !== folders.map(p => p.name).join('\n')) { folders = projects; out.push(`Project folders a new session can start in:\n${projects.length ? projects.map((p, i) => `P${i + 1}. ${p.name}`).join('\n') : '(none found)'}`); }
    let kh = []; try { kh = know(); } catch (e) { log(`know-how: ${e.message}`); }
    const kl = kh.length ? knowHowLines(kh) : '';
    if (kl !== (knowWas || '')) { out.push(kl || 'Know-how: there are no notes now.'); knowWas = kl; } // the names and one line each, once; again when a note is added or changed
    let gb = ''; try { gb = goals.brief(); } catch (e) { log(`goals: ${e.message}`); }
    if (steadyGoals(gb) !== goalsWas) { if (gb || goalsWas) out.push(gb ? `Goals you look after (Huddle's record on disk):\n${gb}` : 'Goals you look after: none are open now.'); goalsWas = steadyGoals(gb); }
    if (notes.length) out.push(`Since you last heard:\n${notes.splice(0).join('\n')}`);
    // What you clicked comes in as its place on today's list ("3 (tempo)"): say it by label.
    const picked = (now.picked || []).map(p => { const m = /^(\d+) \((.*)\)$/.exec(p), l = m && who[m[1] - 1] && labels.get(key(who[m[1] - 1])); return l ? `S${l.n} (${m[2]})` : p; });
    const lines = brain.nowLines({ ...now, picked });
    if (lines.length) out.push(lines.join('\n'));
    out.push(tail);
    return out.join('\n\n');
  }
  // The plan as the agent wrote it (labels) → the same plan with real sessions, chats and folders.
  function plan(text, said) {
    const j = JSON.parse(/\{[\s\S]*\}/.exec(text)[0]);
    const n = (x) => Number(String(x ?? '').replace(/^S/i, '')) || null;
    const all = order.map(k => labels.get(k).w);
    const p = brain.shape({ ...j, to: n(j.to), from: n(j.from), members: (j.members || []).map(n).filter(Boolean),
      job: j.job && n(j.job.doer) ? { ...j.job, doer: n(j.job.doer) } : null,
      answer: j.answer ? { ...j.answer, pick: n(j.answer.pick) } : null }, all, folders, said);
    if (p.action === 'start_goal') { try { p.goal = goals.get(j.goal); } catch { p.goal = null; } } // the record as saved: Huddle reads it back and starts it
    p.errand = ['ask', 'new'].includes(p.action) && (j.errand === true || j.errand === 'true'); // an instruction with an outcome: Huddle follows it until the brain has seen that it is true (pipe/errands.js)
    p.outcome = /^done$/i.test(j.outcome || '') ? 'done' : /^working$/i.test(j.outcome || '') ? 'working' : ''; // woken about an errand: what it saw. Anything else = not done, and the user is told why
    if (p.action === 'run') p.hand = hands.get(String(j.hand || '').toUpperCase()) || null; // the command as saved, never as the plan words it: Huddle shows it and runs it after yes
    return p;
  }
  // What a new agent will be told of this exchange.
  function keep(said, p) {
    const to = p.to?.name ? ` to "${p.to.name}"` : '';
    const did = p.action === 'none' ? 'you chose to say nothing' : p.action === 'chat' ? `you answered: "${short(p.reply, 300)}"` : !p.confident && p.question ? `you asked back: "${short(p.question, 200)}"`
      : p.action === 'start_goal' ? `you planned goal ${p.goal?.id || '?'} and Huddle asked them to say yes`
      : p.action === 'run' ? `you proposed the command \`${short(p.hand?.command, 200)}\` and Huddle asked them "${short(p.hand?.ask, 200)}"` : `you returned "${p.action}"${to}${['ask', 'new', 'huddle', 'handoff'].includes(p.action) ? `: "${short(p.message, 200)}"` : ''}${p.errand ? ' (an errand: yours until the outcome is true)' : ''}`;
    kept = [...kept, { at: Date.now(), said: short(said, 300), did }].filter(t => Date.now() - t.at < KEPT_MS).slice(-KEPT);
    thread.save(kept);
  }

  return {
    // Same arguments and same plan as brain.understand. One at a time, in the order you spoke.
    // Throws when it cannot answer; the agent is then let go and a new one starts with the next thing you say.
    // onReply(text): the reply so far, each time more of it is written (only for an answer Huddle says itself: action "chat").
    understand(said, who, now = {}, projects = [], { timeout = 45000, onReply = null } = {}) { return turn(said, `The user said: "${said}"`, who, now, projects, timeout, false, onReply); },
    // Something happened with nobody speaking (a goal's session stopped, asked, failed; a command the user said yes to ran; a session answered an errand). lines = what happened, in words.
    // → the same kind of plan: "chat" with the words to say to the user, or "none". Any other move is not carried out by the caller
    // (so a command that needs a yes is never run from here; one that only reads may be).
    happened(lines, who, now = {}, projects = [], { timeout = 60000 } = {}) {
      const what = lines.map(l => `- ${short(l, 900)}`).join('\n');
      return turn(`(nobody spoke; Huddle woke you) ${short(lines.join(' '), 260)}`, `NOBODY SPOKE. Huddle woke you because this happened:\n${what}`, who, now, projects, timeout, true);
    },
    // Something happened that it did not hear itself (a request the old step handled, a send that failed).
    // It is told with the next thing you say: no Claude call of its own.
    note(line) { notes.push(String(line).replace(/\s+/g, ' ').slice(0, 300)); if (notes.length > NOTES) notes.shift(); },
    // Start the agent now, before anything is said, so the first thing you say does not wait for it to start (measured
    // 12-28: the first turn after a start took a median 5.3 s, later ones 1.7 s). Nothing is sent to it: no Claude call.
    // Never throws; a failure is met again, and reported, by the first thing you say.
    warm() { ready().then(() => log('warm: the agent is started'), (e) => log(`warm: ${e.message}`)); },
    busy: () => !!waiting,
    close: reset,
  };
  // One thing put to the agent, one plan back. One at a time, in order.
  // What can be said aloud of a plan that is still being written: {"action": "chat", "reply": "The first sentence. And th
  // → { action, reply } with the reply as far as it has come ('' until there is some). null before the action is known.
  function soFar(text) {
    const a = /"action"\s*:\s*"([a-z_]+)"/.exec(text); if (!a) return null;
    const r = /"reply"\s*:\s*"((?:[^"\\]|\\[\s\S])*)/.exec(text);
    let reply = '';
    if (r) { let raw = r[1].replace(/\\(u[0-9a-fA-F]{0,3})?$/, ''); try { reply = JSON.parse(`"${raw}"`); } catch { reply = ''; } }
    return { action: a[1], reply };
  }
  function turn(said, tail, who, now, projects, timeout, woken = false, onReply = null) {
      const run = async () => {
        const t0 = Date.now(); opened = []; chatsRead = []; ran = [];
        try {
          await ready(); const started = Date.now() - t0; // how long this turn waited for the agent to start (about 0 when it was started ahead: warm)
          let first = null, sentence = null; // when the reply's first words, and its first whole sentence, were there
          const onText = (text) => {
            const f = soFar(text); if (!f || f.action !== 'chat' || !f.reply) return;
            if (first === null) first = Date.now() - t0;
            if (sentence === null && /[.!?](\s|$)/.test(f.reply)) sentence = Date.now() - t0;
            if (onReply) onReply(f.reply);
          };
          const p = plan(await ask(message(tail, who, now, projects), timeout, onText), woken ? '' : said);
          keep(said, p);
          return { ...p, opened: [...opened], chats: [...chatsRead], ran: [...ran], ms: Date.now() - t0, first, sentence, started }; // chats: the ChatGPT chats it read for this plan
        } catch (e) { reset(); throw e; }
      };
      return (chain = chain.then(run, run));
  }
}

module.exports = { start, SYSTEM, TOOL, TOOLS, knowHow };

if (require.main === module) (async () => {
  const about = require('./map').about();
  const who = sessions.list().slice(0, 40).map(s => ({ kind: 'session', ...s, about: about[s.id]?.about || '' }));
  const c = start({ log: (m) => console.error(m), onRead: (w) => console.error(`reading ${w.name}…`) });
  for (const said of process.argv.slice(2)) { const p = await c.understand(said, who); console.log(JSON.stringify({ said, action: p.action, to: p.to?.name, reply: p.reply, message: p.action === 'chat' ? undefined : p.message, hand: p.hand || undefined, opened: p.opened, ran: p.ran, ms: p.ms, first: p.first, sentence: p.sentence }, null, 1)); }
  c.close();
})().catch(e => { console.error(e.message); process.exit(1); });
