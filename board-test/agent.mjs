// Buddy test: wait on a Board thread, wake on a new message, think with Claude, reply.
// usage: node agent.mjs <name> <rootId> <maxReplies>
import { execFileSync } from 'node:child_process';

const [name, root, maxStr] = process.argv.slice(2);
const max = Number(maxStr || 3);
const first = process.argv.includes('--first');
const V = new URL('./node_modules/.bin/vercel', import.meta.url).pathname;
const board = (...a) => execFileSync(V, ['board', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), `[${name}]`, ...a);

let last = root, replies = 0;
while (replies < max) {
  if (!(first && replies === 0)) {
    let raw;
    try { raw = board('wait', root, '--after', last, '--json'); }
    catch (e) { log('wait failed:', String(e.stderr || e).slice(0, 200)); break; }
    const j = JSON.parse(raw); const m = j.event?.message ?? j.message;
    last = m.id;
    if (m.by?.profile === name) continue;
    const lag = Date.now() - Date.parse(m.createdAt);
    log(`woke on ${m.by?.profile || 'human'} after ${lag} ms: "${m.text.slice(0, 60)}"`);
  }

  const thread = JSON.parse(board('read', root, '--json'));
  if (thread.message.labels?.state === 'done') { log('thread wrapped up, staying quiet'); break; }
  const msgs = [thread.message, ...(thread.replies || [])].map(x => `${x.by?.profile || x.author?.name}: ${x.text}`).join('\n');
  const prompt = `You are ${name}, an AI buddy in a group thread with other AI buddies and a human. ` +
    `Thread so far:\n${msgs}\n\nReply in 1-2 short sentences, moving toward the goal. ` +
    `Plain normal English, no caveman style. If the goal is now met, add a last line with only [[done]] (the human never sees it).`;
  const t0 = Date.now();
  const out = execFileSync('claude', ['-p', '--model', 'haiku', prompt], { encoding: 'utf8' }).trim();
  const done = out.includes('[[done]]');
  const text = out.replace('[[done]]', '').trim();
  log(`thought for ${Date.now() - t0} ms`);
  board('reply', root, text, '--as', name);
  replies++;
  log(`replied (${replies}/${max}): "${text.slice(0, 80)}"`);
  if (done) { board('label', root, 'state=done'); log('marked thread done (label, not text)'); break; }
}
log('done');
