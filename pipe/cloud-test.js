// Huddle's own voice, the Mac side, with a made-up voice service: no network.   node pipe/cloud-test.js
const os = require('node:os'), fs = require('node:fs'), path = require('node:path');
process.env.HUDDLE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-cloud-'));
process.env.HUDDLE_VOICE_URL = 'https://voice.test';
process.env.HUDDLE_NO_KEYCHAIN = '1'; // never the real key
const hide = (u) => String(u).replace(/([?&]key=)[^&]+/, '$1<hidden>');
const cloud = require('./cloud'), live = require('./live');
let n = 0, fails = 0;
const ok = (name, pass, extra) => { n++; if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const svc = { calls: [], used: 0, limit: 1200, down: false, life: 600000, n: 0 };
const net = async (url, o = {}) => { const b = o.body ? JSON.parse(o.body) : {}; svc.calls.push({ path: url.replace('https://voice.test', ''), ...b });
  if (svc.down) throw new Error('offline');
  const view = { plan: 'free', used: svc.used, limit: svc.limit }, res = (status, j) => ({ status, json: async () => j });
  if (url.endsWith('/v1/pass')) return svc.used >= svc.limit ? res(402, { error: 'used_up', ...view }) : res(200, { passes: Array.from({ length: b.n }, () => ({ token: 'auth_tokens/p' + (++svc.n), expires: Date.now() + svc.life })), ...view });
  if (url.endsWith('/v1/used')) { svc.used += Math.max(b.seconds, 3); return res(200, { ...view, used: svc.used }); }
  if (url.endsWith('/v1/checkout')) return res(200, { url: 'https://checkout.test/1' });
  return res(404, {}); };
const fresh = () => { cloud.netIs(net); svc.calls.length = 0; };

(async () => {
  fresh(); const changes = []; cloud.onChange((s) => changes.push(s.why));
  ok('before anything is fetched there is no pass ready, but one can be had', cloud.can() === false && cloud.hope() === true);
  await cloud.fill();
  const id = cloud.install();
  ok('it fetches two passes ahead, with a random install code and nothing else about you', cloud.can() && svc.calls.length === 1 && svc.calls[0].n === 2 && /^[a-f0-9]{32}$/.test(id) && Object.keys(svc.calls[0]).sort().join() === 'install,n,path', svc.calls[0]);
  ok('the install code is kept, readable only by you', JSON.parse(fs.readFileSync(path.join(process.env.HUDDLE_HOME, 'install.json'), 'utf8')).install === id && (fs.statSync(path.join(process.env.HUDDLE_HOME, 'install.json')).mode & 0o077) === 0);
  ok('its state says the voice is fine', cloud.state().why === null && cloud.state().limit === 1200 && changes.length === 1 && changes[0] === null, changes.map(String));
  const a = await cloud.take(), b = await cloud.take();
  ok('each pass is handed out once', a === 'auth_tokens/p1' && b === 'auth_tokens/p2');
  await sleep(20);
  ok('taking one fetches the next in the background', cloud.can() && svc.calls.filter(c => c.path === '/v1/pass').length >= 2);

  // Gemini is reached with the pass, at the address that accepts one, and the seconds are reported
  { const dialed = []; const sock = { send() {}, close() {} }; fresh(); await cloud.fill();
    const h = live.speak('Hello.', { dial: async (u) => { dialed.push(u); setTimeout(() => { sock.onmessage(JSON.stringify({ setupComplete: {} })); sock.onmessage(JSON.stringify({ serverContent: { modelTurn: { parts: [{ inlineData: { data: Buffer.alloc(96000).toString('base64') } }] } } })); sock.onmessage(JSON.stringify({ serverContent: { turnComplete: true } })); }, 5); return sock; }, onEnd: () => {} });
    await sleep(60);
    ok('with no key of your own, Huddle speaks through a pass, never a key', dialed.length === 1 && /BidiGenerateContentConstrained\?access_token=auth_tokens%2Fp\d+$/.test(dialed[0]) && !/[?&]key=/.test(dialed[0]), dialed.map(hide));
    const rep = svc.calls.find(c => c.path === '/v1/used');
    ok('the 2 seconds it spoke are reported, and only that number', rep && rep.seconds === 2 && Object.keys(rep).sort().join() === 'install,path,seconds', rep); h.stop(); }

  // your own key wins, and nothing is counted
  { fresh(); process.env.GEMINI_API_KEY = 'own-key'; delete require.cache[require.resolve('./live')]; const mine = require('./live'); const dialed = [];
    mine.speak('Hello.', { dial: async (u) => { dialed.push(u); return { send() {}, close() {} }; }, onEnd: () => {} }); await sleep(20);
    ok('your own key saved: Huddle uses it and the voice service is not asked at all', mine.can() && /BidiGenerateContent\?key=own-key$/.test(dialed[0]) && svc.calls.length === 0, { dialed: dialed.map(hide), calls: svc.calls });
    delete process.env.GEMINI_API_KEY; delete require.cache[require.resolve('./live')]; }

  // used up
  fresh(); changes.length = 0; svc.used = 1200; await cloud.fill();
  ok('the month is used up: no pass, and it knows why', !cloud.can() && !cloud.hope() && cloud.state().why === 'used_up' && (await cloud.take()) === null && changes.includes('used_up'), cloud.state());
  { const fresh2 = require('./live'); let err = null; fresh2.cloudIs(cloud); fresh2.speak('x', { onEnd: (e) => { err = e; } }); await sleep(20);
    ok('…so Huddle does not speak at all (no other voice is tried here)', err && /no voice/.test(err.message), err && err.message); }
  svc.used = 0;

  // the service cannot be reached
  fresh(); svc.down = true; await cloud.fill();
  ok('the voice service cannot be reached: no pass, why = offline, nothing thrown', !cloud.can() && cloud.state().why === 'offline');
  svc.down = false; await cloud.fill();
  ok('…and it comes back by itself', cloud.can() && cloud.state().why === null);

  // a pass that ran out unused
  fresh(); svc.life = 61000; await cloud.fill(); svc.life = 600000; await sleep(1100);
  ok('a pass about to run out is not used', (await cloud.take()) !== null && svc.calls.filter(c => c.path === '/v1/used' && c.seconds === 0).length === 2, svc.calls.map(c => c.path + (c.seconds ?? '')));
  ok('checkout gives the page to pay on', (await cloud.checkout()) === 'https://checkout.test/1');
  process.env.HUDDLE_VOICE_URL = ''; fresh(); await cloud.fill();
  ok("switched off (HUDDLE_VOICE_URL empty): nothing is asked of anyone", svc.calls.length === 0 && cloud.state().why === 'off' && !cloud.can());

  console.log(fails ? `\n${fails} of ${n} FAILED` : `\n${n} checks passed`);
  process.exit(fails ? 1 : 0);
})();
