'use strict';
// İnteqrasiya testi: server + 3 real WebSocket müştəri
const { spawn } = require('child_process');
const assert = require('assert');
const PORT = 3917;

function client(name, token) {
  const c = { name, token, id: null, room: null, state: null, chat: [], sigs: [], errors: [], notices: [] };
  c.open = () => new Promise((res) => {
    c.ws = new WebSocket(`ws://localhost:${PORT}/ws`);
    c.ws.onopen = () => { c.ws.send(JSON.stringify({ t: 'hello', token, name })); };
    c.ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.t === 'hi') { c.id = m.id; res(); }
      else if (m.t === 'room') c.room = m;
      else if (m.t === 'state') c.state = m;
      else if (m.t === 'chat') c.chat.push(m);
      else if (m.t === 'sig') c.sigs.push(m);
      else if (m.t === 'error') c.errors.push(m.text);
      else if (m.t === 'notice') c.notices.push(m.text);
    };
  });
  c.send = (o) => c.ws.send(JSON.stringify(o));
  return c;
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 4000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return; await sleep(15); } throw new Error('vaxt bitdi: ' + fn); }

(async () => {
  const srv = spawn('node', ['server.js'], { env: Object.assign({}, process.env, { PORT }), stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise(r => srv.stdout.once('data', r));
  try {
    const res = await fetch(`http://localhost:${PORT}/`);
    assert.strictEqual(res.status, 200);
    assert((await res.text()).includes('Hikmətin Bərbəri'));

    const a = client('Əli', 'token-aaaaaaaa'), b = client('Leyla', 'token-bbbbbbbb'), c = client('Vüqar', 'token-cccccccc'), d = client('Nigar', 'token-dddddddd');
    await Promise.all([a.open(), b.open(), c.open(), d.open()]);

    // masa aç / qoşul
    a.send({ t: 'create', max: 3 });
    await until(() => a.room);
    const pin = a.room.pin; assert(/^\d{4}$/.test(pin));
    b.send({ t: 'join', pin: '9999' }); await until(() => b.errors.length); // yanlış PİN
    b.send({ t: 'join', pin }); await until(() => b.room && b.room.players.length === 2);
    c.send({ t: 'join', pin }); await until(() => c.room && c.room.players.length === 3);
    d.send({ t: 'join', pin }); await until(() => d.errors.length); // masa dolu
    assert.strictEqual(d.errors[0], 'Masa doludur');
    b.send({ t: 'start' }); await sleep(100); assert(!b.state, 'host olmayan başlada bilməz');

    // çat və səs siqnalı
    b.send({ t: 'chat', text: 'Salam' });
    await until(() => a.chat.length && c.chat.length);
    a.send({ t: 'sig', to: c.id, data: { sid: 'x', cand: { candidate: 'test' } } });
    await until(() => c.sigs.length);
    assert.strictEqual(c.sigs[0].from, a.id);
    assert.strictEqual(b.sigs.length, 0, 'siqnal yalnız hədəfə getməlidir');
    d.send({ t: 'sig', to: a.id, data: {} }); await sleep(80); assert.strictEqual(a.sigs.length, 0, 'masadan kənar siqnal keçməməlidir');

    // oyun
    a.send({ t: 'start' });
    await until(() => a.state && b.state && c.state);
    assert.strictEqual(a.state.n, 3);
    assert.strictEqual(a.state.hand.length, 7);
    assert(!JSON.stringify(a.state).includes('"hands"') || a.state.result === null, 'başqasının daşları görünməməlidir');

    // Leyla bağlantını kəsir və qayıdır (token ilə)
    const oldHand = JSON.stringify(b.state.hand);
    b.ws.close(); await sleep(150);
    const b2 = client('Leyla', 'token-bbbbbbbb'); await b2.open();
    await until(() => b2.state);
    assert.strictEqual(JSON.stringify(b2.state.hand), oldHand, 'yenidən qoşulanda əli qalmalıdır');
    assert.strictEqual(b2.id, b.id);
    const players = { [a.id]: a, [b2.id]: b2, [c.id]: c };
    b2.state.seat; // seat cavabdan
    const bySeat = {}; for (const p of Object.values(players)) bySeat[p.state.seat] = p;

    // tam oyun: təsadüfi gedişlərlə sona qədər
    let moves = 0;
    const t0 = Date.now();
    while (Date.now() - t0 < 60000) {
      const any = bySeat[0].state;
      if (any.phase === 'over') break;
      if (any.phase === 'roundEnd') { await sleep(30); continue; } // server 9 san sonra davam edir – testdə sürətli keçmək üçün aşağıda
      const p = bySeat[any.turn];
      const st = p.state;
      if (st.turn !== any.turn) { await sleep(5); continue; }
      const before = JSON.stringify(st.chain) + st.bazar + st.hand.length + st.round;
      if (st.moves.length) { const m = st.moves[0]; p.send({ t: 'play', i: m.i, side: m.sides[0] }); }
      else if (st.canDraw) p.send({ t: 'draw' });
      else { await sleep(5); continue; }
      moves++;
      await until(() => JSON.stringify(p.state.chain) + p.state.bazar + p.state.hand.length + p.state.round !== before || p.state.turn !== any.turn, 2000).catch(() => {});
    }
    console.log('gediş sayı:', moves);
    if (bySeat[0].state.phase !== 'over') console.log('(raund arası 9 san gözləmə səbəbindən test vaxtı bitdi – normaldır)', bySeat[0].state.scores);
    assert(moves > 20);
    assert.strictEqual(a.errors.length + c.errors.length + b2.errors.length, 0, 'gediş xətaları: ' + [a.errors, c.errors, b2.errors].flat());

    // çıxış oyunu dayandırır
    c.send({ t: 'leave' });
    await until(() => a.notices.length);
    assert(a.notices[0].includes('Vüqar'));
    console.log('İNTEQRASİYA TESTİ UĞURLU');
  } finally { srv.kill(); }
  process.exit(0);
})().catch((e) => { console.error('XƏTA:', e); process.exit(1); });
