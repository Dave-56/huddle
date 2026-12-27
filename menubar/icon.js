// Draws the tray icon (the Huddle mark: five slanted bars) as a macOS template PNG, no image files needed.
const zlib = require('node:zlib');

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

// The Huddle mark: five slanted bars, the same shape as the wordmark's logo in the card (marks.js HUDDLE), so the menu bar
// and the card show one brand. Bars are drawn on a 36-unit grid: [x, top, bottom], round ends, slanted 8° to the right.
const BARS = [[4, 16, 22], [11, 10, 26], [18, 4, 32], [25, 10, 26], [32, 16, 22]];
const BAR_R = 2.3, SLANT = Math.tan(8 * Math.PI / 180), SHIFT = 2.5;

// size px square; returns PNG buffer. Black pixels with alpha = template image (macOS tints it for light and dark menu bars).
function markPNG(size) {
  const S = 4; // supersampling for smooth edges
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const k = 36 / size; // pixel → grid units
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let cover = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const gy = (y + (sy + 0.5) / S) * k, gx = (x + (sx + 0.5) / S) * k - SHIFT + SLANT * gy; // undo the slant
        for (const [bx, top, bottom] of BARS) {
          const dy = gy < top ? top - gy : gy > bottom ? gy - bottom : 0;
          if ((gx - bx) ** 2 + dy * dy <= BAR_R * BAR_R) { cover++; break; }
        }
      }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = raw[o + 1] = raw[o + 2] = 0;
      raw[o + 3] = Math.round((cover / (S * S)) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = { markPNG, mascotPNG: markPNG }; // mascotPNG: the old name, still what main.js asks for
