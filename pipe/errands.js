// An errand: you told Huddle to have a session DO something ("tell billing to merge its pull request"). The session
// answering is not the errand being done, so Huddle keeps it open until the brain has seen that what you wanted is true,
// or has told you why it is not.
// It is not a new record: it is one more field on the message's own mailbox record (pipe/mailbox.js), which is already on
// disk, already has the session and the words that went out, and outlives a restart:
//   errand: { said, at, state: 'open' | 'done' | 'told' | 'dropped', told: [sig], toldAt, say?, why? }
//   said   your own words            told  the events already dealt with (never raised again)
//   say    a line the brain has worked out that has not been spoken yet (kept on disk, so a restart does not lose it)
//
//   start(said)             the field for a message that is going out
//   check(m, world)         what has happened to one message's errand since Huddle last looked: read-only.
//                           → null | { say } | { close: why } | { sig, kind: 'answer' | 'turn', text, heard }
//   lines(m, event)         what the brain is woken with (chief.happened)
//   told(errand, sig, …)    that event has been dealt with → the field to write back
//   spoken(errand) / close(errand, why)
const DAY = 24 * 3600000; // an errand nobody closed is let go after a day
const MAX = 6;            // events followed per errand: a session that keeps taking turns is not reported on for ever
const one = (t, n) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, n);

const start = (said, now = Date.now()) => ({ said: one(said, 400), at: new Date(now).toISOString(), state: 'open', told: [] });
const close = (e, why) => ({ ...e, state: e.state === 'open' ? 'dropped' : e.state, why: one(why, 80) });
const spoken = (e) => { const { say, ...rest } = e; return rest; };
// state: 'open' = keep following, 'done' = the outcome is true, 'told' = you were told why it is not. say = the line to speak, if any.
const told = (e, sig, state = 'told', say = '', now = Date.now()) => ({ ...spoken(e), state, told: [...(e.told || []).filter(s => s !== sig), sig], toldAt: now, ...(say && { say: one(say, 700) }) });

//   mail   every mailbox record, newest first (mailbox.all())
//   list   () → every session (sessions.list({ all: true })); only asked for when a later turn could be there
function check(m, { mail = [], list = () => [], now = Date.now() } = {}) {
  const e = m?.errand; if (!e) return null;
  if (e.say) return { say: e.say }; // worked out, not yet spoken
  if (e.state !== 'open') return null;
  if (now - Date.parse(e.at) > DAY) return { close: 'a day old' };
  const was = (sig) => (e.told || []).includes(sig);
  if (m.status === 'failed') return { close: 'it was not sent' }; // said as a send that failed, like any other
  if (m.status !== 'answered') return null;
  if ((e.told || []).length >= MAX) return { close: 'followed long enough' }; // so the list of what was told never grows past this
  const first = `answer:${m.id}`;
  if (!was(first)) return m.decide ? { close: 'it asks you a question' } // said with its question, and it sits under NEEDS YOU
    : { sig: first, kind: 'answer', text: m.say || m.reply, heard: false };
  if (!m.to?.id) return null;
  // The session after its first answer: has it ended another turn?
  const newer = mail.find(r => r && r.id !== m.id && !r.team && r.to?.id === m.to.id && String(r.createdAt) > String(m.createdAt)); // the newest thing sent to it since
  if (newer?.errand) return { close: 'a newer errand went to the same session' };
  if (newer && ['queued', 'waking'].includes(newer.status)) return null; // it is being answered right now
  const row = list().find(s => s.id === m.to.id), since = Math.max(e.toldAt || 0, Date.parse(m.answeredAt) || 0);
  if (!row || row.state === 'working' || !row.turn?.text || !(row.turn.at > since + 5000) || was(`turn:${row.turn.at}`)) return null;
  // heard = that turn is the answer to something else you sent it, which Huddle reads to you as always
  return { sig: `turn:${row.turn.at}`, kind: 'turn', text: row.turn.text, heard: !!newer && newer.status === 'answered' && (Date.parse(newer.answeredAt) || 0) > since };
}

function lines(m, ev) {
  const name = one(m.to?.name, 80);
  return [`An errand you own. The user said: "${one(m.errand.said, 300)}". Huddle sent session "${name}" this: "${one(m.text, 400)}"`,
    ev.kind === 'answer' ? `"${name}" has answered: "${one(ev.text, 700)}"`
      : `"${name}" has since ended another turn. It said: "${one(ev.text, 700)}"${ev.heard ? ' (The user sent it something else themselves and Huddle already read this answer to them: say only what it changes for the errand, or nothing.)' : ''}`,
    'Nobody has told the user how the errand went. An answer is not the outcome: look for yourself whether what the user wanted is now true (a command that only reads, or read_session), then reply as ERRANDS says: one or two short spoken sentences, and "outcome".'];
}

module.exports = { start, check, lines, told, spoken, close, DAY, MAX };
