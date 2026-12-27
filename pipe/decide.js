// A decision an agent needs from you. It ends its answer with one line Huddle turns into a panel:
//   Decide: Which headline? | Stop being the copy-paste | Your agents, one team
//   Decide: Weekly summary ready | Looks good (done) | Change it…
// "(done)" = finished work approved, nothing is sent back. "…" = you still have to say what. No line = nothing to decide.
const DECIDE_ASK = 'Only if you need the user to choose something, or you finished a piece of work they should approve, make the very last line of your reply "Decide: <the question, or what is ready, under 7 words> | <choice> | <choice>", with 2 or 3 choices of under 9 words each. When you ask them to approve finished work, end the one choice that approves it with "(done)", e.g. "Looks good (done)". Never put "(done)" on options they pick between: you will be told which one they picked. End a choice with "…" if the user then has to say more, e.g. "Change it…". Say the question in the spoken part too. Never add this line to a plain answer or just to offer more help.';

// → { text: the reply without the line, decide: { title, choices: [{ label, done?, more? }] } | null }
function splitDecide(text) {
  const m = /(?:^|\n)[ \t]*\**Decide:\**[ \t]*([^\n]+?)\s*$/i.exec(text);
  if (!m) return { text, decide: null };
  const [title, ...rest] = m[1].replace(/\*\*/g, '').split('|').map(x => x.trim()).filter(Boolean);
  const choices = rest.slice(0, 3).map(c => {
    const done = /\s*\(done\)\s*$/i.test(c), more = /(…|\.\.\.)$/.test(c);
    return { label: c.replace(/\s*\(done\)\s*$/i, '').replace(/\s*(…|\.\.\.)$/, ''), ...(done && { done }), ...(more && { more }) };
  }).filter(c => c.label);
  // Two "done"s = options to pick between, marked wrongly: the session has to hear which one it was.
  if (choices.filter(c => c.done).length > 1) choices.forEach(c => delete c.done);
  if (!title || choices.length < 2) return { text, decide: null };
  return { text: text.slice(0, m.index).trim(), decide: { title, choices } };
}
module.exports = { DECIDE_ASK, splitDecide };
