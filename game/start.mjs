// What starting the app needs, on a computer (play.mjs) and on a phone (phone.mjs).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Vacuum } from '../vacuum.mjs';
import { today } from './atlas.mjs';
import { Cloud } from './cloud.mjs';
import { Told } from './web/words.js';

// The key in the address, kept so that a phone's bookmark keeps working.
export function gameKey(home) {
  const file = path.join(home, 'game.key');
  try { return fs.readFileSync(file, 'utf8').trim(); } catch { /* first time */ }
  const key = crypto.randomBytes(9).toString('base64url');
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(file, key, { mode: 0o600 });
  return key;
}

// The robot's address and token are asked of the account each time, not kept.
// account: the file the login wrote.
export async function findRobot({ account, pretend = false }) {
  if (pretend) {
    const { fakeRobot } = await import('./fake-robot.mjs');
    const fake = await fakeRobot({ seconds: Number(process.env.PRETEND_SECONDS) || 45 });
    return { config: fake.config, did: 'pretend', cloud: fake.cloud };
  }
  const vacuum = new Vacuum(JSON.parse(fs.readFileSync(account, 'utf8')));
  const device = (await vacuum.devices()).find((d) => d.did === vacuum.did);
  if (!device?.token || !device.localip) throw new Told('the account does not know where the robot is: is it on?');
  return { config: { ip: device.localip, token: device.token }, did: vacuum.did, cloud: new Cloud(vacuum) };
}

// The network may not be up yet, when the computer has only just woken up.
export async function patiently(job, times = 5) {
  for (let n = 1; ; n++) {
    try { return await job(); } catch (err) {
      if (err.message !== 'fetch failed' && err.name !== 'TimeoutError') throw err;
      if (n === times) throw new Told('there is no connection to the internet');
    }
    await new Promise((done) => { setTimeout(done, 3000); });
  }
}

// What happened, for looking into a run afterwards. No keys, no addresses.
export function logTo(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try { if (fs.statSync(file).size > 1e6) fs.renameSync(file, `${file}.old`); } catch { /* new */ }
  return (text) => {
    console.log(text);
    const now = new Date();
    fs.appendFileSync(file, `${today(now)} ${now.toTimeString().slice(0, 8)}  ${text}\n`);
  };
}

// When the next set time comes, for a phone to wake up for; null if there is none.
export function nextDue(schedules, now = new Date()) {
  let best = null;
  for (const s of schedules) {
    if (!s.on || !s.days.length) continue;
    const [hour, minute] = s.time.split(':').map(Number);
    for (let day = 0; day <= 7; day++) {
      const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + day, hour, minute);
      if (at <= now || !s.days.includes(at.getDay()) || s.last === at.toDateString()) continue;
      if (best === null || at.getTime() < best) best = at.getTime();
      break;
    }
  }
  return best;
}
