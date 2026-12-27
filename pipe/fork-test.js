// Checks that asking a COPY of a session (--fork-session) keeps its memory and leaves the original untouched.
// usage: node fork-test.js   (throwaway session only)
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.PATH = [path.join(os.homedir(), '.local/bin'), process.env.PATH].join(':');
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CLAUDE')));
const run = (args, cwd) => JSON.parse(execFileSync('claude', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fork-test-'));
const a = run(['-p', 'Remember the codeword PLUM-9. Reply only "ok".', '--output-format', 'json', '--model', 'haiku'], dir);
const transcript = fs.readdirSync(path.join(os.homedir(), '.claude', 'projects')).map(d => path.join(os.homedir(), '.claude', 'projects', d, a.session_id + '.jsonl')).find(f => fs.existsSync(f));
const before = fs.readFileSync(transcript, 'utf8').split('\n').length;
const t = Date.now();
const b = run(['-p', 'What codeword did I give you? Just the codeword.', '--resume', a.session_id, '--fork-session', '--output-format', 'json', '--model', 'haiku'], dir);
const after = fs.readFileSync(transcript, 'utf8').split('\n').length;
console.log('copy replied:', b.result.trim(), `in ${((Date.now() - t) / 1000).toFixed(1)}s`);
console.log('copy id differs from original:', b.session_id !== a.session_id);
console.log('original transcript untouched:', before === after, `(${before} → ${after} lines)`);
