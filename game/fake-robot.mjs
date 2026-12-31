// A pretend vacuum on this computer, speaking the real protocol, in a small room.
// For the tests, and to try the game with no robot: node game/play.mjs --pretend
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import zlib from 'node:zlib';

const md5 = (b) => crypto.createHash('md5').update(b).digest();
export const TOKEN = '00112233445566778899aabbccddeeff';

// A map frame as the robot packs it.
export function mapFrame({ robot, dock = null, cell = 50, w, h, left, top, grid, path = '' }) {
  const head = Buffer.alloc(27);
  head.writeUInt8('I'.charCodeAt(0), 4);
  const put = (at, v) => head.writeInt16LE(Math.round(v), at);
  [[5, robot], [11, dock]].forEach(([at, p]) => {
    put(at, p ? p.x : 32767); put(at + 2, p ? p.y : 32767); put(at + 4, p ? p.heading % 360 : 32767);
  });
  [cell, w, h, left, top].forEach((v, i) => put(17 + 2 * i, v));
  return zlib.deflateSync(Buffer.concat([head, Buffer.from(grid), Buffer.from(JSON.stringify({ tr: path }))]))
    .toString('base64').replaceAll('/', '_').replaceAll('+', '-');
}

export async function fakeRobot() {
  const key = md5(Buffer.from(TOKEN, 'hex'));
  const iv = md5(Buffer.concat([key, Buffer.from(TOKEN, 'hex')]));
  const robot = {
    steers: [], actions: [],
    silent: false,  // answers nothing, as if out of reach
    values: { '2.1': 2, '2.2': 0, '2.3': 1, '3.1': 87 },
    pose: { x: 0, y: 0, heading: 90 },
  };
  // A room 3 m by 2.4 m around the start, with a box in it.
  const [w, h, left, top] = [60, 48, -1500, -1200];
  const grid = Array.from({ length: w * h }, (_, i) => {
    const col = i % w, row = Math.floor(i / w);
    const wall = !col || !row || col === w - 1 || row === h - 1 || (col > 40 && col < 48 && row > 30 && row < 38);
    return wall ? 2 : 1;
  });
  let speed = [0, 0], moved = Date.now();
  const move = () => {
    const seconds = Math.min(Date.now() - moved, 500) / 1000;
    moved = Date.now();
    robot.pose.heading += speed[1] * seconds;
    const a = (robot.pose.heading * Math.PI) / 180;
    robot.pose.x = Math.max(-1300, Math.min(1300, robot.pose.x + speed[0] * seconds * Math.cos(a)));
    robot.pose.y = Math.max(-1000, Math.min(1000, robot.pose.y + speed[0] * seconds * Math.sin(a)));
  };

  function answer(method, params) {
    move();
    if (method === 'get_properties') return params.map((p) => ({ ...p, code: 0, value: robot.values[`${p.siid}.${p.piid}`] }));
    if (method === 'set_properties') {
      return params.map((p) => {
        if (p.siid === 4 && p.piid === 15) {
          const { spdv, spdw } = JSON.parse(p.value);
          speed = [spdv, spdw];
          robot.steers.push([spdv, spdw]);
        } else robot.values[`${p.siid}.${p.piid}`] = p.value;
        return { ...p, code: 0 };
      });
    }
    const { siid, aiid } = params;
    if (siid === 6) {
      return { code: 0, out: [mapFrame({ robot: robot.pose, dock: { x: 0, y: -900, heading: 0 }, w, h, left, top, grid,
        path: `S0,0L0,200L200,0` }), '', Date.now()] };
    }
    robot.actions.push([siid, aiid]);
    robot.values['2.1'] = siid === 3 ? 5 : aiid === 1 ? 1 : 2;
    speed = [0, 0];
    return { code: 0, out: [] };
  }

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
