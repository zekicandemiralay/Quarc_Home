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
export function mapFrame({ robot, dock = null, cell = 50, w, h, left, top, grid, path = '', extra = {} }) {
  const head = Buffer.alloc(27);
  head.writeUInt8('I'.charCodeAt(0), 4);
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
const CELL = 50, W = 168, H = 128;  // 8.4 m by 6.4 m
const DOCK = { x: 300, y: 3300 };   // against the left end of the hall
const HALL = [100, 2600, 8300, 4000];
export const ROOMS = [  // [x0, y0, x1, y1], and where its doorway is (x from, x to)
  { rect: HALL },
  { rect: [100, 100, 4900, 2500], door: [2000, 2900] },    // living room
  { rect: [5000, 100, 8300, 2500], door: [6200, 7100] },   // kitchen
  { rect: [100, 4100, 3400, 6300], door: [1200, 2000] },   // bedroom
  { rect: [3500, 4100, 5400, 6300], door: [4000, 4800] },  // bathroom
  { rect: [5500, 4100, 8300, 6300], door: [6400, 7200] },  // office
];
const OBSTACLES = [[600, 700, 2400, 1500], [6900, 900, 7700, 1600], [2200, 4900, 3300, 6200]];

const inside = (x, y, [x0, y0, x1, y1]) => x >= x0 && x < x1 && y >= y0 && y < y1;
const doorway = ({ rect, door }) => (rect[1] > HALL[3]
  ? [door[0], HALL[3], door[1], rect[1]] : [door[0], rect[3], door[1], HALL[1]]);

// Each cell: its room's number (0: wall or obstacle).
const FLAT = Uint8Array.from({ length: W * H }, (_, i) => {
  const x = ((i % W) + 0.5) * CELL, y = (Math.floor(i / W) + 0.5) * CELL;
  if (OBSTACLES.some((o) => inside(x, y, o))) return 0;
  const n = ROOMS.findIndex((r) => inside(x, y, r.rect) || (r.door && inside(x, y, doorway(r))));
  return n + 1;
});
const open = (x, y) => {
  const col = Math.floor(x / CELL), row = Math.floor(y / CELL);
  return col >= 0 && row >= 0 && col < W && row < H && FLAT[row * W + col] > 0;
};

// What the robot sees from a place: along each ray, up to the first wall.
function sight(seen, x, y) {
  if (!open(x, y)) return;
  for (let a = 0; a < 360; a += 1) {  // 1°: no gaps in a wall 2.6 m away
    const dx = Math.cos((a * Math.PI) / 180), dy = Math.sin((a * Math.PI) / 180);
    for (let r = 0; r < 2600; r += 25) {
      const col = Math.floor((x + dx * r) / CELL), row = Math.floor((y + dy * r) / CELL);
      if (col < 0 || row < 0 || col >= W || row >= H) break;
      seen[row * W + col] = 1;
      if (!FLAT[row * W + col]) break;
    }
  }
}

// Back and forth over a rectangle.
function sweep([x0, y0, x1, y1], step = 450, inset = 250) {
  const out = [];
  for (let y = y0 + inset, k = 0; y <= y1 - inset + 1; y += step, k++) {
    const line = [[x0 + inset, y], [Math.max(x0 + inset, x1 - inset), y]];
    out.push(...(k % 2 ? line.reverse() : line));
  }
  return out.length ? out : [[(x0 + x1) / 2, (y0 + y1) / 2]];
}

// From the hall into a room and back, doing `points` there.
function visit(room, points) {
  if (!room?.door) return points;
  const cx = (room.door[0] + room.door[1]) / 2, top = room.rect[1] > HALL[3];
  const hall = [cx, top ? HALL[3] - 300 : HALL[1] + 300], there = [cx, top ? room.rect[1] + 300 : room.rect[3] - 300];
  return [hall, there, ...points, there, hall];
}

const HOME = [DOCK.x, DOCK.y];
const everywhere = () => [HOME, ...sweep(HALL), ...[3, 4, 5, 2, 1].flatMap((n) => visit(ROOMS[n], sweep(ROOMS[n].rect))), HOME];
// Zones come in the map's coordinates, which have the dock at 0,0.
const through = (areas) => [HOME, ...areas.flatMap(([x0, y0, x1, y1]) => {
  const rect = [x0 + DOCK.x, y0 + DOCK.y, x1 + DOCK.x, y1 + DOCK.y];
  const room = ROOMS.find((r) => inside((rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2, r.rect));
  return visit(room, sweep(rect, 350, 150));
}), HOME];
const lengthOf = (points) => points.slice(1).reduce((n, p, i) => n + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0);

// seconds: how long any run takes, however far it goes.
export async function fakeRobot({ seconds = 45 } = {}) {
  const key = md5(Buffer.from(TOKEN, 'hex'));
  const iv = md5(Buffer.concat([key, Buffer.from(TOKEN, 'hex')]));
  const robot = {
    steers: [], actions: [], custom: [], sent: [], runs: [],
    saved: null,            // the saved map, as a frame
    silent: false,          // answers nothing, as if out of reach
    noFastMapping: false,   // ignores "map without cleaning", as some might
    values: {
      '2.1': 6, '2.2': 0, '2.3': 1, '3.1': 92, '3.2': 1, '4.1': 0, '4.2': 0, '4.3': 0, '4.5': 2, '4.6': 0, '4.7': 0,
      '4.11': 0, '4.12': 0, '5.1': true, '5.2': '22:00', '5.3': '08:00', '6.8': '{"object_name":"pretend/maps"}',
      '7.1': 75, '8.1': 'Asia/Shanghai', '9.1': 112, '9.2': 38, '10.1': 16, '10.2': 8, '11.1': 79, '11.2': 118,
      '12.2': 42, '12.3': 2, '12.4': 9, '13.1': 0,
    },
    pose: { x: 0, y: 0, heading: 0 },
  };
  const logs = new Map();
  let seen = new Uint8Array(W * H);
  let trail = [];          // [x, y] of this run, in the map's coordinates
  let run = null;          // the run going on
  let speed = [0, 0], moved = Date.now(), steered = 0, homing = 0, savedSeen = null;

  const docked = () => {
    Object.assign(robot.values, { '2.1': 6, '3.2': 1, '4.7': 0 });
    robot.pose = { x: 0, y: 0, heading: 0 };
    homing = 0;
  };

  const look = (x, y) => sight(seen, x, y);

  function track(x, y) {
    const last = trail.at(-1);
    if (last && Math.hypot(x - last[0], y - last[1]) < 150) return;
    trail.push([Math.round(x), Math.round(y)]);
    look(x + DOCK.x, y + DOCK.y);
  }

  function frame({ saved = false } = {}) {
    const known = saved ? savedSeen : seen;
    let c0 = W, r0 = H, c1 = -1, r1 = -1;
    for (let i = 0; i < known.length; i++) {
      if (!known[i]) continue;
      const c = i % W, r = Math.floor(i / W);
      c0 = Math.min(c0, c); c1 = Math.max(c1, c); r0 = Math.min(r0, r); r1 = Math.max(r1, r);
    }
    const dock = { x: 0, y: 0, heading: 0 };
    if (c1 < 0) return mapFrame({ robot: robot.pose, dock, w: 10, h: 10, left: 0, top: 0, grid: Buffer.alloc(100) });
    const w = c1 - c0 + 1, h = r1 - r0 + 1;
    const grid = Buffer.alloc(w * h);
    for (let row = 0; row < h; row++) {
      for (let col = 0; col < w; col++) {
        const i = (row + r0) * W + col + c0;
        if (known[i]) grid[row * w + col] = saved ? FLAT[i] || 0x80 : FLAT[i] ? 1 : 2;
      }
    }
    const path = trail.length ? `S${trail[0]}${trail.slice(1).map((p, n) => `L${p[0] - trail[n][0]},${p[1] - trail[n][1]}`).join('')}` : '';
    return mapFrame({ robot: robot.pose, dock, w, h, left: c0 * CELL - DOCK.x, top: r0 * CELL - DOCK.y, grid,
      path: saved ? '' : path, extra: saved ? { seg_inf: {} } : {} });
  }

  function begin(kind, points) {
    seen = savedSeen ? Uint8Array.from(savedSeen) : new Uint8Array(W * H);
    trail = [];
    homing = 0;
    speed = [0, 0];
    run = { kind, points, length: lengthOf(points), gone: 0, clock: 0, at: Date.now(), started: Date.now(), paused: false };
    Object.assign(robot.values, { '2.1': 1, '3.2': 0, '4.7': 1, '4.2': 0, '4.3': 0 });
    track(0, 0);
  }

  function end(finished) {
    const was = run;
    run = null;
    let cells = 0;
    for (let i = 0; i < seen.length; i++) cells += seen[i] && FLAT[i] ? 1 : 0;
    const name = `pretend-${robot.runs.length + 1}`;
    logs.set(name, frame());
    robot.runs.unshift({
      start: was.started, end: Date.now(), minutes: Math.max(1, Math.round((Date.now() - was.started) / 60000)),
      area: Math.round(cells * 0.0025), finished, log: `${name},key`,
    });
    robot.values['4.7'] = 0;
    // As the real one seems to: a map is kept only from a run that finished.
    if (finished && was.kind === 'mapping' && robot.values['13.1']) savedSeen = Uint8Array.from(seen);
    if (savedSeen) robot.saved = frame({ saved: true });
    if (finished) docked();
  }

  // Brings the world up to now.
  function advance() {
    const now = Date.now(), dt = Math.min(now - moved, 500) / 1000;
    moved = now;
    if (run) {
      if (!run.paused) run.clock += now - run.at;
      run.at = now;
      const goal = Math.min(1, run.clock / (seconds * 1000)) * run.length;
      while (!run.paused && run.gone < goal) {
        run.gone = Math.min(goal, run.gone + 100);
        let left = run.gone, i = 1, step = 0;
        for (; i < run.points.length - 1; i++) {
          step = Math.hypot(run.points[i][0] - run.points[i - 1][0], run.points[i][1] - run.points[i - 1][1]);
          if (left <= step) break;
          left -= step;
        }
        const [a, b] = [run.points[i - 1], run.points[i]];
        const part = Math.min(1, left / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1));
        robot.pose = {
          x: a[0] + (b[0] - a[0]) * part - DOCK.x, y: a[1] + (b[1] - a[1]) * part - DOCK.y,
          heading: Math.round((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI),
        };
        track(robot.pose.x, robot.pose.y);
      }
      robot.values['4.2'] = Math.floor(run.clock / 60000);
      robot.values['4.3'] = Math.round(run.gone / 4000);
      if (!run.paused && run.clock >= seconds * 1000) end(true);
    } else if (homing && now >= homing) {
      docked();
    } else if (speed[0] || speed[1]) {
      robot.pose.heading += speed[1] * dt;
      const a = (robot.pose.heading * Math.PI) / 180;
      const x = robot.pose.x + speed[0] * dt * Math.cos(a), y = robot.pose.y + speed[0] * dt * Math.sin(a);
      // It stops at walls.
      if ([[0, 0], [150, 0], [-150, 0], [0, 150], [0, -150]].every(([dx, dy]) => open(x + DOCK.x + dx, y + DOCK.y + dy))) {
        robot.pose.x = x;
        robot.pose.y = y;
      }
      track(robot.pose.x, robot.pose.y);
    }
  }

  function act({ siid, aiid, in: args = [] }) {
    robot.actions.push([siid, aiid]);
    const arg = (piid) => args.find((a) => a.piid === piid)?.value;
    if (siid === 2 && aiid === 1) {  // start, or go on after a pause
      if (run) { run.paused = false; robot.values['2.1'] = 1; } else begin(robot.values['2.3'] === 0 ? 'mapping' : 'all', everywhere());
    } else if (siid === 2 && aiid === 2) {
      speed = [0, 0];
      if (run) { run.paused = true; robot.values['2.1'] = 3; } else { robot.values['2.1'] = 2; homing = 0; }
    } else if (siid === 3) {
      speed = [0, 0];
      if (run) end(false);
      robot.values['2.1'] = 5;
      robot.values['3.2'] = 0;
      homing = Date.now() + 1500;
    } else if (siid === 4 && aiid === 1) {
      const mode = arg(1), data = arg(10) && JSON.parse(arg(10));
      robot.custom.push([mode, data]);
      if (mode === 21 && !robot.noFastMapping) begin('mapping', everywhere());
      if (mode === 19) begin('zones', through(data.areas));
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
          speed = [spdv, spdw];
          robot.steers.push([spdv, spdw]);
          if (spdv || spdw) {
            steered = Date.now();
            homing = 0;
            if (robot.values['2.1'] === 6 || robot.values['2.1'] === 5) Object.assign(robot.values, { '2.1': 2, '3.2': 0 });
          }
        } else robot.values[`${p.siid}.${p.piid}`] = p.value;
        return { ...p, code: 0 };
      });
    }
    if (params.siid === 6 && params.aiid === 1) {
      // Between runs the real one sends empty maps.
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
  };

  const sock = dgram.createSocket('udp4');
  const start = Math.floor(Date.now() / 1000);
  sock.on('message', (msg, from) => {
    if (robot.silent) return;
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
