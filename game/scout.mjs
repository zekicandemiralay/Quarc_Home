// Drives the robot through the home: to map it without cleaning, or to clean
// chosen rooms by the app's own map, of which the robot knows nothing. Being
// steered it says nothing of its place, except in a run that is paused (seen on
// the real one): so a quiet run is begun, it comes off its dock and finds its
// bearings, it is paused, and from there on the app steers. explore.mjs decides
// where to for a map, sweep.mjs for a cleaning.
//
// The robot stops by itself about half a second after the last message, so it
// stands still when the app or the Wi-Fi is gone.
import fs from 'node:fs';
import path from 'node:path';
import { between, bytes, fit, keptOut, toCell } from './atlas.mjs';
import { angle, Clock, Explorer } from './explore.mjs';
import { decode, FLOOR, floorArea, unpack } from './map.mjs';
import { OUT, Sweeper } from './sweep.mjs';
import { said, w } from './web/words.js';

const LIMIT = 35 * 60000;      // ms of driving for a map; then it goes home with what it has
const LONGEST = 90 * 60000;    // and for a cleaning: the battery is empty before
export const LOWEST = 20;      // % of battery that it goes home with
const SAY = 250;               // ms between two messages that say the same
const OLDER = 3;               // m² at least of an older map, for it to help
const FITS = 60000;            // ms between two looks at how that one lies
const STALE = 30000;           // ms: a frame older than that is from before
const LOST = 60000;            // ms without a word of its place: then it is over
const ALONE = 600000;          // ms it waits for somebody when it does not get on
const BESIDE = 3;              // cells from an older map's floor that a way of before may lie
const PASSING = [0, 20, 47];   // faults that do not stop it: low battery, blocked
const ASKING = [{ piid: 2, value: '{"req_type":1,"frame_type":"I","force_type":1}' }];

const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

export class Scout {
  // `was`: what keep() wrote, to go on after the app was cut off.
  constructor(rover, { limit, was = null } = {}) {
    Object.assign(this, { rover, session: rover.session });
    this.job = this.session.job ?? null;  // what to clean: { map, jobs }, or nothing for a map
    this.limit = limit ?? (this.job ? LONGEST : LIMIT);
    this.stage = was ? 'driving' : 'leaving';  // 'leaving', 'driving', 'returning', 'over'
    this.held = Boolean(was);
    this.file = path.join(rover.dir, 'runs', String(this.session.id));
    this.mapId = was?.mapId ?? null;
    this.dock = was?.dock ?? null;
    this.driven = was?.driven ?? 0;   // ms
    this.explorer = was ? (this.job ? Sweeper : Explorer).from(was.explorer) : null;
    this.first = [];                  // its places while it came off the dock
    this.clock = new Clock();
    this.lastFix = Date.now();
    this.sent = { v: 0, w: 0, at: 0, out: 0 };
    this.fan = 0;                     // the suction it should have now
    this.notes = [];
    this.done = this.session.done;    // known once it is over
    if (this.explorer) { this.recall(); this.show(); }
  }

  // ── An older map of the home ──────────────────────────────────────────────
  // It shows where to look first, and the ways through the doors. Where it lies
  // is known by the dock, and the better the more of the home has been seen.
  recall() {
    if (this.job) return this.recallJob();
    try {
      const { atlas } = this.rover;
      // The one in use, as somebody trusts that; the largest when it is only a corner.
      const maps = (atlas?.list() ?? []).filter((m) => m.area >= OLDER).sort((a, b) => b.area - a.area);
      const best = maps.find((m) => m.id === atlas.active && m.area > 0.5 * maps[0].area) ?? maps[0];
      const map = best && atlas.get(best.id);
      if (!map?.dock || !this.dock) return;
      this.older = { map, grid: bytes(map.grid).map((v) => (v === FLOOR ? 1 : 0)) };
      this.routes(map);
      this.rover.log(`mapping: with the map "${map.name}" as a hint`);
      this.lay(map.dock);
    } catch (err) { this.rover.log(`mapping, older map: ${err.message}`); }
  }

  // To clean by: the map the rooms were chosen on, with what must be left out.
  recallJob() {
    const map = this.rover.atlas.get(this.job.map), mop = Boolean(this.rover.state.waterBox);
    this.older = { map, grid: bytes(map.grid).map((v) => (v === FLOOR ? 1 : 0)) };
    const { grid } = this.older, labels = bytes(map.labels), target = new Uint8Array(grid.length), floor = Uint8Array.from(grid);
    try { this.routes(map); } catch (err) { this.rover.log(`earlier routes: ${err.message}`); }
    keptOut(map, { mop, doors: true }).forEach((out, i) => { if (out) grid[i] = floor[i] ? OUT : 0; });
    this.job.jobs.forEach(({ room, area }, n) => {
      const [x0, y0] = area ? toCell(map, { x: area[0], y: area[1] }) : [], [x1, y1] = area ? toCell(map, { x: area[2], y: area[3] }) : [];
      for (let i = 0; i < target.length; i++) {
        if (target[i] || !floor[i]) continue;
        const col = (i % map.w) + 0.5, row = Math.floor(i / map.w) + 0.5;
        if (area ? col >= x0 && col < x1 && row >= y0 && row < y1 : labels[i] === room) target[i] = n + 1;
      }
    });
    this.older.target = target;
    this.lay(map.dock);
  }

  // Where the robot itself has driven before there is a way, such as through a
  // narrow door. But on long runs it loses its place, so only close to the map's floor.
  routes(map) {
    const dir = path.join(this.rover.dir, 'runs'), { grid } = this.older, floor = Uint8Array.from(grid);
    const near = (c, r) => {
      for (let y = Math.max(0, r - BESIDE); y <= Math.min(map.h - 1, r + BESIDE); y++) for (let x = Math.max(0, c - BESIDE); x <= Math.min(map.w - 1, c + BESIDE); x++) if (floor[y * map.w + x]) return true;
      return false;
    };
    for (const f of fs.readdirSync(dir).filter((n) => /^\d+\.json$/.test(n)).sort().slice(-20)) {
      const { scan, area } = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (!scan?.dock || !scan.path || area < OLDER) continue;
      const into = between(scan.dock, map.dock);
      for (const line of scan.path) {
        line.slice(1).forEach(([x, y], i) => {
          const [fromX, fromY] = line[i], n = Math.ceil(Math.hypot(x - fromX, y - fromY) / 25);
          if (n > 40) return;  // a leap
          for (let s = 0; s <= n; s++) {
            const [col, row] = toCell(map, into({ x: fromX + ((x - fromX) * s) / (n || 1), y: fromY + ((y - fromY) * s) / (n || 1) })).map(Math.floor);
            for (const [c, r] of [[col, row], [col + 1, row], [col - 1, row], [col, row + 1], [col, row - 1]]) if (c >= 0 && r >= 0 && c < map.w && r < map.h && near(c, r)) grid[r * map.w + c] = 2;
          }
        });
      }
    }
  }

  lay(dock) {
    const { map, grid, target } = this.older, into = between(this.dock, dock);
    const on = (cells) => (x, y) => {
      const [col, row] = toCell(map, into({ x, y })).map(Math.floor);
      return col >= 0 && row >= 0 && col < map.w && row < map.h ? cells[row * map.w + col] : 0;
    };
    this.explorer.expects(on(grid), target && on(target));
    this.laid = Date.now();
  }

  refit() {
    if (!this.older || !this.explorer.hint || Date.now() - this.laid < FITS) return;
    const scan = this.explorer.scan(this.dock);
    if (floorArea(scan) < 2) return;
    const { dock, share } = fit(this.older.map, scan, 0.01);
    this.jot('hint', Date.now(), dock.x, dock.y, dock.heading, share.toFixed(2));
    this.lay(dock);
  }

  get going() { return this.stage !== 'over'; }
  get shown() { return this.held ? 3 : this.stage === 'returning' ? 5 : 1; }  // as a status: paused, on its way home, under way

  start() {
    const loop = async (ms, job) => {
      while (this.going) {
        try { await job(); } catch (err) { this.rover.log(`mapping: ${err.message}`); }
        await pause(ms);
      }
    };
    this.loops = Promise.all([this.run().catch((err) => this.stopped(err)), loop(500, () => this.ask()), loop(900, () => this.askAccount()), loop(2000, () => { this.refit(); this.show(); this.keep(); })]);
  }

  // ── Its place ─────────────────────────────────────────────────────────────
  async ask() {
    const got = await this.rover.action(6, 1, ASKING, 1200).catch(() => null);
    for (const o of got?.out ?? []) this.frame(o && typeof o === 'object' ? o.value : o);
  }

  // The account often knows sooner than the robot answers over Wi-Fi.
  async askAccount() {
    const { cloud } = this.rover;
    if (!cloud?.updates || this.held) return;
    const found = await cloud.updates(Math.floor(Math.max(this.session.started, this.lastMade ?? 0) / 1000) - 3);
    found.sort((a, b) => a.time - b.time).forEach((f) => this.frame(f.data));
  }

  frame(data) {
    const raw = typeof data === 'string' && data.length >= 40 && unpack(data);
    const map = raw && decode(raw, { saved: false });
    if (!map?.robot || !map.time || !this.going) return;
    const now = Date.now(), lag = now - map.time;
    if (lag > STALE) return;  // of the run before
    if (this.stage === 'leaving') {
      if (map.time < this.session.started - 5000) return;
      if (this.mapId !== map.mapId) { this.mapId = map.mapId; this.first = []; this.dock = null; }
      if (map.dock) this.dock = map.dock;  // whole maps only, and the account's small ones are ahead of them
    }
    if (map.time <= this.stamp) return;  // known already
    const t = this.clock.time(map.time, now);
    if (this.stage === 'leaving') {
      this.first.push({ ...map.robot, t });
      this.rover.pose = { ...map.robot };
    } else if (map.mapId === this.mapId) {
      const { touches } = this.explorer;
      this.explorer.fix(map.robot, t);
      this.jot('fix', t, map.type, map.robot.x, map.robot.y, map.robot.heading, lag, this.explorer.touches > touches ? 'touch' : '');
    } else return;
    this.stamp = this.lastMade = map.time;
    this.lastFix = now;
  }

  // ── Driving ───────────────────────────────────────────────────────────────
  get what() { return this.job ? 'cleaning by driving' : 'mapping'; }  // for the log

  async run() {
    if (this.stage === 'leaving' && !(await this.leave())) return;
    while (this.going) {
      await pause(100);
      if (!this.going) return;  // sent home meanwhile: one more step would call that off
      const now = Date.now(), { explorer } = this;
      if (this.held) {
        this.lastRound = null;
        this.lastFix = now;
        if (this.waits && now - this.waits > ALONE) return this.goHome();
        continue;
      }
      this.driven += Math.min(500, now - (this.lastRound ?? now));
      this.lastRound = now;
      if (now - this.lastFix > LOST) { this.rover.log(`${this.what}: no word of its place any more`); return this.goHome(); }
      if (this.stage === 'driving' && (this.driven > this.limit || this.rover.state.battery <= LOWEST)) this.comeBack(now, !this.job);
      if (explorer.caught) { await this.help(now); continue; }
      const out = explorer.drive(now);
      if (this.job) this.power();
      this.rover.pose = explorer.track.now(now);
      this.rover.estimated = true;
      if (out) this.say(...out.map(Math.round), now);
      else if (this.stage === 'driving') this.comeBack(now);
      else return this.goHome();
    }
  }

  // Off the dock by itself, until it knows its own place and the dock's.
  async leave() {
    const since = Date.now();
    let far = false;
    while (this.going && !far) {
      await pause(200);
      if (this.held) continue;
      const p = this.first.at(-1);
      far = p && this.dock && Math.hypot(p.x - this.dock.x, p.y - this.dock.y) > 450;
      if (!far && Date.now() - since > 90000) {
        if (this.job) {
          this.rover.note('warn', w('The robot did not say where it is, so the app could not drive it to the room. It needs light to find its way.'));
          await this.goHome();
        } else {  // it cleans on, quietly, and the map comes from that
          this.stage = 'over';
          this.rover.cleansInstead();
        }
        return false;
      }
    }
    if (!this.going) return false;
    await this.patiently(() => this.rover.action(2, 2));
    await this.blow();
    // Walls mostly run as the dock stands.
    const heading = angle(this.dock.heading);
    const about = { axis: heading - Math.round(heading / 90) * 90, dock: this.dock };
    this.explorer = this.job ? new Sweeper({ ...about, jobs: this.job.jobs }) : new Explorer(about);
    this.recall();
    this.first.forEach((p, i) => {
      const before = this.first[i - 1];
      this.explorer.passed(before && Math.hypot(p.x - before.x, p.y - before.y) < 700 ? before : p, p);
    });
    this.stage = 'driving';
    this.lastFix = Date.now();
    return this.going;
  }

  say(v, turn, now) {
    const { sent, explorer } = this;
    const same = Math.abs(v - sent.v) <= 20 && Math.abs(turn - sent.w) <= 6 && !v === !sent.v;
    if (same && (now - sent.at < SAY || (!v && !turn && sent.zeros > 8 && now - sent.at < 2000))) return;
    if (sent.out >= 4) return;  // the link is slow: no pile of old orders
    Object.assign(sent, { v, w: turn, at: now, out: sent.out + 1, zeros: v || turn ? 0 : (sent.zeros ?? 0) + 1 });
    const entry = explorer.track.tell(v, turn, now);
    this.rover.steer(v, turn, 700).then(() => true, () => false).then((heard) => {
      sent.out--;
      if (heard) explorer.track.answered(entry, Date.now() - now); else explorer.track.untell(entry);
      this.jot('told', now, v, turn, heard ? Date.now() - now : 'lost', explorer.plan?.kind ?? '');
    });
  }

  async halt() {
    for (let i = 0; i < 3; i++) await this.rover.steer(0, 0, 700).catch(() => {});
  }

  // Told to back off it did not move, and again: something holds it, or its
  // camera sees nothing and it goes on in the dark, thinking that it stands.
  async help(now) {
    const { x, y } = this.rover.pose;
    this.rover.log(`${this.what}: does not get on, or lost its place, at ${Math.round(x)}, ${Math.round(y)}`);
    this.rover.note('warn', w('The robot does not get on, or has lost its place. Turn the light on where it is and look whether something holds it, then press “Go on”.'));
    await this.hold().catch(() => {});
    this.waits = now;
  }

  // Asked to come home: back the way it came, and only from the front of the
  // dock on by itself. False when the robot has to find it alone.
  comesBack() {
    if (this.stage !== 'driving' || this.rover.state.fault !== (this.fault ?? 0)) return false;
    if (this.held) this.takeUp();
    this.comeBack(Date.now(), false);  // not all is done
    return true;
  }

  // To its dock along the way it knows, as the robot itself knows little of it.
  comeBack(now, done = true) {
    this.stage = 'returning';
    this.done = done;
    if (this.job) this.blow(0);
    const h = (this.dock.heading * Math.PI) / 180;
    this.explorer.returnTo(this.dock.x + 700 * Math.cos(h), this.dock.y + 700 * Math.sin(h), now);
  }

  async goHome() {
    this.end();
    await this.halt();
    await this.patiently(() => this.rover.action(3, 1)).catch((err) => this.rover.log(`${this.what}, going home: ${err.message}`));
  }

  stopped(err) {
    this.rover.log(`${this.what} stopped: ${err.stack ?? err.message}`);
    return this.goHome();
  }

  // ── What is asked of it meanwhile ─────────────────────────────────────────
  async hold() {
    this.held = true;
    if (this.explorer) await this.halt();
    await this.patiently(() => this.rover.action(2, 2));
  }

  // A message can be lost on the way, and these ones matter.
  async patiently(send) {
    for (let i = 0; ; i++) {
      try { return await send(); } catch (err) { if (i >= 4) throw err; }
      await pause(400);
    }
  }

  async goOn() {
    if (this.stage === 'leaving') await this.patiently(() => this.rover.action(2, 1));
    this.takeUp();
  }

  takeUp() {
    this.explorer?.rest();
    this.waits = null;
    this.lastFix = Date.now();
    this.fault = this.rover.state.fault;
    this.held = false;
  }

  // Over, whatever the reason. What it has seen stays in the session.
  end() {
    if (!this.going) return;
    this.stage = 'over';
    this.show();
    this.keep();
    this.session.done = Boolean(this.done);
    if (this.job) this.report();
    if (this.rover.session === this.session) this.rover.keepSession();
  }

  get area() { return this.explorer ? Math.round(this.explorer.area() * 10) / 10 : 0; }  // m² cleaned

  // What came of a cleaning, for its record.
  report() {
    const { explorer, session, job: { jobs } } = this;
    const missed = explorer ? explorer.missed() : jobs.map((_, n) => n);
    session.cleaned = this.area;
    // Cut short: what is still to do. Else what it found no way to.
    session.missed = jobs.filter((_, n) => (this.done ? missed.includes(n) : !explorer || explorer.open(n))).map((j) => j.name);
    const reached = jobs.filter((_, n) => !missed.includes(n));
    session.reached = reached.map((j) => j.room).filter(Boolean);
    session.areas = reached.flatMap((j) => j.areas);  // where the map can learn from it
  }

  // The fan cannot be switched off while it is steered: for mapping and on the
  // way its lowest step it is.
  blow(suction = this.fan) {
    this.fan = suction;
    return this.rover.set(2, 3, suction).catch((err) => this.rover.log(`${this.what}, suction: ${err.message}`));
  }

  // Changed by hand meanwhile: for all that is still to be cleaned.
  chosen(name, value) {
    if (!this.going || !this.job) return;
    for (const job of this.job.jobs) job[name] = value;
    this.at = null;
  }

  // In a room: as that one is set.
  power() {
    const { explorer: { plan, job }, rover } = this;
    if (plan?.kind !== 'lane' || job === null || job === this.at) return;
    const { suction, water } = this.job.jobs[this.at = job];
    if (suction !== this.fan) this.blow(suction);
    if (rover.state.waterBox && water !== rover.state.water) rover.set(4, 5, water).catch((err) => rover.log(`${this.what}, water: ${err.message}`));
  }

  // What the robot says of itself, every second or two.
  watch({ status, fault, suction }) {
    if (!this.going || this.stage === 'leaving') return;
    if (suction !== this.fan) {
      this.rover.log(`${this.what}: the robot had turned the suction to ${suction}`);
      this.blow();
    }
    // Sent home, or begun to clean, by the keys on the robot itself.
    this.other = (this.held ? [5, 6] : [1, 5, 6, 7]).includes(status) ? (this.other ?? 0) + 1 : 0;
    if (this.other >= 3) { this.end(); if ([1, 7].includes(status) && !this.job) this.rover.cleansInstead(false); return; }
    if (this.held) return;
    if (fault !== this.fault && !PASSING.includes(fault)) {
      this.hold().catch(() => {});
      this.rover.note('warn', this.job ? w('The cleaning waits. Put right what is wrong, then press “Go on”.') : w('The mapping waits. Put right what is wrong, then press “Go on”.'));
    }
    this.fault = fault;
  }

  // ── What is kept ──────────────────────────────────────────────────────────
  show() {
    const scan = this.explorer?.drawn(this.dock);
    if (scan) this.rover.showRun(scan, [this.explorer.path]);
  }

  // For going on after a cut, and a journal of the drive for looking into it.
  keep() {
    if (!this.explorer) return;
    const { mapId, dock, driven } = this;
    fs.writeFileSync(`${this.file}.drive`, JSON.stringify({ mapId, dock, driven, explorer: this.explorer.save() }));
    if (this.notes.length) fs.appendFileSync(`${this.file}.told`, `${this.notes.splice(0).join('\n')}\n`);
  }

  jot(...words) { this.notes.push(words.join(' ')); }
}

export const kept = (rover, id) => {
  try { return JSON.parse(fs.readFileSync(path.join(rover.dir, 'runs', `${id}.drive`), 'utf8')); } catch { return null; }
};
