// Saving the Gemini key (pipe/key.js) with a stand-in for the Keychain and for Google: nothing real is read, saved or
// called.   node pipe/key-test.js
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { spawn } = require('node:child_process');
let fails = 0;
const ok = (name, pass, extra) => { if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-key-'));
const store = path.join(dir, 'item.json'), argsLog = path.join(dir, 'args.log'), fake = path.join(dir, 'security');
// A tiny `security`: one item, kept in a file. It writes down every argument it was started with.
fs.writeFileSync(fake, `#!/usr/bin/env node
const fs = require('fs'), store = ${JSON.stringify(store)}, a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(argsLog)}, a.join(' ') + '\\n');
const item = () => { try { return JSON.parse(fs.readFileSync(store, 'utf8')); } catch { return null; } };
if (a[0] === '-i') {
  const m = fs.readFileSync(0, 'utf8').match(/^add-generic-password -U -s (\\S+) -a "([^"]*)" -w "([^"]*)"\\n$/);
  if (!m) process.exit(1);
  fs.writeFileSync(store, JSON.stringify({ svce: m[1], acct: m[2], w: m[3] }));
} else if (a[0] === 'find-generic-password') {
  const it = item(); if (!it) process.exit(44);
  console.log(a.includes('-w') ? it.w : '    "acct"<blob>="' + it.acct + '"\\n    "svce"<blob>="' + it.svce + '"');
} else if (a[0] === 'delete-generic-password') { if (!item()) process.exit(44); fs.unlinkSync(store); }
else process.exit(1);
`, { mode: 0o755 });

const GOOD = 'AIzaGOODkey_0123456789-abcdefghij', BAD = 'AIzaBADkey__0123456789-abcdefghij';
const google = http.createServer((q, s) => { s.statusCode = q.headers['x-goog-api-key'] === GOOD ? 200 : 400; s.end('{}'); });

function run(args, input, env = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(__dirname, 'key.js'), ...args], { env: { ...process.env, GEMINI_API_KEY: '', HUDDLE_SECURITY_BIN: fake, HUDDLE_KEY_CHECK_URL: `http://127.0.0.1:${google.address().port}/`, ...env } });
    let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => resolve({ code, out }));
    p.stdin.end(input || '');
  });
}
const item = () => { try { return JSON.parse(fs.readFileSync(store, 'utf8')); } catch { return null; } };

google.listen(0, '127.0.0.1', async () => {
  let r = await run(['--check']);
  ok('no key yet: --check says so and where to make one', r.code === 2 && /No Gemini key is saved/.test(r.out) && /aistudio\.google\.com/.test(r.out), r);

  r = await run([], BAD + '\n');
  ok('a key Google refuses is not saved', r.code === 1 && /refuses/.test(r.out) && !item(), r);

  r = await run([], 'not a key\n');
  ok('something that is not a key is not saved', r.code === 1 && !item(), r);

  r = await run([], '\n');
  ok('nothing pasted: nothing saved', r.code === 1 && !item(), r);

  r = await run([], `  ${GOOD}  \n`);
  ok('a good key is saved under gemini-api-key', r.code === 0 && item()?.w === GOOD && item()?.svce === 'gemini-api-key' && item()?.acct === 'huddle', { r, item: item() });
  ok('it says to restart Huddle', /start it again/.test(r.out), r.out);
  ok('the key is never printed', !r.out.includes(GOOD));
  ok('the key is never an argument to another program', !fs.readFileSync(argsLog, 'utf8').includes(GOOD));

  r = await run(['--check']);
  ok('--check: saved and accepted', r.code === 0 && /Google accepts it/.test(r.out), r);

  // pipe/live.js is what the app reads the key with: it must find what key.js saved
  const got = await new Promise((resolve) => { const p = spawn(process.execPath, ['-e', `process.env.PATH=${JSON.stringify(dir)}+':'+process.env.PATH; process.stdout.write(String(require(${JSON.stringify(path.join(__dirname, 'live.js'))}).key()))`], { env: { ...process.env, GEMINI_API_KEY: '' } }); let o = ''; p.stdout.on('data', (d) => { o += d; }); p.on('close', () => resolve(o)); });
  ok('the app (pipe/live.js) reads the key that was saved', got === GOOD, got.length);

  fs.writeFileSync(store, JSON.stringify({ svce: 'gemini-api-key', acct: 'someone', w: 'AIzaOLDkey__0123456789-abcdefghij' }));
  r = await run([], GOOD + '\n');
  ok('a key saved earlier under another account is replaced, not doubled', r.code === 0 && item()?.w === GOOD && item()?.acct === 'someone', item());

  r = await run([], GOOD + '\n', { HUDDLE_KEY_CHECK_URL: 'http://127.0.0.1:9/' });
  ok('offline: saved, and it says the key was not checked', r.code === 0 && /Could not reach Google/.test(r.out) && item()?.w === GOOD, r);

  r = await run(['--remove']);
  ok('--remove deletes it', r.code === 0 && !item(), r);
  r = await run(['--remove']);
  ok('--remove with nothing saved is fine', r.code === 0 && /No Gemini key/.test(r.out), r);

  google.close(); fs.rmSync(dir, { recursive: true, force: true });
  console.log(fails ? `${fails} FAILED` : 'all passed'); process.exit(fails ? 1 : 0);
});
