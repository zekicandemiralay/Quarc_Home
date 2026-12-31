// The game's server: turns what the page asks for into messages to the robot,
// and tells the page what the robot says. It runs on the home network.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { readMap } from './map.mjs';
import { qr } from './qr.mjs';

// [forward, turning] at full stick. The protocol allows up to 600 and 360.
export const SPEEDS = { slow: [60, 30], normal: [150, 60], fast: [300, 90] };
// Suction while driving: the lowest for the toy car (it has no "off").
export const MODES = { toy: 0, clean: 2 };
const STATES = { 1: 'cleaning', 2: 'ready', 3: 'paused', 4: 'error', 5: 'going home', 6: 'on the dock', 7: 'cleaning' };

const STEER_EVERY = 250;   // ms between steering messages
const HELD = 600;          // ms a stick position counts without being repeated
const ZEROS = 3;           // "stop" is said this often, as a message can be lost

// phone: this computer's address on the home network, to offer as a QR code.
export async function startGame({ robot, did = 'vacuum', port = 4120, host = '127.0.0.1', phone = null, key, log = () => {} }) {
  const page = fs.readFileSync(new URL('./index.html', import.meta.url));
  const state = {
    speed: 'slow', mode: 'toy', status: null, fault: 0, battery: null, error: null,
    map: null, pose: null, estimated: false, mapAt: 0,
  };
  let stick = { drive: 0, turn: 0, at: 0 };
  let zerosLeft = 0;      // "stand still" yet to be said
  let steering = false;   // a steering message is on its way
  let told = [0, 0];      // the speeds the robot was last told
  let toldAt = 0;
  let closed = false;
  let suctionBefore = null;
  let lastFix = '';
  let phoneUrl = null;

  const props = (ids) => ids.map(([siid, piid]) => ({ did, siid, piid }));
  const set = (siid, piid, value) => robot.call('set_properties', [{ did, siid, piid, value }], 1000);
  const action = (siid, aiid, args = []) => robot.call('action', { did, siid, aiid, in: args }, 3000);
  const steer = (spdv, spdw) => set(4, 15,
    `{"spdv":${spdv},"spdw":${spdw},"audio":"false","random":${crypto.randomInt(65535)}}`);

  // Where the robot probably is, from what it was told, until it says itself.
  function guess(v, w, seconds) {
    const p = state.pose;
    if (!p) return;
    p.heading += w * seconds;
    const a = (p.heading * Math.PI) / 180;
    p.x += v * seconds * Math.cos(a);
    p.y += v * seconds * Math.sin(a);
    state.estimated = true;
  }

  async function drive() {
    if (steering) return;
    const held = Date.now() - stick.at < HELD && (stick.drive || stick.turn) && state.status !== 4;
    if (!held && !zerosLeft) return;
    const [speed, turn] = SPEEDS[state.speed];
    const v = held ? Math.round(stick.drive * speed) : 0;
    const w = held ? Math.round(-stick.turn * turn) : 0;  // the robot turns left for +
    // A change is sent at once, the same again only so often.
    const now = Date.now();
    if (v === told[0] && w === told[1] && now - toldAt < STEER_EVERY) return;
    const starting = held && !zerosLeft;
    // Owed before sending: the robot may move even if its answer gets lost.
    if (held) zerosLeft = ZEROS;
    if (told[0] || told[1]) guess(...told, Math.min(now - toldAt, 500) / 1000);
    told = [v, w];
    toldAt = now;
    steering = true;
    try {
      // Steering takes over from a clean or a trip home.
      if (starting && [1, 5, 7].includes(state.status)) await action(2, 2);
      await steer(v, w);
      // (Go home or Clean may have set this to 0 while the message was out.)
      if (!held) zerosLeft = Math.max(0, zerosLeft - 1);
      state.error = null;
    } catch (err) {
      state.error = err.message;
    } finally {
      steering = false;
    }
  }

  async function look() {
    const [status, fault, battery, suction] = (await robot.call('get_properties',
      props([[2, 1], [2, 2], [3, 1], [2, 3]]), 2000)).map((r) => r.value);
    Object.assign(state, { status, fault, battery, error: null });
    suctionBefore ??= suction;
  }

  async function lookAtMap() {
    const got = await action(6, 1, [{ piid: 2, value: '{"req_type":1,"frame_type":"I","force_type":1}' }]);
    const values = (got?.out ?? []).map((o) => (o && typeof o === 'object' ? o.value : o));
    const map = values.map(readMap).find(Boolean);
    if (!map) return;  // often there is nothing new to send
    state.map = map;
    state.mapAt = Date.now();
    // While driving, the same place again is old news: it would pull the guess
    // back. Once it has stood a while, the robot's word counts (it may be stuck).
    const fix = JSON.stringify(map.robot);
    if (map.robot && (fix !== lastFix || Date.now() - toldAt > 3000)) {
      lastFix = fix;
      state.pose = { ...map.robot };
      state.estimated = false;
    }
  }

  // Each loop waits for itself, so a slow robot is not flooded.
  function every(ms, job) {
    let timer;
    const run = async () => {
      try { await job(); } catch (err) { state.error = err.message; }
      if (!closed) timer = setTimeout(run, typeof ms === 'function' ? ms() : ms);
    };
    run();
    return () => clearTimeout(timer);
  }
  const busy = () => Date.now() - stick.at < 3000 || [1, 5, 7].includes(state.status);
  const stops = [
    every(STEER_EVERY / 5, drive),
    every(1500, look),
    every(() => (busy() ? 1500 : 8000), lookAtMap),
  ];

  // The robot takes over: nothing more is owed to it from the stick.
  const letGo = () => { stick.at = 0; zerosLeft = 0; told = [0, 0]; };
  const commands = {
    async stop() { stick.at = 0; zerosLeft = ZEROS; await action(2, 2); },
    async home() { letGo(); await steer(0, 0); await action(3, 1); },
    async clean() { letGo(); await action(2, 1); },
  };

  function view() {
    const { map, pose } = state;
    return {
      status: STATES[state.status] ?? '...',
      fault: state.fault,
      battery: state.battery,
      speed: state.speed,
      mode: state.mode,
      error: state.error,
      pose,
      phone: !!phoneUrl,
      estimated: state.estimated,
      mapAge: state.mapAt ? Math.round((Date.now() - state.mapAt) / 1000) : null,
      map: map && { cell: map.cell, w: map.w, h: map.h, left: map.left, top: map.top,
        grid: map.grid.toString('base64'), path: map.path, dock: map.dock },
    };
  }

  const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
  const server = http.createServer(async (req, res) => {
    const reply = (code, body, type = 'application/json') => {
      res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    const route = `${req.method} ${req.url.split('?')[0]}`;
    if (route === 'GET /') return reply(200, page, 'text/html; charset=utf-8');
    // Without the key, neither another device nor another web page may drive.
    if (!crypto.timingSafeEqual(digest(req.headers['x-key']), digest(key))) return reply(401, { error: 'wrong key' });
    try {
      let text = '';
      for await (const chunk of req) {
        text += chunk;
        if (text.length > 1000) return reply(413, { error: 'too long' });
      }
      const body = text ? JSON.parse(text) : {};
      if (route === 'GET /api/state') return reply(200, view());
      if (route === 'GET /api/phone' && phoneUrl) return reply(200, { url: phoneUrl, rows: qr(phoneUrl) });
      if (route === 'POST /api/stick') {
        const clamp = (n) => Math.max(-1, Math.min(1, Number(n) || 0));
        stick = { drive: clamp(body.drive), turn: clamp(body.turn), at: Date.now() };
        if (!stick.drive && !stick.turn) { stick.at = 0; if (zerosLeft) zerosLeft = ZEROS; }
        drive();  // at once, not at the next tick
        return reply(200, { ok: true });
      }
      if (route === 'POST /api/set') {
        if (Object.hasOwn(SPEEDS, body.speed)) state.speed = body.speed;
        if (Object.hasOwn(MODES, body.mode)) {
          await set(2, 3, MODES[body.mode]);
          state.mode = body.mode;
        }
        return reply(200, view());
      }
      if (route === 'POST /api/do' && Object.hasOwn(commands, body.what)) {
        log(`do ${body.what}`);
        await commands[body.what]();
        return reply(200, { ok: true });
      }
      reply(404, { error: 'not found' });
    } catch (err) {
      reply(502, { error: err.message });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  if (phone) phoneUrl = `http://${phone}:${server.address().port}/?key=${key}`;
  // The toy car starts quiet.
  await look().then(() => set(2, 3, MODES[state.mode])).catch((err) => { state.error = err.message; });

  return {
    port: server.address().port,
    phoneUrl,
    async close() {
      closed = true;
      stops.forEach((stop) => stop());
      server.close();
      server.closeAllConnections();
      stick.at = 0;
      // Leave it standing still, and its suction as it was.
      if (zerosLeft) for (let i = 0; i < ZEROS; i++) await steer(0, 0).catch(() => {});
      if (suctionBefore != null) await set(2, 3, suctionBefore).catch(() => {});
    },
  };
}
