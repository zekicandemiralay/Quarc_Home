// Mapping by driving: the algorithm in the pretend flat with a clock of its own.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Explorer } from './explore.mjs';
import { CELL, FLAT, ROOMS, START, W } from './fake-robot.mjs';
import { FLOOR } from './map.mjs';
import { drive, inARow } from './trial.mjs';

test('finds its way through a home by driving, and back', async (t) => {
  const all4 = [];  // one drive can have bad luck with a door: on average it counts
  for (const seed of [1, 2, 3, 4]) {
    await t.test(`drive ${seed}`, { concurrency: true }, () => {
      const e = new Explorer({ dock: { x: -200, y: 0, heading: 0 } });
      const { hits } = drive(e, 35, seed);
      const scan = e.scan();
      // What it found of each room, and what it took for floor that is none.
      const found = ROOMS.map(() => 0), all = ROOMS.map(() => 0);
      let wrong = 0;
      FLAT.forEach((room, i) => {
        const x = ((i % W) + 0.5) * CELL - START.x, y = (Math.floor(i / W) + 0.5) * CELL - START.y;
        const c = Math.floor((x - scan.left) / CELL), r = Math.floor((y - scan.top) / CELL);
        const floor = c >= 0 && r >= 0 && c < scan.w && r < scan.h && scan.grid[r * scan.w + c] === FLOOR;
        if (room) { all[room - 1]++; if (floor) found[room - 1]++; } else if (floor) wrong++;
      });
      const shares = found.map((n, i) => Math.round((100 * n) / all[i]));
      const share = found.reduce((a, b) => a + b) / all.reduce((a, b) => a + b);
      all4.push(share);
      assert.ok(share > 0.35, `${Math.round(share * 100)} % of the floor: ${shares}`);
      assert.ok(shares.filter((n) => n > 40).length >= 2, `the rooms: ${shares}`);
      assert.ok(wrong * CELL * CELL < 1.5e6, `${wrong} cells of floor that is none`);

      // Gently: slow, and never on and on against the same thing.
      assert.ok(hits.every(({ v }) => v <= 220), 'not fast');
      assert.ok(inARow(hits) <= 5, `${inARow(hits)} times in a row`);
      assert.ok(hits.length < 2.6 * e.touches, `${hits.length} hits for ${e.touches} touches`);

      // The same again from what was kept, and home from there.
      const again = Explorer.from(JSON.parse(JSON.stringify(e.save())));
      assert.deepEqual(again.scan(), scan);
      const near = again.room();
      assert.ok(near.some(Boolean));
    });
  }
  const mean = all4.reduce((a, b) => a + b) / all4.length;
  assert.ok(mean > 0.5, `${all4.map((n) => n.toFixed(2))}`);
});

test('does not pull on and on when something holds it', () => {
  for (const seed of [1, 2, 3, 4]) {
    const held = new Explorer({ dock: { x: -200, y: 0, heading: 0 } }), from = (2 + seed / 3) * 60000;
    const { minutes } = drive(held, 10, seed, { caught: (t) => t > from });
    assert.ok(held.caught, 'it noticed');
    const took = minutes * 60 - from / 1000, tries = held.track.told.filter((o, i, all) => o.t > from && o.v < 0 && !(all[i - 1]?.v < 0)).length;
    assert.ok(took < 75 && tries <= 5, `after ${took.toFixed(0)} s and ${tries} tries`);
    held.rest();
    assert.ok(!held.caught, 'free again, as far as it knows');
    // For a moment only: that is no reason to call somebody.
    const moment = new Explorer({ dock: { x: -200, y: 0, heading: 0 } });
    drive(moment, 6, seed, { caught: (t) => t > from && t < from + 6000 });
    assert.ok(!moment.caught);
  }
});

test('an older map shows the ways, and a wrong one does no harm', () => {
  const share = (e) => {
    const scan = e.scan();
    let found = 0, all = 0;
    FLAT.forEach((room, i) => {
      if (!room) return;
      const c = Math.floor((((i % W) + 0.5) * CELL - START.x - scan.left) / CELL), r = Math.floor(((Math.floor(i / W) + 0.5) * CELL - START.y - scan.top) / CELL);
      all++;
      if (c >= 0 && r >= 0 && c < scan.w && r < scan.h && scan.grid[r * scan.w + c] === FLOOR) found++;
    });
    return found / all;
  };
  const after = (hint) => [1, 2, 3].map((seed) => {
    const e = new Explorer({ dock: { x: -200, y: 0, heading: 0 }, hint });
    drive(e, 15, seed);
    return share(e);
  }).reduce((a, b) => a + b) / 3;
  const flat = (x, y) => { const c = Math.floor((x + 40 + START.x) / CELL), r = Math.floor((y - 50 + START.y) / CELL); return c >= 0 && r >= 0 && c < W && FLAT[r * W + c] > 0; };
  const without = after(null), right = after(flat), wrong = after((x, y) => (Math.abs(x) + 2 * Math.abs(y)) % 3000 < 1700);
  const said = `without ${without.toFixed(2)}, with ${right.toFixed(2)}, with a wrong one ${wrong.toFixed(2)}`;
  assert.ok(right > without && right > 0.4, said);
  assert.ok(wrong > without - 0.12, said);
});

test('comes back to its dock', () => {
  const e = new Explorer({ dock: { x: -200, y: 0, heading: 0 } });
  const real = e.drive.bind(e);
  e.drive = (t) => { if (t > 6 * 60000 && !e.home) e.returnTo(500, 0, t); return real(t); };
  const { at, minutes } = drive(e, 12);
  assert.ok(minutes < 10, `${minutes} minutes`);
  assert.ok(Math.hypot(at.x - 500, at.y) < 200, `ends at ${Math.round(at.x)},${Math.round(at.y)}`);
});
