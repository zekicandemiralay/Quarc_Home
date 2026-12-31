// The game's server against a pretend robot that speaks the real protocol.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { fakeRobot, mapFrame } from './fake-robot.mjs';
import { startGame } from './game.mjs';
import { readMap, readPath } from './map.mjs';
import { Miio } from './miio.mjs';
import { qr } from './qr.mjs';

const KEY = 'test-key';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fake, robot, game, base;

async function call(path, body, key = KEY) {
  const res = await fetch(`${base}/api/${path}`, {
    method: body ? 'POST' : 'GET', headers: { 'x-key': key }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

before(async () => {
  fake = await fakeRobot();
  robot = new Miio(fake.config);
  game = await startGame({ robot, key: KEY, port: 0 });
  base = `http://127.0.0.1:${game.port}`;
  await wait(300);
});

after(async () => {
  await game.close();
  robot.close();
  fake.close();
});

beforeEach(async () => {
  await call('stick', { drive: 0, turn: 0 });
  await wait(1100);
  fake.steers = [];
  fake.actions = [];
});

test('reads a map frame and its path', () => {
  const map = readMap(mapFrame({ robot: { x: 360, y: -18, heading: 0 }, w: 2, h: 2, left: -50, top: -100,
    grid: [0, 1, 2, 5], path: 'S0,0L100,0L0,50S10,10L-5,0' }));
  assert.deepEqual(map.robot, { x: 360, y: -18, heading: 0 });
  assert.equal(map.dock, null);
  assert.deepEqual([...map.grid], [0, 1, 2, 1]);
  assert.deepEqual(map.path, [[[0, 0], [100, 0], [100, 50]], [[10, 10], [5, 10]]]);
  for (const bad of ['', 'not a map at all, and long enough to be one ......', 'x'.repeat(60)]) assert.equal(readMap(bad), null);
  assert.deepEqual(readPath(''), []);
});

test('will not be driven without the key', async () => {
  for (const key of ['', 'wrong']) {
    assert.equal((await call('stick', { drive: 1 }, key)).status, 401);
    assert.equal((await call('do', { what: 'clean' }, key)).status, 401);
  }
  await wait(500);
  assert.deepEqual(fake.steers, []);
  assert.deepEqual(fake.actions, []);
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
  await call('do', { what: 'home' });
  const count = fake.steers.length;
  await wait(900);
  assert.equal(fake.steers.length, count);
  assert.deepEqual(fake.steers.at(-1), [0, 0]);
});

test('turns right for a stick to the right, at the chosen speed', async () => {
  await call('set', { speed: 'fast' });
  await call('stick', { drive: -0.5, turn: 1 });
  await wait(100);
  assert.deepEqual(fake.steers[0], [-150, -90]);
  await call('set', { speed: 'slow' });
});

test('keeps to the stick\'s limits, whatever is asked', async () => {
  await call('stick', { drive: 99, turn: 'left' });
  await wait(100);
  assert.deepEqual(fake.steers[0], [60, 0]);
});

test('stops, goes home and cleans', async () => {
  for (const what of ['stop', 'home', 'clean']) assert.equal((await call('do', { what })).status, 200, what);
  assert.deepEqual(fake.actions, [[2, 2], [3, 1], [2, 1]]);
  assert.equal((await call('do', { what: 'explode' })).status, 404);
  await call('do', { what: 'stop' });
});

test('is quiet as a toy car and stronger when cleaning', async () => {
  assert.equal(fake.values['2.3'], 0);
  await call('set', { mode: 'clean' });
  assert.equal(fake.values['2.3'], 2);
  await call('set', { mode: 'toy' });
  assert.equal(fake.values['2.3'], 0);
});

test('tells the page the map and where the robot is', async () => {
  await wait(1700);
  const { body } = await call('state');
  assert.equal(body.battery, 87);
  assert.equal(body.map.w, 60);
  assert.equal(Buffer.from(body.map.grid, 'base64').length, 60 * 48);
  assert.ok(body.pose && Number.isFinite(body.pose.x));
});

test('says so when the robot is out of reach, and recovers', async () => {
  fake.silent = true;
  await wait(4000);
  assert.match((await call('state')).body.error, /does not answer/);
  fake.silent = false;
  await wait(4000);
  assert.equal((await call('state')).body.error, null);
});

test('makes the QR code for an address', () => {
  const rows = qr('http://192.168.0.5:4120/?key=abcdefghijkl');
  assert.equal(rows.length, 29);  // 44 bytes: version 3
  for (const row of rows) assert.match(row, /^[01]{29}$/);
  // The corner mark a scanner looks for.
  assert.deepEqual(rows.slice(0, 4).map((r) => r.slice(0, 7)), ['1111111', '1000001', '1011101', '1011101']);
  // This very code was read back with zxing: any change to it must be checked again.
  assert.equal(crypto.createHash('sha256').update(rows.join('')).digest('hex').slice(0, 16), 'aa031d9ac2c5eb13');
  assert.throws(() => qr('x'.repeat(107)), /too long/);
});

test('offers a phone the address only when started for one', async () => {
  assert.equal((await call('state')).body.phone, false);
  assert.equal((await call('phone')).status, 404);
  const other = await fakeRobot();
  const link = new Miio(other.config);
  const second = await startGame({ robot: link, key: KEY, port: 0, phone: '192.168.0.5' });
  const ask = (key) => fetch(`http://127.0.0.1:${second.port}/api/phone`, { headers: { 'x-key': key } });
  assert.equal((await ask('wrong')).status, 401);
  const got = await (await ask(KEY)).json();
  assert.equal(got.url, `http://192.168.0.5:${second.port}/?key=${KEY}`);
  assert.deepEqual(got.rows, qr(got.url));
  await second.close();
  link.close();
  other.close();
});

test('leaves the suction as it found it', async () => {
  const other = await fakeRobot();
  const link = new Miio(other.config);
  const second = await startGame({ robot: link, key: KEY, port: 0 });
  await wait(200);
  assert.equal(other.values['2.3'], 0);
  await second.close();
  assert.equal(other.values['2.3'], 1);
  link.close();
  other.close();
});
