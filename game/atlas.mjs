// The map library: maps of the home with their rooms, zones, doors and
// furniture, kept as files on this computer (never in the repository).
// Every change keeps the version before it, and a deleted map goes to a bin.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { FLOOR, floorArea, WALL } from './map.mjs';
import { Told } from './web/words.js';
import { fillGaps, lineCells, merge, paint, PASSAGE, rectangles, roomIds, separate, split } from './rooms.mjs';

const VERSIONS = 30;
export const ROOM_TYPES = ['room', 'living', 'bedroom', 'kitchen', 'bathroom', 'hall', 'office', 'dining', 'storage', 'balcony'];
export const FLOORS = ['oak', 'ash', 'walnut', 'herringbone', 'tile', 'stone', 'carpet', 'concrete', 'deck'];
export const FURNITURE = {  // width and depth in mm
  sofa: [1900, 900], bed: [1600, 2100], table: [1200, 800], chair: [480, 480], cabinet: [900, 450],
  desk: [1300, 650], plant: [400, 400], rug: [1600, 1100], appliance: [600, 600], box: [500, 500],
};

const id = () => crypto.randomBytes(5).toString('hex');
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const b64 = (buf) => Buffer.from(buf).toString('base64');
export const bytes = (text) => Buffer.from(text || '', 'base64');
const clamp = (n, low, high) => Math.min(high, Math.max(low, Number(n) || 0));

function write(file, data) {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
  fs.renameSync(`${file}.tmp`, file);
}
const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

// Between the millimetres of a map and its cells.
export const toCell = (map, { x, y }) => [(x - map.left) / map.cell, (y - map.top) / map.cell];
export const toPlace = (map, [col, row]) => ({ x: Math.round(map.left + col * map.cell), y: Math.round(map.top + row * map.cell) });

// The widest opening, in mm, that still divides two rooms: more divide, more rooms.
const DOORWAYS = [600, 750, 850, 950, 1050, 1200, 1350, 1500, 1700, 1900, 2200, 2500];

// After the rooms were found anew: those that are still much the same floor keep
// their names and settings.
function sameRooms(rooms, old, labels) {
  const both = new Map(), was = new Map(), is = new Map();
  const add = (m, k) => m.set(k, (m.get(k) ?? 0) + 1);
  for (let i = 0; i < labels.length; i++) if (old[i] && labels[i]) { add(both, `${old[i]},${labels[i]}`); add(was, old[i]); add(is, labels[i]); }
  return [...both].filter(([k, n]) => { const [a, b] = k.split(',').map(Number); return n > was.get(a) * 0.6 && n > is.get(b) * 0.6; })
    .map(([k]) => { const [a, b] = k.split(',').map(Number), r = rooms.find((x) => x.id === a); return r && !/^Room \d+$/.test(r.name) ? { ...r, id: b } : null; }).filter(Boolean);
}

// Turns a point of one scan into another's, using where the dock is in both.
export function between(from, to) {
  if (!from || !to) return (p) => p;
  const turn = ((to.heading - from.heading) * Math.PI) / 180;
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  return (p) => ({
    x: to.x + (p.x - from.x) * c - (p.y - from.y) * s,
    y: to.y + (p.x - from.x) * s + (p.y - from.y) * c,
  });
}

// Lays a new scan over what is known: what the scan saw wins, the rest stays.
export function overlay(base, scan) {
  if (!base || !base.w) return { cell: scan.cell, left: scan.left, top: scan.top, w: scan.w, h: scan.h, grid: Buffer.from(scan.grid), dock: scan.dock };
  const into = between(scan.dock, base.dock), back = between(base.dock, scan.dock);
  const cell = base.cell;
  const corners = [[0, 0], [scan.w, 0], [0, scan.h], [scan.w, scan.h]]
    .map(([x, y]) => into({ x: scan.left + x * scan.cell, y: scan.top + y * scan.cell }));
  // Whole cells from the old corner, so what was there stays exactly in place.
  const snap = (v, origin, round) => origin + round((v - origin) / cell - (round === Math.floor ? -0.001 : 0.001)) * cell;
  const left = Math.min(base.left, snap(Math.min(...corners.map((p) => p.x)), base.left, Math.floor));
  const top = Math.min(base.top, snap(Math.min(...corners.map((p) => p.y)), base.top, Math.floor));
  const right = Math.max(base.left + base.w * cell, snap(Math.max(...corners.map((p) => p.x)), base.left, Math.ceil));
  const bottom = Math.max(base.top + base.h * cell, snap(Math.max(...corners.map((p) => p.y)), base.top, Math.ceil));
  const w = Math.round((right - left) / cell), h = Math.round((bottom - top) / cell);
  const grid = Buffer.alloc(w * h);
  const labels = base.labels ? Buffer.alloc(w * h) : null;
  for (let row = 0; row < h; row++) {
    for (let col = 0; col < w; col++) {
      const p = { x: left + (col + 0.5) * cell, y: top + (row + 0.5) * cell };
      const bx = Math.floor((p.x - base.left) / cell), by = Math.floor((p.y - base.top) / cell);
      const was = bx >= 0 && by >= 0 && bx < base.w && by < base.h;
      const q = back(p);
      const sx = Math.floor((q.x - scan.left) / scan.cell), sy = Math.floor((q.y - scan.top) / scan.cell);
      const seen = sx >= 0 && sy >= 0 && sx < scan.w && sy < scan.h ? scan.grid[sy * scan.w + sx] : 0;
      grid[row * w + col] = seen || (was ? base.grid[by * base.w + bx] : 0);
      if (labels && was && grid[row * w + col] === FLOOR) labels[row * w + col] = base.labels[by * base.w + bx];
    }
  }
  if (labels) fillGaps(labels, grid, w, h);
  return { cell, left, top, w, h, grid, labels, dock: base.dock ?? scan.dock };
}

// ── Every cleaning adds to the map ─────────────────────────────────────────
// This robot loses its place now and then, and then draws floor and walls where
// there are none. So each cleaning is kept as a layer of its own, and a cell is
// floor when at least as many cleanings found floor there as looked and found
// none. A part that only one cleaning of the whole home saw goes once two others
// stood at its edge and did not go in: a real room is soon seen twice.
const LAYERS = 8;    // kept one by one; what is older is one layer together
const LOOKED = 300;  // mm around its floor that a cleaning has had a look at
const NOTHING = 3;   // in a layer: looked at, no floor and no wall
const SURE = 4;      // in the oldest layer: floor that more than one cleaning found

const pack = (grid) => zlib.deflateSync(grid).toString('base64');
const unpacked = (text) => zlib.inflateSync(Buffer.from(text, 'base64'));

// How a run's map lies on a map of the home: by the dock, then nudged by up to
// 20 cm and 5 degrees to where the two agree most. `share`: how much of the
// smaller one's floor the other has; `shared`: the floor both have, in m².
// `stay`: with little of the home seen, many places fit as well; each step away
// from where the dock has it then has to gain that much (a share of all).
export function fit(map, scan, stay = 0) {
  const grid = bytes(map.grid);
  const known = (x, y) => {
    const [col, row] = toCell(map, { x, y }).map(Math.floor);
    return col >= 0 && row >= 0 && col < map.w && row < map.h ? grid[row * map.w + col] : 0;
  };
  const seen = [];
  for (let i = 0; i < scan.grid.length; i++) {
    if (scan.grid[i]) seen.push([scan.left + (i % scan.w + 0.5) * scan.cell, scan.top + (Math.floor(i / scan.w) + 0.5) * scan.cell, scan.grid[i]]);
  }
  const few = seen.filter((_, i) => i % Math.ceil(seen.length / 1500) === 0);
  const around = (n, step) => Array.from({ length: 2 * n + 1 }, (_, i) => (i % 2 ? -1 : 1) * Math.ceil(i / 2) * step);  // 0 first
  let best = null;
  for (const turn of around(5, 1)) {
    for (const dx of around(4, 50)) {
      for (const dy of around(4, 50)) {
        const dock = { x: map.dock.x + dx, y: map.dock.y + dy, heading: map.dock.heading + turn };
        const into = between(scan.dock, dock);
        let score = -stay * few.length * (Math.abs(turn) + Math.abs(dx) / 50 + Math.abs(dy) / 50);
        for (const [x, y, kind] of few) {
          const p = into({ x, y });
          if (known(p.x, p.y) === kind) score += kind === FLOOR ? 1 : 3;  // walls say more about where it is
        }
        if (!best || score > best.score) best = { score, dock };
      }
    }
  }
  const into = between(scan.dock, best.dock), c = map.cell;
  const floor = few.filter((p) => p[2] === FLOOR);
  const shared = floor.filter(([x, y]) => {
    const p = into({ x, y });
    return [[0, 0], [c, 0], [-c, 0], [0, c], [0, -c]].some(([ax, ay]) => known(p.x + ax, p.y + ay) === FLOOR);
  });
  // Also how much of the map the run saw: it may have gone into new rooms.
  const part = shared.length / (floor.length || 1), both = part * floorArea(scan);
  const share = Math.max(part, both / (floorArea({ grid, cell: map.cell }) || Infinity));
  return { dock: best.dock, share, shared: both };
}

// A grid with the cells around its floor marked as looked at.
function looked(grid, w, h, cell) {
  const out = Buffer.from(grid);
  let edge = [];
  for (let i = 0; i < grid.length; i++) if (grid[i] === FLOOR) edge.push(i);
  for (let step = 0; step < Math.round(LOOKED / cell) && edge.length; step++) {
    const next = [];
    for (const i of edge) {
      const x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j >= 0 && j < out.length && !out[j]) { out[j] = NOTHING; next.push(j); }
      }
    }
    edge = next;
  }
  return out;
}

// A layer's cells over another frame, which holds all of it.
function over(layer, { left, top, w, h }, cell) {
  const g = unpacked(layer.g), out = Buffer.alloc(w * h);
  const ox = Math.round((layer.left - left) / cell), oy = Math.round((layer.top - top) / cell);
  for (let y = 0; y < layer.h; y++) g.copy(out, (y + oy) * w + ox, y * layer.w, (y + 1) * layer.w);
  return out;
}

// More layers than are kept: the two oldest become one, and the newer of them
// counts where both looked. None is simply left out: it may be the only one
// that was in some room, when the later ones were all of another.
function fewer(layers, cell) {
  while (layers.length > LAYERS) {
    const [a, b, ...rest] = layers;
    const left = Math.min(a.left, b.left), top = Math.min(a.top, b.top);
    const frame = {
      left, top,
      w: Math.round((Math.max(a.left + a.w * cell, b.left + b.w * cell) - left) / cell),
      h: Math.round((Math.max(a.top + a.h * cell, b.top + b.h * cell) - top) / cell),
    };
    const old = over(a, frame, cell), g = over(b, frame, cell), floor = (v) => v === FLOOR || v === SURE;
    for (let i = 0; i < g.length; i++) if (!g[i]) g[i] = old[i]; else if (floor(g[i]) && floor(old[i])) g[i] = SURE;
    layers = [{ ...frame, whole: a.whole || b.whole, g: pack(g) }, ...rest];
  }
  return layers;
}

// What the layers say together, over a frame of `w` by `h` cells at left, top.
// `named`: marks the cells of rooms that somebody gave a name.
function together(layers, frame, cell, named) {
  const { w, h } = frame;
  const yes = new Uint8Array(w * h), no = new Uint8Array(w * h), wall = new Uint8Array(w * h), last = new Uint8Array(w * h);
  const only = new Int8Array(w * h).fill(-1), floors = [];  // the layer that saw it, if just one did
  for (const [n, layer] of layers.entries()) {  // oldest first
    floors.push(new Uint8Array(w * h));
    const g = over(layer, frame, cell);
    for (let i = 0; i < g.length; i++) {
      if (!g[i]) continue;
      if (g[i] === FLOOR || g[i] === SURE) {
        only[i] = yes[i] || g[i] === SURE ? -1 : n;
        yes[i] += g[i] === SURE ? 2 : 1;
        floors[n][i] = 1;
      } else no[i]++;
      if (g[i] === WALL) wall[i] = 1;
      last[i] = g[i] === SURE ? FLOOR : g[i];
    }
  }
  const grid = Buffer.from(yes.map((n, i) => (n > no[i] || (n && n === no[i] && last[i] === FLOOR) ? FLOOR : wall[i] ? WALL : 0)));

  // Parts that only one cleaning of the whole home saw, and two others passed by.
  // Not a room with a name: its door may just have been shut.
  const done = new Uint8Array(w * h), reach = Math.round(LOOKED / cell);
  for (let i = 0; i < grid.length; i++) {
    const n = only[i];
    if (grid[i] !== FLOOR || done[i] || n < 0 || !layers[n].whole || named[i]) continue;
    const part = [i], passed = new Set();
    done[i] = 1;
    for (let k = 0; k < part.length; k++) {
      const x = part[k] % w, y = (part[k] - x) / w;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        for (let step = 1; step <= reach; step++) {
          const ax = x + dx * step, ay = y + dy * step;
          if (ax < 0 || ay < 0 || ax >= w || ay >= h) break;
          const j = ay * w + ax;
          layers.forEach((layer, m) => { if (m !== n && layer.whole && floors[m][j]) passed.add(m); });
          if (step === 1 && grid[j] === FLOOR && only[j] === n && !done[j] && !named[j]) { done[j] = 1; part.push(j); }
        }
      }
    }
    if (passed.size >= 2) for (const j of part) grid[j] = wall[j] ? WALL : 0;
  }
  return grid;
}

// Where `run` (a cleaning, over the same frame) found the end of a room, the map
// may have had more floor behind it. Once that hangs on nothing any more it
// goes, if most of its room was cleaned: a room that was shut stays. `where`:
// marks the cells this cleaning can speak of. What it was told to clean are
// rectangles, and the rim of a room lies outside them: `rim` marks that too, and
// `near` what is close to the floor it was on. A rim holds nothing but itself.
function cutOff(grid, labels, run, where, rim, near, w) {
  const all = new Map(), got = new Map();
  for (let i = 0; i < grid.length; i++) {
    if (!where[i] || !labels[i] || grid[i] !== FLOOR) continue;
    all.set(labels[i], (all.get(labels[i]) ?? 0) + 1);
    if (run[i] === FLOOR) got.set(labels[i], (got.get(labels[i]) ?? 0) + 1);
  }
  const beside = (i) => { const x = i % w; return [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]; };
  const done = new Uint8Array(grid.length);  // what is held by the floor it saw, then also what was looked at
  let todo = [];
  for (let i = 0; i < grid.length; i++) if (grid[i] === FLOOR && run[i] === FLOOR) { done[i] = 1; todo.push(i); }
  while (todo.length) {
    const i = todo.pop();
    for (const j of beside(i)) if (grid[j] === FLOOR && !done[j] && (where[j] ? where[i] || run[i] === FLOOR : near[j])) { done[j] = 1; todo.push(j); }
  }
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] !== FLOOR || done[i] || !where[i]) continue;
    const part = [i];
    done[i] = 1;
    for (let k = 0; k < part.length; k++) for (const j of beside(part[k])) if (grid[j] === FLOOR && !done[j] && labels[j] === labels[i]) { done[j] = 1; part.push(j); }
    const inside = part.reduce((n, j) => n + rim[j], 0);
    if (inside >= part.length / 2 && (got.get(labels[i]) ?? 0) >= 0.5 * all.get(labels[i])) for (const j of part) grid[j] = 0;
  }
}

// What of a cleaning that was cut short can be believed, as a map of its own:
// when the robot has lost its place it goes on all the same, and draws floor
// where there is none. That shows where its way leaves the floor of the map over
// a width that no door has; into a new room it goes through one place. Also
// says whether there was such a part.
const STRETCH = 5000, DOOR = 1200;  // mm
function believed(map, scan, path) {
  const c = scan.cell, grid = bytes(map.grid), reach = 172 / c;
  const stretches = [];
  let part = null;
  const step = (x, y) => {
    part.points.push([x, y]);
    const cx = (x - scan.left) / c, cy = (y - scan.top) / c;
    for (let row = Math.max(0, Math.floor(cy - reach)); row <= Math.min(scan.h - 1, cy + reach); row++) {
      for (let col = Math.max(0, Math.floor(cx - reach)); col <= Math.min(scan.w - 1, cx + reach); col++) {
        if (Math.hypot(col + 0.5 - cx, row + 0.5 - cy) <= reach) part.cells.add(row * scan.w + col);
      }
    }
  };
  for (const line of path) {
    line.forEach(([x, y], n) => {
      const [px, py] = line[n - 1] ?? [x, y], far = Math.hypot(x - px, y - py), steps = Math.max(1, Math.ceil(far / c));
      for (let s = 1; s <= steps; s++) {
        if (!part || part.far >= STRETCH) stretches.push(part = { far: 0, cells: new Set(), points: [] });
        part.far += far / steps;
        step(px + ((x - px) * s) / steps, py + ((y - py) * s) / steps);
      }
    });
  }
  const only = (list) => {
    const out = Buffer.alloc(scan.grid.length);
    for (const s of list) for (const i of s.cells) out[i] = FLOOR;
    return { ...scan, grid: out };
  };
  // At the start it still knew where it was: that tells how the two maps lie.
  const into = between(scan.dock, fit(map, only(stretches.slice(0, 8)), 0.01).dock);
  const onMap = (x, y, r) => {
    const p = into({ x, y }), [cx, cy] = toCell(map, p).map(Math.floor);
    for (let row = Math.max(0, cy - r); row <= Math.min(map.h - 1, cy + r); row++) {
      for (let col = Math.max(0, cx - r); col <= Math.min(map.w - 1, cx + r); col++) if (grid[row * map.w + col] === FLOOR) return true;
    }
    return false;
  };
  // Stretches mostly off the map, one after the other, and where they left it.
  const away = [];
  let row = null;
  for (const s of stretches) {
    let on = 0;
    for (const i of s.cells) on += onMap(scan.left + ((i % scan.w) + 0.5) * c, scan.top + (Math.floor(i / scan.w) + 0.5) * c, 1);
    if (on >= 0.6 * s.cells.size) { row = null; continue; }
    if (!row) away.push(row = { parts: [], gates: [] });
    row.parts.push(s);
    s.points.forEach(([x, y], n) => {
      const [px, py] = s.points[n - 1] ?? [x, y];
      if (onMap(x, y, 3) !== onMap(px, py, 3)) row.gates.push([x, y]);
    });
  }
  const lost = away.find(({ gates }) => gates.some(([x, y]) => gates.some(([a, b]) => Math.hypot(x - a, y - b) > DOOR)));
  if (!lost) return { scan, lost: false };
  // It counts up to there; and of the rest, should it have found its place
  // again, only what lies on the floor known, or right beside it.
  const good = stretches.indexOf(lost.parts[0]) - 1;
  const some = only(stretches.slice(0, Math.max(0, good))), more = only(stretches.slice(Math.max(0, good)));
  for (let i = 0; i < some.grid.length; i++) {
    if (more.grid[i] && onMap(scan.left + ((i % scan.w) + 0.5) * c, scan.top + (Math.floor(i / scan.w) + 0.5) * c, 1)) some.grid[i] = FLOOR;
  }
  return { scan: some, lost: true };
}

// Labels for a map that has changed: floor keeps its room, a big new stretch of
// floor is a room (or rooms) of its own, and the rest joins what it touches.
function relabel(labels, grid, w, h, cell) {
  const fresh = Buffer.from(grid.map((v, i) => (v === FLOOR && !labels[i] ? FLOOR : 0)));
  const more = separate({ grid: fresh, w, h, cell });
  const sizes = new Map();
  for (const n of more) if (n) sizes.set(n, (sizes.get(n) ?? 0) + 1);
  let free = 1;
  const used = new Set(labels);
  for (const [n, count] of sizes) {
    if (count * cell * cell < 3e6) continue;  // under 3 m²: part of the room beside it
    while (used.has(free)) free++;
    used.add(free);
    for (let i = 0; i < labels.length; i++) if (more[i] === n && fresh[i]) labels[i] = free;
  }
  return fillGaps(labels, grid, w, h);
}

export class Atlas {
  constructor(dir) {
    this.dir = dir;
    for (const sub of ['maps', 'versions', 'bin']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
    this.revision = Date.now();  // never one that an open page already knows
  }

  file(mapId) {
    if (!/^[0-9a-f]{10}$/.test(mapId)) throw new Told('no such map');
    return path.join(this.dir, 'maps', `${mapId}.json`);
  }

  get(mapId) {
    const map = read(this.file(mapId));
    if (!map) throw new Told('no such map');
    return map;
  }

  list() {
    return fs.readdirSync(path.join(this.dir, 'maps')).filter((f) => f.endsWith('.json'))
      .map((f) => read(path.join(this.dir, 'maps', f))).filter(Boolean)
      .map((m) => ({ id: m.id, name: m.name, updated: m.updated, rooms: m.rooms.length, area: m.area, source: m.source }))
      .sort((a, b) => b.updated - a.updated);
  }

  get active() {
    const wanted = read(path.join(this.dir, 'active.json'))?.id;
    if (wanted && fs.existsSync(this.file(wanted))) return wanted;
    return this.list()[0]?.id ?? null;
  }
  set active(mapId) {
    this.get(mapId);
    write(path.join(this.dir, 'active.json'), { id: mapId });
    this.revision++;
  }

  // Writes a map, keeping what it was before.
  save(map, { keep = true } = {}) {
    const file = this.file(map.id);
    if (keep && fs.existsSync(file)) {
      const dir = path.join(this.dir, 'versions', map.id);
      fs.mkdirSync(dir, { recursive: true });
      // After the newest one, also if the clock stands still or is set back: none may take another's place.
      const newest = Number.parseInt(fs.readdirSync(dir).sort().at(-1), 10) || 0;
      fs.copyFileSync(file, path.join(dir, `${Math.max(Date.now(), newest + 1)}.json`), fs.constants.COPYFILE_EXCL);
      for (const old of fs.readdirSync(dir).sort().slice(0, -VERSIONS)) fs.rmSync(path.join(dir, old));
    }
    this.measure(map);
    map.updated = Date.now();
    write(file, map);
    this.revision++;
    return map;
  }

  // Adds a cleaning's map to a map of the home. Returns the map as it is then,
  // or false if the two are too unlike (the robot was lost, or it is elsewhere).
  // `whole`: a finished cleaning of the whole home. What one that was cut short,
  // or of some rooms or an area, did not see says nothing about what is there; nor
  // does one that got to less than half of the map (a door was shut). `areas`: the
  // rectangles (on the map) it was told to clean and finished: there it counts in
  // full. `path`: its way, if it was cut short, to find out whether it got lost.
  // A scan can say itself where there is no floor: `none`, a mark for each cell.
  learn(mapId, scan, whole = true, { areas = null, path = null } = {}) {
    const map = this.get(mapId);
    if (!map.dock || !scan.dock || map.cell !== scan.cell) return false;
    let lost = false;
    if (path?.length && !whole) ({ scan, lost } = believed(map, scan, path));
    const { dock, share, shared } = fit(map, scan);
    if (share < 0.6 && shared < 3) return false;
    if (shared < 0.5 * floorArea({ grid: bytes(map.grid), cell: map.cell })) whole = false;
    const { cell } = map;
    const old = { cell, left: map.left, top: map.top, w: map.w, h: map.h };
    // The run alone, in a frame that holds both: overlay works out the frame.
    const run = overlay({ ...old, grid: Buffer.alloc(map.w * map.h), dock }, scan);
    const frame = { cell, left: run.left, top: run.top, w: run.w, h: run.h };
    const none = scan.none && overlay({ ...old, grid: Buffer.alloc(map.w * map.h), dock }, { ...scan, grid: scan.none }).grid;
    const labels = Buffer.alloc(frame.w * frame.h), was = bytes(map.labels);
    const ox = Math.round((map.left - frame.left) / cell), oy = Math.round((map.top - frame.top) / cell);
    for (let y = 0; y < map.h; y++) was.copy(labels, (y + oy) * frame.w + ox, y * map.w, (y + 1) * map.w);
    // Where it can also say that there is no floor.
    const within = (more) => {  // the rectangles, so much wider on each side
      const out = Buffer.alloc(labels.length, whole ? 1 : 0);
      for (const [x0, y0, x1, y1] of whole ? [] : areas ?? []) {
        const [a, b] = [toCell(frame, { x: x0 - more, y: y0 - more }), toCell(frame, { x: x1 + more, y: y1 + more })];
        for (let y = Math.max(0, Math.ceil(a[1])); y < Math.min(frame.h, b[1]); y++) for (let x = Math.max(0, Math.ceil(a[0])); x < Math.min(frame.w, b[0]); x++) out[y * frame.w + x] = 1;
      }
      return out;
    };
    const where = within(-100), rim = within(200);
    const seen = looked(run.grid, run.w, run.h, cell), near = Buffer.from(seen);
    for (let i = 0; i < seen.length; i++) if (none?.[i] && run.grid[i] !== FLOOR) seen[i] = NOTHING; else if (!where[i]) seen[i] = run.grid[i];
    // A map that has no layers yet is its own first one.
    const before = map.layers ?? [{ ...old, whole: true, g: pack(looked(bytes(map.grid), map.w, map.h, cell)) }];
    const layer = { left: frame.left, top: frame.top, w: frame.w, h: frame.h, whole, g: pack(seen) };
    const layers = [...before, layer];
    const named = new Set(map.rooms.filter((r) => r.type !== 'room' || !/^Room \d+$/.test(r.name)).map((r) => r.id));
    const grid = together(layers, frame, cell, labels.map((n) => (named.has(n) ? 1 : 0)));
    const had = Buffer.from(grid);
    cutOff(grid, labels, run.grid, where, rim, near, frame.w);
    for (let i = 0; i < grid.length; i++) if (had[i] !== grid[i] && !seen[i]) seen[i] = NOTHING;  // for the next time too
    layer.g = pack(seen);
    map.layers = fewer(layers, cell);
    for (let i = 0; i < grid.length; i++) if (grid[i] !== FLOOR) labels[i] = 0;
    Object.assign(map, { left: frame.left, top: frame.top, w: frame.w, h: frame.h });
    map.grid = b64(grid);
    map.labels = b64(relabel(labels, grid, frame.w, frame.h, cell));
    return { ...this.save(map), lost };
  }

  // The room list follows the labels; names and settings stay with a number.
  measure(map) {
    const labels = bytes(map.labels), size = (map.cell * map.cell) / 1e6;
    const sums = new Map();
    for (let i = 0; i < labels.length; i++) {
      const n = labels[i];
      if (!n) continue;
      const s = sums.get(n) ?? [0, 0, 0];
      s[0]++; s[1] += i % map.w; s[2] += Math.floor(i / map.w);
      sums.set(n, s);
    }
    const known = new Map(map.rooms.map((r) => [r.id, r]));
    map.rooms = roomIds(labels).map((n) => {
      const [count, x, y] = sums.get(n);
      return {
        name: `Room ${n}`, type: 'room', suction: 1, water: 2, repeats: 1,
        ...known.get(n),
        id: n,
        area: Math.round(count * size * 10) / 10,
        at: toPlace(map, [x / count + 0.5, y / count + 0.5]),
      };
    });
    map.area = Math.round(floorArea({ grid: bytes(map.grid), cell: map.cell }) * 10) / 10;
  }

  create(scan, { name, source = 'recording', labels } = {}) {
    const rooms = labels?.some((v) => v) ? Buffer.from(labels) : separate(scan);
    const map = {
      id: id(), name: String(name || `Home ${today()}`).slice(0, 40),
      created: Date.now(), updated: Date.now(), source,
      cell: scan.cell, left: scan.left, top: scan.top, w: scan.w, h: scan.h,
      grid: b64(scan.grid), labels: b64(rooms), dock: scan.dock ?? null,
      rooms: [], noGo: [...(scan.noGo ?? [])], noMop: [...(scan.noMop ?? [])], walls: [...(scan.walls ?? [])],
      doors: [], furniture: [],
    };
    for (const [n, roomName] of Object.entries(scan.roomNames ?? {})) map.rooms.push({ id: Number(n), name: roomName });
    this.save(map, { keep: false });
    this.active = map.id;
    return map;
  }

  // One edit of one map. Returns the map as it is after it.
  edit(mapId, op, args = {}) {
    const map = this.get(mapId);
    const grid = bytes(map.grid);
    let labels = bytes(map.labels);
    const room = () => {
      const r = map.rooms.find((x) => x.id === args.room);
      if (!r) throw new Told('no such room');
      return r;
    };
    const point = (p) => ({ x: Math.round(clamp(p?.x, -32000, 32000)), y: Math.round(clamp(p?.y, -32000, 32000)) });
    const rect = (a, b) => {
      const p = point(a), q = point(b);
      return { id: id(), x0: Math.min(p.x, q.x), y0: Math.min(p.y, q.y), x1: Math.max(p.x, q.x), y1: Math.max(p.y, q.y) };
    };
    const line = (a, b) => {
      const p = point(a), q = point(b);
      if (Math.hypot(q.x - p.x, q.y - p.y) < 100) throw new Told('that line is too short');
      return { id: id(), x0: p.x, y0: p.y, x1: q.x, y1: q.y };
    };
    const lists = ['noGo', 'noMop', 'walls', 'doors', 'furniture'];

    switch (op) {
      case 'rename': map.name = String(args.name || map.name).slice(0, 40); break;
      case 'auto': {
        const doors = map.doors.map((d) => [toCell(map, { x: d.x0, y: d.y0 }), toCell(map, { x: d.x1, y: d.y1 })]);
        const find = (passage) => separate({ grid, w: map.w, h: map.h, cell: map.cell }, { doors, passage });
        const now = map.passage ?? PASSAGE, had = map.rooms.length, old = labels;
        let passage = clamp(args.passage || now, 500, 2500);
        labels = null;
        if (['more', 'fewer'].includes(args.want)) {  // the nearest width that changes something
          const more = args.want === 'more';
          for (passage of more ? DOORWAYS.filter((p) => p > now) : DOORWAYS.filter((p) => p < now).reverse()) {
            const found = find(passage), count = roomIds(found).length;
            if (more ? count > had : count < had) { labels = found; break; }
          }
          if (!labels) throw more ? new Told('more rooms cannot be found by itself: use Cut') : new Told('fewer rooms cannot be found by itself: use Join');
        }
        labels ??= find(passage);
        map.passage = passage;
        map.rooms = sameRooms(map.rooms, old, labels);
        break;
      }
      case 'split': {
        const [a, b] = [toCell(map, point(args.a)), toCell(map, point(args.b))];
        // The room cut is the one under the middle of the line, unless named.
        const mid = Math.floor((a[1] + b[1]) / 2) * map.w + Math.floor((a[0] + b[0]) / 2);
        const which = args.room || labels[mid];
        const cut = which && split(labels, grid, map.w, map.h, which, a, b);
        if (!cut) throw new Told('that line does not cut a room in two');
        labels = cut.labels;
        break;
      }
      case 'merge': {
        const [into, from] = args.rooms ?? [];
        if (!into || !from || into === from) throw new Told('choose two rooms to merge');
        labels = merge(labels, into, from);
        break;
      }
      case 'paint': {
        const points = (args.points ?? []).slice(0, 500).map((p) => toCell(map, point(p)));
        labels = paint(labels, grid, map.w, map.h, args.room, points, clamp(args.radius || 3, 1, 12)).labels;
        break;
      }
      case 'room': {
        const r = room();
        if (args.name !== undefined) r.name = String(args.name).slice(0, 30) || r.name;
        if (ROOM_TYPES.includes(args.type)) r.type = args.type;
        if (FLOORS.includes(args.floor)) r.floor = args.floor;
        for (const [key, low, high] of [['suction', 0, 3], ['water', 1, 3], ['repeats', 1, 3]]) {
          if (args[key] !== undefined) r[key] = clamp(args[key], low, high);
        }
        break;
      }
      case 'noGo': case 'noMop': map[op].push(rect(args.a, args.b)); break;
      case 'wall': map.walls.push(line(args.a, args.b)); break;
      case 'door': map.doors.push({ ...line(args.a, args.b), closed: false }); break;
      case 'toggleDoor': {
        const door = map.doors.find((d) => d.id === args.item);
        if (!door) throw new Told('no such door');
        door.closed = !door.closed;
        break;
      }
      case 'furniture': {
        if (!FURNITURE[args.type]) throw new Told('unknown furniture');
        const [width, depth] = FURNITURE[args.type];
        map.furniture.push({ id: id(), type: args.type, ...point(args.at), w: width, d: depth, angle: 0 });
        break;
      }
      case 'change': {  // move, turn or resize a piece of furniture
        const item = map.furniture.find((f) => f.id === args.item);
        if (!item) throw new Told('no such furniture');
        if (args.at) Object.assign(item, point(args.at));
        if (args.angle !== undefined) item.angle = ((Number(args.angle) % 360) + 360) % 360;
        if (args.w) item.w = clamp(args.w, 200, 4000);
        if (args.d) item.d = clamp(args.d, 200, 4000);
        break;
      }
      case 'erase':
        for (const list of lists) map[list] = map[list].filter((x) => x.id !== args.item);
        break;
      case 'update': {  // a newer scan of the same home: furniture moved, more seen
        const next = overlay({ ...map, grid, labels }, args.scan);
        Object.assign(map, { left: next.left, top: next.top, w: next.w, h: next.h, dock: next.dock });
        map.grid = b64(next.grid);
        labels = next.labels;
        delete map.layers;  // laid over by hand: the learning starts from this
        break;
      }
      default: throw new Told('unknown edit');
    }
    map.labels = b64(labels);
    return this.save(map);
  }

  versions(mapId) {
    this.file(mapId);
    const dir = path.join(this.dir, 'versions', mapId);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).sort().reverse().map((f) => {
      const m = read(path.join(dir, f));
      return { stamp: Number.parseInt(f, 10), rooms: m?.rooms.length, area: m?.area };
    });
  }

  restore(mapId, stamp) {
    const old = read(path.join(this.dir, 'versions', path.basename(this.file(mapId), '.json'), `${Number(stamp)}.json`));
    if (!old) throw new Told('no such version');
    return this.save(old);
  }

  // Takes the last change back: the version before it is the map again.
  undo(mapId) {
    const dir = path.join(this.dir, 'versions', path.basename(this.file(mapId), '.json'));
    const last = fs.existsSync(dir) ? fs.readdirSync(dir).sort().at(-1) : null;
    const old = last && read(path.join(dir, last));
    if (!old) throw new Told('nothing to undo');
    this.save(old, { keep: false });
    fs.rmSync(path.join(dir, last));
    return old;
  }

  // Notes when rooms were cleaned. Not a change of the map: no version is kept.
  cleaned(mapId, rooms, time) {
    const map = this.get(mapId);
    for (const r of map.rooms) if (rooms.includes(r.id)) r.cleaned = time;
    this.save(map, { keep: false });
  }

  duplicate(mapId) {
    const map = this.get(mapId);
    return this.save({ ...map, id: id(), name: `${map.name} (copy)`.slice(0, 40), created: Date.now() }, { keep: false });
  }

  // Not gone: moved to the bin folder.
  remove(mapId) {
    fs.renameSync(this.file(mapId), path.join(this.dir, 'bin', `${mapId}-${Date.now()}.json`));
    this.revision++;
  }

  // A map that was exported before, or from another computer.
  import(map) {
    const ok = map && typeof map.grid === 'string' && Number.isInteger(map.w) && Number.isInteger(map.h)
      && map.w > 0 && map.h > 0 && map.w * map.h < 4e6 && bytes(map.grid).length === map.w * map.h && map.cell > 0;
    if (!ok) throw new Told('that file is not a map');
    const list = (v) => (Array.isArray(v) ? v : []);
    return this.save({
      id: id(), name: String(map.name || 'Imported map').slice(0, 40), created: Date.now(), source: 'import',
      cell: Number(map.cell), left: Number(map.left), top: Number(map.top), w: map.w, h: map.h,
      grid: map.grid, labels: bytes(map.labels).length === map.w * map.h ? map.labels : b64(Buffer.alloc(map.w * map.h)),
      dock: map.dock ?? null, rooms: list(map.rooms), noGo: list(map.noGo), noMop: list(map.noMop),
      walls: list(map.walls), doors: list(map.doors), furniture: list(map.furniture).filter((f) => FURNITURE[f?.type]),
    }, { keep: false });
  }
}

// The floor the robot can get to from its dock with the doors as they are, or
// null if that cannot be told.
function reachable(map, grid) {
  const shut = map.doors.filter((d) => d.closed);
  if (!shut.length || !map.dock) return null;
  const mask = Uint8Array.from(grid, (v) => (v === FLOOR ? 1 : 0));
  for (const door of [...shut, ...map.walls]) {
    for (const i of lineCells(toCell(map, { x: door.x0, y: door.y0 }), toCell(map, { x: door.x1, y: door.y1 }), map.w, map.h)) mask[i] = 0;
  }
  // The dock stands against a wall: start from the floor around it.
  const [dx, dy] = toCell(map, map.dock).map(Math.floor);
  const todo = [];
  const take = (x, y) => {
    if (x < 0 || y < 0 || x >= map.w || y >= map.h || mask[y * map.w + x] !== 1) return;
    mask[y * map.w + x] = 2;
    todo.push([x, y]);
  };
  for (let y = dy - 6; y <= dy + 6; y++) for (let x = dx - 6; x <= dx + 6; x++) take(x, y);
  if (!todo.length) return null;
  while (todo.length) {
    const [x, y] = todo.pop();
    take(x + 1, y); take(x - 1, y); take(x, y + 1); take(x, y - 1);
  }
  return mask.map((v) => (v === 2 ? 1 : 0));
}

// Which rooms a path has cleaned: at least a third of their floor within
// `reach` mm of it. The path is in the map's own coordinates.
export function roomsCovered(map, lines, reach = 170) {
  const labels = bytes(map.labels), done = new Uint8Array(map.w * map.h);
  const r = Math.ceil(reach / map.cell);
  const stamp = (x, y) => {
    const [cx, cy] = toCell(map, { x, y }).map(Math.floor);
    for (let row = cy - r; row <= cy + r; row++) {
      for (let col = cx - r; col <= cx + r; col++) if (row >= 0 && col >= 0 && row < map.h && col < map.w) done[row * map.w + col] = 1;
    }
  };
  for (const line of lines) {
    line.forEach(([x, y], n) => {
      const [px, py] = line[n - 1] ?? [x, y];
      const steps = Math.max(1, Math.ceil(Math.hypot(x - px, y - py) / map.cell));
      for (let s = 1; s <= steps; s++) stamp(px + ((x - px) * s) / steps, py + ((y - py) * s) / steps);
    });
  }
  const all = new Map(), got = new Map();
  for (let i = 0; i < labels.length; i++) {
    if (!labels[i]) continue;
    all.set(labels[i], (all.get(labels[i]) ?? 0) + 1);
    if (done[i]) got.set(labels[i], (got.get(labels[i]) ?? 0) + 1);
  }
  return [...all].filter(([n, count]) => (got.get(n) ?? 0) >= count / 3).map(([n]) => n);
}

// The cells of a map it must not go to: no-go areas and lines, and with the mop on
// where that is not wanted. `doors`: also the closed ones, and lines so wide that
// nothing slips through.
export function keptOut(map, { mop = false, doors = false } = {}) {
  const out = new Uint8Array(map.w * map.h);
  for (const z of mop ? [...map.noGo, ...map.noMop] : map.noGo) {
    const [x0, y0] = toCell(map, { x: z.x0, y: z.y0 });
    const [x1, y1] = toCell(map, { x: z.x1, y: z.y1 });
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(map.h, Math.ceil(y1)); y++) {
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(map.w, Math.ceil(x1)); x++) out[y * map.w + x] = 1;
    }
  }
  for (const line of doors ? [...map.walls, ...map.doors.filter((d) => d.closed)] : map.walls) {
    for (const i of lineCells(toCell(map, { x: line.x0, y: line.y0 }), toCell(map, { x: line.x1, y: line.y1 }), map.w, map.h)) {
      out[i] = 1;
      if (doors) for (const j of [i % map.w ? i - 1 : i, (i + 1) % map.w ? i + 1 : i, i - map.w, i + map.w]) if (j >= 0 && j < out.length) out[j] = 1;
    }
  }
  return out;
}

// How many rectangles a cleaning is noted down as.
const AREAS = 20;

// The rectangles that clean the chosen rooms, without the no-go areas. A room
// behind a closed door is marked `closed`. Millimetres, one list per room.
export function cleaningPlan(map, chosen) {
  // Shared out, so that the last room is not the one that is left out.
  const each = Math.max(1, Math.min(6, Math.floor(AREAS / (chosen.length || 1))));
  const labels = bytes(map.labels), grid = bytes(map.grid);
  const blocked = keptOut(map);
  const reach = reachable(map, grid);
  return chosen.map((roomId) => {
    const room = map.rooms.find((r) => r.id === roomId);
    if (!room) return null;
    // Hardly any of it can be got to: its door is shut.
    if (reach) {
      let all = 0, got = 0;
      for (let i = 0; i < labels.length; i++) if (labels[i] === roomId && grid[i] === FLOOR) { all++; got += reach[i]; }
      if (got < all * 0.2) return { room, areas: [], closed: true };
    }
    const mask = Uint8Array.from(labels, (v, i) => (v === roomId && grid[i] === FLOOR && !blocked[i] ? 1 : 0));
    const areas = rectangles(mask, map.w, map.h, { most: each }).map(([x0, y0, x1, y1]) => {
      const a = toPlace(map, [x0, y0]), b = toPlace(map, [x1, y1]);
      return [a.x, a.y, b.x, b.y];
    });
    return { room, areas };
  }).filter(Boolean);
}
