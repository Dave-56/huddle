// Thin wrapper over the `vercel board` CLI. Swap this file to move off Board.
const { execFile } = require('node:child_process');
const path = require('node:path');

const V = path.join(__dirname, 'node_modules', '.bin', 'vercel');
const CHANNEL = 'huddle';

function run(args, { timeout = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(V, ['board', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout }, (err, out, errOut) => {
      if (err) return reject(new Error((errOut || err.message).slice(0, 500)));
      resolve(out);
    });
  });
}
const json = async (args, opts) => JSON.parse(await run([...args, '--json'], opts));

module.exports = {
  CHANNEL,
  post: (text, { as, attach = [] } = {}) =>
    json(['post', CHANNEL, text, ...(as ? ['--as', as] : []), ...attach.flatMap(f => ['--attach', f])]).then(r => r.message),
  reply: (root, text, { as, attach = [] } = {}) =>
    json(['reply', root, text, ...(as ? ['--as', as] : []), ...attach.flatMap(f => ['--attach', f])]).then(r => r.message),
  thread: (root) => json(['read', root]).then(r => [r.message, ...(r.replies || [])]),
  label: (root, kv) => run(['label', root, kv]),
  download: (id, dest) => run(['download', id, dest]),
  // Blocks until the next event in the channel after `cursor`. Returns {cursor, message}.
  waitNext: async (cursor) => {
    const r = await json(['wait', CHANNEL, ...(cursor ? ['--after', cursor] : [])], { timeout: 0 });
    return { cursor: r.event?.cursor, message: r.event?.message ?? r.message };
  },
  latestCursor: async () => (await json(['read', CHANNEL, '-n', '1'])).cursor,
};
