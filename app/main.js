const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const board = require('./board');
const { Conductor } = require('./conductor');

// Electron apps launched from Finder get a bare PATH; make `claude` and `node` findable.
process.env.PATH = [path.join(os.homedir(), '.local/bin'), path.dirname(process.execPath), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH].join(':');

const HOME = path.join(os.homedir(), 'Huddle');
const SHAPES = ['pebble', 'drop', 'cloud', 'bean'];
const COLORS = ['#8FA876', '#D4B062', '#8AA4B8', '#C98FA0', '#C2703F', '#9C8BC0'];

const store = {
  file: path.join(HOME, 'state.json'),
  cacheDir: path.join(HOME, 'cache'),
  data: { buddies: [], chats: {}, projects: {} },
  load() {
    fs.mkdirSync(this.cacheDir, { recursive: true });
    if (fs.existsSync(this.file)) this.data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    if (!this.data.buddies.length) {
      [['Juno', 'Lead researcher: plans the work and pulls findings together'],
       ['Pip', 'Company researcher: reads websites, pricing, funding, news'],
       ['Otto', 'Numbers checker: finds stats and checks every claim has a source']]
        .forEach(([n, j]) => this.addBuddy(n, j));
    }
    this.data.projects ||= {};
    if (!this.data.projects.general) this.data.projects.general = { name: 'General', instructions: '', created: new Date().toISOString() };
    for (const c of Object.values(this.data.chats)) {
      if (c.status === 'working') c.status = 'idle';
      if (!c.project || !this.data.projects[c.project]) c.project = 'general';
    }
    this.save();
  },
  save() { fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2)); },
  buddy(name) {
    const b = this.data.buddies.find(x => x.name === name);
    if (b) { b.dir = path.join(HOME, 'buddies', b.name.toLowerCase()); fs.mkdirSync(b.dir, { recursive: true }); }
    return b;
  },
  addBuddy(name, job) {
    const i = this.data.buddies.length;
    this.data.buddies.push({ name, job, shape: SHAPES[i % SHAPES.length], color: COLORS[i % COLORS.length], sessionId: null });
    this.save();
  },
};

let win;
const emit = (type, payload) => win && !win.isDestroyed() && win.webContents.send('huddle', { type, ...payload });
const conductor = new Conductor(store, emit);

function mentionsIn(text) {
  return store.data.buddies.map(b => b.name).filter(n => new RegExp(`@${n}\\b`, 'i').test(text));
}

async function watch() {
  let cursor = await board.latestCursor().catch(() => undefined);
  while (true) {
    try {
      const { cursor: c, message: m } = await board.waitNext(cursor);
      if (c) cursor = c;
      if (!m) continue;
      const root = m.re || m.id;
      if (store.data.chats[root]) emit('message', { root, message: m });
    } catch (e) {
      emit('error', { error: 'Board: ' + e.message });
      await new Promise(r => setTimeout(r, 3000));
    }
  }
}

ipcMain.handle('state', () => ({ buddies: store.data.buddies, chats: store.data.chats, projects: store.data.projects }));
ipcMain.handle('addProject', (_e, { name, instructions }) => {
  const id = 'p' + Date.now().toString(36);
  store.data.projects[id] = { name: name.trim().slice(0, 40), instructions: (instructions || '').trim(), created: new Date().toISOString() };
  store.save(); return { id, projects: store.data.projects };
});
ipcMain.handle('updateProject', (_e, { id, name, instructions }) => {
  const p = store.data.projects[id];
  if (p) { if (name?.trim()) p.name = name.trim().slice(0, 40); p.instructions = (instructions || '').trim(); store.save(); }
  return store.data.projects;
});
ipcMain.handle('thread', (_e, root) => board.thread(root));
ipcMain.handle('attachment', async (_e, a) => {
  const dest = path.join(store.cacheDir, `${a.id}-${a.name}`);
  if (!fs.existsSync(dest)) await board.download(a.id, dest);
  return dest;
});
ipcMain.handle('pickFiles', async () => (await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] })).filePaths);
ipcMain.handle('updateBuddy', (_e, { name, job }) => { const b = store.data.buddies.find(x => x.name === name); if (b) { b.job = job.trim(); store.save(); } return store.data.buddies; });
ipcMain.handle('addBuddy', (_e, { name, job }) => { store.addBuddy(name.trim(), job.trim()); return store.data.buddies; });

ipcMain.handle('deleteProject', (_e, id) => {
  if (id === 'general' || !store.data.projects[id]) return store.data.projects;
  for (const c of Object.values(store.data.chats)) if (c.project === id) c.project = 'general';
  delete store.data.projects[id]; store.save();
  return store.data.projects;
});

ipcMain.handle('newChat', async (_e, { text, buddies, attach, project }) => {
  const m = await board.post(text, { attach });
  store.data.chats[m.id] = { title: text.split('\n')[0].slice(0, 70), preview: text.slice(0, 200), buddies, project: store.data.projects[project] ? project : 'general', created: m.createdAt, status: 'idle', seen: {} };
  store.save();
  conductor.kick(m.id, mentionsIn(text));
  return m.id;
});

ipcMain.handle('send', async (_e, { root, text, attach }) => {
  const chat = store.data.chats[root];
  if (chat.status === 'done' || chat.status === 'paused') await board.label(root, 'state=open').catch(() => {});
  chat.archived = false;
  const m = await board.reply(root, text, { attach });
  conductor.kick(root, mentionsIn(text));
  return m;
});

ipcMain.handle('archive', (_e, root) => { store.data.chats[root].archived = true; store.save(); return true; });

app.whenReady().then(() => {
  store.load();
  win = new BrowserWindow({
    width: 1360, height: 880, minWidth: 900, minHeight: 600,
    titleBarStyle: 'hiddenInset', backgroundColor: '#1F1F1F',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  win.loadFile('index.html');
  watch();
});
app.on('window-all-closed', () => app.quit());
