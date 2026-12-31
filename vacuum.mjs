// Drives one Xiaomi robot vacuum (Mi Robot Vacuum-Mop 2, dreame.vacuum.p2140o)
// through Xiaomi's cloud, so it works wherever this runs. Holds no secrets
// itself; the caller passes in what vacuum-setup.mjs saved. Xiaomi publishes no
// API for this: the signing and encryption are as its own app does them.
import crypto from 'node:crypto';
import { DeviceOffline } from './light.mjs';

const OFFLINE = -704042011;
// The login is no longer good and could not be renewed: log in again.
export class LoginExpired extends Error {}

// MIoT ids of this model, from miot-spec.org.
const PROPS = {
  status: [2, 1], fault: [2, 2], suction: [2, 3], battery: [3, 1],
  water: [4, 5], waterBox: [4, 6], brush1: [9, 2], brush2: [10, 2], filter: [11, 1],
};
const ACTIONS = { start: [2, 1], stop: [2, 2], dock: [3, 1] };
const STATES = { 1: 'cleaning', 2: 'idle', 3: 'paused', 4: 'error', 5: 'returning', 6: 'charging', 7: 'cleaning' };

const sha = (name, data) => crypto.createHash(name).update(data).digest();
export const unwrap = (text) => JSON.parse(text.replace('&&&START&&&', ''));

// RC4 with the first 1024 bytes of the key stream thrown away.
export function rc4(key, data) {
  const s = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = Buffer.alloc(data.length);
  for (let n = 0, i = 0, j = 0; n < 1024 + data.length; n++) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
    if (n >= 1024) out[n - 1024] = data[n - 1024] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

// A login ends at an address that hands out the service token as a cookie.
export async function serviceTokenFrom(location, agent) {
  let url = location;
  for (let hop = 0; hop < 5 && url; hop++) {
    const res = await fetch(url, { headers: { 'User-Agent': agent }, redirect: 'manual', signal: AbortSignal.timeout(8000) });
    for (const cookie of res.headers.getSetCookie()) {
      const m = /^serviceToken=([^;]+)/.exec(cookie);
      if (m) return m[1];
    }
    const next = res.headers.get('location');
    url = next && new URL(next, url).href;
  }
  return null;
}

export class Vacuum {
  // `api` and `account` are only given by the tests, to reach a stand-in.
  constructor({ region, did, userId, ssecurity, serviceToken, passToken, agent, api, account }) {
    this.did = did;
    this.userId = userId;
    this.ssecurity = ssecurity;
    this.serviceToken = serviceToken;
    this.passToken = passToken;
    this.agent = agent;
    this.api = api || `https://${region === 'cn' ? '' : `${region}.`}api.io.mi.com/app`;
    this.account = account || 'https://account.xiaomi.com';
    this.renewing = null;
  }

  // One signed and encrypted call.
  async request(route, data) {
    const minute = Buffer.alloc(4);
    minute.writeUInt32BE(Math.floor(Date.now() / 60000));
    const nonce = Buffer.concat([crypto.randomBytes(8), minute]).toString('base64');
    const signed = sha('sha256', Buffer.concat([Buffer.from(this.ssecurity, 'base64'), Buffer.from(nonce, 'base64')]))
      .toString('base64');
    const key = Buffer.from(signed, 'base64');
    const sign = (params) => sha('sha1', ['POST', route, ...Object.entries(params).map(([k, v]) => `${k}=${v}`), signed]
      .join('&')).toString('base64');

    const plain = { data: JSON.stringify(data) };
    plain.rc4_hash__ = sign(plain);
    const params = Object.fromEntries(Object.entries(plain).map(([k, v]) => [k, rc4(key, Buffer.from(v)).toString('base64')]));
    Object.assign(params, { signature: sign(params), ssecurity: this.ssecurity, _nonce: nonce });

    const res = await fetch(`${this.api}${route}?${new URLSearchParams(params)}`, {
      method: 'POST',
      headers: {
        'User-Agent': this.agent,
        'Content-Type': 'application/x-www-form-urlencoded',
        'x-xiaomi-protocal-flag-cli': 'PROTOCAL-HTTP2',
        'MIOT-ENCRYPT-ALGORITHM': 'ENCRYPT-RC4',
        'Accept-Encoding': 'identity',
        Cookie: `userId=${this.userId}; serviceToken=${this.serviceToken}; yetAnotherServiceToken=${this.serviceToken}; locale=en_GB`,
      },
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 401) throw new LoginExpired('Xiaomi login expired');
    if (!res.ok) throw new Error(`Xiaomi ${route}: HTTP ${res.status}`);
    return JSON.parse(rc4(key, Buffer.from(await res.text(), 'base64')).toString('utf8'));
  }

  // A fresh service token from the long-lived pass token.
  async renew() {
    const expired = () => new LoginExpired('Xiaomi login expired: run vacuum-setup.mjs again');
    if (!this.passToken) throw expired();
    const res = await fetch(`${this.account}/pass/serviceLogin?sid=xiaomiio&_json=true`, {
      headers: { 'User-Agent': this.agent, Cookie: `userId=${this.userId}; passToken=${this.passToken}` },
      signal: AbortSignal.timeout(8000),
    });
    const got = unwrap(await res.text());
    const token = got.ssecurity && got.location && await serviceTokenFrom(got.location, this.agent);
    if (!token) throw expired();
    this.ssecurity = got.ssecurity;
    this.serviceToken = token;
    if (got.passToken) this.passToken = got.passToken;
  }

  // request(), renewing the login once if it has run out; the answer's result.
  async call(route, data) {
    let answer;
    try {
      answer = await this.request(route, data);
    } catch (err) {
      if (!(err instanceof LoginExpired)) throw err;
      // Several requests can find out at once; renew only once for all of them.
      this.renewing ||= this.renew().finally(() => { this.renewing = null; });
      await this.renewing;
      answer = await this.request(route, data);
    }
    if (answer.code !== 0) this.fail(route, answer.code, answer.message);
    return answer.result;
  }

  fail(route, code, message = '') {
    if (code === OFFLINE || /offline/i.test(message)) throw new DeviceOffline('vacuum offline');
    throw new Error(`Xiaomi ${route} error ${code}: ${message}`);
  }

  async status() {
    const params = Object.values(PROPS).map(([siid, piid]) => ({ did: this.did, siid, piid }));
    const result = await this.call('/miotspec/prop/get', { params });
    const value = (name) => {
      const [siid, piid] = PROPS[name];
      const r = result.find((x) => x.siid === siid && x.piid === piid);
      if (r?.code === OFFLINE) this.fail('status', r.code);
      return r?.code === 0 ? r.value : null;
    };
    const status = value('status');
    return {
      state: STATES[status] ?? 'unknown',
      battery: value('battery'),
      fault: value('fault'),
      suction: value('suction'),   // 0 silent .. 3 full
      water: value('water'),       // 1 low .. 3 high
      waterBox: value('waterBox') === 1,
      // Percent of life left.
      brushes: [value('brush1'), value('brush2')],
      filter: value('filter'),
    };
  }

  // 'start', 'stop' or 'dock'.
  async do(what) {
    const [siid, aiid] = ACTIONS[what];
    const result = await this.call('/miotspec/action', { params: { did: this.did, siid, aiid, in: [] } });
    if (result?.code !== 0) this.fail(what, result?.code);
  }

  async set(name, v) {
    const [siid, piid] = PROPS[name];
    const [r] = await this.call('/miotspec/prop/set', { params: [{ did: this.did, siid, piid, value: v }] });
    // 1 means taken, not yet done.
    if (r?.code !== 0 && r?.code !== 1) this.fail(`set ${name}`, r?.code);
  }

  // Every device on the account: { did, name, model, localip, isOnline, ... }.
  async devices() {
    const homes = [];
    const own = await this.call('/v2/homeroom/gethome', { fg: true, fetch_share: true, fetch_share_dev: true, limit: 300, app_ver: 7 });
    for (const h of own?.homelist ?? []) homes.push([h.id, this.userId]);
    const count = await this.call('/v2/user/get_device_cnt', { fetch_own: true, fetch_share: true });
    for (const h of count?.share?.share_family ?? []) homes.push([h.home_id, h.home_owner]);
    const found = [];
    for (const [home, owner] of homes) {
      const list = await this.call('/v2/home/home_device_list', {
        home_owner: Number(owner), home_id: Number(home), limit: 200, get_split_device: true, support_smart_home: true,
      });
      found.push(...(list?.device_info ?? []));
    }
    return found;
  }
}
