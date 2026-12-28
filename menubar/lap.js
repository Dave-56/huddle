// How long from the end of your speech to Huddle's first sound, and where the time went. One report per answer.
// It only reads the clock: nothing here decides when Huddle listens, thinks or speaks.
//   const lap = require('./lap')(report)
//   lap.end(by, at, { quiet })   your speech ended at `at` (ms clock). by = where that time comes from (see below)
//   lap.mark('heard' | 'brain')  your words were handed over / the brain's answer is back
//   lap.say()                    Huddle was told to say the answer
//   lap.audio(how)               the first piece of the voice's sound arrived from the model
//   lap.played({ at, inMs, outMs })  the speaker window scheduled that first piece to sound at `at`
// report(o), every time in ms after the end of your speech:
//   { end, quiet, heard, brain, say, modelAudio, audible, scheduledIn, outputLatency }
// What each number is, and what it is not:
//   end          'gemini' = Gemini's own "you stopped" signal. It comes only after Gemini has waited through some silence,
//                so your last word was earlier (about 1 s earlier with a clip, 12-28). 'key up' = you let go of ⌥.
//                'mic final' = the Mac helper gave its last words (after its own silence wait). 'handover' = no end signal
//                came; the time your words were handed over is used. All are stand-ins for the true end of your speech.
//   quiet        how long before `end` the mic was last louder than the room: a stand-in for your true last sound (it can
//                also be a noise). null with ⌥ held (that mic's level is not measured here).
//   modelAudio   the first sound bytes from Gemini reached this app. Not yet heard.
//   audible      when the speaker window scheduled those bytes to play, plus the output delay Chromium reports
//                (AudioContext.outputLatency). A reckoning, not a measurement of sound in the air. null if the window did
//                not report in time (the voice is not played through it, or it is busy).
module.exports = function laps(report, { now = Date.now, wait = 800 } = {}) {
  let cur = null;
  const done = (c) => { if (cur !== c || c.sent) return; c.sent = true; clearTimeout(c.timer); const m = c.m; report({ end: c.by, quiet: c.quiet ?? null, heard: m.heard ?? null, brain: m.brain ?? null, say: m.say ?? null, modelAudio: m.modelAudio, audible: m.audible ?? null, scheduledIn: m.scheduledIn ?? null, outputLatency: m.outputLatency ?? null, how: c.how }); };
  const STALE = 120000; // Huddle said nothing for two minutes after you spoke: whatever it says next is not the answer to that
  const mark = (name, at = now()) => { if (cur && !cur.sent && at - cur.end > STALE) { clearTimeout(cur.timer); cur = null; } if (cur && !cur.sent && cur.m[name] === undefined) cur.m[name] = Math.round(at - cur.end); };
  return {
    end(by, at = now(), { quiet = null } = {}) { if (cur) clearTimeout(cur.timer); cur = { by, end: at, quiet: quiet === null ? null : Math.round(quiet), m: {} }; },
    mark(name) { if (name === 'heard' || name === 'brain') mark(name); },
    say() { mark('say'); },
    audio(how) { const c = cur; if (!c || c.sent || c.m.say === undefined || c.m.modelAudio !== undefined) return; mark('modelAudio'); c.how = how; c.timer = setTimeout(() => done(c), wait); }, // only the answer to what you said: sound with no "say" after your speech is something else
    played({ at, inMs, outMs } = {}) { const c = cur; if (!c || c.sent || c.m.modelAudio === undefined || !(at > 0)) return; mark('audible', Math.max(at, c.end + c.m.modelAudio)); c.m.scheduledIn = Math.round(inMs); c.m.outputLatency = Math.round(outMs); done(c); },
    drop() { if (cur) clearTimeout(cur.timer); cur = null; }, // cancelled: no report
  };
};
