// The robot, as the app sees it: what it says, what it is told, driving it by
// hand, and a record of every run so that no map is lost. MIoT ids are those of
// dreame.vacuum.p2140o (miot-spec.org), work modes as in Tasshack/dreame-vacuum.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { between, bytes, cleaningPlan, overlay, roomsCovered } from './atlas.mjs';
import { decode, floorArea, floorCells, unpack } from './map.mjs';

// [forward, turning] at full stick. The protocol allows up to 600 and 360.
export const SPEEDS = { slow: [60, 30], normal: [150, 60], fast: [300, 90] };
// Suction while driving: the lowest for the toy car (it has no "off").
export const MODES = { toy: 0, clean: 2 };
const STATUS = { 1: 'cleaning', 2: 'ready', 3: 'paused', 4: 'error', 5: 'going home', 6: 'on the dock', 7: 'mopping' };
const MOVING = [1, 5, 7];
const WORK = { zones: 19, mapping: 21 };

const FAULTS = {
  1: 'a wheel is off the ground', 2: 'a cliff sensor is dirty or it is at a drop', 3: 'the bumper is stuck',
  5: 'the bumper keeps hitting', 6: 'it keeps losing the floor', 8: 'the dust box is missing', 9: 'the box is missing',
  10: 'the water tank is empty', 11: 'the dust box is full', 12: 'the main brush is stuck', 13: 'the side brush is stuck',
  14: 'the fan has a fault', 15: 'the left wheel is stuck', 16: 'the right wheel is stuck', 17: 'it cannot turn',
  18: 'it cannot drive forward', 19: 'it cannot find the dock', 20: 'the battery is low', 21: 'charging failed',
  24: 'the camera is covered', 25: 'it cannot move', 29: 'the battery has a fault', 40: 'the camera has a fault',
  47: 'it is blocked', 51: 'the filter is blocked', 54: 'an edge sensor has a fault', 59: 'it is in a no-go area',
  61: 'it cannot find a way', 62: 'it cannot find a way', 63: 'it is blocked', 80: 'it is stuck', 82: 'the floor is slippery',
};
export const faultText = (n) => (n ? `${FAULTS[n] ?? 'a problem'} (code ${n})` : '');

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
// What the app changes for a while and owes back: suction while driving, suction
// while mapping quietly, and "do not disturb" while mapping.
const OWED = { suction: [2, 3], quiet: [2, 3], dnd: [5, 1] };

const STEER_EVERY = 250;   // ms between steering messages
const HELD = 600;          // ms a stick position counts without being repeated
const ZEROS = 3;           // "stop" is said this often, as a message can be lost

const check = (id, ok, good, bad, extra = {}) => ({ id, ok, text: ok ? good : bad, ...extra });

function clamp(n, low, high) { return Math.min(high, Math.max(low, Math.round(Number(n)) || 0)); }

// Minutes a time zone is ahead of UTC, now.
function ahead(zone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  }).formatToParts(new Date()).map((p) => [p.type, Number(p.value)]));
  return Math.round((Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) - Date.now()) / 60000);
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
  constructor({ miio, did = 'vacuum', cloud = null, atlas, dir, log = () => {}, settle = 20000, awake = () => () => {} }) {
    Object.assign(this, { miio, did, cloud, atlas, dir, log, settle, awake });
    fs.mkdirSync(path.join(dir, 'runs'), { recursive: true });
    this.state = { speed: 'slow', mode: 'toy', status: null, fault: 0, battery: null, error: null };
    this.info = {};
    this.live = { rev: 1, scan: null, path: [] };
    this.pose = null;
    this.estimated = false;
    this.session = null;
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
    this.misses = 0;
    this.heard = false;
    this.stops = [];
    this.closed = false;
  }

  // ── Talking to it ─────────────────────────────────────────────────────────
  async get(ids) {
    const out = {};
    for (let i = 0; i < ids.length; i += 10) {
      const part = ids.slice(i, i + 10);
      const result = await this.miio.call('get_properties', part.map(([siid, piid]) => ({ did: this.did, siid, piid })), 2500);
      part.forEach(([siid, piid], n) => { out[`${siid}.${piid}`] = result[n]?.value; });
    }
    this.misses = 0;
    this.heard = true;
    return out;
  }

  async set(siid, piid, value) {
    const result = await this.miio.call('set_properties', [{ did: this.did, siid, piid, value }], 1500);
    const code = result?.[0]?.code;
    if (code !== undefined && code !== 0 && code !== 1) throw new Error(`the robot refused (code ${code})`);
    if (siid === 2 && piid === 3) this.state.suction = value;
  }

  async action(siid, aiid, args = [], timeout = 4000) {
    const result = await this.miio.call('action', { did: this.did, siid, aiid, in: args }, timeout);
    if (result?.code !== undefined && result.code !== 0) throw new Error(`the robot refused (code ${result.code})`);
    return result;
  }

  custom(mode, data) {
    const args = [{ piid: 1, value: mode }];
    if (data) args.push({ piid: 10, value: JSON.stringify(data) });
    return this.action(4, 1, args, 6000);
  }

  steer(spdv, spdw) {
    return this.set(4, 15, `{"spdv":${spdv},"spdw":${spdw},"audio":"false","random":${crypto.randomInt(65535)}}`);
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

  async putAllBack() { for (const key of ['suction', 'quiet', 'dnd']) await this.putBack(key); }

  note(text, level = 'info') {
    this.log(text);
    this.notices.push({ id: Date.now() + Math.random(), time: Date.now(), text, level });
    this.notices.splice(0, this.notices.length - 8);
  }

  // ── Watching it ───────────────────────────────────────────────────────────
  async start() {
    const every = (ms, job) => {
      let timer;
      const run = async () => {
        // One lost packet is nothing on Wi-Fi: two in a row are worth saying.
        try { await job(); } catch (err) { if (++this.misses > 1 || !this.heard) this.state.error = err.message; }
        // After a first miss, ask again at once to tell which it was.
        if (!this.closed) timer = setTimeout(run, this.misses === 1 ? 200 : ms);
      };
      run();
      this.stops.push(() => clearTimeout(timer));
    };
    this.pickUp();
    await this.look().catch((err) => { this.state.error = err.message; });
    await this.lookSeldom().catch(() => {});
    // Left over from a time the app was cut off.
    if (!this.state.error && !this.running()) await this.putAllBack();
    every(STEER_EVERY / 5, () => this.drive());
    every(1500, () => this.look());
    every(20000, () => this.lookSeldom());
    // Often while something happens, seldom otherwise.
    every(1800, () => (this.busy() || Date.now() - this.mapAt >= 9000 ? this.lookAtMap() : null));
    every(20000, () => this.tick());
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
    const active = status === 1 || status === 7 || task > 0 || (Boolean(this.session) && (MOVING.includes(status) || status === 3));
    const says = `status ${status}, task ${task}, mode ${this.state.workMode}, fault ${this.state.fault}, battery ${Math.round(this.state.battery / 10) * 10}`;
    if (says !== this.said) { this.said = says; this.log(`robot: ${says}`); }
    if (active) {
      this.quiet = 0;
      if (!this.session) this.begin(this.expected ?? { kind: Date.now() - this.stick.at < 3000 || this.zerosLeft ? 'driving' : 'robot' });
      else if (this.expected) { Object.assign(this.session, this.expected); this.keepSession(); }
      this.expected = null;
    } else if (this.session && ++this.quiet >= 3) {
      this.endSession();
    } else if (this.expected?.sent && Date.now() - this.expected.sent > 12000) {
      this.expected = null;
      this.note('The robot took the order but has not started. If it has no saved map, it cannot clean rooms or areas yet.', 'warn');
    }
  }

  endSession() {
    const done = this.session;
    this.session = null;
    this.sleep?.();
    this.sleep = null;
    this.finishing = this.finish(done).catch((err) => this.note(`Could not finish the record of the run: ${err.message}`, 'bad'));
  }

  keepSession() {
    const { id, started, kind, rooms, map, quiet, battery } = this.session;
    fs.writeFileSync(this.current, JSON.stringify({ id, started, kind, rooms, map, quiet, battery }));
  }

  // The app was closed or cut off during a run: go on with its record from the
  // frames kept so far. look() then finds out whether it is still going.
  pickUp() {
    const was = readJson(this.current, null);
    if (!was?.id) return;
    this.session = { ...was, scan: null, path: [] };
    let lines = [];
    try { lines = fs.readFileSync(path.join(this.dir, 'runs', `${was.id}.frames`), 'utf8').split('\n'); } catch { /* none yet */ }
    for (const line of lines) {
      const map = line && decode(unpack(line));
      if (map && floorCells(map)) this.absorb(map);
    }
    this.live = { rev: this.live.rev + 1, scan: this.session.scan, path: this.session.path };
    this.sleep = this.awake();
    this.log(`goes on with the record of a run (${was.kind})`);
  }

  absorb(map) {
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
    const got = await this.action(6, 1, [{ piid: 2, value: '{"req_type":1,"frame_type":"I","force_type":1}' }]);
    const data = (got?.out ?? []).map((o) => (o && typeof o === 'object' ? o.value : o))
      .find((v) => typeof v === 'string' && v.length >= 40 && unpack(v));
    if (data) this.takeFrame(data);  // often there is nothing to send
  }

  takeFrame(data) {
    const map = decode(unpack(data));
    if (!map) return;
    // The same place again is old news while driving: it would pull the guess
    // back. Once it has stood a while, the robot's word counts.
    const fix = JSON.stringify(map.robot);
    if (map.robot && (fix !== this.lastFix || Date.now() - this.toldAt > 3000)) {
      this.lastFix = fix;
      this.pose = { ...map.robot };
      this.estimated = false;
    }
    // Between runs the robot sends empty maps: they must not wipe what is known.
    if (!floorCells(map)) return;
    if (this.session) {
      this.absorb(map);
      fs.appendFileSync(path.join(this.dir, 'runs', `${this.session.id}.frames`), `${data}\n`);
      this.live = { rev: this.live.rev + 1, scan: this.session.scan, path: this.session.path };
    } else if (JSON.stringify([map.left, map.top, map.w, map.h, floorCells(map)]) !== this.lastShape) {
      this.lastShape = JSON.stringify([map.left, map.top, map.w, map.h, floorCells(map)]);
      this.live = { rev: this.live.rev + 1, scan: map, path: map.path };
    }
  }

  // ── A run, from start to finish ───────────────────────────────────────────
  begin({ kind, rooms, map, quiet }) {
    this.session = { id: Date.now(), started: Date.now(), kind, rooms, map, quiet, scan: null, path: [], battery: this.state.battery };
    this.keepSession();
    this.sleep = this.awake();
    this.live = { rev: this.live.rev + 1, scan: null, path: [] };
    this.lastShape = null;
  }

  // Keeps the record, then asks the account for the run's own log and the
  // robot's saved map, which may hold more.
  async finish(run) {
    await this.putBack('quiet');
    await this.putBack('dnd');
    let scan = run.scan, lines = run.path, source = 'recording', labels, finished = null, savedByRobot = null;
    for (let attempt = 0; attempt < 4 && this.cloud && !this.closed; attempt++) {
      await new Promise((r) => { setTimeout(r, this.cloudWait ?? 15000); });
      try {
        const entry = (await this.cloud.runs(5)).find((r) => r.end >= run.started - 5000);
        if (!entry) continue;
        finished = entry.finished;
        const log = await this.cloud.runMap(entry);
        if (log && floorCells(log)) {
          scan = newer(scan, log);
          if (log.path.length) lines = log.path;
        }
        break;
      } catch (err) { this.log(`run log: ${err.message}`); }
    }
    if (this.cloud) {
      try {
        await this.lookSeldom();
        const saved = (await this.cloud.savedMaps(this.info.mapList))[0];
        savedByRobot = Boolean(saved && floorCells(saved));
        // The robot's own rooms, unless its map holds less than the recording.
        if (savedByRobot && run.kind === 'mapping' && saved.labels?.some((v) => v)
          && floorArea(saved) >= 0.8 * (scan ? floorArea(scan) : 0)) {
          scan = saved; labels = saved.labels; source = 'robot';
        }
      } catch (err) { this.log(`saved map: ${err.message}`); }
    }
    const area = scan ? Math.round(floorArea(scan) * 10) / 10 : 0;
    const record = {
      id: run.id, started: run.started, ended: Date.now(), kind: run.kind, rooms: run.rooms, area, finished, savedByRobot,
      cleaned: this.state.cleanArea,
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
    const kept = (finished === false ? ' The run was interrupted.' : '')
      + (savedByRobot === null ? '' : savedByRobot ? ' The robot saved its map too.' : ' The robot did NOT save a map of its own.');
    if (run.kind === 'mapping' && area >= 1) {
      // Labels from the robot fit only its own grid.
      const map = this.atlas.create(scan, { source, labels: source === 'robot' ? labels : undefined });
      this.note(`New map "${map.name}": ${area} m², ${map.rooms.length} rooms. Check the rooms in the Map tab.${kept}`, savedByRobot === false || finished === false ? 'warn' : 'good');
    } else {
      this.note(`${finished === false ? 'Run ended early' : 'Run finished'}: ${this.state.cleanArea ?? 0} m² cleaned.`);
    }
  }

  // The records stay; the single frames behind them only of the latest runs.
  pruneFrames() {
    const all = fs.readdirSync(path.join(this.dir, 'runs')).filter((f) => f.endsWith('.frames')).sort();
    for (const f of all.slice(0, -20)) fs.rmSync(path.join(this.dir, 'runs', f));
  }

  // Which rooms of the map in use this run has cleaned, for "cleaned 3 days ago".
  markCleaned(run, scan, lines) {
    if (!lines?.length || (run.kind === 'mapping' && !run.quiet)) return;
    try {
      const map = this.atlas.get(run.map ?? this.atlas.active);
      const move = between(scan?.dock, map.dock);
      const rooms = roomsCovered(map, lines.map((line) => line.map(([x, y]) => { const p = move({ x, y }); return [p.x, p.y]; })));
      if (rooms.length) this.atlas.cleaned(map.id, rooms, Date.now());
    } catch { /* no map yet */ }
  }

  runScan(runId) {
    const record = readJson(path.join(this.dir, 'runs', `${Number(runId)}.json`), null);
    if (!record?.scan) throw new Error('that run has no map');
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
    const expected = this.expected = { kind, ...about };
    try { await send(); } catch (err) { this.expected = null; throw err; }
    expected.sent = Date.now();
  }

  // The map's coordinates as the robot has them now.
  forRobot(map, areas) {
    const from = map.dock, to = this.live.scan?.dock;
    if (!from || !to || (from.x === to.x && from.y === to.y && from.heading === to.heading)) return areas;
    const turn = ((to.heading - from.heading) * Math.PI) / 180;
    const move = (x, y) => [
      Math.round(to.x + (x - from.x) * Math.cos(turn) - (y - from.y) * Math.sin(turn)),
      Math.round(to.y + (x - from.x) * Math.sin(turn) + (y - from.y) * Math.cos(turn)),
    ];
    return areas.map(([x0, y0, x1, y1, ...rest]) => {
      const a = move(x0, y0), b = move(x1, y1);
      return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]), ...rest];
    });
  }

  zones(areas) {
    if (!areas.length) throw new Error('nothing to clean there');
    if (areas.length > 20) throw new Error('that is too much for one run: choose fewer rooms');
    return this.custom(WORK.zones, { areas });
  }

  async task(what, args = {}) {
    const extra = () => [clamp(args.repeats || 1, 1, 3), clamp(args.suction ?? this.state.suction ?? 1, 0, 3), clamp(args.water || this.state.water || 2, 1, 3)];
    switch (what) {
      case 'all': return this.run('everything', () => this.action(2, 1));
      case 'rooms': {
        const map = this.atlas.get(args.map);
        const all = cleaningPlan(map, args.rooms ?? []);
        const plan = all.filter((p) => !p.closed), shut = all.filter((p) => p.closed).map((p) => p.room.name);
        if (shut.length && !plan.length) throw new Error(`${shut.join(', ')}: behind a closed door`);
        if (shut.length) this.note(`Leaving out ${shut.join(', ')}: behind a closed door.`, 'warn');
        const areas = plan.flatMap(({ room, areas: list }) => list.map((a) => [...a, room.repeats, room.suction, room.water]));
        return this.run('rooms', () => this.zones(this.forRobot(map, areas)), { rooms: plan.map((p) => p.room.name), map: map.id });
      }
      case 'zones': {
        const areas = (args.zones ?? []).slice(0, 10).map((z) => [z.x0, z.y0, z.x1, z.y1].map((n) => clamp(n, -32000, 32000)).concat(extra()));
        const map = args.map ? this.atlas.get(args.map) : {};
        return this.run('area', () => this.zones(this.forRobot(map, areas)), { map: map.id });
      }
      case 'spot': {
        const x = clamp(args.at?.x, -32000, 32000), y = clamp(args.at?.y, -32000, 32000);
        const map = args.map ? this.atlas.get(args.map) : {};
        return this.run('spot', () => this.zones(this.forRobot(map, [[x - 600, y - 600, x + 600, y + 600, ...extra()]])), { map: map.id });
      }
      case 'map': return this.startMapping(Boolean(args.quietClean));
      case 'pause': this.letGo(); return this.action(2, 2);
      case 'resume': return this.action(2, 1);
      case 'stop': this.stick.at = 0; this.zerosLeft = ZEROS; this.expected = null; return this.action(4, 2);
      case 'home': this.letGo(); await this.putBack('suction'); await this.steer(0, 0).catch(() => {}); return this.action(3, 1);
      case 'locate':
        if (this.info.volume === 0) throw new Error('its voice is muted, so you would hear nothing. Turn it up under More, Robot settings');
        return this.action(7, 1);
      default: throw new Error('unknown task');
    }
  }

  // Maps without cleaning if the robot will; otherwise with a quiet clean.
  async startMapping(quietClean) {
    await this.run('mapping', async () => {
      if (!quietClean) {
        try {
          await this.custom(WORK.mapping);
          for (let i = 0; i < 16; i++) {
            await new Promise((r) => { setTimeout(r, this.startWait ?? 500); });
            const v = await this.get([[2, 1], [4, 7]]);
            if (MOVING.includes(v['2.1']) || v['4.7'] > 0) { this.note('Mapping without cleaning has started.', 'good'); return; }
          }
        } catch (err) { this.log(`fast mapping: ${err.message}`); }
        this.note('This robot would not map without cleaning, so it is doing a quiet clean instead.', 'warn');
      }
      await this.oweSuction('quiet');
      await this.set(2, 3, 0);
      if (this.expected) this.expected.quiet = true;  // it does clean, only quietly
      if (this.session) this.session.quiet = true;
      await this.action(2, 1);
    });
  }

  async setting(name, value) {
    if (!Object.hasOwn(SETTINGS, name)) throw new Error('unknown setting');
    const [siid, piid, tidy] = SETTINGS[name];
    const v = tidy(value);
    if (name === 'suction') { delete this.owed.suction; delete this.owed.quiet; this.keepOwed(); }  // chosen by hand: keep it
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
    if (![wish.start, wish.end].every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t))) throw new Error('that is not a time');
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
      this.keepPrefs({ quietSeen: true });
      if (has === '22:00,08:00' && this.zoneShift()) {
        await this.sendQuiet({ start: '22:00', end: '08:00' });
        this.note('The quiet hours were in China time. They are now 22:00 to 08:00 here.');
      }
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
    if (!RESETS[part]) throw new Error('unknown part');
    await this.action(RESETS[part], 1);
    await this.lookSeldom();
  }

  // Virtual walls, no-go and no-mop areas (and closed doors) into the robot.
  async sendZones(map) {
    const flat = (z) => this.forRobot(map, [[z.x0, z.y0, z.x1, z.y1]])[0];
    const walls = [...map.walls, ...map.doors.filter((d) => d.closed)].map(flat);
    await this.action(6, 2, [{ piid: 4, value: JSON.stringify({ vw: { line: walls, rect: map.noGo.map(flat), mop: map.noMop.map(flat) } }) }]);
  }

  async deleteRobotMap() {
    await this.action(6, 2, [{ piid: 4, value: '{"cm":{}}' }]);
    this.live = { rev: this.live.rev + 1, scan: null, path: [] };
    this.lastShape = null;
  }

  // ── Before mapping ────────────────────────────────────────────────────────
  zoneShift() { return this.info.zone ? ahead(this.info.zone) - ahead(Intl.DateTimeFormat().resolvedOptions().timeZone) : 0; }
  localTime(robotTime) { return robotTime ? clock(minutes(robotTime) - this.zoneShift()) : ''; }

  dndNow() {
    if (!this.info.dnd) return false;
    const d = new Date(), now = d.getHours() * 60 + d.getMinutes();
    const from = minutes(this.localTime(this.info.dndStart)), to = minutes(this.localTime(this.info.dndEnd));
    return from <= to ? now >= from && now < to : now >= from || now < to;
  }

  preflight() {
    const s = this.state, i = this.info;
    return [
      { id: 'battery', ok: s.battery >= 80, text: `Battery at ${s.battery ?? '?'}% (80% or more)` },
      check('dock', Boolean(s.charging) || s.status === 6, 'Standing on its dock', 'Not on its dock: send it home first'),
      check('idle', !this.session && !MOVING.includes(s.status), 'Not busy with something else', 'Busy with something else: stop it first'),
      check('fault', !s.fault, 'No faults', `Fix first: ${faultText(s.fault)}`),
      check('save', Boolean(i.saveMap), 'Set to keep its map', 'Not set to keep its map', { fix: true }),
      check('resume', Boolean(i.resume), 'Goes on after charging', 'Would not go on after charging', { fix: true }),
      check('dnd', !this.dndNow(), 'Do not disturb is not on now', `Do not disturb is on now (${this.localTime(i.dndStart)}–${this.localTime(i.dndEnd)})`, { fix: true }),
      check('mop', !s.waterBox, 'Water box and mop taken off', 'Water box is on: take it off, and the mop', { soft: true }),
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
    const today = now.toDateString(), time = clock(now.getHours() * 60 + now.getMinutes());
    for (const s of this.schedules) {
      if (!s.on || s.last === today || s.time !== time || !s.days.includes(now.getDay())) continue;
      s.last = today;
      this.saveSchedules(this.schedules);
      if (this.session) { this.note('A scheduled clean was skipped: the robot was busy.', 'warn'); continue; }
      try {
        await (s.rooms.length ? this.task('rooms', { map: s.map, rooms: s.rooms }) : this.task('all'));
        this.note('Scheduled clean started.');
      } catch (err) { this.note(`Scheduled clean did not start: ${err.message}`, 'bad'); }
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
      this.state.error = err.message;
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
    const worn = [['Main brush', i.mainBrush], ['Side brush', i.sideBrush], ['Filter', i.filter]]
      .filter(([, p]) => p?.percent != null && p.percent <= 10).map(([name, p]) => `${name} is at ${p.percent}%: replace it soon.`);
    return {
      // Idle on the charger is what "on the dock" means to a person.
      status: s.status === 2 && s.charging ? STATUS[6] : STATUS[s.status] ?? '...', battery: s.battery, charging: s.charging, fault: s.fault, faultText: faultText(s.fault),
      suction: this.ownSuction(), water: s.water, waterBox: s.waterBox, minutes: s.cleanTime, area: s.cleanArea, speed: s.speed, mode: s.mode, error: s.error,
      pose: this.pose, estimated: this.estimated,
      run: this.session && { kind: this.session.kind, rooms: this.session.rooms, seconds: Math.round((Date.now() - this.session.started) / 1000), mapped: this.session.scan ? Math.round(floorArea(this.session.scan) * 10) / 10 : 0 },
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
    // Leave it standing still, and its settings as they were. What a run in
    // progress still needs is owed until the app is opened again.
    if (this.zerosLeft) for (let n = 0; n < ZEROS; n++) await this.steer(0, 0).catch(() => {});
    await (this.running() ? this.putBack('suction') : this.putAllBack());
    this.sleep?.();
  }
}
