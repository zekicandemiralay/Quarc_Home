// One time, on a computer with a browser: log in to Xiaomi with a QR code and
// save what the service needs to drive the vacuum. Your password is never seen.
//   node vacuum-setup.mjs [file-to-write]
// Quarc Rover runs this by itself when it has to. For the watch's service, copy
// the file to the server as private/vacuum.json and run deploy.sh.
// The file holds a login to your Xiaomi account: never commit or share it.
import { exec } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setUp } from './game/login.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = process.argv[2] || (process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, 'QuarcHome', 'vacuum.json')
  : path.join(here, 'private', 'vacuum.json'));

const listening = (address) => {
  console.log(`Scan the code at ${address} with the Xiaomi Home app.`);
  const opener = process.platform === 'win32' ? 'start ""' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  if (!process.argv.includes('--no-open')) exec(`${opener} ${address}`, () => {});
};
try {
  await setUp({ file: out, listening });
  console.log(`Saved ${out}`);
} catch (err) {
  console.error(err.code === 'EADDRINUSE' ? `Cannot open the page: ${err.message}` : err.message);
  process.exitCode = 1;
}
setTimeout(() => process.exit(), 3000);  // the page has said how it went by then
