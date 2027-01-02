// Mapping and cleaning against a pretend robot in a pretend flat. The tests run in
// order: the map made by one is cleaned by the next.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fakeRobot } from './fake-robot.mjs';
import { startGame } from './game.mjs';
import { floorArea } from './map.mjs';
import { Miio } from './miio.mjs';
import { KEY, call, fake, follow, ok, rover, temp, wait } from './testing.mjs';

let home;

test('says what to fix before mapping, and fixes it', async () => {
  await ok('task', { what: 'home' });
  await wait(2000);
  await rover.look();
  // "Do not disturb" all day, so that the test does not depend on the hour.
  Object.assign(fake.values, { '5.2': '00:00', '5.3': '23:59', '8.1': Intl.DateTimeFormat().resolvedOptions().timeZone });
  await rover.lookSeldom();
  const failing = async () => (await ok('info')).preflight.filter((c) => !c.ok).map((c) => c.id);
  assert.deepEqual(await failing(), ['save', 'resume', 'dnd']);
  await ok('preflight', {});
  assert.deepEqual(await failing(), []);
  assert.deepEqual([fake.values['13.1'], fake.values['4.11'], fake.values['5.1']], [1, 1, false]);
});

test('keeps what was seen when mapping is cut short, and says so', async () => {
  await ok('task', { what: 'map', quietClean: true });
  await rover.look();
  await wait(1200);
  await rover.lookAtMap();
  await ok('task', { what: 'stop' });
  await follow().catch(() => {});  // already over
  for (let i = 0; i < 3; i++) await rover.look();
  await rover.finishing;
  const { maps } = await ok('maps');
  assert.equal(maps.length, 1);
  assert.equal(maps[0].source, 'recording');
  const note = (await ok('state')).notices.at(-1).text;
  assert.match(note, /interrupted/);
  assert.match(note, /NOT save/);
  // The tidying up after a run.
  assert.equal(fake.values['5.1'], true, 'do not disturb is on again');
  await ok(`maps/${maps[0].id}`, { op: 'remove' });
});

test('is not started behind the back of who presses Stop', async () => {
  for (const quietClean of [true, false]) {
    // Stop comes while the suction is being turned down.
    const { set } = rover;
    rover.set = async (...a) => { rover.set = set; await set.apply(rover, a); await ok('task', { what: 'stop' }); };
    await ok('task', { what: 'map', quietClean });
    assert.ok(!fake.actions.some(([s, a]) => s === 2 && a === 1), 'not begun after all');
    assert.equal(fake.values['2.3'], 1, 'the suction as before');
  }
  await ok('task', { what: 'home' });
  await wait(2000);
});

test('maps the whole flat with a quiet clean and finds its rooms, also after a pause', async () => {
  await ok('task', { what: 'map', quietClean: true });
  assert.deepEqual(fake.actions, [[2, 1]]);
  assert.equal(fake.values['2.3'], 0);
  await rover.look();
  // Nothing else may end it by mistake.
  for (const task of [{ what: 'all' }, { what: 'map' }, { what: 'spot', at: { x: 0, y: 0 } }]) assert.match((await call('task', task)).body.error, /is mapping/);
  await ok('stick', { drive: 1 });
  await wait(100);
  assert.deepEqual(fake.steers, []);
  await ok('task', { what: 'pause' });
  await rover.look();
  assert.equal((await ok('state')).status, 'paused');
  await ok('task', { what: 'resume' });
  await follow();
  assert.equal(fake.values['2.3'], 1, 'the suction is as before');
  const { maps, active } = await ok('maps');
  assert.equal(maps.length, 1);
  home = await ok(`maps/${active}`);
  assert.equal(home.source, 'robot');
  assert.equal(home.rooms.length, 6, JSON.stringify(home.rooms.map((r) => r.area)));
  assert.ok(home.area > 38 && home.area < 44, `${home.area} m²`);
  assert.ok(home.rooms.every((r) => !r.cleaned), 'mapping is not cleaning');
  const history = await ok('history');
  assert.equal(history.runs[0].kind, 'mapping');
  assert.equal(history.runs[0].finished, true);
  assert.equal(history.account.length, fake.runs.length);
  assert.ok(!('log' in history.account[0]), 'the key to a log stays here');
});

// How the app drives it there is in sweep.test.mjs.
test('sets out for the chosen rooms in their order, each as it is set', async () => {
  const [big, second] = home.rooms;
  await ok(`maps/${home.id}`, { op: 'room', room: big.id, suction: 3, repeats: 2, water: 1 });
  await ok('task', { what: 'rooms', map: home.id, rooms: [second.id, big.id] });
  assert.deepEqual(fake.actions, [[2, 1]], 'a plain start, and then the app drives');
  assert.equal(fake.values['2.3'], 0, 'quiet until it is there');
  await rover.look();
  const { job } = rover.session;
  assert.equal(job.map, home.id);
  assert.deepEqual(job.jobs.map(({ areas, ...j }) => j), [
    { room: second.id, name: second.name, suction: 1, water: 2, repeats: 1 }, { room: big.id, name: big.name, suction: 3, water: 1, repeats: 2 }]);
  assert.ok(job.jobs.every(({ areas }) => areas.length));
  assert.match((await call('task', { what: 'spot', map: home.id, at: { x: 1000, y: 0 } })).body.error, /driving it just now/);
  await ok('task', { what: 'stop' });
  await follow();
  assert.equal(fake.values['2.3'], 1, 'the suction as before');
  assert.match(rover.notices.at(-1).text, /Run ended early/);
  const { rooms } = await ok(`maps/${home.id}`);
  assert.ok(rooms.every((r) => !r.cleaned), 'none is noted as cleaned');
  assert.equal((await call('task', { what: 'rooms', map: home.id, rooms: [] })).status, 400);
  await ok('task', { what: 'home' });
  await wait(2000);
  await rover.look();
});

test('a cleaning of the whole home adds to the map, one of a room says nothing of the rest', async () => {
  const before = (await ok(`maps/${home.id}`)).layers?.length ?? 0;
  await ok(`maps/${home.id}`, { op: 'activate' });
  await ok('task', { what: 'all' });
  await follow();
  const map = await ok(`maps/${home.id}`);
  assert.ok(map.layers.length > Math.max(1, before), 'kept as a layer');
  assert.equal(map.layers.at(-1).whole, true);
  assert.equal(map.rooms.length, home.rooms.length, 'the same rooms');
  assert.ok(Math.abs(map.area - home.area) < home.area * 0.05, `${home.area} m² before, ${map.area} after`);
});

test('puts walls, no-go areas and closed doors into the robot', async () => {
  await ok(`maps/${home.id}`, { op: 'noGo', a: { x: 100, y: 100 }, b: { x: 600, y: 700 } });
  const map = await ok(`maps/${home.id}`, { op: 'door', a: { x: 900, y: 700 }, b: { x: 1700, y: 700 } });
  await ok(`maps/${home.id}`, { op: 'toggleDoor', item: map.doors[0].id });
  await ok('robotmap', { what: 'zones', map: home.id });
  assert.deepEqual(fake.sent, [{ vw: { line: [[900, 700, 1700, 700]], rect: [[100, 100, 600, 700]], mop: [] } }]);
  assert.deepEqual(await ok('robotmap', { what: 'status' }), { saved: true });
  await ok('robotmap', { what: 'delete' });
  assert.deepEqual(await ok('robotmap', { what: 'status' }), { saved: false });
  assert.equal((await ok('maps')).maps.length, 1, 'the app\'s own map stays');
});

test('says when the robot has saved a map of its own', async () => {
  await rover.askOwn();
  assert.equal(rover.own, null);
  await ok('task', { what: 'all' });
  await follow();
  assert.ok(rover.notices.some((n) => /now saved a map of its own: Xiaomi Home shows it/.test(n.text)), rover.notices.map((n) => n.text).join('\n'));
  assert.ok(rover.own);
});

test('lays areas where they are on the robot\'s own map', () => {
  const map = rover.atlas.get(home.id), own = rover.own;
  const plain = rover.forRobot(map, [[500, -500, 1500, 300, 1, 2, 3]])[0];
  // The same map, but its dock was noted 2 degrees off: the floor tells.
  const turned = { ...map, dock: { ...map.dock, heading: map.dock.heading + 2 } };
  const got = rover.forRobot(turned, [[500, -500, 1500, 300, 1, 2, 3]])[0];
  assert.ok(own && got.slice(0, 4).every((v, i) => Math.abs(v - plain[i]) <= 60), `${got} for ${plain}`);
  assert.deepEqual(got.slice(4), [1, 2, 3]);
});

test('a slanted wall leans the same way in the robot', async () => {
  const map = rover.atlas.get(home.id), { dock } = map, sent = [];
  const as = (walls, turn) => rover.sendZones.call({ forRobot: rover.forRobot, toRobot: rover.toRobot, own: null, live: { scan: { dock: { ...dock, heading: dock.heading + turn } } }, action: async (s, a, [{ value }]) => sent.push(JSON.parse(value).vw.line) }, { ...map, walls, doors: [], noGo: [], noMop: [] });
  await as([{ x0: dock.x, y0: dock.y, x1: dock.x + 1000, y1: dock.y }], -10);
  assert.deepEqual(sent[0], [[dock.x, dock.y, dock.x + 985, dock.y - 174]]);
  await as([{ x0: dock.x, y0: dock.y + 500, x1: dock.x + 500, y1: dock.y }], 0);
  assert.deepEqual(sent[1], [[dock.x, dock.y + 500, dock.x + 500, dock.y]]);
});

test('a room it did not get to leaves the map alone', () => {
  const map = rover.atlas.get(home.id), before = map.grid, scan = { ...map, grid: new Uint8Array(Buffer.from(map.grid, 'base64')) };
  scan.grid.fill(0, 0, scan.grid.length / 2);
  rover.learn({ kind: 'rooms', scouted: true, map: home.id, missed: ['Kitchen'] }, scan, [], false);
  assert.match(rover.notices.at(-1).text, /the map was left as it is/);
  assert.equal(rover.atlas.get(home.id).grid, before);
});

test('goes on with a mapping run after being cut off, and still makes the map', async () => {
  const other = await fakeRobot({ seconds: 4 });
  const link = new Miio(other.config);
  const dir = temp();
  let awake = 0;
  const start = async () => {
    const g = await startGame({ robot: link, key: KEY, port: 0, dir, awake: () => { awake++; return () => { awake--; }; } });
    g.rover.startWait = 20;
    return g;
  };
  const first = await start();
  await first.rover.task('map', { quietClean: true });
  await first.rover.look();
  assert.equal(awake, 1, 'the computer is kept awake');
  await wait(1500);
  await first.rover.lookAtMap();
  const seen = first.rover.session.scan.w * first.rover.session.scan.h;
  await first.close();
  assert.equal(awake, 0);

  const second = await start();
  assert.equal(second.rover.session.kind, 'mapping');
  assert.ok(second.rover.session.scan.w * second.rover.session.scan.h >= seen, 'with what was seen before');
  while (other.values['4.7']) { await wait(300); await second.rover.lookAtMap(); }
  for (let i = 0; i < 3; i++) await second.rover.look();
  await second.rover.finishing;
  assert.equal(second.atlas.list().length, 1);
  assert.ok(!fs.existsSync(path.join(dir, 'runs', 'current.json')));
  assert.equal(awake, 0);
  await second.close();
  link.close();
  other.close();
});

test('gets it out of waiting for a mapping that never began', async () => {
  Object.assign(fake.values, { '4.1': 21, '2.1': 2 });  // as it was left, on its dock
  await ok('task', { what: 'all' });
  assert.deepEqual(fake.actions, [[2, 2], [2, 1]]);
  assert.equal(fake.values['2.1'], 1);
  await follow();
});

test('follows a run through the account when the robot stops sending its map', async () => {
  fake.noMaps = true;
  await ok('task', { what: 'all' });
  await rover.look();
  rover.localAt = 0;  // as if it had been silent about the map for a while
  let seen = 0;
  while (fake.values['4.7']) {
    await rover.followAccount();
    await rover.lookAtMap();
    if (rover.session?.scan) seen = floorArea(rover.session.scan);
    await wait(300);
  }
  assert.ok(rover.session.rough, 'drawn from the updates');
  assert.ok(seen > 10, `only ${seen} m2 seen`);
  assert.ok(rover.session.path.length, 'and the way it went');
  assert.match((await ok('state')).run.mapped.toString(), /^[1-9]/);
  const { id } = rover.session;
  for (let i = 0; i < 3; i++) await rover.look();
  await rover.finishing;
  const record = JSON.parse(fs.readFileSync(path.join(rover.dir, 'runs', `${id}.json`), 'utf8'));
  assert.ok(record.area >= seen * 0.9, `the record has ${record.area} m2, ${seen} were seen`);
  fake.noMaps = false;
});
