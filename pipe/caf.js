// Reads a recording WHILE it is being written, and hands the sound on as it arrives: 16-bit, 16 kHz, mono.
// The mic helper (menubar/listen) already saves what it hears to a .caf file as you speak (for the better transcript);
// that file grows about every 20 ms, so following it is a live audio stream with no change to the helper.
// CAF layout: "caff" header, then chunks (4-letter type + 64-bit size): "desc" says the format, "data" holds the samples.
const fs = require('node:fs');

// file → { stop() → flushes what is left }. onPcm(Buffer of Int16LE samples at 16 kHz) is called as sound arrives.
function follow(file, onPcm, { every = 40 } = {}) {
  let fd = null, pos = 0, head = Buffer.alloc(0), fmt = null, left = Buffer.alloc(0), phase = 0, stopped = false;
  const sample = (b, o) => fmt.float ? (fmt.bits === 64 ? (fmt.le ? b.readDoubleLE(o) : b.readDoubleBE(o)) : (fmt.le ? b.readFloatLE(o) : b.readFloatBE(o)))
    : fmt.bits === 16 ? (fmt.le ? b.readInt16LE(o) : b.readInt16BE(o)) / 32768 : (fmt.le ? b.readInt32LE(o) : b.readInt32BE(o)) / 2147483648;
  function header() { // → true once "desc" is read and pos sits at the first sample
    let at = 8;
    for (;;) {
      if (head.length < at + 12) return false;
      const type = head.toString('latin1', at, at + 4), size = Number(head.readBigInt64BE(at + 4));
      if (type === 'desc') {
        if (head.length < at + 12 + 32) return false;
        const d = head.subarray(at + 12), flags = d.readUInt32BE(12), bits = d.readUInt32BE(28);
        fmt = { rate: d.readDoubleBE(0), float: !!(flags & 1), le: !!(flags & 2), frame: d.readUInt32BE(16) || (bits / 8) * d.readUInt32BE(24), bytes: bits / 8, bits };
      }
      if (type === 'data') { if (!fmt) throw new Error('recording has no format'); pos = at + 12 + 4; return true; } // 4 = edit count
      if (size < 0) throw new Error('recording is not a CAF file');
      at += 12 + size;
    }
  }
  function convert(buf) { // first channel only, straight-line resample to 16 kHz
    const frames = Math.floor(buf.length / fmt.frame), step = fmt.rate / 16000, out = Buffer.allocUnsafe(Math.ceil(frames / step + 2) * 2);
    let n = 0, t = phase;
    for (; t < frames; t += step) {
      const i = Math.floor(t), a = sample(buf, i * fmt.frame), b = i + 1 < frames ? sample(buf, (i + 1) * fmt.frame) : a;
      const v = Math.max(-1, Math.min(1, a + (b - a) * (t - i)));
      out.writeInt16LE(Math.round(v * 32767), n); n += 2;
    }
    phase = t - frames;
    return out.subarray(0, n);
  }
  function pump() {
    try {
      if (fd === null) { if (!fs.existsSync(file)) return; fd = fs.openSync(file, 'r'); }
      const size = fs.fstatSync(fd).size;
      if (!fmt || !pos) {
        head = Buffer.alloc(Math.min(size, 16384)); fs.readSync(fd, head, 0, head.length, 0);
        if (head.length < 8 || head.toString('latin1', 0, 4) !== 'caff' || !header()) { pos = 0; return; }
      }
      if (size <= pos) return;
      const fresh = Buffer.alloc(size - pos); fs.readSync(fd, fresh, 0, fresh.length, pos); pos = size;
      const all = left.length ? Buffer.concat([left, fresh]) : fresh, whole = all.length - (all.length % fmt.frame);
      left = all.subarray(whole);
      if (whole) { const pcm = convert(all.subarray(0, whole)); if (pcm.length) onPcm(pcm); }
    } catch (e) { if (!stopped) { stopped = true; clearInterval(timer); console.log('audio follow failed:', e.message); } }
  }
  const timer = setInterval(pump, every);
  return { stop() { if (stopped) return; pump(); stopped = true; clearInterval(timer); if (fd !== null) try { fs.closeSync(fd); } catch {} } };
}
module.exports = { follow };
