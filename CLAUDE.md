# Quarc Home

A small go-between that lets Quarc clients — first the Garmin Venu 2 watch — control home devices. It holds the cloud credentials and does the signed API calls; clients only send simple, token-guarded requests.

Devices: the bulb below, and a **Xiaomi robot vacuum** (Mi Robot Vacuum-Mop 2) through Xiaomi's cloud (see "The vacuum").

First device: a **Şımart (Tuya) Wi-Fi RGB bulb** (model SM-SLI-B), controlled through Tuya's cloud API.

## How it fits together

```
watch --Bluetooth--> iPhone --Tailscale--> this service --internet--> Tuya cloud --> bulb
```

- The service reaches the bulb through **Tuya's cloud**, so it does *not* have to be on the same network as the bulb. It needs only internet (for Tuya) and the tailnet (so the watch can reach it). Works at home and away.
- Reached over **Tailscale only** — never exposed to the public internet (the user's standing rule: no Funnel, no port forwarding).

## Why the cloud, not local

Local control of a Tuya bulb needs its per-device *local key*, which can only be had by opening the bulb (serial flash dump) or through Tuya's cloud. (The linked cloud project does give it, and `lightshow/` uses it on the home network. The service here stays on the cloud so that it works away from home.) The user chose not to open the bulb and to keep using the Şımart app, so the local-key routes are out. The sanctioned no-open path: link the bulb's account to a Tuya IoT cloud project (one-time, via the Smart Life app, then Smart Life can be deleted) and drive it with Tuya's cloud API — which is what this service does. Full decision and the ruled-out routes: GarminNet `docs/home-control.md`.

Trade-off: cloud control has latency and rate limits — fine for on/off/brightness/colour, but not tight real-time effects. Those are `lightshow/`: beat-synced light for whatever the PC plays, over the local network to the same bulb (see `lightshow/CLAUDE.md` and `music-reactive.md`).

## Status (update as it changes)

2027-01-02:

- **Room 3 on the real robot failed**: steered by the app it lost its way, did not find the open door nor its dock. What other projects do shows why: nobody steers such a robot from outside, and while steered it does not keep track of its place. **New plan: the robot cleans by its own program, the app fences it in** for that run. **Next, with the user's go-ahead: a short test whether it respects such a fence**; no release before a whole room has worked (`game/CLAUDE.md`, "Why steering fails").
- **Cleaning one room made the robot turn back at once**: it has no map of its own, so it knows no way there. Now **the app drives it to the room by the app's own map and cleans it in lanes** (the user's wish: more control, no need of Xiaomi's map). **A small area in front of the dock worked on the real robot**: there, cleaned, home by itself, with the brush turning. It took late messages for touches there; mended, tried in tests (`game/CLAUDE.md`, "Cleaning rooms").
- **Every cleaning now corrects the map better**: a room that is too long is cut to its real end, what the robot draws when lost is left out, and rooms no longer vanish after eight cleanings of another one. Tried in tests and on a copy of the real map. Not released.

2027-01-01:

- **`game/` runs on an Android phone by itself, with no computer** (the user asked for it; version 1.2.0): the same program inside the apk, sign-in on the phone, set times by alarm. Tried in an emulator only, **not yet on a real phone or against the real robot from a phone**.
- **Cleaning and mapping did nothing on the real robot** after a "map without cleaning" it never set off on; fixed, and the quiet mapping run then started from the PC app. The side brush is nearly worn out (8 %).
- **The map stopped growing** three minutes into that run: the robot then only uploads updates to the account. `game/` now draws from those (version 1.2.1; not yet seen on screen in a real run).
- **First real mapping run ended** with the robot out of battery short of its dock (91 minutes, fault 20). The app still made a map from the run's log (25.1 m²). It split it into 41 rooms, 35 of them specks of floor; fixed in 1.2.2 (6 rooms by itself; the flat has 4, the rest is for "Join").
- **The user cannot recognise their home on that map.** The fault is the robot's: it lost its place in the last third of the run, and its route goes through its own walls. So the map now gets truer with every cleaning, and the robot is sent home at 10 % (the user's choice); both tried only in tests, not released yet.
- **Mapping without cleaning is built** (the user asked for it): the app steers the robot through the home and draws the map itself, in up to 35 minutes. Three real drives so far; the best mapped 12.2 m² in 20 minutes, clean and true to the older map, until the robot lost its place in the hall. The app now notices that, stops and asks for help. The map in use was put together from all runs: 27.2 m², four rooms. **Next: a whole drive in daylight or with the lights on, only with the user's go-ahead**, then a release; `game/CLAUDE.md`, "Fast mapping".
- **`game/` speaks Turkish (the default) and English**, and is released on GitHub with a **Windows installer (exe), an Android app (apk)** and a zip: push a tag `rover-v*` and `.github/workflows/release.yml` does it. Steps, and where the apk's key is: `game/CLAUDE.md`, "The exe and the apk".
- **`game/` has a new look and was gone through for faults.** The robot's quiet hours were in China time; now 22:00–08:00 here, on the real robot too. Still tried only against a stand-in: mapping, rooms, zones, and the new look on a real phone. Next: map the whole flat.

2026-12-31:

- **`game/` is now a full robot app** (maps and rooms, cleaning by room or area, 3D view, driving, on the PC and on phones at home). It **reads** the real robot and account; mapping, room cleaning and zones are tried **only against a stand-in**. Next: map the whole flat. Home network only; **a Tailscale option is wanted later, remind the user**.
- **Vacuum added.** Start and go-to-dock **worked on the real robot** through Xiaomi's cloud; reading its state and renewing the login worked from the new server code on the PC. Stop, suction and water are tried only against the stand-in. **Not yet deployed** to `quarcnet0`, and the watch screen is tried only in the simulator.

2026-12-30:

- On/off and brightness **work from the watch** against the real bulb, through this service on `quarcnet0` (Docker behind `tailscale serve`, `https://quarcnet0.tail84500c.ts.net`).
- Added since and **deployed** (the server reports the real bulb's mode and temperature): colour and white temperature, brightness that follows the bulb's colour mode, a 503 answer when the bulb is offline. The new app is **copied to the watch**. **Next: try colours from the watch on the real bulb** (so far only against a stand-in and in the simulator).
- The watch app moved here from GarminNet (`watch/`).
- **`lightshow/` built and tried on the real bulb**: recognises the song playing on the PC and flashes on its beats, within about 20 ms. Not yet tried by eye by the user; no watch control for it.

## Pieces

| Where | What |
|---|---|
| `light.mjs` | the Tuya client: token management + bulb commands |
| `vacuum.mjs` | the Xiaomi cloud client: signing, login renewal, vacuum commands |
| `vacuum-setup.mjs` | one-time QR login that writes the vacuum's file |
| `private/` | where `vacuum.json` goes on the server (only its `.gitignore` is in git) |
| `fake-xiaomi.mjs`, `vacuum.test.mjs` | a stand-in for Xiaomi's cloud, and the tests against it |
| `server.mjs` | the HTTP go-between the watch calls (token-guarded) |
| `config.example.json` | copy to `config.json` (gitignored) and fill in |
| `Dockerfile`, `docker-compose.yml`, `deploy.sh` | how it runs on the home server |
| `test.mjs` | the server against a stand-in for Tuya's cloud (`npm test`) |
| `watch/` | the Garmin watch app that calls this service; see `watch/CLAUDE.md` |
| `lightshow/` | beat-synced light show for music on the PC (Python, separate from the service); see `lightshow/CLAUDE.md` |
| `game/` | Quarc Rover: the vacuum's own app over the home network (on a PC, or on an Android phone by itself), maps, rooms, 3D, driving, in Turkish and English (separate from the service); see `game/CLAUDE.md` |
| `.github/workflows/release.yml` | makes a GitHub release of `game/` (exe, apk, zip) from a tag `rover-v*`; the signed apk waits on the branch `release-files` |

## Endpoints

All need `Authorization: Bearer <watchToken>`.

| Route | Does |
|---|---|
| `GET /api/home/state` | `{ on, brightness, mode, temp, hue }` — brightness 0–100 (of the white or colour showing), mode `white`/`colour`, temp 0 warm – 100 cool, hue 0–360 |
| `POST /api/home/on` | turn on |
| `POST /api/home/off` | turn off |
| `POST /api/home/brightness` | set brightness 0–100 in the current mode (also turns on): `{ "value": N }` |
| `POST /api/home/white` | white light, 0 warm – 100 cool, same brightness: `{ "temp": N }` |
| `POST /api/home/colour` | full colour by hue 0–360, same brightness: `{ "hue": N }` |

Numbers go in the JSON body (as the watch sends them) or the query (`?value=N`). A failure answers **503** when the bulb is offline and **502** when Tuya fails.

Vacuum routes, same token:

| Route | Does |
|---|---|
| `GET /api/vacuum/state` | `{ state, battery, fault, suction, water, waterBox, brushes, filter }`; state `cleaning`/`returning`/`charging`/`idle`/`paused`/`error` |
| `POST /api/vacuum/start`, `/stop`, `/dock` | clean, stop, go to the dock |
| `POST /api/vacuum/suction` | 0 silent .. 3 full: `{ "value": N }` |
| `POST /api/vacuum/water` | 1 low .. 3 high: `{ "value": N }` |

Besides 503 and 502: **501** no vacuum set up, **424** the Xiaomi login expired and could not be renewed.

## The vacuum

Mi Robot Vacuum-Mop 2, model `dreame.vacuum.p2140o` (label STYTJ03ZHM). MIoT ids (miot-spec.org) are in `vacuum.mjs`.

- Xiaomi publishes no API: `vacuum.mjs` signs and encrypts as the Xiaomi Home app does (RC4, after PiotrMachowski's token extractor). It could break when Xiaomi changes it.
- The login is a `serviceToken`, renewed with a long-lived `passToken`. Xiaomi answers an old one with HTTP 401.
- Cloud, not local, because the server is not on the robot's network. Local control (miIO, UDP 54321, the device's token) also answers, in under 0.1 s against about 1 s.
- **Set up:** `node vacuum-setup.mjs` on a PC (the robot must be in the Xiaomi Home app). Scan the QR code. It writes `%LOCALAPPDATA%\QuarcHome\vacuum.json`, which holds a login to the Xiaomi account. Copy it to the server as `private/vacuum.json`, then `bash deploy.sh`.
- Without that file the service runs as before, bulb only.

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
   `base` = `https://openapi.tuyaeu.com`. The `watchToken` **must equal** the token baked into the watch app, in `watch/source/Secrets.mc` on the dev PC (`const TOKEN`). That file is gitignored, so read the value off the dev PC; don't commit it anywhere. The container runs as uid 1000, which must be able to read `config.json`.
2. **Start it:** `bash deploy.sh` (also the way to update, and to pick up `config.json` edits). It publishes port 4100 on the server's loopback only.
3. **HTTPS on the tailnet**, once (it survives reboots). The watch's `makeWebRequest` requires HTTPS on the real device and the service speaks plain HTTP:
   ```bash
   sudo tailscale serve --bg 4100
   tailscale serve status
   ```
   That serves it at `https://quarcnet0.tail84500c.ts.net` with a real cert, tailnet-only — the address in `watch/config/prod/Config.mc`, so the watch app needs no rebuild.
4. Keep it **off the public internet** — no port forward, no Funnel (standing rule).

Smoke test from any device on the tailnet: `curl -H "Authorization: Bearer <watchToken>" https://quarcnet0.tail84500c.ts.net/api/home/state`.

## Secrets

The Tuya keys and device id are **not** in this repo — only in `config.json` on the machine that runs the service. The keys live in the user's Tuya project (iot.tuya.com) and can be re-copied from there any time.

## Related

- GarminNet `docs/home-control.md` — the whole plan, plus the other devices wanted later (Roborock vacuum, Levoit purifier).
- Quarc Music `backend/src/routes/remote.js` — the watch code-pairing model, if this service later wants pairing instead of a static token.
- `music-reactive.md` — driving the bulb from Quarc Music (bass → brightness now; a kick-drum strobe once there's a local bulb).
