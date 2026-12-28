// First-run onboarding: six screens on one card. Everything shown comes from onboarding.js (main process): the sessions,
// the chats, the permission states and the first request's result are all the real ones, or the screen says it doesn't know.
const $ = (id) => document.getElementById(id);
const call = (name, arg) => window.onboard.call(name, arg);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const { tile, label, huddle: huddleMark } = window.marks;
const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`; };
const N = 6;
const svg = (d, w = 15, sw = 2.8) => `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const TICK = `<span class="tick" role="img" aria-label="Done">${svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>')}</span>`;
const DOTS = '<span class="dots" role="img" aria-label="Working">•••</span>';
const BANG = '<span class="bang" role="img" aria-label="Didn’t work">!</span>';
const GLYPH = { mic: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/>', speech: '<path d="M5 7h14M5 12h14M5 17h8"/>', keys: '<rect x="3" y="6" width="18" height="12" rx="3"/><path d="M8 12h8"/>' };
const glyphTile = (g) => `<span class="tile" style="--s:38px;color:var(--ink)" aria-hidden="true">${svg(GLYPH[g], 20, 2.2)}</span>`;
const lock = (text) => `<div class="lock"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/></svg><span>${esc(text)}</span></div>`;
const row = (mark, title, name, sub, right = '', extra = '') => `<div class="row">${mark}<div class="tx"><div class="t1" title="${esc(title + (name ? ' · ' + name : ''))}"><b>${esc(title)}</b>${name ? `<span> · ${esc(name)}</span>` : ''}</div>${sub}${extra}</div>${right}</div>`;
const sub = (t, wrap) => `<div class="t2${wrap ? ' wrap' : ''}" title="${esc(t)}">${esc(t)}</div>`;

const S = { step: 1, boot: null, found: null, uses: new Set(), tools: null, pain: null, painText: '', chats: null, connecting: false, voice: null, opened: {}, sug: null, text: '', run: null, timer: null };

function frame({ h1, small, lead, body, foot }) {
  $('steps').innerHTML = Array.from({ length: N }, (_, i) => `<i${i + 1 === S.step ? ' class="on"' : ''}></i>`).join('');
  $('steps').setAttribute('aria-label', `Step ${S.step} of ${N}`);
  $('h1').textContent = h1; $('h1').className = small ? 'small' : '';
  $('lead').textContent = lead;
  $('body').innerHTML = body; $('foot').innerHTML = foot;
}
const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
function go(n) { clearInterval(S.timer); S.timer = null; S.step = n; call('step', n); render(); }

// 1 · the sessions Huddle found
function s1() {
  const f = S.found;
  const rows = f && f.rows.map(r => row(tile(r.src), r.tool, r.name, sub(r.said || '—'), `<span class="when">${esc(ago(r.at))}</span>`)).join('');
  frame({ h1: 'Meet your AI team.', lead: f ? f.lead : 'Looking for your sessions…',
    body: (!f ? '' : f.total ? rows + (f.more ? `<div class="more">and ${f.more} more session${f.more === 1 ? '' : 's'}</div>` : '')
      : `<div class="empty">${tile('huddle', 44)}<b>No sessions found yet</b><span>Open a Claude Code session and it shows up here by itself. Chats in your browser (ChatGPT, Claude, Grok) are connected a few screens on. You can also carry on now and open one later.</span></div>`)
      + lock('Discovery happens locally on your Mac.'),
    foot: '<span></span><button class="cta" id="next" type="button">Continue</button>' });
  on('next', () => go(2));
}
async function load1() { S.found = await call('found'); if (S.step === 1) s1(); }

// 2 · how you work (research: saved only on Continue)
// One question: what you mainly use AI for (pick one, on a two-column grid). The tools are not asked again: the ones found
// on this Mac are one line, and "Change" opens the full list. Nothing found = the list is open from the start.
function s2() {
  const mine = S.boot.tools.filter(t => S.tools.has(t)), open = S.toolsOpen || !mine.length;
  const said = mine.length > 1 ? `${mine.slice(0, -1).join(', ')} and ${mine[mine.length - 1]}` : mine[0];
  const uses = `<div class="grid">${S.boot.uses.map((c, i) => `<button class="pick" type="button" data-i="${i}" aria-pressed="${S.uses.has(c)}">${esc(c)}<i aria-hidden="true">✓</i></button>`).join('')}</div>`;
  const tools = open ? `<div class="q">Which AI tools do you use regularly?</div><div class="chips quiet">${S.boot.tools.map((c, i) => `<button class="chip" type="button" data-i="${i}" aria-pressed="${S.tools.has(c)}">${esc(c)}</button>`).join('')}</div>`
    : `<div class="q">AI tools found on this Mac</div><div class="tools"><span>${esc(said)}</span><button class="change" id="change" type="button">Change</button></div>`;
  frame({ h1: 'Tell us how you work.', lead: '',
    body: `<div class="q">What do you primarily use AI for?</div>${uses}<div class="gap wide"></div>${tools}${lock(S.boot.share)}`,
    foot: '<button class="link" id="skip" type="button">Skip</button><button class="cta" id="next" type="button">Continue</button>' });
  document.querySelectorAll('.pick').forEach(b => (b.onclick = () => { const v = S.boot.uses[b.dataset.i], was = S.uses.has(v); S.uses.clear(); if (!was) S.uses.add(v); document.querySelectorAll('.pick').forEach(x => x.setAttribute('aria-pressed', S.uses.has(S.boot.uses[x.dataset.i]))); }));
  document.querySelectorAll('.chip').forEach(b => (b.onclick = () => { const v = S.boot.tools[b.dataset.i]; S.tools.has(v) ? S.tools.delete(v) : S.tools.add(v); b.setAttribute('aria-pressed', S.tools.has(v)); }));
  on('change', () => { S.toolsOpen = true; s2(); });
  on('skip', async () => { await call('answers', { uses: null, tools: null }); go(3); });
  on('next', async () => { await call('answers', { uses: S.boot.uses.filter(x => S.uses.has(x)), tools: S.boot.tools.filter(x => S.tools.has(x)) }); go(3); });
}

// 3 · the hardest part (research: one pick, nothing preselected)
function s3() {
  frame({ small: true, h1: 'What’s the hardest part about working with multiple AI tools?', lead: 'Pick the one that frustrates you most.',
    body: `<div class="opts">${S.boot.pains.map(p => `<button class="opt" type="button" data-id="${p.id}" aria-pressed="${S.pain === p.id}">${esc(p.label)}</button>`).join('')}
      ${S.pain === 'other' ? '<label class="sr" for="otherPain">Tell us in your own words</label><textarea id="otherPain" rows="3" placeholder="Tell us in your own words…"></textarea>' : ''}</div>${lock(S.boot.share)}`,
    foot: '<button class="link" id="skip" type="button">Skip</button><button class="cta" id="next" type="button">Continue</button>' });
  const box = $('otherPain');
  if (box) { box.value = S.painText; box.oninput = () => (S.painText = box.value); }
  document.querySelectorAll('.opt').forEach(b => (b.onclick = () => { S.pain = b.dataset.id; s3(); if (S.pain === 'other') $('otherPain').focus(); }));
  on('skip', async () => { S.pain = null; await call('answers', { pain: null, painText: null }); go(4); });
  on('next', async () => { await call('answers', { pain: S.pain, painText: S.pain === 'other' && S.painText.trim() ? S.painText.trim() : null }); go(4); }); // nothing picked = nothing saved
}

// 4 · browser chats. Nothing here talks to the browser until "Connect my chats" is pressed.
const both = (a) => a.join(' and ');
function chatNote(c) {
  const b = both(c.browsers.length ? c.browsers : ['your browser']), n = c.chats.length;
  if (c.state === 'no-browser') return '<div class="note"><b>Nothing to connect yet</b>Comet or Chrome isn’t open, so macOS wasn’t asked. Open one with a ChatGPT, Claude or Grok chat and press Connect again, or skip for now.</div>';
  if (c.state === 'denied') return `<div class="note bad"><b>macOS didn’t let Huddle control ${esc(b)}</b>Turn it on in System Settings → Privacy &amp; Security → Automation → ${esc(c.appName)} → ${esc(b)}, then press Connect again.<br><button id="pane" type="button">Open Automation settings</button></div>`;
  if (c.state === 'unknown') return `<div class="note bad"><b>Huddle couldn’t tell if it may control ${esc(b)}</b>${c.why ? esc(c.why) + ' ' : ''}Press Connect again.</div>`;
  if (c.state === 'js-off') return `<div class="note bad"><b>Connected, but it can’t read chats yet</b>One setting is off in ${esc(both(c.off))}. Switch it on once:<ol>${c.off.map(x => x === 'Comet'
    ? '<li><i>Comet</i> hides the menu for it. Quit Comet (⌘Q), back up <code>~/Library/Application Support/Comet/Default/Preferences</code>, set <code>"browser": {"allow_javascript_apple_events": true}</code> in that file, reopen Comet.</li>'
    : '<li><i>Chrome</i>: View → Developer → Allow JavaScript from Apple Events.</li>').join('')}</ol></div>`;
  if (c.state === 'js-unknown') return '<div class="note"><b>Connected</b>Huddle couldn’t test reading a chat, because no page was open to try it in. If the browser setting is off, it will say so the first time you use a chat.</div>';
  if (c.state === 'ready') return `<div class="note ok"><i>Connected.</i> ${n ? `Huddle can read and type in ${n === 1 ? 'this chat' : `these ${n} chats`} when you ask it to.` : 'Reading works. No ChatGPT, Claude or Grok chat is open right now: open one any time and it shows up in Huddle.'}</div>`;
  return '';
}
function s4() {
  const c = S.chats;
  let top = '<div class="plain">Checking which browsers are open…</div>';
  if (c) {
    const shown = c.chats.slice(0, c.chats.length > 3 ? 2 : 3), more = c.chats.length - shown.length, n = c.chats.length;
    top = n && c.state === 'js-off' ? `<div class="plain">Huddle sees ${n === 1 ? 'one chat' : `${n} chats`} open in ${esc(both([...new Set(c.chats.map(x => x.browser))]))}: ${esc(c.chats.slice(0, 3).map(x => x.name).join(', '))}${n > 3 ? ` and ${n - 3} more` : ''}.</div>` // the steps below need the room
      : n ? shown.map(x => row(tile(x.site || 'chat'), label(x.site || 'chat'), x.name, sub(`Open in ${x.browser}`))).join('') + (more > 0 ? `<div class="more">and ${more} more chat${more === 1 ? '' : 's'}</div>` : '')
      : c.state !== 'idle' ? '' // the note below says what happened
      : c.on && c.browsers.length ? `<div class="plain">No ChatGPT, Claude or Grok chat is open in ${esc(both(c.browsers))} right now. Open one any time and it shows up in Huddle.</div>`
      : c.browsers.length ? `<div class="plain">${esc(both(c.browsers))} is open. Huddle hasn’t looked inside it: macOS asks you first, when you press Connect my chats. Your open chats then show here.</div>`
      : '<div class="plain">Comet or Chrome isn’t open right now, so there are no chats to list. You can skip this and connect them later from Huddle’s menu.</div>';
  }
  const okAuto = c && c.on && ['ready', 'js-off', 'js-unknown'].includes(c.state), okJs = c && c.state === 'ready';
  const pressed = c && ['ready', 'js-off', 'js-unknown'].includes(c.state); // connected: the two needs fold to their titles, to leave room for the chats and the result
  const need = (t, w, ok) => `<div class="need"><div><b>${t}</b>${pressed ? '' : `<span>${w}</span>`}</div>${ok ? TICK : ''}</div>`;
  const stage = !c ? 'wait' : S.connecting ? 'busy' : c.state === 'ready' || c.state === 'js-unknown' ? 'done' : c.state === 'js-off' ? 'again' : 'connect';
  frame({ h1: 'Bring your other AI tools along.', lead: 'Connect your browser chats so Huddle can work across the tools you already use.',
    body: `${top}<div class="sect${pressed ? ' tight' : ''}"><div class="q">What Huddle needs, and why</div>${need('Permission to control your browser', 'So it can type your request into the chat you name.', okAuto)}${need('One browser setting, switched on once', 'So it can read the reply and bring it back.', okJs)}</div>${c ? chatNote(c) : ''}${c && ['js-off', 'denied', 'unknown'].includes(c.state) ? '' : lock('Huddle only opens chats you ask it about.')}`,
    foot: `${stage === 'done' ? '<span></span>' : '<button class="link" id="skip" type="button">Skip for now</button>'}<button class="cta" id="next" type="button"${stage === 'busy' || stage === 'wait' ? ' disabled' : ''}>${{ wait: 'Connect my chats', busy: 'Waiting for macOS…', done: 'Continue', again: 'Check again', connect: 'Connect my chats' }[stage]}</button>` });
  on('skip', () => go(5));
  on('pane', () => call('pane', 'automation'));
  on('next', async () => {
    if (stage === 'done') return go(5);
    S.connecting = true; s4();
    try { S.chats = await call('connect'); } finally { S.connecting = false; }
    if (S.step === 4) s4();
  });
}
async function load4() { S.chats = await call('chats'); if (S.step === 4) s4(); }

// 5 · voice. Three permissions that belong to Huddle's two helper apps; each row shows what is really known.
const VOICE = [
  { k: 'mic', title: 'Microphone', why: 'So Huddle can hear you', ask: 'listen', off: 'Off. Turn on Huddle Listen under Microphone.' },
  { k: 'speech', title: 'Speech recognition', why: 'Turns your words into text, on this Mac', ask: 'listen', off: 'Off. Turn on Huddle Listen under Speech Recognition.' },
  { k: 'keys', title: 'Option key', why: 'So holding ⌥ starts listening', ask: 'keys', off: 'Off. Turn on Huddle Keys under Input Monitoring. If it is on already, quit and reopen Huddle.' },
];
function s5() {
  const v = S.voice || { mic: 'unknown', speech: 'unknown', keys: 'unknown' }, busy = ['mic', 'speech', 'keys'].some(k => v[k] === 'checking');
  const rows = VOICE.map(p => {
    const st = v[p.k];
    const status = st === 'granted' ? '' : st === 'checking' ? '<div class="t3">Waiting for macOS…</div>' : st === 'denied' ? `<div class="t3 bad">${esc(p.off)}</div>`
      : st === 'missing' ? '<div class="t3 bad">Its helper app isn’t built on this Mac (see the README).</div>' : '<div class="t3">Not checked yet</div>';
    const right = st === 'granted' ? TICK : st === 'missing' ? '' : st === 'checking' ? DOTS
      : st === 'denied' ? (S.opened[p.k] ? `<button class="allow" type="button" data-ask="${p.ask}" aria-label="Check ${esc(p.title)} again">Check again</button>` : `<button class="allow" type="button" data-pane="${p.k}" aria-label="Open System Settings for ${esc(p.title)}">Open Settings</button>`)
      : `<button class="allow" type="button" data-ask="${p.ask}" aria-label="Allow ${esc(p.title)}"${busy ? ' disabled' : ''}>Allow</button>`;
    return row(glyphTile(p.k), p.title, '', sub(p.why, true), right, status);
  }).join('');
  const all = ['mic', 'speech', 'keys'].every(k => v[k] === 'granted');
  frame({ h1: 'Just say the word.', lead: 'Hold ⌥ and tell Huddle what you need.',
    body: rows + (v.note ? `<div class="note bad"><b>Huddle couldn’t check the microphone</b>${esc(v.note)}</div>` : '')
      + lock(v.gemini ? 'macOS asks once for each. What you say goes to Google to be heard, and Google\'s Gemini speaks Huddle\'s answers. It goes straight from this Mac to Google.' : 'macOS asks once for each. Your voice never leaves this Mac.'),
    foot: `${all ? '<span></span>' : '<button class="link" id="skip" type="button">Use text instead</button>'}<button class="cta" id="next" type="button"${busy ? ' disabled' : ''}>${all ? 'Continue' : 'Enable voice'}</button>` });
  const ask = async (which) => {
    S.voice = { ...v, ...(which === 'keys' ? { keys: 'checking' } : { mic: 'checking', speech: 'checking' }) }; s5();
    S.voice = await call('allow', which);
    if (S.step === 5) s5();
  };
  document.querySelectorAll('[data-ask]').forEach(b => (b.onclick = () => ask(b.dataset.ask)));
  document.querySelectorAll('[data-pane]').forEach(b => (b.onclick = () => { call('pane', b.dataset.pane); S.opened[b.dataset.pane] = true; s5(); }));
  on('skip', () => go(6));
  on('next', async () => {
    if (all) return go(6);
    if (v.mic !== 'granted' || v.speech !== 'granted') await ask('listen'); // one run of the speech helper asks for both
    if (S.voice.keys !== 'granted') await ask('keys');
  });
}
async function load5() { S.voice = await call('voice'); if (S.step === 5) s5(); }

// 6 · one real request. Nothing is sent until "Try it now"; what comes back is whatever really came back.
function s6() {
  const g = S.sug, r = S.run, stage = r ? r.stage : 'idle';
  const mark = (m) => m === 'done' ? TICK : m === 'work' ? DOTS : m === 'fail' ? BANG : '';
  const edited = g && S.text.trim() !== g.text;
  const rows = (stage === 'idle' ? (edited ? [] : (g ? g.rows : [])) : r.rows).slice(0, 2).map(x => row(tile(x.src), x.tool, x.name, sub(x.sub), mark(x.mark))).join('');
  const hint = !g ? '' : g.fallback ? g.why : g.template === 'track' && !g.fallback && S.pain !== 'track' ? 'Edit it, or write your own.' : 'Built from the frustration you picked. Edit it, or say your own.';
  frame({ h1: 'Let’s put your agents to work.', lead: 'One real request, so you see Huddle do something useful.',
    body: `<label class="q" for="ask" style="padding-bottom:6px">Your first request</label><textarea id="ask" rows="${stage === 'idle' ? 3 : 2}"${stage === 'idle' ? '' : ' disabled'}></textarea>${stage === 'idle' || (stage === 'working' && r.note) ? `<div class="hint">${esc(stage === 'working' ? r.note : hint)}</div>` : '<div class="gap"></div>'}${rows}
      ${stage === 'done' ? `<div class="box"><b>Done · your first one</b><div>${esc(r.result)}</div></div>` : ''}${stage === 'failed' ? `<div class="box bad"><b>That didn’t work</b><div>${esc(r.error)}</div></div>` : ''}
      ${stage === 'idle' ? lock('Nothing is sent until you press Try it now.') : ''}`,
    foot: stage === 'idle' ? `<span></span><button class="cta" id="try" type="button"${g ? '' : ' disabled'}>Try it now</button>`
      : stage === 'working' ? '<span class="quiet">Working…</span><span></span>'
      : `<button class="link" id="again" type="button">Try another</button><button class="cta" id="open" type="button">Open Huddle</button>` });
  const box = $('ask'); box.value = S.text;
  box.oninput = () => { if (!g) return; const was = edited; S.text = box.value; if ((S.text.trim() !== g.text) !== was) { const at = box.selectionStart; s6(); $('ask').focus(); $('ask').setSelectionRange(at, at); } };
  on('try', async () => { S.run = await call('run', S.text); s6(); watch(); });
  on('again', async () => { await call('run-reset'); S.run = null; await load6(); });
  on('open', () => call('finish', 'open'));
}
function watch() {
  clearInterval(S.timer);
  if (!S.run || S.run.stage !== 'working') return;
  S.timer = setInterval(async () => {
    const r = await call('run-state'); if (S.step !== 6 || !r) return;
    const changed = JSON.stringify(r) !== JSON.stringify(S.run); S.run = r;
    if (changed) s6();
    if (r.stage !== 'working') { clearInterval(S.timer); S.timer = null; }
  }, 1000);
}
async function load6() { S.sug = await call('suggest'); S.text = S.sug.text; if (S.step === 6) s6(); }

function render() {
  if (S.step === 1) { s1(); load1(); S.timer = setInterval(load1, 4000); } // a session opened meanwhile shows up by itself
  if (S.step === 2) s2();
  if (S.step === 3) s3();
  if (S.step === 4) { s4(); load4(); }
  if (S.step === 5) { s5(); load5(); }
  if (S.step === 6) { S.run = null; S.sug = null; s6(); load6(); }
}

$('brand').innerHTML = huddleMark(24) + 'Huddle';
$('x').onclick = () => call('close');
(async () => {
  S.boot = await call('boot');
  S.tools = new Set(await call('tools')); // only tools really found on this Mac start selected
  const at = Number(/step=(\d)/.exec(location.hash)?.[1]) || S.boot.step || 1; // #step=N: where to open (ui-shots.js, and "finish setup" from the menu)
  go(Math.min(Math.max(at, 1), N));
})();
