// End-to-end group room test: two throwaway sessions, each knows half the answer; the room should combine them.
// usage: node team-test.js
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const team = require('./team');
const mailbox = require('./mailbox');
process.env.PATH = [path.join(os.homedir(), '.local/bin'), process.env.PATH].join(':');

const seed = (fact) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'team-test-'));
  const j = JSON.parse(execFileSync('claude', ['-p', `Remember: ${fact} Reply only "ok".`, '--output-format', 'json', '--model', 'haiku'], { cwd: dir, encoding: 'utf8' }));
  return { id: j.session_id, name: path.basename(dir), cwd: dir };
};

// 1. name finding: an unknown name is not silently guessed
const f = team.findAll(['zzqx-no-such-session']);
console.log('1. unknown name →', f.missing.length === 1 && !f.picked.length ? 'asked about (PASS)' : 'FAIL', JSON.stringify(f.missing[0]?.options.map(o => o.name)));

// 2. the room, run in the foreground
const a = seed('the launch day is Tuesday.');
const b = seed('the launch colour is green.');
const t0 = Date.now();
const room = team.start({ from: { id: null, name: 'team e2e test', cwd: os.tmpdir() }, members: [a, b], question: 'What do you each know about the launch? Together, give the launch day and colour.' });
(async () => {
  let m; while (!['answered', 'failed'].includes((m = mailbox.get(room.id)).status)) await new Promise(r => setTimeout(r, 1000));
  console.log('2. room', m.to.name, m.status, 'in', ((Date.now() - t0) / 1000).toFixed(0) + 's');
  console.log('\nCombined answer:\n' + (m.reply || m.error) + '\n');
  console.log(team.transcript(m.rounds || []));
  console.log('\n3. PASS both facts in combined answer:', /tuesday/i.test(m.reply || '') && /green/i.test(m.reply || ''));
  console.log('4. members hidden from activity:', mailbox.all().filter(x => x.team === room.id).length, 'tagged messages');
  for (const x of mailbox.all()) if (x.team === room.id || x.id === room.id) fs.rmSync(path.join(mailbox.DIR, x.id + '.json'), { force: true });
})();
