// Mapping by driving, without cleaning: where to drive next, and what has been
// learned on the way. The robot only says where it is, every second or two and
// a second or two late; it does not say that it touched something. So its place
// is worked out from what it was told since, and a wall is where it was told to
// go on and did not.
//
// It drives in straight lanes along the walls' direction, and next always to
// where most is to be learned for the time it takes. First in wide lanes, to
// see all of the home; then closer, to find the openings it went past; and last
// along the walls, wherever a door would fit between two places it touched.
// Knows nothing of the network or of files: robot.mjs drives by it.
import { FLOOR, WALL } from './map.mjs';
import { closeHoles } from './rooms.mjs';

const CELL = 50, N = 480, ORIGIN = -12000;   // a square of 24 m around where it began
export const BODY = 170;     // mm: half as wide as the robot, a little less
const FRONT = 210;           // mm from its middle to what it has touched
const AHEAD = 2000;          // mm it looks ahead when weighing a lane
const LONGEST = 6000;        // mm in one lane
const KEEPS = 700;           // ms it goes on without hearing anything new
const BACK = 110;            // mm back from what it has touched
const SILENT = 7000;         // ms without a place: it stands and waits
const SPEED = { known: 300, tight: 250, lane: 250, back: 150, turn: 120 };
const TOUCH = 5;             // seconds a touched wall costs, for weighing
// The rounds: how far beside its way counts as seen (mm), up to where a touched
// wall probably goes on beside the touch (mm), how wide a lane must be free of
// touches (cells to each side), and how much it must promise (m²).
const ROUNDS = [
  { beside: 400, likely: 500, free: 3, least: 0.15 },
  { beside: 200, likely: 300, free: 3, least: 0.07 },
  { beside: 200, likely: 0, free: 1, least: 0.07 },   // every stretch of wall where a door would still fit
];
const SEEN = 9;
const SHORT = 120;           // mm it may fall short before that means a touch

const rad = (deg) => (deg * Math.PI) / 180;
export const angle = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
const between = (v, a, b) => Math.max(a, Math.min(b, v));
const at = (x, y) => Math.floor((y - ORIGIN) / CELL) * N + Math.floor((x - ORIGIN) / CELL);
const middle = (i) => [ORIGIN + ((i % N) + 0.5) * CELL, ORIGIN + (Math.floor(i / N) + 0.5) * CELL];
const disc = (r) => {
  const out = [], k = Math.ceil(r / CELL);
  for (let y = -k; y <= k; y++) for (let x = -k; x <= k; x++) if (Math.hypot(x, y) * CELL <= r) out.push(y * N + x);
  return out;
};
const UNDER = disc(BODY), TRIED = disc(110), SCRAPES = disc(100), FITS = disc(145), EASY = disc(200), NEAR = disc(400), HOME = disc(600), DOCK = disc(120);
const FIXED = 2;             // in `wall`: no place to drive to, whatever it finds there

// ── Where it is ─────────────────────────────────────────────────────────────
export class Track {
  constructor() {
    this.base = null;    // the robot's last word, with its time
    this.told = [];
    this.spin = 0.7;     // how much of a turn it makes of what it is told; measured as it goes
    this.pace = 1;       // and of a way
    this.late = 250;     // ms from the telling to the doing, as its clock has it; measured too
    this.still = null;   // its last word while it was not turning, and the turn told since
  }

  // What it was told, and when (ms). Taken back when that turns out to be lost.
  tell(v, w, t) {
    const entry = { v, w, t };
    this.told.push(entry);
    if (this.told.length > 400) this.told.splice(0, 200);
    return entry;
  }

  untell(entry) {
    const i = this.told.indexOf(entry);
    if (i >= 0) this.told.splice(i, 1);
  }

  // Where that takes it from a place, between two times. `asked`: the turn as told.
  follow(p, from, to) {
    let { x, y, heading } = p, gone = 0, asked = 0;
    for (let i = 0; i < this.told.length; i++) {
      const c = this.told[i];
      const a = Math.max(from, c.t + this.late), b = Math.min(to, (this.told[i + 1]?.t ?? Infinity) + this.late, c.t + KEEPS + this.late);
      if (b <= a || (!c.v && !c.w)) continue;
      const s = (b - a) / 1000, turn = c.w * s * this.spin, h = rad(heading + turn / 2), way = c.v * s * this.pace;
      x += way * Math.cos(h); y += way * Math.sin(h);
      heading += turn; gone += way; asked += c.w * s;
    }
    return { x, y, heading, gone, asked };
  }

  now(t) { return this.base && this.follow(this.base, this.base.t, t); }

  // Where it will be when what is told now takes hold: all that was told before
  // is done by then. Steering by where it is now would overshoot by half a turn.
  then(t) { return this.now(t + this.late); }

  // True when the robot's last word is from after its last move.
  settled() {
    const i = this.told.findLastIndex((c) => c.v || c.w);
    return !!this.base && (i < 0 || this.base.t >= Math.min(this.told[i].t + KEEPS, this.told[i + 1]?.t ?? Infinity) + this.late + 200);
  }

  telling(t) { const c = this.told.findLast((o) => o.t + this.late <= t); return c && t < c.t + this.late + KEEPS ? c : { v: 0, w: 0 }; }
  turning(t) { return Math.abs(this.telling(t).w) > 10; }
  speed(t) { return Math.max(0, this.telling(t).v); }

  // The robot's own word, `t`: when it was there. Returns the one before.
  fix(pose, t) {
    const last = this.base;
    if (last && t <= last.t) return null;
    const due = last && this.follow(last, last.t, t);
    this.base = { ...pose, t };
    if (!last) return null;
    // How much it made of what it was told: of a way, and of a whole turn (from
    // one word of it while it was not turning to another).
    const came = Math.hypot(pose.x - last.x, pose.y - last.y), [v0, v1] = [this.speed(last.t), this.speed(t)];
    if (Math.abs(due.asked) < 20 && due.gone > 100) {
      if (v0 && v1) {
        const made = came / due.gone;
        if (made > 0.8 && made < 1.25) this.pace = between(this.pace * (0.8 + 0.2 * made), 0.5, 1.3);
      } else if (v0 || v1) {  // set off or stopped in between
        const ms = ((v1 ? due.gone - came : came - due.gone) / (v0 || v1)) * 1000;
        if (came > 60 && Math.abs(ms) < 600) this.late = between(this.late + 0.3 * ms, -300, 900);
      }
    }
    if (![-300, 0, 300].some((d) => this.turning(t + d))) {
      if (this.still && t - this.still.t < 12000) {
        const { asked } = this.follow(this.still, this.still.t, t), meant = asked * this.spin;
        const made = meant + angle(pose.heading - this.still.heading - meant);
        // The longer the turn, the surer.
        const sure = Math.min(0.5, Math.abs(asked) / 800);
        if (Math.abs(asked) > 100 && Math.abs(asked) < 400) this.spin = between(this.spin * (1 - sure + sure * (made / meant)), 0.35, 1.3);
      }
      this.still = this.base;
    }
    return last;
  }

  // It stood against something from its last word on, whatever it was told.
  blocked() {
    for (let i = this.told.length - 1; i >= 0; i--) {
      if (this.told[i].v > 0) this.told[i].v = 0;
      if (this.told[i].t + this.late <= this.base.t) break;
    }
  }
}

// ── What it has learned, and where to go ────────────────────────────────────
export class Explorer {
  // `axis`: the way the walls run, in degrees (they mostly run as the dock does).
  // `dock`: it keeps clear of it.
  constructor({ axis = 0, dock = null } = {}) {
    this.track = new Track();
    this.axis = axis;
    this.dock = dock;
    this.log = [];         // all it has learned, in order: [x, y, x, y] passed, [x, y, heading] touched
    this.floor = new Uint8Array(N * N);              // it stood on this
    this.wall = new Uint8Array(N * N);               // it touched something here
    this.likely = new Uint8Array(N * N).fill(255);   // how far beside that, in cm
    this.beside = new Uint8Array(N * N).fill(255);   // how far its way was from here, in cm
    this.given = new Uint8Array(N * N);              // tried from here in this direction (a bit each)
    this.shut = new Uint8Array(N * N);               // how often it did not get through here
    this.path = [];
    this.round = 0;
    this.plan = null;      // { kind: 'go' | 'lane' | 'back', … }
    this.trouble = [];     // places where its known way was blocked
    this.touches = 0;
    this.heard = [];       // its last words, of two or three seconds
    this.ended = null;     // the lane before this plan
    this.seen = null;      // the last place whose floor was noted
    this.done = false;
    if (dock) for (const d of DOCK) this.wall[at(dock.x, dock.y) + d] = FIXED;
  }

  // To go on later, or in another program.
  save() {
    const { axis, dock, log, round, track: { spin, pace, late } } = this;
    return { axis, dock, log, round, track: { spin, pace, late } };
  }

  static from({ axis, dock, log, round, track }) {
    const e = new Explorer({ axis, dock });
    for (const [x, y, a, b] of log) { if (b === undefined) e.touched({ x, y }, a); else e.passed({ x, y }, { x: a, y: b }); }
    e.round = round;
    Object.assign(e.track, track);
    return e;
  }

  // It has been standing, and may have been moved: nothing of before counts.
  rest() { this.plan = null; this.ended = null; this.heard = []; this.seen = null; this.track.still = null; }

  // ── Learning ──────────────────────────────────────────────────────────────
  // It has been from one place to the other: all under it is floor.
  passed(a, b) {
    this.log.push([a.x, a.y, b.x, b.y].map(Math.round));
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 25));
    for (let s = 0; s <= n; s++) {
      const x = a.x + ((b.x - a.x) * s) / n, y = a.y + ((b.y - a.y) * s) / n, i = at(x, y);
      for (const d of UNDER) {
        if (this.wall[i + d] === FIXED) continue;
        this.floor[i + d] = 1; this.wall[i + d] = 0; this.likely[i + d] = 255;
      }
      if (s % 2 === 0) this.look(x, y);
    }
    const last = this.path.at(-1);
    if (!last || Math.hypot(b.x - last[0], b.y - last[1]) >= 80) this.path.push([Math.round(b.x), Math.round(b.y)]);
  }

  // What is beside its way counts as seen, as far as no wall is in between.
  look(x, y) {
    for (let a = 0; a < 360; a += 10) {
      const c = Math.cos(rad(a)), s = Math.sin(rad(a));
      for (let r = 50; r <= ROUNDS[0].beside; r += 50) {
        const i = at(x + r * c, y + r * s);
        if (this.wall[i]) break;
        if (this.beside[i] > r / 10) this.beside[i] = r / 10;
      }
    }
  }

  // It was told to go on and did not: something is in front of it.
  touched(p, heading) {
    this.touches++;
    this.log.push([p.x, p.y, heading].map(Math.round));
    for (let a = -40; a <= 40; a += 8) {
      const h = rad(heading + a), i = at(p.x + FRONT * Math.cos(h), p.y + FRONT * Math.sin(h));
      if (!this.floor[i] && !this.wall[i]) this.wall[i] = 1;
    }
    const h = rad(heading), fx = p.x + FRONT * Math.cos(h), fy = p.y + FRONT * Math.sin(h);
    for (const side of [-1, 1]) {
      for (let r = 100; r <= ROUNDS[0].likely; r += 25) {
        const i = at(fx - Math.sin(h) * r * side, fy + Math.cos(h) * r * side);
        if (this.floor[i]) break;   // it went through there: the wall ends
        this.likely[i] = Math.min(this.likely[i], r / 10);
      }
    }
  }

  // What the robot says of its place at the time `t` (ms, this computer's clock).
  fix(pose, t) {
    const last = this.track.fix(pose, t), plan = this.plan;
    if (!this.seen) { this.seen = pose; this.heard = [{ ...pose, t }]; this.passed(pose, pose); return; }
    if (!last) return;
    const due = Math.abs(this.track.follow(last, last.t, t).gone), came = Math.hypot(pose.x - last.x, pose.y - last.y);
    // A leap is the robot correcting itself: it did not drive over what is between.
    if (came < due + 400) this.passed(this.seen, pose); else this.passed(pose, pose);
    this.seen = pose;
    if (plan?.kind === 'back') { this.heard = [{ ...pose, t }]; return; }
    // How far it should have come within a plan: this one, and the lane before
    // it if that was over before the robot could say that it was stopped.
    for (const [p, until] of [[this.ended, this.ended?.until], [plan, Infinity]]) {
      if (!p?.from) continue;
      const { late } = this.track;
      const lacks = (old) => {
        // Where it should be by now, and the part of the way that is the plan's.
        const meant = this.track.follow(old, old.t, t);
        const to = this.track.follow(old, Math.max(p.from + late, old.t), Math.min(until + late, t));
        const dx = to.x - old.x, dy = to.y - old.y, due = Math.hypot(dx, dy);
        return { due, short: due ? ((meant.x - pose.x) * dx + (meant.y - pose.y) * dy) / due : 0 };
      };
      // It stands now, too: what it lost a while ago was something else.
      const now = lacks(this.heard.at(-1));
      if (now.short < 0.3 * now.due || now.short < 50) continue;
      if (this.heard.some((old) => { const { due, short } = lacks(old); return due > SHORT && short > SHORT + 0.12 * due; })) return this.stopped(pose, t, p);
    }
    this.heard = [...this.heard.filter((o) => t - o.t < 2500), { ...pose, t }];
  }

  // Something is in its way.
  stopped(pose, t, plan) {
    this.ended = null;
    this.heard = [{ ...pose, t }];
    this.track.blocked();
    if (plan.kind === 'lane') {
      this.touched(pose, pose.heading);
      this.tried(plan.cell, plan.dir);
    } else {
      // It has been there before, so it is a little off, and tries again; but
      // rather another way, and after four times not there any more.
      this.trouble.push([pose.x, pose.y]);
      const h = rad(pose.heading), i = at(pose.x + 100 * Math.cos(h), pose.y + 100 * Math.sin(h));
      for (const d of TRIED) this.shut[i + d]++;
    }
    this.plan = { kind: 'back', from: t, until: null };
  }

  tried(cell, dir) { for (const d of TRIED) this.given[cell + d] |= 1 << dir; }

  // ── Choosing ──────────────────────────────────────────────────────────────
  // Where its middle can be without leaving the floor it knows: 2 with room to
  // spare, 1 when it just fits. `loose`: also where it would scrape along, and
  // where it was stopped before.
  room(loose = false) {
    const ok = new Uint8Array(N * N);
    const all = (i, cells) => { for (const d of cells) if (!this.floor[i + d]) return false; return true; };
    for (let i = N * 5; i < N * (N - 5); i++) {
      if (this.floor[i] && (loose || this.shut[i] < 4) && all(i, loose ? SCRAPES : FITS)) ok[i] = all(i, EASY) ? 2 : 1;
    }
    return ok;
  }

  // Where it can get to from a place. When that is next to nothing of what it
  // knows, it stands where it should not quite fit, and may scrape its way out.
  around(p) {
    let out;
    for (const loose of [false, true]) {
      const ok = this.room(loose);
      out = { ok, ...this.reach(p, ok) };
      let all = 0, can = 0;
      for (let i = 0; i < ok.length; i++) if (ok[i]) { all++; if (out.time[i] < Infinity) can++; }
      if (can * 3 > all) break;
    }
    return out;
  }

  // The time to every place it can get to, in seconds, and the way there.
  reach(from, ok) {
    const time = new Float32Array(N * N).fill(Infinity), before = new Int32Array(N * N).fill(-1);
    let start = at(from.x, from.y);
    if (!ok[start]) {  // the nearest good place
      let best = -1, d = Infinity;
      for (const k of NEAR) {
        const i = at(from.x, from.y) + k;
        if (!ok[i]) continue;
        const [x, y] = middle(i), far = Math.hypot(x - from.x, y - from.y);
        if (far < d) { d = far; best = i; }
      }
      if (best < 0) return { time, before, start: -1 };
      start = best;
    }
    time[start] = 0;
    // Steps cost little and alike: buckets of a tenth of a second do for a queue.
    const buckets = [[start]], step = CELL / SPEED.known, slant = step * Math.SQRT2;
    const steps = [[1, step], [-1, step], [N, step], [-N, step], [N + 1, slant], [N - 1, slant], [1 - N, slant], [-N - 1, slant]];
    for (let b = 0; b < buckets.length; b++) {
      const bucket = buckets[b];
      if (!bucket) continue;
      for (const i of bucket) {  // it may grow meanwhile
        if (Math.floor(time[i] * 10) !== b) continue;
        for (const [d, cost] of steps) {
          const j = i + d, t = time[i] + (ok[j] === 2 ? cost : 2 * cost) + this.shut[j];
          if (ok[j] && t < time[j] - 1e-4) { time[j] = t; before[j] = i; (buckets[Math.floor(t * 10)] ??= []).push(j); }
        }
      }
    }
    return { time, before, start };
  }

  fresh(k) { return !this.floor[k] && !this.wall[k] && this.beside[k] * 10 > ROUNDS[this.round].beside; }

  // What a lane from a place would teach: m² not seen yet, less sure the further
  // away and behind what is probably a wall; and how far it could go.
  worth(i, dir) {
    const h = rad(this.axis + dir * 90), [x0, y0] = middle(i), cx = Math.cos(h), cy = Math.sin(h);
    const { beside, likely, free } = ROUNDS[this.round], wide = beside / CELL;
    let gain = 0, far = 0, sure = 1;
    for (let s = -2; s * CELL <= AHEAD; s++) {  // from a little behind its front: a wall may be right there
      const x = x0 + cx * (BODY + s * CELL), y = y0 + cy * (BODY + s * CELL);
      let fresh = 0;
      for (let side = -wide; side <= wide; side++) {
        const k = at(x - cy * side * CELL, y + cx * side * CELL);
        if (side >= -free && side <= free && this.wall[k]) return { gain, far };
        // The nearer to a touch, the less likely that the wall ends there.
        if (side >= -3 && side <= 3 && this.likely[k] * 10 <= likely) sure = Math.min(sure, Math.max(0.15, (this.likely[k] * 10 - 100) / 500));
        if (this.fresh(k)) fresh++;
      }
      if (s < 1) continue;
      far = s * CELL;
      gain += sure * fresh * CELL * CELL * 1e-6 * Math.exp(-far / 1500);
    }
    return { gain, far };
  }

  choose(p) {
    const { ok, time, before, start } = this.around(p);
    if (start < 0) return null;
    const ways = [0, 1, 2, 3].map((dir) => {
      const h = rad(this.axis + dir * 90);
      const ahead = (mm) => at(ORIGIN + N * CELL / 2 + Math.cos(h) * mm, ORIGIN + N * CELL / 2 + Math.sin(h) * mm) - at(ORIGIN + N * CELL / 2, ORIGIN + N * CELL / 2);
      return { dir, ahead: [300, 500, 800].map(ahead), turn: Math.abs(angle(this.axis + dir * 90 - p.heading)) / (SPEED.turn * this.track.spin) };
    });
    for (; this.round < ROUNDS.length; this.round++) {
      let best = null;
      for (let i = 0; i < time.length; i++) {
        if (time[i] === Infinity) continue;
        for (const { dir, ahead, turn } of ways) {
          if (this.given[i] & (1 << dir) || !ahead.some((d) => this.fresh(i + d))) continue;
          const { gain, far } = this.worth(i, dir);
          if (gain < ROUNDS[this.round].least) continue;
          const score = gain / (time[i] + (time[i] > 0.5 ? 1 : 0) + turn + far / SPEED.lane + TOUCH);
          if (!best || score > best.score) best = { i, dir, score };
        }
      }
      if (best) return { ...best, way: this.wayTo(best.i, before, start, ok, p) };
      // Not on to the next round before it is sure of its place, and of the
      // floor it stands on.
      if (!this.track.settled()) return null;
    }
    return null;
  }

  // ── Ways ──────────────────────────────────────────────────────────────────
  wayTo(goal, before, start, ok, p) {
    const way = [];
    for (let i = goal; i !== start && i >= 0; i = before[i]) way.push(i);
    if (Math.hypot(middle(goal)[0] - p.x, middle(goal)[1] - p.y) < 130) return [];  // as good as there
    way.reverse();
    // Fewer corners: from each place as far ahead as there is a clear line, and
    // not from a wide place through a tight one.
    const clear = (a, j) => {
      const b = middle(way[j]), n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 25) || 1, least = Math.min(...way.slice(out.at, j + 1).map((i) => ok[i]));
      for (let s = 0; s <= n; s++) if (ok[at(a[0] + ((b[0] - a[0]) * s) / n, a[1] + ((b[1] - a[1]) * s) / n)] < least) return false;
      return true;
    };
    const out = Object.assign([], { at: 0 });
    let here = [p.x, p.y];
    while (out.at < way.length) {
      let j = Math.min(way.length - 1, out.at + 120);
      while (j > out.at && !clear(here, j)) j--;
      here = middle(way[j]);
      out.push({ x: here[0], y: here[1], tight: way.slice(out.at, j + 1).some((i) => ok[i] === 1) });
      out.at = j + 1;
    }
    return [...out];
  }

  // Back to a place it knows, such as in front of its dock. False if there is no way.
  returnTo(x, y, now) {
    this.home = { x, y };
    this.done = false;
    this.arrived = false;
    if (this.plan?.kind !== 'back') this.plan = null;
    return !!this.homeward(this.track.then(now));
  }

  homeward(p) {
    const { ok, time, before, start } = this.around(p);
    let goal = -1, d = Infinity;
    for (const k of HOME) {
      const i = at(this.home.x, this.home.y) + k;
      if (time[i] === Infinity) continue;
      const [a, b] = middle(i), far = Math.hypot(a - this.home.x, b - this.home.y);
      if (far < d) { d = far; goal = i; }
    }
    return goal < 0 || start < 0 ? null : this.wayTo(goal, before, start, ok, p);
  }

  // ── Driving ───────────────────────────────────────────────────────────────
  // What to tell it now: [mm/s, degrees/s], or null when all is done.
  drive(now) {
    const p = this.track.then(now);
    if (!p || now - this.track.base.t > SILENT) return [0, 0];
    this.waiting = false;
    for (let n = 0; n < 8 && !this.waiting && !this.done; n++) {
      const out = this.follow(p, now);
      if (out) return out;
    }
    return this.done ? null : [0, 0];
  }

  next(p, now) {
    if (this.home) {
      if (this.arrived) { this.done = true; return null; }
      const way = this.homeward(p);
      if (!way) { if (this.track.settled()) this.done = true; else this.waiting = true; return null; }
      return { kind: 'go', from: now, way, then: null };
    }
    const found = this.choose(p);
    if (found) return { kind: 'go', from: now, way: found.way, then: { kind: 'lane', cell: found.i, dir: found.dir, aim: this.axis + found.dir * 90 } };
    if (this.round >= ROUNDS.length && this.track.settled()) this.done = true; else this.waiting = true;
    return null;
  }

  // One plan at a time. Gives nothing when that one is over.
  follow(p, now) {
    const plan = this.plan ??= this.next(p, now);
    if (!plan) return null;
    const over = (then = null) => { this.plan = then; return null; };
    if (plan.kind === 'back') {
      plan.until ??= now + (BACK / SPEED.back) * 1000;
      return now < plan.until ? [-SPEED.back, 0] : over();
    }
    if (plan.kind === 'go') {
      const [to, after] = plan.way;
      if (!to) { if (!plan.then) this.arrived = true; return over(plan.then && { ...plan.then, from: now }); }
      const dx = to.x - p.x, dy = to.y - p.y, far = Math.hypot(dx, dy);
      // Near, or already past it.
      if (far < (after ? 110 : 60) || (plan.best < 130 && far > plan.best + 40)) { plan.way.shift(); plan.best = Infinity; return null; }
      plan.best = Math.min(plan.best ?? Infinity, far);
      const off = angle((Math.atan2(dy, dx) * 180) / Math.PI - p.heading);
      if (Math.abs(off) > 50) return this.turn(off);
      if (Math.abs(off) > (far < 250 ? 35 : 20)) return [120, this.turn(off)[1]];
      return [between(after ? 300 : far * 2, 120, to.tight ? SPEED.tight : SPEED.known), between(off * 3, -60, 60)];
    }
    // A lane: first face it, then go on until something is in the way or there
    // is nothing new any more.
    if (!plan.facing) {
      const off = angle(plan.aim - p.heading);
      if (Math.abs(off) > 5) return this.turn(off);
      Object.assign(plan, { facing: true, from: now, x: p.x, y: p.y });
    }
    const h = rad(plan.aim), cx = Math.cos(h), cy = Math.sin(h), { beside, free } = ROUNDS[Math.min(this.round, ROUNDS.length - 1)], wide = beside / CELL;
    let fresh = 0;
    for (let s = -1; s <= 7; s++) for (let side = -wide; side <= wide; side++) {
      const k = at(p.x + cx * (BODY + s * CELL) - cy * side * CELL, p.y + cy * (BODY + s * CELL) + cx * side * CELL);
      if (this.wall[k] && Math.abs(side) < free) fresh -= 100;
      else if (this.fresh(k)) fresh++;
    }
    if (fresh < 8 || Math.hypot(p.x - plan.x, p.y - plan.y) > LONGEST) {
      this.tried(plan.cell, plan.dir);
      this.ended = { ...plan, until: now };
      return over();
    }
    return [SPEED.lane, between(angle(plan.aim - p.heading) * 3, -60, 60)];
  }

  turn(off) { return [0, Math.sign(off) * between((Math.abs(off) * 2.5) / this.track.spin, 25, SPEED.turn)]; }

  // ── The map of it ─────────────────────────────────────────────────────────
  // As the robot's own maps are: floor and wall in a frame of their own.
  scan(dock = null) {
    const grid = Buffer.alloc(N * N);
    for (let i = 0; i < grid.length; i++) grid[i] = this.floor[i] ? FLOOR : this.wall[i] ? WALL : 0;
    // The gaps between two lanes: floor on both sides, close by, and no wall.
    const gap = Math.ceil((2 * (ROUNDS[0].beside - BODY)) / CELL) + 2;
    // And what it saw beside its way, up to the line of a wall it touched.
    const line = (i) => grid[i] === WALL || this.likely[i] !== 255;
    for (const d of [1, N, -1, -N]) {
      for (let i = N * 9; i < N * (N - 9); i++) {
        if (grid[i] !== FLOOR || grid[i + d] || line(i + d)) continue;
        let k = 1;
        while (k <= gap && !grid[i + d * k] && !line(i + d * k)) k++;
        if (k <= gap && (grid[i + d * k] === FLOOR || this.beside[i + d * (k - 1)] !== 255)) for (let s = 1; s < k; s++) grid[i + d * s] = SEEN;
      }
    }
    for (let i = 0; i < grid.length; i++) if (grid[i] === SEEN) grid[i] = FLOOR;
    let c0 = N, r0 = N, c1 = -1, r1 = -1;
    for (let i = 0; i < grid.length; i++) {
      if (!grid[i]) continue;
      const c = i % N, r = (i - c) / N;
      c0 = Math.min(c0, c); c1 = Math.max(c1, c); r0 = Math.min(r0, r); r1 = Math.max(r1, r);
    }
    if (c1 < 0) return null;
    const w = c1 - c0 + 1, h = r1 - r0 + 1, out = Buffer.alloc(w * h);
    for (let r = 0; r < h; r++) grid.copy(out, r * w, (r + r0) * N + c0, (r + r0) * N + c1 + 1);
    const whole = closeHoles(out, w, h, CELL, 0.06);
    for (let i = 0; i < out.length; i++) if (whole[i]) out[i] = FLOOR;
    return { cell: CELL, left: ORIGIN + c0 * CELL, top: ORIGIN + r0 * CELL, w, h, grid: out, dock };
  }
}
