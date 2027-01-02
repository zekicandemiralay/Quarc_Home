// The robot, as the app sees it: what it says, what it is told, driving it by
// hand, and a record of every run so that no map is lost. MIoT ids are those of
// dreame.vacuum.p2140o (miot-spec.org), work modes as in Tasshack/dreame-vacuum.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { between, bytes, cleaningPlan, fit, overlay, roomsCovered } from './atlas.mjs';
import { addUpdate, decode, floorArea, floorCells, unpack } from './map.mjs';
import { kept, LOWEST, Scout } from './scout.mjs';
import { english, said, saidBy, Told, w } from './web/words.js';

// [forward, turning] at full stick. The protocol allows up to 600 and 360.
export const SPEEDS = { slow: [60, 30], normal: [150, 60], fast: [300, 90] };
// Suction while driving: the lowest for the toy car (it has no "off").
export const MODES = { toy: 0, clean: 2 };
const STATUS = { 1: w('cleaning'), 2: w('ready'), 3: w('paused'), 4: w('error'), 5: w('going home'), 6: w('on the dock'), 7: w('mopping') };
const MOVING = [1, 5, 7];
const MAPPING = 21;  // work mode (4.1) that it waits in when asked for a fast mapping
const HOMING_PAUSED = [11, 16, 17, 18];  // values of its task (4.7)
const LOW = 10;  // % of battery at which it is sent home (the user's choice)

const FAULTS = {
  1: w('a wheel is off the ground'), 2: w('a cliff sensor is dirty or it is at a drop'), 3: w('the bumper is stuck'),
  5: w('the bumper keeps hitting'), 6: w('it keeps losing the floor'), 8: w('the dust box is missing'), 9: w('the box is missing'),
  10: w('the water tank is empty'), 11: w('the dust box is full'), 12: w('the main brush is stuck'), 13: w('the side brush is stuck'),
  14: w('the fan has a fault'), 15: w('the left wheel is stuck'), 16: w('the right wheel is stuck'), 17: w('it cannot turn'),
  18: w('it cannot drive forward'), 19: w('it cannot find the dock'), 20: w('the battery is low'), 21: w('charging failed'),
  24: w('the camera is covered'), 25: w('it cannot move'), 29: w('the battery has a fault'), 40: w('the camera has a fault'),
  47: w('it is blocked'), 51: w('the filter is blocked'), 54: w('an edge sensor has a fault'), 59: w('it is in a no-go area'),
  61: w('it cannot find a way'), 62: w('it cannot find a way'), 63: w('it is blocked'), 80: w('it is stuck'), 82: w('the floor is slippery'),
};
const faultSaid = (n) => (n ? said('{what} (code {code})', { what: [FAULTS[n] ?? w('a problem')], code: n }) : null);
export const faultText = (n) => (n ? english(...faultSaid(n)) : '');

const SETTINGS = {  // name: [siid, piid, from what the app sends]
  suction: [2, 3, (v) => clamp(v, 0, 3)],
  water: [4, 5, (v) => clamp(v, 1, 3)],
  volume: [7, 1, (v) => clamp(v, 0, 100)],
  resume: [4, 11, (v) => (v ? 1 : 0)],
  carpet: [4, 12, (v) => (v ? 1 : 0)],
  dnd: [5, 1, (v) => Boolean(v)],
  dndStart: [5, 2, String],
  dndEnd: [5, 3, String],
  saveMap: [13, 1, (v) => (v ? 1 : 0)],
};
const NOW = [[2, 1], [2, 2], [3, 1], [3, 2], [2, 3], [4, 1], [4, 2], [4, 3], [4, 5], [4, 6], [4, 7]];
const SELDOM = [[4, 11], [4, 12], [5, 1], [5, 2], [5, 3], [7, 1], [8, 1], [9, 1], [9, 2], [10, 1], [10, 2],
  [11, 1], [11, 2], [12, 2], [12, 3], [12, 4], [13, 1], [6, 8]];
const RESETS = { main: 9, side: 10, filter: 11 };
// What the app changes for a while and owes back: suction while driving by hand,
// suction while the app drives, water as each room has it, and "do not disturb"
// while mapping.
const OWED = { suction: [2, 3], quiet: [2, 3], water: [4, 5], dnd: [5, 1] };

const STEER_EVERY = 250;   // ms between steering messages
const HELD = 600;          // ms a stick position counts without being repeated
const ZEROS = 3;           // "stop" is said this often, as a message can be lost
const NO_MAP = 10000;      // ms without a map from the robot before the account is asked

const check = (id, ok, good, bad, extra = {}) => { const words = [ok ? good : bad].flat(); return { id, ok, text: english(...words), said: words, ...extra }; };

function clamp(n, low, high) { return Math.min(high, Math.max(low, Math.round(Number(n)) || 0)); }

// Minutes this program's clock is ahead of UTC, now.
const aheadHere = () => -new Date().getTimezoneOffset();

// The same for another time zone. The Node inside the Android app has no Intl:
// there the program's clock is set to that zone for a moment.
function ahead(zone) {
  if (typeof Intl !== 'object') {
    const was = process.env.TZ;
    process.env.TZ = zone;
    const there = aheadHere();
    if (was === undefined) delete process.env.TZ; else process.env.TZ = was;
    return there;
  }
  const now = Math.floor(Date.now() / 60000) * 60000;  // what follows has no seconds
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  }).formatToParts(now).map((p) => [p.type, Number(p.value)]));
  return Math.round((Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) - now) / 60000);
}
const minutes = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + (m || 0); };
const clock = (n) => { const m = ((n % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

// The robot sends its whole map every time, so the newest is the truest: older
// ones hold walls it has since moved. Only when the newest has lost a good part
// of the home is it laid over what was known instead.
function newer(known, map) {
  return !known || floorCells(map) >= 0.9 * floorCells(known)
    ? { cell: map.cell, left: map.left, top: map.top, w: map.w, h: map.h, grid: Buffer.from(map.grid), dock: map.dock }
    : overlay(known, map);
}

const readJson = (file, otherwise) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return otherwise; } };

export class Rover {
  // `settle`: ms without steering before the suction goes back to what it was.
  // `awake`: keeps the computer from sleeping; returns what ends that.
  // `refind`: asks the account where the robot is now.
  // `scoutLimit`: ms that a mapping without cleaning may take.
  constructor({ miio, did = 'vacuum', cloud = null, atlas, dir, log = () => {}, settle = 20000, awake = () => () => {}, refind = null, scoutLimit }) {
    Object.assign(this, { miio, did, cloud, atlas, dir, log, settle, awake, refind, scoutLimit });
    fs.mkdirSync(path.join(dir, 'runs'), { recursive: true });
    this.state = { speed: 'slow', mode: 'toy', status: null, fault: 0, battery: null, error: null };
    this.info = {};
    this.live = { rev: Date.now(), scan: null, path: [] };  // never one that an open page already knows
    this.pose = null;
    this.estimated = false;
    this.session = null;
    this.scout = null;      // what steers it while it maps, or cleans single rooms
    this.quiet = 0;         // polls in a row without a run going on
    this.notices = [];
    this.schedules = readJson(path.join(dir, 'schedules.json'), []);
    this.stick = { drive: 0, turn: 0, at: 0 };
    this.zerosLeft = 0;
    this.steering = false;
    this.told = [0, 0];
    this.toldAt = 0;
    this.lastFix = '';
    this.owed = readJson(path.join(dir, 'owed.json'), {});  // kept on disk: a crash must not lose it
    this.prefs = readJson(path.join(dir, 'prefs.json'), {});
    this.current = path.join(dir, 'runs', 'current.json');  // the run going on, should the app be cut off
    this.sticks = new Map();
    this.mapAt = 0;
    this.working = null;    // the map as last sent, whole or added up from updates
    this.localAt = 0;       // when the robot itself last sent one
    this.uploadsFrom = null;
    this.misses = 0;
    this.heard = false;
    this.own = undefined;   // the map the robot has saved itself: null if none, undefined if that is not known
    this.stops = [];
    this.closed = false;
  }

  // ── Talking to it ─────────────────────────────────────────────────────────
  // On the real one's Wi-Fi a quarter of the messages get lost. Asked again where
  // it does no harm that it may have heard the first one after all.
  async again(send, tries = 3, still = () => true) {
    for (let n = 1; ; n++) {
      try { return await send(); } catch (err) { if (!err.lost || n >= tries || !still() || this.closed) throw err; }
    }
  }

  async get(ids) {
    const out = {};
    for (let i = 0; i < ids.length; i += 10) {
      const part = ids.slice(i, i + 10);
      const result = await this.again(() => this.miio.call('get_properties', part.map(([siid, piid]) => ({ did: this.did, siid, piid })), 1800), 2);
      part.forEach(([siid, piid], n) => { out[`${siid}.${piid}`] = result[n]?.value; });
    }
    this.misses = 0;
    this.heard = true;
    this.heardAt = Date.now();
    return out;
  }

  async set(siid, piid, value, timeout = 1500, tries = 3) {
    const result = await this.again(() => this.miio.call('set_properties', [{ did: this.did, siid, piid, value }], timeout), tries);
    const code = result?.[0]?.code;
    if (code !== undefined && code !== 0 && code !== 1) throw new Told('the robot refused (code {code})', { code });
    if (siid === 2 && piid === 3) this.state.suction = value;
  }

  async action(siid, aiid, args = [], timeout = 4000) {
    // The plain orders, such as Stop, may come twice; but not after a newer one.
    const { asked } = this, plain = !args.length && timeout === 4000;
    const result = await this.again(() => this.miio.call('action', { did: this.did, siid, aiid, in: args }, plain ? 2000 : timeout), plain ? 3 : 1, () => this.asked === asked);
    if (result?.code !== undefined && result.code !== 0) throw new Told('the robot refused (code {code})', { code: result.code });
    return result;
  }

  steer(spdv, spdw, timeout) {
    return this.set(4, 15, `{"spdv":${spdv},"spdw":${spdw},"audio":"false","random":${crypto.randomInt(65535)}}`, timeout, 1);
  }

  owe(key, value) {
    if (this.owed[key] != null || value == null) return;
    this.owed[key] = value;
    this.keepOwed();
  }

  async putBack(key) {
    const value = this.owed[key];
    if (value == null) return;
    delete this.owed[key];
    try { await this.set(...OWED[key], value); } catch { this.owed[key] = value; }
    this.keepOwed();
  }

  keepOwed() { fs.writeFileSync(path.join(this.dir, 'owed.json'), JSON.stringify(this.owed)); }

  // A run is going on, or has just been asked for.
  running() { return Boolean(this.session) || Boolean(this.expected) || MOVING.includes(this.state.status) || this.state.task > 0; }

  // Asked afresh before borrowing it: what was last heard may be out of date,
  // and a wrong value would be "given back".
  async oweSuction(key) {
    if (this.owed[key] == null) this.owe(key, (await this.get([[2, 3]]))['2.3']);
  }

  // The suction as it is set by the user, not what the app has borrowed it for.
  ownSuction() { return this.owed.quiet ?? this.owed.suction ?? this.state.suction; }

  async putAllBack() { for (const key of Object.keys(OWED)) await this.putBack(key); }

  // Something to tell the user, in sentences that the page can translate.
  note(level, ...sentences) {
    const all = sentences.filter(Boolean).map((s) => [s].flat());
    const text = all.map((s) => english(...s)).join(' ');
    this.log(text);
    this.notices.push({ id: Date.now() + Math.random(), time: Date.now(), text, said: all, level });
    this.notices.splice(0, this.notices.length - 8);
  }

  fail(err) { this.state.error = err.message; this.state.errorSaid = saidBy(err); }

  // ── Watching it ───────────────────────────────────────────────────────────
  async start() {
    const every = (ms, job) => {
      let timer;
      const run = async () => {
        // One lost packet is nothing on Wi-Fi: two in a row are worth saying.
        try { await job(); } catch (err) { if (++this.misses > 1 || !this.heard) this.fail(err); }
        // After a first miss, ask again at once to tell which it was.
        if (!this.closed) timer = setTimeout(run, this.misses === 1 ? 200 : ms);
      };
      run();
      this.stops.push(() => clearTimeout(timer));
    };
    this.pickUp();
    await this.look().catch((err) => this.fail(err));
    await this.lookSeldom().catch(() => {});
    this.askOwn().catch((err) => this.log(`saved map: ${err.message}`));
    // Left over from a time the app was cut off.
    if (!this.state.error && !this.running()) await this.putAllBack();
    every(STEER_EVERY / 5, () => this.drive());
    every(1500, () => this.look());
    every(20000, () => this.lookSeldom());
    // Often while something happens, seldom otherwise.
    every(1800, () => (this.busy() || Date.now() - this.mapAt >= 9000 ? this.lookAtMap() : null));
    every(5000, () => this.followAccount());
    every(20000, () => this.tick());
    every(30000, () => this.lookAround());
  }

  // Silent for a minute and more: the router may have given it a new address.
  async lookAround() {
    const now = Date.now();
    if (!this.refind || !this.state.error || now - (this.heardAt ?? 0) < 60000 || now - (this.soughtAt ?? 0) < 300000) return;
    this.soughtAt = now;
    try { await this.refind(); } catch (err) { this.log(`looking for the robot: ${err.message}`); }
  }

  busy() { return Date.now() - this.stick.at < 3000 || MOVING.includes(this.state.status) || Boolean(this.session); }

  async look() {
    const v = await this.get(NOW);
    Object.assign(this.state, {
      status: v['2.1'], fault: v['2.2'], battery: v['3.1'], charging: v['3.2'] === 1, suction: v['2.3'],
      workMode: v['4.1'], cleanTime: v['4.2'], cleanArea: v['4.3'], water: v['4.5'], waterBox: v['4.6'] === 1,
      task: v['4.7'], error: null,
    });
    // A run starts with cleaning or a task. A trip home alone is not one, but
    // the trip home after a clean belongs to it.
    const { status, task } = this.state;
    const active = status === 1 || status === 7 || task > 0 || Boolean(this.scout?.going) || (Boolean(this.session) && (MOVING.includes(status) || status === 3));
    const says = `status ${status}, task ${task}, mode ${this.state.workMode}, fault ${this.state.fault}, battery ${Math.round(this.state.battery / 10) * 10}`;
    if (says !== this.said) { this.said = says; this.log(`robot: ${says}`); }
    await this.comeHome();
    this.arrives();
    this.scout?.watch(this.state);
    if (active) {
      this.quiet = 0;
      if (!this.session) this.begin(this.expected ?? { kind: Date.now() - this.stick.at < 3000 || this.zerosLeft ? 'driving' : 'robot' });
      else if (this.expected) { Object.assign(this.session, this.expected); this.keepSession(); this.sendScout(); }
      this.expected = null;
    } else if (this.session && ++this.quiet >= 3) {
      this.endSession();
    } else if (this.expected?.sent && Date.now() - this.expected.sent > 12000) {
      this.expected = null;
      this.note('warn', w('The robot took the order but has not started.'));
    }
  }

  // Away from its dock with little left: sent home, once until it has charged
  // again. Not from under the thumb of someone who is driving it.
  async comeHome() {
    const { status, battery, charging } = this.state;
    if (charging || status === 6) this.sentLow = false;
    if (this.sentLow || charging || [5, 6].includes(status) || !(battery <= LOW) || battery == null || Date.now() - this.stick.at < 5000) return;
    this.sentLow = true;
    try {
      await this.task('home');
      this.note('warn', said('Battery at {n}%: sending it home.', { n: battery }));
    } catch (err) {
      this.sentLow = false;  // asked again at the next look
      this.log(`sending it home: ${err.message}`);
    }
  }

  // A trip home that ends elsewhere: the robot says nothing of it, no fault either.
  arrives() {
    const { status, charging } = this.state;
    if (status === 5) this.trip = { asked: this.asked, looks: 0 };
    else if (status !== 2 || charging || this.trip?.asked !== this.asked || Date.now() - this.stick.at < 5000) this.trip = null;
    else if (this.trip && ++this.trip.looks === 3) {
      this.trip = null;
      this.note('warn', w('It gave up looking for its dock. Steer it to half a metre in front of the dock, or set it there by hand. It needs light to find it.'));
    }
  }

  endSession() {
    const done = { cleaned: this.state.cleanArea, ...this.session };  // now: the next run counts anew
    this.session = null;
    this.sleep?.();
    this.sleep = null;
    this.finishing = this.finish(done).catch((err) => this.note('bad', said('Could not finish the record of the run: {why}', { why: saidBy(err) })));
  }

  keepSession() {
    const { id, started, kind, rooms, map, areas, job, quiet, battery, scouted, done } = this.session;
    fs.writeFileSync(this.current, JSON.stringify({ id, started, kind, rooms, map, areas, job, quiet, battery, scouted, done }));
  }

  // The app was closed or cut off during a run: go on with its record from the
  // frames kept so far. look() then finds out whether it is still going.
  pickUp() {
    const was = readJson(this.current, null);
    if (!was?.id) return;
    this.session = { ...was, scan: null, path: [] };
    let lines = [];
    try { lines = fs.readFileSync(path.join(this.dir, 'runs', `${was.id}.frames`), 'utf8').split('\n'); } catch { /* none yet */ }
    this.working = null;
    this.localAt = 0;  // ask the account at once: it may know more
    this.uploadsFrom = null;
    const drive = was.scouted && kept(this, was.id);
    if (drive) {
      // It stands where it was: on from there when the user says so. Unless it was
      // over already, as when the app was closed: then it went home.
      this.scout = new Scout(this, { limit: this.scoutLimit, was: drive });
      if (was.done !== undefined) this.scout.end(); else this.scout.start();
      lines = [];
    } else if (was.job) this.task('home').catch((err) => this.log(`sending it home: ${err.message}`));  // cut off before the app had the wheel
    else if (was.scouted) this.cleansInstead(false);
    for (const line of lines) {
      const map = line && this.grow(line);
      if (map && floorCells(map)) this.absorb(map);
      if (map?.type === 'P') this.session.rough = true;
    }
    this.live = { rev: this.live.rev + 1, scan: this.session.scan, path: this.session.path };
    this.sleep = this.awake();
    this.log(`goes on with the record of a run (${was.kind})`);
  }

  absorb(map) {
    if (this.session.scouted) return;  // the robot itself notes no floor while it is steered
    this.session.scan = newer(this.session.scan, map);
    if (map.path.length) this.session.path = map.path;
  }

  async lookSeldom() {
    const v = await this.get(SELDOM);
    Object.assign(this.info, {
      resume: v['4.11'] === 1, carpet: v['4.12'] === 1, dnd: Boolean(v['5.1']), dndStart: v['5.2'], dndEnd: v['5.3'],
      volume: v['7.1'], zone: v['8.1'], saveMap: v['13.1'] === 1, mapList: v['6.8'],
      mainBrush: { hours: v['9.1'], percent: v['9.2'] }, sideBrush: { hours: v['10.1'], percent: v['10.2'] },
      filter: { percent: v['11.1'], hours: v['11.2'] },
      totals: { minutes: v['12.2'], runs: v['12.3'], area: v['12.4'] },
    });
    await this.keepQuiet();
  }

  async lookAtMap() {
    this.mapAt = Date.now();
    if (this.scout?.going) return;  // it asks by itself, and more often
    const got = await this.action(6, 1, [{ piid: 2, value: '{"req_type":1,"frame_type":"I","force_type":1}' }]);
    const data = (got?.out ?? []).map((o) => (o && typeof o === 'object' ? o.value : o))
      .find((v) => typeof v === 'string' && v.length >= 40 && unpack(v));
    if (data && this.takeFrame(data)) this.localAt = Date.now();  // often there is nothing to send
  }

  // A map frame, whole or only what changed since the one before: the map as it
  // stands with it, or null if there is nothing new in it.
  grow(data) {
    const raw = unpack(data);
    if (!raw) return null;
    if (raw[4] === 'P'.charCodeAt(0)) {
      const next = addUpdate(this.working, raw);
      if (next) this.working = next;
      return next;
    }
    const map = decode(raw);
    if (map && floorCells(map)) this.working = map;
    return map;
  }

  // True if there was floor in it.
  takeFrame(data) {
    const map = this.grow(data);
    if (!map) return false;
    // The same place again is old news while driving: it would pull the guess
    // back. Once it has stood a while, the robot's word counts.
    const fix = JSON.stringify(map.robot);
    if (map.robot && (fix !== this.lastFix || Date.now() - this.toldAt > 3000)) {
      this.lastFix = fix;
      this.pose = { ...map.robot };
      this.estimated = false;
    }
    // Between runs the robot sends empty maps: they must not wipe what is known.
    if (!floorCells(map)) return false;
    if (this.session) {
      this.record(map, [data]);
    } else if (JSON.stringify([map.left, map.top, map.w, map.h, floorCells(map)]) !== this.lastShape) {
      this.lastShape = JSON.stringify([map.left, map.top, map.w, map.h, floorCells(map)]);
      this.live = { rev: this.live.rev + 1, scan: map, path: map.path };
    }
    return true;
  }

  // The map of the run going on, and the frames that made it, kept on disk.
  record(map, frames) {
    this.absorb(map);
    fs.appendFileSync(path.join(this.dir, 'runs', `${this.session.id}.frames`), `${frames.join('\n')}\n`);
    this.live = { rev: this.live.rev + 1, scan: this.session.scan, path: this.session.path };
  }

  // After the first minutes of a long run the real robot answers the request for
  // its map with nothing, and only uploads what changes to the account. So while
  // the robot says nothing of its map, the run is followed from there.
  async followAccount() {
    const session = this.session;
    if (!session || session.scouted || !this.cloud?.updates || Date.now() - this.localAt < NO_MAP) return;
    let found;
    try { found = await this.cloud.updates(this.uploadsFrom ?? Math.floor(session.started / 1000) - 5); } catch (err) {
      this.log(`map from the account: ${err.message}`);
      return;
    }
    const frames = found.map((f) => ({ ...f, raw: unpack(f.data) })).filter((f) => f.raw?.length >= 27);
    if (this.session !== session || !frames.length) return;
    const map = (f) => f.raw.readInt16LE(0), number = (f) => f.raw.readInt16LE(2);
    frames.sort((a, b) => a.time - b.time || number(a) - number(b));
    const newest = frames.at(-1);
    this.uploadsFrom = newest.time - 5;  // some arrive late
    const used = [];
    for (const f of frames.filter((x) => map(x) === map(newest)).sort((a, b) => number(a) - number(b))) {
      if (this.working?.mapId === map(f) && number(f) <= this.working.frameId) continue;
      if (this.grow(f.data)) used.push(f.data);
    }
    if (!used.length || !floorCells(this.working)) return;
    if (!session.rough) this.log('the robot does not send its map itself now: it is drawn from what it uploads to the account');
    session.rough = true;
    // Where it was a little while ago: not worth losing a fresher guess for.
    if (this.working.robot && Date.now() - this.stick.at >= 3000) {
      this.pose = { ...this.working.robot };
      this.estimated = false;
    }
    this.record(this.working, used);
  }

  // ── A run, from start to finish ───────────────────────────────────────────
  begin({ kind, rooms, map, areas, job, quiet, scouted }) {
    this.session = { id: Date.now(), started: Date.now(), kind, rooms, map, areas, job, quiet, scouted, scan: null, path: [], battery: this.state.battery };
    this.keepSession();
    this.working = null;
    this.localAt = Date.now();  // the robot gets a while to send its map itself
    this.uploadsFrom = null;
    this.sleep = this.awake();
    this.live = { rev: this.live.rev + 1, scan: null, path: [] };
    this.lastShape = null;
    this.sendScout();
  }

  sendScout() {
    if (!this.session.scouted || this.scout?.going) return;
    this.scout = new Scout(this, { limit: this.scoutLimit });
    this.scout.start();
  }

  // What is seen of the run going on, as the scout has it.
  showRun(scan, lines) {
    if (!this.session) return;
    Object.assign(this.session, { scan, path: lines });
    this.live = { rev: this.live.rev + 1, scan, path: lines };
  }

  // The mapping goes on as a quiet clean, drawn from the robot's own map.
  cleansInstead(say = true) {
    if (!this.session) return;
    Object.assign(this.session, { scouted: false, quiet: true });
    this.keepSession();
    if (say) this.note('warn', w('This robot would not map without cleaning, so it is doing a quiet clean instead.'));
  }

  // Keeps the record, then asks the account for the run's own log and the
  // robot's saved map, which may hold more.
  async finish(run) {
    for (const key of ['quiet', 'water', 'dnd']) await this.putBack(key);
    let scan = run.scan, lines = run.path, source = 'recording', labels, finished = null, savedByRobot = null;
    // The app drew this one itself: the robot's log of it holds next to nothing.
    if (run.scouted) { finished = run.done === true; source = 'drive'; }
    for (let attempt = 0; attempt < 4 && this.cloud && !this.closed && !run.scouted; attempt++) {
      await new Promise((r) => { setTimeout(r, this.cloudWait ?? 15000); });
      try {
        const entry = (await this.cloud.runs(5)).find((r) => r.end >= run.started - 5000);
        if (!entry) continue;
        finished = entry.finished;
        const log = await this.cloud.runMap(entry);
        if (log && floorCells(log)) {
          // A map added up from updates has gaps and slips: the log, if it holds
          // anywhere near as much, is the truer one.
          scan = newer(run.rough && scan && floorArea(log) >= 0.5 * floorArea(scan) ? null : scan, log);
          if (log.path.length) lines = log.path;
        }
        break;
      } catch (err) { this.log(`run log: ${err.message}`); }
    }
    const hadOwn = this.own;
    if (this.cloud) {
      try {
        const saved = await this.askOwn();
        savedByRobot = Boolean(saved);
        // The robot's own rooms, unless its map holds less than the recording.
        if (savedByRobot && run.kind === 'mapping' && !run.scouted && saved.labels?.some((v) => v)
          && floorArea(saved) >= 0.8 * (scan ? floorArea(scan) : 0)) {
          scan = saved; labels = saved.labels; source = 'robot';
        }
      } catch (err) { this.log(`saved map: ${err.message}`); }
    }
    const area = scan ? Math.round(floorArea(scan) * 10) / 10 : 0;
    const record = {
      id: run.id, started: run.started, ended: Date.now(), kind: run.kind, rooms: run.rooms, area, finished, savedByRobot,
      cleaned: run.cleaned,
      battery: run.battery == null ? null : run.battery - this.state.battery,
      scan: scan && {
        cell: scan.cell, left: scan.left, top: scan.top, w: scan.w, h: scan.h, dock: scan.dock,
        grid: Buffer.from(scan.grid).toString('base64'), path: lines,
      },
    };
    fs.writeFileSync(path.join(this.dir, 'runs', `${run.id}.json`), JSON.stringify(record));
    if (readJson(this.current, null)?.id === run.id) fs.rmSync(this.current);
    this.pruneFrames();
    if (run.kind === 'driving') return;
    this.markCleaned(run, scan, lines);
    if (run.kind !== 'mapping') this.learn(run, scan, lines, finished === true);
    if (run.kind === 'mapping' && area >= 1) {
      // Labels from the robot fit only its own grid.
      const inUse = this.atlas.list().find((m) => m.id === this.atlas.active);
      const map = this.atlas.create(scan, { source, labels: source === 'robot' ? labels : undefined });
      // A piece of the home does not take the place of a map of more of it.
      const stays = (finished === false || run.scouted) && inUse?.area * (finished === false ? 1 : 0.7) > area;
      if (stays) this.atlas.active = inUse.id;
      this.note((savedByRobot === false && !run.scouted) || finished === false ? 'warn' : 'good',
        said('New map "{map}": {area} m², {n} rooms. Check the rooms in the Map tab.', { map: { names: [map.name] }, area, n: map.rooms.length }),
        finished === false && w('The run was interrupted.'),
        stays && said('"{map}" stays the map in use.', { map: { names: [inUse.name] } }),
        savedByRobot === true && !run.scouted && w('The robot saved its map too.'), savedByRobot === false && !run.scouted && w('The robot did NOT save a map of its own.'));
    } else {
      const words = finished === false ? said('Run ended early: {area} m² cleaned.', { area: run.cleaned ?? 0 }) : said('Run finished: {area} m² cleaned.', { area: run.cleaned ?? 0 });
      const missed = (run.missed ?? []).filter(Boolean);
      if (run.missed?.length && finished) {
        this.note('warn', words, missed.length ? said('It did not get to {rooms}.', { rooms: { names: missed } }) : w('It did not get there.'), w('Is a door shut, or is something in the way?'));
      } else if (missed.length) this.note('info', words, said('Not done yet: {rooms}.', { rooms: { names: missed } }));
      else this.note('info', words, savedByRobot && hadOwn === null && w('The robot has now saved a map of its own: Xiaomi Home shows it.'));
    }
  }

  // The map the robot has saved itself, as the account has it. Xiaomi Home shows
  // that one; the app gets along without.
  async askOwn() {
    if (!this.cloud) return undefined;
    await this.lookSeldom().catch(() => {});  // for the name of its list; one from before does as well
    if (!this.info.mapList) return this.own;
    const saved = (await this.cloud.savedMaps(this.info.mapList))[0];
    this.own = saved && floorCells(saved) ? saved : null;
    return this.own;
  }

  // Every cleaning makes the map in use a little truer (see atlas.mjs).
  learn(run, scan, lines, finished) {
    if (!scan || floorArea(scan) < 2) return;  // a spot says too little to lay it right
    // Driven to a room and not done there: it may not have known where it was, and
    // then what it says of the home is wrong (on 2027-01-02 that took floor away).
    if (run.scouted && run.missed?.length) return this.note('info', w('Not everything was cleaned, so the map was left as it is.'));
    try {
      const mapId = run.map ?? this.atlas.active;
      const { name } = this.atlas.get(mapId);
      const learned = this.atlas.learn(mapId, scan, finished && ['everything', 'robot'].includes(run.kind), finished ? { areas: run.areas } : { path: lines });
      if (learned) this.note('good', said('Map "{map}" now counts this cleaning too.', { map: { names: [name] } }), learned.lost && w('The robot lost its place on the way: what it drew after that was left out.'));
      else this.note('info', said('This cleaning did not fit the map "{map}", so the map was left as it is.', { map: { names: [name] } }));
    } catch (err) { this.log(`learning from the run: ${err.message}`); }
  }

  // The records stay; the single frames behind them only of the latest runs.
  pruneFrames() {
    const all = fs.readdirSync(path.join(this.dir, 'runs')).filter((f) => /\.(frames|drive|told)$/.test(f)).sort();
    for (const f of all.slice(0, -40)) fs.rmSync(path.join(this.dir, 'runs', f));
  }

  // Which rooms of the map in use this run has cleaned, for "cleaned 3 days ago".
  markCleaned(run, scan, lines) {
    if (!lines?.length || (run.kind === 'mapping' && !run.quiet)) return;
    try {
      if (run.kind === 'rooms' && run.reached) { if (run.reached.length) this.atlas.cleaned(run.map, run.reached, Date.now()); return; }
      const map = this.atlas.get(run.map ?? this.atlas.active);
      const move = between(scan?.dock, map.dock);
      const rooms = roomsCovered(map, lines.map((line) => line.map(([x, y]) => { const p = move({ x, y }); return [p.x, p.y]; })));
      if (rooms.length) this.atlas.cleaned(map.id, rooms, Date.now());
    } catch { /* no map yet */ }
  }

  runScan(runId) {
    const record = readJson(path.join(this.dir, 'runs', `${Number(runId)}.json`), null);
    if (!record?.scan) throw new Told('that run has no map');
    return { ...record.scan, grid: bytes(record.scan.grid) };
  }

  history() {
    return fs.readdirSync(path.join(this.dir, 'runs')).filter((f) => f.endsWith('.json')).sort().reverse().slice(0, 50)
      .map((f) => readJson(path.join(this.dir, 'runs', f), null)).filter(Boolean)
      .map(({ scan, ...r }) => ({ ...r, map: Boolean(scan) }));
  }

  // ── Telling it what to do ─────────────────────────────────────────────────
  letGo() { this.stick.at = 0; this.zerosLeft = 0; this.told = [0, 0]; }

  async run(kind, send, about = {}) {
    // The run before may only just have ended: this is another one.
    if (this.session && this.quiet) this.endSession();
    this.letGo();
    await this.putBack('suction');
    await this.notWaiting().catch((err) => this.log(`before starting: ${err.message}`));
    const expected = this.expected = { kind, ...about };
    try { await send(); } catch (err) { this.expected = null; throw err; }
    expected.sent = Date.now();
  }

  // The map's coordinates as the robot has them now: by how the map lies on the
  // robot's own, or by the dock alone if there is none or the two are unlike.
  toRobot(map) {
    let from = map.dock, to = this.live.scan?.dock ?? this.own?.dock;
    if (from && this.own?.dock && map.cell === this.own.cell) {
      const { dock, share } = fit(map, this.own, 0.001);
      if (share >= 0.6) [from, to] = [dock, this.own.dock];
    }
    if (!from || !to || (from.x === to.x && from.y === to.y && from.heading === to.heading)) return (x, y) => [x, y];
    const turn = ((to.heading - from.heading) * Math.PI) / 180;
    return (x, y) => [
      Math.round(to.x + (x - from.x) * Math.cos(turn) - (y - from.y) * Math.sin(turn)),
      Math.round(to.y + (x - from.x) * Math.sin(turn) + (y - from.y) * Math.cos(turn)),
    ];
  }

  forRobot(map, areas) {
    const move = this.toRobot(map);
    return areas.map(([x0, y0, x1, y1, ...rest]) => {
      const a = move(x0, y0), b = move(x1, y1);
      return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]), ...rest];
    });
  }

  // A mapping without cleaning that never set off leaves the robot waiting for
  // it, and until a pause it ignores every other start (seen on the real one,
  // whose plain "stop" does not end that either).
  async stopWaiting() {
    await this.action(2, 2);
    for (let i = 0; i < 8 && (await this.get([[4, 1]]))['4.1'] === MAPPING; i++) await new Promise((r) => { setTimeout(r, this.startWait ?? 500); });
  }

  async notWaiting() {
    const v = await this.get([[2, 1], [4, 1], [4, 7]]);
    if (v['4.1'] === MAPPING && [2, 6].includes(v['2.1']) && !v['4.7']) await this.stopWaiting();
  }

  // Single rooms and areas, by the app's own map: the robot has none, and the app
  // drives it (scout.mjs). `jobs`: each with its `room` or `area` and its settings.
  async sweep(kind, map, jobs, about = {}) {
    const { status, charging, battery } = this.state;
    if (!jobs.length) throw new Told('nothing to clean there');
    if (!map.dock) throw new Told('this map does not say where the dock is, so the app cannot find the way by it');
    if (!charging && status !== 6) throw new Told('it has to start from its dock: send it home first');
    if (battery <= LOWEST + 5) throw new Told('the battery is too low: let it charge first');
    await this.quietRun(kind, { scouted: true, map: map.id, job: { map: map.id, jobs }, ...about });
  }

  // Going on right now, and not just over: nothing else may come in between.
  mapping() { return this.session?.kind === 'mapping' && !this.quiet; }
  driven() { return Boolean(this.scout?.going) || Boolean(this.expected?.scouted); }

  // What the app drives goes on by driving: the plain "start" would clean. A trip
  // home is taken up as one.
  goOn() {
    if (this.scout?.going) return this.scout.goOn();
    return HOMING_PAUSED.includes(this.state.task) ? this.action(3, 1) : this.action(2, 1);
  }

  async task(what, args = {}) {
    if (what !== 'locate') this.asked = (this.asked ?? 0) + 1;  // what was asked for before this is over
    if (['all', 'rooms', 'zones', 'spot', 'map'].includes(what) && this.mapping()) throw new Told('the robot is mapping: let it finish, or end that first');
    if (['all', 'rooms', 'zones', 'spot', 'map'].includes(what) && this.driven()) throw new Told('the app is driving it just now: let it finish, or stop it first');
    const settings = () => ({ repeats: clamp(args.repeats || 1, 1, 3), suction: clamp(args.suction ?? this.ownSuction() ?? 1, 0, 3), water: clamp(args.water || this.state.water || 2, 1, 3) });
    switch (what) {
      case 'all': return this.run('everything', () => this.action(2, 1));
      case 'rooms': {
        const map = this.atlas.get(args.map);
        const all = cleaningPlan(map, args.rooms ?? []);
        const plan = all.filter((p) => !p.closed), shut = all.filter((p) => p.closed).map((p) => p.room.name);
        if (shut.length && !plan.length) throw new Told('{rooms}: behind a closed door', { rooms: { names: shut } });
        if (shut.length) this.note('warn', said('Leaving out {rooms}: behind a closed door.', { rooms: { names: shut } }));
        return this.sweep('rooms', map, plan.map(({ room, areas }) => ({ room: room.id, name: room.name, suction: room.suction, water: room.water, repeats: room.repeats, areas })), { rooms: plan.map((p) => p.room.name) });
      }
      case 'zones': {
        const areas = (args.zones ?? []).slice(0, 10).map((z) => [z.x0, z.y0, z.x1, z.y1].map((n) => clamp(n, -32000, 32000)));
        return this.sweep('area', this.atlas.get(args.map ?? this.atlas.active), areas.map((area) => ({ area, areas: [area], ...settings() })));
      }
      case 'spot': {
        const x = clamp(args.at?.x, -32000, 32000), y = clamp(args.at?.y, -32000, 32000);
        const area = [x - 600, y - 600, x + 600, y + 600];
        return this.sweep('spot', this.atlas.get(args.map ?? this.atlas.active), [{ area, areas: [area], ...settings() }]);
      }
      case 'map': return this.startMapping(Boolean(args.quietClean));
      case 'pause': this.letGo(); return this.scout?.going ? this.scout.hold() : this.action(2, 2);
      case 'resume': return this.goOn();
      case 'stop':
        this.stick.at = 0; this.zerosLeft = ZEROS; this.expected = null;
        this.scout?.end();
        await this.action(4, 2);
        return this.notWaiting().catch(() => {});
      case 'home':
        if (this.scout?.comesBack()) return;
        this.scout?.end(); this.letGo(); await this.putBack('suction'); await this.steer(0, 0).catch(() => {}); return this.action(3, 1);
      case 'locate':
        if (this.info.volume === 0) throw new Told('its voice is muted, so you would hear nothing. Turn it up under More, Robot settings');
        return this.action(7, 1);
      default: throw new Told('unknown task');
    }
  }

  // Both ways begin as a quiet run of the robot itself. Without cleaning, the
  // app soon takes the wheel (scout.mjs).
  startMapping(quietClean) { return this.quietRun('mapping', quietClean ? { quiet: true } : { scouted: true }); }

  // A plain run on the lowest suction. The cleaning of rooms begins as one, too.
  quietRun(kind, about) {
    const mine = this.asked, over = () => this.asked !== mine;  // Stop was pressed while it was starting
    return this.run(kind, async () => {
      await this.oweSuction('quiet');
      if (about.job && this.state.waterBox) this.owe('water', this.state.water);
      await this.set(2, 3, 0);
      if (over()) return this.putAllBack();
      await this.action(2, 1);
    }, about);
  }

  async setting(name, value) {
    if (!Object.hasOwn(SETTINGS, name)) throw new Told('unknown setting');
    const [siid, piid, tidy] = SETTINGS[name];
    const v = tidy(value);
    if (name === 'suction' || name === 'water') {  // chosen by hand: keep it, also after what it is lent to
      for (const key of name === 'suction' ? ['suction', 'quiet'] : ['water']) if (this.driven() && key !== 'suction') this.owed[key] = v; else delete this.owed[key];
      this.keepOwed();
      this.scout?.chosen(name, v);
    }
    if (name === 'dnd') { delete this.owed.dnd; this.keepOwed(); }
    if (name === 'dndStart' || name === 'dndEnd') await this.setQuiet({ [name === 'dndStart' ? 'start' : 'end']: v });
    else await this.set(siid, piid, v);
    await this.look();
    await this.lookSeldom();
  }

  // ── Quiet hours ───────────────────────────────────────────────────────────
  // The robot keeps them by its own clock, which runs in China and cannot be
  // changed. They are kept here as the user means them, and sent shifted; when
  // summer time begins or ends, sent again.
  async setQuiet(change) {
    const wish = { start: this.localTime(this.info.dndStart), end: this.localTime(this.info.dndEnd), ...change };
    if (![wish.start, wish.end].every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t))) throw new Told('that is not a time');
    await this.sendQuiet(wish);
  }

  async sendQuiet({ start, end }) {
    const sent = [start, end].map((t) => clock(minutes(t) + this.zoneShift()));
    await this.set(5, 2, sent[0]);
    await this.set(5, 3, sent[1]);
    [this.info.dndStart, this.info.dndEnd] = sent;
    this.keepPrefs({ quiet: { start, end, sent } });
  }

  async keepQuiet() {
    const q = this.prefs.quiet, i = this.info;
    if (!i.dndStart || !i.dndEnd) return;
    const has = [i.dndStart, i.dndEnd].map((t) => clock(minutes(t))).join();
    if (!q && !this.prefs.quietSeen) {
      // From the factory they are 22:00 to 08:00 in China, which is the afternoon
      // in Europe. Nobody chose that: the night here is what is meant.
      if (has === '22:00,08:00' && this.zoneShift()) {
        await this.sendQuiet({ start: '22:00', end: '08:00' });
        this.note('info', w('The quiet hours were in China time. They are now 22:00 to 08:00 here.'));
      }
      this.keepPrefs({ quietSeen: true });  // only once it is done: else it is tried again
      return;
    }
    if (!q) return;
    if (has !== q.sent.join()) this.keepPrefs({ quiet: undefined });  // changed in another app: that counts
    else if (this.localTime(i.dndStart) !== q.start || this.localTime(i.dndEnd) !== q.end) await this.sendQuiet(q);
  }

  keepPrefs(change) {
    Object.assign(this.prefs, change);
    fs.writeFileSync(path.join(this.dir, 'prefs.json'), JSON.stringify(this.prefs));
  }

  async reset(part) {
    if (!RESETS[part]) throw new Told('unknown part');
    await this.action(RESETS[part], 1);
    await this.lookSeldom();
  }

  // Virtual walls, no-go and no-mop areas (and closed doors) into the robot.
  async sendZones(map) {
    const flat = (z) => this.forRobot(map, [[z.x0, z.y0, z.x1, z.y1]])[0];
    const move = this.toRobot(map);  // a line keeps its two ends: as corners of an area a slanted one would lean the other way
    const walls = [...map.walls, ...map.doors.filter((d) => d.closed)].map((z) => [...move(z.x0, z.y0), ...move(z.x1, z.y1)]);
    await this.action(6, 2, [{ piid: 4, value: JSON.stringify({ vw: { line: walls, rect: map.noGo.map(flat), mop: map.noMop.map(flat) } }) }]);
  }

  async deleteRobotMap() {
    await this.action(6, 2, [{ piid: 4, value: '{"cm":{}}' }]);
    if (this.cloud) this.own = null;
    this.live = { rev: this.live.rev + 1, scan: null, path: [] };
    this.lastShape = null;
    this.working = null;
  }

  // ── Before mapping ────────────────────────────────────────────────────────
  zoneShift() { return this.info.zone ? ahead(this.info.zone) - aheadHere() : 0; }
  localTime(robotTime) { return robotTime ? clock(minutes(robotTime) - this.zoneShift()) : ''; }

  dndNow() {
    if (!this.info.dnd) return false;
    const d = new Date(), now = d.getHours() * 60 + d.getMinutes();
    const from = minutes(this.localTime(this.info.dndStart)), to = minutes(this.localTime(this.info.dndEnd));
    return from <= to ? now >= from && now < to : now >= from || now < to;
  }

  preflight() {
    const s = this.state, i = this.info;
    const battery = said('Battery at {n}% (80% or more)', { n: s.battery });
    return [
      check('battery', s.battery >= 80, battery, battery),
      check('dock', Boolean(s.charging) || s.status === 6, w('Standing on its dock'), w('Not on its dock: send it home first')),
      check('idle', !this.session && !MOVING.includes(s.status), w('Not busy with something else'), w('Busy with something else: stop it first')),
      check('fault', !s.fault, w('No faults'), said('Fix first: {fault}', { fault: faultSaid(s.fault) })),
      check('save', Boolean(i.saveMap), w('Set to keep its map'), w('Not set to keep its map'), { fix: true }),
      check('resume', Boolean(i.resume), w('Goes on after charging'), w('Would not go on after charging'), { fix: true }),
      check('dnd', !this.dndNow(), w('Do not disturb is not on now'), said('Do not disturb is on now ({from}–{to})', { from: this.localTime(i.dndStart), to: this.localTime(i.dndEnd) }), { fix: true }),
      check('mop', !s.waterBox, w('Water box and mop taken off'), w('Water box is on: take it off, and the mop'), { soft: true }),
    ];
  }

  async fixPreflight() {
    await this.set(13, 1, 1);
    await this.set(4, 11, 1);
    if (this.dndNow()) {  // back on after the run, or in half an hour if none is started
      this.owe('dnd', true);
      this.dndOffAt = Date.now();
      await this.set(5, 1, false);
    }
    await this.lookSeldom();
  }

  // ── Schedules (run while this program runs) ───────────────────────────────
  saveSchedules(list) {
    this.schedules = (Array.isArray(list) ? list : []).slice(0, 20).map((s) => ({
      id: /^[0-9a-f]{8}$/.test(s.id) ? s.id : crypto.randomBytes(4).toString('hex'),
      time: /^\d\d:\d\d$/.test(s.time) ? s.time : '10:00',
      days: (s.days ?? []).map(Number).filter((d) => d >= 0 && d <= 6),
      map: s.map ? String(s.map) : null,
      rooms: (s.rooms ?? []).map(Number),
      on: s.on !== false,
      last: s.last,
    }));
    fs.writeFileSync(path.join(this.dir, 'schedules.json'), JSON.stringify(this.schedules));
  }

  async tick(now = new Date()) {
    if (this.owed.dnd != null && !this.running() && Date.now() - (this.dndOffAt ?? 0) > 1800000) await this.putBack('dnd');
    // Everything that has come due since it last looked: the computer may have
    // been asleep. What is long past is only reported.
    const today = now.toDateString(), minute = now.getHours() * 60 + now.getMinutes(), before = this.ticked;
    const since = !before ? 1 : before.day === today ? minute - before.minute : minute + 1;
    this.ticked = { day: today, minute };
    for (const s of this.schedules) {
      const late = minute - minutes(s.time);
      if (!s.on || s.last === today || !s.days.includes(now.getDay()) || late < 0 || late >= Math.max(1, since)) continue;
      s.last = today;
      this.saveSchedules(this.schedules);
      if (late > 10) { this.note('warn', said('The clean planned for {time} was missed: the computer was asleep.', { time: s.time })); continue; }
      if (this.session) { this.note('warn', w('A scheduled clean was skipped: the robot was busy.')); continue; }
      try {
        await (s.rooms.length ? this.task('rooms', { map: s.map, rooms: s.rooms }) : this.task('all'));
        this.note('info', w('Scheduled clean started.'));
      } catch (err) { this.note('bad', said('Scheduled clean did not start: {why}', { why: saidBy(err) })); }
    }
  }

  // ── Driving by hand ───────────────────────────────────────────────────────
  // `who` and `n`: messages of one page can overtake each other on Wi-Fi, and an
  // old "go" after a new "stop" must not count.
  push(drive, turn, who, n) {
    if (who) {
      if (n <= (this.sticks.get(who) ?? 0)) return;
      this.sticks.set(who, n);
      if (this.sticks.size > 50) this.sticks.delete(this.sticks.keys().next().value);
    }
    const limit = (n) => Math.max(-1, Math.min(1, Number(n) || 0));
    if (this.mapping() || this.driven()) return;  // steering would get in the way of that
    this.stick = { drive: limit(drive), turn: limit(turn), at: Date.now() };
    if (!this.stick.drive && !this.stick.turn) { this.stick.at = 0; if (this.zerosLeft) this.zerosLeft = ZEROS; }
    this.drive();  // at once, not at the next tick
  }

  // Where the robot probably is, from what it was told, until it says itself.
  guess(v, w, seconds) {
    const p = this.pose;
    if (!p) return;
    p.heading += w * seconds;
    const a = (p.heading * Math.PI) / 180;
    p.x += v * seconds * Math.cos(a);
    p.y += v * seconds * Math.sin(a);
    this.estimated = true;
  }

  async drive() {
    if (this.steering) return;
    const s = this.stick, now = Date.now();
    const held = now - s.at < HELD && (s.drive || s.turn) && this.state.status !== 4;
    if (!held && !this.zerosLeft) {
      if (this.owed.suction != null && now - this.toldAt > this.settle && !this.running()) await this.putBack('suction');
      return;
    }
    const [speed, turn] = SPEEDS[this.state.speed];
    const v = held ? Math.round(s.drive * speed) : 0;
    const w = held ? Math.round(-s.turn * turn) : 0;  // the robot turns left for +
    // A change is sent at once, the same again only so often.
    if (v === this.told[0] && w === this.told[1] && now - this.toldAt < STEER_EVERY) return;
    const starting = held && !this.zerosLeft;
    // Owed before sending: the robot may move even if its answer gets lost.
    if (held) this.zerosLeft = ZEROS;
    if (this.told[0] || this.told[1]) this.guess(...this.told, Math.min(now - this.toldAt, 500) / 1000);
    this.told = [v, w];
    this.toldAt = now;
    this.steering = true;
    try {
      // Steering takes over from a clean or a trip home.
      if (starting && MOVING.includes(this.state.status)) await this.action(2, 2);
      if (starting) await this.quietSuction();
      await this.steer(v, w);
      // (Go home or Clean may have set this to 0 while the message was out.)
      if (!held) this.zerosLeft = Math.max(0, this.zerosLeft - 1);
      this.state.error = null;
    } catch (err) {
      this.fail(err);
    } finally {
      this.steering = false;
    }
  }

  async quietSuction() {
    await this.oweSuction('suction');
    await this.set(2, 3, MODES[this.state.mode]);
  }

  async drivingAs({ speed, mode, done }) {
    // Done driving: no need to wait before giving the suction back.
    if (done && !this.running()) return this.putBack('suction');
    if (Object.hasOwn(SPEEDS, speed)) this.state.speed = speed;
    if (Object.hasOwn(MODES, mode)) {
      this.state.mode = mode;
      if (this.owed.suction != null) await this.set(2, 3, MODES[mode]);
    }
  }

  // ── For the page ──────────────────────────────────────────────────────────
  view(since) {
    const s = this.state, i = this.info, live = this.live;
    const worn = [[w('Main brush'), i.mainBrush], [w('Side brush'), i.sideBrush], [w('Filter'), i.filter]]
      .filter(([, p]) => p?.percent != null && p.percent <= 10).map(([part, p]) => ({ part, percent: p.percent }));
    return {
      // Idle on the charger is what "on the dock" means to a person.
      status: this.scout?.going ? STATUS[this.scout.shown] : s.status === 2 && s.charging ? STATUS[6] : STATUS[s.status] ?? w('...'), battery: s.battery, charging: s.charging, fault: s.fault, faultText: faultText(s.fault), faultSaid: faultSaid(s.fault),
      suction: this.ownSuction(), water: s.water, waterBox: s.waterBox, minutes: s.cleanTime, area: this.scout?.going && this.scout.job ? this.scout.area : s.cleanArea, speed: s.speed, mode: s.mode, error: s.error, errorSaid: s.error ? s.errorSaid : null,
      pose: this.pose, estimated: this.estimated,
      run: this.session && { kind: this.session.kind, scouted: this.session.scouted, rooms: this.session.rooms, seconds: Math.round((Date.now() - this.session.started) / 1000), mapped: this.session.scan ? Math.round(floorArea(this.session.scan) * 10) / 10 : 0 },
      liveRev: live.rev,
      live: since === live.rev ? undefined : live.scan && {
        cell: live.scan.cell, left: live.scan.left, top: live.scan.top, w: live.scan.w, h: live.scan.h,
        dock: live.scan.dock, grid: Buffer.from(live.scan.grid).toString('base64'), path: live.path,
      },
      worn,
      notices: this.notices,
    };
  }

  details() {
    const i = this.info;
    return {
      ...i, mapList: undefined,
      dndStart: this.localTime(i.dndStart), dndEnd: this.localTime(i.dndEnd), zoneShift: this.zoneShift(),
      suction: this.ownSuction(), water: this.state.water, preflight: this.preflight(),
    };
  }

  async close() {
    this.closed = true;
    this.stops.forEach((stop) => stop());
    this.stick.at = 0;
    // Nobody steers it any more: home with it.
    if (this.scout?.going) await this.scout.goHome();
    // Leave it standing still, and its settings as they were. What a run in
    // progress still needs is owed until the app is opened again.
    if (this.zerosLeft) for (let n = 0; n < ZEROS; n++) await this.steer(0, 0).catch(() => {});
    await (this.running() ? this.putBack('suction') : this.putAllBack());
    this.sleep?.();
  }
}
