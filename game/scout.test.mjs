// Mapping by driving: the algorithm in the pretend flat with a clock of its own,
// and the whole way through the app with the pretend robot.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { Clock, Explorer } from './explore.mjs';
import { CELL, fakeRobot, FLAT, open, ROOMS, START, W } from './fake-robot.mjs';
import { startGame } from './game.mjs';
import { FLOOR, floorArea } from './map.mjs';
import { Miio } from './miio.mjs';
import { Scout } from './scout.mjs';

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

// A robot as the real one was measured to be: a third of the orders gets no
// answer, half of those are heard all the same; it says where it was 0.6 s ago,
// every second or two, and its clock is off. When it hits something it stands a
// second and then tries again.
function drive(explorer, minutes, seed = 1) {
  let s = seed * 7919 + 13;
  const chance = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const at = { x: 0, y: 0, heading: 0 }, orders = [], words = [];
  const clock = new Clock(), past = [], hits = [];
  let now = [0, 0], order = [0, 0], heard = 0, next = 0, said = -1000, last = [0, 0], t = 0, hurt = 0;
  for (; t < minutes * 60000; t += 50) {
    while (orders[0]?.t <= t) { order = orders.shift().order; heard = t; }
    if (t - heard > 600) order = [0, 0];
    const does = t < hurt ? [0, 0] : order;
    now = [[700, 0], [400, 1]].map(([most, i]) => now[i] + Math.max(-most / 20, Math.min(most / 20, does[i] - now[i])));
    at.heading += now[1] * 0.93 * 0.05;
    const a = (at.heading * Math.PI) / 180, x = at.x + now[0] * 0.05 * Math.cos(a), y = at.y + now[0] * 0.05 * Math.sin(a);
    if (open(x + START.x, y + START.y)) Object.assign(at, { x, y });
    else {
      if (now[0] > 0) { hits.push({ t, ...at, v: now[0] }); hurt = t + 1000; }
      now = [0, 0];
    }
    past.push({ ...at });
    if (past.length > 13) past.shift();
    if (t >= next) {
      const { x: px, y: py, heading } = past[0];
      words.push({ at: t + 350 + chance() * 150, stamp: t - 1400, pose: { x: Math.round(px), y: Math.round(py), heading: ((Math.round(heading) % 360) + 360) % 360 } });
      next = t + 1000 + chance() * 1200;
    }
    while (words[0]?.at <= t) { const { stamp, pose } = words.shift(); explorer.fix(pose, clock.time(stamp, t)); }
    if (t % 100) continue;
    const out = explorer.drive(t)?.map(Math.round);
    if (!out) break;
    if (out.join() === last.join() && t - said < 250) continue;
    [last, said] = [out, t];
    const told = explorer.track.tell(...out, t), lost = chance() < 0.33;
    if (!lost || chance() < 0.5) orders.push({ t: t + 30 + chance() * 70, order: out });
    if (lost) explorer.track.untell(told);
  }
  return { at, minutes: t / 60000, hits };
}

test('finds its way through a home by driving, and back', async (t) => {
  for (const seed of [1, 2]) {
    await t.test(`drive ${seed}`, { concurrency: true }, () => {
      const e = new Explorer({ dock: { x: -200, y: 0, heading: 0 } });
      const { hits } = drive(e, 35, seed);
      const scan = e.scan();
      // What it found of each room, and what it took for floor that is none.
      const found = ROOMS.map(() => 0), all = ROOMS.map(() => 0);
      let wrong = 0;
      FLAT.forEach((room, i) => {
        const x = ((i % W) + 0.5) * CELL - START.x, y = (Math.floor(i / W) + 0.5) * CELL - START.y;
        const c = Math.floor((x - scan.left) / CELL), r = Math.floor((y - scan.top) / CELL);
        const floor = c >= 0 && r >= 0 && c < scan.w && r < scan.h && scan.grid[r * scan.w + c] === FLOOR;
        if (room) { all[room - 1]++; if (floor) found[room - 1]++; } else if (floor) wrong++;
      });
      const shares = found.map((n, i) => Math.round((100 * n) / all[i]));
      const share = found.reduce((a, b) => a + b) / all.reduce((a, b) => a + b);
      assert.ok(share > 0.5, `${Math.round(share * 100)} % of the floor: ${shares}`);
      assert.ok(shares.filter((n) => n > 40).length >= 4, `the rooms: ${shares}`);
      assert.ok(wrong * CELL * CELL < 1.5e6, `${wrong} cells of floor that is none`);

      // Gently: slow, and never on and on against the same thing.
      assert.ok(hits.every(({ v }) => v <= 220), 'not fast');
      let row = 1, longest = 1;
      for (let i = 1; i < hits.length; i++) {
        const [a, b] = [hits[i - 1], hits[i]];
        row = b.t - a.t < 3000 && Math.hypot(a.x - b.x, a.y - b.y) < 100 ? row + 1 : 1;
        longest = Math.max(longest, row);
      }
      assert.ok(longest <= 5, `${longest} times in a row`);
      assert.ok(hits.length < 2.6 * e.touches, `${hits.length} hits for ${e.touches} touches`);

      // The same again from what was kept, and home from there.
      const again = Explorer.from(JSON.parse(JSON.stringify(e.save())));
      assert.deepEqual(again.scan(), scan);
      const near = again.room();
      assert.ok(near.some(Boolean));
    });
  }
});

test('comes back to its dock', () => {
  const e = new Explorer({ dock: { x: -200, y: 0, heading: 0 } });
  const real = e.drive.bind(e);
  e.drive = (t) => { if (t > 6 * 60000 && !e.home) e.returnTo(500, 0, t); return real(t); };
  const { at, minutes } = drive(e, 12);
  assert.ok(minutes < 10, `${minutes} minutes`);
  assert.ok(Math.hypot(at.x - 500, at.y) < 200, `ends at ${Math.round(at.x)},${Math.round(at.y)}`);
});

// Everything it starts is closed with the test `t`, also when that fails.
async function home(t) {
  const fake = await fakeRobot({ seconds: 300, lag: 1000, loss: 0.15, clock: -1400 });
  const link = new Miio(fake.config);
  const dir = fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'rover-test-'));
  const games = [], start = async () => { games.push(await startGame({ robot: link, key: 'k', port: 0, dir, cloud: fake.cloud })); return games.at(-1); };
  t.after(async () => {
    for (const g of games) if (!g.rover.closed) await g.close();
    link.close();
    fake.close();
  });
  const game = await start();
  // Lost messages are part of it: asked until it is heard.
  const ask = async (rover, what, args) => { for (let i = 0; ; i++) { try { return await rover.task(what, args); } catch (err) { if (i > 5) throw err; } } };
  const until = async (why, ok, seconds = 40) => { for (const from = Date.now(); !ok();) { assert.ok(Date.now() - from < seconds * 1000, `waited for: ${why}`); await wait(100); } };
  return { fake, dir, game, start, ask, until };
}

test('not one step more after it was sent home', async () => {
  const told = [], log = () => {};
  const rover = {
    dir: fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'rover-test-')), session: { id: 1, started: Date.now() }, state: { battery: 90 }, log, showRun: log, keepSession: log,
    action: async (...a) => { told.push(a.join()); }, set: async () => {}, steer: async (v, turn) => { told.push(v || turn ? 'a step' : 'stand'); },
  };
  fs.mkdirSync(path.join(rover.dir, 'runs'));
  for (let n = 0; n < 8; n++) {
    const scout = new Scout(rover, { was: { mapId: 1, dock: { x: -200, y: 0, heading: 0 }, driven: 0, explorer: new Explorer().save() } });
    scout.held = false;
    scout.explorer.drive = () => [told.length % 2 ? 150 : 100, 0];  // always something to say
    scout.sent.at = -1e9;
    const run = scout.run();
    await wait(250 + n * 12);
    await scout.goHome();
    await run;
    await wait(150);
    assert.equal(told.at(-1), '3,1', 'the last word');
  }
});

test('through the app', { concurrency: true }, async (all) => {
  await Promise.all([
    all.test('maps without cleaning, waits when asked to, and comes home with a map', async (t) => {
      const { fake, dir, game: { rover, atlas }, ask, until } = await home(t);
      await ask(rover, 'map');
      assert.equal(fake.values['2.3'], 0, 'as quiet as it can');
      await until('the app at the wheel', () => rover.scout?.stage === 'driving');
      await until('the robot moved', () => fake.steers.some(([v]) => v > 0));
      assert.equal(rover.view().status, 'cleaning');
      assert.equal(rover.view().run.scouted, true);
      await assert.rejects(rover.task('all'), /is mapping/);

      await ask(rover, 'pause');
      const stood = { ...fake.pose }, { driven } = rover.scout;
      await wait(1500);
      assert.deepEqual([fake.pose.x, fake.pose.y], [stood.x, stood.y], 'stands still');
      assert.ok(rover.scout.driven - driven < 300, 'and the time does not count');
      assert.equal(rover.view().status, 'paused');
      await ask(rover, 'resume');

      await until('some floor', () => floorArea(rover.scout.explorer.scan()) > 1.1, 80);
      rover.scout.limit = 0;  // its time is over
      await until('it is on its way back', () => rover.scout.stage !== 'driving');
      await until('home', () => fake.values['2.1'] === 6);
      await until('the record', () => !rover.session);
      await rover.finishing;
      assert.ok(!fake.actions.some(([s, a]) => s === 4 && a === 1), 'no task of the robot itself');
      assert.equal(fake.values['2.3'], 1, 'the suction as before');
      const [map] = atlas.list();
      assert.equal(map.source, 'drive');
      assert.ok(map.area > 1, `${map.area} m²`);
      assert.match(rover.notices.at(-1).text, /New map.*Before single rooms, let it clean everything once/);
      const [run] = rover.history();
      assert.equal(run.finished, true);
      assert.equal(rover.history().length, 1, 'the journal is no run');
      assert.ok(!fs.existsSync(path.join(dir, 'runs', 'current.json')));
    }),

    all.test('goes on with the same map after being cut off', async (t) => {
      const { fake, game, start, ask, until } = await home(t);
      const { rover } = game;
      await ask(rover, 'map');
      await until('some floor', () => rover.scout?.explorer && floorArea(rover.scout.explorer.scan()) > 1.1, 80);
      // Gone without a word, as in a crash.
      rover.scout.keep();
      const seen = rover.scout.explorer.log.length;
      rover.scout.stage = 'over';
      rover.closed = true;
      rover.stops.forEach((stop) => stop());
      rover.close = async () => {};
      await game.close();
      await wait(300);  // the last ones on their way
      const steers = fake.steers.length;
      await wait(1000);
      assert.equal(fake.steers.length, steers);

      const second = await start();
      assert.equal(second.rover.view().status, 'paused', 'it waits to be told');
      assert.ok(second.rover.scout.explorer.log.length >= seen);
      assert.ok(second.rover.session.scan);
      await wait(500);
      assert.equal(fake.steers.filter(([v]) => v).length, fake.steers.slice(0, steers).filter(([v]) => v).length, 'not a step by itself');
      await ask(second.rover, 'resume');
      await until('it drives again', () => fake.steers.slice(steers).some(([v]) => v > 0));
      await ask(second.rover, 'stop');
      await until('the record', () => !second.rover.session);
      await second.rover.finishing;
      assert.equal(second.atlas.list().length, 1);
      assert.match(second.rover.notices.at(-1).text, /interrupted/);
    }),

    all.test('goes home when the app is closed, and has the map at the next start', async (t) => {
      const { fake, game: { rover, close }, start, ask, until } = await home(t);
      await ask(rover, 'map');
      await until('some floor', () => rover.scout?.explorer && floorArea(rover.scout.explorer.scan()) > 1.1, 80);
      await close();
      assert.deepEqual(fake.actions.at(-1), [3, 1], 'sent home');
      const second = await start();
      await until('home', () => fake.values['2.1'] === 6);
      await until('the record', () => !second.rover.session);
      await second.rover.finishing;
      assert.equal(second.atlas.list().length, 1);
      assert.match(second.rover.notices.at(-1).text, /interrupted/);
    }),
  ]);
});
