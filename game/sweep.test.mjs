// Cleaning chosen rooms by driving: the algorithm in the pretend flat with a clock
// of its own. Through the app: scout.test.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Atlas } from './atlas.mjs';
import { CELL, FLAT, H, open, START, W } from './fake-robot.mjs';
import { FLOOR } from './map.mjs';
import { OUT, Sweeper } from './sweep.mjs';
import { drive, inARow, sameWay } from './trial.mjs';

const DOCK = { x: -200, y: 0, heading: 0 };
const cellAt = (x, y) => { const c = Math.floor((x + START.x) / CELL), r = Math.floor((y + START.y) / CELL); return c >= 0 && r >= 0 && c < W && r < H ? r * W + c : -1; };
const placeOf = (i) => [((i % W) + 0.5) * CELL - START.x, (Math.floor(i / W) + 0.5) * CELL - START.y];
const free = (x, y) => open(x + START.x, y + START.y);

// A map of the flat, a little off as it always is: some cm, and a degree or so.
const SHIFT = { x: 35, y: -30, turn: 0.8 };
const shifted = (x, y) => { const a = (SHIFT.turn * Math.PI) / 180; return cellAt(x * Math.cos(a) - y * Math.sin(a) + SHIFT.x, x * Math.sin(a) + y * Math.cos(a) + SHIFT.y); };
function sweeper(rooms, { repeats = 1, floor = (i) => FLAT[i] > 0, out = () => false } = {}) {
  const s = new Sweeper({ dock: DOCK, jobs: rooms.map((n) => ({ name: `Room ${n}`, repeats })) });
  const lay = (e) => e.expects((x, y) => { const i = shifted(x, y); return i < 0 || !floor(i) ? 0 : out(i) ? OUT : 1; }, (x, y) => rooms.indexOf(FLAT[shifted(x, y)]) + 1);
  lay(s);
  return { s, lay };
}
// How much of a room its brush went over, of what it can get to; and the cells
// that its middle was on.
function cleaned(way, room) {
  const been = new Uint8Array(W * H), on = new Uint8Array(W * H);
  for (const [x, y] of way) {
    on[cellAt(x, y)] = 1;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (Math.hypot(dx, dy) * CELL <= 100) been[cellAt(x + dx * CELL, y + dy * CELL)] = 1;
  }
  let all = 0, got = 0;
  FLAT.forEach((n, i) => { if (n === room && free(...placeOf(i))) { all++; got += been[i]; } });
  return { share: got / all, on };
}

test('cleans a room by the app\'s map, in lanes', async (t) => {
  for (const [room, seed] of [[5, 1], [3, 2], [4, 3]]) {
    await t.test(`room ${room}`, () => {
      const { s } = sweeper([room]), { way, hits, minutes, done } = drive(s, 35, seed);
      assert.ok(done && !s.caught, `over after ${minutes.toFixed(0)} minutes`);
      const { share } = cleaned(way, room);
      assert.ok(share > 0.78, `${Math.round(share * 100)} % of room ${room}`);
      assert.deepEqual(s.missed(), []);
      assert.ok(s.area() > 1.5);
      // In long lanes, and gently.
      assert.ok(hits.every(({ v }) => v <= 220) && inARow(hits) <= 6, `${inARow(hits)} times in a row`);
      assert.ok(hits.length < 7 * minutes, `${hits.length} hits in ${minutes.toFixed(0)} minutes`);

      // And back to the front of its dock.
      s.returnTo(500, 0, minutes * 60000);
      assert.ok(s.homeward(s.track.now(minutes * 60000)), 'it knows the way home');
    });
  }
});

test('goes to the rooms in the order they were chosen, and says which it did not get to', () => {
  // The bathroom door is shut, and the map does not know.
  const shut = (x, y) => free(x, y) && !(y + START.y > 3830 && FLAT[cellAt(x, y)] === 5);
  const { s } = sweeper([5, 4]), { way, done } = drive(s, 35, 1, { free: shut });
  assert.ok(done);
  assert.deepEqual(s.missed(), [0]);
  assert.ok(cleaned(way, 4).share > 0.75);
  assert.ok(s.touches < 12, `it tries a shut door, but not on and on: ${s.touches}`);
});

test('keeps out of where it must not go, and leaves that on the map as it was', () => {
  // A box in the middle of the bedroom's free half.
  const box = (i) => { const [x, y] = placeOf(i); return x > 300 && x < 800 && y > 1600 && y < 2300; };
  const { s, lay } = sweeper([4], { out: box });
  const { way, done } = drive(s, 30, 2);
  assert.ok(done);
  const { on } = cleaned(way, 4), inside = [...on].filter((v, i) => v && box(i)).length;
  assert.equal(inside, 0, 'never in there');
  const scan = s.drawn(DOCK), c = Math.floor((550 - scan.left) / CELL), r = Math.floor((1950 - scan.top) / CELL);
  assert.equal(scan.grid[r * scan.w + c], FLOOR, 'not a hole in the map');
  lay(s);
  assert.deepEqual(s.drawn(DOCK), scan, 'also when it is laid anew');
});

test('a room that is shorter than on the map: it finds the end, and the map learns it', () => {
  // The bathroom is 1.5 m deep up to the bath: a wall 50 cm before that.
  const end = (x, y) => free(x, y) && y + START.y < 5100 - 170;
  const { s } = sweeper([5]), { way, done } = drive(s, 30, 2, { free: end });
  assert.ok(done && cleaned(way, 5).share > 0.4);
  const scan = s.drawn(DOCK), at = (x, y) => { const c = Math.floor((x - START.x - scan.left) / CELL), r = Math.floor((y - START.y - scan.top) / CELL); return r < scan.h && c < scan.w ? scan.grid[r * scan.w + c] : 0; };
  let behind = 0, before = 0;
  for (let x = 3700; x < 5200; x += CELL) { for (let y = 5200; y < 5600; y += CELL) behind += at(x, y) === FLOOR ? 1 : 0; for (let y = 4400; y < 4800; y += CELL) before += at(x, y) === FLOOR ? 1 : 0; }
  assert.ok(behind < 25 && before > 200, `${behind} cells behind the wall, ${before} before it`);

  // Three rooms are on the map: this cleaning only speaks of its own.
  const atlas = new Atlas(fs.mkdtempSync(path.join(os.tmpdir(), 'rover-test-')));
  const map = atlas.create({ cell: CELL, left: -START.x, top: -START.y, w: W, h: H, grid: Buffer.from(FLAT.map((v) => (v ? FLOOR : 0))), dock: DOCK }, { labels: FLAT });
  const size = (m, n) => m.rooms.find((r) => r.id === n)?.area;
  const learned = atlas.learn(map.id, scan, false, { areas: [[3500 - START.x, 4000 - START.y, 5400 - START.x, 5600 - START.y]] });
  assert.ok(size(learned, 5) < size(map, 5) - 0.5, `${size(map, 5)} m² before, ${size(learned, 5)} after`);
  for (const n of [1, 2, 3, 4, 6]) assert.ok(Math.abs(size(learned, n) - size(map, n)) < 0.15, `room ${n}: ${size(map, n)} and ${size(learned, n)}`);
});

test('the map does not shrink, however often it cleans by it', () => {
  const atlas = new Atlas(fs.mkdtempSync(path.join(os.tmpdir(), 'rover-test-')));
  let map = atlas.create({ cell: CELL, left: -START.x, top: -START.y, w: W, h: H, grid: Buffer.from(FLAT.map((v) => (v ? FLOOR : 0))), dock: DOCK }, { labels: FLAT });
  const before = map.rooms.map((r) => r.area);
  for (let n = 1; n <= 4; n++) {
    const s = new Sweeper({ dock: DOCK, jobs: [{ name: 'Bathroom' }] }), grid = Buffer.from(map.grid, 'base64'), labels = Buffer.from(map.labels, 'base64');
    const on = (cells) => (x, y) => { const c = Math.floor((x - map.left) / CELL), r = Math.floor((y - map.top) / CELL); return c >= 0 && r >= 0 && c < map.w && r < map.h ? cells[r * map.w + c] : 0; };
    s.expects(on(grid.map((v) => (v === FLOOR ? 1 : 0))), on(labels.map((v) => (v === 5 ? 1 : 0))));
    drive(s, 20, n);
    map = atlas.learn(map.id, s.drawn(DOCK), false, { areas: [[3500 - START.x, 4100 - START.y, 5400 - START.x, 5600 - START.y]] });
  }
  map.rooms.forEach((r, i) => assert.ok(Math.abs(r.area - before[i]) < 0.25, `${before[i]} m² before, ${r.area} after`));
});

test('goes on from what was kept, and does a room as often as it is set', () => {
  const { s, lay } = sweeper([5], { repeats: 2 }), { minutes, done } = drive(s, 40, 1);
  const once = drive(sweeper([5]).s, 40, 1);
  assert.ok(done && minutes > 1.4 * once.minutes, `${once.minutes.toFixed(1)} minutes once, ${minutes.toFixed(1)} twice`);
  assert.equal(s.times[0], 2);
  const again = Sweeper.from(JSON.parse(JSON.stringify(s.save())));
  lay(again);
  assert.deepEqual([again.area(), again.times, again.swept], [s.area(), s.times, s.swept]);
});

// Seen in the first real cleaning: on open floor it took late answers and words
// of its place for touches, and drew walls that were not there.
test('takes nothing for a wall where there is none', () => {
  let felt = 0;
  for (const old of [2, 6]) for (let seed = 1; seed <= 5; seed++) {
    const { s } = sweeper([2]), { done } = drive(s, 30, seed, { old, free: () => true });
    assert.ok(done, `seed ${seed} ends`);
    felt += s.touches + s.trouble.length;
  }
  assert.ok(felt <= 5, `${felt} touches in ten cleanings with nothing in the way`);
});

test('a touch at the end of a lane is drawn where the lane went, though it has turned since', () => {
  const { s } = sweeper([2]);
  s.ended = { kind: 'lane', aim: 0, cell: 0, dir: 0, until: 900 };
  s.plan = { kind: 'go', from: 900, way: [{ x: 0, y: 1000 }] };
  s.stopped({ x: 1000, y: 0, heading: 90 }, 1000, s.ended);
  assert.deepEqual(s.log.at(-1), [1000, 0, 0]);
});

test('does not push against the same thing in the same way again and again', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const { s } = sweeper([1 + (seed % 3)]), { hits } = drive(s, 30, seed);
    assert.ok(sameWay(hits) <= 2, `seed ${seed}: ${sameWay(hits)} times`);
  }
});

test('two touches on the frame of a door do not shut a room off for good', () => {
  const { s } = sweeper([2]), { way, done } = drive(s, 30, 2);
  assert.ok(done && cleaned(way, 2).share > 0.7, `${cleaned(way, 2).share.toFixed(2)} of the room`);
});

test('wedged from behind, it leaves the way it came', () => {
  const { s } = sweeper([2]);
  for (let x = 0; x < 1000; x += 100) s.passed({ x, y: 0 }, { x: x + 100, y: 0 });
  const back = { kind: 'back', from: 0, until: 900, way: 110 };
  s.plan = back;
  s.backed({ x: 1000, y: 0, heading: 90 }, { x: 1000, y: 0, heading: 90 }, 1000, -110);
  assert.equal(s.plan, back, 'a word can be late: the next one counts');
  s.backed({ x: 1000, y: 0, heading: 90 }, { x: 1000, y: 0, heading: 90 }, 3000, 0);
  assert.equal(s.plan.retreat, true);
  assert.ok(Math.abs(s.plan.way[0].x - 700) < 60 && s.plan.way[0].y === 0, JSON.stringify(s.plan.way));
});
