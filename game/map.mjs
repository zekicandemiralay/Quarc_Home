// Reads a map frame of a Dreame robot: a 27 byte header, one byte per cell, then
// JSON with the path driven. Packed with zlib, then base64 with - and _.
// Lengths are millimetres; x and y as on paper (y up).
import zlib from 'node:zlib';

const NONE = 32767;

export function readMap(data) {
  // A frame with ",key" behind it is encrypted: this robot's are not.
  if (typeof data !== 'string' || data.length < 40 || data.includes(',')) return null;
  let raw;
  try {
    raw = zlib.inflateSync(Buffer.from(data.replaceAll('_', '/').replaceAll('-', '+'), 'base64'));
  } catch {
    return null;
  }
  if (raw.length < 27) return null;
  const i16 = (at) => raw.readInt16LE(at);
  const [cell, w, h, left, top] = [i16(17), i16(19), i16(21), i16(23), i16(25)];
  if (w < 0 || h < 0 || raw.length < 27 + w * h) return null;
  let extra = {};
  try { extra = JSON.parse(raw.subarray(27 + w * h).toString('utf8')); } catch { /* none */ }
  const place = (at) => (i16(at) === NONE ? null : { x: i16(at), y: i16(at + 2), heading: i16(at + 4) });
  return {
    robot: place(5),
    dock: place(11),
    cell, w, h, left, top,
    // The low two bits say what a cell is: 1 floor, 2 wall.
    grid: Buffer.from(raw.subarray(27, 27 + w * h).map((v) => v & 3)),
    path: readPath(extra.tr || ''),
  };
}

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
