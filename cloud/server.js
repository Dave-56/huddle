#!/usr/bin/env node
// Huddle's voice service. It lets a Huddle with no Gemini key of its own use Huddle's voice, up to a monthly amount.
//
// What it does: hands a Mac a short-lived, single-use pass for Gemini's Live API, and counts the seconds of voice each
// install has used this month. What it never sees: anything you say or anything Huddle says. With a pass the Mac talks
// to Google directly; no sound and no text passes through here.
//
//   POST /v1/pass      { install, n }        → { passes: [{ token, expires }], plan, used, limit }   402 when the month is used up
//   POST /v1/used      { install, seconds }  → { plan, used, limit }         the Mac says how long that pass was used
//   GET  /v1/plan?install=…                  → { plan, used, limit }
//   POST /v1/checkout  { install }           → { url }                       Stripe's checkout page for the paid plan
//   POST /v1/stripe                          Stripe tells us an install paid, or stopped paying
//
// Settings (environment): GEMINI_API_KEY, DATABASE_URL (Postgres; none = kept in memory, for trying it out),
// FREE_MINUTES (20), PLUS_MINUTES (120), STRIPE_SECRET_KEY, STRIPE_PRICE_ID, STRIPE_WEBHOOK_SECRET, PUBLIC_URL, PORT.
const http = require('node:http');
const crypto = require('node:crypto');

const GOOGLE = 'https://generativelanguage.googleapis.com/v1beta/auth_tokens';
const MODEL = process.env.HUDDLE_LIVE_MODEL || 'gemini-live-1';
const PASS_MS = 10 * 60000;   // a pass must be used within ten minutes of being handed out
const UNSAID = 20;            // seconds charged for a pass the Mac never reported on
const MIN = 3;                // the least a pass counts for, used or handed back unused
const OPEN_MAX = 6;           // passes an install may hold without having reported; older ones are charged UNSAID each
const NEW_PER_DAY = 5;        // new installs from one network address a day

const month = (d = new Date()) => d.toISOString().slice(0, 7);
const day = (d = new Date()) => d.toISOString().slice(0, 10);
const okId = (s) => typeof s === 'string' && /^[a-f0-9]{32,64}$/.test(s);

// ---- where the counts are kept. Both stores have the same five calls. An install row: { id, plan, month, used, open, sub }
function memory() {
  const rows = new Map(), fresh = new Map();
  return {
    async get(id) { return rows.get(id) ? { ...rows.get(id) } : null; },
    async put(r) { rows.set(r.id, { ...r }); },
    async bySub(sub) { for (const r of rows.values()) if (r.sub === sub) return { ...r }; return null; },
    async newToday(ip) { return fresh.get(`${day()} ${ip}`) || 0; },
    async countNew(ip) { const k = `${day()} ${ip}`; fresh.set(k, (fresh.get(k) || 0) + 1); },
  };
}
function postgres(url) {
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: url, max: 4 });
  const ready = pool.query(`create table if not exists installs (id text primary key, plan text not null default 'free', month text not null, used integer not null default 0, open integer not null default 0, sub text, made timestamptz not null default now());
    create table if not exists fresh (day text not null, ip text not null, n integer not null default 0, primary key (day, ip));`);
  const q = async (text, args) => { await ready; return (await pool.query(text, args)).rows; };
  return {
    async get(id) { return (await q('select id, plan, month, used, open, sub from installs where id = $1', [id]))[0] || null; },
    async put(r) { await q('insert into installs (id, plan, month, used, open, sub) values ($1,$2,$3,$4,$5,$6) on conflict (id) do update set plan = $2, month = $3, used = $4, open = $5, sub = $6', [r.id, r.plan, r.month, r.used, r.open, r.sub || null]); },
    async bySub(sub) { return (await q('select id, plan, month, used, open, sub from installs where sub = $1', [sub]))[0] || null; },
    async newToday(ip) { return (await q('select n from fresh where day = $1 and ip = $2', [day(), ip]))[0]?.n || 0; },
    async countNew(ip) { await q('insert into fresh (day, ip, n) values ($1, $2, 1) on conflict (day, ip) do update set n = fresh.n + 1', [day(), ip]); },
  };
}

// env, store, fetch and now can each be stood in for by a test.
function service({ env = process.env, store = env.DATABASE_URL ? postgres(env.DATABASE_URL) : memory(), fetch: net = fetch, log = console.log } = {}) {
  const limits = { free: (Number(env.FREE_MINUTES) || 20) * 60, plus: (Number(env.PLUS_MINUTES) || 120) * 60 };
  const view = (r) => ({ plan: r.plan, used: r.used, limit: limits[r.plan] || limits.free });
  // The install's row for this month. A new month starts the count again.
  async function row(id, ip, make) {
    let r = await store.get(id);
    if (!r) {
      if (!make) return { id, plan: 'free', month: month(), used: 0, open: 0, sub: null };
      if (await store.newToday(ip) >= NEW_PER_DAY) throw Object.assign(new Error('too many new installs from this network today'), { status: 429 });
      await store.countNew(ip);
      r = { id, plan: 'free', month: month(), used: 0, open: 0, sub: null };
    }
    if (r.month !== month()) { r.month = month(); r.used = 0; r.open = 0; }
    return r;
  }
  async function mint() {
    const at = (ms) => new Date(Date.now() + ms).toISOString();
    const r = await net(GOOGLE, { method: 'POST', headers: { 'x-goog-api-key': env.GEMINI_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ uses: 1, expireTime: at(PASS_MS + 5 * 60000), newSessionExpireTime: at(PASS_MS), bidiGenerateContentSetup: { model: `models/${MODEL}` } }) }); // one use, this voice model only
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.name) throw Object.assign(new Error(`Google gave no pass: ${r.status} ${String(j.error?.message || '').slice(0, 160)}`), { status: 503 });
    return { token: j.name, expires: Date.now() + PASS_MS };
  }

  const calls = {
    async 'POST /v1/pass'({ install, n }, ip) {
      if (!env.GEMINI_API_KEY) throw Object.assign(new Error('the voice service has no Gemini key'), { status: 503 });
      const r = await row(install, ip, true);
      if (r.used >= view(r).limit) return [402, { error: 'used_up', ...view(r) }];
      const want = Math.min(Math.max(Number(n) || 1, 1), 3);
      if (r.open + want > OPEN_MAX) { const over = r.open + want - OPEN_MAX; r.used += over * UNSAID; r.open -= over; } // passes it took and never reported on
      const passes = []; for (let i = 0; i < want; i++) passes.push(await mint());
      r.open += want; await store.put(r);
      return [200, { passes, ...view(r) }];
    },
    async 'POST /v1/used'({ install, seconds }, ip) {
      const r = await row(install, ip, false);
      if (r.open > 0) { r.open--; r.used += Math.min(Math.max(Math.ceil(Number(seconds) || 0), MIN), PASS_MS / 1000); await store.put(r); } // only for a pass it really holds
      return [200, view(r)];
    },
    async 'GET /v1/plan'({ install }, ip) { return [200, view(await row(install, ip, false))]; },
    async 'POST /v1/checkout'({ install }, ip) {
      if (!env.STRIPE_SECRET_KEY || !env.STRIPE_PRICE_ID) throw Object.assign(new Error('paying is not set up yet'), { status: 503 });
      await row(install, ip, false);
      const base = env.PUBLIC_URL || 'https://github.com/Dave-56/huddle';
      const form = new URLSearchParams({ mode: 'subscription', 'line_items[0][price]': env.STRIPE_PRICE_ID, 'line_items[0][quantity]': '1', client_reference_id: install, 'subscription_data[metadata][install]': install, success_url: `${base}?paid=1`, cancel_url: base });
      const s = await net('https://api.stripe.com/v1/checkout/sessions', { method: 'POST', headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() });
      const j = await s.json().catch(() => ({}));
      if (!s.ok || !j.url) throw Object.assign(new Error(`Stripe gave no checkout page: ${s.status} ${String(j.error?.message || '').slice(0, 160)}`), { status: 502 });
      return [200, { url: j.url }];
    },
  };

  // Stripe signs what it sends: t=<time>,v1=<HMAC-SHA256 of "time.body">. An unsigned or old message changes nothing.
  function fromStripe(raw, header) {
    const parts = Object.fromEntries(String(header || '').split(',').map(p => p.split('=')));
    if (!env.STRIPE_WEBHOOK_SECRET || !parts.t || !parts.v1 || Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return false;
    const want = crypto.createHmac('sha256', env.STRIPE_WEBHOOK_SECRET).update(`${parts.t}.${raw}`).digest('hex');
    return want.length === parts.v1.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(parts.v1));
  }
  async function stripe(raw, header) {
    if (!fromStripe(raw, header)) return [400, { error: 'not from Stripe' }];
    const ev = JSON.parse(raw), o = ev.data?.object || {};
    if (ev.type === 'checkout.session.completed' && okId(o.client_reference_id)) {
      const r = (await store.get(o.client_reference_id)) || { id: o.client_reference_id, month: month(), used: 0, open: 0 };
      await store.put({ ...r, plan: 'plus', sub: o.subscription || null }); log(`paid: an install moved to plus`);
    } else if (ev.type === 'customer.subscription.deleted' || (ev.type === 'customer.subscription.updated' && ['canceled', 'unpaid', 'incomplete_expired'].includes(o.status))) {
      const r = await store.bySub(o.id); if (r) { await store.put({ ...r, plan: 'free', sub: null }); log('stopped paying: an install moved to free'); }
    }
    return [200, { ok: true }];
  }

  // One request in, [status, body] out. ip = the caller's network address.
  async function handle(method, path, raw, headers = {}, ip = '?') {
    try {
      const u = new URL(path, 'http://x');
      if (method === 'GET' && u.pathname === '/health') return [200, { ok: true }];
      if (method === 'POST' && u.pathname === '/v1/stripe') return await stripe(raw, headers['stripe-signature']);
      const call = calls[`${method} ${u.pathname}`];
      if (!call) return [404, { error: 'no such address' }];
      let body = {}; if (method === 'POST') { try { body = JSON.parse(raw || '{}'); } catch { return [400, { error: 'not JSON' }]; } } else body = Object.fromEntries(u.searchParams);
      if (!okId(body.install)) return [400, { error: 'install must be 32 to 64 hex characters' }];
      return await call(body, ip);
    } catch (e) { if (!e.status) log(`failed: ${e.message}`); return [e.status || 500, { error: e.status ? e.message : 'something went wrong' }]; }
  }
  return { handle, limits };
}

module.exports = { service, memory };

if (require.main === module) {
  const svc = service();
  http.createServer((req, res) => {
    let raw = ''; req.setEncoding('utf8');
    req.on('data', (d) => { raw += d; if (raw.length > 100000) req.destroy(); });
    req.on('end', async () => {
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '?').split(',')[0].trim();
      const [status, body] = await svc.handle(req.method, req.url, raw, req.headers, ip);
      res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body));
    });
  }).listen(Number(process.env.PORT) || 8787, () => console.log(`Huddle voice service on ${process.env.PORT || 8787}; free ${svc.limits.free / 60} min, plus ${svc.limits.plus / 60} min a month; counts kept in ${process.env.DATABASE_URL ? 'Postgres' : 'memory (lost on restart)'}`));
}
