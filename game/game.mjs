// The app's server: the page, and the routes behind it. It runs on a computer on
// the home network and listens to that network only.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Atlas, FURNITURE, ROOM_TYPES, today } from './atlas.mjs';
import { qr } from './qr.mjs';
import { Rover } from './robot.mjs';
import { LANGUAGES, saidBy, Told } from './web/words.js';

const WEB = new URL('./web/', import.meta.url);
const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', png: 'image/png', woff2: 'font/woff2' };

// The files of the page, and nothing else, can be asked for.
function files(dir = WEB, at = '/') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory()
    ? files(new URL(`${e.name}/`, dir), `${at}${e.name}/`)
    : [[`${at}${e.name}`, new URL(e.name, dir)]]));
}

// phone: this computer's address on the home network, or what finds it, to offer
// as a QR code.
// allow: says whether a caller's address may talk to the app at all.
export async function startGame({
  robot, did = 'vacuum', port = 4120, host = '127.0.0.1', phone = null, allow = () => true, awake, refind,
  key, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rover-')), cloud = null, log = () => {}, settle, scoutLimit, onQuit,
}) {
  const atlas = new Atlas(dir);
  const rover = new Rover({ miio: robot, did, cloud, atlas, dir, log, settle, awake, refind, scoutLimit });
  const assets = new Map(files());
  // Asked anew each time: the router may give this computer another address too.
  const phoneUrl = () => {
    const at = typeof phone === 'function' ? phone() : phone;
    return at ? `http://${at}:${server.address().port}/?key=${key}` : null;
  };

  const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
  const scanFrom = (body) => {
    if (body.from === 'run') return rover.runScan(body.run);
    if (rover.live.scan) return rover.live.scan;
    throw new Told('there is no map from the robot yet');
  };

  async function api(method, parts, url, body) {
    const [what, id, sub] = parts;
    const get = method === 'GET';
    if (what === 'state' && get) {
      return { ...rover.view(Number(url.searchParams.get('live'))), atlasRev: atlas.revision, active: atlas.active, phone: Boolean(phone) };
    }
    if (what === 'maps') {
      if (get && !id) return { active: atlas.active, maps: atlas.list(), types: ROOM_TYPES, furniture: FURNITURE };
      if (get && sub === 'versions') return { versions: atlas.versions(id) };
      if (get) return atlas.get(id);
      if (!id) {
        if (body.import) return atlas.import(body.import);
        return atlas.create(scanFrom(body), { name: body.name, source: body.from === 'run' ? 'run' : 'recording' });
      }
      if (body.op === 'activate') { atlas.active = id; return { ok: true }; }
      if (body.op === 'remove') { atlas.remove(id); return { ok: true }; }
      if (body.op === 'duplicate') return atlas.duplicate(id);
      if (body.op === 'undo') return atlas.undo(id);
      if (body.op === 'restore') return atlas.restore(id, body.stamp);
      if (body.op === 'update') return atlas.edit(id, 'update', { scan: scanFrom(body) });
      return atlas.edit(id, body.op, body);
    }
    if (what === 'info' && get) return rover.details();
    if (what === 'history' && get) {
      let account = [];
      let problem = null;
      if (cloud) {
        try { account = (await cloud.runs(15)).map(({ log: _, ...r }) => r); } catch (err) { problem = saidBy(err); }
      }
      return { runs: rover.history(), account, problem };
    }
    if (what === 'history') {  // a run from the account becomes a map
      if (!cloud) throw new Told('no account connected');
      const run = (await cloud.runs(15)).find((r) => r.start === body.start);
      const scan = run && await cloud.runMap(run);
      if (!scan) throw new Told('that run has no map that can be read');
      return atlas.create(scan, { name: body.name || `Run of ${today(new Date(run.start))}`, source: 'account' });
    }
    if (what === 'schedules') {
      if (!get) rover.saveSchedules(body.schedules);
      return { schedules: rover.schedules };
    }
    if (what === 'phone' && get && phone) {
      const link = phoneUrl();
      if (!link) throw new Told('this computer has no address on the home network now');
      return { url: link, rows: qr(link) };
    }
    if (get) return null;

    if (what === 'stick') { rover.push(body.drive, body.turn, body.who, body.n); return { ok: true }; }
    if (what === 'set' && Object.hasOwn(LANGUAGES, body.language ?? '')) { rover.keepPrefs({ language: body.language }); return { ok: true }; }
    if (what === 'set') { await rover.drivingAs(body); return { ok: true }; }
    if (what === 'task') { log(`task ${body.what}`); await rover.task(body.what, body); setTimeout(() => rover.look().catch(() => {}), 500).unref(); return { ok: true }; }
    if (what === 'setting') { await rover.setting(body.name, body.value); return rover.details(); }
    if (what === 'reset') { await rover.reset(body.part); return rover.details(); }
    if (what === 'preflight') { await rover.fixPreflight(); return rover.details(); }
    if (what === 'robotmap') {
      if (body.what === 'zones') await rover.sendZones(atlas.get(body.map));
      else if (body.what === 'delete') await rover.deleteRobotMap();
      else if (body.what === 'status') {
        if (!cloud) return { saved: null };
        await rover.lookSeldom();
        const maps = await cloud.savedMaps(rover.info.mapList);
        return { saved: maps.length > 0 };
      } else return null;
      return { ok: true };
    }
    if (what === 'quit' && onQuit) { setTimeout(onQuit, 100); return { ok: true }; }
    return null;
  }

  const server = http.createServer(async (req, res) => {
    const reply = (code, body, type = 'application/json') => {
      res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    if (!allow(req.socket.remoteAddress)) return reply(403, { error: 'only from the home network' });
    const url = new URL(req.url, 'http://home');
    if (req.method === 'GET' && url.pathname === '/manifest.webmanifest') {
      // Carries the key, so that the icon on a phone's home screen opens the app.
      const given = url.searchParams.get('key') || '';
      return reply(200, JSON.stringify({
        name: 'Quarc Rover', short_name: 'Rover', display: 'standalone', background_color: '#ffd21f', theme_color: '#e8e9e4',
        start_url: `/?key=${encodeURIComponent(given)}`,
        icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }],
      }), 'application/manifest+json');
    }
    if (req.method === 'GET' && !url.pathname.startsWith('/api/')) {
      const file = assets.get(url.pathname === '/' ? '/index.html' : url.pathname);
      if (!file) return reply(404, { error: 'not found' });
      return reply(200, fs.readFileSync(file), TYPES[file.pathname.split('.').pop()] ?? 'application/octet-stream');
    }
    // Without the key, neither another device nor another web page may drive.
    if (!crypto.timingSafeEqual(digest(req.headers['x-key']), digest(key))) return reply(401, { error: 'wrong key' });
    try {
      const chunks = [];
      let size = 0;
      const most = url.pathname === '/api/maps' ? 12e6 : 1e5;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > most) return reply(413, { error: 'too long' });
        chunks.push(chunk);
      }
      const body = size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
      const answer = await api(req.method, url.pathname.split('/').slice(2), url, body);
      return answer ? reply(200, answer) : reply(404, { error: 'not found' });
    } catch (err) {
      return reply(400, { error: err.message, said: saidBy(err) });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  await rover.start();

  return {
    port: server.address().port,
    phoneUrl: phoneUrl(),
    rover,
    atlas,
    async close() {
      server.close();
      server.closeAllConnections();
      await rover.close();
    },
  };
}
