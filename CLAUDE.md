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

Trade-off: cloud control has latency and rate limits — fine for on/off/brightness/colour, but not tight real-time effects. Fast music-reactive lighting (e.g. brightness to the bass) would want a *local* bulb (Zigbee or a flashed one); noted as a possible later phase.

## Status (update as it changes)

2026-12-30:

- On/off and brightness **work, tested against the real bulb from a PC** — the service's own HTTP endpoints driving the Tuya cloud API. Not yet deployed to the home server; the watch app is not built yet.
- The bulb also exposes colour and white temperature (DP codes below), not yet wired into endpoints.

## Pieces

| Where | What |
|---|---|
| `light.mjs` | the Tuya client: token management + bulb commands |
| `server.mjs` | the HTTP go-between the watch calls (token-guarded) |
| `config.example.json` | copy to `config.json` (gitignored) and fill in |

The Connect IQ **watch app** lives in the GarminNet repo at `apps/quarc-home` (Garmin work is kept there) and talks to this service. Not built yet.

## Endpoints

All need `Authorization: Bearer <watchToken>`.

| Route | Does |
|---|---|
| `GET /api/home/state` | `{ on, brightness }` — brightness 0–100 |
| `POST /api/home/on` | turn on |
| `POST /api/home/off` | turn off |
| `POST /api/home/brightness?value=0..100` | set brightness (also turns on) |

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
npm start                            # node server.mjs, listens on config.port (4100)
```

`config.json` holds the Tuya **Access ID/Secret** (project Overview at iot.tuya.com), the bulb's **device id** (project Devices tab), the API **base** (Central Europe = `https://openapi.tuyaeu.com`), and the **watchToken** the watch sends. It is gitignored.

## Deploy (home server)

Runs anywhere with internet + Tailscale. Simplest: `node server.mjs` under a process manager (systemd / pm2), or a small Docker image, on port 4100, reached at the server's Tailscale name. Keep it off the public internet (no port forward, no Funnel). To flesh out later.

## Secrets

The Tuya keys and device id are **not** in this repo — only in `config.json` on the machine that runs the service. The keys live in the user's Tuya project (iot.tuya.com) and can be re-copied from there any time.

## Related

- GarminNet `apps/quarc-home` — the watch app (to build); `docs/home-control.md` — the whole plan, plus the other devices wanted later (Roborock vacuum, Levoit purifier).
- Quarc Music `backend/src/routes/remote.js` — the watch code-pairing model, if this service later wants pairing instead of a static token.
