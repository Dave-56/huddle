// Release self-test, run inside the packaged app:  HUDDLE_SELFTEST=/tmp/report.json Huddle.app/Contents/MacOS/Huddle
// Checks that everything Huddle needs is where the bundle says it is, and that it runs from there:
//   files   the pipe, its node_modules and both helper apps exist outside app.asar
//   server  the bundled MCP server answers a real MCP handshake when run by this app's own binary in Node mode
//   page    the dropdown loads from app.asar (hidden window)
//   helpers both helper apps start through `open` (their --check flag quits before touching the mic or the keyboard)
//   setup   Claude Code / Codex / Grok registration (use a throwaway HOME, CLAUDE_CONFIG_DIR, CODEX_HOME and GROK_HOME: it writes their config)
// It never creates the tray, the windows or the key watcher, so it is safe next to a running Huddle.
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const paths = require('./paths');
const setup = require('./setup');

function handshake() {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [paths.server], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const done = (r) => { clearTimeout(t); p.kill(); resolve(r); };
    const t = setTimeout(() => done({ ok: false, error: 'no answer in 15 s', stderr: err.slice(-400) }), 15000);
    p.stderr.on('data', d => { err += d; });
    p.on('error', e => done({ ok: false, error: e.message }));
    p.on('exit', code => done({ ok: false, error: `server exited (${code})`, stderr: err.slice(-400) }));
    p.stdout.on('data', d => {
      out += d;
      for (const line of out.split('\n').slice(0, -1)) {
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (m.id === 1) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n' + JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
        if (m.id === 2) done({ ok: true, server: m.result ? undefined : m.error, tools: (m.result?.tools || []).map(x => x.name) });
      }
    });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'huddle-selftest', version: '1' } } }) + '\n');
  });
}

function helper(app) {
  return new Promise((resolve) => {
    if (!fs.existsSync(app)) return resolve({ ok: false, error: 'not found', app });
    const out = path.join(os.tmpdir(), `huddle-check-${process.pid}-${path.basename(app)}.jsonl`);
    execFile('open', ['-n', '-g', '-W', app, '--args', '--check', '--out', out], { timeout: 20000 }, (e) => {
      let said = ''; try { said = fs.readFileSync(out, 'utf8').trim(); } catch {}
      fs.rmSync(out, { force: true });
      resolve({ ok: /"t":"check"/.test(said), app, said, error: e ? e.message.split('\n')[0] : undefined });
    });
  });
}

// The dropdown loads from app.asar with its preload, styles and font. Hidden window; the browser-scripting call is stubbed.
function page() {
  const { BrowserWindow, ipcMain } = require('electron');
  ipcMain.removeHandler('elsewhere'); ipcMain.handle('elsewhere', () => []);
  ipcMain.removeHandler('onboard-left'); ipcMain.handle('onboard-left', () => null); // onboarding is not attached in a self-test
  return new Promise((resolve) => {
    const w = new BrowserWindow({ show: false, width: 400, height: 640, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true } });
    const errors = [];
    const done = (r) => { clearTimeout(t); resolve({ ...r, errors }); w.destroy(); };
    const t = setTimeout(() => done({ ok: false, error: 'did not load in 15 s' }), 15000);
    w.webContents.on('console-message', (_e, level, msg) => { if (level >= 2) errors.push(msg); });
    w.webContents.once('did-fail-load', (_e, code, why) => done({ ok: false, error: why }));
    w.webContents.once('did-finish-load', () => setTimeout(async () => {
      const r = await w.webContents.executeJavaScript(`document.fonts.ready.then(() => ({ api: typeof window.huddle?.team, brand: document.getElementById('brand').textContent, radius: getComputedStyle(document.querySelector('.card')).borderRadius, font: document.fonts.check('14px DM'), talk: !!document.querySelector('.talk') }))`).catch(e => ({ error: e.message }));
      done({ ok: r.api === 'function' && r.brand === 'Huddle' && r.font === true && !errors.length, ...r });
    }, 1000));
    w.loadFile('index.html'); // the same call main.js makes
  });
}

module.exports = async function selftest(app) {
  const report = { packaged: paths.packaged, version: app.getVersion(), exe: process.execPath, electron: process.versions.electron };
  try {
    const need = { server: paths.server, deliver: paths.deliver, sdk: path.join(paths.pipe, 'node_modules', '@modelcontextprotocol', 'sdk', 'package.json'), listen: paths.listenApp, keys: paths.keysApp };
    report.files = Object.fromEntries(Object.entries(need).map(([k, f]) => [k, { path: f, exists: fs.existsSync(f), inAsar: /app\.asar[\\/]/.test(f) }]));
    report.server = await handshake();
    report.page = await page();
    if (!process.env.HUDDLE_SELFTEST_NO_HELPERS) report.helpers = { listen: await helper(paths.listenApp), keys: await helper(paths.keysApp) };
    if (process.env.HUDDLE_SELFTEST_SETUP) { const r = await setup.setup(); report.setup = { claude: r.claude.state, codex: r.codex.state, grok: r.grok.state, say: r.say, command: r.command }; }
    report.ok = Object.values(report.files).every(f => f.exists && !f.inAsar) && report.server.ok && report.page.ok && (!report.helpers || (report.helpers.listen.ok && report.helpers.keys.ok));
  } catch (e) { report.ok = false; report.error = e.stack; }
  fs.writeFileSync(process.env.HUDDLE_SELFTEST, JSON.stringify(report, null, 2));
  app.exit(report.ok ? 0 : 1);
};
