// The home network: this computer's address on it, and who on it may call.
// Access from outside (Tailscale) is deliberately not allowed yet.
import os from 'node:os';

const number = (ip) => ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
const own = (interfaces) => Object.values(interfaces).flat().filter((a) => a.family === 'IPv4' && !a.internal);
const together = (a, ip) => ((number(a.address) ^ number(ip)) & number(a.netmask)) === 0;

// This computer's address on the network the robot is on: what a phone there opens.
export function homeAddress(robotIp, interfaces = os.networkInterfaces()) {
  const all = own(interfaces);
  const found = all.find((a) => together(a, robotIp)) ?? all.find((a) => PRIVATE.test(a.address));
  return found?.address ?? null;
}

// This computer itself, or a device on one of its private networks.
export function fromHome(address, interfaces = os.networkInterfaces()) {
  const ip = String(address).replace(/^::ffff:/, '');
  if (ip === '::1' || /^127\./.test(ip)) return true;
  return PRIVATE.test(ip) && own(interfaces).some((a) => together(a, ip));
}
