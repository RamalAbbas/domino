'use strict';
const assert = require('assert');
const { Game, handPoints, allTiles } = require('./game');

// ---- Xal hesabı ----
assert.strictEqual(handPoints([[0, 0]]), 10, 'ağ qoşa tək qalanda 10 xal');
assert.strictEqual(handPoints([[0, 0], [1, 2]]), 3, 'ağ qoşa tək deyilsə 0 xal');
assert.strictEqual(handPoints([[6, 6], [5, 4]]), 21);
assert.strictEqual(handPoints([]), 0);

function check(g) {
  // daşların sayı həmişə 28 olmalıdır
  const all = [];
  g.hands.forEach(h => h.forEach(t => all.push(t)));
  g.bazar.forEach(t => all.push(t));
  g.chain.forEach(c => all.push([Math.min(c.l, c.r), Math.max(c.l, c.r)]));
  const keys = all.map(t => Math.min(t[0], t[1]) + '-' + Math.max(t[0], t[1])).sort();
  assert.strictEqual(keys.length, 28);
  assert.strictEqual(new Set(keys).size, 28, 'təkrarlanan daş var');
  // zəncir bitişikliyi
  for (let i = 1; i < g.chain.length; i++) assert.strictEqual(g.chain[i - 1].r, g.chain[i].l, 'zəncir pozulub');
  if (g.chain.length) {
    assert.strictEqual(g.ends[0], g.chain[0].l);
    assert.strictEqual(g.ends[1], g.chain[g.chain.length - 1].r);
  }
}

function seeded(seed) { let s = seed; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; }

let games = 0, rounds = 0, dominoEnds = 0, blockEnds = 0, ties = 0;
for (const n of [2, 3, 4]) {
  for (let seed = 1; seed <= 400; seed++) {
    const rnd = seeded(seed * 7 + n);
    const g = new Game(n, { rnd });
    let steps = 0;
    while (g.phase !== 'over') {
      assert(++steps < 20000, 'oyun sonsuz getdi');
      if (g.phase === 'roundEnd') {
        rounds++;
        const r = g.result;
        if (r.kind === 'domino') dominoEnds++; else { blockEnds++; if (r.winUnit == null) ties++; }
        // xal düzgün hesablanıb?
        if (r.winUnit != null) {
          let expect = 0;
          for (let s = 0; s < n; s++) if (g.unitOf(s) !== r.winUnit) expect += handPoints(g.hands[s]);
          assert.strictEqual(r.points, expect);
        }
        g.nextRound();
        continue;
      }
      check(g);
      const seat = g.turn;
      const mv = g.moves(seat);
      if (mv.length) {
        const m = mv[Math.floor(rnd() * mv.length)];
        const side = m.sides[Math.floor(rnd() * m.sides.length)];
        assert(!g.play(seat, m.i, side).error);
      } else {
        assert(g.canDraw(seat), 'nə gediş var, nə bazar');
        assert(!g.draw(seat).error);
      }
    }
    games++;
    assert(Math.max(...g.scores) >= 101);
    assert.strictEqual(g.scores[g.winnerUnit], Math.max(...g.scores));
  }
}
console.log(`OK: ${games} oyun, ${rounds} raund (domino: ${dominoEnds}, blok: ${blockEnds}, bərabər: ${ties})`);

// ---- Səhv gedişlər rədd edilməlidir ----
const g = new Game(4, { rnd: seeded(5) });
const other = (g.turn + 1) % 4;
assert(g.play(other, 0, 'r').error, 'növbəsi olmayan oynaya bilməz');
assert(g.draw(g.turn).error, '4 nəfərdə bazar yoxdur');
console.log('OK: qayda yoxlamaları');
