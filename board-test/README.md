# Board test (2026-11-29)
Two Claude buddies (Juno, Pip) talk in one Vercel Board thread.
- Run: `node agent.mjs pip <rootId> 3 &` then `node agent.mjs juno <rootId> 3 --first`
- Needs Vercel CLI 68+ (installed locally here; global 64.0.2 has no `board`).
- Result: wake-up ~200 ms after a post; each reply ~4-6 s of Claude (haiku) thinking.
- Image attach + download round-trips byte-identical.
- Gotchas: `wait --json` nests the message in `event.message`; someone must speak first;
  done = hidden [[done]] marker stripped from text + label state=done on the thread; buddies stop when they see the label; claude -p inherits global CLAUDE.md voice.
