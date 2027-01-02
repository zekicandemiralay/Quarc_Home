// Driving by the app, for a map or to clean chosen rooms: the whole way through
// the app with the pretend robot. The algorithms are in explore.test.mjs and
// sweep.test.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { Atlas, between } from './atlas.mjs';
import { Explorer } from './explore.mjs';
import { CELL, fakeRobot, FLAT, H, START, W } from './fake-robot.mjs';
import { startGame } from './game.mjs';
import { FLOOR, floorArea } from './map.mjs';
import { Miio } from './miio.mjs';
import { Scout } from './scout.mjs';

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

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

// The map the app has, when it is to clean by it; and a place in front of the dock.
const known = (atlas) => atlas.create({ cell: CELL, left: -START.x, top: -START.y, w: W, h: H, grid: Buffer.from(FLAT.map((v) => (v ? FLOOR : 0))), dock: { x: -200, y: 0, heading: 0 } }, { labels: FLAT });
const NEAR = [{ x0: 700, y0: -350, x1: 1300, y1: 150 }];  // in the hall, right in front of the dock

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
      assert.match(rover.notices.at(-1).text, /New map/);
      const [run] = rover.history();
      assert.equal(run.finished, true);
      assert.equal(rover.history().length, 1, 'the journal is no run');
      assert.ok(!fs.existsSync(path.join(dir, 'runs', 'current.json')));
    }),

    all.test('asks for help when it is caught on something, and drives back when asked to', async (t) => {
      const { fake, game: { rover }, ask, until } = await home(t);
      await ask(rover, 'map');
      await until('some floor', () => rover.scout?.explorer && floorArea(rover.scout.explorer.scan()) > 1.1, 80);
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

    all.test('cleans an area without a map in the robot, and comes home', async (t) => {
      const { fake, dir, game: { rover, atlas }, ask, until } = await home(t), map = known(atlas);
      fake.values['2.3'] = 2;
      await rover.look();
      await ask(rover, 'zones', { map: map.id, zones: NEAR, suction: 3 });
      await assert.rejects(rover.task('all'), /driving it just now/);
      await until('the app at the wheel', () => rover.scout?.stage === 'driving');
      assert.equal(rover.view().status, 'cleaning');
      assert.equal(rover.view().run.kind, 'area');
      await until('the suction that was asked for', () => fake.values['2.3'] === 3, 60);
      await until('some of it clean', () => rover.view().area > 0.1, 60);

      await ask(rover, 'pause');
      const stood = { ...fake.pose };
      await wait(1000);
      assert.deepEqual([fake.pose.x, fake.pose.y], [stood.x, stood.y], 'stands still');
      await ask(rover, 'resume');
      await until('done', () => rover.scout.stage !== 'driving', 120);
      assert.equal(rover.view().status, 'going home');
      await until('home', () => fake.values['2.1'] === 6, 60);
      await until('the record', () => !rover.session);
      await rover.finishing;
      assert.ok(!fake.actions.some(([s, a]) => s === 4 && a === 1), 'no task of the robot itself');
      assert.equal(fake.values['2.3'], 2, 'the suction as before');
      const [run] = rover.history();
      assert.equal(run.finished, true);
      assert.ok(run.cleaned > 0.15 && run.cleaned < 0.45, `${run.cleaned} m²`);
      assert.match(rover.notices.find((n) => /^Run/.test(n.text)).text, /^Run finished: 0\.\d m² cleaned\.$/);
      assert.equal(atlas.list().length, 1, 'no new map');
      assert.ok(!fs.existsSync(path.join(dir, 'runs', 'current.json')));
    }),

    all.test('goes on with the same cleaning after being cut off, and stops when told to', async (t) => {
      const { fake, game, start, ask, until } = await home(t), { rover } = game, map = known(game.atlas);
      await ask(rover, 'spot', { map: map.id, at: { x: 1100, y: -100 } });
      await until('some of it clean', () => rover.view().area > 0.2, 90);
      rover.scout.keep();
      const { length } = rover.scout.explorer.log;
      rover.scout.stage = 'over';
      rover.closed = true;
      rover.stops.forEach((stop) => stop());
      rover.close = async () => {};
      await game.close();
      await wait(300);
      const second = await start(), steers = fake.steers.length;
      assert.equal(second.rover.view().status, 'paused', 'it waits to be told');
      assert.ok(second.rover.scout.explorer.log.length >= length && second.rover.view().area >= 0.2);
      await ask(second.rover, 'resume');
      await until('it drives again', () => fake.steers.slice(steers).some(([v]) => v > 0));
      await ask(second.rover, 'stop');
      await until('the record', () => !second.rover.session);
      await second.rover.finishing;
      assert.match(second.rover.notices.find((n) => /^Run/.test(n.text)).text, /^Run ended early/);
      assert.equal(fake.values['2.3'], 1, 'the suction as before');
    }),

    all.test('says why it does not begin, or what it did not get to', async (t) => {
      const { fake, game: { rover, atlas }, ask, until } = await home(t), map = known(atlas), look = () => rover.again(() => rover.look(), 9);
      await assert.rejects(rover.task('rooms', { map: map.id, rooms: [] }), /nothing to clean/);
      rover.state.battery = 22;
      await assert.rejects(rover.task('rooms', { map: map.id, rooms: [5] }), /let it charge/);
      await look();
      Object.assign(rover.state, { charging: false, status: 2 });
      await assert.rejects(rover.task('rooms', { map: map.id, rooms: [5] }), /start from its dock/);
      await look();
      // An area that is no floor: nothing there to drive to.
      await ask(rover, 'zones', { map: map.id, zones: [{ x0: 20000, y0: 0, x1: 21000, y1: 1000 }] });
      await until('home again', () => fake.values['2.1'] === 6 && !rover.session, 90);
      await rover.finishing;
      assert.match(rover.notices.find((n) => /^Run/.test(n.text)).text, /It did not get there/);
    }),
  ]);
});
