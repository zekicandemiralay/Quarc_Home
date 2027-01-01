// The vacuum's own protocol on the home network (miIO): UDP 54321, encrypted
// with the device's token. It answers in about 0.05 s, Xiaomi's cloud in 1 s,
// which is why the game talks to the robot directly.
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import { Told } from './web/words.js';

const md5 = (b) => crypto.createHash('md5').update(b).digest();
const HELLO = Buffer.from(`21310020${'ff'.repeat(28)}`, 'hex');

export class Miio {
  constructor(at) {
    this.moveTo(at);
    this.waiting = new Map();
    this.id = crypto.randomInt(1000, 100000);
    this.greeting = null;
    this.lost = 0;           // messages in a row without an answer
    this.sock = dgram.createSocket('udp4');
    this.sock.on('message', (msg) => this.receive(msg));
    this.sock.on('error', () => {});
  }

  // Where the robot is. The router may give it another address one day.
  moveTo({ ip, token, port = 54321 }) {
    this.ip = ip;
    this.port = port;
    this.token = Buffer.from(token, 'hex');
    this.key = md5(this.token);
    this.iv = md5(Buffer.concat([this.key, this.token]));
    this.device = null;
  }

  receive(msg) {
    if (msg.length === 32) {
      this.device = Buffer.from(msg.subarray(8, 12));
      this.stamp = msg.readUInt32BE(12);
      this.at = Date.now();
      return this.greeted?.();
    }
    try {
      const d = crypto.createDecipheriv('aes-128-cbc', this.key, this.iv);
      const text = Buffer.concat([d.update(msg.subarray(32)), d.final()]).toString().replace(/\0+$/, '');
      const answer = JSON.parse(text);
      this.lost = 0;
      this.waiting.get(answer.id)?.(answer);
    } catch { /* not for us */ }
  }

  send(buf) { this.sock.send(buf, this.port, this.ip, () => {}); }

  // Learns the device's id and clock, which every message has to carry. Asked
  // again and again: one lost packet must not cost the whole wait.
  hello() {
    this.greeting ||= new Promise((resolve, reject) => {
      const again = setInterval(() => this.send(HELLO), 500);
      const timer = setTimeout(() => { clearInterval(again); reject(new Told('the robot does not answer')); }, 3000);
      this.greeted = () => { clearInterval(again); clearTimeout(timer); resolve(); };
      this.send(HELLO);
    }).finally(() => { this.greeting = null; });
    return this.greeting;
  }

  async call(method, params, timeout = 1500) {
    if (!this.device) await this.hello();
    const id = ++this.id;
    const cipher = crypto.createCipheriv('aes-128-cbc', this.key, this.iv);
    const body = Buffer.concat([cipher.update(`${JSON.stringify({ id, method, params })}\0`), cipher.final()]);
    const head = Buffer.alloc(16);
    head.writeUInt16BE(0x2131, 0);
    head.writeUInt16BE(32 + body.length, 2);
    this.device.copy(head, 8);
    head.writeUInt32BE(this.stamp + Math.floor((Date.now() - this.at) / 1000) + 1, 12);
    const sum = md5(Buffer.concat([head, this.token, body]));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        if (++this.lost > 1) this.device = null;  // greet again: it may have restarted
        reject(Object.assign(new Told('the robot does not answer'), { lost: true }));
      }, timeout);
      this.waiting.set(id, (answer) => {
        clearTimeout(timer);
        this.waiting.delete(id);
        if (answer.error) reject(new Told('the robot says: {what}', { what: String(answer.error.message || answer.error.code) }));
        else resolve(answer.result);
      });
      this.send(Buffer.concat([head, sum, body]));
    });
  }

  close() { this.sock.close(); }
}
