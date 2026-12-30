# Quarc Home

A small go-between that lets Quarc clients — first the Garmin Venu 2 watch — control home devices. It holds the cloud credentials and does the signed API calls; clients only send simple, token-guarded requests.

First device: a **Şımart (Tuya) Wi-Fi RGB bulb** (model SM-SLI-B), controlled through Tuya's cloud API.

## How it fits together

```
watch --Bluetooth--> iPhone --Tailscale--> this service --internet--> Tuya cloud --> bulb
```

- The service reaches the bulb through **Tuya's cloud**, so it does *not* have to be on the same network as the bulb. It needs only internet (for Tuya) and the tailnet (so the watch can reach it). Works at home and away.
- Reached over **Tailscale only** — never exposed to the public internet (the user's standing rule: no Funnel, no port forwarding).

## Why the cloud, not local

Local control of a Tuya bulb needs its per-device *local key*, which can only be had by opening the bulb (serial flash dump) or through Tuya's cloud. The user chose not to open the bulb and to keep using the Şımart app, so the local-key routes are out. The sanctioned no-open path: link the bulb's account to a Tuya IoT cloud project (one-time, via the Smart Life app, then Smart Life can be deleted) and drive it with Tuya's cloud API — which is what this service does. Full decision and the ruled-out routes: GarminNet `docs/home-control.md`.

Trade-off: cloud control has latency and rate limits — fine for on/off/brightness/colour, but not tight real-time effects. Fast music-reactive lighting (e.g. brightness to the bass) would want a *local* bulb (Zigbee or a flashed one); noted as a possible later phase. The full idea — mood effects now on the cloud bulb, a tight strobe locked to the kick drum later on a local bulb — is written up in `music-reactive.md`.

## Status (update as it changes)

2026-12-30:

- On/off and brightness **work, tested against the real bulb from a PC** — the service's own HTTP endpoints driving the Tuya cloud API.
- The **watch app is built and installed** on the Venu 2 (GarminNet `apps/quarc-home`); it ran in the simulator against this service and read the real bulb's state end-to-end.
- **Deployed on `quarcnet0`** (Docker behind `tailscale serve`, `https://quarcnet0.tail84500c.ts.net`). Checked from the PC over the tailnet: no token gets 401, the watch's token reads the real bulb's state. **Next: try on/off and brightness from the watch itself** (not yet done).
- The bulb also exposes colour and white temperature (DP codes below), not yet wired into endpoints.

## Pieces

| Where | What |
|---|---|
| `light.mjs` | the Tuya client: token management + bulb commands |
| `server.mjs` | the HTTP go-between the watch calls (token-guarded) |
| `config.example.json` | copy to `config.json` (gitignored) and fill in |
| `Dockerfile`, `docker-compose.yml`, `deploy.sh` | how it runs on the home server |
| `test.mjs` | the server against a stand-in for Tuya's cloud (`npm test`) |

The Connect IQ **watch app** lives in the GarminNet repo at `apps/quarc-home` (Garmin work is kept there) and talks to this service. Built and installed on the watch.

## Endpoints

All need `Authorization: Bearer <watchToken>`.

| Route | Does |
|---|---|
| `GET /api/home/state` | `{ on, brightness }` — brightness 0–100 |
| `POST /api/home/on` | turn on |
| `POST /api/home/off` | turn off |
| `POST /api/home/brightness` | set brightness 0–100 (also turns on); value from JSON body `{ "value": N }` or `?value=N`. The watch sends the body. |

## The bulb (Tuya DP codes)

| What | Code | Range |
|---|---|---|
| on/off | `switch_led` | bool |
| brightness | `bright_value_v2` | 10–1000 |
| white temperature | `temp_value_v2` | 0 warm – 1000 cool |
| colour | `colour_data_v2` | `{h:0-360, s:0-1000, v:0-1000}` |
| mode | `work_mode` | white / colour / scene / music |

## Run

```bash
cp config.example.json config.json   # then fill in the Tuya keys, device id and a watch token
npm start                            # node server.mjs, listens on 127.0.0.1:4100
npm test                             # no keys or bulb needed
```

`config.json` holds the Tuya **Access ID/Secret** (project Overview at iot.tuya.com), the bulb's **device id** (project Devices tab), the API **base** (Central Europe = `https://openapi.tuyaeu.com`), and the **watchToken** the watch sends. It is gitignored.

## Deploy (home server)

Done on `quarcnet0` (`~/Quarc_Home`); these are the steps for updating or redoing it. To update: `bash deploy.sh`.

1. **Clone and configure** on the server:
   ```bash
   git clone https://github.com/zekicandemiralay/Quarc_Home.git && cd Quarc_Home
   cp config.example.json config.json   # then fill it in
   ```
   `base` = `https://openapi.tuyaeu.com`. The `watchToken` **must equal** the token baked into the watch app, in GarminNet `apps/quarc-home/source/Secrets.mc` (`const TOKEN`). That file is gitignored, so read the value off the dev PC; don't commit it anywhere. The container runs as uid 1000, which must be able to read `config.json`.
2. **Start it:** `bash deploy.sh` (also the way to update, and to pick up `config.json` edits). It publishes port 4100 on the server's loopback only.
3. **HTTPS on the tailnet**, once (it survives reboots). The watch's `makeWebRequest` requires HTTPS on the real device and the service speaks plain HTTP:
   ```bash
   sudo tailscale serve --bg 4100
   tailscale serve status
   ```
   That serves it at `https://quarcnet0.tail84500c.ts.net` with a real cert, tailnet-only — the address the watch app's `config/prod/Config.mc` already has, so the watch app needs no rebuild.
4. Keep it **off the public internet** — no port forward, no Funnel (standing rule).

Smoke test from any device on the tailnet: `curl -H "Authorization: Bearer <watchToken>" https://quarcnet0.tail84500c.ts.net/api/home/state`.

## Secrets

The Tuya keys and device id are **not** in this repo — only in `config.json` on the machine that runs the service. The keys live in the user's Tuya project (iot.tuya.com) and can be re-copied from there any time.

## Related

- GarminNet `apps/quarc-home` — the watch app (built, installed); `docs/home-control.md` — the whole plan, plus the other devices wanted later (Roborock vacuum, Levoit purifier).
- Quarc Music `backend/src/routes/remote.js` — the watch code-pairing model, if this service later wants pairing instead of a static token.
- `music-reactive.md` — driving the bulb from Quarc Music (bass → brightness now; a kick-drum strobe once there's a local bulb).
