// What the Android app runs inside itself: the same program as play.mjs, on the
// phone, with no computer.
//   phone.mjs <folder for its data> [--pretend] [--lang=tr]
// It says how far it is in <folder>/status.json, which the app reads: 'login'
// (with the page to show), 'starting', 'ready' (with the app's address, whether
// the robot is out, and the next set time), 'error' (tried again by itself) and
// 'closed'.
import fs from 'node:fs';
import path from 'node:path';
import { LoginExpired } from '../vacuum.mjs';
import { startGame } from './game.mjs';
import { fromHome } from './home.mjs';
import { LOGIN_PORT, setUp } from './login.mjs';
import { Miio } from './miio.mjs';
import { findRobot, gameKey, logTo, nextDue, patiently } from './start.mjs';
import { onThisPhone, saidBy, speak, t } from './web/words.js';

const [folder] = process.argv.slice(2);
const pretend = process.argv.includes('--pretend');
const chosen = process.argv.find((a) => a.startsWith('--lang='))?.slice(7) === 'en' ? 'en' : 'tr';
// The pretend flat keeps apart from the real one.
const home = pretend ? path.join(folder, 'pretend') : folder;
const account = process.env.VACUUM_CONFIG || path.join(folder, 'vacuum.json');
const port = Number(process.env.ROVER_PORT ?? 4120), loginPort = Number(process.env.LOGIN_PORT ?? LOGIN_PORT);
fs.mkdirSync(home, { recursive: true });
const log = logTo(path.join(home, 'rover', 'log.txt'));

// In one piece, so that the app never reads half of it.
function tell(status) {
  const file = path.join(folder, 'status.json');
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ ...status, pretend }));
  fs.renameSync(`${file}.tmp`, file);
}
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });

// The language last chosen in the app, which may differ from the start page's.
function spoken() {
  try { return JSON.parse(fs.readFileSync(path.join(home, 'rover', 'prefs.json'), 'utf8')).language || chosen; } catch { return chosen; }
}

// The next set time as last saved: the app has to wake up for it even while the
// robot cannot be reached.
function saved() {
  try { return nextDue(JSON.parse(fs.readFileSync(path.join(home, 'rover', 'schedules.json'), 'utf8'))); } catch { return null; }
}

// The robot, whatever it takes: a login, waiting for the network, trying again.
async function robotOfTheAccount() {
  let expired = false;
  for (;;) {
    try {
      if (!pretend && (expired || !fs.existsSync(account))) {
        await setUp({ file: account, phone: true, only: spoken(), port: loginPort, listening: (url) => tell({ stage: 'login', url }) });
        expired = false;
      }
      tell({ stage: 'starting' });
      return await patiently(() => findRobot({ account, pretend }));
    } catch (err) {
      if (err instanceof LoginExpired) { expired = true; continue; }
      log(`cannot start: ${err.message}`);
      const message = {};
      for (const language of ['tr', 'en']) { speak(language); message[language] = t(...saidBy(err)); }
      speak(spoken());
      tell({ stage: 'error', message, next: saved() });
      await sleep(8000);
    }
  }
}

onThisPhone();
speak(spoken());
const key = gameKey(home);
const { config, did, cloud } = await robotOfTheAccount();
const robot = new Miio(config);
await robot.hello().catch(() => log('the robot does not answer yet'));
let game, telling;
const end = async () => {
  clearInterval(telling);
  await game.close().catch(() => {});  // stops the wheels, gives back what was borrowed
  tell({ stage: 'closed' });
};
const options = {
  robot, did, cloud, key, onQuit: end, log, dir: path.join(home, 'rover'), host: '127.0.0.1', allow: fromHome,
  refind: pretend ? undefined : async () => robot.moveTo((await findRobot({ account })).config),
  scoutLimit: pretend ? 4 * 60000 : undefined,
};
game = await startGame({ ...options, port }).catch((err) => {
  if (err.code !== 'EADDRINUSE') throw err;
  return startGame({ ...options, port: 0 });  // something else has the usual one
});
if (pretend) game.rover.cloudWait = 1000;
log(`ready, time zone ${process.env.TZ ?? 'of the computer'}`);
const ready = () => tell({
  stage: 'ready', url: `http://127.0.0.1:${game.port}/?key=${key}`, port: game.port, key,
  busy: game.rover.running(), next: pretend ? null : nextDue(game.rover.schedules),
});
ready();
telling = setInterval(ready, 3000);
