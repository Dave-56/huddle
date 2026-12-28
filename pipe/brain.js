// Huddle's one understanding step. Everything you say goes here, with everything Huddle knows right now:
// your sessions (what each is about + what it last said), the ChatGPT chats open in the browser, what just happened,
// and anything Huddle is waiting on you for. Claude reads it for MEANING and returns one plan. No keyword rules.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.PATH = [path.join(os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH].join(':');
const MODEL = process.env.HUDDLE_BRAIN_MODEL || 'sonnet';
const ago = (ms) => { const m = Math.round((Date.now() - ms) / 60000); return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`; };
const one = (t, n) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, n);

// who: [{ kind: 'session'|'chat', name, state?, lastActive?, topic?, said? }]  (numbered 1..n in the prompt)
// now: { last?, heard?, link?, picked?: [n], pending?: { kind, text } }
// projects: [{ name, dir }] folders a new session can start in (pipe/projects.js), lettered P1..Pn in the prompt
// → { action, to, from, members, message, note, job, answer, confident, question, tool, folder }  (numbers resolved to `who` / `projects` entries)
// What Huddle can do and everything it knows right now, as instructions: shared by the typed-out way (understand, below)
// and the streaming way (pipe/live.js), so both read a request the same.
const KIND = { claude: 'Claude.ai chat (claude.ai in the browser, not a Claude Code session)', dot: 'Dot (a ChatGPT agent page)', chatgpt: 'ChatGPT chat', grok: 'Grok chat (grok.com in the browser, not a Grok session)' };
// One session or chat as one line (no number in front).
const row = (w) => w.kind === 'chat'
    ? (w.fresh ? `[new ChatGPT chat] use as "to" when the user wants ChatGPT and no ChatGPT chat fits (Huddle opens one)`
      : `[${KIND[w.site] || KIND.chatgpt}] "${w.name}"${w.said ? ` | its latest reply: ${one(w.said, 160)}` : ''}`)
    : `[${w.source === 'grok' ? 'Grok session' : w.source === 'codex' ? 'Codex session' : 'Claude session'}] "${w.name}" | ${w.state}, ${ago(w.lastActive)} ago | ${w.about ? `about: ${one(w.about, 160)}` : `last asked: ${one(w.topic, 100)}`}${w.state === 'waiting' && w.needs ? ` | needs the user: ${one(w.needs, 160)}` : ''}${w.said ? ` | last said: ${one(w.said, 140)}` : ''}`;
// What is going on right now, as lines: what you clicked, who you were talking with, what Huddle is waiting on.
function nowLines(now = {}) {
  const lines = [];
  if (now.picked?.length) lines.push(`The user CLICKED these in the dropdown: ${now.picked.join(', ')}. "these", "these two", "both", "them" = exactly these. Never ask which ones when they are clicked.`);
  if (now.open) lines.push(`The user has "${now.open}" OPEN on their screen right now and is speaking about it. "this", "it", "this one", "this session", "this card" = ${now.open}. Never ask which one they mean.`);
  if (now.handsFree) lines.push(`HANDS-FREE IS ON: the microphone stays open and the user talks to you with no key, like a call. Two extra moves exist while it is on. When they mean they are done talking to you for now, in any words ("that's all", "okay, close", "we're good, thanks", "stop listening", "go away"), reply {"action": "close"}: Huddle stops listening. "Never mind" about one request only drops that request (cancel), it does not close. When what was heard is plainly not said to you (they are talking to someone else in the room or on a phone, a TV, half a sentence of background talk), reply {"action": "none"}: nothing happens. When unsure whether it was for you, treat it as for you.`);
  if (now.last) lines.push(`The user was just talking with: ${now.last}`);
  if (now.heard) lines.push(`Huddle just read out an answer from: ${now.heard}`);
  if (now.link) lines.push(`The last hand-off was: ${now.link}`);
  if (now.pending) lines.push(`HUDDLE IS WAITING ON THE USER: ${now.pending.text}`);
  return lines;
}
// Every move Huddle has. Shared with the brain (pipe/chief.js), so both read a request the same.
const CAN = `What Huddle can do:
- ask: send a message to ONE Claude session, ChatGPT chat or Claude.ai chat (it answers).
- forward: pass one side's LATEST ANSWER to another (Claude session, ChatGPT chat, Claude.ai chat: any to any). "send this Claude chat to ChatGPT, ask it to check the numbers" = from the Claude.ai chat, to a ChatGPT chat (or the new ChatGPT chat row), note "check the numbers". "send ChatGPT's answer to agentphone" = from the chat, to agentphone. "show branch what agentphone said" = from agentphone, to branch.
- huddle: 2+ members (sessions and/or ChatGPT chats) talk something through and agree. "you" / "your answer" said to no one named means the ChatGPT chat if exactly one is open.
- huddle + job: as huddle, then ONE member does a task after the user approves ("then agentphone updates the landing page").
- answer_pending: the user is answering what Huddle is waiting on (yes / no / a pick / a correction). If it listed numbered choices and they picked one, "choice" = its number; if they answered in their own words, choice = null and "text" = exactly what they want.
- more: read the rest of the last answer.  cancel.  unclear: garbled or empty.
- new: start a BRAND-NEW session and give it a task ("start a Codex session in bible trivia and fix the timer", "new Claude session: research X", or a fresh task that fits no session above). "message" = the task alone, without the words about starting, the tool or the folder. "tool" = "codex" if they said Codex, "claude" if they said Claude or Claude Code, else null. "folder" = the number of the project folder they named (P-list below), else null. They named a folder and none on the list fits, or two fit equally: confident=false and ask which folder. They named no folder: folder null and confident stays true.
- handoff: move a ChatGPT chat or Dot (a ChatGPT agent page) and everything done in it over to a NEW Claude Code session that takes over and finishes the job ("hand this Dot chat to Claude", "give the NIN thing to Claude Code", "Dot isn't getting it, let Claude do it"). from = that chat; message = what Claude should get done, in plain words.
- paste: the user wants to PASTE exact text with the keyboard instead of saying it ("I want to paste something", "let me paste", "paste this to ChatGPT", "paste this to the agentphone session"). Huddle opens a text box. "to" = who gets it if they named one; else null with confident=true (Huddle asks who after they paste). "note" = a spoken instruction to put above the pasted text ("paste this to ChatGPT and ask it to keep it short" → "Keep it short."), else empty. "message" stays empty: you never see the pasted text.
- chat: small talk or a question meant for Huddle itself ("hey, how you doing", "thanks", "what can you do?"). Put Huddle's own short, warm spoken reply in "reply" (1-2 sentences); if it fits, end by offering to help, e.g. "Who do you want to talk to?".

The speech-to-text may mishear names ("agent for" = agentphone). Match by meaning and topic. Prefer open / recent sessions.`;
function instructions(who, now = {}, projects = []) {
  return `You are the understanding step of Huddle, a voice app on the user's Mac. The user talks; you work out what they MEAN and who is involved, from meaning, not word order or keywords. Huddle then does it.

${CAN}

Sessions and chats:
${who.map((w, i) => `${i + 1}. ${row(w)}`).join('\n')}

Project folders a new session can start in:
${projects.length ? projects.map((p, i) => `P${i + 1}. ${p.name}`).join('\n') : '(none found)'}

${nowLines(now).join('\n')}`;
}
// One plan as the model returned it (numbers) → the same plan with real sessions, chats and folders.
function shape(j, who, projects, said) {
  const at = (n) => (n ? who[Number(n) - 1] : null) || null;
  return {
    action: j.action, to: at(j.to), from: at(j.from), members: (j.members || []).map(at).filter(Boolean),
    message: j.message || said, note: j.note || '',
    job: j.job && at(j.job.doer) ? { doer: at(j.job.doer), task: j.job.task || '' } : null,
    answer: j.answer ? { kind: j.answer.kind, pick: at(j.answer.pick), choice: Number(j.answer.choice) || null, text: j.answer.text || said } : null,
    confident: j.confident !== false, question: j.question || '', reply: j.reply || '',
    tool: /codex/i.test(j.tool || '') ? 'codex' : /claude/i.test(j.tool || '') ? 'claude' : null,
    folder: projects[Number(String(j.folder ?? '').replace(/^P/i, '')) - 1] || null,
  };
}
const FORMAT = `Reply with ONLY one JSON object:
{"action": "ask"|"paste"|"forward"|"huddle"|"answer_pending"|"more"|"new"|"cancel"|"chat"|"handoff"|"unclear",
 "reply": "for chat only: what Huddle says back",
 "to": number|null, "from": number|null, "members": [numbers],
 "tool": "codex"|"claude"|null, "folder": number|null,
 "message": "what to send / talk about, cleaned up, in the user's intent",
 "note": "extra words to pass along with a forward or a paste, or empty",
 "job": {"doer": number, "task": "plain words"} | null,
 "answer": {"kind": "yes"|"no"|"pick"|"correct", "pick": number|null, "choice": number|null, "text": "what they said, cleaned"} | null,
 "confident": true|false,
 "question": "if not confident: ONE short spoken question to the user, e.g. 'Which agentphone session, the discord research one or the setup one?'"}
Never guess between two equally likely choices: confident=false and ask.`;
async function understand(said, who, now = {}, projects = []) {
  const prompt = `${instructions(who, now, projects)}

The user said: "${said}"

${FORMAT}`;
  const out = await run(prompt);
  return shape(JSON.parse(/\{[\s\S]*\}/.exec(out)[0]), who, projects, said);
}

// One short, tool-less Claude call. Its folder is a "-T-huddle-" one, so it never shows as a session.
function run(prompt, { model = MODEL, timeout = 30000 } = {}) {
  const dir = path.join(os.tmpdir(), 'huddle-route'); fs.mkdirSync(dir, { recursive: true });
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CLAUDE')));
  return new Promise((resolve, reject) => {
    const p = spawn('claude', ['-p', prompt, '--model', model, '--output-format', 'json', '--no-session-persistence', '--tools', ''], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '', err = ''; p.stdout.on('data', d => (buf += d)); p.stderr.on('data', d => (err += d));
    const kill = setTimeout(() => { p.kill(); reject(new Error('took too long')); }, timeout);
    p.on('error', reject);
    p.on('close', () => { clearTimeout(kill); try { const j = JSON.parse(buf); if (j.is_error) throw new Error(j.result); resolve(String(j.result)); } catch (e) { reject(new Error((err || buf || e.message).slice(0, 200))); } });
  });
}

// A session stopped on a question. You run many sessions, so the question alone means little: say in two short lines
// what this session is working on and what led to the question. → { about, why } ('' when it can't tell)
// s = { name, project, first: your first request, last: your latest request, said: its last message, question }
function contextPrompt(s) {
  return `One of the user's AI coding sessions has stopped and is waiting for the user's answer. The user runs many sessions at once and no longer remembers what this one is. Write two short lines so they can answer WITHOUT opening it.

Session name: ${one(s.name, 80)}
Project folder: ${one(s.project, 80) || '(none)'}
The first thing the user asked it: ${one(s.first, 1200) || '(unknown)'}
The latest thing the user asked it: ${one(s.last, 400) || '(unknown)'}
Its last message (it ends on the question):
<message>
${String(s.said || '').slice(-4000)}
</message>
The question it is waiting on: ${one(s.question, 400)}

Rules: plain everyday words, the user's own names for things, no file names, no code, no markdown. Say what the thing IS (e.g. "the quiz game's voice host"), never a bare word the user would have to look up. Do not repeat the question. Only what the text above says; if it does not say, use "".

Reply with ONLY one JSON object:
{"about": "<what this session is working on: the product and the part of it, 16 words or fewer>",
 "why": "<what it found or did that led to this question, 26 words or fewer>"}`;
}
async function context(s, ask = run) {
  const j = JSON.parse(/\{[\s\S]*\}/.exec(await ask(contextPrompt(s)))[0]);
  return { about: one(j.about, 160), why: one(j.why, 240) };
}

module.exports = { understand, instructions, shape, context, contextPrompt, run, row, nowLines, CAN, FORMAT };
