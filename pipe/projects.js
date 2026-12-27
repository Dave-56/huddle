// Project folders Huddle can start work in: "start a Codex session in bible-trivia and fix X".
// Two sources, nothing typed in by hand: the folders your sessions already worked in, and the git folders kept in the
// usual places (~/dev, ~/code, …). HUDDLE_PROJECT_ROOTS (":"-separated) replaces the usual places.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOTS = ['dev', 'code', 'projects', 'src', 'repos', 'work', 'Sites'];
const roots = () => process.env.HUDDLE_PROJECT_ROOTS ? process.env.HUDDLE_PROJECT_ROOTS.split(':').filter(Boolean) : ROOTS.map(r => path.join(os.homedir(), r));
const isDir = (d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };
const words = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// A folder inside a git project is that project ("huddle/menubar" → "huddle"); one in no project stays itself.
function root(dir, home) {
  for (let d = dir, i = 0; i < 6 && d && d !== home && d !== '/'; d = path.dirname(d), i++) if (fs.existsSync(path.join(d, '.git'))) return d;
  return dir;
}

// → [{ name: the folder's own name, dir, at: when a session last worked there (0 = never) }], most recently used first.
// sessions = [{ workdir, cwd, lastActive }] (pipe/sessions.js list); a worktree counts as its project.
function list(sessions = []) {
  const home = os.homedir(), byDir = new Map();
  const add = (dir, at) => {
    dir = root(String(dir || '').replace(/\/\.claude\/worktrees\/.*$/, '').replace(/\/+$/, ''), home);
    // Not projects: your home folder, temp folders, and anything inside a hidden folder (~/.claude, ~/.codex, …).
    if (!dir || dir === home || dir === '/' || dir.startsWith(os.tmpdir()) || path.relative(home, dir).split(path.sep).some(x => x.startsWith('.') && x !== '..')) return;
    const have = byDir.get(dir);
    if (!have) byDir.set(dir, { name: path.basename(dir), dir, at }); else if (at > have.at) have.at = at;
  };
  for (const s of sessions) add(s.workdir || s.cwd, s.lastActive || 0);
  for (const r of roots()) {
    let ents = []; try { ents = fs.readdirSync(r, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) { const d = path.join(r, e.name); if (!e.name.startsWith('.') && !e.name.startsWith('_') && isDir(d) && fs.existsSync(path.join(d, '.git'))) add(d, 0); }
  }
  // Two folders with the same name are told apart by the folder they sit in ("AgentLine/text", "notes/text").
  const seen = new Map(); for (const p of byDir.values()) seen.set(p.name, (seen.get(p.name) || 0) + 1);
  for (const p of byDir.values()) if (seen.get(p.name) > 1) p.name = `${path.basename(path.dirname(p.dir))}/${p.name}`;
  return [...byDir.values()].filter(p => isDir(p.dir)).sort((a, b) => b.at - a.at || a.name.localeCompare(b.name));
}

// A typed or spoken folder name → { match, candidates }. Exact name > every word in it; a tie is never guessed.
function find(said, all) {
  const q = words(said); if (!q) return { match: null, candidates: [] };
  const exact = all.filter(p => words(p.name) === q);
  if (exact.length) return { match: exact.length === 1 ? exact[0] : null, candidates: exact };
  const qs = q.split(' '), hits = all.filter(p => { const n = words(p.name); return qs.every(w => n.includes(w)); });
  return { match: hits.length === 1 ? hits[0] : null, candidates: hits.slice(0, 5) };
}

module.exports = { list, find };
