// The floor of the home as a picture, for the flat map and the 3D view alike:
// the outline of the rooms, what each floor is made of, and the dust on it that
// the robot wipes away. Places are millimetres with y up; pictures have y down.
import { w } from './words.js';

// ── The outline ────────────────────────────────────────────────────────────
// The robot hardly marks walls, and its edges are ragged. The outline is traced
// around the floor and straightened, as someone would draw it on a plan.
function trace(mask, w, h) {
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  const out = new Map();  // corner -> the corners its edges lead to, floor on the left
  const edge = (x0, y0, x1, y1) => {
    const a = y0 * (w + 1) + x0, b = y1 * (w + 1) + x1;
    if (out.has(a)) out.get(a).push(b); else out.set(a, [b]);
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!at(x, y)) continue;
      if (!at(x, y - 1)) edge(x, y, x + 1, y);
      if (!at(x + 1, y)) edge(x + 1, y, x + 1, y + 1);
      if (!at(x, y + 1)) edge(x + 1, y + 1, x, y + 1);
      if (!at(x - 1, y)) edge(x, y + 1, x, y);
    }
  }
  const point = (i) => [i % (w + 1), Math.floor(i / (w + 1))];
  const loops = [];
  for (const [start] of out) {
    while (out.get(start)?.length) {
      const loop = [];
      let from = null, here = start;
      do {
        const ways = out.get(here);
        let pick = 0;
        if (ways.length > 1 && from !== null) {  // two corners touch: keep to the left
          const [fx, fy] = point(from), [hx, hy] = point(here);
          pick = ways.findIndex((n) => { const [nx, ny] = point(n); return (hx - fx) * (ny - hy) - (hy - fy) * (nx - hx) > 0; });
          if (pick < 0) pick = 0;
        }
        loop.push(point(here));
        [from, here] = [here, ways.splice(pick, 1)[0]];
      } while (here !== start);
      loops.push(loop);
    }
  }
  return loops;
}

const areaOf = (loop) => loop.reduce((n, [x, y], i) => { const [a, b] = loop[(i + 1) % loop.length]; return n + x * b - a * y; }, 0) / 2;

// Leaves out the points that lie within `off` of the line past them.
function straighten(loop, off) {
  const keep = (list) => {
    if (list.length < 3) return list.slice(0, 1);
    const [[ax, ay], [bx, by]] = [list[0], list.at(-1)];
    const length = Math.hypot(bx - ax, by - ay) || 1;
    let far = 0, k = 0;
    list.forEach(([x, y], i) => { const d = Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / length; if (d > far) { far = d; k = i; } });
    return far <= off ? list.slice(0, 1) : [...keep(list.slice(0, k + 1)), ...keep(list.slice(k))];
  };
  // Start from two corners that are surely real: the ones farthest apart.
  const far = (from) => loop.reduce((best, [x, y], i) => { const d = Math.hypot(x - from[0], y - from[1]); return d > best[0] ? [d, i] : best; }, [0, 0])[1];
  const a = far(loop[0]), ring = [...loop.slice(a), ...loop.slice(0, a)];
  const b = ring.reduce((best, [x, y], i) => { const d = Math.hypot(x - ring[0][0], y - ring[0][1]); return d > best[0] ? [d, i] : best; }, [0, 0])[1];
  const points = [...keep(ring.slice(0, b + 1)), ...keep([...ring.slice(b), ring[0]])].map((p) => [...p]);
  // Walls that are nearly square to the map are square.
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length], dx = Math.abs(q[0] - p[0]), dy = Math.abs(q[1] - p[1]);
    if (dy && dy <= 2.5 && dx > dy * 6) p[1] = q[1] = (p[1] + q[1]) / 2;
    else if (dx && dx <= 2.5 && dy > dx * 6) p[0] = q[0] = (p[0] + q[0]) / 2;
  });
  // The robot is round and does not get into corners: put them back.
  for (let i = 0; points.length > 4 && i < points.length; i++) {
    const n = points.length, [o, p, q, r] = [-1, 0, 1, 2].map((k) => points[(i + k + n) % n]);
    const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
    if (Math.hypot(dx, dy) > 7.5 || !dx || !dy) continue;
    const flat = (a, b) => (a[1] === b[1] && Math.abs(a[0] - b[0]) > 3 ? 'x' : a[0] === b[0] && Math.abs(a[1] - b[1]) > 3 ? 'y' : '');
    const [before, after] = [flat(o, p), flat(q, r)];
    const turn = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]));
    if (!before || !after || before === after || turn(o, p, q) !== turn(p, q, r)) continue;
    points[i] = before === 'x' ? [q[0], p[1]] : [p[0], q[1]];
    points.splice((i + 1) % n, 1);
  }
  return points;
}

// { walls, things, near }: the loops of the walls, with the floor on the left;
// the loops of what stands in the middle of a room; and each cell's nearest room.
export function shape(map) {
  if (map.shape) return map.shape;
  const { w, h, cell } = map;
  const mask = Uint8Array.from(map.grid, (v) => (v === 1 ? 1 : 0));
  // Under furniture and the dock there is floor, though the robot never saw it.
  const dock = map.dock ? [{ ...map.dock, w: 190, d: 210, angle: map.dock.heading }] : [];
  for (const f of [...(map.furniture ?? []), ...dock]) {
    const a = (-f.angle * Math.PI) / 180, r = Math.hypot(f.w, f.d) / 2;
    for (let y = Math.max(0, Math.floor((f.y - r - map.top) / cell)); y < Math.min(h, (f.y + r - map.top) / cell); y++) {
      for (let x = Math.max(0, Math.floor((f.x - r - map.left) / cell)); x < Math.min(w, (f.x + r - map.left) / cell); x++) {
        const dx = map.left + (x + 0.5) * cell - f.x, dy = map.top + (y + 0.5) * cell - f.y;
        if (Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) < f.w / 2 && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) < f.d / 2) mask[y * w + x] = 1;
      }
    }
  }
  // Single stray cells follow what is around them.
  const calm = Uint8Array.from(mask);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (map.grid[i] === 2) continue;
      let n = 0;
      for (const j of [i - w - 1, i - w, i - w + 1, i - 1, i, i + 1, i + w - 1, i + w, i + w + 1]) n += mask[j];
      calm[i] = n >= 5 ? 1 : 0;
    }
  }
  const metre = (cell * cell) / 1e6;
  const walls = [], things = [];
  for (const loop of trace(calm, w, h)) {
    const size = areaOf(loop) * metre;
    if (Math.abs(size) < 0.06) continue;
    const points = straighten(loop, 1.15);
    if (points.length < 3) continue;
    const placed = points.map(([x, y]) => [map.left + x * cell, map.top + y * cell]);
    // A hole is something standing there; a large one is a room not seen yet.
    if (size < 0 && size > -1.5) things.push(placed); else walls.push(placed);
  }
  // Every cell gets the room nearest to it, so floors reach under the walls.
  const near = Uint8Array.from(map.labels ?? new Uint8Array(w * h));
  let edge = [];
  near.forEach((v, i) => { if (v) edge.push(i); });
  while (edge.length) {
    const next = [];
    for (const i of edge) {
      const x = i % w;
      for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < near.length && !near[j]) { near[j] = near[i]; next.push(j); }
    }
    edge = next;
  }
  return (map.shape = { walls, things, near });
}

export function outline(loops, path = new Path2D()) {
  for (const loop of loops) {
    loop.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
    path.closePath();
  }
  return path;
}

// ── What floors are made of ────────────────────────────────────────────────
function dice(seed) {  // the same marks every time
  let a = seed * 7919 + 17;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
function speckle(g, w, h, strength, seed, grain = 1) {
  const r = dice(seed), image = g.getImageData(0, 0, w, h);
  for (let y = 0; y < h; y += grain) {
    for (let x = 0; x < w; x += grain) {
      const n = (r() - 0.5) * strength;
      for (let b = 0; b < grain && y + b < h; b++) for (let a = 0; a < grain && x + a < w; a++) { const i = ((y + b) * w + x + a) * 4; for (let k = 0; k < 3; k++) image.data[i + k] += n; }
    }
  }
  g.putImageData(image, 0, 0);
}

// One tile of a floor that repeats; u is the pixels of 5 cm.
function wood(u, tones, { long = 24, wide = 3, seam = '#5c3d2055', seed = 1 } = {}) {
  const c = canvas(48 * u, 24 * u), g = c.getContext('2d'), r = dice(seed);
  for (let row = 0; row * wide < 24; row++) {
    const shift = Math.floor(r() * long);
    for (let n = -1; n * long < 48; n++) {
      const x = (n * long + shift) * u, y = row * wide * u;
      const tone = tones[Math.floor(dice(seed + row * 31 + ((n * long + 48) % 48) / long * 7)() * tones.length)];
      g.fillStyle = tone;
      g.fillRect(x, y, long * u, wide * u);
      const mark = dice(row * 13 + seed + ((n * long + 48) % 48) / long);
      g.strokeStyle = '#6b43201c';
      g.lineWidth = Math.max(0.6, u * 0.09);
      for (let k = 0; k < 4; k++) {
        const gy = y + (0.3 + mark() * (wide - 0.6)) * u, bend = (mark() - 0.5) * u;
        g.beginPath(); g.moveTo(x, gy); g.bezierCurveTo(x + long * u * 0.3, gy + bend, x + long * u * 0.6, gy - bend, x + long * u, gy); g.stroke();
      }
      g.fillStyle = seam;
      g.fillRect(x, y, long * u, Math.max(0.8, u * 0.12));
      g.fillRect(x, y, Math.max(0.8, u * 0.12), wide * u);
    }
  }
  return c;
}
function herringbone(u, tones, seed = 3) {
  const W = 2 * u, c = canvas(16 * u, 16 * u), g = c.getContext('2d'), line = Math.max(0.8, u * 0.12);
  for (let j = 0; j < 8; j++) {
    for (let i = 0; i < 8; i++) {
      const k = (i - j + 8) % 8, flat = k < 4;
      const id = flat ? j : 8 + i;
      g.fillStyle = tones[Math.floor(dice(seed + id)() * tones.length)];
      g.fillRect(i * W, j * W, W, W);
      g.fillStyle = '#5c3d2050';
      if (flat) { g.fillRect(i * W, j * W, W, line); if (k === 0) g.fillRect(i * W, j * W, line, W); }
      else { g.fillRect(i * W, j * W, line, W); if (k === 7) g.fillRect(i * W, j * W, W, line); }
    }
  }
  return c;
}
function tiles(u, tones, { size = 6, grout = '#8d8a82', seed = 5, rough = 10 } = {}) {
  const c = canvas(24 * u, 24 * u), g = c.getContext('2d'), r = dice(seed), gap = Math.max(1, u * 0.2);
  g.fillStyle = grout;
  g.fillRect(0, 0, c.width, c.height);
  for (let y = 0; y < 24; y += size) {
    for (let x = 0; x < 24; x += size) {
      g.fillStyle = tones[Math.floor(r() * tones.length)];
      g.fillRect(x * u + gap / 2, y * u + gap / 2, size * u - gap, size * u - gap);
      g.fillStyle = '#ffffff26';
      g.fillRect(x * u + gap / 2, y * u + gap / 2, size * u - gap, Math.max(0.7, gap / 2));
    }
  }
  speckle(g, c.width, c.height, rough, seed, 2);
  return c;
}
function plain(u, tone, strength, seed, grain) {
  const c = canvas(24 * u, 24 * u), g = c.getContext('2d'), r = dice(seed);
  g.fillStyle = tone;
  g.fillRect(0, 0, c.width, c.height);
  for (let k = 0; k < 26; k++) {  // soft clouds, drawn over the edges so that they repeat
    const x = r() * c.width, y = r() * c.height, size = (2 + r() * 5) * u, dark = r() < 0.5;
    for (const dx of [-c.width, 0, c.width]) for (const dy of [-c.height, 0, c.height]) {
      const cloud = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, size);
      cloud.addColorStop(0, dark ? '#0000000d' : '#ffffff18');
      cloud.addColorStop(1, dark ? '#00000000' : '#ffffff00');
      g.fillStyle = cloud;
      g.fillRect(x + dx - size, y + dy - size, size * 2, size * 2);
    }
  }
  speckle(g, c.width, c.height, strength, seed, grain);
  return c;
}

const OAK = ['#dcbd90', '#d4b283', '#e1c69d', '#cfab7b'], ASH = ['#ddd2bf', '#d5c9b4', '#e3dacb', '#cfc2ab'], WALNUT = ['#b98e68', '#ae835d', '#c39a75', '#a97d58'];
export const FLOORS = {
  oak: { name: w('Oak'), make: (u) => wood(u, OAK) },
  ash: { name: w('Pale wood'), make: (u) => wood(u, ASH, { wide: 4, seed: 4, seam: '#6d5f4a4d' }), turn: 90 },
  walnut: { name: w('Dark wood'), make: (u) => wood(u, WALNUT, { seed: 9, seam: '#3f261366' }) },
  herringbone: { name: w('Herringbone'), make: (u) => herringbone(u, OAK), turn: 45 },
  tile: { name: w('Light tiles'), make: (u) => tiles(u, ['#dfe0dc', '#d9dad6', '#e4e4e0'], { size: 8, grout: '#a9aaa5', rough: 6 }) },
  stone: { name: w('Brown tiles'), make: (u) => tiles(u, ['#c9b496', '#c1ab8c', '#cfbca0', '#bda786'], { size: 6, grout: '#6e6252', rough: 16 }) },
  carpet: { name: w('Carpet'), make: (u) => plain(u, '#b9bcae', 26, 11, 1) },
  concrete: { name: w('Plain'), make: (u) => plain(u, '#cfcfc9', 7, 12, 2) },
  deck: { name: w('Decking'), make: (u) => wood(u, ['#b7aa98', '#ada08d', '#c0b4a3'], { wide: 3, long: 48, seam: '#2e2a24b0', seed: 6 }) },
};
const BY_TYPE = {
  living: 'oak', dining: 'herringbone', bedroom: 'carpet', kitchen: 'tile', bathroom: 'stone',
  hall: 'herringbone', office: 'ash', storage: 'concrete', balcony: 'deck',
};
const BY_NUMBER = ['oak', 'ash', 'herringbone', 'walnut', 'tile', 'carpet', 'stone'];
export const floorOf = (room) => (!room ? 'concrete' : FLOORS[room.floor] ? room.floor : BY_TYPE[room.type] ?? BY_NUMBER[(room.id - 1) % BY_NUMBER.length]);

const made = new Map();
function material(name, u) {
  const key = `${name}:${u}`;
  if (!made.has(key)) made.set(key, FLOORS[name].make(u));
  return made.get(key);
}
// A little piece of a floor, for lists.
const samples = new Map();
export function sample(name) {
  if (!samples.has(name)) {
    const c = canvas(72, 72), g = c.getContext('2d');
    const fill = g.createPattern(material(name, 5), 'repeat');
    fill.setTransform(new DOMMatrix().rotate(FLOORS[name].turn ?? 0));
    g.fillStyle = fill;
    g.fillRect(0, 0, 72, 72);
    samples.set(name, c.toDataURL());
  }
  return samples.get(name);
}

let dustTile = null;
function dust() {
  if (dustTile) return dustTile;
  const n = 240, c = canvas(n, n), g = c.getContext('2d'), r = dice(21), image = g.createImageData(n, n);
  // Two sizes of uneven patches, and fine grains.
  const patch = (step) => { const m = n / step, v = Array.from({ length: m * m }, r); return (x, y) => {
    const a = x / step, b = y / step, i = Math.floor(a), j = Math.floor(b), s = a - i, t = b - j, at = (p, q) => v[(q % m) * m + (p % m)];
    return (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t;
  }; };
  const large = patch(40), small = patch(8);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const a = 0.34 + large(x, y) * 0.3 + small(x, y) * 0.16 + (r() - 0.5) * 0.18;
      image.data.set([118, 110, 98, Math.max(0, Math.min(1, a)) * 255], (y * n + x) * 4);
    }
  }
  g.putImageData(image, 0, 0);
  return (dustTile = c);
}

const DAY = 86400000;
// How dusty a room is, 0 to 1, from when it was cleaned last. Never: not known.
const settled = (room, now) => (room.cleaned ? Math.min(0.85, Math.max(0, (now - room.cleaned) / DAY - 0.5) * 0.12) : 0);

// ── The picture ────────────────────────────────────────────────────────────
export class Floor {
  constructor(map) {
    this.map = map;
    const u = this.u = Math.max(2, Math.min(12, Math.floor(2048 / Math.max(map.w, map.h))));
    this.canvas = canvas(map.w * u, map.h * u);
    this.base = canvas(map.w * u, map.h * u);
    this.film = canvas(Math.ceil((map.w * u) / 2), Math.ceil((map.h * u) / 2));
    const { walls, things, near } = shape(map);
    const g = this.base.getContext('2d');
    this.rooms = new Map();  // each room's cells, as one path of rows
    for (let y = 0; y < map.h; y++) {
      for (let x = 0; x < map.w; x++) {
        const n = near[y * map.w + x];
        let end = x;
        while (end + 1 < map.w && near[y * map.w + end + 1] === n) end++;
        if (!this.rooms.has(n)) this.rooms.set(n, new Path2D());
        this.rooms.get(n).rect(x * u, (map.h - 1 - y) * u, (end + 1 - x) * u, u);
        x = end;
      }
    }
    const inside = outline([...walls, ...things]);
    for (const [n, path] of this.rooms) {
      const name = floorOf(map.rooms?.find((r) => r.id === n));
      const fill = g.createPattern(material(name, u), 'repeat');
      fill.setTransform(new DOMMatrix().rotate(FLOORS[name].turn ?? 0));
      g.fillStyle = fill;
      g.fill(path);
    }
    // The shadow of the walls on the floor: light comes from the upper left.
    const outside = new Path2D();
    outside.rect(map.left - 9e3, map.top - 9e3, map.w * map.cell + 18e3, map.h * map.cell + 18e3);
    outline([...walls, ...things], outside);
    g.save();
    this.place(g);
    g.clip(inside, 'evenodd');
    for (const [dx, dy, blur, colour] of [[0, 0, 3.5, '#2b20144d'], [1.5, 1.9, 2.2, '#2b201466']]) {
      Object.assign(g, { shadowColor: colour, shadowBlur: blur * u, shadowOffsetX: dx * u, shadowOffsetY: dy * u, fillStyle: '#000' });
      g.fill(outside, 'evenodd');
    }
    g.restore();
    // Nothing outside, but a little under the walls, so that no gap shows.
    const only = canvas(this.base.width, this.base.height), o = only.getContext('2d');
    this.place(o);
    o.fill(inside, 'evenodd');
    o.lineWidth = map.labels ? 110 : 50;
    o.stroke(inside);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(only, 0, 0);
    g.globalCompositeOperation = 'source-over';
  }

  // Millimetres of the map from here on, y up.
  place(g, scale = 1) {
    const k = (this.u / this.map.cell) * scale;
    g.setTransform(k, 0, 0, -k, -this.map.left * k, (this.map.top + this.map.h * this.map.cell) * k);
  }

  // What has been wiped: `path` by a run, `trail` by hand. Says if it changed.
  //   run: its rooms (all if none are named); playing: every floor is dusty;
  //   toy: wheels only, which leave tracks but do not clean; line: show the way.
  set({ path, trail, run, playing, toy, line } = {}) {
    const { map } = this, now = Date.now();
    const levels = new Map([...this.rooms.keys()].map((n) => {
      const room = map.rooms?.find((r) => r.id === n);
      let level = room ? settled(room, now) : 0;
      if (playing || (run && (!run.rooms?.length || run.rooms.includes(n)))) level = Math.max(level, 0.8);
      return [n, Math.round(level * 20) / 20];
    }));
    // What only grows is not painted all over again, but where it grew.
    const lines = path ?? [], tracks = trail ?? [];
    const rest = JSON.stringify([[...levels], toy, line, Boolean(run), lines[0]?.[0], tracks[0]]);
    const end = { lines: lines.length, points: lines.at(-1)?.length ?? 0, tracks: tracks.length, last: String([lines.at(-1)?.at(-1), tracks.at(-1)]) };
    const had = rest === this.rest ? this.end : null;
    if (had && had.lines === end.lines && had.points === end.points && had.tracks === end.tracks && had.last === end.last) return false;
    const grown = had && !line && end.lines === had.lines && end.points >= had.points && end.tracks >= had.tracks;
    this.rest = rest;
    this.end = end;
    const newLines = grown ? lines.slice(-1).map((l) => l.slice(Math.max(0, had.points - 2))) : lines;
    const newTracks = grown ? tracks.slice(Math.max(0, had.tracks - 3)) : tracks;

    const g = this.canvas.getContext('2d'), f = this.film.getContext('2d'), dusty = [...levels.values()].some(Boolean);
    if (dusty && !grown) this.settle(f, levels);
    if (dusty) {
      this.place(f, 0.5);
      Object.assign(f, { globalCompositeOperation: 'destination-out', lineCap: 'round', lineJoin: 'round', strokeStyle: '#000' });
      const wipe = (l, wide) => { f.lineWidth = wide; f.beginPath(); l.forEach(([x, y], i) => (i ? f.lineTo(x, y) : f.moveTo(x, y))); f.stroke(); };
      if (run) for (const l of newLines) if (l.length > 1) wipe(l, 290);
      if (newTracks.length > 1) {
        if (!toy) wipe(newTracks, 290);
        else for (const side of [-1, 1]) {  // the two wheels
          wipe(newTracks.map(([x, y], i) => {
            const [a, b] = newTracks[Math.max(0, i - 1)], [c, d] = newTracks[Math.min(newTracks.length - 1, i + 1)], n = Math.hypot(c - a, d - b) || 1;
            return [x - (side * 115 * (d - b)) / n, y + (side * 115 * (c - a)) / n];
          }), 34);
        }
      }
      f.setTransform(1, 0, 0, 1, 0, 0);
    }
    g.save();
    if (grown) {
      const points = [...newLines.flat(), ...newTracks], xs = points.map((q) => q[0]), ys = points.map((q) => q[1]);
      const k = this.u / map.cell, x0 = Math.floor((Math.min(...xs) - 350 - map.left) * k), y0 = Math.floor((map.top + map.h * map.cell - Math.max(...ys) - 350) * k);
      g.beginPath();
      g.rect(x0, y0, Math.ceil((Math.max(...xs) - Math.min(...xs) + 700) * k) + 1, Math.ceil((Math.max(...ys) - Math.min(...ys) + 700) * k) + 1);
      g.clip();
    }
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.drawImage(this.base, 0, 0);
    if (dusty) {
      g.globalCompositeOperation = 'source-atop';
      g.drawImage(this.film, 0, 0, this.film.width * 2, this.film.height * 2);
    }
    g.restore();
    if (line) {  // the way it went, while there is nothing to wipe
      this.place(g);
      Object.assign(g, { globalCompositeOperation: 'source-atop', lineCap: 'round', lineJoin: 'round', strokeStyle: '#ffffffc0', lineWidth: 34 });
      for (const l of lines) { g.beginPath(); l.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); }
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'source-over';
    }
    return true;
  }

  // A new layer of dust, each room as dusty as its level says.
  settle(f, levels) {
    const { map, u: k } = this;
    f.setTransform(1, 0, 0, 1, 0, 0);
    f.globalCompositeOperation = 'source-over';
    f.clearRect(0, 0, this.film.width, this.film.height);
    f.setTransform(0.5, 0, 0, 0.5, 0, 0);
    f.fillStyle = f.createPattern(dust(), 'repeat');
    for (const [n, rows] of this.rooms) { f.globalAlpha = levels.get(n); f.fill(rows); }
    f.globalAlpha = 1;
    // Crumbs and hairs, always in the same places.
    const r = dice(map.w + map.h), { near } = shape(map);
    f.lineCap = 'round';
    for (let i = 0; i < (map.w * map.h) / 26; i++) {
      const x = r() * map.w, y = r() * map.h, kind = r(), a = r() * 6.3, size = 0.12 + r() * 0.2;
      const level = levels.get(near[Math.floor(map.h - 1e-6 - y) * map.w + Math.floor(x)]) ?? 0;
      if (kind > level || (kind < 0.05 && level < 0.5)) continue;
      f.beginPath();
      if (kind < 0.05) {
        f.strokeStyle = '#3b332a80'; f.lineWidth = Math.max(0.7, k * 0.06);
        f.arc(x * k, y * k, k * (0.6 + size * 2), a, a + 1.2 + size * 5); f.stroke();
      } else { f.fillStyle = kind < 0.4 ? '#5a4c3aa6' : '#8d8371a6'; f.arc(x * k, y * k, k * size, 0, 7); f.fill(); }
    }
  }
}

// Where a room's name has the most room: the middle of the widest box shaped like
// a name that lies in the room, not far from the room's middle. In mm, by number.
const signs = new WeakMap();
export function signsOf(map) {
  if (signs.has(map)) return signs.get(map);
  const { w, h, labels } = map, out = new Map();
  for (const room of map.rooms) {
    const sum = new Uint32Array((w + 1) * (h + 1));  // cells of this room, below and left
    for (let y = 0; y < h; y++) for (let x = 0, row = 0; x < w; x++) {
      row += labels[y * w + x] === room.id ? 1 : 0;
      sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + row;
    }
    const fits = (x, y, half) => {
      const wide = Math.round(half * 1.9), x0 = x - wide, x1 = x + wide + 1, y0 = y - half, y1 = y + half + 1;
      if (x0 < 0 || y0 < 0 || x1 > w || y1 > h) return false;
      const n = sum[y1 * (w + 1) + x1] - sum[y0 * (w + 1) + x1] - sum[y1 * (w + 1) + x0] + sum[y0 * (w + 1) + x0];
      return n >= 0.96 * (x1 - x0) * (y1 - y0);
    };
    const mx = (room.at.x - map.left) / map.cell, my = (room.at.y - map.top) / map.cell;
    let best = -Infinity, at = null;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (labels[y * w + x] !== room.id) continue;
      const far = 0.12 * Math.hypot(x - mx, y - my);
      let half = Math.max(0, Math.ceil(best + far));
      if (!fits(x, y, half)) continue;
      while (fits(x, y, half + 1)) half++;
      if (half - far > best) { best = half - far; at = { x: map.left + (x + 0.5) * map.cell, y: map.top + (y + 0.5) * map.cell }; }
    }
    if (at) out.set(room.id, at);
  }
  signs.set(map, out);
  return out;
}
