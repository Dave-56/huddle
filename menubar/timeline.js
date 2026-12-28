// The row's view, as data: ONE timeline of a session's own conversation and what was sent to it through Huddle, plus the
// markdown the answers are drawn with. No DOM here, so node can test it (timeline-test.js).
(function (root) {
  const ME = 'You (menu bar)', FLIGHT = ['queued', 'waking', 'held'];
  const ts = (v) => (typeof v === 'number' ? v : Date.parse(v)) || 0;
  const norm = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

  // items  = the session's own newest messages, oldest first: [{ who: 'you' | 'it', text, at, done?, via?, from? }] (pipe/sessions.js timeline)
  // mails  = everything sent to it through Huddle, oldest first (mailbox messages)
  // earlier = how many older messages of its own are not in `items`
  // → one list in time order. A Huddle message the session itself received is already in its conversation: it is tagged
  //   (via), not shown twice. One it never saw (answered by a copy, still on its way, or failed) is placed by its time, with
  //   what came back. who: 'you' | 'it' | 'wait' (still going) | 'err'.
  function merge(items, mails, earlier) {
    const out = (items || []).map(x => ({ ...x })), start = earlier && out.length ? out[0].at : 0, used = new Set();
    for (const m of mails || []) {
      const at = ts(m.createdAt), want = norm(m.text), from = m.from && m.from.name !== ME ? m.from.name : null;
      const hit = want && out.find(x => x.who === 'you' && !x.mail && !used.has(x) && x.at >= at - 5000 && x.at <= at + 45 * 60000 && (norm(x.text) === want || (x.via && norm(x.text).includes(want))));
      if (hit) { used.add(hit); hit.via = true; if (from) hit.from = from; continue; }
      const inFlight = FLIGHT.includes(m.status);
      if (start && at < start && !inFlight) continue; // older than what is on screen: it comes back with "Earlier"
      out.push({ who: 'you', text: m.text, at, via: true, from, mail: m.id });
      const end = ts(m.answeredAt) || at + 1;
      if (m.status === 'answered' || m.status === 'asking') out.push({ who: 'it', text: m.reply, at: end, done: true, via: true, mail: m.id, rounds: m.rounds, room: m.room });
      else if (m.status === 'failed') out.push({ who: 'err', text: m.error, at: end, mail: m.id });
      else out.push({ who: 'wait', text: m.activity || 'Thinking', at: Date.now() + 1, mail: m.id });
    }
    return out.map((x, i) => [x, i]).sort((a, b) => (a[0].at || 0) - (b[0].at || 0) || a[1] - b[1]).map(([x]) => x);
  }

  // A background session ends on "needs input: …" when it is stuck. The same words are the box under the timeline, so the
  // answer does not say them twice.
  const noNeeds = (t) => String(t ?? '').replace(/\n+[ \t]*\**needs input:\**[^\n]*\s*$/i, '');

  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // Small safe markdown: everything is escaped first. Paragraphs, headings, bullets and numbered lists (one level in), tables,
  // code blocks, rules, **bold**, *italic*, `code`, and links (the words, with the address on hover; https only).
  function md(t) {
    const inline = (x) => esc(x).replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a class="lnk" data-href="$2" title="$2">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*\s][^*]*)\*(?=[\s).,;:!?]|$)/g, '$1<i>$2</i>');
    const L = String(t ?? '').replace(/\r/g, '').trim().split('\n'), out = [];
    const BUL = /^\s*[-*•–]\s+/, NUM = /^\s*(\d+)[.)]\s+/, ROW = /^\s*\|.*\|\s*$/, cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
    let i = 0, para = [];
    const flush = () => { if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; };
    while (i < L.length) {
      const l = L[i];
      if (/^\s*```/.test(l)) { flush(); const code = []; i++; while (i < L.length && !/^\s*```/.test(L[i])) code.push(L[i++]); i++; const pad = Math.min(...code.filter(c => c.trim()).map(c => /^\s*/.exec(c)[0].length), 99); out.push(`<pre>${esc(code.map(c => c.slice(pad)).join('\n'))}</pre>`); continue; } // a block inside a list item loses its indent
      if (ROW.test(l)) {
        flush(); const rows = []; while (i < L.length && ROW.test(L[i])) rows.push(L[i++]);
        const body = rows.filter(r => !/^\s*\|[\s:|-]+\|\s*$/.test(r)).map(cells);
        out.push('<div class="tbl"><table>' + body.map((r, n) => '<tr>' + r.map(c => n ? `<td>${inline(c)}</td>` : `<th>${inline(c)}</th>`).join('') + '</tr>').join('') + '</table></div>'); continue;
      }
      if (/^\s*#{1,6}\s/.test(l)) { flush(); out.push(`<h4>${inline(l.replace(/^\s*#+\s+/, ''))}</h4>`); i++; continue; }
      if (/^\s*([-*_])\1{2,}\s*$/.test(l)) { flush(); out.push('<hr>'); i++; continue; }
      if (BUL.test(l) || NUM.test(l)) {
        flush(); const items = [];
        while (i < L.length && (BUL.test(L[i]) || NUM.test(L[i]) || (/^\s{2,}\S/.test(L[i]) && !ROW.test(L[i]) && !/^\s*```/.test(L[i])))) {
          const x = L[i++], n = NUM.exec(x), deep = /^\s{2,}/.test(x);
          if (BUL.test(x) || n) items.push(`<li${deep ? ' class="in"' : ''}><span class="mk">${n ? n[1] + '.' : '·'}</span><span>${inline(x.replace(n ? NUM : BUL, ''))}</span></li>`);
          else items[items.length - 1] = items[items.length - 1].replace(/<\/span><\/li>$/, ' ' + inline(x.trim()) + '</span></li>'); // a wrapped line of the item above
        }
        out.push(`<ul>${items.join('')}</ul>`); continue;
      }
      if (!l.trim()) { flush(); i++; continue; }
      para.push(l); i++;
    }
    flush(); return out.join('');
  }

  const api = { merge, noNeeds, md, esc };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.timeline = api;
})(typeof window !== 'undefined' ? window : globalThis);
