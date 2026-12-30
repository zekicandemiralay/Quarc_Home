// Talks to one Tuya bulb through Tuya's cloud API. Holds no secrets itself;
// the caller passes them in. Manages the short-lived access token (refreshes
// before it expires, and once more if the cloud says it went stale).
import crypto from 'node:crypto';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const STALE = new Set([1010, 1011, 1004]); // token expired / invalid / missing

export class Light {
  constructor({ base, id, secret, device }) {
    this.base = base;
    this.id = id;
    this.secret = secret;
    this.device = device;
    this.token = null;
    this.tokenExp = 0;
  }

  sign(str) {
    return crypto.createHmac('sha256', this.secret).update(str, 'utf8').digest('hex').toUpperCase();
  }

  async raw(method, path, { token, body } = {}) {
    const t = Date.now().toString();
    const bodyStr = body ? JSON.stringify(body) : '';
    const toSign = `${method}\n${sha256(bodyStr)}\n\n${path}`;
    const headers = {
      client_id: this.id,
      sign: this.sign((token ? this.id + token + t : this.id + t) + toSign),
      t,
      sign_method: 'HMAC-SHA256',
      'Content-Type': 'application/json',
    };
    if (token) headers.access_token = token;
    // Give up rather than leave the watch waiting on a hung connection.
    const signal = AbortSignal.timeout(8000);
    const res = await fetch(this.base + path, { method, headers, body: bodyStr || undefined, signal });
    return res.json();
  }

  async auth() {
    if (this.token && Date.now() < this.tokenExp - 60000) return this.token;
    const r = await this.raw('GET', '/v1.0/token?grant_type=1');
    if (!r.success) throw new Error(`Tuya token error ${r.code}: ${r.msg}`);
    this.token = r.result.access_token;
    this.tokenExp = Date.now() + r.result.expire_time * 1000;
    return this.token;
  }

  // Runs a signed call, refreshing the token once if the cloud says it is stale.
  async signed(method, path, body) {
    let r = await this.raw(method, path, { token: await this.auth(), body });
    if (!r.success && STALE.has(r.code)) {
      this.token = null;
      r = await this.raw(method, path, { token: await this.auth(), body });
    }
    if (!r.success) throw new Error(`Tuya ${path} error ${r.code}: ${r.msg}`);
    return r;
  }

  commands(commands) {
    return this.signed('POST', `/v1.0/iot-03/devices/${this.device}/commands`, { commands });
  }

  async status() {
    const r = await this.signed('GET', `/v1.0/iot-03/devices/${this.device}/status`);
    const map = {};
    for (const s of r.result) map[s.code] = s.value;
    return {
      on: !!map.switch_led,
      // The bulb's brightness runs 10..1000; show it as 0..100.
      brightness: map.bright_value_v2 == null ? null : Math.round((map.bright_value_v2 - 10) / 990 * 100),
    };
  }

  on() { return this.commands([{ code: 'switch_led', value: true }]); }

  off() { return this.commands([{ code: 'switch_led', value: false }]); }

  // pct 0..100 -> the bulb's 10..1000. Also turns it on, so dimming lights it.
  brightness(pct) {
    const value = Math.max(10, Math.min(1000, Math.round(10 + (pct / 100) * 990)));
    return this.commands([{ code: 'switch_led', value: true }, { code: 'bright_value_v2', value }]);
  }
}
