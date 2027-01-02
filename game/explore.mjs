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

export const CELL = 50, N = 480;
const ORIGIN = -12000;   // a square of 24 m around where it began
export const BODY = 170;     // mm: half as wide as the robot, a little less
export const FRONT = 210;           // mm from its middle to what it has touched
const AHEAD = 2000;          // mm it looks ahead when weighing a lane
const LONGEST = 6000;        // mm in one lane
const KEEPS = 700;           // ms it goes on without hearing anything new, at most
const KEEPS_LEAST = 500;     // and at least
const GIVES_UP = 8;          // stopped so often at one place on ways it knows: not there any more
const BACK = 110;            // mm back from what it has touched
// Told to back off and did not, so that no wall can be the cause: something
// holds it, or it has lost its place and only thinks that it stands. How little
// of the way that is, how near (mm) and soon (ms) such places count as one, and
// how often there means that it does not get out of that by itself.
const HELD = 0.3, HOLDS = 250, FOR = 60000, CAUGHT = 3;
const SILENT = 7000;         // ms without a place: it stands and waits
// mm/s and degrees/s. Slow where there may be a wall, slower where there probably
// is one: it finds them by touch, and that has to be gentle.
export const SPEED = { known: 220, tight: 160, lane: 160, hinted: 160, near: 110, back: 120, turn: 90 };
// How far it may go (mm) beyond the last place it was heard from. Then it stands
// and waits for the next word: so it never goes on pushing against something.
export const TRUST = { known: 400, tight: 200, lane: 130, hinted: 200 };
const GOES_ON = 1500;        // mm beside a touch that the wall may go on
const PAST = 90;             // mm it goes on past where a wall should be, to feel it
const TOUCH = 5;             // seconds a touched wall costs, for weighing
// The rounds: how far beside its way counts as seen (mm), up to where a touched
// wall probably goes on beside the touch (mm), how wide a lane must be free of
// touches (cells to each side), and how much it must promise (m²).
const ROUNDS = [
  { beside: 400, likely: 500, free: 3, least: 0.15 },
  { beside: 200, likely: 300, free: 3, least: 0.07 },
  { beside: 200, likely: 0, free: 1, least: 0.07 },   // every stretch of wall where a door would still fit
];
const HINTED = 2;            // floor that an older map shows counts as much as so much other
const SEEN = 9;
const SHORT = 120;           // mm it may fall short on the way before that means a touch
const SURE = 35;             // and when it stands, and its last word is from then
const DOUBT = 20;            // short by this much on the way, it stands until that is clear

export const rad = (deg) => (deg * Math.PI) / 180;
export const angle = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
export const between = (v, a, b) => Math.max(a, Math.min(b, v));
export const at = (x, y) => Math.floor((y - ORIGIN) / CELL) * N + Math.floor((x - ORIGIN) / CELL);
export const middle = (i) => [ORIGIN + ((i % N) + 0.5) * CELL, ORIGIN + (Math.floor(i / N) + 0.5) * CELL];
export const disc = (r) => {
  const out = [], k = Math.ceil(r / CELL);
  for (let y = -k; y <= k; y++) for (let x = -k; x <= k; x++) if (Math.hypot(x, y) * CELL <= r) out.push(y * N + x);
  return out;
};
const UNDER = disc(BODY), TRIED = disc(110), SCRAPES = disc(100), FITS = disc(145), EASY = disc(200), LINE = disc(60), NEAR = disc(400), HOME = disc(600), DOCK = disc(120), WRONG = disc(120);
// A way costs its time; that much more where its middle has never been, and where
// it only just fits; and so many seconds for each time it was stopped there, which
// after so many times is no way any more.
const COSTS = [0, 5, 1.5, 6, 2, 2], AGAIN = 4, OVER = 4;
export const FIXED = 2;             // in `wall`: no place to drive to, whatever it finds there

// ── Where it is ─────────────────────────────────────────────────────────────
// The robot's clock can be seconds off, and what it says is old when it gets
// here. But from an order to the first word that shows it done it takes at least
// this long, so the quickest of its words tells how far off the clock is. (1100
// at first: the real drives fitted 650 to 800 less, and until the Track had found
// that, it took short ways for touches.)
const AGE = 400;
export class Clock {
  constructor() { this.least = Infinity; }

  // The time of a word of the robot, by this computer's clock and such that an
  // order shows in it from when it was given.
  time(stamp, now) {
    this.least = Math.min(this.least + 0.2, now - stamp);  // clocks drift, too
    return stamp + this.least - AGE;
  }
}

// For measuring how late it does things: how many words of it count, how far off
// one may be to count (mm; a step that something blocked is off by a lot), by how
// much another value must fit better, the limits (ms), and how little a large one
// is believed.
const SLOW = 120, USUAL = 40;  // ms that an answer takes
const WORDS = 20, MOST = 300, CLEARLY = 150, EARLIEST = 1000, DOUBTS = 0.4;

export class Track {
  constructor() {
    this.base = null;    // the robot's last word, with its time
    this.told = [];
    this.spin = 0.9;     // how much of a turn it makes of what it is told; measured as it goes
    this.pace = 1;       // and of a way
    this.late = 0;       // ms from the telling to the doing, as the Clock has it; measured too
    this.words = [];     // its last words, to measure that by
    this.still = null;   // its last word while it was not turning, and the turn told since
  }

  // What it was told, and when (ms). When no answer comes, it may have heard it
  // or not.
  tell(v, w, t) {
    const entry = { v, w, t, open: true };
    this.told.push(entry);
    if (this.told.length > 400) this.told.splice(0, 200);
    return entry;
  }

  untell(entry) { entry.lost = true; entry.open = false; }

  // An answer that took long (ms): so did the order, mostly, and it did only then
  // what it was told. Otherwise it seems to fall short, as if it touched something.
  answered(entry, ms) {
    entry.open = false;
    if (ms < SLOW) return;
    entry.t += ms - USUAL;
    this.told.sort((a, b) => a.t - b.t);
  }

  // Where that takes it from a place, between two times. `asked`: the turn as
  // told. Orders without an answer do not count; or, for the `least` way it must
  // have made, count where they would have slowed it, as do those whose answer
  // has not come yet.
  follow(p, from, to, least = false, late = this.late) {
    let { x, y, heading } = p, gone = 0, ahead = 0, asked = 0;
    let c = null;
    for (let i = 0; i < this.told.length; i++) {
      const o = this.told[i];
      const heard = !o.lost && !(least && o.open);
      if (heard) c = o;
      if (!c) continue;
      const a = Math.max(from, o.t + late), b = Math.min(to, (this.told[i + 1]?.t ?? Infinity) + late, c.t + (least ? KEEPS_LEAST : KEEPS) + late);
      if (b <= a || (!c.v && !c.w)) continue;
      const v = least && !heard ? between(o.v, Math.min(0, c.v), Math.max(0, c.v)) : c.v;
      const s = (b - a) / 1000, turn = c.w * s * this.spin, h = rad(heading + turn / 2), way = v * s * this.pace;
      x += way * Math.cos(h); y += way * Math.sin(h);
      heading += turn; gone += way; ahead += Math.max(0, way); asked += c.w * s;
    }
    return { x, y, heading, gone, ahead, asked };
  }

  now(t) { return this.base && this.follow(this.base, this.base.t, t); }

  // Where it will be when what is told now takes hold: all that was told before
  // is done by then. Steering by where it is now would overshoot by half a turn.
  then(t) { return this.now(t + this.late); }

  // True when the robot's last word is from after its last move.
  settled() {
    const i = this.told.findLastIndex((c) => c.v || c.w);
    return !!this.base && (i < 0 || this.base.t >= Math.min(this.told[i].t + KEEPS, this.told.find((c, n) => n > i && !c.lost)?.t ?? Infinity) + this.late + 400);
  }

  telling(t) { const c = this.told.findLast((o) => !o.lost && o.t + this.late <= t); return c && t < c.t + this.late + KEEPS ? c : { v: 0, w: 0 }; }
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
      const made = came / due.gone;
      if (v0 && v1 && made > 0.8 && made < 1.25) this.pace = between(this.pace * (0.8 + 0.2 * made), 0.5, 1.3);
    }
    this.measure();
    if (![-300, 0, 300].some((d) => this.turning(t + d))) {
      if (this.still && t - this.still.t < 12000) {
        const { asked } = this.follow(this.still, this.still.t, t), meant = asked * this.spin;
        const made = meant + angle(pose.heading - this.still.heading - meant);
        // The longer the turn, the surer. Far off, and something held it meanwhile.
        const sure = Math.min(0.5, Math.abs(asked) / 800), share = made / meant;
        if (Math.abs(asked) > 100 && Math.abs(asked) < 400 && share > 0.8 && share < 1.25) this.spin = between(this.spin * (1 - sure + sure * share), 0.35, 1.3);
      }
      this.still = this.base;
    }
    return last;
  }

  // How late it does what it is told: whatever fits its last words best. Turns
  // tell the most: a tenth of a second is eight degrees.
  measure() {
    this.words = [...this.words.slice(1 - WORDS), this.base];
    const misses = (late) => {
      let sum = Math.abs(late) * DOUBTS;
      for (let i = 1; i < this.words.length; i++) {
        const a = this.words[i - 1], b = this.words[i];
        if (b.t - a.t > 5000) continue;
        const to = this.follow(a, a.t, b.t, false, late);
        sum += Math.min(MOST, Math.hypot(to.x - b.x, to.y - b.y) + 3 * Math.abs(angle(to.heading - b.heading)));
      }
      return sum;
    };
    let best = this.late, least = misses(best) - CLEARLY;
    for (let late = -EARLIEST; late <= EARLIEST; late += 100) { const n = misses(late); if (n < least) { least = n; best = late; } }
    this.late += (best - this.late) * 0.3;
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
  // `hint`: an older map of the home, if there is one: (x, y) => 1 when that is
  // floor, 2 when the robot's middle was there. It only says where to look first
  // and which ways to try, never what is there.
  constructor({ axis = 0, dock = null, hint = null } = {}) {
    this.track = new Track();
    this.axis = axis;
    this.dock = dock;
    this.log = [];         // all it has learned, in order: [x, y, x, y] passed, [x, y, heading] touched
    this.floor = new Uint8Array(N * N);              // it stood on this
    this.been = new Uint8Array(N * N);               // and its middle was here
    this.wall = new Uint8Array(N * N);               // it touched something here
    this.likely = new Uint8Array(N * N).fill(255);   // how far beside that, in cm
    this.line = new Uint8Array(N * N);               // a touched wall, drawn on: there it goes slowly
    this.beside = new Uint8Array(N * N).fill(255);   // how far its way was from here, in cm
    this.given = new Uint8Array(N * N);              // tried from here in this direction (a bit each)
    this.shut = new Uint8Array(N * N);               // how often it did not get through here
    this.hint = null;
    this.misled = 0;
    this.wrong = [];       // where it touched something, whatever an older map says
    if (hint) this.expects(hint);
    this.path = [];
    this.round = 0;
    this.plan = null;      // { kind: 'go' | 'lane' | 'back', … }
    this.trouble = [];     // places where its known way was blocked
    this.felt = [];        // where it was stopped lately, and going which way: [x, y, heading, t]
    this.holds = [];       // places where something held it
    this.caught = false;   // and it does not get free: somebody has to look
    this.touches = 0;
    this.heard = [];       // its last words, of two or three seconds
    this.doubt = false;    // it may be standing against something: wait for its next word
    this.ended = null;     // the lane before this plan
    this.seen = null;      // the last place whose floor was noted
    this.stuck = -Infinity; // when it last did not get away from a place
    this.done = false;
    if (dock) for (const d of DOCK) this.wall[at(dock.x, dock.y) + d] = FIXED;
  }

  // Also in between, when it is better known how the older map lies. What it has
  // found wrong in it stays so.
  expects(hint) {
    this.hint = Uint8Array.from({ length: N * N }, (_, i) => +hint(...middle(i)));
    for (const i of this.wrong) for (const d of WRONG) this.hint[i + d] = 0;
  }

  // To go on later, or in another program.
  save() {
    const { axis, dock, log, round, track: { spin, pace, late } } = this;
    return { axis, dock, log, round, track: { spin, pace, late } };
  }

  static from({ log, round, track, ...rest }) {
    const e = new this(rest);
    for (const entry of log) e.again(entry);
    e.round = round;
    Object.assign(e.track, track);
    return e;
  }

  again([x, y, a, b]) { if (b === undefined) this.touched({ x, y }, a); else this.passed({ x, y }, { x: a, y: b }); }

  // It has been standing, and may have been moved: nothing of before counts.
  rest() {
    Object.assign(this, { plan: null, ended: null, heard: [], seen: null, tug: null, holds: [], caught: false });
    this.track.still = null;
  }

  // ── Learning ──────────────────────────────────────────────────────────────
  // It has been from one place to the other: all under it is floor.
  passed(a, b) {
    this.log.push([a.x, a.y, b.x, b.y].map(Math.round));
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 25));
    for (let s = 0; s <= n; s++) {
      const x = a.x + ((b.x - a.x) * s) / n, y = a.y + ((b.y - a.y) * s) / n, i = at(x, y);
      for (const d of UNDER) {
        if (this.wall[i + d] === FIXED) continue;
        this.floor[i + d] = 1; this.wall[i + d] = 0; this.likely[i + d] = 255; this.line[i + d] = 0;
      }
      for (const d of LINE) this.been[i + d] = 1;
      if (s % 2 === 0) this.look(x, y);
    }
    const last = this.path.at(-1);
    if (!last || Math.hypot(b.x - last[0], b.y - last[1]) >= 80) this.path.push([Math.round(b.x), Math.round(b.y)]);
  }

  // From one word of it to the next, by what it was told: it goes round corners
  // in between, and a straight line would lead through them.
  bend(a, b) {
    const way = [0.25, 0.5, 0.75, 1].map((k) => this.track.follow(a, a.t, a.t + (b.t - a.t) * k));
    const end = way[3], ex = b.x - end.x, ey = b.y - end.y;
    if (Math.abs(angle(b.heading - a.heading)) < 10 || Math.hypot(ex, ey) > 120) return this.passed(this.seen, b);
    let last = this.seen;
    way.forEach((q, n) => { const p = { x: Math.round(q.x + (ex * (n + 1)) / 4), y: Math.round(q.y + (ey * (n + 1)) / 4) }; this.passed(last, p); last = p; });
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
    // In the middle of what the older map takes for floor? Now and then that is a
    // chair; often, and that map is wrong, or the dock stands elsewhere now.
    if (this.hint && EASY.every((d) => this.hint[at(fx, fy) + d]) && ++this.misled >= 5 && this.misled > 0.4 * this.touches) this.hint = null;
    this.wrong.push(at(fx, fy));
    if (this.hint) for (const d of WRONG) this.hint[at(fx, fy) + d] = 0;
    for (const side of [-1, 1]) {
      for (let r = 0; r <= GOES_ON; r += 25) {
        const i = at(fx - Math.sin(h) * r * side, fy + Math.cos(h) * r * side);
        if (this.floor[i]) break;   // it went through there: the wall ends
        this.line[i] = 1;
        if (r >= 100 && r <= ROUNDS[0].likely) this.likely[i] = Math.min(this.likely[i], r / 10);
      }
    }
  }

  // What the robot says of its place at the time `t` (ms, this computer's clock).
  fix(pose, t) {
    const last = this.track.fix(pose, t), plan = this.plan;
    if (!this.seen) { this.seen = pose; this.heard = [{ ...pose, t, on: 0 }]; this.passed(pose, pose); return; }
    if (!last) return;
    const { gone } = this.track.follow(last, last.t, t), due = Math.abs(gone), came = Math.hypot(pose.x - last.x, pose.y - last.y);
    const on = (this.heard.at(-1)?.on ?? 0) + came;  // how far it has come in all
    this.backed(last, pose, t, this.track.follow(last, last.t, t, true).gone);
    // A leap is the robot correcting itself: it did not drive over what is between.
    if (came < due + 400) this.bend(last, { ...pose, t }); else this.passed(pose, pose);
    this.seen = pose;
    if (plan?.kind === 'back' || this.plan !== plan) { this.heard = [{ ...pose, t, on }]; return; }
    // How far it should have come within a plan: this one, and the lane before
    // it if that was over before the robot could say that it was stopped.
    const stands = this.track.settled();
    this.doubt = false;
    for (const [p, until] of [[this.ended, this.ended?.until], [plan, Infinity]]) {
      if (!p?.from) continue;
      const { late } = this.track;
      const lacks = (old) => {
        // Where it should be by now, and the part of the way that is the plan's.
        const meant = this.track.follow(old, old.t, t, true);
        const since = Math.max(p.from + late, old.t), at = this.track.follow(old, old.t, since, true);
        const to = this.track.follow(at, since, Math.min(until + late, t), true);
        const dx = to.x - at.x, dy = to.y - at.y, due = Math.hypot(dx, dy);
        // As far as it should, but elsewhere: a turn was lost, and nothing stopped it.
        const less = meant.ahead - (on - old.on) + 10;
        return { due, short: due ? Math.min(less, ((meant.x - pose.x) * dx + (meant.y - pose.y) * dy) / due) : 0 };
      };
      // It stands now, too: what it lost a while ago was something else.
      if (stands) {
        const all = this.heard.map(lacks), [{ due, short }] = all;
        if (all.some((l) => l.due > SURE && l.short > SURE + 0.06 * l.due)) return this.stopped(pose, t, p);
        // Too little to tell; but the same again means that it does not get on.
        if (p === plan && due > 10) {
          plan.owed = short > 0.5 * due ? (plan.owed ?? 0) + short : 0;
          if (plan.owed > SURE) return this.stopped(pose, t, p);
        }
        continue;
      }
      const now = lacks(this.heard.at(-1));
      if (now.short < 0.3 * now.due || now.short < DOUBT) continue;
      this.doubt = true;
      if (this.heard.some((old) => { const { due, short } = lacks(old); return t - old.t < 2500 && due > SHORT && short > SHORT + 0.12 * due; })) return this.stopped(pose, t, p);
    }
    // Where it stands is sure: what comes next is measured from there.
    this.heard = stands ? [{ ...pose, t, on }] : [...this.heard.filter((o) => t - o.t < 2500 || (this.plan?.from && o.t > this.plan.from)).slice(-12), { ...pose, t, on }];
  }

  // Did it back off as it was told? A word can be late, so the next one counts
  // as well.
  backed(last, pose, t, gone) {
    const h = rad(last.heading + angle(pose.heading - last.heading) / 2), came = (pose.x - last.x) * Math.cos(h) + (pose.y - last.y) * Math.sin(h);
    const { tug } = this;
    this.tug = gone < -60 && came > HELD * gone ? { x: pose.x, y: pose.y, t, gone } : null;
    if (!tug || came - Math.min(0, gone) < HELD * tug.gone) return;
    this.holds = this.holds.filter((o) => tug.t - o.t < FOR && Math.hypot(o.x - tug.x, o.y - tug.y) < HOLDS);
    this.holds.push(tug);
    // Once is nothing yet. Twice: it keeps away from there. And then it is no
    // use to go on pulling.
    if (this.holds.length > 1) for (const d of EASY) this.shut[at(tug.x, tug.y) + d] = Math.max(OVER, this.shut[at(tug.x, tug.y) + d]);
    if (this.holds.length >= CAUGHT) this.caught = true;
    // Something behind it as well: out the way it came in.
    const out = this.path.findLast(([x, y]) => Math.hypot(x - pose.x, y - pose.y) > 250);
    if (out && !this.caught) this.plan = { kind: 'go', from: t, way: [{ x: out[0], y: out[1], tight: true }], retreat: true };
  }

  // Something is in its way.
  stopped(pose, t, plan) {
    // A lane that was over by then: it has turned since, but that was the way it went.
    const heading = plan === this.ended ? plan.aim : pose.heading;
    this.ended = null;
    this.doubt = false;
    this.heard = [{ ...pose, t, on: 0 }];
    this.track.blocked();
    this.track.still = null;  // it did not turn there either: no measure of its turns
    let again = 0;
    // Stopped here before, going the same way: not a third time.
    const same = this.beenStopped(pose, t, 150).some((o) => Math.abs(angle(o[2] - heading)) < 40);
    this.felt = [...this.felt.filter((o) => t - o[3] < 120000), [pose.x, pose.y, heading, t]];
    // On a way that only the older map showed: now it is known that there is none.
    const unsure = plan.kind === 'go' && this.hint && plan.way[0]?.unsure && this.unknown(pose);
    if (unsure) this.touched(pose, pose.heading);
    else if (plan.kind === 'lane') {
      this.touched(pose, heading);
      this.tried(plan.cell, plan.dir);
    } else {
      // It has been there before, so it is a little off, and tries again; but
      // rather another way, and after the third time not there any more.
      again = this.trouble.filter((o) => t - o[2] < 120000 && Math.hypot(o[0] - pose.x, o[1] - pose.y) < 250).length;
      this.trouble.push([pose.x, pose.y, t]);
      const [x, y, then] = this.trouble.at(-GIVES_UP) ?? [];
      if (t - then < 120000 && this.trouble.slice(-GIVES_UP).every((o) => Math.hypot(o[0] - x, o[1] - y) < 250)) {
        // The second time soon after that it does not get away: the robot may
        // know better how to.
        if (t - this.stuck < 300000) this.done = true;
        this.stuck = t;
        this.trouble = [];
        for (const d of EASY) this.shut[at(pose.x, pose.y) + d] = Math.max(OVER, this.shut[at(pose.x, pose.y) + d]);
      }
      const h = rad(pose.heading), i = at(pose.x + 100 * Math.cos(h), pose.y + 100 * Math.sin(h));
      // Right there most of all, so that the next time it passes a little beside it.
      for (const d of same || again > 1 ? FITS : TRIED) this.shut[i + d] += same || again > 1 ? OVER : 1 + again;
      for (const d of LINE) this.shut[i + d]++;
    }
    this.plan = { kind: 'back', from: t, until: null, way: again ? 2 * BACK : BACK };
  }

  // Where something stopped it in the last two minutes, so near (mm).
  beenStopped(p, t, near) { return this.felt.filter((o) => t - o[3] < 120000 && Math.hypot(o[0] - p.x, o[1] - p.y) < near); }

  // Is there something else than floor it knows right in front of a place?
  unknown(p) {
    return [-30, -15, 0, 15, 30].some((a) => !this.floor[at(p.x + FRONT * Math.cos(rad(p.heading + a)), p.y + FRONT * Math.sin(rad(p.heading + a)))]);
  }

  tried(cell, dir) { for (const d of TRIED) this.given[cell + d] |= 1 << dir; }

  // ── Choosing ──────────────────────────────────────────────────────────────
  // Where its middle can be without leaving the floor it knows: 2 with room to
  // spare, 1 when it just fits; and the same on floor that only the older map
  // shows, 4 and 3, and 5 where it has driven before. `loose`: also where it would scrape along, and where it was
  // stopped before.
  room(loose = false) {
    const ok = new Uint8Array(N * N), { floor, wall, hint } = this;
    const all = (i, cells) => { for (const d of cells) if (!floor[i + d]) return false; return true; };
    const may = (i, cells) => { for (const d of cells) if (!floor[i + d] && (!hint[i + d] || wall[i + d])) return false; return true; };
    for (let i = N * 5; i < N * (N - 5); i++) {
      if (!(floor[i] || hint?.[i]) || !(loose || this.shut[i] < OVER)) continue;
      if (floor[i] && all(i, loose ? SCRAPES : FITS)) ok[i] = all(i, EASY) ? 2 : 1;
      else if (loose || !hint) continue;
      else if (may(i, FITS)) ok[i] = may(i, EASY) ? 4 : hint[i] === 2 ? 5 : 3;
      else if (hint[i] === 2 && !FITS.some((d) => wall[i + d])) ok[i] = 5;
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
      for (let i = 0; i < ok.length; i++) if (ok[i] === 1 || ok[i] === 2) { all++; if (out.time[i] < Infinity) can++; }
      if (can * 3 > all || (!all && out.start >= 0)) break;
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
          const j = i + d, t = time[i] + (this.been[j] ? 1 : COSTS[ok[j]]) * cost + AGAIN * this.shut[j];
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
    const { hint } = this;
    for (let s = -2; s * CELL <= AHEAD; s++) {  // from a little behind its front: a wall may be right there
      const x = x0 + cx * (BODY + s * CELL), y = y0 + cy * (BODY + s * CELL);
      let fresh = 0;
      const room = hint?.[at(x, y)] ? 1 : free;
      for (let side = -wide; side <= wide; side++) {
        const k = at(x - cy * side * CELL, y + cx * side * CELL);
        if (side >= -room && side <= room && this.wall[k]) return { gain, far };
        // The nearer to a touch, the less likely that the wall ends there.
        if (side >= -3 && side <= 3 && this.likely[k] * 10 <= likely && !hint?.[k]) sure = Math.min(sure, Math.max(0.15, (this.likely[k] * 10 - 100) / 500));
        if (this.fresh(k)) fresh += hint?.[k] ? HINTED : 1;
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
    // The nearest first: soon no place further away can be better any more. Of
    // floor that only the older map shows, every other place will do.
    const places = [];
    for (let i = 0; i < time.length; i++) if (time[i] < Infinity && (ok[i] < 3 || !(i % 2 || Math.floor(i / N) % 2))) places.push(i);
    places.sort((a, b) => time[a] - time[b]);
    for (; this.round < ROUNDS.length; this.round++) {
      let best = null;
      // No lane can promise more than this.
      let most = 0;
      for (let s = 1; s * CELL <= AHEAD; s++) most += (2 * ROUNDS[this.round].beside / CELL + 1) * (this.hint ? HINTED : 1) * CELL * CELL * 1e-6 * Math.exp((-s * CELL) / 1500);
      for (const i of places) {
        if (best && most / (time[i] + TOUCH) < best.score) break;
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
  // Nothing when it is there already, to `near` mm.
  wayTo(goal, before, start, ok, p, near = 130) {
    const way = [];
    for (let i = goal; i !== start && i >= 0; i = before[i]) way.push(i);
    if (Math.hypot(middle(goal)[0] - p.x, middle(goal)[1] - p.y) < near) return [];
    way.reverse();
    // Fewer corners: from each place as far ahead as there is a clear line, and
    // not from a good place through a worse one, or where it was stopped.
    const good = (i) => (!ok[i] ? -99 : this.shut[i] ? -this.shut[i] : this.been[i] && ok[i] === 1 ? 3 : [0, 2, 5, 1, 4, 3][ok[i]]);
    const clear = (a, j) => {
      const b = middle(way[j]), n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 25) || 1, least = Math.min(...way.slice(out.at, j + 1).map(good));
      for (let s = 0; s <= n; s++) if (good(at(a[0] + ((b[0] - a[0]) * s) / n, a[1] + ((b[1] - a[1]) * s) / n)) < least) return false;
      return true;
    };
    const out = Object.assign([], { at: 0 });
    let here = [p.x, p.y];
    while (out.at < way.length) {
      let j = Math.min(way.length - 1, out.at + 120);
      while (j > out.at && !clear(here, j)) j--;
      here = middle(way[j]);
      out.push({ x: here[0], y: here[1], tight: way.slice(out.at, j + 1).some((i) => ok[i] === 1), unsure: way.slice(out.at, j + 1).some((i) => ok[i] > 2) });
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
    if (!p || this.caught || now - this.track.base.t > SILENT) return [0, 0];
    this.waiting = false;
    if (this.doubt && this.plan?.kind !== 'back' && !this.track.settled()) return [0, 0];
    for (let n = 0; n < 8 && !this.waiting && !this.done; n++) {
      const out = this.follow(p, now);
      if (out) return out[0] > 0 && p.ahead > (out[2] ?? TRUST.known) ? [0, 0] : [out[0], out[1]];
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
      plan.until ??= now + (plan.way / SPEED.back) * 1000;
      return now < plan.until ? [-SPEED.back, 0] : over();
    }
    if (plan.kind === 'go') {
      const [to, after] = plan.way;
      if (!to) { if (!plan.then && !plan.retreat) this.arrived = true; return over(plan.then && { ...plan.then, from: now }); }
      const dx = to.x - p.x, dy = to.y - p.y, far = Math.hypot(dx, dy);
      // Near, or already past it.
      if (far < (after ? 110 : 60) || (plan.best < 130 && far > plan.best + 40)) { plan.way.shift(); plan.best = Infinity; return null; }
      plan.best = Math.min(plan.best ?? Infinity, far);
      const off = angle((Math.atan2(dy, dx) * 180) / Math.PI - p.heading);
      const how = to.unsure ? 'hinted' : to.tight ? 'tight' : 'known';
      // Where something stopped it, it first turns all the way: starting off in a
      // bend, it would push against the same thing again.
      const turned = this.beenStopped(p, now, 200).length ? 8 : far < 250 ? 35 : 20;
      if (Math.abs(off) > turned) return this.turn(off);
      return [between(after ? 300 : far * 2, 120, SPEED[how]), between(off * 3, -60, 60), TRUST[how]];
    }
    // A lane: first face it, then go on until something is in the way or there
    // is nothing new any more.
    if (!plan.facing) {
      const off = angle(plan.aim - p.heading);
      if (Math.abs(off) > 5) return this.turn(off);
      Object.assign(plan, { facing: true, from: now, x: p.x, y: p.y });
    }
    const h = rad(plan.aim), cx = Math.cos(h), cy = Math.sin(h), { beside, free } = ROUNDS[Math.min(this.round, ROUNDS.length - 1)], wide = beside / CELL;
    const { hint } = this;
    let fresh = 0, wall = Infinity, expected = !!hint;  // that it goes on
    for (let s = -1; s <= 7; s++) for (let side = -wide; side <= wide; side++) {
      const k = at(p.x + cx * (BODY + s * CELL) - cy * side * CELL, p.y + cy * (BODY + s * CELL) + cx * side * CELL);
      if (this.wall[k] && Math.abs(side) < (hint?.[k - Math.round(-cy * side) - N * Math.round(cx * side)] ? 1 : free)) fresh -= 100;
      else if (this.fresh(k)) fresh++;
      if (Math.abs(side) <= 1 && this.line[k] && !hint?.[k]) wall = Math.min(wall, Math.max(0, s) * CELL);
      if (Math.abs(side) <= 2 && !hint?.[k]) expected = false;
    }
    if (fresh < 8 || Math.hypot(p.x - plan.x, p.y - plan.y) > LONGEST) {
      this.tried(plan.cell, plan.dir);
      this.ended = { ...plan, until: now };
      return over();
    }
    const off = angle(plan.aim - p.heading), w = between(off * 3, -60, 60);
    // Its last word can show that it never turned as far: not on like that, it
    // would drift sideways into something.
    if (Math.abs(off) > 25) { plan.feel = undefined; return this.turn(off); }
    if (wall === Infinity) return [SPEED.lane, w, expected ? TRUST.hinted : TRUST.lane];
    // Right up to the wall that should be there, a little more, and then it
    // waits to hear whether there was one.
    const gone = Math.hypot(p.x - plan.x, p.y - plan.y);
    if (plan.felt && !this.track.settled()) return [0, 0];
    if (plan.felt) Object.assign(plan, { felt: false, feel: gone + PAST });
    plan.feel ??= gone + wall + PAST;
    if (gone < plan.feel) return [SPEED.near, w, TRUST.known];
    plan.felt = true;
    return [0, 0];
  }

  turn(off) { return [0, Math.sign(off) * between((Math.abs(off) * 2.5) / this.track.spin, 25, SPEED.turn)]; }

  // ── The map of it ─────────────────────────────────────────────────────────
  // For the eye, and for the map library.
  drawn(dock) { return this.scan(dock); }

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
