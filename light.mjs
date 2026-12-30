// Talks to one Tuya bulb through Tuya's cloud API. Holds no secrets itself;
// the caller passes them in. Manages the short-lived access token (refreshes
// before it expires, and once more if the cloud says it went stale).
import crypto from 'node:crypto';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const STALE = new Set([1010, 1011, 1004]); // token expired / invalid / missing

// After a command the cloud's status may still show the old values for a moment.
const LAG_MS = 3000;

// Levels are 0..100 on our side and 10..1000 on the bulb's.
const toBulb = (pct) => Math.max(10, Math.min(1000, Math.round(10 + (pct / 100) * 990)));
const fromBulb = (v) => Math.max(0, Math.min(100, Math.round((v - 10) / 990 * 100)));

// The cloud answered, but the bulb is unplugged or out of Wi-Fi.
export class DeviceOffline extends Error {}

export class Light {
  constructor({ base, id, secret, device }) {
    this.base = base;
    this.id = id;
    this.secret = secret;
    this.device = device;
    this.token = null;
    this.tokenExp = 0;
    this.sent = {};      // what we last told the bulb
    this.sentUntil = 0;  // and until when that outranks the cloud's status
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
    if (!r.success) {
      if (r.code === 2001 || /offline/i.test(r.msg)) throw new DeviceOffline('bulb offline');
      throw new Error(`Tuya ${path} error ${r.code}: ${r.msg}`);
    }
    return r;
  }

  async commands(commands) {
    await this.signed('POST', `/v1.0/iot-03/devices/${this.device}/commands`, { commands });
    if (Date.now() >= this.sentUntil) this.sent = {};
    for (const { code, value } of commands) this.sent[code] = value;
    this.sentUntil = Date.now() + LAG_MS;
  }

  // The bulb's values by code, plus what follows from them.
  async read() {
    const r = await this.signed('GET', `/v1.0/iot-03/devices/${this.device}/status`);
    const map = {};
    for (const s of r.result) map[s.code] = s.value;
    if (Date.now() < this.sentUntil) Object.assign(map, this.sent);
    // The cloud reports the colour as JSON text; commands take an object.
    let colour = map.colour_data_v2;
    if (typeof colour === 'string') {
      try { colour = JSON.parse(colour); } catch { colour = null; }
    }
    const coloured = map.work_mode === 'colour' && !!colour;
    // White and colour each have their own brightness.
    const level = coloured ? colour.v : map.bright_value_v2;
    return { map, colour, coloured, level };
  }

  async status() {
    const { map, colour, coloured, level } = await this.read();
    return {
      on: !!map.switch_led,
      brightness: level == null ? null : fromBulb(level),
      mode: coloured ? 'colour' : 'white',
      // 0 warm .. 100 cool.
      temp: map.temp_value_v2 == null ? null : Math.round(map.temp_value_v2 / 10),
      hue: colour?.h ?? null,
    };
  }

  on() { return this.commands([{ code: 'switch_led', value: true }]); }

  off() { return this.commands([{ code: 'switch_led', value: false }]); }

  // pct 0..100, in whichever of white or colour the bulb is showing. Also turns
  // it on, so dimming lights it.
  async brightness(pct) {
    const { map, colour, coloured } = await this.read();
    const list = [{ code: 'switch_led', value: true }];
    if (coloured) {
      list.push({ code: 'colour_data_v2', value: { ...colour, v: toBulb(pct) } });
    } else {
      // A scene or music mode left on would ignore the brightness.
      if (map.work_mode && map.work_mode !== 'white') list.push({ code: 'work_mode', value: 'white' });
      list.push({ code: 'bright_value_v2', value: toBulb(pct) });
    }
    return this.commands(list);
  }

  // White light, temp 0 warm .. 100 cool, at the brightness it has now.
  async white(temp) {
    const { level } = await this.read();
    return this.commands([
      { code: 'switch_led', value: true },
      { code: 'work_mode', value: 'white' },
      { code: 'temp_value_v2', value: Math.round(temp * 10) },
      { code: 'bright_value_v2', value: level ?? 1000 },
    ]);
  }

  // Full colour, hue 0..360, at the brightness it has now.
  async colour(hue) {
    const { level } = await this.read();
    return this.commands([
      { code: 'switch_led', value: true },
      { code: 'work_mode', value: 'colour' },
      { code: 'colour_data_v2', value: { h: Math.round(hue), s: 1000, v: level ?? 1000 } },
    ]);
  }
}
