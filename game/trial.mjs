// For the tests: the driving alone, without the network or the app, in the
// pretend flat with a clock of its own.
import { angle, Clock } from './explore.mjs';
import { open, START } from './fake-robot.mjs';

// A robot as the real one was measured to be: a third of the orders gets no
// answer, half of those are heard all the same, and some come up to a second
// late; it says where it was `old` steps of 50 ms ago, every second or two, and
// its clock is off. When it hits something it stands a second and then tries again. `caught(t)`: something holds it then, and it only
// turns. `free(x, y)`: whether its middle can be there, from where it began.
export function drive(explorer, minutes, seed = 1, { old = 2, caught = () => false, free = (x, y) => open(x + START.x, y + START.y) } = {}) {
  let s = seed * 7919 + 13;
  const chance = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const at = { x: 0, y: 0, heading: 0 }, words = [], way = [];
  let orders = [], answers = [];
  const clock = new Clock(), past = [], hits = [];
  let now = [0, 0], order = [0, 0], heard = 0, next = 0, said = -1000, last = [0, 0], t = 0, hurt = 0, done = false;
  for (; t < minutes * 60000; t += 50) {
    while (orders[0]?.t <= t) { order = orders.shift().order; heard = t; }
    if (t - heard > 600) order = [0, 0];
    const does = t < hurt ? [0, 0] : order;
    now = [[700, 0], [400, 1]].map(([most, i]) => now[i] + Math.max(-most / 20, Math.min(most / 20, does[i] - now[i])));
    at.heading += now[1] * 0.93 * 0.05;
    const a = (at.heading * Math.PI) / 180, x = at.x + now[0] * 0.05 * Math.cos(a), y = at.y + now[0] * 0.05 * Math.sin(a);
    if (caught(t)) now[0] = 0;
    else if (free(x, y)) Object.assign(at, { x, y });
    else {
      if (now[0] > 0) { hits.push({ t, ...at, v: now[0] }); hurt = t + 1000; }
      now = [0, 0];
    }
    past.push({ ...at });
    if (past.length > old + 1) past.shift();
    if (t >= next) {
      const { x: px, y: py, heading } = past[0];
      words.push({ at: t + 350 + chance() * 150, stamp: t - 1400, pose: { x: Math.round(px), y: Math.round(py), heading: ((Math.round(heading) % 360) + 360) % 360 } });
      next = t + 1000 + chance() * 1200;
    }
    while (words[0]?.at <= t) { const { stamp, pose } = words.shift(); explorer.fix(pose, clock.time(stamp, t)); }
    for (const a of answers.filter((o) => o.t <= t)) explorer.track.answered?.(a.told, a.ms);
    answers = answers.filter((a) => a.t > t);
    if (t % 100) continue;
    way.push([at.x, at.y]);
    const out = explorer.drive(t)?.map(Math.round);
    done = !out;
    if (!out || explorer.caught) break;
    if (out.join() === last.join() && t - said < 250) continue;
    [last, said] = [out, t];
    const told = explorer.track.tell(...out, t), lost = chance() < 0.33, slow = chance() < 0.07 ? 150 + chance() * 850 : 0;
    if (!lost || chance() < 0.5) orders = [...orders, { t: t + 30 + chance() * 70 + slow, order: out }].sort((a, b) => a.t - b.t);
    if (lost) explorer.track.untell(told); else answers.push({ t: t + 40 + slow, ms: 40 + slow, told });
  }
  return { at, minutes: t / 60000, hits, way, done };
}

// How often it came against the same thing without a pause.
export function inARow(hits) {
  let row = 1, longest = Math.min(1, hits.length);
  for (let i = 1; i < hits.length; i++) {
    const [a, b] = [hits[i - 1], hits[i]];
    row = b.t - a.t < 3000 && Math.hypot(a.x - b.x, a.y - b.y) < 100 ? row + 1 : 1;
    longest = Math.max(longest, row);
  }
  return longest;
}

// How often it went against one thing in the same way, coming back to it.
export function sameWay(hits) {
  const pushes = hits.filter((h, i) => !i || h.t - hits[i - 1].t > 3000);
  const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 80 && Math.abs(angle(a.heading - b.heading)) < 30;
  return Math.max(0, ...pushes.map((a) => pushes.filter((b) => near(a, b)).length));
}
