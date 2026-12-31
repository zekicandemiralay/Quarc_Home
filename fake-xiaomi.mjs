// A stand-in for Xiaomi's cloud with a pretend vacuum, for the tests and the
// watch simulator. It checks each request's signature and encrypts its answers
// as the real one does.
import crypto from 'node:crypto';
import http from 'node:http';
import { rc4 } from './vacuum.mjs';

const sha = (name, data) => crypto.createHash(name).update(data).digest();
const secret = (text) => Buffer.from(text).toString('base64');

export async function fakeXiaomi({ delay = 0, log = () => {} } = {}) {
  const cloud = {
    offline: false,
    expired: false,   // the current login no longer works until renewed
    renewals: 0,
    actions: [],      // [siid, aiid] of each action received
    // By "siid.piid".
    values: { '2.1': 6, '2.2': 0, '2.3': 1, '3.1': 100, '4.5': 2, '4.6': 0, '9.2': 38, '10.2': 8, '11.1': 79 },
  };
  const login = () => ({ ssecurity: secret(`secret ${cloud.renewals}`), serviceToken: `token${cloud.renewals}` });

  function answer(route, data) {
    const { params } = data;
    if (route === '/app/miotspec/prop/get') {
      return { code: 0, result: params.map((p) => ({ ...p, code: 0, value: cloud.values[`${p.siid}.${p.piid}`] })) };
    }
    if (cloud.offline) return { code: -704042011, message: 'device offline' };
    if (route === '/app/miotspec/action') {
      const { siid, aiid } = params;
      cloud.actions.push([siid, aiid]);
      cloud.values['2.1'] = siid === 3 ? 5 : aiid === 1 ? 1 : 2;
      // Home after a few seconds, as if it had driven there.
      if (siid === 3) setTimeout(() => { if (cloud.values['2.1'] === 5) cloud.values['2.1'] = 6; }, 8000).unref();
      log(`vacuum <- action ${siid}.${aiid}`);
      return { code: 0, result: { code: 0 } };
    }
    if (route === '/app/miotspec/prop/set') {
      for (const p of params) cloud.values[`${p.siid}.${p.piid}`] = p.value;
      log(`vacuum <- ${params.map((p) => `${p.siid}.${p.piid}=${p.value}`).join(' ')}`);
      return { code: 0, result: params.map((p) => ({ ...p, code: 0 })) };
    }
    return { code: -1, message: `no such route ${route}` };
  }

  const server = http.createServer((req, res) => setTimeout(() => {
    const url = new URL(req.url, 'http://x');
    const base = `http://127.0.0.1:${server.address().port}`;
    const cookie = req.headers.cookie || '';

    // Renewing with the pass token.
    if (url.pathname === '/pass/serviceLogin') {
      if (!cookie.includes('passToken=pass')) return res.end('&&&START&&&{"code":70016}');
      cloud.renewals += 1;
      cloud.expired = false;
      return res.end(`&&&START&&&${JSON.stringify({ code: 0, ssecurity: login().ssecurity, location: `${base}/sts` })}`);
    }
    if (url.pathname === '/sts') {
      res.setHeader('Set-Cookie', `serviceToken=${login().serviceToken}; Path=/`);
      return res.end('ok');
    }

    const now = login();
    const params = Object.fromEntries(url.searchParams);
    if (cloud.expired || !cookie.includes(`serviceToken=${now.serviceToken};`) || params.ssecurity !== now.ssecurity) {
      res.writeHead(401);
      return res.end('{"code":2,"message":"auth error"}');
    }
    const signed = sha('sha256', Buffer.concat([Buffer.from(now.ssecurity, 'base64'), Buffer.from(params._nonce, 'base64')]))
      .toString('base64');
    const key = Buffer.from(signed, 'base64');
    const route = url.pathname.replace('/app/', '/');
    const signature = sha('sha1', `POST&${route}&data=${params.data}&rc4_hash__=${params.rc4_hash__}&${signed}`).toString('base64');
    if (signature !== params.signature) {
      res.writeHead(400);
      return res.end('bad signature');
    }
    const data = JSON.parse(rc4(key, Buffer.from(params.data, 'base64')).toString('utf8'));
    res.end(rc4(key, Buffer.from(JSON.stringify(answer(url.pathname, data)))).toString('base64'));
  }, delay));

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  cloud.close = () => server.close();
  // What private/vacuum.json would hold, pointed at this stand-in.
  cloud.config = {
    region: 'de', did: 'vac', userId: 1, agent: 'test', passToken: 'pass', ...login(),
    api: `${base}/app`, account: base,
  };
  return cloud;
}
