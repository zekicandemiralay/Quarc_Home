// Cleaning chosen rooms by driving: the app's own map says where they are, and
// the robot needs none. It goes up and down each room in lanes beside each other,
// then across the ends of them, and is steered as for mapping (explore.mjs): by
// what it says of its place, slowly where something may stand, and never again
// and again against the same thing. What stands in its way it goes round.
// Knows nothing of the network or of files: scout.mjs drives by it.
import { angle, at, between, CELL, disc, Explorer, FIXED, FRONT, middle, N, rad, SPEED, TRUST } from './explore.mjs';

const BRUSH = disc(100);     // what counts as cleaned around its middle
const LEFT = disc(110);      // and is left alone where something stopped it
const BEYOND = 150;          // mm in front of its middle that this is
const GAP = 12;              // cells already clean that a lane goes on over
const TURNS = 3;             // seconds that changing lanes costs, for weighing
const LEAST = [0.045, 0.04]; // m² that a lane must clean: up and down, and for what is left
const WORTH = 0.0015;        // m² a second that the last ones must clean
const SPLITS = 0.35;         // a lane with dirty floor on both sides is worth so much less
const LOOKS = 300;           // mm in front of it that decide how fast
const SLOWS = 400;           // mm before the end of a lane that it takes care
const SIDEWAYS = 0.15;       // degrees it turns back for each mm beside its lane
const EDGE = 3;              // cells beside its way where the map is believed about the edge
export const OUT = 9;
const ONE_WALL = 550;        // mm between two touches, and how far that wall goes on
const GOES_ON = 200;
const BEHIND = 1200;         // mm behind such a wall that are no floor of the room
const HARDLY = 0.5;          // of a room's floor: less, and it has a second look for the way
const REACHED = 0.3;         // of a room's floor: less, and it was not cleaned

export class Sweeper extends Explorer {
  // `jobs`: the rooms or areas, in their order: { name, suction, water, repeats }.
  // Where they are comes with expects(): they are known by the older map.
  constructor({ jobs = [], ...rest }) {
    super(rest);
    this.jobs = jobs;
    this.target = new Uint8Array(N * N);   // the job's number, from 1
    this.cells = [];                       // where that is
    this.pass = 1;                         // counts up with each time a room is begun
    this.swept = new Uint8Array(N * N);    // the last pass that cleaned here
    this.along = [0, 1].map(() => new Uint8Array(N * N));  // the same, by the way it went
    this.left = new Uint8Array(N * N);     // the pass in which it did not get here
    this.since = jobs.map(() => 1);        // the pass that counts for each job
    this.times = jobs.map(() => 0);        // how often each is done
    this.out = new Map();                  // where it must not go, and what was noted there
    this.walls = [];                       // what it touched: where, and how wide that is
    this.soon = [];                        // cleaned, but the robot has not said so yet
    this.job = null;                       // the one it is at
    this.looked = false;                   // it had a second look for the way
  }

  save() { return { ...super.save(), jobs: this.jobs, times: this.times }; }

  static from({ times, ...rest }) {
    const s = super.from(rest);
    s.times = times;
    return s;
  }

  // [pass, job]: that job was begun anew.
  again(entry) { if (entry.length === 2) this.begin(...entry); else super.again(entry); }

  begin(pass, job) { this.pass = pass; this.since[job] = pass; }

  // `hint` also says OUT where it must not go: there the map keeps what it has.
  // `target`: (x, y) => the number of the job there, or 0.
  expects(hint, target) {
    this.laid = [hint, target];
    for (const [i, was] of this.out) this.wall[i] = was;
    this.out = new Map();
    super.expects(hint);
    this.cells = [];
    for (let i = 0; i < this.target.length; i++) {
      if (this.hint[i] === OUT) {
        this.out.set(i, this.wall[i]);
        this.hint[i] = this.floor[i] = 0;
        this.wall[i] = FIXED;
      }
      this.target[i] = this.out.has(i) ? 0 : target(...middle(i));
      if (this.target[i]) this.cells.push(i);
    }
  }

  rest() { super.rest(); this.soon = []; }

  // A room that it cannot get to may be shut off by nothing but its own touches:
  // each is drawn wider than it was, and two on its frame close a door. So it
  // forgets them, and looks a second time.
  lookAgain() {
    this.looked = true;
    Object.assign(this, { wrong: [], trouble: [], felt: [] });
    this.line.fill(0);
    this.shut.fill(0);
    this.likely.fill(255);
    for (const [i, was] of this.out) if (was === 1) this.out.set(i, 0);
    for (let i = 0; i < this.wall.length; i++) if (this.wall[i] === 1) this.wall[i] = 0;
    this.expects(...this.laid);
  }

  // ── What is clean ─────────────────────────────────────────────────────────
  way(a, b) {  // 0: along the lanes' axis, 1: across
    const h = rad(Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI - this.axis);
    return Math.abs(Math.cos(h)) > Math.abs(Math.sin(h)) ? 0 : 1;
  }

  passed(a, b) {
    super.passed(a, b);
    const far = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(far / 25)), way = far > 15 ? this.way(a, b) : null;
    for (let s = 0; s <= n; s++) {
      const i = at(a.x + ((b.x - a.x) * s) / n, a.y + ((b.y - a.y) * s) / n);
      for (const d of BRUSH) { this.swept[i + d] = this.pass; if (way !== null) this.along[way][i + d] = this.pass; }
    }
  }

  fix(pose, t) {
    super.fix(pose, t);
    this.soon = this.soon.filter((o) => o.t + this.track.late > t);
  }

  touched(p, heading) {
    super.touched(p, heading);
    // Its map is right about the home, unless most of it lies elsewhere: that is
    // for scout.mjs to see. A chair in the middle of the floor says nothing.
    this.misled = 0;
    // Two touches side by side are one wall, which it need not touch again.
    const h = rad(heading), c = Math.cos(h), s = Math.sin(h), x = p.x + FRONT * c, y = p.y + FRONT * s;
    const wall = { x, y, heading, from: -GOES_ON, to: GOES_ON, deep: 300 };
    for (const o of this.walls) {
      const dx = o.x - x, dy = o.y - y, beside = dy * c - dx * s;
      if (Math.abs(angle(o.heading - heading)) > 20 || Math.abs(dx * c + dy * s) > 80 || Math.abs(beside) > ONE_WALL) continue;
      Object.assign(wall, { from: Math.min(wall.from, beside - GOES_ON), to: Math.max(wall.to, beside + GOES_ON), deep: BEHIND });
    }
    if (wall.deep === BEHIND) {
      for (let r = wall.from; r <= wall.to; r += 25) {
        const i = at(x - s * r, y + c * r);
        if (!this.floor[i] && !this.wall[i]) this.wall[i] = 1;
      }
    }
    this.walls.push(wall);
  }

  stopped(pose, t, plan) {
    const heading = plan === this.ended ? plan.aim : pose.heading;
    super.stopped(pose, t, plan);
    this.soon = [];
    if (plan.kind !== 'lane') return;
    const h = rad(heading), i = at(pose.x + BEYOND * Math.cos(h), pose.y + BEYOND * Math.sin(h));
    for (const d of LEFT) this.left[i + d] = this.pass;
  }

  // ── Choosing ──────────────────────────────────────────────────────────────
  choose(p) {
    const { ok, time, before, start } = this.around(p);
    if (start < 0) return null;
    const soon = [0, 1].map(() => new Set());
    for (const o of this.soon) for (const d of BRUSH) soon[o.way].add(o.i + d);
    const clean = (i, job) => Math.max(this.swept[i], this.left[i]) >= this.since[job] || soon[0].has(i) || soon[1].has(i);
    const went = (i, job, way) => Math.max(this.along[way][i], this.left[i]) >= this.since[job] || soon[way].has(i);
    for (;;) {
      if (this.job === null) {  // the next one that it can get to
        const near = new Set(this.cells.filter((i) => time[i] < Infinity).map((i) => this.target[i] - 1));
        const next = this.jobs.findIndex((_, job) => near.has(job) && this.open(job));
        if (next < 0) {
          if (this.looked || !this.track.settled() || !this.cells.some((i) => this.open(this.target[i] - 1))) return null;
          this.lookAgain();
          return this.choose(p);
        }
        this.job = next;
        this.round = 0;
        if (this.times[this.job]) {  // once more: all of it is dirty again
          this.begin(this.pass + 1, this.job);
          this.log.push([this.pass, this.job]);
        }
      }
      const { job } = this, cells = this.cells.filter((i) => this.target[i] === job + 1 && ok[i]);
      for (; this.round < LEAST.length; this.round++) {
        const best = this.lane(p, { ok, time, cells, clean: (i) => clean(i, job), went: (i, way) => went(i, job, way) });
        if (best) return { ...best, way: this.wayTo(best.i, before, start, ok, p, 50) };
        // Not on to the next round before it is sure of what it has done.
        if (!this.track.settled()) return null;
      }
      if (!this.looked && this.shares()[job] < HARDLY) {
        this.lookAgain();
        this.round = 0;
        return this.choose(p);
      }
      this.times[job]++;
      this.job = null;
    }
  }

  // The best lane from here: how much it cleans for its time.
  lane(p, { ok, time, cells, clean, went }) {
    const c = Math.cos(rad(this.axis)), s = Math.sin(rad(this.axis)), last = this.round > 0;
    const good = (i) => (last ? ok[i] > 0 : ok[i] === 2 || ok[i] === 4);  // first with room to spare
    const todo = new Uint8Array(N * N);  // bits: to be cleaned going along, across
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const i of cells) {
      const [x, y] = middle(i), u = x * c + y * s, v = y * c - x * s;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
      if (!clean(i)) todo[i] = 3;
      // At the ends of the lanes it goes across once, too: along the wall there.
      else if (last && (ok[i] === 2 || ok[i] === 4)) {
        const end = (dx, dy) => [1, -1].some((k) => { const o = ok[at(x + k * dx * CELL, y + k * dy * CELL)]; return o !== 2 && o !== 4; });
        todo[i] = (end(-s, c) && !went(i, 0) ? 1 : 0) | (end(c, s) && !went(i, 1) ? 2 : 0);
      }
    }
    // Up and down the longer way: fewer turns.
    const main = u1 - u0 >= v1 - v0 ? 0 : 1;
    let best = null;
    for (const dir of last ? [0, 1, 2, 3] : [main, main + 2]) {
      const h = rad(this.axis + dir * 90), cx = Math.cos(h), cy = Math.sin(h), bit = dir % 2 ? 2 : 1;
      const turn = Math.abs(angle(this.axis + dir * 90 - p.heading)) / (SPEED.turn * this.track.spin);
      const cell = (x, y, n, side) => at(x + (cx * n - cy * side) * CELL, y + (cy * n + cx * side) * CELL);
      const due = (x, y, n) => [-1, 0, 1].some((side) => todo[cell(x, y, n, side)] & bit);
      for (const i of cells) {
        if (time[i] === Infinity || !good(i)) continue;
        const [x, y] = middle(i);
        if (!due(x, y, 0) || (good(cell(x, y, -1, 0)) && due(x, y, -1))) continue;  // a lane begins at its end
        let gain = 0, length = 0, both = 0;
        for (let n = 0; n - length <= GAP; n++) {
          const k = cell(x, y, n, 0);
          if (!good(k) || this.target[k] !== this.job + 1) break;
          const more = [-1, 0, 1].reduce((sum, side) => sum + (todo[cell(x, y, n, side)] & bit ? 1 : 0), 0);
          if (!more) continue;
          gain += more;
          length = n;
          if ([-2, 2].every((side) => todo[cell(x, y, n, side)] & bit)) both++;
          // And no strip left that is too narrow for a lane of its own.
          else if ([-1, 1].some((side) => todo[cell(x, y, n, 2 * side)] & bit && !(todo[cell(x, y, n, 4 * side)] & bit))) both += 0.3;
        }
        const area = gain * CELL * CELL * 1e-6;
        if (area < LEAST[this.round]) continue;
        const score = (area * (1 - (1 - SPLITS) * (both / (length + 1)))) / (time[i] + turn + (length * CELL) / SPEED.lane + TURNS);
        if (last && score < WORTH) continue;
        if (!best || score > best.score) best = { i, dir, score, length: Math.max(0, length - 1) * CELL };
      }
    }
    return best;
  }

  next(p, now) {
    if (this.home) return super.next(p, now);
    const found = this.choose(p);
    if (found) {
      const [x, y] = middle(found.i);
      return { kind: 'go', from: now, way: found.way, then: { kind: 'lane', cell: found.i, dir: found.dir, aim: this.axis + found.dir * 90, x, y, length: found.length } };
    }
    if (this.job === null && this.track.settled()) this.done = true; else this.waiting = true;
    return null;
  }

  // ── Driving ───────────────────────────────────────────────────────────────
  follow(p, now) {
    const { plan } = this;
    if (plan?.kind !== 'lane') return super.follow(p, now);
    const off = angle(plan.aim - p.heading);
    if (!plan.facing) {
      if (Math.abs(off) > 5) return this.turn(off);
      Object.assign(plan, { facing: true, from: now });
    }
    const c = Math.cos(rad(plan.aim)), s = Math.sin(rad(plan.aim)), dx = p.x - plan.x, dy = p.y - plan.y;
    const to = plan.length - (dx * c + dy * s), beside = dy * c - dx * s;
    if (to <= 0) {
      this.ended = { ...plan, until: now };
      this.plan = null;
      return null;
    }
    this.soon.push({ i: at(p.x, p.y), way: plan.dir % 2, t: now });
    const aside = angle(off - between(beside * SIDEWAYS, -20, 20));
    if (Math.abs(aside) > 30) return this.turn(aside);
    // What lies in front: floor of this drive, floor by the map only, or a wall.
    let known = true, wall = false;
    for (let n = 0; n <= LOOKS / CELL; n++) for (const side of [-3, 0, 3]) {
      const ahead = 150 + n * CELL, i = at(p.x + c * ahead - s * side * CELL, p.y + s * ahead + c * side * CELL);
      if (!this.floor[i]) known = false;
      if (this.wall[i] || this.line[i]) wall = true;
    }
    const how = wall ? 'near' : known ? 'known' : 'hinted';
    return [between(to * 2, SPEED.near, SPEED[how]), between(aside * 3, -60, 60), known ? TRUST.known : to < SLOWS ? TRUST.hinted : TRUST.known];
  }

  // ── What came of it ───────────────────────────────────────────────────────
  // For each job: how much of its floor it was on, from 0 to 1.
  shares() {
    const all = this.jobs.map(() => 0), got = this.jobs.map(() => 0);
    for (const i of this.cells) { all[this.target[i] - 1]++; if (this.floor[i]) got[this.target[i] - 1]++; }
    return all.map((n, job) => (n ? got[job] / n : 0));
  }

  open(job) { return this.times[job] < (this.jobs[job].repeats || 1); }  // not all done yet

  missed() { return this.shares().flatMap((share, job) => (share < REACHED ? [job] : [])); }

  // m² of the chosen floor it has been on.
  area() { return this.cells.reduce((n, i) => n + this.floor[i], 0) * CELL * CELL * 1e-6; }

  // It keeps a little off the walls. So that the map does not shrink with every
  // cleaning, its edge is where the map has it, unless something was touched
  // there; and where it must not go, all is as it was.
  drawn(dock) {
    const { floor } = this;
    if (this.hint) {
      this.floor = Uint8Array.from(floor);
      for (const i of this.out.keys()) this.floor[i] = 1;
      let edge = [];
      for (let i = N; i < N * (N - 1); i++) if (floor[i]) edge.push(i);
      for (let n = 0; n < EDGE; n++) {
        const next = [];
        for (const i of edge) for (const d of [1, -1, N, -N]) if (!this.floor[i + d] && this.hint[i + d] === 1 && !this.wall[i + d] && !this.line[i + d]) { this.floor[i + d] = 1; next.push(i + d); }
        edge = next;
      }
    }
    let scan;
    try { scan = super.scan(dock); } finally { this.floor = floor; }
    if (scan) scan.none = this.none(scan);
    return scan;
  }

  // The chosen floor behind what it touched, as cells of a scan: that is where the
  // map has too much of it.
  none({ left, top, w, h, grid }) {
    const out = new Uint8Array(w * h);
    for (const { x, y, heading, from, to, deep } of this.walls) {
      const c = Math.cos(rad(heading)), s = Math.sin(rad(heading));
      for (let r = from; r <= to; r += 25) for (let d = 50; d <= deep; d += 25) {
        const px = x + d * c - r * s, py = y + d * s + r * c, i = at(px, py);
        if (this.floor[i]) break;
        const col = Math.floor((px - left) / CELL), row = Math.floor((py - top) / CELL);
        if (this.target[i] && col >= 0 && row >= 0 && col < w && row < h && grid[row * w + col] !== 1) out[row * w + col] = 1;
      }
    }
    return out;
  }
}
