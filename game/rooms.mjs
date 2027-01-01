// Rooms on a map: separating them on its own, splitting and merging them by
// hand, and turning them into rectangles the robot can be sent to clean.
// Cells are [column, row]; `labels` holds each cell's room number (0: none).
import { FLOOR } from './map.mjs';

// Doorways are 0.8 to 0.9 m wide; between furniture there is often little more.
export const PASSAGE = 1050;

const around = (i, w, h) => {
  const x = i % w, y = (i - x) / w, out = [];
  if (x > 0) out.push(i - 1);
  if (x < w - 1) out.push(i + 1);
  if (y > 0) out.push(i - w);
  if (y < h - 1) out.push(i + w);
  return out;
};

// The cells a line from a to b passes, thick enough that nothing slips through.
export function lineCells([ax, ay], [bx, by], w, h) {
  const out = new Set();
  const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 3));
  for (let s = 0; s <= steps; s++) {
    const x = Math.floor(ax + ((bx - ax) * s) / steps), y = Math.floor(ay + ((by - ay) * s) / steps);
    if (x >= 0 && y >= 0 && x < w && y < h) out.add(y * w + x);
  }
  // Fill the corners of diagonal steps, or rooms leak through them.
  for (const i of [...out]) {
    if (out.has(i + w + 1) && !out.has(i + 1) && !out.has(i + w)) out.add(i + 1);
    if (out.has(i + w - 1) && !out.has(i - 1) && !out.has(i + w)) out.add(i + w);
  }
  return out;
}

// How far each floor cell is from the nearest cell that is not floor.
function distances(mask, w, h) {
  const d = new Float32Array(w * h).map((_, i) => (mask[i] ? 1e9 : 0));
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  for (const dir of [1, -1]) {
    for (let k = 0; k < w * h; k++) {
      const i = dir === 1 ? k : w * h - 1 - k;
      if (!d[i]) continue;
      const x = i % w, y = (i - x) / w;
      d[i] = Math.min(d[i], at(x - dir, y) + 1, at(x, y - dir) + 1, at(x - dir, y - dir) + 1.4, at(x + dir, y - dir) + 1.4);
    }
  }
  return d;
}

// Fills floor cells that have no room from the rooms next to them.
export function fillGaps(labels, grid, w, h) {
  let edge = [];
  for (let i = 0; i < labels.length; i++) if (labels[i]) edge.push(i);
  while (edge.length) {
    const next = [];
    for (const i of edge) {
      for (const j of around(i, w, h)) {
        if (!labels[j] && grid[j] === FLOOR) { labels[j] = labels[i]; next.push(j); }
      }
    }
    edge = next;
  }
  return labels;
}

// The floor with its small holes closed: a chair leg or a missed spot must not
// look like a wall between two rooms. `most` in m².
export function closeHoles(grid, w, h, cell, most = 0.15) {
  const mask = Uint8Array.from(grid, (v) => (v === FLOOR ? 1 : 0));
  const seen = Uint8Array.from(mask);
  for (let i = 0; i < seen.length; i++) {
    if (seen[i]) continue;
    seen[i] = 1;
    const hole = [i];
    let outside = false;
    for (let k = 0; k < hole.length; k++) {
      const x = hole[k] % w, y = (hole[k] - x) / w;
      if (!x || !y || x === w - 1 || y === h - 1) outside = true;
      for (const j of around(hole[k], w, h)) if (!seen[j]) { seen[j] = 1; hole.push(j); }
    }
    if (!outside && hole.length * cell * cell <= most * 1e6) for (const j of hole) mask[j] = 1;
  }
  return mask;
}

// A map made while the robot drove has specks of floor that touch nothing: one
// this close (mm) to a room belongs to it, one further off to no room at all.
const NEAR = 200;

function placeSpecks(members, region, w, h, cell, least) {
  const small = [...members].filter(([, cells]) => cells.length < least);
  if (!small.length) return;
  const largest = [...members].sort((a, b) => b[1].length - a[1].length)[0][0];
  const specks = small.filter(([r]) => r !== largest);
  const speck = new Set(specks.map(([r]) => r));
  // Outwards from the rooms, through walls and gaps alike, as far as NEAR.
  const reached = new Int32Array(w * h).fill(-1);
  let edge = [];
  for (const [r, cells] of members) {
    if (!speck.has(r)) for (const i of cells) { reached[i] = r; edge.push(i); }
  }
  for (let step = 0; step < Math.round(NEAR / cell) && edge.length; step++) {
    const next = [];
    for (const i of edge) {
      for (const j of around(i, w, h)) if (reached[j] < 0) { reached[j] = reached[i]; next.push(j); }
    }
    edge = next;
  }
  for (const [r, cells] of specks) {
    const into = cells.map((i) => reached[i]).find((found) => found >= 0);
    for (const i of cells) region[i] = into ?? -1;
    if (into !== undefined) members.get(into).push(...cells);
    members.delete(r);
  }
}

// Rooms from the shape of the floor: a passage narrower than `passage` mm (a
// doorway) divides two rooms; a wider one does not. Doors drawn on the map
// always divide. Rooms are numbered from the largest.
export function separate({ grid, w, h, cell }, { doors = [], passage = PASSAGE, smallest = 1.5 } = {}) {
  const mask = closeHoles(grid, w, h, cell);
  for (const [a, b] of doors) for (const i of lineCells(a, b, w, h)) mask[i] = 0;
  const d = distances(mask, w, h);
  const order = [...mask.keys()].filter((i) => mask[i]).sort((a, b) => d[b] - d[a]);

  // Flood from the middles of the rooms outwards. Where two floods meet, the
  // distance there is half the width of the passage between them.
  const region = new Int32Array(w * h).fill(-1);
  const parent = [], peak = [];
  const root = (r) => { while (parent[r] !== r) r = parent[r] = parent[parent[r]]; return r; };
  for (const i of order) {
    const near = [...new Set(around(i, w, h).filter((j) => region[j] >= 0).map((j) => root(region[j])))];
    if (!near.length) {
      region[i] = parent.length;
      parent.push(parent.length);
      peak.push(d[i]);
      continue;
    }
    near.sort((a, b) => peak[b] - peak[a]);
    region[i] = near[0];
    for (const other of near.slice(1)) {
      const wide = d[i] * 2 * cell >= passage;
      const noNeck = peak[other] - d[i] <= 1.5;
      if (wide || noNeck) parent[other] = near[0];
    }
  }

  // Scraps join the neighbour they share the longest border with.
  const members = new Map();
  for (const i of order) {
    const r = root(region[i]);
    region[i] = r;
    if (!members.has(r)) members.set(r, []);
    members.get(r).push(i);
  }
  const least = (smallest * 1e6) / (cell * cell);
  for (const [r, cells] of [...members].sort((a, b) => a[1].length - b[1].length)) {
    if (cells.length >= least) continue;
    const border = new Map();
    for (const i of cells) {
      for (const j of around(i, w, h)) {
        if (region[j] >= 0 && region[j] !== r) border.set(region[j], (border.get(region[j]) ?? 0) + 1);
      }
    }
    const into = [...border].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (into === undefined) continue;
    for (const i of cells) region[i] = into;
    members.get(into).push(...cells);
    members.delete(r);
  }
  placeSpecks(members, region, w, h, cell, least);

  const labels = Buffer.alloc(w * h);
  [...members.values()].sort((a, b) => b.length - a.length).slice(0, 60)
    .forEach((cells, n) => { for (const i of cells) if (grid[i] === FLOOR) labels[i] = n + 1; });
  return fillGaps(labels, grid, w, h);  // the door lines themselves
}

export const roomIds = (labels) => [...new Set(labels)].filter(Boolean).sort((a, b) => a - b);
const freeId = (labels) => { const used = new Set(labels); let n = 1; while (used.has(n)) n++; return n; };

// Cuts a room along a line. Returns new labels and the new rooms' numbers, or
// null if the line does not cut it in two.
export function split(labels, grid, w, h, room, a, b) {
  // Reach a little further than drawn, so a line that stops short still cuts.
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const [ux, uy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  const cut = lineCells([a[0] - ux * 6, a[1] - uy * 6], [b[0] + ux * 6, b[1] + uy * 6], w, h);
  const out = Buffer.from(labels);
  const left = new Set();
  for (let i = 0; i < labels.length; i++) if (labels[i] === room && !cut.has(i)) left.add(i);
  const pieces = [];
  while (left.size) {
    const [first] = left;
    left.delete(first);
    const piece = [first];
    for (let k = 0; k < piece.length; k++) {
      for (const j of around(piece[k], w, h)) if (left.delete(j)) piece.push(j);
    }
    pieces.push(piece);
  }
  pieces.sort((x, y) => y.length - x.length);
  const real = pieces.filter((p, n) => n === 0 || p.length >= 20);
  if (real.length < 2) return null;
  for (let i = 0; i < out.length; i++) if (out[i] === room) out[i] = 0;
  const made = [];
  real.forEach((piece, n) => {
    const id = n === 0 ? room : freeId(out);
    if (n) made.push(id);
    for (const i of piece) out[i] = id;
  });
  fillGaps(out, grid, w, h);
  return { labels: out, made };
}

export function merge(labels, into, from) {
  return Buffer.from(labels.map((v) => (v === from ? into : v)));
}

// Gives the floor within `radius` cells of each point to a room (0: a new one).
export function paint(labels, grid, w, h, room, points, radius = 3) {
  const out = Buffer.from(labels);
  const id = room || freeId(labels);
  for (const [px, py] of points) {
    for (let y = Math.floor(py - radius); y <= py + radius; y++) {
      for (let x = Math.floor(px - radius); x <= px + radius; x++) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        if (Math.hypot(x + 0.5 - px, y + 0.5 - py) <= radius && grid[y * w + x] === FLOOR) out[y * w + x] = id;
      }
    }
  }
  return { labels: out, id };
}

// The largest rectangles that cover a mask, biggest first: [x0, y0, x1, y1)
export function rectangles(mask, w, h, { most = 8, smallest = 60, side = 5 } = {}) {
  const left = Uint8Array.from(mask);
  const out = [];
  while (out.length < most) {
    const tall = new Int32Array(w);
    let best = null;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) tall[x] = left[y * w + x] ? tall[x] + 1 : 0;
      const stack = [];
      for (let x = 0; x <= w; x++) {
        const now = x < w ? tall[x] : 0;
        let start = x;
        while (stack.length && stack.at(-1)[1] >= now) {
          const [from, height] = stack.pop();
          start = from;
          const area = height * (x - from);
          if (height >= side && x - from >= side && area > (best?.area ?? 0)) {
            best = { area, rect: [from, y - height + 1, x, y + 1] };
          }
        }
        stack.push([start, now]);
      }
    }
    if (!best || (best.area < smallest && out.length)) break;
    const [x0, y0, x1, y1] = best.rect;
    for (let y = y0; y < y1; y++) left.fill(0, y * w + x0, y * w + x1);
    out.push(best.rect);
  }
  return out;
}
