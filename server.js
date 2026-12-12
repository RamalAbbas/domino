'use strict';
// Dominoxana serveri. Xarici paket tələb etmir (WebSocket əl ilə yazılıb).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Game } = require('./game');

const PORT = process.env.PORT || 3000;
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const NEXT_ROUND_MS = 9000;
const OFFLINE_AUTOPLAY_MS = 12000;

const players = new Map(); // token -> player
const rooms = new Map();   // pin -> room

// ---------- HTTP ----------
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/manifest.json': ['manifest.json', 'application/manifest+json'],
};
const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/health') { res.end('ok'); return; }
  const f = STATIC[url];
  if (!f) { res.statusCode = 404; res.end('Tapılmadı'); return; }
  fs.readFile(path.join(__dirname, f[0]), (err, data) => {
    if (err) { res.statusCode = 404; res.end('Tapılmadı'); return; }
    res.setHeader('Content-Type', f[1]);
    res.setHeader('Cache-Control', 'no-cache');
    res.end(data);
  });
});

// ---------- WebSocket (əl ilə) ----------
function frame(op, payload) {
  const len = payload.length;
  let h;
  if (len < 126) h = Buffer.from([0x80 | op, len]);
  else if (len < 65536) { h = Buffer.alloc(4); h[0] = 0x80 | op; h[1] = 126; h.writeUInt16BE(len, 2); }
  else { h = Buffer.alloc(10); h[0] = 0x80 | op; h[1] = 127; h.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([h, payload]);
}

server.on('upgrade', (req, socket) => {
  if (req.url.split('?')[0] !== '/ws' || !req.headers['sec-websocket-key']) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  socket.setNoDelay(true);
  const conn = { socket, buf: Buffer.alloc(0), frag: null, closed: false, player: null };
  conn.send = (obj) => {
    if (conn.closed) return;
    try { socket.write(frame(1, Buffer.from(JSON.stringify(obj)))); } catch (e) { /* bağlantı qopub */ }
  };
  socket.on('data', (d) => {
    conn.buf = Buffer.concat([conn.buf, d]);
    parseFrames(conn);
  });
  const onClose = () => {
    if (conn.closed) return;
    conn.closed = true;
    handleDisconnect(conn);
  };
  socket.on('close', onClose);
  socket.on('error', onClose);
  socket.on('end', onClose);
});

function parseFrames(conn) {
  for (;;) {
    const b = conn.buf;
    if (b.length < 2) return;
    const fin = !!(b[0] & 0x80), op = b[0] & 0x0f, masked = !!(b[1] & 0x80);
    let len = b[1] & 0x7f, off = 2;
    if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
    else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
    if (len > 65536) { conn.socket.destroy(); return; }
    const mlen = masked ? 4 : 0;
    if (b.length < off + mlen + len) return;
    let payload = Buffer.from(b.subarray(off + mlen, off + mlen + len));
    if (masked) { const m = b.subarray(off, off + 4); for (let i = 0; i < payload.length; i++) payload[i] ^= m[i & 3]; }
    conn.buf = b.subarray(off + mlen + len);
    if (op === 8) { try { conn.socket.write(frame(8, Buffer.alloc(0))); } catch (e) {} conn.socket.end(); return; }
    if (op === 9) { try { conn.socket.write(frame(10, payload)); } catch (e) {} continue; }
    if (op === 10) continue;
    if (op === 1 || op === 2) {
      if (fin) onMessage(conn, payload.toString('utf8'));
      else conn.frag = [payload];
    } else if (op === 0 && conn.frag) {
      conn.frag.push(payload);
      if (fin) { const full = Buffer.concat(conn.frag); conn.frag = null; onMessage(conn, full.toString('utf8')); }
    }
  }
}

// ---------- Köməkçilər ----------
const rid = (n = 6) => crypto.randomBytes(n).toString('hex');
const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 18) || 'Oyunçu';

function newPin() {
  for (let k = 0; k < 200; k++) {
    const pin = String(crypto.randomInt(0, 10000)).padStart(4, '0');
    if (!rooms.has(pin)) return pin;
  }
  return null;
}

function roomInfo(room) {
  return {
    t: 'room', pin: room.pin, host: room.host, max: room.max,
    started: !!room.game,
    players: room.players.map(p => ({ id: p.id, name: p.name, online: !!p.conn, seat: p.seat })),
  };
}

function sync(room) {
  const info = roomInfo(room);
  for (const p of room.players) {
    if (!p.conn) continue;
    p.conn.send(info);
    if (room.game) p.conn.send(Object.assign({ t: 'state', seat: p.seat }, room.game.view(p.seat)));
  }
  schedule(room);
}

function broadcast(room, obj, exceptId) {
  for (const p of room.players) if (p.conn && p.id !== exceptId) p.conn.send(obj);
}

function schedule(room) {
  clearTimeout(room.autoTimer);
  room.autoTimer = null;
  const g = room.game;
  if (!g) return;
  if (g.phase === 'roundEnd') {
    if (!room.nextTimer) {
      room.nextTimer = setTimeout(() => {
        room.nextTimer = null;
        if (room.game === g && g.nextRound()) sync(room);
      }, NEXT_ROUND_MS);
    }
    return;
  }
  if (g.phase !== 'play') return;
  const p = room.players.find(x => x.seat === g.turn);
  if (p && !p.conn) {
    room.autoTimer = setTimeout(() => autoMove(room, p), OFFLINE_AUTOPLAY_MS);
  }
}

function autoMove(room, p) {
  const g = room.game;
  if (!g || g.phase !== 'play' || g.turn !== p.seat || p.conn) return;
  const m = g.moves(p.seat);
  if (m.length) g.play(p.seat, m[0].i, m[0].sides[0]);
  else g.draw(p.seat);
  sync(room);
}

function removeFromRoom(p, why) {
  const room = p.room;
  if (!room) return;
  p.room = null;
  const wasRunning = room.game && room.game.phase !== 'over';
  room.players = room.players.filter(x => x !== p);
  if (room.game) { room.game = null; clearTimeout(room.nextTimer); room.nextTimer = null; }
  room.players.forEach((x, i) => { x.seat = i; });
  if (room.players.length === 0) {
    clearTimeout(room.autoTimer); clearTimeout(room.nextTimer);
    rooms.delete(room.pin);
    return;
  }
  if (room.host === p.id) room.host = room.players[0].id;
  if (wasRunning) broadcast(room, { t: 'notice', text: `${p.name} çıxdı, oyun dayandırıldı` });
  sync(room);
}

function pushChatLog(p) {
  if (p.room && p.conn) p.conn.send({ t: 'chatlog', log: p.room.chat });
}

function announcePeer(room, p) {
  broadcast(room, { t: 'peer-reset', id: p.id }, p.id);
}

// ---------- Mesajlar ----------
function handleDisconnect(conn) {
  const p = conn.player;
  if (!p || p.conn !== conn) return;
  p.conn = null;
  const room = p.room;
  if (!room) return;
  sync(room);
  if (!room.game) {
    // Gözləmə otağında 60 saniyədən çox oflayn qalanı çıxar
    setTimeout(() => { if (!p.conn && p.room === room && !room.game) removeFromRoom(p); }, 60000);
  }
}

function onMessage(conn, text) {
  let m;
  try { m = JSON.parse(text); } catch (e) { return; }
  if (!m || typeof m !== 'object') return;

  if (m.t === 'hello') {
    const token = String(m.token || '');
    if (token.length < 8 || token.length > 64) return;
    let p = players.get(token);
    if (!p) {
      p = { id: rid(4), token, name: cleanName(m.name), conn: null, room: null, seat: null };
      players.set(token, p);
    } else if (!p.room && m.name) p.name = cleanName(m.name);
    if (p.conn && p.conn !== conn) { const old = p.conn; p.conn = null; old.player = null; try { old.socket.destroy(); } catch (e) {} }
    p.conn = conn; conn.player = p;
    conn.send({ t: 'hi', id: p.id, name: p.name });
    if (p.room) { announcePeer(p.room, p); sync(p.room); pushChatLog(p); }
    return;
  }

  const p = conn.player;
  if (!p) return;

  switch (m.t) {
    case 'rename': {
      if (p.room) return;
      p.name = cleanName(m.name);
      conn.send({ t: 'hi', id: p.id, name: p.name });
      break;
    }
    case 'create': {
      if (p.room) return;
      const max = [2, 3, 4].includes(m.max) ? m.max : 4;
      const pin = newPin();
      if (!pin) { conn.send({ t: 'error', text: 'Masa açmaq olmadı, bir azdan yenə yoxla' }); return; }
      const room = { pin, host: p.id, max, players: [p], game: null, chat: [], autoTimer: null, nextTimer: null };
      rooms.set(pin, room);
      p.room = room; p.seat = 0;
      sync(room); pushChatLog(p);
      break;
    }
    case 'join': {
      if (p.room) return;
      const room = rooms.get(String(m.pin || '').trim());
      if (!room) { conn.send({ t: 'error', text: 'Belə PİN-li masa tapılmadı' }); return; }
      if (room.game) { conn.send({ t: 'error', text: 'Bu masada oyun artıq gedir' }); return; }
      if (room.players.length >= room.max) { conn.send({ t: 'error', text: 'Masa doludur' }); return; }
      p.room = room; p.seat = room.players.length;
      room.players.push(p);
      announcePeer(room, p);
      sync(room); pushChatLog(p);
      break;
    }
    case 'start': {
      const room = p.room;
      if (!room || room.host !== p.id) return;
      if (room.game && room.game.phase !== 'over') return;
      if (room.players.length < 2) { conn.send({ t: 'error', text: 'Başlamaq üçün ən azı 2 nəfər lazımdır' }); return; }
      clearTimeout(room.nextTimer); room.nextTimer = null;
      room.players.forEach((x, i) => { x.seat = i; });
      room.game = new Game(room.players.length);
      sync(room);
      break;
    }
    case 'play': {
      const room = p.room;
      if (!room || !room.game) return;
      const r = room.game.play(p.seat, m.i | 0, m.side === 'l' ? 'l' : 'r');
      if (r.error) { conn.send({ t: 'error', text: r.error }); return; }
      sync(room);
      break;
    }
    case 'draw': {
      const room = p.room;
      if (!room || !room.game) return;
      const r = room.game.draw(p.seat);
      if (r.error) { conn.send({ t: 'error', text: r.error }); return; }
      sync(room);
      break;
    }
    case 'chat': {
      const room = p.room;
      if (!room) return;
      const text = String(m.text || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200);
      if (!text) return;
      const msg = { t: 'chat', id: p.id, from: p.name, text, ts: Date.now() };
      room.chat.push(msg);
      if (room.chat.length > 40) room.chat.shift();
      broadcast(room, msg);
      break;
    }
    case 'sig': { // səs (WebRTC) siqnalı
      const room = p.room;
      if (!room) return;
      const to = room.players.find(x => x.id === m.to);
      if (to && to.conn) to.conn.send({ t: 'sig', from: p.id, data: m.data });
      break;
    }
    case 'leave': {
      removeFromRoom(p);
      conn.send({ t: 'left' });
      break;
    }
  }
}

server.listen(PORT, () => console.log('Dominoxana işləyir: http://localhost:' + PORT));

module.exports = { server, rooms, players };
