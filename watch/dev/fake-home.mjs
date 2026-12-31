// Quarc Home for the simulator, with a pretend bulb and vacuum: runs the real
// server.mjs against stand-ins for Tuya's and Xiaomi's clouds, on
// 127.0.0.1:4100. No keys, no devices.
//   node watch/dev/fake-home.mjs
//   DELAY=2000   make the cloud slow (ms)
//   OFFLINE=1    the bulb is unplugged
// Type "offline" or "online" while it runs to unplug and replug both.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeXiaomi } from '../../fake-xiaomi.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const secrets = fs.readFileSync(path.join(here, '..', 'source', 'Secrets.mc'), 'utf8');
const token = /const\s+TOKEN\s*=\s*"([^"]*)"/.exec(secrets)[1];

const delay = Number(process.env.DELAY || 300);
let offline = !!process.env.OFFLINE;
const bulb = {
  switch_led: true,
  work_mode: 'white',
  bright_value_v2: 1000,
  temp_value_v2: 500,
  colour_data_v2: JSON.stringify({ h: 0, s: 1000, v: 1000 }),
};
const stamp = () => new Date().toISOString().slice(11, 23);
const xiaomi = await fakeXiaomi({ delay, log: (line) => console.log(stamp(), line) });
xiaomi.offline = offline;

const cloud = http.createServer((req, res) => {
  let data = '';
  req.on('data', (c) => { data += c; });
  req.on('end', () => setTimeout(() => {
    const reply = (obj) => res.end(JSON.stringify(obj));
    if (req.url.startsWith('/v1.0/token')) {
      return reply({ success: true, result: { access_token: 't', expire_time: 7200 } });
    }
    if (req.url.endsWith('/status')) {
      return reply({ success: true, result: Object.entries(bulb).map(([code, value]) => ({ code, value })) });
    }
    if (offline) return reply({ success: false, code: 2001, msg: 'device is offline' });
    const { commands } = JSON.parse(data);
    for (const { code, value } of commands) {
      bulb[code] = typeof value === 'object' ? JSON.stringify(value) : value;
    }
    console.log(stamp(), 'bulb <-', commands.map((c) => `${c.code}=${JSON.stringify(c.value)}`).join(' '));
    reply({ success: true, result: true });
  }, delay));
});

cloud.listen(0, '127.0.0.1', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fake-home-')), 'config.json');
  fs.writeFileSync(file, JSON.stringify({
    watchToken: token,
    tuya: { base: `http://127.0.0.1:${cloud.address().port}`, id: 'id', secret: 'secret', device: 'dev' },
  }));
  const vacuumFile = path.join(path.dirname(file), 'vacuum.json');
  fs.writeFileSync(vacuumFile, JSON.stringify(xiaomi.config));
  const server = spawn(process.execPath, [path.join(here, '..', '..', 'server.mjs')], {
    env: { ...process.env, HOME_CONFIG: file, VACUUM_CONFIG: vacuumFile, PORT: '4100', HOST: '127.0.0.1' },
    stdio: 'inherit',
  });
  server.on('exit', (code, signal) => {
    console.log(stamp(), `server stopped (${signal ?? `exit ${code}`})`);
    process.exit(code ?? 1);
  });
  process.on('exit', () => {
    server.kill();
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
  console.log(`pretend bulb ready (cloud delay ${delay} ms${offline ? ', unplugged' : ''})`);
});

process.stdin.on('data', (d) => {
  const word = String(d).trim();
  if (word === 'offline' || word === 'online') {
    offline = word === 'offline';
    xiaomi.offline = offline;
    console.log(stamp(), `bulb and vacuum are ${word}`);
  }
});
