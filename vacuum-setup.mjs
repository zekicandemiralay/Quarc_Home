// One time, on a computer with a browser: log in to Xiaomi with a QR code and
// save what the service needs to drive the vacuum. Your password is never seen.
//   node vacuum-setup.mjs [file-to-write]
// Quarc Rover runs this by itself when it has to. For the watch's service, copy
// the file to the server as private/vacuum.json and run deploy.sh.
// The file holds a login to your Xiaomi account: never commit or share it.
import { exec } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cap, saidBy, speak, t, Told } from './game/web/words.js';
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

// What the page shows. Who reads it has not chosen a language yet: it has both.
const shown = { n: 0, url: '', qr: null, until: 0, said: ['Getting a code…'], done: false };
const both = (...words) => ['tr', 'en'].map((language) => { speak(language); return t(...words); });
const twice = (...words) => both(...words).map((text, i) => (i ? `<small>${text}</small>` : text)).join('');
const FONTS = { '/latin': 'sofia-latin.woff2', '/latin-ext': 'sofia-latin-ext.woff2' };

const PAGE = `<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Quarc Rover</title>
<style>
@font-face { font-family: Sofia; src: url(/latin); font-weight: 1 1000 }
@font-face { font-family: Sofia; src: url(/latin-ext); font-weight: 1 1000; unicode-range: U+0100-02BA }
* { box-sizing: border-box; margin: 0 }
body { min-height: 100vh; display: grid; grid-template-columns: 1fr 1fr; background: #e8e9e4; color: #1c1f1e; font: 500 20px/1.3 Sofia, "Arial Narrow", sans-serif }
main { align-self: center; padding: 40px 48px; max-width: 620px; justify-self: end }
h1 { font-size: 46px; line-height: 1.02; font-weight: 750; letter-spacing: -.01em; margin-bottom: 30px }
small { display: block; font-size: 16px; font-weight: 500; letter-spacing: 0; line-height: 1.3; color: #5a5f5b; margin-top: 3px }
p { padding: 13px 0; border-top: 1px solid #c9ccc5 }
a { color: inherit; text-underline-offset: 3px }
aside { background: #ffd21f; display: grid; place-content: center; justify-items: center; gap: 22px; padding: 30px; text-align: center }
aside small { color: #574700 }
#q { width: min(38vw, 400px); height: auto; aspect-ratio: 1; padding: 14px; background: #fff; box-shadow: 0 5px 0 #d3a500; display: block }
#t { font-weight: 700; font-size: 22px; max-width: 420px; min-height: 84px }
@media (max-width: 760px) { body { grid-template-columns: 1fr } main { padding: 28px 22px } h1 { font-size: 34px } #q { width: 76vw } }
</style>
<main>
<h1>${twice('Log in to Xiaomi')}</h1>
<p>${twice('The robot has to be in the Xiaomi Home app, and switched on.')}</p>
<p>${twice('Scan the code with the Xiaomi Home app, and confirm on the phone.')}</p>
<p>${twice('The login is kept on this computer only, and your password is never seen.')}</p>
<p id="other"><a id="a" target="_blank" rel="noreferrer">${twice("Or log in on Xiaomi's own page")}</a></p>
</main>
<aside><img id="q" alt="" hidden><div id="t"></div></aside>
<script>
const $ = (id) => document.getElementById(id), show = (texts) => $('t').replaceChildren(texts[0], Object.assign(document.createElement('small'), { textContent: texts[1] }));
let n = 0
async function look() {
  try {
    const s = await (await fetch('/state', { cache: 'no-store' })).json()
    if (s.done) { $('q').remove(); $('other').remove(); return show(s.texts) }
    if (s.n !== n) { n = s.n; $('q').src = '/qr?n=' + n; $('q').hidden = false; $('a').href = s.url }
    show(s.texts)
  } catch { return show(${JSON.stringify(both('This has stopped. Open the app again.'))}) }
  setTimeout(look, 1000)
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
    const { n, url, said, done, until } = shown, left = Math.round((until - Date.now()) / 1000);
    const more = left > 0 ? both('This code works for {n} more seconds.', { n: left }) : ['', ''];
    return reply(200, 'application/json', JSON.stringify({ n, url, done, texts: both(...said).map((text, i) => `${cap(text)} ${more[i]}`) }));
  }
  if (Object.hasOwn(FONTS, route)) return reply(200, 'font/woff2', fs.readFileSync(new URL(`./game/web/vendor/${FONTS[route]}`, import.meta.url)));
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
    Object.assign(shown, { n: shown.n + 1, url: start.loginUrl, until, said: ['Waiting for you.'] });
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
      Object.assign(shown, { until: 0, said: ['Logged in. Looking for the robot…'] });
      const serviceToken = await serviceTokenFrom(got.location, agent);
      if (!serviceToken) throw new Told('Xiaomi did not complete the login');
      return { userId: got.userId, ssecurity: got.ssecurity, serviceToken, passToken: got.passToken, agent };
    }
  }
  throw new Told('nobody logged in within 20 minutes');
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
  throw new Told('this account has no robot vacuum that is switched on: is it in the Xiaomi Home app?');
}

page.on('error', (err) => { console.error(`Cannot open the page: ${err.message}`); process.exit(1); });
page.listen(PORT, '127.0.0.1', async () => {
  const address = `http://127.0.0.1:${PORT}/`;
  console.log(`Scan the code at ${address} with the Xiaomi Home app.`);
  const opener = process.platform === 'win32' ? 'start ""' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  if (!process.argv.includes('--no-open')) exec(`${opener} ${address}`, () => {});
  try {
    const login = await logIn();
    const vacuum = await findVacuum(login);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(`${out}.tmp`, JSON.stringify({ ...vacuum, ...login }, null, 2), { mode: 0o600 });
    fs.renameSync(`${out}.tmp`, out);
    console.log(`Saved ${out}`);
    Object.assign(shown, { done: true, said: ['Done. You can close this page.'] });
  } catch (err) {
    console.error(err.message);
    Object.assign(shown, { done: true, until: 0, said: saidBy(err) });
    process.exitCode = 1;
  }
  setTimeout(() => process.exit(), 3000);
});
