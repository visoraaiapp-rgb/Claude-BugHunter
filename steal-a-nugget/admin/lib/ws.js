// Serveur WebSocket minimal (RFC 6455), sans dépendance : messages texte uniquement.
'use strict';
const crypto = require('node:crypto');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MESSAGE = 16 * 1024;

class Socket {
  constructor(socket) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.open = true;
    this.handlers = { message: [], close: [] };
    socket.setNoDelay(true);
    socket.on('data', (d) => this._data(d));
    socket.on('close', () => this._closed());
    socket.on('error', () => this._closed());
    this.alive = true;
  }

  on(ev, fn) { this.handlers[ev].push(fn); }

  send(text) {
    if (!this.open) return;
    const payload = Buffer.from(text);
    const len = payload.length;
    let header;
    if (len < 126) header = Buffer.from([0x81, len]);
    else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 126; header.writeUInt16BE(len, 2); }
    else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2); }
    this.socket.write(Buffer.concat([header, payload]));
  }

  close() {
    if (!this.open) return;
    try { this.socket.write(Buffer.from([0x88, 0])); } catch {}
    this.socket.end();
    this._closed();
  }

  ping() {
    if (!this.open) return;
    if (!this.alive) return this.close();
    this.alive = false;
    try { this.socket.write(Buffer.from([0x89, 0])); } catch {}
  }

  _closed() {
    if (!this.open) return;
    this.open = false;
    this.socket.destroy();
    for (const fn of this.handlers.close) fn();
  }

  _data(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    if (this.buffer.length > MAX_MESSAGE * 2) return this.close();
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0], b1 = this.buffer[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (this.buffer.length < 4) return; len = this.buffer.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buffer.length < 10) return; len = Number(this.buffer.readBigUInt64BE(2)); off = 10; }
      if (!masked || len > MAX_MESSAGE) return this.close(); // les clients doivent masquer
      if (this.buffer.length < off + 4 + len) return;
      const mask = this.buffer.subarray(off, off + 4);
      const data = Buffer.from(this.buffer.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      this.buffer = this.buffer.subarray(off + 4 + len);
      this.alive = true;
      if (opcode === 0x8) return this.close();
      if (opcode === 0x9) { this.socket.write(Buffer.concat([Buffer.from([0x8a, data.length]), data])); continue; }
      if (opcode === 0x1) for (const fn of this.handlers.message) fn(data.toString('utf8'));
    }
  }
}

// Branche les WebSockets sur un serveur http pour un chemin donné.
function attachWebSocket(server, pathname, onConnection) {
  const sockets = new Set();
  server.on('upgrade', (req, socket) => {
    const url = new URL(req.url, 'http://localhost');
    const key = req.headers['sec-websocket-key'];
    if (url.pathname !== pathname || !key || String(req.headers.upgrade).toLowerCase() !== 'websocket') {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }
    const origin = req.headers.origin;
    if (origin) {
      try { if (new URL(origin).host !== req.headers.host) throw new Error(); } catch { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    }
    const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
    socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${accept}`, '', ''].join('\r\n'));
    const ws = new Socket(socket);
    sockets.add(ws);
    ws.on('close', () => sockets.delete(ws));
    onConnection(ws, req);
  });
  const timer = setInterval(() => { for (const s of sockets) s.ping(); }, 25000);
  timer.unref();
  return { sockets };
}

module.exports = { attachWebSocket };
