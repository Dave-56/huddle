// One mark per source, drawn here: neutral glyphs on purpose, no third-party logos.
// A row asks for its mark by SOURCE NAME ("Claude Code", "Codex", "ChatGPT", "Grok", …). A name that isn't listed below still
// renders: its first letter on the same tile, in a colour picked from its name. So a new source needs no design work;
// add a line to SOURCES only if you want it to have its own glyph.
//
// Where the name comes from (sourceOf):
//   a room                      → "group"
//   a browser chat (id "chat:…") → its site: 'chatgpt' | 'claude' | 'dot' | 'grok' | …  (no site: a plain "chat", never another tool's name)
//   a session                   → its source: 'Grok' → "grok"; 'Codex' → "codex"; 'Claude' or none → "claude code" (a Claude session IS Claude Code;
//                                  "claude" alone means a Claude.ai chat)
(function (root) {
  const GLYPHS = {
    terminal: '<path d="M5 7l5 5-5 5"/><path d="M13 18h6"/>',
    bubble: '<path d="M12 4a8 8 0 1 1-3.6 15.1L4 20l1-4.1A8 8 0 0 1 12 4z"/>',
    bubbles: '<path d="M4 4h9a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H8l-3 3v-3H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/><path d="M18.5 9H20a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-1v3l-3-3h-3.5"/>',
    dot: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/>',
    code: '<path d="M8.5 7.5L4 12l4.5 4.5"/><path d="M15.5 7.5L20 12l-4.5 4.5"/><path d="M13.4 5.5l-2.8 13"/>',
    hexagon: '<path d="M12 3.5l7.4 4.25v8.5L12 20.5l-7.4-4.25v-8.5z"/><path d="M9 12h6"/>',
    group: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3 19.5a6 6 0 0 1 12 0"/><path d="M15.5 5.6a3.2 3.2 0 0 1 0 5.8M18 14.6a6 6 0 0 1 3 4.9"/>',
  };
  const HUDDLE = '<g stroke-width="5.1" transform="skewX(-8) translate(2.5 0)"><path d="M4 16v6m7-12v16m7-22v28m7-22v16m7-12v6"/></g>'; // five slanted bars, 36 × 36
  const SOURCES = {
    'claude code': { label: 'Claude Code', glyph: 'terminal', color: '#da7152' },
    codex: { label: 'Codex', glyph: 'code', color: '#191918' },
    claude: { label: 'Claude', glyph: 'bubbles', color: '#da7152' },
    chatgpt: { label: 'ChatGPT', glyph: 'bubble', color: '#191918' },
    grok: { label: 'Grok', glyph: 'hexagon', color: '#191918' },
    chat: { label: 'Chat', glyph: 'bubble', color: '#66645f' },
    dot: { label: 'Dot', glyph: 'dot', color: '#191918' },
    group: { label: 'Group', glyph: 'group', color: '#191918' },
    huddle: { label: 'Huddle', glyph: 'huddle', color: '#191918' },
  };
  const INKS = ['#3f6f8f', '#5c7a3d', '#8a5a9c', '#9a6a2f', '#3d7d75', '#8f4f5e']; // for sources not listed above
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const hash = (s) => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
  const norm = (name) => String(name || '').trim().toLowerCase();

  function sourceOf(x) {
    if (!x) return 'claude code';
    if (x.room) return 'group';
    if (String(x.id || '').startsWith('chat:') || x.isChat) return norm(x.site) || 'chat';
    const src = norm(x.source);
    return !src || src === 'claude' ? 'claude code' : x.source;
  }
  function info(name) {
    const key = norm(name) || 'claude code', known = SOURCES[key];
    if (known) return known;
    const label = String(name).trim();
    return { label: label === key ? label.charAt(0).toUpperCase() + label.slice(1) : label, glyph: null, color: INKS[hash(key) % INKS.length] };
  }
  const label = (name) => info(name).label;
  const huddle = (size = 22) => `<svg width="${size}" height="${size}" viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-linecap="round" aria-hidden="true">${HUDDLE}</svg>`;
  function glyph(name) {
    const s = info(name);
    if (s.glyph === 'huddle') return huddle(24);
    if (s.glyph) return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${GLYPHS[s.glyph]}</svg>`;
    return esc(s.label.charAt(0).toUpperCase());
  }
  // The tile: a rounded white square with the source's mark. bare = just the mark (inside chips).
  function tile(name, size = 38, bare = false) {
    return `<span class="tile${bare ? ' bare' : ''}" style="--s:${size}px;color:${info(name).color}" aria-hidden="true">${glyph(name)}</span>`;
  }
  const api = { sourceOf, label, tile, huddle, SOURCES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.marks = api;
})(typeof window !== 'undefined' ? window : globalThis);
