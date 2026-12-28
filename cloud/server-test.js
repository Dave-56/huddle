// The voice service with a made-up Google and a made-up Stripe: no network, nothing kept.   node cloud/server-test.js
const crypto = require('node:crypto');
const { service, memory } = require('./server');
let n = 0, fails = 0;
const ok = (name, pass, extra) => { n++; if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };
const A = 'a'.repeat(32), B = 'b'.repeat(32);
const net = { google: [], stripe: [], googleFails: false };
const fake = async (url, o) => {
  if (url.includes('auth_tokens')) { net.google.push(JSON.parse(o.body)); return net.googleFails ? { ok: false, status: 429, json: async () => ({ error: { message: 'quota' } }) } : { ok: true, status: 200, json: async () => ({ name: 'auth_tokens/t' + net.google.length }) }; }
  net.stripe.push({ body: o.body, auth: o.headers.authorization }); return { ok: true, status: 200, json: async () => ({ url: 'https://checkout.stripe.test/c/1' }) };
};
const env = { GEMINI_API_KEY: 'g', FREE_MINUTES: '1', PLUS_MINUTES: '3', STRIPE_SECRET_KEY: 'sk', STRIPE_PRICE_ID: 'price_1', STRIPE_WEBHOOK_SECRET: 'whsec' };
const make = (e = env) => service({ env: e, store: memory(), fetch: fake, log: () => {} });
const post = (s, p, b, ip = '1.1.1.1') => s.handle('POST', p, JSON.stringify(b), {}, ip);
const signed = (body, secret = 'whsec', t = Math.floor(Date.now() / 1000)) => ({ 'stripe-signature': `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}` });

(async () => {
  let s = make();
  let [st, b] = await post(s, '/v1/pass', { install: A, n: 2 });
  ok('a new install gets passes at once, no sign-up', st === 200 && b.passes.length === 2 && b.passes[0].token === 'auth_tokens/t1' && b.plan === 'free' && b.limit === 60, b);
  ok('each pass is for one use, the voice model only, and runs out in minutes', net.google[0].uses === 1 && /gemini-live/.test(net.google[0].bidiGenerateContentSetup.model) && Date.parse(net.google[0].newSessionExpireTime) - Date.now() < 11 * 60000, net.google[0]);
  ok('the key is never in what the Mac gets back', !JSON.stringify(b).includes('"g"') && Object.keys(b.passes[0]).join() === 'token,expires');
  [st, b] = await post(s, '/v1/used', { install: A, seconds: 40.2 });
  ok('the Mac says how long it was used, and that is counted', st === 200 && b.used === 41, b);
  [st, b] = await post(s, '/v1/used', { install: A, seconds: 30 });
  ok('second pass counted too', b.used === 71, b);
  [st, b] = await post(s, '/v1/used', { install: A, seconds: 999 });
  ok('a report with no pass behind it counts nothing', b.used === 71, b);
  { const s2 = make(); await post(s2, '/v1/pass', { install: B }); const [, u] = await post(s2, '/v1/used', { install: B, seconds: 0 }); ok('a pass handed back unused counts 3 seconds, not nothing', u.used === 3, u); }
  [st, b] = await post(s, '/v1/pass', { install: A });
  ok('the month is used up: no pass, and it says so', st === 402 && b.error === 'used_up' && b.used === 71 && b.limit === 60, [st, b]);
  [st, b] = await s.handle('GET', `/v1/plan?install=${A}`, '', {}, '1.1.1.1');
  ok('the plan can be read', st === 200 && b.plan === 'free' && b.used === 71, b);

  // never reporting does not make it free
  s = make({ ...env, FREE_MINUTES: '10' });
  for (let i = 0; i < 4; i++) await post(s, '/v1/pass', { install: B, n: 3 });
  [st, b] = await s.handle('GET', `/v1/plan?install=${B}`, '', {}, '1.1.1.1');
  ok('passes taken and never reported on are charged anyway', b.used === 120, b); // 12 taken, 6 may be held, 6 charged 20 s

  // paying
  s = make();
  await post(s, '/v1/pass', { install: A }); await post(s, '/v1/used', { install: A, seconds: 70 });
  [st, b] = await post(s, '/v1/checkout', { install: A });
  ok('checkout: a Stripe page for this install', st === 200 && b.url === 'https://checkout.stripe.test/c/1' && net.stripe.at(-1).body.includes(`client_reference_id=${A}`) && net.stripe.at(-1).body.includes('mode=subscription') && net.stripe.at(-1).auth === 'Bearer sk', net.stripe.at(-1));
  const paid = JSON.stringify({ type: 'checkout.session.completed', data: { object: { client_reference_id: A, subscription: 'sub_1' } } });
  [st] = await s.handle('POST', '/v1/stripe', paid, {}, '9.9.9.9');
  ok('a "paid" message that Stripe did not sign changes nothing', st === 400 && (await s.handle('GET', `/v1/plan?install=${A}`, '', {}, 'x'))[1].plan === 'free');
  [st] = await s.handle('POST', '/v1/stripe', paid, signed(paid, 'wrong'), '9.9.9.9');
  ok('…nor one signed with the wrong secret', st === 400);
  [st] = await s.handle('POST', '/v1/stripe', paid, signed(paid, 'whsec', Math.floor(Date.now() / 1000) - 3600), '9.9.9.9');
  ok('…nor an old one replayed', st === 400);
  [st] = await s.handle('POST', '/v1/stripe', paid, signed(paid), '9.9.9.9');
  [, b] = await s.handle('GET', `/v1/plan?install=${A}`, '', {}, 'x');
  ok('Stripe says paid: the install is on plus with the bigger amount', st === 200 && b.plan === 'plus' && b.limit === 180 && b.used === 70, b);
  [st, b] = await post(s, '/v1/pass', { install: A });
  ok('…and gets passes again', st === 200 && b.passes.length === 1, [st, b]);
  const gone = JSON.stringify({ type: 'customer.subscription.deleted', data: { object: { id: 'sub_1' } } });
  await s.handle('POST', '/v1/stripe', gone, signed(gone), '9.9.9.9');
  [, b] = await s.handle('GET', `/v1/plan?install=${A}`, '', {}, 'x');
  ok('Stripe says the plan ended: back to free', b.plan === 'free' && b.limit === 60, b);

  // misuse and trouble
  s = make();
  for (let i = 0; i < 5; i++) await post(s, '/v1/pass', { install: String(i).repeat(32) }, '7.7.7.7');
  [st, b] = await post(s, '/v1/pass', { install: 'c'.repeat(32) }, '7.7.7.7');
  ok('one network address cannot make new installs all day', st === 429, [st, b]);
  [st] = await post(s, '/v1/pass', { install: 'c'.repeat(32) }, '8.8.8.8');
  ok('…another address is not affected', st === 200);
  [st, b] = await post(s, '/v1/pass', { install: 'not an id' });
  ok('a bad install code is refused', st === 400, b);
  net.googleFails = true; [st, b] = await post(s, '/v1/pass', { install: '1'.repeat(32) }, '7.7.7.7'); net.googleFails = false;
  ok('Google gives no pass: it says so, and nothing is counted', st === 503 && (await s.handle('GET', `/v1/plan?install=${'1'.repeat(32)}`, '', {}, 'x'))[1].used === 0, [st, b]);
  [st, b] = await post(make({ ...env, STRIPE_SECRET_KEY: '' }), '/v1/checkout', { install: A });
  ok('paying not set up yet: it says so', st === 503 && /not set up/.test(b.error), b);
  [st] = await s.handle('GET', '/health', '', {}, 'x'); ok('health', st === 200);

  console.log(fails ? `\n${fails} of ${n} FAILED` : `\n${n} checks passed`);
  process.exit(fails ? 1 : 0);
})();
