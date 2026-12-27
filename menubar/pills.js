// Working pills: one per request still running; an answered one grows into a card that stays until you close it.
// Card: click the name to open the conversation; click a long answer to read it all in place.
const $ = (id) => document.getElementById(id);
const COLORS = ['#D4B062', '#8AA4B8', '#8FA876', '#C98FA0', '#9C8BC0', '#C2703F'];
const SHAPES = [
  (c) => `<path d="M12 2C12 2 4 11 4 15.5A8 8 0 0020 15.5C20 11 12 2 12 2Z" fill="${c}"/>`,
  (c) => `<path d="M7 21a5 5 0 01-.6-9.96A6 6 0 0118 10a5.5 5.5 0 01-.5 11Z" fill="${c}"/>`,
  (c) => `<ellipse cx="12" cy="13" rx="10" ry="9" fill="${c}"/>`,
  (c) => `<rect x="3" y="4" width="18" height="17" rx="8" fill="${c}"/>`,
];
const hash = (s) => { let h = 0; for (const ch of s || '') h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
const face = (id, size = 20) => { const h = hash(id); return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" style="flex-shrink:0">${SHAPES[h % 4](COLORS[(h >>> 3) % COLORS.length])}<circle cx="9" cy="14.5" r="1.6" fill="#1A1A1A"/><circle cx="15" cy="14.5" r="1.6" fill="#1A1A1A"/></svg>`; };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const short = (n) => (n === 'New session' || / \+ /.test(n) ? n : String(n || '').split(' ')[0]); // a room keeps "A + B"
const plain = (t) => String(t ?? '').replace(/```[\s\S]*?```/g, ' ').replace(/`([^`]*)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/^\s*(#+|[-*]|\d+\.)\s+/gm, '').replace(/\s+/g, ' ').trim();
const PULSE = '<span class="pulse"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>';

let state = { working: [], cards: [] }, shown = '';
const expanded = new Set();
function render() {
  const { working, cards } = state;
  const sig = JSON.stringify([working.map(w => w.id + w.status + (w.activity || '')), cards.map(c => c.id)]);
  if (sig !== shown) {
    shown = sig;
    $('stack').innerHTML =
      cards.map(c => `<div class="card">
        <div class="ahead"><span class="okdot"></span>${face(c.faceId)}<b data-open="${esc(c.id)}" title="Open the conversation">${esc(c.name)}</b><span class="t">took ${mmss(c.took)}</span><button class="x" data-x="${esc(c.id)}" aria-label="Close" title="Close">×</button></div>
        <p data-p="${esc(c.id)}" class="${expanded.has(c.id) ? 'open' : ''}">${esc(plain(c.reply))}</p><span class="hint" data-hint="${esc(c.id)}" hidden>Click to read all</span></div>`).join('') +
      working.map((w, i) => `<div class="pill ${i ? 'mini' : ''} ${w.status === 'failed' ? 'err' : ''}" data-open="${esc(w.id)}" title="Open the conversation">
        ${face(w.faceId)}<span class="who">${esc(short(w.name))}</span>${PULSE}<span class="what" title="${esc(w.activity || "")}">${w.status === 'failed' ? "couldn't reach" : esc(w.activity || 'thinking')}</span><span class="t" data-since="${w.since}">${mmss(Date.now() - w.since)}</span></div>`).join('');
    wire();
    fitCards();
    window.pills.size(working.length || cards.length ? $('stack').offsetHeight : 0);
  }
}
function wire() {
  document.querySelectorAll('[data-open]').forEach(el => (el.onclick = (e) => { if (e.target.closest('button')) return; window.pills.open(el.dataset.open); }));
  document.querySelectorAll('[data-p]').forEach(p => (p.onclick = () => {
    if (!p.classList.contains('more')) return;
    expanded.add(p.dataset.p); p.classList.add('open'); p.classList.remove('more'); fitCards();
  }));
  document.querySelectorAll('[data-x]').forEach(b => (b.onclick = () => window.pills.dismiss(b.dataset.x)));
}
// Mark answers that are cut off, and tell the window how tall the stack is now.
function fitCards() {
  document.querySelectorAll('[data-p]').forEach(p => {
    const cut = !p.classList.contains('open') && p.scrollHeight > p.clientHeight + 2;
    p.classList.toggle('more', cut);
    const h = document.querySelector(`[data-hint="${CSS.escape(p.dataset.p)}"]`); if (h) h.hidden = !cut;
  });
  window.pills.size(state.working.length || state.cards.length ? $('stack').offsetHeight : 0);
}
setInterval(() => document.querySelectorAll('[data-since]').forEach(t => (t.textContent = mmss(Date.now() - +t.dataset.since))), 1000);
document.body.onmouseenter = () => window.pills.hover(true);
document.body.onmouseleave = () => window.pills.hover(false);
window.pills.on((s) => { state = s; render(); });
