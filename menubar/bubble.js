const $ = (id) => document.getElementById(id);
// Thin bars, centred; the newest level sits in the middle and ripples out to both edges.
const N = 33, MID = (N - 1) / 2, H = 28;
$('wave').innerHTML = '<i></i>'.repeat(N);
const bars = [...$('wave').children];
const hist = new Array(MID + 1).fill(0);
let smooth = 0;

function draw() {
  bars.forEach((b, i) => {
    const d = Math.abs(i - MID), v = hist[d] * (1 - (d / (MID + 1)) * 0.35);
    b.style.height = Math.max(3, Math.round(v * H)) + 'px';
  });
}

// One wave, coloured by who's acting: orange = you, ink = Huddle talking, blue/purple = a session working, green = done.
// main.js names these with its old dark-theme colours; on paper each has its own ink. When nobody's mic is live it moves
// on its own (gentle, so it reads as "working").
let auto = null, phase = 0, mode = 'work'; // 'live' = your mic is open (click cancels); anything else: click opens the list
const INK = { '#EDEBE7': '#191918', '#5AA2F5': '#3f7fd6', '#C49BF0': '#8b62c9', '#62C384': '#4f9a63', '#E0B445': '#c98a12' };
function tint(c) { $('wave').style.setProperty('--accent', c ? INK[String(c).toUpperCase()] || c : '#e77340'); }
function stopAuto() { if (auto) { clearInterval(auto); auto = null; } }
function startAuto(strength = 0.5) {
  stopAuto(); hist.fill(0);
  auto = setInterval(() => { phase += 0.35; hist.pop(); hist.unshift(Math.min(1, strength * (0.35 + 0.65 * Math.abs(Math.sin(phase) * Math.sin(phase * 0.37 + 1))))); draw(); }, 70);
}
function status(text, tag, cls) {
  const s = $('status'); s.className = 'status' + (cls ? ' ' + cls : ''); s.textContent = text || '';
  if (tag) { const t = document.createElement('span'); t.textContent = (text ? ' · ' : '') + tag; s.append(t); }
}
function words(text, full) {
  const t = $('text'); t.textContent = text || ''; t.classList.toggle('full', !!full);
  t.scrollTop = t.scrollHeight; t.classList.toggle('over', t.scrollHeight > t.clientHeight + 1);
}

window.bubble.on((ev) => {
  if (ev.t === 'work') { // a session is working, or Huddle is speaking
    setMode('work'); tint(ev.color);
    status(ev.status, ev.tag); words(ev.text, true); $('hint').textContent = ev.hint || ''; $('barWrap').hidden = true;
    $('wave').hidden = false;
    if (ev.still) { stopAuto(); hist.fill(0.12); draw(); } else startAuto(ev.strength || 0.5);
  }
  if (ev.t === 'level') { smooth = smooth * 0.35 + ev.v * 0.65; hist.pop(); hist.unshift(Math.min(1, smooth)); draw(); }
  if (ev.t === 'partial') words(ev.text);
  if (ev.t === 'state') {
    setMode(ev.mic ? 'live' : 'work'); // only while the mic is open does a click mean cancel
    stopAuto(); tint(ev.color);
    status(ev.mic ? '' : String(ev.status || '').replace(/…$/, ''), '', ev.mode === 'err' ? 'err' : ev.mode === 'ok' ? 'ok' : ''); // your own wave moving says "listening": no word needed
    if (ev.hint !== undefined) $('hint').textContent = ev.hint;
    if (ev.text !== undefined) words(ev.text);
    $('wave').hidden = ev.mode !== 'live';
    if (ev.mode === 'live') { hist.fill(0); smooth = 0; draw(); if (!ev.mic) startAuto(0.3); }
    $('barWrap').hidden = !ev.countdown;
    if (ev.countdown) { const bar = $('bar'); bar.style.transition = 'none'; bar.style.width = '0'; requestAnimationFrame(() => { bar.style.transition = `width ${ev.countdown}ms linear`; bar.style.width = '100%'; }); }
  }
  fit();
});
// Tell the window how tall the wave is now, so it grows with the text. The window is the card plus the see-through
// margin its shadow sits in (body padding, base.css).
let lastH = 0;
const cs = getComputedStyle(document.body), MARGIN = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
function fit() { const h = $('b').offsetHeight + MARGIN; if (h !== lastH) { lastH = h; window.bubble.size(h); } }
new ResizeObserver(fit).observe($('b'));
function setMode(m) { mode = m; $('b').title = m === 'live' ? 'Click to cancel' : 'Click to open the list'; }
// Drag the wave to move it; it stays where you drop it. A press that moves less than 4px is still a click.
let press = null, dragged = false;
$('b').addEventListener('pointerdown', (e) => { if (e.button !== 0) return; press = { x: e.screenX, y: e.screenY, moving: false }; dragged = false; $('b').setPointerCapture(e.pointerId); window.bubble.drag('start'); });
$('b').addEventListener('pointermove', (e) => {
  if (!press) return;
  if (!press.moving && Math.hypot(e.screenX - press.x, e.screenY - press.y) < 4) return;
  press.moving = dragged = true; window.bubble.drag('move');
});
const drop = () => { if (press && press.moving) window.bubble.drag('end'); press = null; };
$('b').addEventListener('pointerup', drop); $('b').addEventListener('pointercancel', drop);
$('b').onclick = () => { if (dragged) { dragged = false; return; } mode === 'live' ? window.bubble.cancel() : window.bubble.expand(); };
