// Reads the maps of a Dreame robot. A map is a 27 byte header, one byte per
// cell, then JSON (path, walls, rooms...). It is packed with zlib and base64
// with - and _; the logs kept in the account are encrypted too.
// Lengths are millimetres; x and y as on paper (y up); row 0 is the lowest y.
import crypto from 'node:crypto';
import zlib from 'node:zlib';

export const UNKNOWN = 0, FLOOR = 1, WALL = 2;
const NONE = 32767;
// A constant of this robot model (p2140o), not a secret of anyone's account: it
// is published in Tasshack/dreame-vacuum (MIT). With the key that comes with a
// log's name, it opens the log.
const MODEL_IV = '8qnS9dqgT3CppGe1';

// The bytes of a packed map, or null. `key` is what follows a comma in a name.
export function unpack(text, key) {
  if (typeof text !== 'string') return null;
  const [body, tail] = text.split(',');
  if (body.length < 40) return null;
  try {
    let bytes = Buffer.from(body.replaceAll('_', '/').replaceAll('-', '+'), 'base64');
    const secret = key ?? tail;
    if (secret) {
      const aes = crypto.createHash('sha256').update(secret).digest('hex').slice(0, 32);
      const d = crypto.createDecipheriv('aes-256-cbc', Buffer.from(aes), Buffer.from(MODEL_IV));
      bytes = Buffer.concat([d.update(bytes), d.final()]);
    }
    return zlib.inflateSync(bytes);
  } catch {
    return null;
  }
}

const rects = (list) => (Array.isArray(list) ? list : []).filter((r) => r?.length >= 4)
  .map(([x0, y0, x1, y1]) => ({ x0, y0, x1, y1 }));

function roomNames(info) {
  const names = {};
  for (const [id, v] of Object.entries(info ?? {})) {
    if (v?.name) names[id] = Buffer.from(v.name, 'base64').toString('utf8');
  }
  return names;
}

// A working map: the low two bits say what the cell is.
const kind = (v) => ((v & 3) === 3 ? FLOOR : v & 3);

// A map the robot has saved says so by what it lacks: no status, not a log.
export function decode(raw, { saved } = {}) {
  if (!raw || raw.length < 27) return null;
  const i16 = (at) => raw.readInt16LE(at);
  const [cell, w, h, left, top] = [i16(17), i16(19), i16(21), i16(23), i16(25)];
  if (cell <= 0 || w < 0 || h < 0 || raw.length < 27 + w * h) return null;
  let extra = {};
  try { extra = JSON.parse(raw.subarray(27 + w * h).toString('utf8')); } catch { /* none */ }
  const place = (at) => (i16(at) === NONE ? null : { x: i16(at), y: i16(at + 2), heading: i16(at + 4) });
  const isSaved = saved ?? (extra.ris === undefined && !extra.iscleanlog && Boolean(extra.seg_inf || extra.vw));

  const cells = raw.subarray(27, 27 + w * h);
  const grid = Buffer.alloc(w * h);
  let labels = null;
  if (isSaved) {
    // A saved map: the top bit is a wall, the low six the room.
    labels = Buffer.alloc(w * h);
    for (let i = 0; i < cells.length; i++) {
      const v = cells[i];
      if (v & 0x80) grid[i] = WALL;
      else if (v & 0x3f) { grid[i] = FLOOR; labels[i] = v & 0x3f; }
    }
  } else {
    for (let i = 0; i < cells.length; i++) grid[i] = kind(cells[i]);
  }

  const map = {
    type: String.fromCharCode(raw[4]), mapId: i16(0), frameId: i16(2), time: extra.timestamp_ms ?? 0,
    robot: extra.nr ? null : place(5), dock: extra.nc ? null : place(11),
    cell, w, h, left, top, grid, labels,
    cells: isSaved ? null : Buffer.from(cells),  // as sent: what updates are added to
    path: readPath(extra.tr || ''),
    walls: rects(extra.vw?.line), noGo: rects(extra.vw?.rect), noMop: rects(extra.vw?.mop),
    roomNames: roomNames(extra.seg_inf),
    saved: null,
  };
  if (extra.rism) map.saved = decode(unpack(extra.rism), { saved: true });
  return map;
}

export const readMap = (data, key) => decode(unpack(data, key));

// Between whole maps the robot sends updates: for the cells that changed, how
// much each went up or down (one byte), in a rectangle of their own, with the
// new stretch of its path. Returns `base` with the update added, or null if it
// is not one, or not newer. Without a base of the same map it starts from
// nothing. Some updates get lost on the way, and then a cell can be counted
// down from less than it had: it is taken for floor if it went down by one.
export function addUpdate(base, raw) {
  const frame = decode(raw, { saved: false });
  if (frame?.type !== 'P') return null;
  const same = base?.cells && base.mapId === frame.mapId && base.cell === frame.cell;
  if (same && frame.frameId <= base.frameId) return null;
  const old = same ? base : { ...frame, w: 0, h: 0, cells: Buffer.alloc(0), path: [], robot: null, dock: null };
  const { cell } = frame, changed = frame.w * frame.h > 0;
  const grown = (take, a, b) => (!old.w ? b : changed ? take(a, b) : a);
  const left = grown(Math.min, old.left, frame.left), top = grown(Math.min, old.top, frame.top);
  const w = (grown(Math.max, old.left + old.w * cell, frame.left + frame.w * cell) - left) / cell;
  const h = (grown(Math.max, old.top + old.h * cell, frame.top + frame.h * cell) - top) / cell;
  const cells = Buffer.alloc(w * h);
  const ox = Math.round((old.left - left) / cell), oy = Math.round((old.top - top) / cell);
  for (let y = 0; y < old.h; y++) old.cells.copy(cells, (y + oy) * w + ox, y * old.w, (y + 1) * old.w);
  const fx = Math.round((frame.left - left) / cell), fy = Math.round((frame.top - top) / cell);
  const deltas = raw.subarray(27, 27 + frame.w * frame.h);
  for (let i = 0; i < deltas.length; i++) {
    if (!deltas[i]) continue;
    const at = (Math.floor(i / frame.w) + fy) * w + (i % frame.w) + fx;
    const by = deltas.readInt8(i), value = cells[at] + by;
    cells[at] = value >= 0 ? value : by === -1 ? FLOOR : UNKNOWN;
  }
  const grid = Buffer.alloc(w * h);
  for (let i = 0; i < cells.length; i++) grid[i] = kind(cells[i]);
  let more = '';
  try { more = JSON.parse(raw.subarray(27 + deltas.length).toString('utf8')).tr || ''; } catch { /* no path with it */ }
  return {
    ...old, type: 'P', mapId: frame.mapId, frameId: frame.frameId, time: frame.time, cell, w, h, left, top, cells, grid,
    robot: frame.robot ?? old.robot, dock: frame.dock ?? old.dock,
    path: readPath(more, old.path),
  };
}

// The list of saved maps the account keeps: {mapstr: [{map, name}], curr_id}.
export function readMapList(list) {
  return (list?.mapstr ?? [])
    .map((entry) => {
      const map = decode(unpack(entry.map), { saved: true });
      return map && { ...map, name: entry.name || '' };
    })
    .filter(Boolean);
}

export const floorCells = (map) => (map ? map.grid.reduce((n, v) => n + (v === FLOOR), 0) : 0);
export const floorArea = (map) => (map ? (floorCells(map) * map.cell * map.cell) / 1e6 : 0);  // m²

// "S0,0L103,0L0,151": L goes on by so much from the last point, l goes on to the
// point given (an update does, from the path before it), any other letter starts
// a new line there. Returns lines, each a list of [x, y], after those in `before`.
export function readPath(text, before = []) {
  const lines = before.map((line) => [...line]);
  let at = lines.at(-1)?.at(-1) ?? null;
  for (const [, op, a, b] of text.matchAll(/([A-Za-z])(-?\d+),(-?\d+)/g)) {
    if ((op === 'L' || op === 'l') && at) {
      at = op === 'L' ? [at[0] + Number(a), at[1] + Number(b)] : [Number(a), Number(b)];
      lines.at(-1).push(at);
    } else {
      at = [Number(a), Number(b)];
      lines.push([at]);
    }
  }
  return lines;
}
