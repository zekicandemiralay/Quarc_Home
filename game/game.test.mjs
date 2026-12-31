// The app's server against a pretend robot that speaks the real protocol, in a
// pretend flat, with a pretend account. The tests run in order: the map made by
// one is cleaned by the next.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fakeRobot } from './fake-robot.mjs';
import { startGame } from './game.mjs';
import { qr } from './qr.mjs';
import { Miio } from './miio.mjs';

const KEY = 'test-key';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rover-test-'));
let fake, robot, game, rover, base, home;

async function call(route, body, key = KEY) {
  const res = await fetch(`${base}/api/${route}`, {
    method: body ? 'POST' : 'GET', headers: { 'x-key': key }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const ok = async (route, body) => {
  const got = await call(route, body);
  assert.equal(got.status, 200, `${route}: ${got.body.error}`);
  return got.body;
};

// Follows a run that was just asked for until its record is written.
async function follow() {
  await rover.look();
  assert.ok(rover.session, 'the run was seen');
  while (fake.values['4.7']) { await wait(300); await rover.lookAtMap(); }
  for (let i = 0; i < 3; i++) await rover.look();
  await rover.finishing;
}

before(async () => {
  fake = await fakeRobot({ seconds: 3 });
  robot = new Miio(fake.config);
  game = await startGame({ robot, key: KEY, port: 0, cloud: fake.cloud, dir: temp(), settle: 300 });
  rover = game.rover;
  rover.cloudWait = 10;
  rover.startWait = 20;
  base = `http://127.0.0.1:${game.port}`;
});

after(async () => {
  await game.close();
  robot.close();
  fake.close();
});

beforeEach(async () => {
  await call('stick', { drive: 0, turn: 0 });
  await wait(1000);
  fake.steers = [];
  fake.actions = [];
  fake.custom = [];
  fake.sent = [];
});

test('will not be driven without the key', async () => {
  for (const key of ['', 'wrong']) {
    for (const [route, body] of [['stick', { drive: 1 }], ['task', { what: 'all' }], ['setting', { name: 'volume', value: 1 }], ['maps']]) {
      assert.equal((await call(route, body, key)).status, 401);
    }
  }
  await wait(500);
  assert.deepEqual(fake.steers, []);
  assert.deepEqual(fake.actions, []);
});

test('serves the app\'s files and nothing else', async () => {
  for (const [file, type] of [['/', /html/], ['/app.js', /javascript/], ['/app.css', /css/], ['/map2d.js', /javascript/],
    ['/view3d.js', /javascript/], ['/vendor/three.module.min.js', /javascript/], ['/icon-192.png', /png/]]) {
    const res = await fetch(base + file);
    assert.equal(res.status, 200, file);
    assert.match(res.headers.get('content-type'), type, file);
  }
  for (const file of ['/game.mjs', '/..%2Fgame.mjs', '/%2e%2e/play.mjs', '/nothing']) {
    assert.equal((await fetch(base + file)).status, 404, file);
  }
  const manifest = await (await fetch(`${base}/manifest.webmanifest?key=${KEY}`)).json();
  assert.equal(manifest.start_url, `/?key=${KEY}`);
});

test('drives while the stick is held, and stops when it goes quiet', async () => {
  await call('stick', { drive: 1, turn: 0 });
  await wait(1700);
  assert.deepEqual(fake.steers[0], [60, 0]);
  assert.deepEqual(fake.steers.slice(-3), [[0, 0], [0, 0], [0, 0]]);
  // Held for 0.6 s, said every 0.25 s: not as fast as the loop turns.
  const moving = fake.steers.filter(([v]) => v).length;
  assert.ok(moving >= 2 && moving <= 4, `${moving} messages to move`);
  const count = fake.steers.length;
  await wait(600);
  assert.equal(fake.steers.length, count, 'silent once it stands');
});

test('says nothing more after Go home, even with the stick just held', async () => {
  await call('stick', { drive: 1, turn: 0 });
  await wait(100);
  await ok('task', { what: 'home' });
  const count = fake.steers.length;
  await wait(900);
  assert.equal(fake.steers.length, count);
  assert.deepEqual(fake.steers.at(-1), [0, 0]);
  assert.deepEqual(fake.actions.at(-1), [3, 1]);
});

test('turns right for a stick to the right, at the chosen speed, within its limits', async () => {
  await ok('set', { speed: 'fast' });
  await call('stick', { drive: -0.5, turn: 1 });
  await wait(100);
  assert.deepEqual(fake.steers[0], [-150, -90]);
  await ok('set', { speed: 'slow' });
  await call('stick', { drive: 0, turn: 0 });
  await wait(1000);
  fake.steers = [];
  await call('stick', { drive: 99, turn: 'left' });
  await wait(100);
  assert.deepEqual(fake.steers[0], [60, 0]);
});

test('is quiet while driven, and gives the suction back', async () => {
  await wait(500);
  assert.equal(fake.values['2.3'], 1);
  await call('stick', { drive: 1 });
  await wait(100);
  assert.equal(fake.values['2.3'], 0);
  await ok('set', { mode: 'clean' });
  assert.equal(fake.values['2.3'], 2);
  await ok('set', { mode: 'toy' });
  await call('stick', { drive: 0 });
  await wait(1500);
  assert.equal(fake.values['2.3'], 1);
});

test('pauses, goes on, stops and lets itself be found', async () => {
  for (const what of ['all', 'pause', 'resume', 'locate', 'stop']) await ok('task', { what });
  assert.deepEqual(fake.actions, [[2, 1], [2, 2], [2, 1], [7, 1], [4, 2]]);
  assert.equal((await call('task', { what: 'explode' })).status, 400);
  assert.equal((await call('setting', { name: 'constructor', value: 1 })).status, 400);
  await wait(500);
  for (let i = 0; i < 3; i++) await rover.look();
  await rover.finishing;
});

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
  await ok('task', { what: 'map' });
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

test('maps the whole flat and finds its rooms', async () => {
  await ok('task', { what: 'home' });
  await wait(2000);
  await ok('task', { what: 'map' });
  assert.deepEqual(fake.custom, [[21, undefined]]);
  await follow();
  const { maps, active } = await ok('maps');
  assert.equal(maps.length, 1);
  home = await ok(`maps/${active}`);
  assert.equal(home.source, 'robot');
  assert.equal(home.rooms.length, 6, JSON.stringify(home.rooms.map((r) => r.area)));
  assert.ok(home.area > 45 && home.area < 55, `${home.area} m²`);
  const history = await ok('history');
  assert.equal(history.runs[0].kind, 'mapping');
  assert.equal(history.runs[0].finished, true);
  assert.equal(history.account.length, fake.runs.length);
  assert.ok(!('log' in history.account[0]), 'the key to a log stays here');
});

test('cleans the chosen rooms, each as it is set', async () => {
  const [big, second] = home.rooms;
  await ok(`maps/${home.id}`, { op: 'room', room: big.id, suction: 3, repeats: 2, water: 1 });
  await ok('task', { what: 'rooms', map: home.id, rooms: [big.id] });
  const [mode, data] = fake.custom[0];
  assert.equal(mode, 19);
  assert.ok(data.areas.length >= 1);
  for (const [x0, y0, x1, y1, repeats, suction, water] of data.areas) {
    assert.ok(x1 > x0 && y1 > y0);
    assert.deepEqual([repeats, suction, water], [2, 3, 1]);
  }
  await follow();
  assert.equal((await call('task', { what: 'rooms', map: home.id, rooms: [] })).status, 400);
  assert.ok(second);
});

test('cleans a marked area and a spot', async () => {
  await ok('task', { what: 'zones', map: home.id, zones: [{ x0: 500, y0: -500, x1: 1500, y1: 300 }], repeats: 2 });
  assert.deepEqual(fake.custom[0][1].areas, [[500, -500, 1500, 300, 2, 1, 2]]);
  await follow();
  fake.custom = [];
  await ok('task', { what: 'spot', map: home.id, at: { x: 1000, y: 0 } });
  assert.deepEqual(fake.custom[0][1].areas[0].slice(0, 4), [400, -600, 1600, 600]);
  await follow();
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

test('does a quiet clean when the robot will not map without cleaning', async () => {
  fake.noFastMapping = true;
  await ok('task', { what: 'map' });
  assert.deepEqual(fake.actions, [[4, 1], [2, 1]]);
  assert.equal(fake.values['2.3'], 0);
  await follow();
  assert.equal(fake.values['2.3'], 1, 'the suction is as before');
  assert.equal((await ok('maps')).maps.length, 2);
  fake.noFastMapping = false;
});

test('tells the page the map and where the robot is', async () => {
  await call('stick', { drive: 1 });
  await wait(300);
  await rover.lookAtMap();
  const state = await ok('state');
  assert.equal(state.battery, 92);
  assert.equal(Buffer.from(state.live.grid, 'base64').length, state.live.w * state.live.h);
  assert.ok(state.pose && Number.isFinite(state.pose.x));
  assert.equal((await ok(`state?live=${state.liveRev}`)).live, undefined, 'not sent twice');
});

test('starts a scheduled clean once', async () => {
  const due = new Date(2030, 0, 7, 9, 30);  // a Monday
  await ok('schedules', { schedules: [{ time: '09:30', days: [1], rooms: [] }, { time: '09:30', days: [2], rooms: [] }] });
  await rover.tick(due);
  await rover.tick(due);
  assert.deepEqual(fake.actions, [[2, 1]]);
  await follow();
  await ok('schedules', { schedules: [] });
});

test('says so when the robot is out of reach, and recovers', async () => {
  fake.silent = true;
  await wait(7500);
  assert.match((await ok('state')).error, /does not answer/);
  fake.silent = false;
  await wait(4000);
  assert.equal((await ok('state')).error, null);
});

test('offers a phone the address only when started for one, and only to the home', async () => {
  assert.equal((await ok('state')).phone, false);
  assert.equal((await call('phone')).status, 404);
  const other = await fakeRobot();
  const link = new Miio(other.config);
  let allowed = true;
  const second = await startGame({ robot: link, key: KEY, port: 0, phone: '192.168.0.5', allow: () => allowed });
  const ask = (key) => fetch(`http://127.0.0.1:${second.port}/api/phone`, { headers: { 'x-key': key } });
  assert.equal((await ask('wrong')).status, 401);
  const got = await (await ask(KEY)).json();
  assert.equal(got.url, `http://192.168.0.5:${second.port}/?key=${KEY}`);
  assert.deepEqual(got.rows, qr(got.url));
  allowed = false;
  assert.equal((await ask(KEY)).status, 403);
  await second.close();
  link.close();
  other.close();
});

test('gives back what it had borrowed, even after being cut off', async () => {
  const other = await fakeRobot();
  const link = new Miio(other.config);
  const dir = temp();
  Object.assign(other.values, { '2.3': 0, '5.1': false });
  fs.writeFileSync(path.join(dir, 'owed.json'), JSON.stringify({ suction: 2, dnd: true }));
  const second = await startGame({ robot: link, key: KEY, port: 0, dir });
  await wait(300);
  assert.deepEqual([other.values['2.3'], other.values['5.1']], [2, true]);
  await second.close();
  link.close();
  other.close();
});
