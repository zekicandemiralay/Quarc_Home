// What the Xiaomi account keeps about the robot: a log of every run with its
// map, and the list of maps the robot has saved. Read only.
import { decode, readMapList, unpack } from './map.mjs';
import { Told } from './web/words.js';

export class Cloud {
  constructor(vacuum) { this.vacuum = vacuum; }

  async file(name) {
    const { url } = (await this.vacuum.call('/home/getfileurl', { obj_name: name })) ?? {};
    if (!url) throw new Told('the account has no such file');
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Told('fetching a map failed: HTTP {code}', { code: res.status });
    return res.text();
  }

  // The latest runs, newest first.
  async runs(limit = 20) {
    const now = Math.floor(Date.now() / 1000);
    const events = await this.vacuum.call('/user/get_user_device_data', {
      uid: String(this.vacuum.userId), did: String(this.vacuum.did), key: '4.1', type: 'event',
      limit, time_start: now - 180 * 86400, time_end: now + 86400,
    });
    return (events ?? []).map((e) => {
      let parts = [];
      try { parts = JSON.parse(e.value); } catch { /* not a run */ }
      const value = (piid) => parts.find((p) => p.piid === piid)?.value;
      return {
        start: (value(8) || e.time) * 1000, end: e.time * 1000,
        minutes: value(2) ?? 0, area: value(3) ?? 0, finished: value(13) === 1, log: value(9) ?? null,
      };
    }).filter((r) => r.log);
  }

  // The map as the robot uploads it during a run: updates, and now and then a
  // whole map, since `from` (seconds). The account does not keep all of them.
  async updates(from) {
    const found = new Map();
    let until = Math.floor(Date.now() / 1000) + 60;
    for (let page = 0; page < 20; page++) {
      const got = (await this.vacuum.call('/user/get_user_device_data', {
        uid: String(this.vacuum.userId), did: String(this.vacuum.did), key: '6.1', type: 'prop',
        limit: 500, time_start: from, time_end: until,
      })) ?? [];
      const before = found.size;
      for (const e of got) {
        try {
          const [data] = JSON.parse(e.value);
          found.set(data, { time: e.time, data });
        } catch { /* not a map */ }
      }
      if (got.length < 500 || found.size === before) break;
      until = got.at(-1).time;
    }
    return [...found.values()];
  }

  // The map in a run's log. The log's name carries its key after a comma.
  async runMap(run) {
    const [name, key] = run.log.split(',');
    return decode(unpack(await this.file(name), key), { saved: false });
  }

  // The maps the robot has saved, given what its property 6.8 says.
  async savedMaps(property) {
    const { object_name: name } = JSON.parse(property || '{}');
    if (!name) return [];
    const { url } = (await this.vacuum.call('/v2/home/get_interim_file_url', { obj_name: name })) ?? {};
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Told('fetching a map failed: HTTP {code}', { code: res.status });
    return readMapList(await res.json());
  }
}
