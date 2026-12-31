// One time, on a computer with a browser: log in to Xiaomi with a QR code and
// save what the service needs to drive the vacuum. Your password is never seen.
//   node vacuum-setup.mjs [file-to-write]
// Then copy the file to the server as private/vacuum.json and run deploy.sh.
// The file holds a login to your Xiaomi account: never commit or share it.
import { exec } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Vacuum, serviceTokenFrom, unwrap } from './vacuum.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = process.argv[2] || (process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, 'QuarcHome', 'vacuum.json')
  : path.join(here, 'private', 'vacuum.json'));
const PORT = 4119;
// The account lives in one of Xiaomi's regions; several may answer the same.
const REGIONS = ['sg', 'de', 'us', 'ru', 'tw', 'in', 'i2', 'cn'];
const letters = (from, n) => Array.from({ length: n }, () => from[crypto.randomInt(from.length)]).join('');
const agent = `${letters('abcdefghijklmnopqrstuvwxyz', 18)}-${letters('ABCDE', 13)} APP/com.xiaomi.mihome APPV/10.5.201`;

// What the page shows.
const shown = { n: 0, url: '', qr: null, until: 0, text: 'Getting a code...', done: false };

const PAGE = `<!doctype html><meta charset=utf-8><title>Xiaomi login for the vacuum</title>
<style>body{font:18px system-ui;text-align:center;background:#181818;color:#eee;margin:24px}
img{width:360px;height:360px;background:#fff;padding:12px;border-radius:12px}a{color:#9cf}</style>
<h2>Scan with the Xiaomi Home app</h2>
<p><img id=q alt="QR code"></p>
<p id=t></p>
<p><a id=a target=_blank rel=noreferrer>Or sign in on Xiaomi's own page</a></p>
<script>
let n=0
async function look(){
  try{
    const s=await (await fetch('/state',{cache:'no-store'})).json()
    if(s.done){q.remove();a.remove();t.textContent=s.text;return}
    if(s.n!==n){n=s.n;q.src='/qr?n='+n;a.href=s.url}
    t.textContent=s.text+(s.left>0?' This code works for '+s.left+' more seconds.':'')
  }catch(e){t.textContent='The script has stopped. Run it again.';return}
  setTimeout(look,1000)
}
look()
</script>
`;

const page = http.createServer((req, res) => {
  const reply = (code, type, body) => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(body);
  };
  // Only the page's own address: another site cannot read the code through a
  // name it points here.
  if (req.headers.host !== `127.0.0.1:${PORT}`) return reply(403, 'text/plain', 'no');
  const route = req.url.split('?')[0];
  if (route === '/') return reply(200, 'text/html; charset=utf-8', PAGE);
  if (route === '/qr' && shown.qr) return reply(200, 'image/png', shown.qr);
  if (route === '/state') {
    const { n, url, text, done, until } = shown;
    return reply(200, 'application/json', JSON.stringify({ n, url, text, done, left: Math.max(0, Math.round((until - Date.now()) / 1000)) }));
  }
  reply(404, 'text/plain', 'not found');
});

// Shows one code after another until one is scanned and confirmed.
async function logIn() {
  const stop = Date.now() + 20 * 60 * 1000;
  while (Date.now() < stop) {
    const query = new URLSearchParams({
      _qrsize: '480', qs: '%3Fsid%3Dxiaomiio%26_json%3Dtrue', callback: 'https://sts.api.io.mi.com/sts',
      _hasLogo: 'false', sid: 'xiaomiio', serviceParam: '', _locale: 'en_GB', _dc: String(Date.now()),
    });
    const headers = { 'User-Agent': agent };
    const start = unwrap(await (await fetch(`https://account.xiaomi.com/longPolling/loginUrl?${query}`, { headers })).text());
    shown.qr = Buffer.from(await (await fetch(start.qr, { headers })).arrayBuffer());
    const until = Date.now() + Number(start.timeout) * 1000;
    Object.assign(shown, { n: shown.n + 1, url: start.loginUrl, until, text: 'Waiting for you.' });
    while (Date.now() < until) {
      let got;
      try {  // one long request: a short one could drop the answer on the way
        const res = await fetch(start.lp, { headers, signal: AbortSignal.timeout(until - Date.now() + 5000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        got = unwrap(await res.text());
      } catch {
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      if (!got.ssecurity) {  // say what came, never the values
        console.log(`Xiaomi answered without a login: code ${got.code}, ${got.desc || got.description}`);
        break;
      }
      Object.assign(shown, { until: 0, text: 'Logged in. Reading your devices...' });
      const serviceToken = await serviceTokenFrom(got.location, agent);
      if (!serviceToken) throw new Error('Xiaomi gave no service token');
      return { userId: got.userId, ssecurity: got.ssecurity, serviceToken, passToken: got.passToken, agent };
    }
  }
  throw new Error('nobody logged in within 20 minutes');
}

// The first region that knows a vacuum that is online.
async function findVacuum(login) {
  for (const region of REGIONS) {
    let devices = [];
    try { devices = await new Vacuum({ ...login, region }).devices(); } catch { continue; }
    const found = devices.filter((d) => d.model?.includes('.vacuum.') && d.isOnline);
    if (!found.length) continue;
    if (found.length > 1) console.log(`Several vacuums online; taking the first of: ${found.map((d) => d.name).join(', ')}`);
    const [d] = found;
    console.log(`Found: ${d.name} (${d.model}), region ${region}`);
    return { region, did: d.did, model: d.model };
  }
  throw new Error('no vacuum that is online on this account: is it in the Xiaomi Home app?');
}

page.on('error', (err) => { console.error(`Cannot open the page: ${err.message}`); process.exit(1); });
page.listen(PORT, '127.0.0.1', async () => {
  const address = `http://127.0.0.1:${PORT}/`;
  console.log(`Scan the code at ${address} with the Xiaomi Home app.`);
  const opener = process.platform === 'win32' ? 'start ""' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  exec(`${opener} ${address}`, () => {});
  try {
    const login = await logIn();
    const vacuum = await findVacuum(login);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(`${out}.tmp`, JSON.stringify({ ...vacuum, ...login }, null, 2), { mode: 0o600 });
    fs.renameSync(`${out}.tmp`, out);
    console.log(`Saved ${out}`);
    Object.assign(shown, { done: true, text: 'Done. You can close this page.' });
  } catch (err) {
    console.error(err.message);
    Object.assign(shown, { done: true, text: err.message });
    process.exitCode = 1;
  }
  setTimeout(() => process.exit(), 3000);
});
