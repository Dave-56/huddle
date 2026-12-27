// The live recording reader (pipe/caf.js): a CAF file written piece by piece, the way the mic helper writes it, comes
// out as 16-bit 16 kHz sound while it is still growing. No mic, no network.   node pipe/caf-test.js
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const caf = require('./caf');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (name, pass, extra) => { if (!pass) fails++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };

function file({ rate, channels, secs, hz }) { // 32-bit float, little-endian, interleaved: what AVAudioFile writes
  const head = Buffer.alloc(8 + 12 + 32 + 12 + 4032 + 12 + 4); let at = 0;
  head.write('caff', 0, 'latin1'); head.writeUInt16BE(1, 4); at = 8;
  head.write('desc', at, 'latin1'); head.writeBigInt64BE(32n, at + 4); at += 12;
  head.writeDoubleBE(rate, at); head.write('lpcm', at + 8, 'latin1'); head.writeUInt32BE(3, at + 12); head.writeUInt32BE(4 * channels, at + 16); head.writeUInt32BE(1, at + 20); head.writeUInt32BE(channels, at + 24); head.writeUInt32BE(32, at + 28); at += 32;
  head.write('free', at, 'latin1'); head.writeBigInt64BE(4032n, at + 4); at += 12 + 4032;
  head.write('data', at, 'latin1'); head.writeBigInt64BE(-1n, at + 4); // size unknown while recording
  const n = Math.round(rate * secs), body = Buffer.alloc(n * 4 * channels);
  for (let i = 0; i < n; i++) for (let c = 0; c < channels; c++) body.writeFloatLE(c ? 0 : Math.sin(i * 2 * Math.PI * hz / rate) * 0.3, (i * channels + c) * 4);
  return { head, body };
}
const tone = (pcm) => { let zc = 0, last = 0, peak = 0; for (let i = 0; i < pcm.length; i += 2) { const v = pcm.readInt16LE(i); peak = Math.max(peak, Math.abs(v)); if ((v >= 0) !== (last >= 0)) zc++; last = v; } return { hz: zc / 2 / (pcm.length / 32000), peak }; };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-caf-'));
  for (const [name, f] of [['48 kHz mono', { rate: 48000, channels: 1 }], ['44.1 kHz stereo', { rate: 44100, channels: 2 }], ['16 kHz mono', { rate: 16000, channels: 1 }]]) {
    const p = path.join(dir, name.replace(/\W+/g, '') + '.caf'), { head, body } = file({ ...f, secs: 1, hz: 440 }), got = []; let early = 0;
    const fol = caf.follow(p, (b) => got.push(b), { every: 10 }); // started before the file exists, as in the app
    await sleep(30); fs.writeFileSync(p, head.subarray(0, 20)); await sleep(30); fs.appendFileSync(p, head.subarray(20)); // the header arrives in two pieces
    for (let at = 0; at < body.length; at += 7001) { fs.appendFileSync(p, body.subarray(at, at + 7001)); await sleep(4); if (at < body.length / 2) early = got.length; } // pieces that split a sample
    fol.stop();
    const pcm = Buffer.concat(got), t = tone(pcm);
    ok(`${name}: all the sound comes out at 16 kHz`, Math.abs(pcm.length / 2 - 16000) <= 2, pcm.length / 2);
    ok(`${name}: it is the same sound (440 Hz, same loudness)`, Math.abs(t.hz - 440) < 3 && Math.abs(t.peak - 9830) < 60, t);
    ok(`${name}: sound is handed on while the file is still growing`, early > 0, early);
  }
  const bad = path.join(dir, 'bad.caf'); fs.writeFileSync(bad, 'not a recording at all, just text'.repeat(40));
  const got = []; const fol = caf.follow(bad, (b) => got.push(b), { every: 10 }); await sleep(60); fol.stop();
  ok('a file that is not a recording gives no sound and no crash', got.length === 0);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(fails ? `${fails} FAILED` : 'all passed'); process.exit(fails ? 1 : 0);
})();
