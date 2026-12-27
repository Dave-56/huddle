const $ = (id) => document.getElementById(id);
const api = window.huddle;
let S = { buddies: [], chats: {}, projects: {} };
let proj = localStorage.getItem('proj') || 'general'; // selected project
let current = null;        // root id of open chat
let pending = [];          // file paths to attach in composer
let newPending = [];
let picked = new Set();

const SHAPES = {
  pebble: c => `<ellipse cx="12" cy="13" rx="10" ry="9" fill="${c}"/>`,
  drop: c => `<path d="M12 2C12 2 4 11 4 15.5A8 8 0 0020 15.5C20 11 12 2 12 2Z" fill="${c}"/>`,
  cloud: c => `<path d="M7 21a5 5 0 01-.6-9.96A6 6 0 0118 10a5.5 5.5 0 01-.5 11Z" fill="${c}"/>`,
  bean: c => `<rect x="3" y="4" width="18" height="17" rx="8" fill="${c}"/>`,
};
function face(name, size = 18, sleepy = false) {
  const b = S.buddies.find(x => x.name === name);
  if (!b) return `<span class="me" style="width:${size}px;height:${size}px;font-size:${size * .45}px">P</span>`;
  const eyes = sleepy
    ? '<path d="M7.5 14.5h3M13.5 14.5h3" stroke="#1A1917" stroke-width="1.6" stroke-linecap="round"/>'
    : '<circle cx="9" cy="14.5" r="1.6" fill="#1A1917"/><circle cx="15" cy="14.5" r="1.6" fill="#1A1917"/>';
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${SHAPES[b.shape](b.color)}${eyes}</svg>`;
}
const esc = (s) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function md(src) {
  const names = S.buddies.map(b => b.name).concat(['you', 'Precious']);
  const inline = (t) => esc(t)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s)<]+)/g, '$1<a href="$2" target="_blank">$2</a>')
    .replace(new RegExp(`@(${names.join('|')})\\b`, 'gi'), '<span class="mention">@$1</span>');
  const out = []; let list = null;
  for (const line of src.split('\n')) {
    const li = line.match(/^\s*[-*•]\s+(.*)/) || line.match(/^\s*\d+[.)]\s+(.*)/);
    if (li) { (list ||= []).push(`<li>${inline(li[1])}</li>`); continue; }
    if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; }
    const h = line.match(/^#{1,6}\s+(.*)/);
    if (h) out.push(`<h4>${inline(h[1])}</h4>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push(`<ul>${list.join('')}</ul>`);
  return out.join('');
}

function ago(iso) {
  if (!iso) return '';
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `about ${h} hour${h > 1 ? 's' : ''} ago`;
  const d = Math.round(h / 24); return `${d} day${d > 1 ? 's' : ''} ago`;
}
function time(iso) { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
function toast(t) { const el = $('toast'); el.textContent = t; el.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(() => (el.hidden = true), 6000); }

function show(which) { for (const id of ['newChat', 'chat', 'empty']) $(id).hidden = id !== which; }

function renderSide() {
  $('buddyList').innerHTML = S.buddies.map(b =>
    `<button class="side-row" data-b="${esc(b.name)}" title="Edit ${esc(b.name)}'s job">${face(b.name, 18)}<span>${esc(b.name)}</span><span class="job">${esc(b.job || '')}</span></button>`).join('');
  $('buddyList').querySelectorAll('button').forEach(el => (el.onclick = () => openBuddyDlg(el.dataset.b)));
  if (!S.projects[proj]) proj = 'general';
  const pcount = (id) => Object.values(S.chats).filter(c => !c.archived && c.project === id).length;
  const plist = Object.entries(S.projects).sort((a, b) => a[0] === 'general' ? -1 : b[0] === 'general' ? 1 : (a[1].created || '').localeCompare(b[1].created || ''));
  $('projectList').innerHTML = plist.map(([id, p]) =>
    `<button class="side-row ${id === proj ? 'sel' : ''}" data-p="${id}"><span class="hash">▤</span><span class="t">${esc(p.name)}</span><span class="n">${pcount(id) || ''}</span></button>`).join('');
  $('projectList').querySelectorAll('button').forEach(el => (el.onclick = () => pickProject(el.dataset.p)));
  $('projTitle').textContent = S.projects[proj]?.name || 'Chats';
  const chats = Object.entries(S.chats).filter(([, c]) => !c.archived && c.project === proj).sort((a, b) => (b[1].created || '').localeCompare(a[1].created || ''));
  $('chatList').innerHTML = chats.map(([id, c]) =>
    `<button class="crow ${id === current ? 'sel' : ''}" data-id="${id}">
      <span class="ct">${c.status && c.status !== 'idle' ? `<span class="dot ${c.status}"></span>` : ''}${esc(c.title)}</span>
      ${c.preview && c.preview !== c.title ? `<span class="cp">${esc(c.preview)}</span>` : ''}
      <span class="cm"><span>${ago(c.created)}</span><span class="cf">${(c.buddies || []).map(n => face(n, 14)).join('')}</span></span>
    </button>`).join('');
  if (!chats.length) $('chatList').innerHTML = `<div class="list-empty">No chats in this project yet.<br>Start one with the pencil above.</div>`;
  $('chatList').querySelectorAll('button').forEach(b => (b.onclick = () => openChat(b.dataset.id)));
}

const STATUS_TEXT = { working: 'Buddies talking', done: '✓ Wrapped up', paused: 'Paused, needs you', idle: 'Quiet' };
function renderHead() {
  const c = S.chats[current];
  $('chatTitle').textContent = c.title;
  $('chatFaces').innerHTML = c.buddies.map(n => `<span class="face" title="${esc(n)}${c.roles?.[n] ? ' · ' + esc(c.roles[n]) : ''}">${face(n, 22)}</span>`).join('');
  const st = $('chatStatus'); st.className = 'pill ' + (c.status || 'idle'); st.textContent = STATUS_TEXT[c.status || 'idle'];
}

async function msgHTML(m) {
  const who = m.by?.profile;
  const name = who ? who : 'Precious';
  const imgs = [], files = [];
  for (const a of m.attachments || []) {
    if ((a.type || '').startsWith('image/')) {
      const p = await api.attachment(a).catch(() => null);
      if (p) imgs.push(`<img src="file://${encodeURI(p)}" alt="${esc(a.name)}">`);
    } else files.push(`<span class="file">📎 ${esc(a.name)}</span>`);
  }
  return `<div class="msg ${who ? 'bud-msg' : 'me-msg'}"><div class="av">${face(who, 28)}</div><div class="body">
    <div class="meta"><b>${esc(name)}</b>${who && S.chats[current]?.roles?.[who] ? `<span class="role">${esc(S.chats[current].roles[who])}</span>` : ''}<span class="time">${time(m.createdAt)}</span></div>
    <div class="text ${who ? 'serif' : ''}">${md(m.text || '')}</div>
    ${imgs.length ? `<div class="imgs">${imgs.join('')}</div>` : ''}${files.join('')}</div></div>`;
}

async function renderThread() {
  const root = current;
  const msgs = await api.thread(root);
  if (root !== current) return;
  const html = [];
  for (const m of msgs) html.push(await msgHTML(m));
  const c = S.chats[root];
  if (c.status === 'done') html.push(`<div class="wrapped"><span class="pill done">✓ Wrapped up</span><span style="flex:1">Send a message to pick it back up.</span><button class="ghost" id="archiveBtn">Archive</button></div>`);
  if (c.status === 'paused') html.push(`<div class="wrapped"><span class="pill paused">Paused</span><span style="flex:1">The buddies hit their message limit. Reply to keep going.</span></div>`);
  $('msgs').innerHTML = html.join('');
  const ab = $('archiveBtn'); if (ab) ab.onclick = async () => { await api.archive(root); S.chats[root].archived = true; current = null; renderSide(); show('empty'); };
  $('msgs').scrollTop = $('msgs').scrollHeight;
}

function pickProject(id) {
  proj = id; localStorage.setItem('proj', id);
  const first = Object.entries(S.chats).filter(([, c]) => !c.archived && c.project === id).sort((a, b) => (b[1].created || '').localeCompare(a[1].created || ''))[0];
  first ? openChat(first[0]) : openNew();
}

async function openChat(id) {
  lastChat = id; current = id; if (S.chats[id]?.project) { proj = S.chats[id].project; localStorage.setItem('proj', proj); } show('chat'); renderSide(); renderHead();
  $('msgs').innerHTML = '<div class="muted">Loading…</div>';
  await renderThread();
  $('text').focus();
}

function openNew() {
  current = null; show('newChat'); renderSide();
  picked = new Set(S.buddies.map(b => b.name));
  newPending = [];
  $('newAttach').innerHTML = '';
  $('newBuddies').innerHTML = S.buddies.map(b => `<button class="chip on" data-n="${esc(b.name)}">${face(b.name, 18)}${esc(b.name)}<span class="ck">✓</span></button>`).join('');
  $('newBuddies').querySelectorAll('.chip').forEach(ch => (ch.onclick = () => {
    const n = ch.dataset.n; picked.has(n) ? picked.delete(n) : picked.add(n); ch.classList.toggle('on', picked.has(n));
  }));
  $('newText').focus();
}

function pendingChips(el, list) { el.innerHTML = list.map(p => `<span>📎 ${esc(p.split('/').pop())}</span>`).join(''); }

$('newChatBtn').onclick = openNew;
let lastChat = null;
$('newCancelBtn').onclick = () => {
  $('newText').value = ''; newPending = [];
  const back = lastChat && S.chats[lastChat] && !S.chats[lastChat].archived && S.chats[lastChat].project === proj ? lastChat : null;
  back ? openChat(back) : (show('empty'), renderSide());
};
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('newChat').hidden && !document.querySelector('dialog[open]')) $('newCancelBtn').click(); });
for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', (e) => { const r = d.getBoundingClientRect(); if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close('cancel'); });
$('newAttachBtn').onclick = async () => { newPending.push(...await api.pickFiles()); pendingChips($('newAttach'), newPending); };
$('attachBtn').onclick = async () => { pending.push(...await api.pickFiles()); pendingChips($('pending'), pending); };

$('startBtn').onclick = async () => {
  const text = $('newText').value.trim();
  if (!text) return toast('Write what the chat is about first.');
  if (!picked.size) S.buddies.forEach(b => picked.add(b.name));
  $('startBtn').disabled = true;
  try {
    const id = await api.newChat({ text, buddies: [...picked], attach: newPending, project: proj });
    S = await api.state(); $('newText').value = '';
    await openChat(id);
  } catch (e) { toast('Could not start chat: ' + e.message); }
  $('startBtn').disabled = false;
};

async function send() {
  const text = $('text').value.trim();
  if ((!text && !pending.length) || !current) return;
  $('text').value = ''; const att = pending; pending = []; pendingChips($('pending'), pending);
  try { await api.send({ root: current, text: text || '(attachment)', attach: att }); }
  catch (e) { toast('Send failed: ' + e.message); $('text').value = text; }
}
$('sendBtn').onclick = send;
$('text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });

const drop = $('drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault(); drop.classList.remove('over');
  for (const f of e.dataTransfer.files) pending.push(api.pathFor(f));
  pendingChips($('pending'), pending);
});

let editingProj = null;
function openProjDlg(id) {
  editingProj = id || null;
  const p = id && S.projects[id];
  $('pTitle').textContent = p ? `${p.name} settings` : 'New project';
  $('pName').value = p ? p.name : ''; $('pInstr').value = p ? (p.instructions || '') : '';
  $('pSave').textContent = p ? 'Save' : 'Create';
  $('pDelete').hidden = !p || id === 'general';
  $('projDlg').showModal();
}
$('addProjectBtn').onclick = () => openProjDlg(null);
$('projSettingsBtn').onclick = () => openProjDlg(proj);
$('projDlg').addEventListener('close', async () => {
  const rv = $('projDlg').returnValue; $('projDlg').returnValue = '';
  if (rv === 'delete' && editingProj) {
    const name = S.projects[editingProj]?.name;
    S.projects = await api.deleteProject(editingProj);
    for (const c of Object.values(S.chats)) if (c.project === editingProj) c.project = 'general';
    toast(`Deleted "${name}". Its chats moved to General.`);
    return pickProject('general');
  }
  if (rv !== 'ok' || !$('pName').value.trim()) return;
  if (editingProj) { S.projects = await api.updateProject({ id: editingProj, name: $('pName').value, instructions: $('pInstr').value }); renderSide(); }
  else { const r = await api.addProject({ name: $('pName').value, instructions: $('pInstr').value }); S.projects = r.projects; proj = r.id; localStorage.setItem('proj', proj); openNew(); }
});

let editing = null;
function openBuddyDlg(name) {
  editing = name || null;
  const b = S.buddies.find(x => x.name === name);
  $('bTitle').textContent = b ? `Edit ${b.name}` : 'New buddy';
  $('bName').value = b ? b.name : ''; $('bName').disabled = !!b;
  $('bJob').value = b ? (b.job || '') : '';
  $('bSave').textContent = b ? 'Save' : 'Add';
  $('buddyDlg').showModal();
}
$('addBuddyBtn').onclick = () => openBuddyDlg(null);
$('buddyDlg').addEventListener('close', async () => {
  const rv = $('buddyDlg').returnValue; $('buddyDlg').returnValue = '';
  if (rv !== 'ok' || !$('bName').value.trim()) return;
  S.buddies = editing
    ? await api.updateBuddy({ name: editing, job: $('bJob').value })
    : await api.addBuddy({ name: $('bName').value, job: $('bJob').value });
  renderSide();
});

api.on(async (ev) => {
  if (ev.type === 'error') return toast(ev.error);
  if (ev.type === 'status') { if (S.chats[ev.root]) S.chats[ev.root].status = ev.status; renderSide(); if (ev.root === current) { renderHead(); renderThread(); } }
  if (ev.type === 'thinking' && ev.root === current) {
    const t = $('thinking');
    if (ev.buddy) { t.innerHTML = `${face(ev.buddy, 14)} ${esc(ev.buddy)} is thinking…`; t.hidden = false; } else t.hidden = true;
  }
  if (ev.type === 'message' && ev.root === current) renderThread();
  if (ev.type === 'roles' && S.chats[ev.root]) { S.chats[ev.root].roles = ev.roles; if (ev.root === current) renderThread(); }
});

(async () => {
  S = await api.state(); renderSide();
  pickProject(S.projects[proj] ? proj : 'general');
})();
