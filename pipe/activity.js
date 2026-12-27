// What the session is doing right now, in plain words, from Claude Code's own tool calls.
function activity(name, input = {}) {
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
  const cut = (t, n = 40) => { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
  if (name === 'WebSearch') return `Searching the web${input.query ? ` for "${cut(input.query, 32)}"` : ''}`;
  if (name === 'WebFetch') return `Reading ${host(input.url) || 'a web page'}`;
  if (name === 'Bash') return input.description ? cut(input.description) : 'Running a command';
  if (['Read', 'Grep', 'Glob', 'LS'].includes(name)) return 'Looking through files';
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)) return 'Editing files';
  if (name === 'Agent' || name === 'Task') return 'Sending a helper';
  if (['TodoWrite', 'TaskCreate', 'TaskUpdate'].includes(name)) return 'Planning';
  if (name === 'Skill') return input.skill ? `Using the ${input.skill} skill` : 'Using a skill';
  if (name === 'mcp__huddle__huddle_ask') return `Asking ${String(input.to || 'another session').split(' ')[0]}`;
  if (name === 'mcp__huddle__huddle_rename') return 'Renaming sessions';
  if (name === 'mcp__huddle__huddle_sessions') return 'Checking your sessions';
  if (/^mcp__claude-in-chrome__/.test(name)) return 'Using the browser';
  const m = /^mcp__(?:claude_ai_)?(.+?)__/.exec(name);
  if (m) return `Using ${m[1].replace(/[_-]/g, ' ')}`;
  return 'Working';
}
module.exports = { activity };
