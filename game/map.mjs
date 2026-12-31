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
    // A working map: the low two bits say what the cell is.
    for (let i = 0; i < cells.length; i++) grid[i] = (cells[i] & 3) === 3 ? FLOOR : cells[i] & 3;
  }

  const map = {
    type: String.fromCharCode(raw[4]), mapId: i16(0), frameId: i16(2), time: extra.timestamp_ms ?? 0,
    robot: extra.nr ? null : place(5), dock: extra.nc ? null : place(11),
    cell, w, h, left, top, grid, labels,
    path: readPath(extra.tr || ''),
    walls: rects(extra.vw?.line), noGo: rects(extra.vw?.rect), noMop: rects(extra.vw?.mop),
    roomNames: roomNames(extra.seg_inf),
    saved: null,
  };
  if (extra.rism) map.saved = decode(unpack(extra.rism), { saved: true });
  return map;
}

export const readMap = (data, key) => decode(unpack(data, key));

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

// "S0,0L103,0L0,151": L goes on from the last point, any other letter starts a
// new line at the point given. Returns lines, each a list of [x, y].
export function readPath(text) {
  const lines = [];
  let at = null;
  for (const [, op, a, b] of text.matchAll(/([A-Za-z])(-?\d+),(-?\d+)/g)) {
    if (op === 'L' && at) {
      at = [at[0] + Number(a), at[1] + Number(b)];
      lines.at(-1).push(at);
    } else {
      at = [Number(a), Number(b)];
      lines.push([at]);
    }
  }
  return lines;
}
