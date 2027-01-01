// Quarc Rover: the robot vacuum's app, on this computer and on phones at home.
//   node game/play.mjs             open it in the browser
//   node game/play.mjs --app       in a window of its own (what the desktop shortcut does)
//   node game/play.mjs --phone     also from a phone on the same Wi-Fi: scan the code
//   node game/play.mjs --pretend   a pretend robot in a pretend flat
// It needs the same home network as the robot, and a login to Xiaomi: when there
// is none, the page for it opens first. Ctrl+C (or "Close the app") ends it and
// leaves the robot standing.
// From "Quarc Rover.exe": --led (ends when the exe closes the line to it) and
// --again (it is running already: only show it).
import { exec, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LoginExpired, Vacuum } from '../vacuum.mjs';
import { Cloud } from './cloud.mjs';
import { startGame } from './game.mjs';
import { fromHome, homeAddress } from './home.mjs';
import { Miio } from './miio.mjs';
import { keepAwake } from './awake.mjs';
import { saidBy, speak, t, Told } from './web/words.js';

const has = (flag) => process.argv.includes(flag);
const here = path.dirname(fileURLToPath(import.meta.url));
// Maps, run records, the key: outside the repository and the synced folder.
const home = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'QuarcHome') : path.join(here, '..', 'private');
const PORT = 4120, LOGIN = 'http://127.0.0.1:4119/';
const account = process.env.VACUUM_CONFIG || path.join(home, 'vacuum.json');
// In the language last chosen in the app.
try { speak(JSON.parse(fs.readFileSync(path.join(home, 'rover', 'prefs.json'), 'utf8')).language); } catch { speak(); }

// The key in the address, kept so that a phone's bookmark keeps working.
function gameKey() {
  const file = path.join(home, 'game.key');
  try { return fs.readFileSync(file, 'utf8').trim(); } catch { /* first time */ }
  const key = crypto.randomBytes(9).toString('base64url');
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(file, key, { mode: 0o600 });
  return key;
}

// The robot's address and token are asked of the account each time, not kept.
async function findRobot() {
  if (has('--pretend')) {
    const { fakeRobot } = await import('./fake-robot.mjs');
    const fake = await fakeRobot({ seconds: Number(process.env.PRETEND_SECONDS) || 45 });
    return { config: fake.config, did: 'pretend', cloud: fake.cloud };
  }
  const vacuum = new Vacuum(JSON.parse(fs.readFileSync(account, 'utf8')));
  const device = (await vacuum.devices()).find((d) => d.did === vacuum.did);
  if (!device?.token || !device.localip) throw new Told('the account does not know where the robot is: is it on?');
  return { config: { ip: device.localip, token: device.token }, did: vacuum.did, cloud: new Cloud(vacuum) };
}

// The first time, or when the login has run out.
let helper;
async function logIn() {
  helper = spawn(process.execPath, [path.join(here, '..', 'vacuum-setup.mjs'), account, ...(has('--no-open') ? ['--no-open'] : [])], { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
  const code = await new Promise((done) => { helper.on('exit', done); helper.on('error', () => done(1)); });
  helper = null;
  if (code !== 0) throw new Told('the login to Xiaomi did not work. Open the app to try again');
}

async function robotOfTheAccount() {
  if (!has('--pretend') && !fs.existsSync(account)) await logIn();
  try { return await patiently(findRobot); } catch (err) {
    if (!(err instanceof LoginExpired)) throw err;
    await logIn();
    return findRobot();
  }
}

// The network may not be up yet, when the computer has only just woken up.
async function patiently(job, times = 5) {
  for (let n = 1; ; n++) {
    try { return await job(); } catch (err) {
      if (err.message !== 'fetch failed' && err.name !== 'TimeoutError') throw err;
      if (n === times) throw new Told('there is no connection to the internet');
    }
    await new Promise((done) => { setTimeout(done, 3000); });
  }
}

function open(url) {
  if (has('--no-open')) return;
  if (process.platform !== 'win32') return void exec(`${process.platform === 'darwin' ? 'open' : 'xdg-open'} "${url}"`, () => {});
  // A window of its own, without the browser's bars, if Edge is there.
  if (has('--app')) return void exec(`start "" msedge --app="${url}"`, (err) => { if (err) exec(`start "" "${url}"`, () => {}); });
  exec(`start "" "${url}"`, () => {});
}

// Started from the shortcut, the console is out of sight: say it in a box.
function complain(text) {
  console.error(text);
  if (process.platform !== 'win32' || !has('--app')) return Promise.resolve();
  return new Promise((done) => {
    exec('powershell -NoProfile -Command "Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show($env:ROVER_SAYS, \'Quarc Rover\') | Out-Null"',
      { env: { ...process.env, ROVER_SAYS: text } }, () => done());
  });
}

// What happened, for looking into a run afterwards. No keys, no addresses.
function logTo(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try { if (fs.statSync(file).size > 1e6) fs.renameSync(file, `${file}.old`); } catch { /* new */ }
  return (text) => {
    console.log(text);
    fs.appendFileSync(file, `${new Date().toLocaleString('sv')}  ${text}\n`);
  };
}

const key = gameKey();
const pretend = has('--pretend');
const port = Number(process.env.ROVER_PORT) || PORT;
const own = `http://127.0.0.1:${port}/?key=${key}`;

// Opened twice? Show the one that is running, or the login it is waiting for.
const answers = (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(1500) }).then((res) => res.ok, () => false);
async function running() {
  for (let n = 0; n < (has('--again') ? 30 : 1); n++) {
    if (await answers(`http://127.0.0.1:${port}/api/schedules`, { headers: { 'x-key': key } })) return own;
    if (!has('--again')) return null;
    if (await answers(LOGIN)) return LOGIN;
    await new Promise((done) => { setTimeout(done, 1000); });
  }
  return null;
}
const there = await running();
if (there) {
  console.log(t('Quarc Rover is already running: {address}', { address: there }));
  open(there);
} else if (!has('--again')) {
  let ending = false, game;
  const end = async () => {
    if (ending) return;
    ending = true;
    helper?.kill();
    await game?.close().catch(() => {});
    process.exit(0);
  };
  if (has('--led')) process.stdin.on('end', end).on('error', end).resume();
  try {
    const { config, did, cloud } = await robotOfTheAccount();
    const robot = new Miio(config);
    await robot.hello().catch(() => console.log(t('The robot does not answer yet: the app starts all the same.')));
    const phone = has('--phone');
    game = await startGame({
      robot, did, cloud, key, port, onQuit: end,
      dir: pretend ? undefined : path.join(home, 'rover'),
      host: phone ? '0.0.0.0' : '127.0.0.1',
      phone: phone ? () => homeAddress(robot.ip) : null,
      refind: pretend ? undefined : async () => robot.moveTo((await findRobot()).config),
      allow: fromHome,
      log: pretend ? console.log : logTo(path.join(home, 'rover', 'log.txt')),
      awake: pretend ? undefined : keepAwake,
    });
    if (pretend) game.rover.cloudWait = 1000;
    console.log(t('Quarc Rover is ready: {address}', { address: own }));
    if (game.phoneUrl) console.log(t('On a phone on the same Wi-Fi, scan the code in the app (More, Open on a phone) or open {address}', { address: game.phoneUrl }));
    else if (phone) console.log(t('This computer has no address on the home network that a phone could reach.'));
    open(own);
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, end);
  } catch (err) {
    if (ending) await new Promise(() => {});  // closed while it was starting
    await complain(err.code === 'EADDRINUSE' ? t('Something else is using port {port}.', { port }) : t('Cannot start: {why}', { why: saidBy(err) }));
    process.exit(1);
  }
}
