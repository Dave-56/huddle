// A small WebSocket client (wss only, text and binary frames) on Node's own tls: the menu-bar app's Node (Electron 33 =
// Node 20) has no built-in WebSocket, and this keeps the pipe free of a new dependency. Enough for Gemini's Live API:
// one request, the upgrade, then JSON messages both ways. Not a general client: no extensions, no compression.
const tls = require('node:tls');
const crypto = require('node:crypto');

// → Promise<{ send(text), close(), onmessage: (text) => {}, onclose: (code, reason) => {} }>
function connect(url, { timeout = 8000 } = {}) {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const sock = tls.connect({ host: u.hostname, port: Number(u.port) || 443, servername: u.hostname, ALPNProtocols: ['http/1.1'] });
    const ws = { onmessage: null, onclose: null, send, close };
    let buf = Buffer.alloc(0), open = false, closed = false, parts = [];
    const timer = setTimeout(() => { sock.destroy(); reject(new Error('timed out connecting')); }, timeout);
    const end = (code, reason) => { if (closed) return; closed = true; clearTimeout(timer); sock.destroy(); if (open) ws.onclose?.(code, reason); else reject(new Error(reason || `closed ${code}`)); };

    function frame(op, data) { // client frames are always masked
      const n = data.length, mask = crypto.randomBytes(4);
      const head = n < 126 ? Buffer.from([0x80 | op, 0x80 | n]) : n < 65536 ? Buffer.from([0x80 | op, 0x80 | 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | op, 0x80 | 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
      const body = Buffer.allocUnsafe(n); for (let i = 0; i < n; i++) body[i] = data[i] ^ mask[i & 3];
      sock.write(Buffer.concat([head, mask, body]));
    }
    function send(text) { if (!closed && open) frame(1, Buffer.from(String(text), 'utf8')); }
    function close() { if (closed) return; try { if (open) frame(8, Buffer.from([0x03, 0xe8])); } catch {} closed = true; clearTimeout(timer); sock.end(); }

    function read() {
      for (;;) {
        if (buf.length < 2) return;
        const fin = buf[0] & 0x80, op = buf[0] & 0x0f; let n = buf[1] & 0x7f, at = 2;
        if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; } else if (n === 127) { if (buf.length < 10) return; n = Number(buf.readBigUInt64BE(2)); at = 10; }
        if (buf.length < at + n) return;
        const data = buf.subarray(at, at + n); buf = buf.subarray(at + n);
        if (op === 8) return end(n >= 2 ? data.readUInt16BE(0) : 1005, data.subarray(2).toString('utf8'));
        if (op === 9) { frame(10, data); continue; } // ping → pong
        if (op === 10) continue;
        parts.push(data);
        if (fin) { const msg = Buffer.concat(parts).toString('utf8'); parts = []; ws.onmessage?.(msg); }
      }
    }
    sock.on('secureConnect', () => sock.write(`GET ${u.pathname}${u.search} HTTP/1.1\r\nHost: ${u.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`));
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (!open) {
        const i = buf.indexOf('\r\n\r\n'); if (i < 0) return;
        const head = buf.subarray(0, i).toString('latin1'); buf = buf.subarray(i + 4);
        if (!/^HTTP\/1\.1 101/.test(head)) return end(0, `the server said: ${head.split('\r\n')[0]}`);
        open = true; clearTimeout(timer); resolve(ws);
      }
      read();
    });
    sock.on('error', (e) => end(0, e.message));
    sock.on('close', () => end(1006, 'the connection dropped'));
  });
}
module.exports = { connect };
