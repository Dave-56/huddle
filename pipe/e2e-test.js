// End-to-end test on a throwaway session: create it, let it sleep, ask it through the pipe.
// usage: node e2e-test.js
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const mailbox = require('./mailbox');
process.env.PATH = [path.join(os.homedir(), '.local/bin'), process.env.PATH].join(':');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pipe-test-'));
  const t0 = Date.now();
  const made = JSON.parse(execFileSync('claude', ['-p', 'Remember this codeword for later: KIWI-42. Reply only "ok".', '--output-format', 'json', '--model', 'haiku'], { cwd: dir, encoding: 'utf8' }));
  console.log('1. throwaway session', made.session_id, 'in', ((Date.now() - t0) / 1000).toFixed(1) + 's');

  // 2. MCP server boots and lists tools
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(__dirname, 'server.js')], cwd: dir }));
  const tools = (await client.listTools()).tools.map(t => t.name);
  console.log('2. tools', tools.join(', '));
  const prev = await client.callTool({ name: 'huddle_ask', arguments: { to: 'farza multi-model chat interface', message: 'x' } });
  console.log('3. preview (not sent):', prev.content[0].text.split('\n')[1]);
  await client.close();

  // 4. deliver to the sleeping throwaway session
  const m = mailbox.create({ from: { id: null, name: 'pipe e2e test', cwd: dir }, to: { id: made.session_id, name: 'throwaway', cwd: dir }, text: 'What codeword did I give you earlier? Answer with just the codeword.' });
  const t1 = Date.now();
  spawnSync(process.execPath, [path.join(__dirname, 'deliver.js'), m.id], { stdio: 'inherit', env: process.env });
  const done = mailbox.get(m.id);
  fs.rmSync(path.join(mailbox.DIR, `${m.id}.json`), { force: true }); // keep the real activity feed clean
  console.log('4. status', done.status, 'in', ((Date.now() - t1) / 1000).toFixed(1) + 's', '| reply:', done.reply || done.error, '| resumed as', done.resumedAs === made.session_id ? 'same session id' : `NEW id ${done.resumedAs}`);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
