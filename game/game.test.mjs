// Driving, settings, schedules, phones: the app's server against a pretend robot.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fakeRobot } from './fake-robot.mjs';
import { startGame } from './game.mjs';
import { Miio } from './miio.mjs';
import { qr } from './qr.mjs';
import { KEY, call, fake, ok, rover, base, follow, temp, wait } from './testing.mjs';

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
  await ok('setting', { name: 'volume', value: 0 });
  assert.match((await call('task', { what: 'locate' })).body.error, /muted/);
  await ok('setting', { name: 'volume', value: 60 });
  assert.deepEqual(fake.actions, [[2, 1], [2, 2], [2, 1], [7, 1], [4, 2]]);
  assert.equal((await call('task', { what: 'explode' })).status, 400);
  assert.equal((await call('setting', { name: 'constructor', value: 1 })).status, 400);
  await wait(500);
  for (let i = 0; i < 3; i++) await rover.look();
  await rover.finishing;
});

test('goes on home when it was paused on the way there', async () => {
  Object.assign(fake.values, { '2.1': 3, '4.7': 11 });
  await rover.look();
  await ok('task', { what: 'resume' });
  assert.deepEqual(fake.actions, [[3, 1]]);
  await wait(1700);
  for (let i = 0; i < 4; i++) await rover.look();
  await rover.finishing;
});

test('keeps the language last chosen, and tells errors so that a page can translate them', async () => {
  await ok('set', { language: 'en' });
  await ok('set', { language: 'constructor' });
  assert.equal(JSON.parse(fs.readFileSync(path.join(rover.dir, 'prefs.json'), 'utf8')).language, 'en');
  const { body } = await call('task', { what: 'explode' });
  assert.deepEqual([body.error, body.said[0]], ['unknown task', 'unknown task']);
});

test('does not go on for a message that comes late', async () => {
  await ok('stick', { drive: 1, turn: 0, who: 'phone', n: 5 });
  await wait(100);
  await ok('stick', { drive: 0, turn: 0, who: 'phone', n: 7 });
  await ok('stick', { drive: 1, turn: 0, who: 'phone', n: 6 });  // overtaken by the stop
  await wait(900);
  assert.equal(fake.steers.filter(([v]) => v).length, 1);
});

test('keeps quiet hours in the time of the home, summer and winter', async () => {
  fake.values['8.1'] = 'Asia/Shanghai';
  await rover.lookSeldom();
  await ok('setting', { name: 'dndStart', value: '22:00' });
  const info = await ok('setting', { name: 'dndEnd', value: '08:00' });
  assert.deepEqual([info.dndStart, info.dndEnd], ['22:00', '08:00']);
  const hour = (t) => Number(t.slice(0, 2));
  assert.equal((hour(fake.values['5.2']) - 22 + 48) % 24, ((info.zoneShift / 60) + 48) % 24);
  // The clocks change (here: the robot's does), and it is told again.
  fake.values['8.1'] = 'Asia/Tokyo';
  const before = fake.values['5.2'];
  await rover.lookSeldom();
  assert.equal(hour(fake.values['5.2']), (hour(before) + 1) % 24);
  assert.equal((await ok('info')).dndStart, '22:00');
  // Changed in another app: that counts.
  Object.assign(fake.values, { '5.2': '10:00', '5.3': '12:00' });
  await rover.lookSeldom();
  assert.equal(fake.values['5.2'], '10:00');
  assert.equal((await call('setting', { name: 'dndStart', value: 'late' })).status, 400);
});

test('moves the factory\'s quiet hours to the night here, once', async () => {
  const other = await fakeRobot();
  const link = new Miio(other.config);
  const dir = temp();
  Object.assign(other.values, { '5.2': '22:00', '5.3': '08:00', '8.1': 'Etc/GMT-14' });  // 14 h ahead of Greenwich: not where the tests run
  const start = async () => { const g = await startGame({ robot: link, key: KEY, port: 0, dir }); await g.rover.lookSeldom(); return g; };
  const first = await start();
  assert.notEqual(other.values['5.2'], '22:00');
  assert.deepEqual([first.rover.localTime(other.values['5.2']), first.rover.localTime(other.values['5.3'])], ['22:00', '08:00']);
  assert.match(first.rover.notices.at(-1).text, /now 22:00 to 08:00 here/);
  await first.close();
  // Set like that by somebody afterwards: that was meant.
  Object.assign(other.values, { '5.2': '22:00', '5.3': '08:00' });
  const second = await start();
  await second.rover.lookSeldom();
  assert.equal(other.values['5.2'], '22:00');
  await second.close();
  link.close();
  other.close();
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

test('starts a clean a little late, but not one from long ago', async () => {
  const at = (h, m, day = 14) => new Date(2030, 0, day, h, m);  // a Monday
  await ok('schedules', { schedules: [{ time: '09:30', days: [1], rooms: [] }] });
  await rover.tick(at(9, 20));
  await rover.tick(at(9, 36));
  assert.deepEqual(fake.actions, [[2, 1]]);
  await follow();
  // The computer slept over it.
  await rover.tick(at(8, 0, 21));
  await rover.tick(at(11, 0, 21));
  await rover.tick(at(11, 1, 21));
  assert.equal(fake.actions.length, 1);
  assert.match((await ok('state')).notices.at(-1).text, /planned for 09:30 was missed/);
  await ok('schedules', { schedules: [] });
});

test('looks for the robot at a new address when it has been silent for long', async () => {
  const other = await fakeRobot();
  const link = new Miio(other.config);
  let asked = 0;
  const second = await startGame({ robot: link, key: KEY, port: 0, refind: () => { asked++; link.moveTo(other.config); } });
  link.moveTo({ ...other.config, port: 9 });
  second.rover.fail(new Error('silent'));
  await second.rover.lookAround();
  assert.equal(asked, 0, 'not at once');
  second.rover.heardAt = Date.now() - 61000;
  second.rover.fail(new Error('silent'));
  await second.rover.lookAround();
  await second.rover.lookAround();
  assert.equal(asked, 1, 'and not again and again');
  await second.rover.look();
  assert.equal(second.rover.state.error, null);
  await second.close();
  link.close();
  other.close();
});

test('says so when the robot is out of reach, and recovers', async () => {
  fake.silent = true;
  await wait(5000);  // not at the first lost message, which means nothing; after about 7.5 s
  for (let i = 0; i < 30 && !(await ok('state')).error; i++) await wait(250);
  assert.match((await ok('state')).error ?? '', /does not answer/);
  fake.silent = false;
  await wait(4000);
  assert.equal((await ok('state')).error, null);
});

test('offers a phone the address only when started for one, and only to the home', async () => {
  assert.equal((await ok('state')).phone, false);
  assert.equal((await call('phone')).status, 404);
  const other = await fakeRobot();
  const link = new Miio(other.config);
  let allowed = true, at = '192.168.0.5';
  const second = await startGame({ robot: link, key: KEY, port: 0, phone: () => at, allow: () => allowed });
  const ask = (key) => fetch(`http://127.0.0.1:${second.port}/api/phone`, { headers: { 'x-key': key } });
  assert.equal((await ask('wrong')).status, 401);
  const got = await (await ask(KEY)).json();
  assert.equal(got.url, `http://192.168.0.5:${second.port}/?key=${KEY}`);
  assert.deepEqual(got.rows, qr(got.url));
  at = null;  // no network just now
  assert.equal((await ask(KEY)).status, 400);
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

test('sends it home at 10 % of battery, once, and not while it is being driven', async () => {
  const other = await fakeRobot();
  const link = new Miio(other.config);
  const second = await startGame({ robot: link, key: KEY, port: 0, dir: temp() });
  const r = second.rover;
  r.stops.forEach((stop) => stop());  // looks only when told to
  await wait(300);
  other.actions = [];
  const homes = () => other.actions.filter(([siid, aiid]) => siid === 3 && aiid === 1).length;
  const out = (battery) => Object.assign(other.values, { '2.1': 2, '3.1': battery, '3.2': 0 });
  out(11);
  await r.look();
  assert.equal(homes(), 0, 'not yet');
  out(10);
  r.stick.at = Date.now();
  await r.look();
  assert.equal(homes(), 0, 'somebody is driving it');
  r.stick.at = 0;
  await r.look();
  assert.equal(homes(), 1);
  assert.ok(r.notices.some((n) => JSON.stringify(n).includes('Battery at 10%')), 'and says so');
  out(9);
  await r.look();
  assert.equal(homes(), 1, 'said once: whoever stops it then may have it');
  Object.assign(other.values, { '2.1': 6, '3.2': 1 });
  await r.look();
  out(8);
  await r.look();
  assert.equal(homes(), 2, 'again after it was on its dock');
  await second.close();
  link.close();
  other.close();
});
