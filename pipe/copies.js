// When a message goes to a session that is open, a COPY of it answers (deliver.js, --fork-session) and the open
// session itself never sees the turn. The copy can do real work (commit, push, edit files), so the open session must
// be told. leave() writes a note for it; copy-note.sh (a Claude Code UserPromptSubmit hook, registered by
// menubar/setup.js) hands the note to that session with its next prompt and deletes it.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = () => path.join(os.homedir(), 'Huddle', 'pipe', 'copies');
const clip = (s, n) => { s = String(s || '').trim(); return s.length > n ? s.slice(0, n).trimEnd() + ' […]' : s; };

function note(m, reply, at = new Date()) {
  const who = m.from?.name === 'You (menu bar)' ? 'The user, speaking to Huddle,' : `The session "${m.from?.name}"`;
  return [
    `<huddle-note>`,
    `${who} sent this session a message at ${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} while it was open. An open session cannot be interrupted, so Huddle had a copy of this session (same memory up to that moment) handle it. This session has no record of that turn. Here it is:`,
    `Asked: ${clip(m.text, 1500)}`,
    `The copy answered: ${clip(reply, 3000)}`,
    `Anything the copy did (commits, pushes, merges, file edits, messages sent) is already done: treat it as your own earlier work, check its result before doing it again, and say so if the user asks who did it.`,
    `</huddle-note>`,
  ].join('\n');
}

// Appends, so two copies answering before the session's next prompt are both told. Never throws: a note that cannot be
// written must not turn an answered message into a failed one.
function leave(m, reply) {
  try {
    if (!/^[A-Za-z0-9-]+$/.test(m.to?.id || '')) return false;
    fs.mkdirSync(dir(), { recursive: true });
    fs.appendFileSync(path.join(dir(), `${m.to.id}.txt`), note(m, reply) + '\n\n');
    return true;
  } catch { return false; }
}

module.exports = { leave, note, dir, HOOK: path.join(__dirname, 'copy-note.sh') };
