# Quarc Home (watch app)

Big on/off and brightness controls on the Venu 2 for a home bulb. It talks to
the Quarc Home service (`QuarcNet/Quarc_Home`), which does the actual Tuya cloud
calls. The watch holds only a shared token, never the cloud keys.

## Status (update as it changes)

2026-12-30:

- Built; **ran in the simulator** against a local service and read the real bulb's live state (ON, 100%); on/off and brightness render. **Copied to the watch** (release build).
- **Not yet used on the watch end-to-end** — needs the Quarc Home service deployed where the watch can reach it over **HTTPS** (Tailscale), with its `watchToken` set to the token in `source/Secrets.mc`.
- Only on/off + brightness. Colour and white temperature are possible (the bulb exposes them) but not built.

## What it does

One screen:
- Middle (the power circle) or the top button: turn the bulb on/off.
- Bottom-left / bottom-right: brightness down / up by 10%.
- Polls the service every 5 s for the real state, so it matches the Şımart app.

## Connecting

- `config/prod/Config.mc` — `SERVER_URL`, the service over Tailscale. The watch requires **HTTPS**, so the service must sit behind the Tailscale certificate; set this to match how `Quarc_Home` is served.
- `config/local/Config.mc` — `http://127.0.0.1:4100` for the simulator against a local service (turn off "Use Device HTTPS Requirements" in the simulator).
- `source/Secrets.mc` (gitignored) — `TOKEN`, must equal `watchToken` in `Quarc_Home/config.json`. Copy `Secrets.mc.example` to recreate it.

## Endpoints it calls (all with `Authorization: Bearer TOKEN`)

`GET /api/home/state` → `{on, brightness}`; `POST /api/home/on`; `/off`; `/brightness` with body `{ "value": 0..100 }`.

## Code

| Where | What |
|---|---|
| `source/QuarcHomeApp.mc` | entry point |
| `source/LightView.mc` | the screen, state polling and commands |
| `source/LightDelegate.mc` | taps and the top button |
| `source/Api.mc` | web requests to the service |
| `config/prod`, `config/local` | server address (`monkey.jungle` / `local.jungle`) |

## Build / run

`..\..\scripts\build.ps1 -App quarc-home` (`-Local` for the simulator against a local service, `-Release` for the watch). Copy the `.prg` into the watch's `GARMIN\Apps`. The icon is a placeholder (copied from Quarc Remote).

## Milestones

1. [x] Service (`QuarcNet/Quarc_Home`): on/off + brightness over Tuya's cloud
2. [x] Watch app: builds, runs in the simulator reading the real bulb, installed on the watch
3. [ ] Service deployed over HTTPS; app controls the bulb from the watch
4. [ ] Colour and white-temperature controls
5. [ ] The other devices (Roborock vacuum, Levoit purifier) — see `docs/home-control.md`
