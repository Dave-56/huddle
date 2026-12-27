// Headless smoke test: two buddies answer one small question in a real Board chat.
// usage: node smoke.js
const path = require('path'), fs = require('fs'), os = require('os');
process.env.PATH = [path.join(os.homedir(), '.local/bin'), process.env.PATH].join(':');
const board = require('./board');
const { Conductor } = require('./conductor');

const H = fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-'));
const store = {
  cacheDir: path.join(H, 'cache'),
  data: { buddies: [{ name: 'Juno', job: 'Lead', shape: 'pebble', color: '#8FA876' }, { name: 'Pip', job: 'Researcher', shape: 'drop', color: '#D4B062' }], chats: {} },
  save() {},
  buddy(n) { const b = this.data.buddies.find(x => x.name === n); if (b) { b.dir = path.join(H, n); fs.mkdirSync(b.dir, { recursive: true }); } return b; },
};
fs.mkdirSync(store.cacheDir, { recursive: true });
const t0 = Date.now();
const c = new Conductor(store, (t, p) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', t, JSON.stringify(p).slice(0, 120)));

(async () => {
  const m = await board.post('Juno and Pip: name ONE well-known company that sells phone numbers to AI agents via API, with its URL. One or two sentences each.');
  store.data.chats[m.id] = { title: 'smoke', buddies: ['Juno', 'Pip'], status: 'idle', seen: {} };
  await c.run(m.id, []);
  const msgs = await board.thread(m.id);
  for (const x of msgs) console.log('---', x.by?.profile || 'Precious', ':', x.text.slice(0, 300));
  console.log('labels', JSON.stringify(msgs[0].labels)); console.log('roles', JSON.stringify(store.data.chats[m.id].roles)); console.log('marker leaked:', msgs.some(x => x.text.includes('[[')));
})().catch(e => { console.error('FAIL', e); process.exit(1); });
