// Huddle's own voice, for a Mac with no Gemini key of its own (the voice service is cloud/server.js).
//
// Huddle asks the service for short-lived, single-use passes and connects to Google with one. Nothing you say and nothing
// Huddle says goes through the service: it learns only that this install used a pass, and for how many seconds.
// A few passes are fetched ahead, so holding ⌥ never waits for one.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const BASE = () => (process.env.HUDDLE_VOICE_URL ?? 'https://voice-production-53a5313e.up.railway.app').replace(/\/$/, ''); // "" switches Huddle's own voice off
const AHEAD = 2, SPARE_MS = 60000; // passes kept ready while you are talking; one within a minute of running out is not used
const home = () => process.env.HUDDLE_HOME || path.join(os.homedir(), 'Huddle');

// This install's code: random, made once, kept in ~/Huddle/install.json. It is not tied to your name, mail or Mac.
let code = null;
function install() {
  if (code) return code;
  const f = path.join(home(), 'install.json');
  try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (/^[a-f0-9]{32}$/.test(j.install)) return (code = j.install); } catch {}
  code = crypto.randomBytes(16).toString('hex');
  try { fs.mkdirSync(home(), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ install: code }) + '\n', { mode: 0o600 }); } catch {}
  return code;
}

let net = (...a) => fetch(...a); // a test stands in for the network
let passes = [], filling = null, changed = () => {};
// known: has the service answered yet (until then nothing is claimed either way)
// why: null = fine · 'used_up' = this month's voice is used · 'offline' = the service could not be reached · 'off' = switched off
const state = { plan: 'free', used: 0, limit: 0, why: BASE() ? null : 'off', known: false };
const tell = () => { try { changed({ ...state }); } catch {} };

async function call(method, where, body) {
  const r = await net(BASE() + where, { method, ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), signal: AbortSignal.timeout(8000) });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ...j };
}
const learn = (j) => { for (const k of ['plan', 'used', 'limit']) if (j[k] !== undefined) state[k] = j[k]; state.known = true; };
// A pass that ran out unused is handed back (the service counts 3 seconds for it), so the count stays true.
const live = () => { const keep = passes.filter(p => p.expires - Date.now() > SPARE_MS); for (let i = keep.length; i < passes.length; i++) used(0); passes = keep; return passes; };

// Fetch passes until AHEAD are ready. One fetch at a time; safe to call often.
function fill() {
  if (!BASE()) { state.why = 'off'; return Promise.resolve(); }
  if (filling) return filling;
  const want = AHEAD - live().length;
  if (want <= 0) return Promise.resolve();
  const was = state.why, knew = state.known;
  filling = call('POST', '/v1/pass', { install: install(), n: want }).then((j) => {
    if (j.status === 200 && Array.isArray(j.passes)) { passes.push(...j.passes); learn(j); state.why = null; }
    else if (j.status === 402) { learn(j); state.why = 'used_up'; }
    else state.why = 'offline';
  }, () => { state.why = 'offline'; }).finally(() => { filling = null; if (state.why !== was || state.known !== knew) tell(); }); // also the first answer: the list can now show the count
  return filling;
}

// One pass, to connect with now. → its token, or null when there is none to be had (see state.why).
async function take() {
  if (!live().length) await fill();
  const p = live().shift();
  if (live().length < AHEAD) setTimeout(fill, 0);
  return p ? p.token : null;
}
// That pass was used for this many seconds of sound.
function used(seconds) {
  if (!BASE()) return;
  call('POST', '/v1/used', { install: install(), seconds: Math.max(0, Math.round(seconds)) }).then((j) => {
    if (j.status !== 200) return; const was = state.used; learn(j);
    if (state.used >= state.limit && !live().length) state.why = 'used_up';
    if (state.used !== was) tell();
  }, () => {});
}
// The page where the paid plan is bought, for this install. → URL
async function checkout() {
  const j = await call('POST', '/v1/checkout', { install: install() });
  if (j.status !== 200 || !j.url) throw new Error(j.error || 'The checkout page could not be opened.');
  return j.url;
}

module.exports = {
  install, fill, take, used, checkout,
  can: () => live().length > 0,                       // is a pass ready right now
  hope: () => !!BASE() && state.why !== 'used_up',    // could one be had: not switched off, and the month is not used up
  state: () => ({ ...state }),
  onChange: (fn) => { changed = fn; },
  netIs: (f) => { net = f; passes = []; filling = null; code = null; Object.assign(state, { plan: 'free', used: 0, limit: 0, why: BASE() ? null : 'off', known: false }); }, // tests
};
