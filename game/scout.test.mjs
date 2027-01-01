// Mapping by driving: the algorithm in the pretend flat with a clock of its own,
// and the whole way through the app with the pretend robot.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { Atlas, between } from './atlas.mjs';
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
// second and then tries again. `caught(t)`: something holds it then, and it only
// turns.
function drive(explorer, minutes, seed = 1, caught = () => false) {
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
    if (caught(t)) now[0] = 0;
    else if (open(x + START.x, y + START.y)) Object.assign(at, { x, y });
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
    if (!out || explorer.caught) break;
    if (out.join() === last.join() && t - said < 250) continue;
    [last, said] = [out, t];
    const told = explorer.track.tell(...out, t), lost = chance() < 0.33;
    if (!lost || chance() < 0.5) orders.push({ t: t + 30 + chance() * 70, order: out });
    if (lost) explorer.track.untell(told);
  }
  return { at, minutes: t / 60000, hits };
}

test('finds its way through a home by driving, and back', async (t) => {
  const all4 = [];  // one drive can have bad luck with a door: on average it counts
  for (const seed of [1, 2, 3, 4]) {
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
      all4.push(share);
      assert.ok(share > 0.35, `${Math.round(share * 100)} % of the floor: ${shares}`);
      assert.ok(shares.filter((n) => n > 40).length >= 2, `the rooms: ${shares}`);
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
  const mean = all4.reduce((a, b) => a + b) / all4.length;
  assert.ok(mean > 0.5, `${all4.map((n) => n.toFixed(2))}`);
});

test('does not pull on and on when something holds it', () => {
  for (const seed of [1, 2, 3, 4]) {
    const held = new Explorer({ dock: { x: -200, y: 0, heading: 0 } }), from = (2 + seed / 3) * 60000;
    const { minutes } = drive(held, 10, seed, (t) => t > from);
    assert.ok(held.caught, 'it noticed');
    const took = minutes * 60 - from / 1000, tries = held.track.told.filter((o, i, all) => o.t > from && o.v < 0 && !(all[i - 1]?.v < 0)).length;
    assert.ok(took < 75 && tries <= 5, `after ${took.toFixed(0)} s and ${tries} tries`);
    held.rest();
    assert.ok(!held.caught, 'free again, as far as it knows');
    // For a moment only: that is no reason to call somebody.
    const moment = new Explorer({ dock: { x: -200, y: 0, heading: 0 } });
    drive(moment, 6, seed, (t) => t > from && t < from + 6000);
    assert.ok(!moment.caught);
  }
});

test('an older map shows the ways, and a wrong one does no harm', () => {
  const share = (e) => {
    const scan = e.scan();
    let found = 0, all = 0;
    FLAT.forEach((room, i) => {
      if (!room) return;
      const c = Math.floor((((i % W) + 0.5) * CELL - START.x - scan.left) / CELL), r = Math.floor(((Math.floor(i / W) + 0.5) * CELL - START.y - scan.top) / CELL);
      all++;
      if (c >= 0 && r >= 0 && c < scan.w && r < scan.h && scan.grid[r * scan.w + c] === FLOOR) found++;
    });
    return found / all;
  };
  const after = (hint) => [1, 2, 3].map((seed) => {
    const e = new Explorer({ dock: { x: -200, y: 0, heading: 0 }, hint });
    drive(e, 15, seed);
    return share(e);
  }).reduce((a, b) => a + b) / 3;
  const flat = (x, y) => { const c = Math.floor((x + 40 + START.x) / CELL), r = Math.floor((y - 50 + START.y) / CELL); return c >= 0 && r >= 0 && c < W && FLAT[r * W + c] > 0; };
  const without = after(null), right = after(flat), wrong = after((x, y) => (Math.abs(x) + 2 * Math.abs(y)) % 3000 < 1700);
  const said = `without ${without.toFixed(2)}, with ${right.toFixed(2)}, with a wrong one ${wrong.toFixed(2)}`;
  assert.ok(right > without && right > 0.4, said);
  assert.ok(wrong > without - 0.12, said);
});

test('the older map is laid by the dock, with the ways driven before', async () => {
  const dir = fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'rover-test-'));
  fs.mkdirSync(path.join(dir, 'runs'));
  const atlas = new Atlas(dir), w = 80, h = 60, grid = Buffer.alloc(w * h);
  // Two rooms of 2 m, and the wall between them: no door on the map, but it drove through at 1 m.
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) grid[y * w + x] = y < 40 && x < 40 ? FLOOR : y < 40 && x > 42 ? FLOOR : 0;
  const scan = { cell: 50, left: 0, top: 0, w, h, grid, dock: { x: 0, y: 1000, heading: 0 } };
  const { id } = atlas.create(scan);
  atlas.create({ ...scan, grid: Buffer.alloc(w * h, FLOOR) });
  atlas.active = id;  // the one in use counts, though another is larger
  fs.writeFileSync(path.join(dir, 'runs', '5.json'), JSON.stringify({ area: 7, scan: { ...scan, grid: '', path: [[[500, 1000], [1000, 1000], [1500, 1000], [2000, 1000], [2500, 1000]], [[2500, 2700], [3000, 2700]]] } }));
  const rover = { dir, atlas, session: { id: 9, started: 0 }, state: {}, log() {}, showRun() {} };
  // Its own grid lies a quarter turned this time.
  const dock = { x: 300, y: 0, heading: 90 }, { explorer } = new Scout(rover, { was: { mapId: 1, dock, driven: 0, explorer: new Explorer({ dock }).save() } });
  const at = (x, y) => { const into = between(scan.dock, dock)({ x, y }); return explorer.hint[Math.floor((into.y + 12000) / 50) * 480 + Math.floor((into.x + 12000) / 50)]; };
  assert.deepEqual([at(520, 520), at(1020, 1020), at(2070, 1020), at(2070, 320), at(3020, 520), at(3020, 2520)], [1, 2, 2, 0, 1, 0]);
  assert.equal(at(2750, 2700), 0, 'it had lost its place there');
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

    all.test('asks for help when it is caught on something, and drives back when asked to', async (t) => {
      const { fake, game: { rover }, ask, until } = await home(t);
      await ask(rover, 'map');
      await until('some floor', () => rover.scout?.explorer && floorArea(rover.scout.explorer.scan()) > 0.9, 80);
      fake.caught = true;
      await until('it asks', () => /does not get on/.test(rover.notices.at(-1)?.text), 100);
      await until('it waits', () => rover.view().status === 'paused');
      await wait(500);
      const tried = fake.steers.filter(([v]) => v).length;
      await wait(1500);
      assert.equal(fake.steers.filter(([v]) => v).length, tried, 'not one more try');
      fake.caught = false;
      await ask(rover, 'resume');
      await until('it drives again', () => fake.steers.filter(([v]) => v).length > tried);

      // Home: driven to the front of the dock, and from there by itself.
      const order = fake.actions.length;
      await ask(rover, 'home');
      assert.equal(rover.view().status, 'going home');
      assert.ok(!fake.actions.slice(order).some(([s]) => s === 3), 'not at once by itself');
      await until('home', () => fake.values['2.1'] === 6);
      await until('the record', () => !rover.session);
      await rover.finishing;
      assert.match(rover.notices.at(-1).text, /interrupted/, 'it had not seen all');
    }),

    all.test('says when it did not find its dock', async (t) => {
      const { fake, game: { rover }, ask, until } = await home(t);
      fake.lost = true;
      Object.assign(fake.values, { '2.1': 2, '3.2': 0 });
      await ask(rover, 'home');
      await until('it says so', () => /gave up looking for its dock/.test(rover.notices.at(-1)?.text));
      // Stopped by somebody is something else.
      const said = rover.notices.length;
      await ask(rover, 'home');
      await ask(rover, 'stop');
      await wait(4000);
      assert.equal(rover.notices.length, said);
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
