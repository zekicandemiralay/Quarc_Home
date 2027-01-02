// Reading maps, separating rooms, the map library, and the other parts that need
// no robot.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Atlas, between, bytes, cleaningPlan, overlay, roomsCovered } from './atlas.mjs';
import { Cloud } from './cloud.mjs';
import { mapFrame } from './fake-robot.mjs';
import { fromHome, homeAddress } from './home.mjs';
import { addUpdate, decode, FLOOR, readMap, readPath, unpack, WALL } from './map.mjs';
import { qr } from './qr.mjs';
import { closeHoles, merge, paint, rectangles, roomIds, separate, split } from './rooms.mjs';
import { nextDue } from './start.mjs';
import { shape, signsOf } from './web/floor.js';
import { cap, language, missing, named, onThisPhone, pct, plural, saidBy, speak, t, Told } from './web/words.js';

const HERE = new URL('./', import.meta.url);

// Two rooms of 3 m by 3 m side by side (cells of 5 cm), a wall between them
// with a gap `gap` cells wide, and walls around.
function twoRooms(gap = 16) {
  const w = 125, h = 62;
  const grid = Buffer.from(Array.from({ length: w * h }, (_, i) => {
    const x = i % w, y = Math.floor(i / w);
    if (!x || !y || x === w - 1 || y === h - 1) return WALL;
    const between = x >= 61 && x <= 63;
    return between && !(y >= 20 && y < 20 + gap) ? WALL : FLOOR;
  }));
  return { grid, w, h, cell: 50, left: 0, top: 0, dock: { x: 200, y: 200, heading: 0 } };
}
const at = (labels, map, x, y) => labels[y * map.w + x];

test('reads a map frame and its path', () => {
  const map = readMap(mapFrame({ robot: { x: 360, y: -18, heading: 0 }, w: 2, h: 2, left: -50, top: -100,
    grid: [0, 1, 2, 5], path: 'S0,0L100,0L0,50S10,10L-5,0' }));
  assert.deepEqual(map.robot, { x: 360, y: -18, heading: 0 });
  assert.equal(map.dock, null);
  assert.equal(map.saved, null);
  assert.deepEqual([...map.grid], [0, 1, 2, 1]);
  assert.deepEqual(map.path, [[[0, 0], [100, 0], [100, 50]], [[10, 10], [5, 10]]]);
  for (const bad of ['', 'not a map at all, and long enough to be one ......', 'x'.repeat(60)]) assert.equal(readMap(bad), null);
  assert.deepEqual(readPath(''), []);
});

test('reads a saved map with its rooms, walls and zones', () => {
  const frame = mapFrame({ robot: null, w: 4, h: 1, left: 0, top: 0, grid: [0x80, 1, 2, 0],
    extra: { seg_inf: { 1: { name: Buffer.from('Küche').toString('base64') } }, vw: { rect: [[0, 0, 100, 200]], line: [[0, 0, 500, 0]] } } });
  const map = decode(unpack(frame), { saved: true });
  assert.deepEqual([...map.grid], [WALL, FLOOR, FLOOR, 0]);
  assert.deepEqual([...map.labels], [0, 1, 2, 0]);
  assert.deepEqual(map.roomNames, { 1: 'Küche' });
  assert.deepEqual(map.noGo, [{ x0: 0, y0: 0, x1: 100, y1: 200 }]);
  assert.equal(map.walls.length, 1);
});

test('opens a map that the account keeps encrypted', () => {
  // As the account does it: AES with a key made from the one in the name.
  const plain = mapFrame({ robot: null, w: 2, h: 2, left: 0, top: 0, grid: [1, 1, 2, 2] });
  const aes = crypto.createHash('sha256').update('the-key').digest('hex').slice(0, 32);
  const c = crypto.createCipheriv('aes-256-cbc', Buffer.from(aes), Buffer.from('8qnS9dqgT3CppGe1'));
  const locked = Buffer.concat([c.update(Buffer.from(plain, 'base64url')), c.final()]).toString('base64url');
  assert.deepEqual([...decode(unpack(locked, 'the-key')).grid], [1, 1, 2, 2]);
  assert.equal(unpack(locked, 'another-key'), null);
});

test('separates rooms at a doorway, not at a wide opening, and always at a door', () => {
  const doorway = twoRooms(16);  // 80 cm
  const labels = separate(doorway);
  assert.deepEqual(roomIds(labels), [1, 2]);
  assert.notEqual(at(labels, doorway, 20, 30), at(labels, doorway, 100, 30));
  assert.ok(doorway.grid.every((v, i) => (v === FLOOR) === (labels[i] > 0)), 'every bit of floor has a room');

  const wide = twoRooms(40);  // 2 m
  assert.deepEqual(roomIds(separate(wide)), [1]);
  assert.deepEqual(roomIds(separate(wide, { doors: [[[62, 19], [62, 61]]] })), [1, 2]);
});

test('is not misled by chair legs and missed spots', () => {
  const map = twoRooms(16);
  // A row of legs across the left room, each a hole of 10 cm, 40 cm apart.
  for (let y = 6; y < 58; y += 8) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) map.grid[(y + dy) * map.w + 30 + dx] = 0;
  assert.equal(closeHoles(map.grid, map.w, map.h, 50)[6 * map.w + 30], 1);
  const labels = separate(map);
  assert.deepEqual(roomIds(labels), [1, 2]);
  assert.equal(at(labels, map, 20, 30), at(labels, map, 40, 30));
  assert.equal(at(labels, map, 30, 6), 0, 'a hole is no floor');
});

test('does not call a speck of floor a room', () => {
  // Floor that touches nothing, as a driven map has it: a speck just outside the
  // right room's wall, one far from both, and a piece as big as a room.
  const two = twoRooms(16), w = two.w + 60;
  const map = { ...two, w, grid: Buffer.alloc(w * two.h) };
  for (let y = 0; y < two.h; y++) two.grid.copy(map.grid, y * w, y * two.w, (y + 1) * two.w);
  const put = (x0, y0, size) => {
    for (let y = y0; y < y0 + size; y++) for (let x = x0; x < x0 + size; x++) map.grid[y * w + x] = FLOOR;
  };
  put(126, 10, 1);
  put(170, 2, 2);
  put(145, 20, 30);  // 1.5 m by 1.5 m
  const labels = separate(map);
  assert.deepEqual(roomIds(labels), [1, 2, 3], 'two rooms and the separate piece');
  assert.equal(at(labels, map, 126, 10), at(labels, map, 100, 30), 'the near speck is the right room’s');
  assert.equal(at(labels, map, 170, 2), 0, 'the far one is nobody’s');
});

// A flat as one cleaning draws it: turned by `turn` degrees and moved, as the
// robot counts from a slightly different place each time. `change` edits cells.
function drawn(flat, { turn = 0, dx = 0, dy = 0, change = () => {} } = {}) {
  const truth = { ...flat, grid: Buffer.from(flat.grid) };
  change((x0, y0, x1, y1, v) => { for (let y = y0; y < y1; y++) truth.grid.fill(v, y * flat.w + x0, y * flat.w + x1); });
  const dock = { x: flat.dock.x + dx, y: flat.dock.y + dy, heading: flat.dock.heading + turn };
  const into = between(flat.dock, dock), back = between(dock, flat.dock);
  const corners = [[0, 0], [flat.w, 0], [0, flat.h], [flat.w, flat.h]].map(([x, y]) => into({ x: x * 50, y: y * 50 }));
  const low = (k) => Math.floor(Math.min(...corners.map((p) => p[k])) / 50) * 50, high = (k) => Math.ceil(Math.max(...corners.map((p) => p[k])) / 50) * 50;
  const left = low('x'), top = low('y'), w = (high('x') - left) / 50, h = (high('y') - top) / 50;
  const grid = Buffer.alloc(w * h);
  for (let i = 0; i < grid.length; i++) {
    const p = back({ x: left + (i % w + 0.5) * 50, y: top + (Math.floor(i / w) + 0.5) * 50 });
    const x = Math.floor(p.x / 50), y = Math.floor(p.y / 50);
    if (x >= 0 && y >= 0 && x < flat.w && y < flat.h) grid[i] = truth.grid[y * flat.w + x];
  }
  return { cell: 50, left, top, w, h, grid, dock };
}

// Two rooms with empty space right of them, where floor can be imagined.
function flatWithSpace() {
  const two = twoRooms(16), w = two.w + 60, grid = Buffer.alloc(w * two.h);
  for (let y = 0; y < two.h; y++) two.grid.copy(grid, y * w, y * two.w, (y + 1) * two.w);
  return { ...two, w, grid };
}
const placeAt = (map, x, y) => {  // what the map has at a cell of the flat
  const [col, row] = [Math.floor((x * 50 + 25 - map.left) / 50), Math.floor((y * 50 + 25 - map.top) / 50)];
  return Buffer.from(map.grid, 'base64')[row * map.w + col];
};

test('makes a map truer with every cleaning', () => {
  const flat = flatWithSpace();
  const atlas = new Atlas(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-')));
  // The first map: a wall through the left room, and a room that does not exist.
  const first = drawn(flat, { change: (put) => { put(30, 5, 32, 55, WALL); put(123, 2, 180, 60, FLOOR); } });
  const { id } = atlas.create(first);
  const line = (x) => ({ x: x * 50, y: 0 });
  atlas.edit(id, 'split', { a: { ...line(122), y: -500 }, b: { ...line(122), y: 4000 } });
  assert.deepEqual([placeAt(atlas.get(id), 30, 30), placeAt(atlas.get(id), 160, 35)], [WALL, FLOOR]);

  const second = atlas.learn(id, drawn(flat, { turn: 3, dx: 90, dy: -60 }));
  assert.equal(placeAt(second, 30, 30), FLOOR, 'driven through: no wall');
  assert.equal(placeAt(second, 160, 35), FLOOR, 'one against one: still there');
  const third = atlas.learn(id, drawn(flat, { turn: -2, dx: -40, dy: 110 }));
  assert.notEqual(placeAt(third, 160, 35), FLOOR, 'two went past it and not in: it is gone');

  // What is left is the flat, to within a cell at its edges.
  let wrong = 0, all = 0;
  for (let y = 2; y < flat.h - 2; y++) for (let x = 2; x < flat.w - 2; x++) {
    const real = flat.grid[y * flat.w + x] === FLOOR;
    const edge = [-2, -1, 0, 1, 2].some((a) => [-2, -1, 0, 1, 2].some((b) => (flat.grid[(y + b) * flat.w + x + a] === FLOOR) !== real));
    if (!edge) { all++; if ((placeAt(third, x, y) === FLOOR) !== real) wrong++; }
  }
  assert.ok(wrong < all * 0.01, `${wrong} of ${all} cells are wrong`);
  assert.deepEqual([third.w < 250, third.layers.length], [true, 3]);
  const undone = atlas.undo(id);
  assert.equal(placeAt(undone, 160, 35), FLOOR, 'undo brings it back');
});

test('learns a room that was shut before, and takes nothing from one not cleaned', () => {
  const flat = flatWithSpace();
  const atlas = new Atlas(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-')));
  const shut = drawn(flat, { change: (put) => put(61, 0, 125, 62, 0) });
  const { id } = atlas.create(shut);
  atlas.edit(id, 'room', { room: 1, name: 'Kitchen' });
  const open = atlas.learn(id, drawn(flat, { turn: 2, dx: 50 }));
  assert.equal(open.rooms.length, 2, 'the new room is one of its own');
  assert.equal(open.rooms.find((r) => r.id === 1).name, 'Kitchen');
  // Only a part of the left room is cleaned, four times: the rest stays.
  const area = drawn(flat, { change: (put) => { put(0, 0, flat.w, 62, 0); put(10, 10, 50, 50, FLOOR); } });
  for (let i = 0; i < 4; i++) atlas.learn(id, area, false);
  assert.equal(atlas.learn(id, area, true).layers.at(-1).whole, false, 'too little of the home to be a whole cleaning');
  const after = atlas.get(id);
  assert.deepEqual([placeAt(after, 55, 30), placeAt(after, 100, 30), after.rooms.length], [FLOOR, FLOOR, 2]);
});

test('corrects a room that is too long with the next cleaning of it', () => {
  const flat = flatWithSpace();
  const long = drawn(flat, { change: (put) => put(123, 20, 150, 45, FLOOR) });  // 1.4 m that do not exist
  const right = drawn(flat, { turn: 2, dx: 60, dy: 40 });
  const atlas = new Atlas(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-')));
  const all = atlas.create(long);
  assert.equal(placeAt(all, 145, 30), FLOOR);
  const then = atlas.learn(all.id, right);
  assert.notEqual(placeAt(then, 130, 30), FLOOR);
  assert.notEqual(placeAt(then, 145, 30), FLOOR, 'also what it did not get to see');
  assert.equal(placeAt(then, 110, 30), FLOOR);
  assert.equal(then.rooms.length, all.rooms.length);

  // Also when only that room was cleaned: but then nothing beside what it was told to clean.
  const one = atlas.create(long);
  const room = drawn(flat, { change: (put) => put(0, 0, 62, 62, 0) });
  const areas = [[62 * 50, 0, 150 * 50, 52 * 50]];  // a strip at the top was left out
  const after = atlas.learn(one.id, { ...room, grid: room.grid.map((v, i) => (Math.floor(i / room.w) * 50 + room.top < 52 * 50 ? v : 0)) }, false, { areas });
  assert.deepEqual([placeAt(after, 145, 30), placeAt(after, 110, 57), placeAt(after, 30, 30)], [0, FLOOR, FLOOR]);

  // Two cleanings found it, one did not: it stays until as many did not.
  const two = atlas.create(long);
  atlas.learn(two.id, long);
  assert.equal(placeAt(atlas.learn(two.id, right), 145, 30), FLOOR);
});

test('never loses a room because only others were cleaned since', () => {
  const flat = flatWithSpace();
  const atlas = new Atlas(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-')));
  const { id, area } = atlas.create(drawn(flat));
  const one = drawn(flat, { change: (put) => put(61, 0, flat.w, 62, 0) });
  for (let i = 0; i < 20; i++) atlas.learn(id, one, false, { areas: [[0, 0, 3000, 3100]] });
  const map = atlas.get(id);
  assert.equal(map.rooms.length, 2);
  assert.ok(Math.abs(map.area - area) < area * 0.03, `${area} m² before, ${map.area} after`);
  assert.equal(map.layers.length, 8);
  // Nor one with a name, when its door was shut for many whole cleanings.
  const other = map.rooms.find((r) => r.at.x > 3000).id;
  atlas.edit(id, 'room', { room: other, name: 'Bedroom' });
  const shut = drawn(flat, { change: (put) => put(61, 0, flat.w, 62, 0) });
  for (let i = 0; i < 4; i++) atlas.learn(id, shut);
  assert.ok(atlas.get(id).rooms.some((r) => r.name === 'Bedroom' && r.area > 5));
});

test('leaves out what the robot drew after it lost its place', () => {
  const flat = flatWithSpace();
  const atlas = new Atlas(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-')));
  const { id, area } = atlas.create(drawn(flat));
  // Lanes over both rooms, and then the same again, shifted: through the walls.
  const lanes = (dx, dy, x0, x1) => Array.from({ length: 18 }, (_, i) => [[x0, 150 * i + 250], [x1, 150 * i + 250]].map(([x, y]) => [x + dx, y + dy])).map((l, i) => (i % 2 ? l.reverse() : l)).flat();
  const good = [...lanes(0, 0, 300, 2700), [3000, 1550], ...lanes(0, 0, 3400, 5900)];
  const path_ = [good, lanes(2600, -1200, 3400, 5900)];
  const scan = { cell: 50, left: -1000, top: -2000, w: 240, h: 130, dock: atlas.get(id).dock, grid: Buffer.alloc(240 * 130) };
  for (const line of path_) for (let n = 1; n < line.length; n++) {
    const [a, b] = [line[n - 1], line[n]], steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 50);
    for (let s = 0; s <= steps; s++) for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) {
      const c = Math.floor((a[0] + ((b[0] - a[0]) * s) / steps + 1000) / 50) + x, r = Math.floor((a[1] + ((b[1] - a[1]) * s) / steps + 2000) / 50) + y;
      scan.grid[r * 240 + c] = FLOOR;
    }
  }
  const fooled = atlas.learn(id, scan, false);
  assert.ok(fooled.area > area + 3, 'without its way the false floor is taken for real');
  assert.equal(atlas.undo(id).area, area);
  const map = atlas.learn(id, scan, false, { path: path_ });
  assert.equal(map.lost, true);
  assert.ok(map.area < area + 0.6, `${area} m² before, ${map.area} after`);
  assert.equal(atlas.learn(id, scan, false, { path: [good] }).lost, false);
});

test('leaves the map alone when a cleaning does not fit it', () => {
  const flat = flatWithSpace();
  const atlas = new Atlas(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-')));
  const { id } = atlas.create(drawn(flat));
  const before = JSON.stringify(atlas.get(id));
  const away = drawn(flat);
  away.dock = { ...away.dock, x: away.dock.x + 7000 };  // somewhere else altogether
  assert.equal(atlas.learn(id, away), false);
  assert.equal(atlas.learn(id, { ...drawn(flat), dock: null }), false);
  assert.equal(JSON.stringify(atlas.get(id)), before);
});

test('finds more or fewer rooms when asked, and keeps their names', () => {
  const atlas = new Atlas(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-')));
  const map = atlas.create(twoRooms(24));  // an opening of 1.2 m
  assert.equal(map.rooms.length, 1);
  atlas.edit(map.id, 'room', { room: 1, name: 'Hall', suction: 3, floor: 'tile' });
  assert.equal(atlas.edit(map.id, 'auto', { want: 'more' }).rooms.length, 2);
  assert.throws(() => atlas.edit(map.id, 'auto', { want: 'more' }), /use Cut/);
  const [left] = atlas.edit(map.id, 'room', { room: 1, name: 'Kitchen', floor: 'stone' }).rooms;
  const again = atlas.edit(map.id, 'auto', {}).rooms;  // the same width: the same rooms
  assert.deepEqual([again.length, again[0].name, again[0].floor, again[0].suction], [2, 'Kitchen', 'stone', left.suction]);
  assert.equal(atlas.edit(map.id, 'auto', { want: 'fewer' }).rooms.length, 1);
  assert.throws(() => atlas.edit(map.id, 'auto', { want: 'fewer' }), /use Join/);
  assert.equal(atlas.edit(map.id, 'room', { room: 1, floor: 'lava' }).rooms[0].floor === 'lava', false);
});

test('draws walls around the floor and puts a name where it fits', () => {
  const plain = twoRooms(16), map = { ...plain, labels: separate(plain), rooms: [{ id: 1, at: { x: 1550, y: 1550 } }, { id: 2, at: { x: 4650, y: 1550 } }] };
  const { walls } = shape(map);
  assert.ok(walls.length >= 1 && walls.flat().every(([x, y]) => x >= -200 && y >= -200 && x <= 6450 && y <= 3300));
  // A room in the shape of an L, its middle outside of its floor.
  const labels = Buffer.alloc(plain.w * plain.h);
  for (let y = 2; y < 60; y++) for (let x = 2; x < 60; x++) if (x < 14 || y < 14) labels[y * plain.w + x] = 1;
  const { x, y } = signsOf({ ...map, labels, rooms: [{ id: 1, at: { x: 1000, y: 1000 } }] }).get(1);
  assert.ok(y < 700 && y > 100, `in the long leg: ${x}, ${y}`);
});

test('knows which rooms a run has cleaned', () => {
  const atlas = new Atlas(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-')));
  const map = atlas.create(twoRooms());
  const left = map.rooms.find((r) => r.at.x < 3000).id;
  const lines = [[]];
  for (let y = 200, k = 0; y < 3000; y += 300, k++) lines[0].push(...(k % 2 ? [[2800, y], [200, y]] : [[200, y], [2800, y]]));
  assert.deepEqual(roomsCovered(map, lines), [left]);
  atlas.cleaned(map.id, [left], 123);
  assert.equal(atlas.get(map.id).rooms.find((r) => r.id === left).cleaned, 123);
  assert.equal(atlas.versions(map.id).length, 0, 'not a change to go back to');
});

test('takes the last change back', () => {
  const atlas = new Atlas(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-')));
  const map = atlas.create(twoRooms());
  assert.throws(() => atlas.undo(map.id), /nothing to undo/);
  atlas.edit(map.id, 'merge', { rooms: [1, 2] });
  atlas.edit(map.id, 'rename', { name: 'Flat' });
  assert.equal(atlas.undo(map.id).name, map.name);
  assert.equal(atlas.get(map.id).rooms.length, 1);
  assert.equal(atlas.undo(map.id).rooms.length, 2);
  assert.throws(() => atlas.undo(map.id), /nothing to undo/);
});

test('keeps a version of every change, also while the clock stands still or goes back', (t) => {
  const atlas = new Atlas(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-')));
  const map = atlas.create(twoRooms()), names = ['A', 'B', 'C', 'D', 'E'];
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  for (const name of names) { atlas.edit(map.id, 'rename', { name }); if (name === 'C') now -= 3600000; }
  assert.equal(atlas.versions(map.id).length, names.length);
  for (const name of ['D', 'C', 'B', 'A', map.name]) assert.equal(atlas.undo(map.id).name, name);
});

test('leaves no chosen room out of the plan, however many there are', () => {
  const w = 198, h = 40;  // nine rooms in a row, each with a bite out of it
  const grid = Buffer.from(Array.from({ length: w * h }, (_, i) => (i % 22 < 20 && Math.floor(i / w) > 0 && !(i % w % 22 < 8 && Math.floor(i / w) < 12) ? FLOOR : WALL)));
  const labels = Buffer.from(grid.map((v, i) => (v === FLOOR ? Math.floor((i % w) / 22) + 1 : 0)));
  const map = new Atlas(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-'))).create({ grid, w, h, cell: 50, left: 0, top: 0, dock: null }, { labels });
  const plan = cleaningPlan(map, map.rooms.map((r) => r.id));
  assert.ok(plan.length >= 9 && plan.every((p) => p.areas.length), 'each has its share');
  assert.ok(plan.flatMap((p) => p.areas).length <= 20);
});

test('splits, merges and paints rooms by hand', () => {
  const map = twoRooms(40);
  const one = separate(map);
  const cut = split(one, map.grid, map.w, map.h, 1, [62, 20], [62, 60]);
  assert.deepEqual(roomIds(cut.labels), [1, 2]);
  assert.equal(split(one, map.grid, map.w, map.h, 1, [10, 10], [20, 10]), null, 'a line that cuts nothing off');
  assert.deepEqual(roomIds(merge(cut.labels, 1, 2)), [1]);
  const painted = paint(one, map.grid, map.w, map.h, 0, [[10, 10]], 4);
  assert.equal(painted.id, 2);
  assert.equal(at(painted.labels, map, 10, 10), 2);
  assert.equal(at(painted.labels, map, 30, 10), 1);
});

test('covers a shape with rectangles', () => {
  const w = 30, h = 30;
  const mask = Uint8Array.from({ length: w * h }, (_, i) => ((i % w) < 10 || Math.floor(i / w) < 10 ? 1 : 0));  // an L
  const got = rectangles(mask, w, h);
  assert.equal(got.length, 2);
  assert.equal(got.reduce((n, [x0, y0, x1, y1]) => n + (x1 - x0) * (y1 - y0), 0), mask.filter(Boolean).length);
});

test('keeps maps, every version of them, and nothing is deleted for good', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-'));
  const atlas = new Atlas(dir);
  const map = atlas.create(twoRooms(), { name: 'Home' });
  assert.equal(map.rooms.length, 2);
  assert.equal(atlas.active, map.id);
  assert.ok(map.area > 17 && map.area < 19, `${map.area} m²`);

  const named = atlas.edit(map.id, 'room', { room: 1, name: 'Kitchen', type: 'kitchen', suction: 9, repeats: 2 });
  assert.deepEqual([named.rooms[0].name, named.rooms[0].type, named.rooms[0].suction, named.rooms[0].repeats], ['Kitchen', 'kitchen', 3, 2]);
  assert.equal(atlas.edit(map.id, 'merge', { rooms: [1, 2] }).rooms.length, 1);
  assert.equal(atlas.edit(map.id, 'split', { a: { x: 3100, y: 0 }, b: { x: 3100, y: 3100 } }).rooms.length, 2);
  assert.equal(atlas.edit(map.id, 'auto').rooms.length, 2);
  assert.throws(() => atlas.edit(map.id, 'split', { a: { x: 100, y: 100 }, b: { x: 500, y: 100 } }), /does not cut/);
  assert.throws(() => atlas.edit(map.id, 'wall', { a: { x: 0, y: 0 }, b: { x: 10, y: 0 } }), /too short/);
  assert.throws(() => atlas.edit(map.id, 'room', { room: 77 }), /no such room/);
  assert.throws(() => atlas.get('../../x'), /no such map/);

  const couch = atlas.edit(map.id, 'furniture', { type: 'sofa', at: { x: 1000, y: 1000 } }).furniture[0];
  const moved = atlas.edit(map.id, 'change', { item: couch.id, at: { x: 1500, y: 900 }, angle: 450 }).furniture[0];
  assert.deepEqual([moved.x, moved.y, moved.angle, moved.w], [1500, 900, 90, 1900]);
  assert.equal(atlas.edit(map.id, 'erase', { item: couch.id }).furniture.length, 0);

  // Back to how it was before that.
  const versions = atlas.versions(map.id);
  assert.ok(versions.length >= 7);
  assert.equal(atlas.restore(map.id, versions[0].stamp).furniture.length, 1);

  const copy = atlas.duplicate(map.id);
  assert.equal(atlas.list().length, 2);
  atlas.remove(copy.id);
  assert.equal(atlas.list().length, 1);
  assert.equal(fs.readdirSync(path.join(dir, 'bin')).length, 1);

  const imported = atlas.import(JSON.parse(JSON.stringify(atlas.get(map.id))));
  assert.notEqual(imported.id, map.id);
  assert.equal(imported.rooms[0].name, atlas.get(map.id).rooms[0].name);
  assert.throws(() => atlas.import({ grid: 'AAAA', w: 100, h: 100, cell: 50 }), /not a map/);
});

test('plans a room without its no-go areas, and leaves out what is behind a closed door', () => {
  const atlas = new Atlas(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-')));
  const map = atlas.create(twoRooms());
  const right = map.rooms.find((r) => r.at.x > 3200).id;
  const inRight = (plan) => plan[0].areas.every(([x0, , x1]) => x0 >= 3050 && x1 <= 6250);
  const free = cleaningPlan(map, [right]);
  assert.ok(free[0].areas.length && inRight(free));

  const kept = atlas.edit(map.id, 'noGo', { a: { x: 3000, y: 0 }, b: { x: 6300, y: 1500 } });
  assert.ok(cleaningPlan(kept, [right])[0].areas.every(([, y0]) => y0 >= 1500));

  const door = atlas.edit(map.id, 'door', { a: { x: 3125, y: 900 }, b: { x: 3125, y: 1900 } }).doors[0];
  assert.ok(!cleaningPlan(atlas.get(map.id), [right])[0].closed, 'open');
  const shut = atlas.edit(map.id, 'toggleDoor', { item: door.id });
  assert.ok(cleaningPlan(shut, [right])[0].closed);
  assert.ok(!cleaningPlan(shut, [3 - right])[0].closed, 'the room with the dock');
});

test('lays a new scan over a map, wherever the robot counts from this time', () => {
  const base = twoRooms();
  // The same home, scanned with everything turned a quarter around the dock.
  const scan = { cell: 50, w: 62, h: 125, left: 200 + 200 - 62 * 50, top: 200 - 200, dock: { x: 200, y: 200, heading: 90 } };
  scan.grid = Buffer.alloc(scan.w * scan.h);
  for (let y = 0; y < base.h; y++) for (let x = 0; x < base.w; x++) scan.grid[x * 62 + (61 - y)] = base.grid[y * base.w + x];
  const laid = overlay(base, scan);
  assert.deepEqual([laid.left, laid.top, laid.w, laid.h], [0, 0, base.w, base.h]);
  const same = laid.grid.filter((v, i) => v === base.grid[i]).length / base.grid.length;
  assert.ok(same > 0.99, `${same}`);
  assert.equal(bytes('').length, 0);
});

test('lets only this computer and the home network in', () => {
  const net = { wifi: [{ family: 'IPv4', internal: false, address: '192.168.7.10', netmask: '255.255.255.0' }],
    vpn: [{ family: 'IPv4', internal: false, address: '100.64.1.2', netmask: '255.192.0.0' }] };
  for (const ok of ['127.0.0.1', '::1', '::ffff:192.168.7.55', '192.168.7.20']) assert.ok(fromHome(ok, net), ok);
  for (const no of ['192.168.8.5', '8.8.8.8', '100.64.9.9', '10.0.0.4', 'fe80::1', undefined]) assert.ok(!fromHome(no, net), String(no));
  assert.equal(homeAddress('192.168.7.20', net), '192.168.7.10');
});

test('makes the QR code for an address', () => {
  const rows = qr('http://192.168.0.5:4120/?key=abcdefghijkl');
  assert.equal(rows.length, 29);  // 44 bytes: version 3
  for (const row of rows) assert.match(row, /^[01]{29}$/);
  // The corner mark a scanner looks for.
  assert.deepEqual(rows.slice(0, 4).map((r) => r.slice(0, 7)), ['1111111', '1000001', '1011101', '1011101']);
  // This very code was read back with zxing: any change to it must be checked again.
  assert.equal(crypto.createHash('sha256').update(rows.join('')).digest('hex').slice(0, 16), 'aa031d9ac2c5eb13');
  assert.throws(() => qr('x'.repeat(107)), /too long/);
});

test('knows when the next set time comes, for a phone to wake up for', () => {
  const at = (day, hour, minute = 0) => new Date(2027, 0, day, hour, minute);  // 4 January 2027 is a Monday
  const plan = (time, days, more) => ({ time, days, on: true, ...more });
  const next = (list, now) => nextDue(list, now) && new Date(nextDue(list, now));
  assert.deepEqual(next([plan('09:30', [1])], at(4, 8)), at(4, 9, 30));
  assert.deepEqual(next([plan('09:30', [1])], at(4, 9, 30)), at(11, 9, 30));  // now: done with
  assert.deepEqual(next([plan('09:30', [1, 3])], at(4, 10)), at(6, 9, 30));
  assert.deepEqual(next([plan('09:30', [1], { last: at(4, 0).toDateString() })], at(4, 8)), at(11, 9, 30));
  assert.deepEqual(next([plan('18:00', [1]), plan('07:00', [2]), plan('12:00', [1], { on: false })], at(4, 8)), at(4, 18));
  for (const none of [[], [plan('09:30', [])], [plan('09:30', [1], { on: false })]]) assert.equal(nextDue(none, at(4, 8)), null);
});

test('on the phone that runs the app by itself, nothing speaks of a computer', () => {
  const toChangeOver = ['Connect to another computer', 'Change how the app connects', 'A computer, or another account'];
  onThisPhone();
  try {
    for (const file of ['web/app.js', 'robot.mjs', 'atlas.mjs', 'miio.mjs', 'cloud.mjs', 'rooms.mjs']) {
      for (const [, quote, text] of fs.readFileSync(new URL(file, HERE), 'utf8').matchAll(SAID)) {
        const key = text.replace(/\\(.)/g, '$1');
        if (toChangeOver.includes(key)) continue;
        speak('en');
        assert.doesNotMatch(t(key), /computer/i, `${file}: ${quote}${key}${quote}`);
        speak('tr');
        assert.doesNotMatch(t(key), /bilgisayar/i, `${file}: ${quote}${key}${quote}`);
      }
    }
  } finally {
    onThisPhone(false);
    speak('tr');
  }
});

// ── Turkish ──────────────────────────────────────────────────────────────
// Every text the code says, as written in it: after t(, w(, said( and Told(, and
// what index.html marks for translating.
const SAID = /\b(?:t|w|said|Told|twice|both)\((['"])((?:\\.|(?!\1).)*)\1/g;
function texts() {
  const files = [...fs.readdirSync(HERE).filter((f) => f.endsWith('.mjs') && !/test|fake/.test(f)).map((f) => new URL(f, HERE)),
    ...fs.readdirSync(new URL('web/', HERE)).filter((f) => f.endsWith('.js')).map((f) => new URL(`web/${f}`, HERE)), new URL('../vacuum-setup.mjs', HERE)];
  const out = new Set();
  for (const file of files) {
    const code = fs.readFileSync(file, 'utf8');
    for (const [, , text] of code.matchAll(SAID)) out.add(text.replace(/\\(.)/g, '$1'));
    for (const [call] of code.matchAll(/(?<![\w.])(?:t|w|said|Told)\((?:`|[^()'"]*\? *')/g)) assert.fail(`${file.pathname}: ${call} hides a text from this test`);
  }
  for (const [, text] of fs.readFileSync(new URL('login.mjs', HERE), 'utf8').matchAll(/said: \['([^']+)'\]/g)) out.add(text);
  for (const [, text] of fs.readFileSync(new URL('web/index.html', HERE), 'utf8').matchAll(/data-(?:t|label|title)="([^"]+)"/g)) out.add(text);
  return out;
}

test('there is Turkish for every text, with the same values in it', () => {
  speak('tr');
  const all = texts();
  assert.ok(all.size > 300, `${all.size} texts found`);
  missing.clear();
  const values = (s) => [...s.matchAll(/\{\w+\}/g)].map(String).sort().join();
  for (const text of all) {
    const turkish = t(text, Object.fromEntries([...text.matchAll(/\{(\w+)\}/g)].map(([m, k]) => [k, m])));
    assert.equal(values(turkish), values(text), text);
  }
  assert.deepEqual([...missing], []);
});

test('texts are told in the language chosen, Turkish if none is', () => {
  speak('tr');
  assert.equal(t('Battery {n}, charging', { n: pct(45) }), 'Pil %45, şarj oluyor');
  assert.equal(t('Scheduled clean did not start: {why}', { why: ['{rooms}: behind a closed door', { rooms: { names: ['Kitchen', 'Room 3', 'Ayşe'] } }] }),
    'Zamanı gelen temizlik başlamadı: Mutfak, Oda 3, Ayşe: kapısı kapalı');
  assert.equal(t('{area} m² in {time}', { area: 12.5, time: plural(3, 'minute') }), '3 dakika içinde 12,5 m²');
  assert.equal(cap('istasyonda'), 'İstasyonda');
  speak('en');
  assert.equal(t('Battery {n}, charging', { n: pct(45) }), 'Battery 45 %, charging');
  assert.equal(t('Cleaning|drive'), 'Cleaning');
  assert.equal(t('{area} m² in {time}', { area: 12.5, time: plural(1, 'minute') }), '12.5 m² in 1 minute');
  for (const nothing of [undefined, null, 'de', 'toString']) { speak(nothing); assert.equal(language(), 'tr'); }
  // What the program logs and answers stays English.
  const err = new Told('the robot says: {what}', { what: 'no' });
  assert.equal(err.message, 'the robot says: no');
  assert.equal(t(...saidBy(err)), 'robot diyor ki: no');
  assert.equal(t(...saidBy(new Error('a | b'))), 'a | b');
});

test('names the app gave are translated, names people gave are not', () => {
  speak('tr');
  assert.deepEqual(['Kitchen', 'Room 12', 'Home 2027-01-02', 'Home 2027-01-02 (copy)', 'Run of 2026-12-31', 'Imported map', 'Room for guests', 'kitchen 2', ''].map(named),
    ['Mutfak', 'Oda 12', 'Ev 02.01.2027', 'Ev 02.01.2027 (kopya)', 'Tur 31.12.2026', 'Açılan harita', 'Room for guests', 'kitchen 2', '']);
  speak('en');
  assert.equal(named('Kitchen'), 'Kitchen');
  speak('tr');
});

test('adds the updates onto a map, also when some were lost', () => {
  const frame = (more) => unpack(mapFrame({ robot: { x: 0, y: 0, heading: 0 }, mapId: 7, cell: 50, left: 0, top: 0, ...more }));
  const whole = decode(frame({ frameId: 1, w: 3, h: 1, grid: [1, 2, 0], path: 'S0,0' }));
  // It grows to the left and downwards; a wall turns out to be floor.
  const update = frame({ type: 'P', frameId: 2, left: -50, w: 3, h: 2, grid: [1, 0, 255, 0, 0, 2], path: 'l50,0L50,0' });
  const next = addUpdate(whole, update);
  assert.deepEqual([next.left, next.top, next.w, next.h], [-50, 0, 4, 2]);
  assert.deepEqual([...next.grid], [1, 1, 1, 0, 0, 0, 2, 0]);
  assert.deepEqual(next.path, [[[0, 0], [50, 0], [100, 0]]]);
  assert.equal(addUpdate(next, update), null, 'not the same one twice');
  assert.equal(addUpdate(next, frame({ frameId: 9, w: 1, h: 1, grid: [1] })), null, 'a whole map is not an update');
  // Updates that went missing leave cells counted down from too little.
  const late = addUpdate(next, frame({ type: 'P', frameId: 6, left: 100, w: 2, h: 1, grid: [255, 254] }));
  assert.deepEqual([late.w, ...late.grid.subarray(3, 5)], [5, 1, 0]);
  // One that arrived damaged at the end still counts, without its path.
  const cut = addUpdate(next, frame({ type: 'P', frameId: 8, w: 1, h: 1, grid: [1], path: 'S9,9' }).subarray(0, -3));
  assert.deepEqual([cut.frameId, cut.path], [8, next.path]);
  // With nothing to add to, what has changed is all there is.
  const alone = addUpdate(null, frame({ type: 'P', frameId: 3, w: 2, h: 1, grid: [1, 2] }));
  assert.deepEqual([alone.w, alone.h, ...alone.grid], [2, 1, 1, 2]);
  // One with no change of the map, only of the path.
  const still = addUpdate(alone, frame({ type: 'P', frameId: 4, w: 0, h: 0, grid: [], path: 'S5,5' }));
  assert.deepEqual([still.w, still.h, still.frameId, still.path.length], [2, 1, 4, 1]);
});

test('reads all the updates the account has, page by page', async () => {
  const kept = Array.from({ length: 700 }, (_, i) => ({ time: 1000 + i, value: JSON.stringify([`update ${i}`]) })).reverse();
  const cloud = new Cloud({
    userId: 1, did: 2,
    call: async (route, q) => kept.filter((e) => e.time >= q.time_start && e.time <= q.time_end).slice(0, q.limit),
  });
  assert.equal((await cloud.updates(0)).length, 700);
  assert.equal((await cloud.updates(1600)).length, 100);
});
