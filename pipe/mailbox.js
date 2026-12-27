// Local mailbox: one JSON file per message in ~/Huddle/pipe/msgs. Never leaves this Mac.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const DIR = path.join(os.homedir(), 'Huddle', 'pipe', 'msgs');
fs.mkdirSync(DIR, { recursive: true });

const file = (id) => path.join(DIR, `${id}.json`);

function write(msg) {
  const tmp = file(msg.id) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(msg, null, 2));
  fs.renameSync(tmp, file(msg.id)); // atomic
  return msg;
}

function create({ from, to, text }) {
  const id = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14) + '-' + crypto.randomBytes(3).toString('hex');
  return write({ id, from, to, text, status: 'queued', createdAt: new Date().toISOString(), reply: null, error: null });
}

function get(id) { try { return JSON.parse(fs.readFileSync(file(id), 'utf8')); } catch { return null; } }
function update(id, patch) { const m = get(id); if (!m) return null; return write({ ...m, ...patch }); }

function all() {
  return fs.readdirSync(DIR).filter(f => f.endsWith('.json')).map(f => get(f.slice(0, -5))).filter(Boolean)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

module.exports = { create, get, update, all, DIR };
