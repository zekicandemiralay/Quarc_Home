// Quarc Rover: drive the robot vacuum like a game.
//   node game/play.mjs             play on this computer
//   node game/play.mjs --phone     also from a phone on the same Wi-Fi (scan the code)
//   node game/play.mjs --pretend   with a pretend robot
// It needs the file vacuum-setup.mjs wrote, and the same home network as the
// robot. Ctrl+C ends it and leaves the robot standing still.
import { exec } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Vacuum } from '../vacuum.mjs';
import { startGame } from './game.mjs';
import { Miio } from './miio.mjs';

const has = (flag) => process.argv.includes(flag);
const here = path.dirname(fileURLToPath(import.meta.url));
const home = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'QuarcHome') : path.join(here, '..', 'private');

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
    return { config: (await fakeRobot()).config, did: 'pretend' };
  }
  const file = process.env.VACUUM_CONFIG || path.join(home, 'vacuum.json');
  if (!fs.existsSync(file)) throw new Error(`${file} is missing: run node vacuum-setup.mjs first`);
  const cloud = new Vacuum(JSON.parse(fs.readFileSync(file, 'utf8')));
  const device = (await cloud.devices()).find((d) => d.did === cloud.did);
  if (!device?.token || !device.localip) throw new Error('the account does not know where the robot is: is it on?');
  return { config: { ip: device.localip, token: device.token }, did: cloud.did };
}

// This computer's address on the network the robot is on: what a phone there opens.
function homeAddress(robotIp) {
  const number = (ip) => ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
  const own = Object.values(os.networkInterfaces()).flat().filter((a) => a.family === 'IPv4' && !a.internal);
  const sameNetwork = own.find((a) => ((number(a.address) ^ number(robotIp)) & number(a.netmask)) === 0);
  return (sameNetwork ?? own.find((a) => /^(192\.168|10)\./.test(a.address)))?.address ?? null;
}

try {
  const { config, did } = await findRobot();
  const robot = new Miio(config);
  await robot.hello();
  const key = gameKey();
  const phone = has('--phone');
  const game = await startGame({ robot, did, key, host: phone ? '0.0.0.0' : '127.0.0.1',
    phone: phone ? homeAddress(config.ip) : null, log: console.log });
  const own = `http://127.0.0.1:${game.port}/?key=${key}`;
  console.log(`Quarc Rover is ready: ${own}`);
  if (game.phoneUrl) console.log(`On your phone, on the same Wi-Fi: scan the code in the page, or open ${game.phoneUrl}`);
  else if (phone) console.log('This computer has no home network address a phone could reach.');
  if (!has('--no-open')) {
    const opener = process.platform === 'win32' ? 'start ""' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    exec(`${opener} "${own}"`, () => {});
  }
  let ending = false;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, async () => {
      if (ending) return;
      ending = true;
      await game.close().catch(() => {});
      process.exit(0);
    });
  }
} catch (err) {
  console.error(err.code === 'EADDRINUSE' ? 'The game is already running.' : `Cannot start: ${err.message}`);
  process.exit(1);
}
