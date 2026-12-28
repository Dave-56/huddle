// Draws the app icon (the Huddle mark, five slanted bars, on a dark rounded square) to build/icon.png, 1024 × 1024.
// Same bars as the tray icon (../icon.js) and the card's logo (../marks.js HUDDLE). electron-builder turns the PNG into .icns.
// usage: node build/icon.js [out.png]
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const N = 1024, S = 3;                                  // size, supersampling
const BOX = 824, R = 185, OFF = (N - BOX) / 2;          // Apple's icon grid: 824 px square, 100 px margin
const INK = [0x19, 0x19, 0x18], PAPER = [0xfc, 0xfb, 0xf8];
const BARS = [[4, 16, 22], [11, 10, 26], [18, 4, 32], [25, 10, 26], [32, 16, 22]]; // [x, top, bottom] on a 36-unit grid
const BAR_R = 2.55, SLANT = Math.tan(8 * Math.PI / 180), SHIFT = 2.5;
const U = 500 / 36, MX = (N - 500) / 2, MY = (N - 500) / 2; // the mark is 500 px, centred

const inBox = (x, y) => {
  const dx = Math.max(OFF + R - x, 0, x - (OFF + BOX - R)), dy = Math.max(OFF + R - y, 0, y - (OFF + BOX - R));
  return x >= OFF && x <= OFF + BOX && y >= OFF && y <= OFF + BOX && dx * dx + dy * dy <= R * R;
};
const inMark = (x, y) => {
  const gy = (y - MY) / U, gx = (x - MX) / U - SHIFT + SLANT * gy;
  for (const [bx, top, bottom] of BARS) { const dy = gy < top ? top - gy : gy > bottom ? gy - bottom : 0; if ((gx - bx) ** 2 + dy * dy <= BAR_R * BAR_R) return true; }
  return false;
};

const raw = Buffer.alloc((N * 4 + 1) * N);
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
  let box = 0, mark = 0;
  for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
    const px = x + (sx + 0.5) / S, py = y + (sy + 0.5) / S;
    if (inBox(px, py)) { box++; if (inMark(px, py)) mark++; }
  }
  const o = y * (N * 4 + 1) + 1 + x * 4, m = box ? mark / box : 0;
  for (let c = 0; c < 3; c++) raw[o + c] = Math.round(INK[c] * (1 - m) + PAPER[c] * m);
  raw[o + 3] = Math.round((box / (S * S)) * 255);
}

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const td = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 6;
const out = process.argv[2] || path.join(__dirname, 'icon.png');
fs.writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
console.log('wrote', out);
