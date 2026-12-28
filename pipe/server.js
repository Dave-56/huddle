#!/usr/bin/env node
// Huddle pipe: MCP server that lets any Claude Code session message any other by name.
// Tools: huddle_sessions, huddle_ask (confirm first), huddle_ask_team (group room), huddle_chatgpt (ask ChatGPT in Comet), huddle_inbox, huddle_wait, huddle_rename.
const { spawn } = require('node:child_process');
const path = require('node:path');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');
const sessions = require('./sessions');
const mailbox = require('./mailbox');
const team = require('./team');

const ME_CWD = process.cwd();
// Who launched this server: Grok and Codex say so when they connect (MCP clientInfo), or the install sets HUDDLE_CLIENT=grok / codex.
const client = () => { const c = `${process.env.HUDDLE_CLIENT || ''} ${server.server.getClientVersion()?.name || ''}`; return /grok/i.test(c) ? 'grok' : /codex/i.test(c) ? 'codex' : 'claude'; };
const fromGrok = () => client() !== 'claude'; // Grok or Codex: no live messaging between sessions
const TOOL = { grok: 'Grok', codex: 'Codex' };
function me() {
  // The session that launched this server: newest session of that kind in the same folder.
  const source = client();
  const s = sessions.list({ includeUnnamed: true }).find(x => x.cwd === ME_CWD && x.source === source);
  return { id: s?.id || null, name: s?.name || path.basename(ME_CWD), cwd: ME_CWD, source };
}
const ago = (ms) => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'now' : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };
const short = (t, n = 80) => (t || '').replace(/\s+/g, ' ').slice(0, n) + ((t || '').length > n ? '…' : '');
const line = (s) => `${s.name}${TOOL[s.source] ? ` (${TOOL[s.source]})` : ''} · ${short(s.topic, 70) || 'no topic'} · ${s.state} · ${ago(s.lastActive)}`;
const text = (t) => ({ content: [{ type: 'text', text: t }] });

const server = new McpServer({ name: 'huddle', version: '0.1.0' }, {
  instructions: [
    'Huddle connects the user\'s AI coding sessions on this Mac (Claude Code, Codex and Grok) to each other.',
    'When the user says "ask", "tell", "check with", "send to" or "message" followed by the name of another session (e.g. "ask farza …", "tell the signals session …"), they want THAT session\'s own answer: use huddle_ask. Do not answer from your own memory, notes or files instead, even if you know something relevant; you may add that afterwards.',
    'Flow: huddle_ask without confirmed → show the user the one-line preview → after yes, huddle_ask with confirmed=true → then huddle_wait for the reply.',
    'When the user names TWO OR MORE sessions ("ask signals and agentphone …", "get X and Y to agree on …"), use huddle_ask_team instead: same preview-then-confirm flow, then huddle_wait, which returns one combined answer.',
    'Use huddle_sessions when unsure of the exact name.',
    'When the user says "ask/tell ChatGPT …", or you need something you cannot read yourself (Reddit, blocked sites, ChatGPT\'s web research), use huddle_chatgpt, keep working, then huddle_wait. Follow-ups pass the chat link back as `chat`.',
  ].join('\n'),
});

server.registerTool('huddle_sessions', {
  description: 'List the user\'s Claude Code, Codex and Grok sessions on this Mac by name, with topic and whether each is working or asleep. Use to find who to ask.',
  inputSchema: { search: z.string().optional().describe('Optional words to filter by name') },
}, async ({ search }) => {
  const mine = me().id;
  let list = sessions.list().filter(s => s.id !== mine);
  if (search) list = sessions.resolve(search).candidates.filter(s => s.id !== mine);
  return text(list.length ? list.slice(0, 25).map(line).join('\n') : 'No named sessions found.');
});

server.registerTool('huddle_rename', {
  description: "Rename one of the user's Claude Code sessions (the name shown in Huddle and Claude Code). Use huddle_sessions first to get the exact current name. Pick short, plain names (3-5 words) that say what the session is about.",
  inputSchema: {
    session: z.string().describe('Exact current name of the session (from huddle_sessions)'),
    new_name: z.string().min(1).max(60).describe('The new name, 3-5 plain words'),
  },
}, async ({ session, new_name }) => {
  const r = sessions.resolve(session);
  const target = r.match || (r.candidates.length === 1 ? r.candidates[0] : null);
  if (!target) return text(r.candidates.length ? `"${session}" matches more than one session:\n` + r.candidates.map(line).join('\n') + '\nCall again with the exact name.' : `No session matches "${session}".`);
  if (target.id === me().id) return text('That is this session; use /rename here instead.');
  if (TOOL[target.source]) return text(`"${target.name}" is a ${TOOL[target.source]} session; ${TOOL[target.source]} names its own sessions, so Huddle can't rename it.`);
  if (target.open) return text(`"${target.name}" is open in a terminal right now, so it can't be renamed from outside. Rename it there with /rename.`);
  const name = new_name.replace(/\s+/g, ' ').trim();
  if (!sessions.rename(target.id, name)) return text(`Couldn't find the transcript for "${target.name}".`);
  return text(`Renamed "${target.name}" → "${name}".`);
});

server.registerTool('huddle_ask', {
  description: 'Use whenever the user says "ask/tell/check with/send to <session name>". Never answer such requests from your own memory instead. Sends a message or question to another of the user\'s Claude Code sessions by name. It reaches the session even if it is asleep (it is woken with full memory) and the answer comes back to this session. ALWAYS call first without confirmed, show the user the one-line target preview, and only call again with confirmed=true after the user agrees (or if the user already named this exact session and said to send).',
  inputSchema: {
    to: z.string().describe('Session name as the user said it, e.g. "farza"'),
    message: z.string().describe('The full message, self-contained: include the context the other session needs'),
    confirmed: z.boolean().optional().describe('true only after the user confirmed the target'),
  },
  annotations: { readOnlyHint: false, openWorldHint: false },
}, async ({ to, message, confirmed }) => {
  const mine = me();
  const { match, candidates } = sessions.resolve(to);
  const others = candidates.filter(s => s.id !== mine.id);
  const target = match && match.id !== mine.id ? match : null;
  if (!target) {
    if (!others.length) return text(`No session matches "${to}". Use huddle_sessions to see names.`);
    return text(`"${to}" matches more than one session. Ask the user which:\n` + others.map((s, i) => `${i + 1}. ${line(s)}`).join('\n') + '\nThen call huddle_ask again with the exact name.');
  }
  // Unattended = this session is a Huddle background job: nobody is there to confirm, and it ends before a live reply
  // could arrive. So send straight away, and reach open sessions through the mailbox (deliver.js asks a copy).
  // Grok and Codex have no live messaging between sessions and (in `grok -p` / `codex exec`) nobody to confirm twice, so an open target is asked through a copy.
  const grokAsks = fromGrok();
  const unattended = process.env.HUDDLE_UNATTENDED === '1';
  const depth = Number(process.env.HUDDLE_DEPTH || 0);
  if (depth >= 2) return text(`Not sent: this is already a session asked by a session asked by Huddle. Answer with what you know instead.`);
  const how = target.open ? (grokAsks ? ' (open now: a copy of it will answer)' : ' (open now: will message it live)') : ' (asleep: will wake it)';
  if (!confirmed && !unattended) {
    return text(`Preview — show the user this line and ask to send:\n→ ${line(target)}${how}\nThen call huddle_ask again with confirmed=true.`);
  }
  if (target.open && !unattended && !grokAsks) {
    // Waking an open session splits it, so hand off to Claude Code's built-in live messaging.
    return text(`${target.name} is open right now, so deliver it live instead of waking it: use your SendMessage tool with to="${target.name}" and this message (add a line asking it to reply to you):\n\n${message}\n\nIts reply will arrive in this session as a cross-session message.`);
  }
  const m = mailbox.create({ from: mine, to: { id: target.id, name: target.name, cwd: target.cwd, source: target.source }, text: message });
  const child = spawn(process.execPath, [path.join(__dirname, 'deliver.js'), m.id], { detached: true, stdio: 'ignore', env: process.env });
  child.unref();
  return text(`Sent to ${target.name}${target.state === 'asleep' ? ' (asleep, waking it)' : target.open ? ' (open: it gets this when its turn ends; a copy answers if Claude Code gives no way in)' : ''}. Message id ${m.id}. ${unattended ? 'Call huddle_wait with this id now to get the answer before you reply.' : 'The user gets a notification when it answers. Use huddle_wait to wait for the reply, or huddle_inbox later.'}`);
});

server.registerTool('huddle_ask_team', {
  description: 'Group room. Use when the user names two or more sessions to ask together ("ask signals and agentphone …", "get X and Y to agree on …"). Each session answers on its own, then sees the others\' answers and gives a final position. You get both rounds back and write ONE combined answer for the user: where they agree, where they differ, what is still open. Same flow as huddle_ask: call without confirmed, show the preview, then confirmed=true, then huddle_wait with the returned id.',
  inputSchema: {
    to: z.array(z.string()).min(2).max(5).describe('Session names as the user said them'),
    question: z.string().describe('The full question, self-contained: include the context the sessions need'),
    confirmed: z.boolean().optional().describe('true only after the user confirmed the targets'),
  },
  annotations: { readOnlyHint: false, openWorldHint: false },
}, async ({ to, question, confirmed }) => {
  const mine = me();
  if (Number(process.env.HUDDLE_DEPTH || 0) >= 1) return text('Not sent: a session asked by Huddle cannot start a group room. Answer with what you know instead.');
  const { picked, missing } = team.findAll(to, mine.id);
  if (missing.length) return text('Not sent. Tell the user plainly which name you could not find and offer the closest sessions:\n' + missing.map(x => `"${x.said}": no session by that name.${x.options.length ? ' Did they mean ' + x.options.map(s => `"${s.name}"`).join(' or ') + '?' : ' Nothing close.'}`).join('\n') + '\nThen call again with exact names.');
  if (picked.length < 2) return text('Only one session matched; use huddle_ask for one session.');
  if (!confirmed && process.env.HUDDLE_UNATTENDED !== '1') {
    return text(`Preview — show the user these lines and ask to send:\n${picked.map(s => `→ ${line(s)}`).join('\n')}\nThey answer separately, then see each other's answers once. Then call again with confirmed=true.`);
  }
  const room = team.start({ from: mine, members: picked, question });
  return text(`Group room started with ${room.to.name}. Id ${room.id}. Call huddle_wait with this id (timeout_s 900); it returns one combined answer.`);
});

server.registerTool('huddle_chatgpt', {
  description: 'Ask ChatGPT (in the user\'s Comet browser, signed in) and get its answer back here. Use when the user says "ask/tell ChatGPT …", or when you need something you can\'t read yourself (Reddit, sites that block you, ChatGPT\'s own web research). Huddle opens a new ChatGPT chat in a background tab (or continues one), sends the message and waits until ChatGPT has fully finished; web research can take 5-20 minutes. Returns an id at once: keep working, then call huddle_wait with the id (call again if it says still working). For a follow-up ("ask it for 10 more"), pass the chat link from the earlier answer as `chat`. If ChatGPT asks a question back, answer it with a follow-up yourself, or ask the user when only they know. If the user did not ask for ChatGPT, call first without confirmed and show the user the one-line preview.',
  inputSchema: {
    message: z.string().describe('The full message for ChatGPT, self-contained: it knows nothing about this session'),
    chat: z.string().optional().describe('Link of an earlier ChatGPT chat to continue (from a previous answer). Empty = new chat'),
    confirmed: z.boolean().optional().describe('true when the user asked for ChatGPT, or agreed to the preview'),
  },
  annotations: { readOnlyHint: false, openWorldHint: true },
}, async ({ message, chat, confirmed }) => {
  if (!confirmed && process.env.HUDDLE_UNATTENDED !== '1') {
    return text(`Preview — show the user this line and ask to send:\n→ ChatGPT (${chat ? 'same chat: ' + chat : 'new chat'}): ${short(message, 120)}\nThen call huddle_chatgpt again with confirmed=true.`);
  }
  const mine = me();
  const m = mailbox.create({ from: mine, to: { id: 'chat:new-' + Date.now().toString(36), name: 'ChatGPT', cwd: mine.cwd, url: chat || null, site: 'chatgpt' }, text: message });
  mailbox.update(m.id, { chatgpt: { link: chat || null } });
  return text(`Sent to ChatGPT${chat ? ' (same chat)' : ' (new chat)'}. Id ${m.id}. It can take 5-20 minutes for web research. Keep working; call huddle_wait with this id (timeout_s up to 900) when you want the answer, and call it again if it says still working.`);
});

server.registerTool('huddle_inbox', {
  description: 'Show answers (and pending messages) for questions this session sent to other sessions in the last 24 hours.',
  inputSchema: {},
}, async () => {
  const since = Date.now() - 86400000;
  const mine = mailbox.all().filter(m => m.from.cwd === ME_CWD && Date.parse(m.createdAt) > since);
  if (!mine.length) return text('Nothing sent from this session in the last 24 hours.');
  return text(mine.map(m => {
    const head = `[${m.id}] to ${m.to.name}: ${short(m.text, 60)} — ${m.status}`;
    if (m.status === 'answered') return `${head}\n${m.reply}`;
    if (m.status === 'failed') return `${head} (${m.error}) — still kept; can be re-sent`;
    return head;
  }).join('\n\n'));
});

server.registerTool('huddle_wait', {
  description: 'Wait for the reply to a message sent with huddle_ask, up to timeout_s seconds (default 300).',
  inputSchema: { id: z.string(), timeout_s: z.number().optional() },
}, async ({ id, timeout_s }) => {
  const end = Date.now() + Math.min(timeout_s ?? 300, 900) * 1000;
  while (Date.now() < end) {
    const m = mailbox.get(id);
    if (!m) return text(`No message ${id}.`);
    if (m.chatgpt) {
      if (m.status === 'answered') {
        mailbox.update(id, { seen: true }); // the user sees it here, so it doesn't wait in Huddle's "Needs you"
        return text(`ChatGPT answered (chat: ${m.link || m.chatgpt.link}):\n\n${m.reply}${m.asksBack ? '\n\n(If ChatGPT is asking you something, answer it with huddle_chatgpt and chat set to the link above, or ask the user if only they know.)' : ''}`);
      }
      if (m.status === 'failed') { mailbox.update(id, { seen: true }); return text(`ChatGPT: ${m.error}${m.reply ? `\n\nWhat it had so far:\n\n${m.reply}` : ''}`); }
      if (m.status === 'queued' && Date.now() - Date.parse(m.createdAt) > 30000) return text('Not started: the Huddle menu-bar app runs ChatGPT asks, and it hasn\'t picked this up. Ask the user to open Huddle; the ask stays queued and starts when it opens.');
    }
    if (m.status === 'answered' && m.room) return text(`${m.to.name} (group room) answered:\n\n${m.reply}\n\n--- Who said what ---\n\n${team.transcript(m.rounds)}`);
    if (m.status === 'answered') return text(`${m.to.name} answered:\n\n${m.reply}`);
    if (m.status === 'failed') return text(`Couldn't reach ${m.to.name}: ${m.error}. The message is kept.`);
    await new Promise(r => setTimeout(r, 2000));
  }
  const w = mailbox.get(id);
  if (w?.chatgpt) return text(`ChatGPT still working (${Math.round((Date.now() - Date.parse(w.createdAt)) / 60000)} min${w.activity ? `, ${w.activity}` : ''}${w.chatgpt.link || w.to.url ? `; chat: ${w.chatgpt.link || w.to.url}` : ''}). Keep working and call huddle_wait with id ${id} again.`);
  return text(`Still waiting on ${w?.to.name}. It will notify the user when it answers; check huddle_inbox later.`);
});

server.connect(new StdioServerTransport());
