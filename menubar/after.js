// After your answer went to a session that was waiting on you, Huddle tells you what that session says next.
// (A message Huddle sends through its mailbox already comes back by itself: announce() in main.js. An answer handed
// straight to a waiting session leaves no mailbox record, so nothing came back: this is that missing half.)
//   const a = after({ answerOf: (id) => 'its latest message', stateOf: (id) => 'working' | 'waiting' | 'open' | … })
//   a.sent(id, name)   your answer just went to it
//   a.due()            → [{ id, name, reply }] once it has stopped working and its latest message is a new one
// A reply counts only when it is seen unchanged on two looks in a row while the session is not working, so a line it
// wrote on the way is not read out as its answer. A session silent for `keep` ms is given up on.
module.exports = function after({ answerOf, stateOf, now = Date.now, keep = 30 * 60000, settle = 3000 }) {
  let list = [];
  const read = (id) => { try { return String(answerOf(id) || ''); } catch { return ''; } };
  return {
    sent(id, name) { if (!id) return; list = list.filter(x => x.id !== id); list.push({ id, name, was: read(id), at: now(), seen: null }); },
    due() {
      const out = [];
      list = list.filter(x => {
        if (now() - x.at > keep) return false;
        if (now() - x.at < settle) return true;
        let st = null; try { st = stateOf(x.id); } catch {}
        if (st === 'working') { x.seen = null; return true; }
        const a = read(x.id);
        if (!a || a === x.was) return true;
        if (x.seen !== a) { x.seen = a; return true; }
        out.push({ id: x.id, name: x.name, reply: a }); return false;
      });
      return out;
    },
    waiting: () => list.map(x => x.id),
  };
};
