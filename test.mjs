// Runs the real server against a stand-in for Tuya's cloud: no keys, no bulb.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Light } from './light.mjs';

const serverFile = fileURLToPath(new URL('./server.mjs', import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarc-home-'));
const TOKEN = 'test-token';

let tuya, child, base;
let sent = [];          // command lists the fake cloud received
let tokenCalls = 0;
let staleOnce = false;  // next device call answers "token expired"
let offline = false;    // commands answer "device is offline"
const WHITE = [{ code: 'switch_led', value: true }, { code: 'bright_value_v2', value: 505 }];
let bulb = WHITE;       // what the status call reports

function fakeTuya(req, res) {
  let data = '';
  req.on('data', (c) => { data += c; });
  req.on('end', () => {
    const reply = (obj) => res.end(JSON.stringify(obj));
    if (req.url.startsWith('/v1.0/token')) {
      tokenCalls += 1;
      return reply({ success: true, result: { access_token: `t${tokenCalls}`, expire_time: 7200 } });
    }
    if (staleOnce) {
      staleOnce = false;
      return reply({ success: false, code: 1010, msg: 'token invalid' });
    }
    if (req.url.endsWith('/status')) {
      return reply({ success: true, result: bulb });
    }
    if (offline) return reply({ success: false, code: 2001, msg: 'device is offline' });
    sent.push(JSON.parse(data).commands);
    reply({ success: true, result: true });
  });
}

// Starts server.mjs with the given config; settles when it listens or exits.
function start(config) {
  const file = path.join(dir, `config-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(file, JSON.stringify(config));
  const proc = spawn(process.execPath, [serverFile], { env: { ...process.env, HOME_CONFIG: file, PORT: '0', HOST: '' } });
  return new Promise((resolve) => {
    let out = '';
    const onData = (c) => {
      out += c;
      const m = /listening on (\S+):(\d+)/.exec(out);
      if (m) resolve({ proc, host: m[1], port: Number(m[2]), out });
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('exit', (code) => resolve({ proc, code, out }));
  });
}

async function call(method, route, { token = TOKEN, body } = {}) {
  const res = await fetch(base + route, {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body,
  });
  return { status: res.status, body: await res.json() };
}

before(async () => {
  tuya = http.createServer(fakeTuya);
  await new Promise((r) => tuya.listen(0, '127.0.0.1', r));
  const started = await start({
    watchToken: TOKEN,
    tuya: { base: `http://127.0.0.1:${tuya.address().port}`, id: 'id', secret: 'secret', device: 'dev' },
  });
  child = started.proc;
  assert.equal(started.host, '127.0.0.1', 'must listen on loopback by default');
  base = `http://127.0.0.1:${started.port}`;
});

after(() => {
  child?.kill();
  tuya?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => { sent = []; offline = false; bulb = WHITE; });

// A Light of its own, so that nothing it remembers leaks between tests.
const freshLight = () => new Light({ base: `http://127.0.0.1:${tuya.address().port}`, id: 'id', secret: 'secret', device: 'dev' });
const lastValues = () => Object.fromEntries(sent.at(-1).map((c) => [c.code, c.value]));

test('refuses a missing or wrong token', async () => {
  assert.equal((await call('GET', '/api/home/state', { token: null })).status, 401);
  assert.equal((await call('POST', '/api/home/off', { token: 'wrong' })).status, 401);
  assert.equal(sent.length, 0);
});

test('reports the bulb state as on/off and 0..100', async () => {
  assert.deepEqual((await call('GET', '/api/home/state')).body,
    { on: true, brightness: 50, mode: 'white', temp: null, hue: null });
});

test('turns the bulb on and off', async () => {
  await call('POST', '/api/home/on');
  await call('POST', '/api/home/off');
  assert.deepEqual(sent, [[{ code: 'switch_led', value: true }], [{ code: 'switch_led', value: false }]]);
});

test('sets brightness from the body or the query', async () => {
  await call('POST', '/api/home/brightness', { body: '{"value":100}' });
  await call('POST', '/api/home/brightness?value=0');
  assert.deepEqual(sent.map((c) => c[1].value), [1000, 10]);
});

test('rejects a bad brightness without touching the bulb', async () => {
  for (const body of ['', 'null', '{}', '{"value":null}', '{"value":""}', '{"value":101}', '{"value":"half"}']) {
    assert.equal((await call('POST', '/api/home/brightness', { body })).status, 400, `body ${body}`);
  }
  assert.equal(sent.length, 0);
});

test('reports and dims a colour by the colour\'s own brightness', async () => {
  // As set from the Smart app; the cloud reports the colour as JSON text.
  bulb = [...WHITE, { code: 'work_mode', value: 'colour' },
    { code: 'colour_data_v2', value: '{"h":240,"s":1000,"v":1000}' }];
  const light = freshLight();
  assert.deepEqual(await light.status(), { on: true, brightness: 100, mode: 'colour', temp: null, hue: 240 });
  await light.brightness(0);
  assert.deepEqual(lastValues(), { switch_led: true, colour_data_v2: { h: 240, s: 1000, v: 10 } });
});

test('keeps the brightness when changing between white and colour', async () => {
  const light = freshLight();
  await light.colour(120);
  assert.deepEqual(lastValues(), { switch_led: true, work_mode: 'colour', colour_data_v2: { h: 120, s: 1000, v: 505 } });
  await light.white(100);
  assert.deepEqual(lastValues(), { switch_led: true, work_mode: 'white', temp_value_v2: 1000, bright_value_v2: 505 });
});

test('dims the colour just chosen even if the cloud still says white', async () => {
  bulb = [...WHITE, { code: 'work_mode', value: 'white' }];
  const light = freshLight();
  await light.colour(0);
  await light.brightness(100);  // the status has not caught up
  assert.deepEqual(lastValues(), { switch_led: true, colour_data_v2: { h: 0, s: 1000, v: 1000 } });
});

test('takes white and colour from the watch, within range', async () => {
  assert.equal((await call('POST', '/api/home/white', { body: '{"temp":0}' })).status, 200);
  assert.equal((await call('POST', '/api/home/colour', { body: '{"hue":275}' })).status, 200);
  assert.equal(sent.length, 2);
  for (const [route, body] of [['white', '{"temp":101}'], ['colour', '{"hue":361}'], ['colour', '{}']]) {
    assert.equal((await call('POST', `/api/home/${route}`, { body })).status, 400, `${route} ${body}`);
  }
  assert.equal(sent.length, 2);
});

test('says when the bulb is offline', async () => {
  offline = true;
  assert.deepEqual(await call('POST', '/api/home/on'), { status: 503, body: { error: 'bulb offline' } });
});

test('fetches a new Tuya token when the old one is stale', async () => {
  await call('GET', '/api/home/state');
  const calls = tokenCalls;
  staleOnce = true;
  assert.equal((await call('GET', '/api/home/state')).status, 200);
  assert.equal(tokenCalls, calls + 1);
});

test('will not start on the unfilled example config', async () => {
  const example = JSON.parse(fs.readFileSync(new URL('./config.example.json', import.meta.url), 'utf8'));
  const { proc, code, out } = await start(example);
  proc.kill();
  assert.equal(code, 1);
  assert.match(out, /fill in watchToken/);
});
