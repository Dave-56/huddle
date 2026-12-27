// The tray item as one picture: a black capsule holding the Huddle mark and the glance words ("2 need you", "1 working"),
// like the other dark pills in the menu bar. macOS draws a tray title itself and gives it no background, so the words are
// drawn into the image instead: a small hidden page renders the capsule and Huddle captures it.
// Everything is drawn at 2× and handed over as a 2× image, so it is sharp on a Retina menu bar. 22 pt tall.
const { BrowserWindow, nativeImage } = require('electron');

const PX = 44; // 22 pt at 2×
const HTML = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;background:transparent;overflow:hidden}
#pill{display:inline-flex;align-items:center;gap:11px;height:${PX}px;padding:0 20px 0 16px;border-radius:${PX / 2}px;box-sizing:border-box;
  background:#0c0c0d;color:#fff;font:600 26px/1 -apple-system,BlinkMacSystemFont,sans-serif;letter-spacing:-.2px;white-space:nowrap}
#pill.bare{padding:0 15px}
#pill.needs #words{color:#ff9d5c}
svg{flex-shrink:0}
</style><div id="pill"><svg width="30" height="30" viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-linecap="round"><g stroke-width="5.1" transform="skewX(-8) translate(2.5 0)"><path d="M4 16v6m7-12v16m7-22v28m7-22v16m7-12v6"/></g></svg><span id="words"></span></div>
<script>function set(text, tone) { const p = document.getElementById('pill'), w = document.getElementById('words');
  w.textContent = text; w.hidden = !text; p.className = (text ? '' : 'bare ') + (tone || ''); return Math.ceil(p.getBoundingClientRect().width); }</script>`;

let win = null, loaded = null, queue = Promise.resolve();
function page() {
  if (loaded) return loaded;
  win = new BrowserWindow({ show: false, width: 600, height: PX, frame: false, transparent: true, skipTaskbar: true, focusable: false, webPreferences: { offscreen: true } });
  loaded = win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(HTML)).then(() => win);
  return loaded;
}
async function draw(text, tone) {
  const w = await page();
  const width = Number(await w.webContents.executeJavaScript(`set(${JSON.stringify(text || '')}, ${JSON.stringify(tone || '')})`)) || 0;
  if (!width) return null;
  w.setContentSize(width, PX);
  await w.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
  let img = await w.webContents.capturePage({ x: 0, y: 0, width, height: PX });
  if (img.isEmpty()) return null;
  if (img.getSize().height !== PX) img = img.resize({ width, height: PX, quality: 'best' }); // a display that captured at another scale
  return nativeImage.createFromBuffer(img.toPNG(), { scaleFactor: 2 });
}
// One at a time, in order: the last words asked for are the ones left showing. Resolves to a nativeImage, or null if it couldn't be drawn.
const pill = (text, tone) => (queue = queue.then(() => draw(text, tone)).catch(() => null));

module.exports = { pill };
