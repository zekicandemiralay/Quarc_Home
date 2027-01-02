// A pretend vacuum on this computer, speaking the real protocol, in a pretend
// flat of six rooms, with a pretend account that keeps its run logs and saved
// map. For the tests, and to try the app with no robot: node game/play.mjs --pretend
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import zlib from 'node:zlib';
import { decode, unpack } from './map.mjs';

const md5 = (b) => crypto.createHash('md5').update(b).digest();
export const TOKEN = '00112233445566778899aabbccddeeff';

// A map frame as the robot packs it.
export function mapFrame({ robot, dock = null, cell = 50, w, h, left, top, grid, path = '', extra = {}, type = 'I', mapId = 0, frameId = 0 }) {
  const head = Buffer.alloc(27);
  head.writeInt16LE(mapId, 0);
  head.writeInt16LE(frameId, 2);
  head.writeUInt8(type.charCodeAt(0), 4);
  const put = (at, v) => head.writeInt16LE(Math.round(v), at);
  [[5, robot], [11, dock]].forEach(([at, p]) => {
    put(at, p ? p.x : 32767); put(at + 2, p ? p.y : 32767); put(at + 4, p ? p.heading % 360 : 32767);
  });
  [cell, w, h, left, top].forEach((v, i) => put(17 + 2 * i, v));
  return zlib.deflateSync(Buffer.concat([head, Buffer.from(grid), Buffer.from(JSON.stringify({ tr: path, ...extra }))]))
    .toString('base64').replaceAll('/', '_').replaceAll('+', '-');
}

// The flat, in millimetres from its bottom left corner: what is in no room and
// no doorway is wall.
export const CELL = 50, W = 168, H = 128;  // 8.4 m by 6.4 m
export const START = { x: 350, y: 3300 };  // where the robot stands: at its dock, at the left end of the hall
const DOCK = { x: -200, y: 0, heading: 0 };  // from there: the dock is in front of it, facing it
const HALL = [100, 2600, 8300, 4000];
export const ROOMS = [  // [x0, y0, x1, y1], and where its doorway is (x from, x to)
  { rect: HALL },
  { rect: [100, 100, 4900, 2500], door: [2000, 2900] },    // living room
  { rect: [5000, 100, 8300, 2500], door: [6200, 7100] },   // kitchen
  { rect: [100, 4100, 3400, 6300], door: [1200, 2000] },   // bedroom
  { rect: [3500, 4100, 5400, 6300], door: [4000, 4800] },  // bathroom
  { rect: [5500, 4100, 8300, 6300], door: [6400, 7200] },  // office
];
const legs = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => [x, y, x + 50, y + 50]);
const THINGS = [
  [1200, 100, 3200, 950], ...legs(3500, 1300, 4300, 1900),   // sofa, coffee table
  [7700, 100, 8300, 2500], ...legs(5600, 900, 6500, 1600),   // kitchen units, table
  [2000, 4700, 3400, 6300], [3500, 5600, 5400, 6300],        // bed, bath
  [5500, 5700, 7000, 6300], ...legs(6000, 5200, 6300, 5450), // desk, chair
];

const inside = (x, y, [x0, y0, x1, y1]) => x >= x0 && x < x1 && y >= y0 && y < y1;
const doorway = ({ rect, door }) => (rect[1] > HALL[3]
  ? [door[0], HALL[3], door[1], rect[1]] : [door[0], rect[3], door[1], HALL[1]]);

// Each cell: its room's number (0: a wall or a thing).
export const FLAT = Uint8Array.from({ length: W * H }, (_, i) => {
  const x = ((i % W) + 0.5) * CELL, y = (Math.floor(i / W) + 0.5) * CELL;
  if (THINGS.some((o) => inside(x, y, o))) return 0;
  const n = ROOMS.findIndex((r) => inside(x, y, r.rect) || (r.door && inside(x, y, doorway(r))));
  return n + 1;
});
const cellAt = (x, y) => Math.floor(y / CELL) * W + Math.floor(x / CELL);
const near = (i, reach, visit) => {
  const cx = i % W, cy = Math.floor(i / W), r = Math.ceil(reach);
  for (let y = Math.max(0, cy - r); y <= Math.min(H - 1, cy + r); y++) {
    for (let x = Math.max(0, cx - r); x <= Math.min(W - 1, cx + r); x++) if (Math.hypot(x - cx, y - cy) <= reach) visit(y * W + x);
  }
};
// Where the middle of the robot fits.
const FITS = Uint8Array.from(FLAT, (v, i) => { let ok = v > 0; if (ok) near(i, 3.3, (j) => { ok &&= FLAT[j] > 0; }); return ok ? 1 : 0; });
export const open = (x, y) => x >= 0 && y >= 0 && x < W * CELL && y < H * CELL && FITS[cellAt(x, y)] === 1;

// What the real one puts on its map: the floor it was on or right beside, and
// a wall only here and there, where it touched one.
function notice(seen, x, y) {
  near(cellAt(x, y), 4.6, (i) => {
    if (FLAT[i]) seen[i] = 1;
    else if ((i * 7919) % 11 === 0) seen[i] = 2;
  });
}

// The way from one place to another, around walls and things.
function way(from, to) {
  const a = cellAt(...from), b = cellAt(...to), before = new Int32Array(W * H).fill(-1);
  before[a] = a;
  const todo = [a];
  for (let k = 0; k < todo.length && before[b] < 0; k++) {
    const i = todo[k];
    for (const j of [i + 1, i - 1, i + W, i - W]) if (FITS[j] && before[j] < 0) { before[j] = i; todo.push(j); }
  }
  if (before[b] < 0) return [];
  const out = [to];
  for (let i = before[b]; i !== a; i = before[i]) out.push([((i % W) + 0.5) * CELL, (Math.floor(i / W) + 0.5) * CELL]);
  return out.reverse();
}

// Back and forth over a rectangle, wherever the robot fits.
function sweep([x0, y0, x1, y1], step = 250) {
  const out = [];
  for (let y = y0 + 175, k = 0; y < y1; y += step, k++) {
    const line = [];
    for (let x = x0 + 25; x < x1; x += CELL) {
      if (!open(x, y)) continue;
      if (!open(x - CELL, y) || x - CELL < x0 || !open(x + CELL, y) || x + CELL >= x1) line.push([x, y]);
    }
    out.push(...(k % 2 ? line.reverse() : line));
  }
  return out;
}

const HOME = [START.x, START.y];
function route(places) {
  const out = [HOME];
  for (const p of [...places, HOME]) out.push(...way(out.at(-1), p));
  return out;
}
const everywhere = () => route([0, 3, 4, 5, 2, 1].flatMap((n) => sweep(ROOMS[n].rect)));
// Zones come in the map's coordinates, where the robot started at 0,0.
const through = (areas) => route(areas.flatMap(([x0, y0, x1, y1]) => sweep([x0 + START.x, y0 + START.y, x1 + START.x, y1 + START.y])));
const lengthOf = (points) => points.slice(1).reduce((n, p, i) => n + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0);

// seconds: how long any run takes, however far it goes. loss: the share of
// messages that never arrives. lag: how old, in ms, the map is that it sends.
// clock: how far its own clock is off, in ms.
export async function fakeRobot({ seconds = 45, loss = 0, lag = 0, clock = 0 } = {}) {
  const key = md5(Buffer.from(TOKEN, 'hex'));
  const iv = md5(Buffer.concat([key, Buffer.from(TOKEN, 'hex')]));
  const robot = {
    steers: [], hits: [], actions: [], custom: [], sent: [], runs: [],
    saved: null,            // the saved map, as a frame
    silent: false,          // answers nothing, as if out of reach
    caught: false,          // on something: it turns, but gets nowhere
    lost: false,            // does not find its dock
    noMaps: false,          // sends its map only as updates to the account, as the real one does after a while
    uploads: [],            // what the account has of them
    values: {
      '2.1': 6, '2.2': 0, '2.3': 1, '3.1': 92, '3.2': 1, '4.1': 0, '4.2': 0, '4.3': 0, '4.5': 2, '4.6': 0, '4.7': 0,
      '4.11': 0, '4.12': 0, '5.1': true, '5.2': '22:00', '5.3': '08:00', '6.8': '{"object_name":"pretend/maps"}',
      '7.1': 75, '8.1': 'Asia/Shanghai', '9.1': 112, '9.2': 38, '10.1': 16, '10.2': 8, '11.1': 79, '11.2': 118,
      '12.2': 42, '12.3': 2, '12.4': 9, '13.1': 0,
    },
    pose: { x: 0, y: 0, heading: 180 },
  };
  const logs = new Map();
  let seen = new Uint8Array(W * H);
  let trail = [];          // [x, y] of this run, in the map's coordinates
  let run = null;          // the run going on
  let frames = [], number = 0, runs = 0;  // as sent in this run
  let speed = [0, 0], moved = Date.now(), steered = 0, hurt = 0, homing = 0, savedSeen = null;

  const docked = () => {
    Object.assign(robot.values, { '2.1': 6, '2.2': 0, '3.2': 1, '4.7': 0 });
    robot.pose = { x: 0, y: 0, heading: 180 };
    homing = 0;
  };

  function track(x, y) {
    const last = trail.at(-1);
    notice(seen, x + START.x, y + START.y);
    if (!last || Math.hypot(x - last[0], y - last[1]) >= 100) trail.push([Math.round(x), Math.round(y)]);
  }

  function frame({ saved = false } = {}) {
    const known = saved ? savedSeen : seen;
    let c0 = W, r0 = H, c1 = -1, r1 = -1;
    for (let i = 0; i < known.length; i++) {
      if (!known[i]) continue;
      const c = i % W, r = Math.floor(i / W);
      c0 = Math.min(c0, c); c1 = Math.max(c1, c); r0 = Math.min(r0, r); r1 = Math.max(r1, r);
    }
    const dock = DOCK;
    const which = { mapId: runs, frameId: ++number };
    if (c1 < 0) return mapFrame({ ...which, robot: robot.pose, dock, w: 10, h: 10, left: 0, top: 0, grid: Buffer.alloc(100) });
    const w = c1 - c0 + 1, h = r1 - r0 + 1;
    const grid = Buffer.alloc(w * h);
    for (let row = 0; row < h; row++) {
      for (let col = 0; col < w; col++) {
        const i = (row + r0) * W + col + c0;
        if (known[i]) grid[row * w + col] = saved ? (known[i] === 1 ? FLAT[i] : 0x80) : known[i];
      }
    }
    const path = trail.length ? `S${trail[0]}${trail.slice(1).map((p, n) => `L${p[0] - trail[n][0]},${p[1] - trail[n][1]}`).join('')}` : '';
    return mapFrame({ ...which, robot: robot.pose, dock, w, h, left: c0 * CELL - START.x, top: r0 * CELL - START.y, grid,
      path: saved ? '' : path, extra: { timestamp_ms: Date.now() + clock, ...(saved && { seg_inf: {} }) } });
  }

  function begin(kind, points) {
    seen = savedSeen ? Uint8Array.from(savedSeen) : new Uint8Array(W * H);
    trail = [];
    told = { cells: new Uint8Array(W * H), points: 0 };
    robot.uploads = [];
    frames = [];
    number = 0;
    runs++;
    homing = 0;
    speed = [0, 0];
    run = { kind, points, length: lengthOf(points), gone: 0, passed: 0, leg: 1, clock: 0, at: Date.now(), started: Date.now(), paused: false };
    Object.assign(robot.values, { '2.1': 1, '3.2': 0, '4.7': 1, '4.2': 0, '4.3': 0 });
    track(0, 0);
  }

  function end(finished) {
    const was = run;
    run = null;
    let cells = 0;
    for (let i = 0; i < seen.length; i++) cells += seen[i] === 1 ? 1 : 0;
    const name = `pretend-${robot.runs.length + 1}`;
    logs.set(name, frame());
    robot.runs.unshift({
      start: was.started, end: Date.now(), minutes: Math.max(1, Math.round((Date.now() - was.started) / 60000)),
      area: Math.round(cells * 0.0025), finished, log: `${name},key`,
    });
    robot.values['4.7'] = 0;
    // As the real one seems to: a map is kept only from a run that finished.
    if (finished && was.kind !== 'zones' && robot.values['13.1']) savedSeen = Uint8Array.from(seen);
    if (savedSeen) robot.saved = frame({ saved: true });
    if (finished) docked();
  }

  // An update: how each cell changed since the map last sent, as the real one
  // uploads them.
  let told = { cells: new Uint8Array(W * H), points: 0 };
  function upload() {
    if (!run) return;
    let c0 = W, r0 = H, c1 = -1, r1 = -1;
    for (let i = 0; i < seen.length; i++) {
      if (seen[i] === told.cells[i]) continue;
      const c = i % W, r = Math.floor(i / W);
      c0 = Math.min(c0, c); c1 = Math.max(c1, c); r0 = Math.min(r0, r); r1 = Math.max(r1, r);
    }
    const w = c1 < 0 ? 0 : c1 - c0 + 1, h = c1 < 0 ? 0 : r1 - r0 + 1;
    const grid = Buffer.alloc(w * h);
    for (let row = 0; row < h; row++) {
      for (let col = 0; col < w; col++) {
        const i = (row + r0) * W + col + c0;
        grid[row * w + col] = (seen[i] - told.cells[i]) & 255;
      }
    }
    const more = trail.slice(told.points);
    const path = more.map((p, n) => `l${p[0]},${p[1]}`).join('');
    told = { cells: Uint8Array.from(seen), points: trail.length };
    robot.uploads.push({
      time: Math.floor(Date.now() / 1000),
      made: Date.now(),
      data: mapFrame({ type: 'P', mapId: runs, frameId: ++number, extra: { timestamp_ms: Date.now() + clock }, robot: robot.pose, w, h, left: w ? c0 * CELL - START.x : 0, top: h ? r0 * CELL - START.y : 0, grid, path }),
    });
  }

  // Brings the world up to now.
  function advance() {
    const now = Date.now(), dt = Math.min(now - moved, 500) / 1000;
    moved = now;
    if (run?.paused && steered > run.paused && now - steered < 5000) {
      // Steered in a paused run it says where it is, but notes no floor. It
      // stops when nothing more is said, and stands a second when it has hit
      // something, before it tries again.
      Object.assign(robot.values, { '2.1': 2, '4.1': 13 });
      run.at = now;
      if (now - steered > 600) speed = [0, 0];
      if (now < hurt) return;
      robot.pose.heading += speed[1] * dt * 0.93;
      const a = (robot.pose.heading * Math.PI) / 180;
      const x = robot.pose.x + speed[0] * dt * Math.cos(a), y = robot.pose.y + speed[0] * dt * Math.sin(a);
      if (robot.caught) return;
      if (open(x + START.x, y + START.y)) Object.assign(robot.pose, { x, y });
      else { robot.hits.push([now, Math.round(robot.pose.x), Math.round(robot.pose.y), speed[0]]); hurt = now + 1000; }
    } else if (run) {
      if (run.paused) Object.assign(robot.values, { '2.1': 3, '4.1': 1 });
      if (!run.paused) run.clock += now - run.at;
      run.at = now;
      const goal = Math.min(1, run.clock / (seconds * 1000)) * run.length;
      while (!run.paused && run.gone < goal) {
        run.gone = Math.min(goal, run.gone + 100);
        // Which piece of the way that is, from where it was before.
        let step;
        while (step = Math.hypot(run.points[run.leg][0] - run.points[run.leg - 1][0], run.points[run.leg][1] - run.points[run.leg - 1][1]),
          run.gone - run.passed > step && run.leg < run.points.length - 1) { run.passed += step; run.leg++; }
        const [a, b] = [run.points[run.leg - 1], run.points[run.leg]];
        const part = Math.min(1, (run.gone - run.passed) / (step || 1));
        robot.pose = {
          x: a[0] + (b[0] - a[0]) * part - START.x, y: a[1] + (b[1] - a[1]) * part - START.y,
          heading: Math.round((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI),
        };
        track(robot.pose.x, robot.pose.y);
      }
      robot.values['4.2'] = Math.floor(run.clock / 60000);
      robot.values['4.3'] = Math.round(run.gone / 5000);
      if (!run.paused && run.clock >= seconds * 1000) end(true);
    } else if (homing && now >= homing) {
      if (robot.lost) { homing = 0; robot.values['2.1'] = 2; } else docked();
    } else if (speed[0] || speed[1]) {
      robot.pose.heading += speed[1] * dt;
      const a = (robot.pose.heading * Math.PI) / 180;
      const x = robot.pose.x + speed[0] * dt * Math.cos(a), y = robot.pose.y + speed[0] * dt * Math.sin(a);
      // It stops at walls.
      if (open(x + START.x, y + START.y)) {
        robot.pose.x = x;
        robot.pose.y = y;
      }
      track(robot.pose.x, robot.pose.y);
    }
  }

  function act({ siid, aiid, in: args = [] }) {
    robot.actions.push([siid, aiid]);
    const arg = (piid) => args.find((a) => a.piid === piid)?.value;
    // Waiting for a mapping that never set off, it ignores other starts.
    const waiting = !run && robot.values['4.1'] === 21;
    if (waiting && ((siid === 2 && aiid === 1) || (siid === 4 && aiid === 1 && arg(1) !== 21))) return { code: 0, out: [] };
    if (waiting && siid === 2 && aiid === 2) Object.assign(robot.values, { '4.1': 6, '2.1': 6 });
    else if (siid === 2 && aiid === 1) {  // start, or go on after a pause
      if (run) { run.paused = false; robot.values['2.1'] = 1; } else begin(robot.values['2.3'] === 0 ? 'mapping' : 'all', everywhere());
    } else if (siid === 2 && aiid === 2) {
      speed = [0, 0];
      if (run) { run.paused ||= Date.now(); robot.values['2.1'] = 3; } else { robot.values['2.1'] = 2; homing = 0; }
    } else if (siid === 3) {
      speed = [0, 0];
      if (run) end(false);
      robot.values['2.1'] = 5;
      robot.values['3.2'] = 0;
      homing = Date.now() + (robot.lost ? 5000 : 1500);
    } else if (siid === 4 && aiid === 1) {
      const mode = arg(1), data = arg(10) && JSON.parse(arg(10));
      robot.custom.push([mode, data]);
      // Its own "map without cleaning" never sets off, as with the real one.
      if (mode === 21 && !run) Object.assign(robot.values, { '4.1': 21, '2.1': 2 });
      if (mode === 19) begin('zones', savedSeen ? through(data.areas) : route([[START.x + 400, START.y]]));
      // As the real one: without a map of its own it knows no way there, turns back
      // after some seconds, and the run counts as finished.
      if (mode === 19 && !savedSeen) robot.values['2.2'] = 47;
    } else if (siid === 4 && aiid === 2) {
      speed = [0, 0];
      if (run) end(false);
      homing = 0;
      robot.values['2.1'] = 2;
    } else if (siid === 6 && aiid === 2) {
      const data = JSON.parse(arg(4));
      robot.sent.push(data);
      if (data.cm) { savedSeen = null; robot.saved = null; }
    } else if (siid >= 9 && siid <= 11) {
      robot.values[`${siid}.1`] = siid === 11 ? 100 : 300;
      robot.values[siid === 11 ? '11.2' : `${siid}.2`] = siid === 11 ? 150 : 100;
      if (siid === 11) robot.values['11.1'] = 100;
    }
    return { code: 0, out: [] };
  }

  function answer(method, params) {
    advance();
    if (method === 'get_properties') return params.map((p) => ({ ...p, code: 0, value: robot.values[`${p.siid}.${p.piid}`] }));
    if (method === 'set_properties') {
      return params.map((p) => {
        if (p.siid === 4 && p.piid === 15) {
          const { spdv, spdw } = JSON.parse(p.value);
          if (!run || run.paused) speed = [spdv, spdw];
          robot.steers.push([spdv, spdw]);
          steered = Date.now();
          if (spdv || spdw) {
            homing = 0;
            if (robot.values['2.1'] === 6 || robot.values['2.1'] === 5) Object.assign(robot.values, { '2.1': 2, '3.2': 0 });
          }
        } else robot.values[`${p.siid}.${p.piid}`] = p.value;
        return { ...p, code: 0 };
      });
    }
    if (params.siid === 6 && params.aiid === 1) {
      if (robot.noMaps) return { code: 0, out: ['', '', Date.now()] };
      // Between runs the real one sends empty maps.
      if (run && lag) {
        frames.push({ t: Date.now(), map: frame() });
        return { code: 0, out: [frames.findLast((f) => f.t <= Date.now() - lag)?.map ?? '', '', Date.now()] };
      }
      const map = run || Date.now() - steered < 60000 ? frame()
        : mapFrame({ robot: robot.pose, dock: null, w: 10, h: 10, left: 0, top: 0, grid: Buffer.alloc(100) });
      return { code: 0, out: [map, '', Date.now()] };
    }
    return act(params);
  }

  // What the account would hand out.
  robot.cloud = {
    async runs(limit = 20) { advance(); return robot.runs.slice(0, limit); },
    async runMap(entry) { return decode(unpack(logs.get(entry.log.split(',')[0])), { saved: false }); },
    async savedMaps() { return robot.saved ? [decode(unpack(robot.saved), { saved: true })] : []; },
    async updates(from) { advance(); upload(); return robot.uploads.filter((u) => u.time >= from && u.made <= Date.now() - lag); },
  };

  const sock = dgram.createSocket('udp4');
  const start = Math.floor(Date.now() / 1000);
  sock.on('message', (msg, from) => {
    if (robot.silent || Math.random() < loss) return;
    const device = Buffer.from([0, 0, 0, 7]);
    const now = Buffer.alloc(4);
    now.writeUInt32BE(Math.floor(Date.now() / 1000) - start + 100);
    if (msg.length === 32) {
      return sock.send(Buffer.concat([msg.subarray(0, 8), device, now, Buffer.alloc(16, 0xff)]), from.port, from.address);
    }
    // As the real one does, ignore a message whose checksum is wrong.
    const sum = md5(Buffer.concat([msg.subarray(0, 16), Buffer.from(TOKEN, 'hex'), msg.subarray(32)]));
    if (!sum.equals(msg.subarray(16, 32))) return;
    const d = crypto.createDecipheriv('aes-128-cbc', key, iv);
    const { id, method, params } = JSON.parse(Buffer.concat([d.update(msg.subarray(32)), d.final()]).toString().replace(/\0+$/, ''));
    const c = crypto.createCipheriv('aes-128-cbc', key, iv);
    const body = Buffer.concat([c.update(JSON.stringify({ id, result: answer(method, params) })), c.final()]);
    const head = Buffer.from(msg.subarray(0, 16));
    head.writeUInt16BE(32 + body.length, 2);
    sock.send(Buffer.concat([head, md5(Buffer.concat([head, Buffer.from(TOKEN, 'hex'), body])), body]), from.port, from.address);
  });
  await new Promise((r) => sock.bind(0, '127.0.0.1', r));
  robot.config = { ip: '127.0.0.1', port: sock.address().port, token: TOKEN };
  robot.close = () => sock.close();
  return robot;
}
