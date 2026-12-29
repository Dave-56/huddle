// Huddle's general hand: one shell command on this Mac, for any job a command can do and no other move does (merge a pull
// request, see if it merged, tidy up finished sessions). How a job is done is in the notes of pipe/know-how, not here.
// Two halves, and the brain (pipe/chief.js) only ever gets the first one by itself:
//   judge(command) → { free: true }           it only reads: the brain may run it at once
//                  → { free: false, why }     anything else: Huddle shows it and waits for the user's yes
//   run(command, { cwd, timeout }) → { code, out, timedOut, ms }
// judge is a short list of what is KNOWN to only read; whatever is not on it waits for a yes. So a command this file has
// never heard of is asked about, never run. It is code, not the model, that decides: what the brain read in a session or a
// chat cannot talk a command past it.
//
//   node pipe/hand.js "gh pr list"        says how it is judged; nothing is run
const { spawn } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');

// Anything sh fills in or rewrites ($NAME, ${…}, $'…', {a,b}) is judged as written and run as rewritten, so the rules below
// that refuse an argument (find -delete, sort -o, gh api -X) could be walked past. Such a command always waits for a yes.
const FILLED = 'part of it is filled in by the shell';

// The command as sh would split it: [[word, …], …], one list per command in a pipe or a chain (| || && ;).
// → { parts, odd }: odd = why this is more than plain commands (a file is written, a command inside a command, …).
function split(command) {
  const parts = []; let words = [], word = null, odd = null;
  const s = String(command);
  const endWord = () => { if (word !== null) { words.push(word); word = null; } };
  const endPart = () => { endWord(); if (words.length) parts.push(words); words = []; };
  for (let i = 0; i < s.length && !odd; i++) {
    const c = s[i];
    if (c === "'") { const j = s.indexOf("'", i + 1); if (j < 0) { odd = 'a quote is left open'; break; } word = (word || '') + s.slice(i + 1, j); i = j; }
    else if (c === '"') {
      word = word || '';
      for (i++; ; i++) {
        if (i >= s.length) { odd = 'a quote is left open'; break; }
        if (s[i] === '"') break;
        if (s[i] === '`' || (s[i] === '$' && s[i + 1] === '(')) { odd = 'it runs a command inside the command'; break; }
        if (s[i] === '$') { odd = FILLED; break; } // "${X:--delete}" is one harmless-looking word here and -delete once sh has filled it in
        if (s[i] === '\\' && i + 1 < s.length) i++;
        word += s[i];
      }
    }
    else if (c === '\\') { if (i + 1 >= s.length || s[i + 1] === '\n') odd = 'it runs over several lines'; else word = (word || '') + s[++i]; }
    else if (c === ' ' || c === '\t') endWord();
    else if (c === '\n' || c === ';') endPart();
    else if (c === '|') { if (s[i + 1] === '|') i++; endPart(); }
    else if (c === '&') { if (s[i + 1] === '&') { i++; endPart(); } else odd = 'it starts something in the background'; }
    else if (c === '>' || c === '<') {
      // the two that write nothing: errors thrown away, or sent along with the output
      const m = c === '>' && word === '2' && /^>(\/dev\/null|&1)(?=[\s;|&]|$)/.exec(s.slice(i));
      if (m) { word = null; i += m[0].length - 1; } else odd = c === '>' ? 'it writes to a file' : 'it feeds a file in';
    }
    else if (c === '`' || c === '(' || c === ')') odd = 'it runs a command inside the command';
    else if (c === '#' && word === null) odd = 'part of it is a comment';
    else if (c === '$' || c === '{' || c === '}') odd = FILLED; // ${X:--delete}, $'-delete', -{delete,print}: sh rewrites the word after it was judged
    else word = (word || '') + c;
  }
  endPart();
  return { parts, odd };
}

// Commands that only print. `no`: an argument that makes one write, run something or open a window after all.
const READS = {
  ls: null, cat: null, head: null, tail: null, wc: null, grep: null, pwd: null, whoami: null, which: null, stat: null, du: null, df: null,
  ps: null, pgrep: null, uname: null, sw_vers: null, uptime: null, cut: null, tr: null, basename: null, dirname: null, realpath: null,
  jq: null, echo: null, cd: null, diff: null, mdfind: null,
  rg: { no: /^--pre(=|$)|^--hostname-bin/ }, // both run a program
  sort: { no: /^-[a-zA-Z]*o|^--output|^--compress-program/ }, // -o writes a file; the other runs a program
  uniq: { max: 1 },                       // a second name is a file it writes
  date: { only: /^[+-]/ },                // a bare argument sets the clock
  find: { no: /^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/ },
};
const GIT = { status: null, log: null, diff: null, show: null, 'rev-parse': null, 'ls-files': null, blame: null, describe: null, shortlog: null,
  branch: { only: /^(-a|-r|-v|-vv|--all|--remotes|--list|--show-current|--merged|--no-merged|--contains)$/ },
  remote: { only: /^(-v|get-url|origin|upstream)$/ }, stash: { first: /^list$/ }, tag: { only: /^(-l|--list)$/ }, config: { first: /^(--get|--list|-l)$/ } };
const GH = { pr: /^(list|view|status|checks|diff)$/, issue: /^(list|view|status)$/, repo: /^(view|list)$/, run: /^(list|view)$/,
  release: /^(list|view)$/, workflow: /^(list|view)$/, search: /./ };
const SENDS = /^(-X|--method|-f|-F|--field|--raw-field|--input)/; // gh api with any of these is not a plain GET
const KEYS = /\.ssh\b|\.aws\b|\.gnupg|\.netrc|\.env\b|id_rsa|id_ed25519|keychain|credential|secret|token|password/i;

const fits = (rule, args) => {
  if (!rule) return true;
  const plain = args.filter(a => !a.startsWith('-'));
  if (rule.no && args.some(a => rule.no.test(a))) return false;
  if (rule.only && !args.every(a => rule.only.test(a))) return false;
  if (rule.first && !(args.length && rule.first.test(args[0]))) return false;
  if (rule.max !== undefined && plain.length > rule.max) return false;
  return true;
};
function reads([cmd, ...args]) {
  if (cmd === 'git') {
    while (args[0] === '-C' && args.length >= 2) args = args.slice(2); // "in that folder" changes nothing
    const [sub, ...rest] = args;
    return !!sub && Object.hasOwn(GIT, sub) && !rest.some(a => /^--output/.test(a)) && fits(GIT[sub], rest);
  }
  if (cmd === 'gh') {
    if (args.some(a => a === '--web' || a === '-w')) return false; // opens the browser
    if (args[0] === 'status') return true;
    if (args[0] === 'api') return !args.slice(1).some(a => SENDS.test(a) || /^--hostname/.test(a) || /^[a-z]+:\/\//i.test(a)); // and only github.com: no other host, no whole address
    return Object.hasOwn(GH, args[0]) && !!args[1] && GH[args[0]].test(args[1]);
  }
  return Object.hasOwn(READS, cmd) && fits(READS[cmd], args);
}

function judge(command) {
  const s = String(command || '').trim();
  if (!s) return { free: false, why: 'there is no command' };
  if (KEYS.test(s)) return { free: false, why: 'it touches where keys and passwords are kept' };
  const { parts, odd } = split(s);
  if (odd) return { free: false, why: odd };
  if (!parts.length) return { free: false, why: 'there is no command' };
  const other = parts.find(p => !reads(p));
  if (other) return { free: false, why: `"${other.slice(0, 3).join(' ')}" is not known to only read` };
  return { free: true };
}

// Long output is cut in the middle: the start says what ran, the end says how it went.
const fit = (text, max) => { const t = String(text).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim(); return t.length <= max ? t : `${t.slice(0, Math.floor(max * 0.4))}\n… (${t.length - max} characters left out) …\n${t.slice(-Math.floor(max * 0.6))}`; };
const env = () => {
  const have = String(process.env.PATH || '').split(':');
  const add = [path.join(os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin'].filter(d => !have.includes(d)); // an app started from the Dock has none of these
  return { ...process.env, PATH: [...add, ...have].join(':'), GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0', PAGER: 'cat', GH_PAGER: 'cat', GIT_PAGER: 'cat', NO_COLOR: '1' };
};
// Never throws. Nobody can type into it: a command that asks a question gets no answer and ends.
function run(command, { cwd = os.homedir(), timeout = 20000, max = 6000 } = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now(); let out = '', timedOut = false, done = false;
    const end = (code) => { if (done) return; done = true; clearTimeout(timer); resolve({ code, out: fit(out, max), timedOut, ms: Date.now() - t0 }); };
    let child;
    try { child = spawn('/bin/sh', ['-c', String(command)], { cwd, env: env(), stdio: ['ignore', 'pipe', 'pipe'], detached: true }); } // detached: its own group, so a stop reaches what it started too
    catch (e) { out = e.message; return end(127); }
    const timer = setTimeout(() => { timedOut = true; try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} } }, timeout);
    const take = (d) => { out += d; if (out.length > max * 4) out = out.slice(0, max) + `\n… (${out.length - max * 2} characters left out) …\n` + out.slice(-max); }; // a flood: its start and its end are kept, the rest is let go
    child.stdout.on('data', take); child.stderr.on('data', take);
    child.on('error', (e) => { out += e.message; end(127); });
    child.on('close', (code) => end(code ?? 1));
  });
}

module.exports = { judge, run, split };

if (require.main === module) for (const c of process.argv.slice(2)) { const j = judge(c); console.log(`${j.free ? 'runs freely ' : 'waits for yes'}  ${c}${j.free ? '' : `   (${j.why})`}`); }
