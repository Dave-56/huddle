// When a Codex or Grok session is waiting on you. Neither writes a status the way Claude Code does, so it is read from
// what the session itself wrote down (pipe/codex.js, pipe/grok.js):
//   1. it called its own "ask the user" tool and no answer is on file → the question is `needs`, word for word;
//   2. its turn ended and the last line of its answer is a question to you.
// A permission prompt ("allow this command?") is in neither tool's files, so Huddle cannot see that one.
const DAYS = 3;            // an older question is left alone, the same as a Claude Code one (sessions.js BLOCKED_DAYS)
const SETTLE_MS = 10000;   // a prompt you answer right away never counts as "needs you"

// The question a finished answer ends on, or ''. Its last line has to end in "?" and be a real sentence ("more?" is not).
function closing(answer) {
  const line = String(answer || '').trim().split('\n').pop().replace(/\*\*|__|`/g, '').replace(/^[\s>#*-]+/, '').trim();
  if (!/\?["”’')\]]*$/.test(line)) return '';
  const last = (/[^.!?]*\?["”’')\]]*$/.exec(line) || [''])[0].trim();
  if (last.split(/\s+/).length < 3) return '';
  return line.length <= 300 ? line : last;
}

// The words of a question out of an ask tool's input, whatever the tool calls the field ('' = none written down).
// Codex: { questions: [{ title | question, options }] }. Grok: { questions: [{ question, … }] } or { question }.
function question(input) {
  let a = input;
  if (typeof a === 'string') { try { a = JSON.parse(a); } catch { return ''; } }
  if (!a || typeof a !== 'object') return '';
  const of = (q) => typeof q === 'string' ? q : q && typeof q === 'object' ? String(q.question || q.title || q.prompt || q.text || q.header || '') : '';
  const all = Array.isArray(a.questions) ? a.questions.map(of) : [of(a.question || a.prompt || a.title)];
  return all.map(t => t.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ');
}

// What a row says while it waits. ask = an open question from its ask tool { text, at, here }, here = it sits in the
// session's own window (the turn is still going there), so a message from Huddle cannot answer it.
// ended = its finished answer { text, at }. → { needs, since, blocked, asked } or null.
// blocked = its turn is over: what you say to it next is the answer (the word Claude Code's rows use for the same thing).
function waits({ ask = null, ended = null, now = Date.now() } = {}) {
  const fresh = (at) => at && now - at < DAYS * 86400000;
  if (ask && fresh(ask.at)) {
    if (ask.here && now - ask.at < SETTLE_MS) return null;
    return { needs: ask.text || 'Has a question for you', since: ask.at, blocked: !ask.here, asked: !!ask.text };
  }
  const q = ended && fresh(ended.at) ? closing(ended.text) : '';
  return q ? { needs: q, since: ended.at, blocked: true, asked: true } : null;
}

module.exports = { closing, question, waits, DAYS };
