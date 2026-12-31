// What the server's tests share: the app's server against a pretend robot that
// speaks the real protocol, in a pretend flat, with a pretend account.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach } from 'node:test';
import { fakeRobot } from './fake-robot.mjs';
import { startGame } from './game.mjs';
import { Miio } from './miio.mjs';

export const KEY = 'test-key';
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rover-test-'));
export let fake, robot, game, rover, base;

export async function call(route, body, key = KEY) {
  const res = await fetch(`${base}/api/${route}`, {
    method: body ? 'POST' : 'GET', headers: { 'x-key': key }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
export const ok = async (route, body) => {
  const got = await call(route, body);
  assert.equal(got.status, 200, `${route}: ${got.body.error}`);
  return got.body;
};

// Follows a run that was just asked for until its record is written.
export async function follow() {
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
