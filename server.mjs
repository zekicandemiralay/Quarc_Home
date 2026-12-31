// The go-between the watch talks to, guarded by a shared token: the bulb (on/off,
// brightness, white and colour) and, if set up, the robot vacuum. Reads config.json
// (Tuya keys + watch token) and private/vacuum.json (Xiaomi login). Reaches both
// through their makers' clouds, so it runs anywhere with internet + the tailnet.
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Light, DeviceOffline } from './light.mjs';
import { Vacuum, LoginExpired } from './vacuum.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const configPath = process.env.HOME_CONFIG || path.join(here, 'config.json');
const config = loadConfig(configPath);
const light = new Light(config.tuya);
const vacuum = loadVacuum(process.env.VACUUM_CONFIG || path.join(here, 'private', 'vacuum.json'));
const PORT = Number(process.env.PORT || config.port || 4100);
// Loopback unless told otherwise: `tailscale serve` on this machine is the way in.
const HOST = process.env.HOST || '127.0.0.1';

// Stops at once on a missing or never-filled-in value. The example token is
// public, so running with it would let anyone on the tailnet drive the bulb.
function loadConfig(file) {
  const c = JSON.parse(fs.readFileSync(file, 'utf8'));
  const required = {
    watchToken: c.watchToken,
    'tuya.base': c.tuya?.base,
    'tuya.id': c.tuya?.id,
    'tuya.secret': c.tuya?.secret,
    'tuya.device': c.tuya?.device,
  };
  for (const [name, v] of Object.entries(required)) {
    if (typeof v !== 'string' || !v || v.startsWith('<') || v === 'a-long-random-string-the-watch-sends') {
      console.error(`${file}: fill in ${name}`);
      process.exit(1);
    }
  }
  return c;
}

// The vacuum is optional: without its file, or with a broken one, the bulb
// still works.
function loadVacuum(file) {
  try {
    const c = JSON.parse(fs.readFileSync(file, 'utf8'));
    const missing = ['region', 'did', 'userId', 'ssecurity', 'serviceToken', 'agent'].filter((k) => !c[k]);
    if (missing.length) throw new Error(`no ${missing.join(', ')}`);
    return new Vacuum(c);
  } catch (err) {
    if (err.code !== 'ENOENT') console.error(`${file}: vacuum left out: ${err.code || err.message}`);
    return null;
  }
}

// Hashed first so both sides have equal length for the constant-time compare.
const digest = (s) => crypto.createHash('sha256').update(s).digest();
const tokenDigest = digest(config.watchToken);

function authorized(req) {
  const m = /^Bearer (\S+)$/.exec(req.headers.authorization || '');
  return !!m && crypto.timingSafeEqual(digest(m[1]), tokenDigest);
}

function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

// Reads a small JSON request body, or {} if there is none / it is not JSON.
function readJson(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 100000) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}

// Each takes one number, and says what to do with it.
const SETTINGS = {
  '/api/home/brightness': { name: 'value', min: 0, max: 100, apply: (n) => light.brightness(n) },
  '/api/home/white': { name: 'temp', min: 0, max: 100, apply: (n) => light.white(n) },
  '/api/home/colour': { name: 'hue', min: 0, max: 360, apply: (n) => light.colour(n) },
  '/api/vacuum/suction': { name: 'value', min: 0, max: 3, whole: true, apply: (n) => vacuum.set('suction', n) },
  '/api/vacuum/water': { name: 'value', min: 1, max: 3, whole: true, apply: (n) => vacuum.set('water', n) },
};
const VACUUM_ACTIONS = new Set(['/api/vacuum/start', '/api/vacuum/stop', '/api/vacuum/dock']);

const server = http.createServer(async (req, res) => {
  try {
    if (!authorized(req)) return send(res, 401, { error: 'unauthorized' });

    const url = new URL(req.url, 'http://x');
    const route = `${req.method} ${url.pathname}`;

    if (url.pathname.startsWith('/api/vacuum/') && !vacuum) return send(res, 501, { error: 'no vacuum set up' });

    if (route === 'GET /api/home/state') return send(res, 200, await light.status());
    if (route === 'GET /api/vacuum/state') return send(res, 200, await vacuum.status());
    if (req.method === 'POST' && VACUUM_ACTIONS.has(url.pathname)) {
      await vacuum.do(url.pathname.split('/').at(-1));
      return send(res, 200, { ok: true });
    }
    if (route === 'POST /api/home/on') { await light.on(); return send(res, 200, { ok: true }); }
    if (route === 'POST /api/home/off') { await light.off(); return send(res, 200, { ok: true }); }
    const setting = req.method === 'POST' && Object.hasOwn(SETTINGS, url.pathname) && SETTINGS[url.pathname];
    if (setting) {
      // The watch sends it in the body; a query ?name= also works.
      const body = await readJson(req);
      const raw = url.searchParams.get(setting.name) ?? body?.[setting.name];
      // Number() reads null and '' as 0, which would dim the bulb to minimum.
      const n = typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : NaN;
      if (!(n >= setting.min && n <= setting.max && (!setting.whole || Number.isInteger(n)))) {
        return send(res, 400, { error: `${setting.name} must be ${setting.min}..${setting.max}` });
      }
      await setting.apply(n);
      return send(res, 200, { ok: true });
    }
    send(res, 404, { error: 'not found' });
  } catch (err) {
    // A problem with the device or reaching its cloud, not the client's fault.
    // The watch tells them apart by the status code.
    const code = err instanceof DeviceOffline ? 503 : err instanceof LoginExpired ? 424 : 502;
    send(res, code, { error: String(err.message || err) });
  }
});

server.listen(PORT, HOST, () => console.log(`quarc-home listening on ${HOST}:${server.address().port}`));
