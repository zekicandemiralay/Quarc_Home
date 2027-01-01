// Mapping by driving: the algorithm in the pretend flat with a clock of its own,
// and the whole way through the app with the pretend robot.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { Explorer } from './explore.mjs';
import { CELL, fakeRobot, FLAT, open, ROOMS, START, W } from './fake-robot.mjs';
import { startGame } from './game.mjs';
import { FLOOR, floorArea } from './map.mjs';
import { Miio } from './miio.mjs';

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

// A robot that does as it is told: late, not all of it, and turning less; and
// says where it is every 1.5 s, more than a second late.
function drive(explorer, minutes, seed = 1) {
  let s = seed * 7919 + 13;
  const chance = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const at = { x: 0, y: 0, heading: 0 }, orders = [], words = [];
  let now = [0, 0], order = [0, 0], heard = 0, next = 0, said = -1000, last = [0, 0], t = 0;
  for (; t < minutes * 60000; t += 50) {
    while (orders[0]?.t <= t) { order = orders.shift().order; heard = t; }
    if (t - heard > 600) order = [0, 0];
    now = [[700, 0], [300, 1]].map(([most, i]) => now[i] + Math.max(-most / 20, Math.min(most / 20, order[i] - now[i])));
    at.heading += now[1] * 0.6 * 0.05;
    const a = (at.heading * Math.PI) / 180, x = at.x + now[0] * 0.05 * Math.cos(a), y = at.y + now[0] * 0.05 * Math.sin(a);
    if (open(x + START.x, y + START.y)) Object.assign(at, { x, y }); else now[0] = 0;
    if (t >= next) {
      words.push({ at: t + 1200 + chance() * 600, t, x: Math.round(at.x), y: Math.round(at.y), heading: ((Math.round(at.heading) % 360) + 360) % 360 });
      next = t + 1200 + chance() * 600;
    }
    while (words[0]?.at <= t) { const { t: then, x: px, y: py, heading } = words.shift(); explorer.fix({ x: px, y: py, heading }, then); }
    if (t % 100) continue;
    const out = explorer.drive(t)?.map(Math.round);
    if (!out) break;
    if (out.join() === last.join() && t - said < 250) continue;
    [last, said] = [out, t];
    if (chance() < 0.25) continue;  // lost on the way
    orders.push({ t: t + 100 + chance() * 100, order: out });
    explorer.track.tell(...out, t);
  }
  return { at, minutes: t / 60000 };
}

test('finds its way through a home by driving, and back', async (t) => {
  for (const seed of [1, 2]) {
    await t.test(`drive ${seed}`, { concurrency: true }, () => {
      const e = new Explorer({ dock: { x: -200, y: 0, heading: 0 } });
      drive(e, 30, seed);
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
      assert.ok(share > 0.6, `${Math.round(share * 100)} % of the floor: ${shares}`);
      assert.ok(shares.filter((n) => n > 40).length >= 5, `the rooms: ${shares}`);
      assert.ok(wrong * CELL * CELL < 1.5e6, `${wrong} cells of floor that is none`);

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

async function home(options = {}, robotOptions = {}) {
  const fake = await fakeRobot({ seconds: 300, lag: 700, loss: 0.15, ...robotOptions });
  const link = new Miio(fake.config);
  const dir = fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'rover-test-'));
  const start = () => startGame({ robot: link, key: 'k', port: 0, dir, cloud: fake.cloud, ...options });
  const game = await start();
  // Lost messages are part of it: asked until it is heard.
  const ask = async (rover, what, args) => { for (let i = 0; ; i++) { try { return await rover.task(what, args); } catch (err) { if (i > 5) throw err; } } };
  const until = async (why, ok, seconds = 40) => { for (const from = Date.now(); !ok();) { assert.ok(Date.now() - from < seconds * 1000, `waited for: ${why}`); await wait(100); } };
  return { fake, dir, game, start, ask, until, end: async (g = game) => { await g.close(); link.close(); fake.close(); } };
}

test('through the app', { concurrency: true }, async (t) => {
  await Promise.all([
    t.test('maps without cleaning, waits when asked to, and comes home with a map', async () => {
      const { fake, dir, game: { rover, atlas }, ask, until, end } = await home();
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

      await until('some floor', () => floorArea(rover.scout.explorer.scan()) > 1.1);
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
      await end();
    }),

    t.test('goes on with the same map after being cut off', async () => {
      const { fake, game, start, ask, until, end } = await home();
      const { rover } = game;
      await ask(rover, 'map');
      await until('some floor', () => rover.scout?.explorer && floorArea(rover.scout.explorer.scan()) > 1.1);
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
      await end(second);
    }),

    t.test('goes home when the app is closed, and has the map at the next start', async () => {
      const { fake, game: { rover, close }, start, ask, until, end } = await home();
      await ask(rover, 'map');
      await until('some floor', () => rover.scout?.explorer && floorArea(rover.scout.explorer.scan()) > 1.1);
      await close();
      assert.deepEqual(fake.actions.at(-1), [3, 1], 'sent home');
      const second = await start();
      await until('home', () => fake.values['2.1'] === 6);
      await until('the record', () => !second.rover.session);
      await second.rover.finishing;
      assert.equal(second.atlas.list().length, 1);
      assert.match(second.rover.notices.at(-1).text, /interrupted/);
      await end(second);
    }),
  ]);
});
