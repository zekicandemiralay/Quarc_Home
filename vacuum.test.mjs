// The real server's vacuum side against a stand-in for Xiaomi's cloud.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fakeXiaomi } from './fake-xiaomi.mjs';
import { LoginExpired, rc4, Vacuum } from './vacuum.mjs';

const serverFile = fileURLToPath(new URL('./server.mjs', import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarc-vacuum-'));
const TOKEN = 'test-token';
const children = [];
let cloud, base;

// The server with a dummy bulb, and `vacuum` (if any) as its vacuum file.
function start(vacuum) {
  const config = path.join(dir, 'config.json');
  fs.writeFileSync(config, JSON.stringify({ watchToken: TOKEN, tuya: { base: 'http://127.0.0.1:9', id: 'id', secret: 's', device: 'd' } }));
  const file = path.join(dir, `vacuum-${children.length}.json`);
  if (vacuum !== undefined) fs.writeFileSync(file, typeof vacuum === 'string' ? vacuum : JSON.stringify(vacuum));
  const proc = spawn(process.execPath, [serverFile], {
    env: { ...process.env, HOME_CONFIG: config, VACUUM_CONFIG: file, PORT: '0', HOST: '' },
  });
  children.push(proc);
  return new Promise((resolve, reject) => {
    let out = '';
    const onData = (c) => {
      out += c;
      const m = /listening on \S+:(\d+)/.exec(out);
      if (m) resolve({ base: `http://127.0.0.1:${m[1]}`, out: () => out });
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('exit', () => reject(new Error(out)));
  });
}

async function call(method, route, { body, to = base, token = TOKEN } = {}) {
  const res = await fetch(to + route, { method, body, headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, body: await res.json() };
}

before(async () => {
  cloud = await fakeXiaomi();
  ({ base } = await start(cloud.config));
});

after(() => {
  for (const c of children) c.kill();
  cloud.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => { cloud.offline = false; cloud.expired = false; cloud.actions = []; });

test('encrypts as RC4 with the first 1024 bytes dropped', () => {
  // The key stream of key "Key" at offset 1024, computed independently below.
  const s = [...Array(256).keys()];
  const key = Buffer.from('Key');
  for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + key[i % 3]) % 256; [s[i], s[j]] = [s[j], s[i]]; }
  const stream = [];
  for (let n = 0, i = 0, j = 0; n < 1032; n++) {
    i = (i + 1) % 256; j = (j + s[i]) % 256; [s[i], s[j]] = [s[j], s[i]];
    stream.push(s[(s[i] + s[j]) % 256]);
  }
  assert.deepEqual([...rc4(key, Buffer.alloc(8))], stream.slice(1024));
  assert.equal(rc4(key, rc4(key, Buffer.from('hello'))).toString(), 'hello');
});

test('reports the vacuum state', async () => {
  cloud.values['2.1'] = 6;
  assert.deepEqual(await call('GET', '/api/vacuum/state'), { status: 200, body: {
    state: 'charging', battery: 100, fault: 0, suction: 1, water: 2, waterBox: false, brushes: [38, 8], filter: 79,
  } });
});

test('starts, stops and sends it to the dock', async () => {
  for (const what of ['start', 'stop', 'dock']) {
    assert.equal((await call('POST', `/api/vacuum/${what}`)).status, 200, what);
  }
  assert.deepEqual(cloud.actions, [[2, 1], [2, 2], [3, 1]]);
});

test('sets suction and water, within range only', async () => {
  assert.equal((await call('POST', '/api/vacuum/suction', { body: '{"value":3}' })).status, 200);
  assert.equal((await call('POST', '/api/vacuum/water', { body: '{"value":1}' })).status, 200);
  assert.deepEqual([cloud.values['2.3'], cloud.values['4.5']], [3, 1]);
  for (const [name, body] of [['suction', '{"value":4}'], ['suction', '{"value":1.5}'], ['suction', '{}'],
    ['water', '{"value":0}'], ['water', '{"value":""}']]) {
    assert.equal((await call('POST', `/api/vacuum/${name}`, { body })).status, 400, `${name} ${body}`);
  }
  assert.deepEqual([cloud.values['2.3'], cloud.values['4.5']], [3, 1]);
});

test('needs the watch token', async () => {
  assert.equal((await call('POST', '/api/vacuum/start', { token: 'wrong' })).status, 401);
  assert.equal(cloud.actions.length, 0);
});

test('says when the vacuum is offline', async () => {
  cloud.offline = true;
  assert.deepEqual(await call('POST', '/api/vacuum/start'), { status: 503, body: { error: 'vacuum offline' } });
});

test('renews an expired login once, even for requests that find out together', async () => {
  cloud.expired = true;
  const renewals = cloud.renewals;
  const answers = await Promise.all([1, 2, 3].map(() => call('GET', '/api/vacuum/state')));
  assert.deepEqual(answers.map((a) => a.status), [200, 200, 200]);
  assert.equal(cloud.renewals, renewals + 1);
});

test('says when the login cannot be renewed', async () => {
  const stale = new Vacuum({ ...cloud.config, serviceToken: 'old', passToken: undefined });
  await assert.rejects(stale.status(), LoginExpired);
  const other = await start({ ...cloud.config, serviceToken: 'old', passToken: 'wrong' });
  assert.equal((await call('GET', '/api/vacuum/state', { to: other.base })).status, 424);
});

test('leaves the vacuum out without its file, or with a broken one', async () => {
  for (const vacuum of [undefined, '{ not json', '{}']) {
    const other = await start(vacuum);
    assert.equal((await call('GET', '/api/vacuum/state', { to: other.base })).status, 501, String(vacuum));
    assert.equal((await call('POST', '/api/vacuum/start', { to: other.base })).status, 501);
    // Only a file that is there and wrong is worth a word in the log.
    assert.equal(/vacuum left out/.test(other.out()), vacuum !== undefined, other.out());
  }
  assert.equal(cloud.actions.length, 0);
});
