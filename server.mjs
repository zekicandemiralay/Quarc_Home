// The go-between the watch talks to: simple on/off/brightness, guarded by a
// shared token. Reads config.json (Tuya keys + watch token). Reaches the bulb
// through Tuya's cloud, so it runs anywhere with internet + the tailnet.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Light } from './light.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const configPath = process.env.HOME_CONFIG || path.join(here, 'config.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const light = new Light(config.tuya);
const PORT = config.port || 4100;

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

const server = http.createServer(async (req, res) => {
  try {
    const auth = /^Bearer (\S+)$/.exec(req.headers.authorization || '');
    if (!auth || auth[1] !== config.watchToken) return send(res, 401, { error: 'unauthorized' });

    const url = new URL(req.url, 'http://x');
    const route = `${req.method} ${url.pathname}`;

    if (route === 'GET /api/home/state') return send(res, 200, await light.status());
    if (route === 'POST /api/home/on') { await light.on(); return send(res, 200, { ok: true }); }
    if (route === 'POST /api/home/off') { await light.off(); return send(res, 200, { ok: true }); }
    if (route === 'POST /api/home/brightness') {
      // The watch sends { value } in the body; a query ?value= also works.
      const body = await readJson(req);
      const pct = Number(url.searchParams.get('value') ?? body.value);
      if (!(pct >= 0 && pct <= 100)) return send(res, 400, { error: 'value must be 0..100' });
      await light.brightness(pct);
      return send(res, 200, { ok: true });
    }
    send(res, 404, { error: 'not found' });
  } catch (err) {
    // A problem reaching Tuya, not the client's fault.
    send(res, 502, { error: String(err.message || err) });
  }
});

server.listen(PORT, () => console.log(`quarc-home listening on :${PORT}`));
