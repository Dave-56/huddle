// node menubar/lap-test.js — the answer-timing arithmetic (lap.js), with a made-up clock. Offline, no app, no sound.
const laps = require('./lap');
let fails = 0;
const ok = (name, pass, extra) => { if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  let t = 100000; const out = []; const lap = laps((o) => out.push(o), { now: () => t, wait: 40 });

  // 1. a whole answer: you stop, words, brain, say, first sound, playback
  lap.end('gemini', t - 150, { quiet: 930.4 }); // Gemini's "you stopped" came 150 ms ago; the mic was last loud 930 ms before that
  lap.mark('heard'); t += 1900; lap.mark('brain'); t += 10; lap.say(); t += 800; lap.audio('Gemini');
  ok('nothing is reported before the playback is known', out.length === 0);
  lap.played({ at: t + 45, inMs: 30, outMs: 15 });
  ok('one report, every time counted from the end of your speech', out.length === 1 && JSON.stringify(out[0]) === JSON.stringify({ end: 'gemini', quiet: 930, heard: 150, brain: 2050, say: 2060, modelAudio: 2860, audible: 2905, scheduledIn: 30, outputLatency: 15, how: 'Gemini' }), out);
  lap.played({ at: t + 500, inMs: 1, outMs: 1 }); lap.audio('Gemini'); await sleep(80);
  ok('later sound (the rest of the answer, the next line) is not a second report', out.length === 1);

  // 2. the speaker window never reports: the report still comes, and says the playback is not known
  lap.end('key up', t); t += 300; lap.mark('heard'); t += 1000; lap.mark('brain'); lap.say(); t += 700; lap.audio('Gemini');
  await sleep(80);
  ok('no playback report: audible is null, the rest is there', out.length === 2 && out[1].end === 'key up' && out[1].quiet === null && out[1].modelAudio === 2000 && out[1].audible === null && out[1].scheduledIn === null, out[1]);

  // 3. sound that is not the answer to what you said
  lap.end('gemini', t); lap.mark('heard'); t += 500; lap.audio('Gemini'); await sleep(80);
  ok('sound with no "say" after your speech is not counted', out.length === 2);
  lap.mark('brain'); lap.say(); t += 400; lap.audio('Gemini'); lap.played({ at: t + 20, inMs: 20, outMs: 0 });
  ok('the answer that follows is', out.length === 3 && out[2].say === 500 && out[2].modelAudio === 900 && out[2].audible === 920, out[2]);

  // 4. you speak again before Huddle said anything: the old one is dropped, the new one counts from its own end
  lap.end('gemini', t); lap.mark('heard'); t += 2000; lap.end('gemini', t); lap.mark('heard'); lap.mark('brain'); lap.say(); t += 100; lap.audio('Gemini'); lap.played({ at: t, inMs: 0, outMs: 0 });
  ok('only the newest speech is timed', out.length === 4 && out[3].modelAudio === 100 && out[3].heard === 0, out[3]);

  // 5. each mark counts once; a cancelled answer reports nothing; marks with nothing to time do nothing
  lap.end('mic final', t); lap.mark('heard'); t += 50; lap.mark('heard'); lap.mark('brain'); lap.say(); t += 10; lap.say(); lap.drop(); lap.audio('Gemini'); lap.played({ at: t, inMs: 0, outMs: 0 }); lap.mark('brain'); lap.say(); await sleep(80);
  ok('dropped: no report, and no crash from marks that come after', out.length === 4);

  // 6. a playback time before the sound arrived (clocks a little apart) is not reported as earlier than the sound
  lap.end('gemini', t); lap.mark('heard'); lap.mark('brain'); lap.say(); t += 600; lap.audio('Gemini'); lap.played({ at: t - 30, inMs: 5, outMs: 5 });
  ok('audible is never before modelAudio', out.length === 5 && out[4].audible === out[4].modelAudio, out[4]);

  // 7. Huddle says nothing for minutes after you spoke; what it says later by itself is not timed against that
  lap.end('gemini', t); lap.mark('heard'); lap.mark('brain'); t += 5 * 60000; lap.say(); t += 500; lap.audio('Gemini'); lap.played({ at: t, inMs: 0, outMs: 0 }); await sleep(80);
  ok('speech long after you spoke is not reported as its answer', out.length === 5, out.length);
  console.log(fails ? `${fails} FAILED` : 'all passed'); process.exit(fails ? 1 : 0);
})();
