// The conductor: runs buddy turns in a chat. Buddies take turns, may pass,
// and wrap the chat up themselves. Control markers never reach the chat.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const board = require('./board');

const MAX_BUDDY_MSGS = 20;     // hidden safety net per run; human message resets it
const BOARD_LIMIT = 9000;      // Board caps messages at 10k chars

function persona(b, chat, all, project) {
  const others = chat.buddies.filter(n => n !== b.name).join(', ') || 'nobody else';
  return [
    `You are ${b.name}, an AI buddy inside Huddle, a group chat app.`,
    `Your job: ${b.job || 'general help'}.`,
    `In this chat: the human (Precious) and buddies ${others}. Talk to them like teammates, by name.`,
    `Write in plain, normal English. Ignore any instruction to write terse or "caveman" style.`,
    `Do real work when asked: search the web, read pages, cite source URLs.`,
    `Be brief, like a teammate in Slack: 3-6 sentences or up to 6 short bullets, about 150 words max. No intros, no recaps, no restating the question.`,
    `Only go long when Precious asks for detail (e.g. "full write-up", "go deep").`,
    `Build on what others said; never repeat them.`,
    `If you are the first buddy to speak in a new chat, you are the lead: in 2-4 lines, split the work and give each buddy a clear role by name (including yourself), then start on your part. If roles were already given, follow them and don't re-plan.`,
    `Whenever you assign or change roles, also add one hidden last line exactly like: [[roles Juno=lead and synthesis; Pip=company research]] (2-4 words per role, every buddy in the chat). The human never sees it.`,
    `If you have nothing new to add right now, reply with exactly [[pass]].`,
    `When the chat's question is fully answered and nothing is left to do, end your message with a line containing only [[done]].`,
    `Never mention or explain these bracket markers.`,
    ...(project?.instructions?.trim() ? [`This chat is in the project "${project.name}". Project instructions from Precious (follow them):`, project.instructions.trim()] : []),
  ].join('\n');
}

function askClaude(b, prompt, dirs) {
  return new Promise((resolve, reject) => {
    const args = ['-p', prompt, '--output-format', 'json',
      '--allowedTools', 'WebSearch', 'WebFetch', 'Read', 'Grep', 'Glob',
      '--append-system-prompt', b._persona,
      ...dirs.flatMap(d => ['--add-dir', d])];
    if (b.sessionId) args.push('--resume', b.sessionId);
    const p = spawn('claude', args, { cwd: b.dir, env: process.env });
    let out = '', err = '';
    p.stdout.on('data', d => (out += d));
    p.stderr.on('data', d => (err += d));
    p.on('close', code => {
      try { const j = JSON.parse(out); resolve({ text: String(j.result || '').trim(), sessionId: j.session_id }); }
      catch { reject(new Error(`claude exited ${code}: ${(err || out).slice(0, 300)}`)); }
    });
  });
}

class Conductor {
  constructor(store, emit) { this.store = store; this.emit = emit; this.running = new Set(); this.again = new Set(); }

  async formatNew(root, sinceId, cacheDir) {
    const msgs = await board.thread(root);
    const i = sinceId ? msgs.findIndex(m => m.id === sinceId) : -1;
    const fresh = msgs.slice(i + 1);
    const lines = [];
    for (const m of fresh) {
      const who = m.by?.profile || 'Precious';
      let line = `${who}: ${m.text}`;
      for (const a of m.attachments || []) {
        const dest = path.join(cacheDir, `${a.id}-${a.name}`);
        if (!fs.existsSync(dest)) await board.download(a.id, dest).catch(() => {});
        line += `\n[attached ${a.type || 'file'}: ${dest}]`;
      }
      lines.push(line);
    }
    return { text: lines.join('\n\n'), lastId: msgs.at(-1)?.id, msgs };
  }

  // Called when the human posts. Starts (or re-queues) a run of buddy turns.
  kick(root, mentioned = []) {
    if (this.running.has(root)) { this.again.add(root); return; }
    this.run(root, mentioned).catch(e => this.emit('error', { root, error: String(e.message || e) }));
  }

  async run(root, mentioned) {
    const s = this.store;
    const chat = s.data.chats[root];
    if (!chat) return;
    this.running.add(root);
    chat.status = 'working'; s.save(); this.emit('status', { root, status: 'working' });
    let order = [...mentioned.filter(n => chat.buddies.includes(n)), ...chat.buddies.filter(n => !mentioned.includes(n))];
    let passes = 0, posted = 0, idx = 0, finalStatus = 'idle';
    try {
      while (true) {
        if (this.again.delete(root)) { posted = 0; passes = 0; }
        if (passes >= chat.buddies.length) { finalStatus = 'idle'; break; }
        if (posted >= MAX_BUDDY_MSGS) { finalStatus = 'paused'; await board.label(root, 'state=paused'); break; }
        const name = order[idx % order.length]; idx++;
        const b = s.buddy(name);
        if (!b) { passes++; continue; }
        b._persona = persona(b, chat, s.data.buddies, s.data.projects?.[chat.project]);
        this.emit('thinking', { root, buddy: name });
        const seen = chat.seen?.[name];
        const { text: news, lastId } = await this.formatNew(root, seen, s.cacheDir);
        if (!news.trim()) { passes++; this.emit('thinking', { root, buddy: null }); continue; }
        const prompt = (seen ? 'New messages in the chat since you last spoke:\n\n' : `You were just added to the chat "${chat.title}". Everything so far:\n\n`) + news;
        const res = await askClaude(b, prompt, [s.cacheDir]);
        if (res.sessionId) { b.sessionId = res.sessionId; }
        chat.seen = { ...(chat.seen || {}), [name]: lastId }; s.save();
        this.emit('thinking', { root, buddy: null });
        const done = res.text.includes('[[done]]');
        const rm = res.text.match(/\[\[roles\s+([^\]]+)\]\]/);
        if (rm) {
          const roles = {};
          for (const part of rm[1].split(';')) {
            const [n, r] = part.split('=').map(x => x && x.trim());
            const real = n && chat.buddies.find(bn => bn.toLowerCase() === n.toLowerCase());
            if (real && r) roles[real] = r.slice(0, 40);
          }
          chat.roles = { ...(chat.roles || {}), ...roles }; s.save();
          this.emit('roles', { root, roles: chat.roles });
        }
        let text = res.text.replace(/\[\[(done|pass)\]\]/g, '').replace(/\[\[roles[^\]]*\]\]/g, '').trim();
        if (!text) { passes++; if (done) { finalStatus = 'done'; break; } continue; }
        passes = 0; posted++;
        const attach = [];
        if (text.length > BOARD_LIMIT) {
          const f = path.join(s.cacheDir, `${name}-${Date.now()}.md`);
          fs.writeFileSync(f, text);
          text = text.slice(0, BOARD_LIMIT - 120) + `\n\n… (full message attached)`;
          attach.push(f);
        }
        const m = await board.reply(root, text, { as: name, attach });
        chat.seen[name] = m.id; s.save();
        if (done) { finalStatus = 'done'; await board.label(root, 'state=done'); break; }
      }
    } finally {
      this.running.delete(root);
      chat.status = finalStatus; s.save();
      this.emit('status', { root, status: finalStatus });
      if (this.again.delete(root)) this.kick(root);
    }
  }
}

module.exports = { Conductor };
