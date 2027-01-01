# Quarc Home

Control home devices from the Garmin watch. A small service holds the cloud keys
and exposes simple, token-guarded endpoints (on/off, brightness, white, colour);
the [watch app](watch/) calls it over Tailscale.

First device: a Şımart (Tuya) Wi-Fi bulb, driven through Tuya's cloud API.

See [CLAUDE.md](CLAUDE.md) for the design, endpoints, device codes and deploy notes.

Also here:

- [Quarc Rover](game/), an app for a Xiaomi robot vacuum (see below).
- [Quarc Lights](lightshow/), which keeps the bulb in time with the music playing on a PC.

## Quick start

```bash
cp config.example.json config.json   # fill in the Tuya keys, device id, a watch token
npm start
```

`npm test` runs the service against a stand-in for Tuya's cloud.

On the home server it runs in Docker behind `tailscale serve`: see [Deploy](CLAUDE.md#deploy-home-server).

## Quarc Rover

Maps of the home with rooms, doors, no-go zones and furniture; cleaning by room, area or spot; set times, settings and care; a 3D view; and driving the robot by hand like a game. In Turkish and English. It runs on a PC at home and is used there and from phones on the same Wi-Fi; nothing is open to the internet.

Made for the Mi Robot Vacuum-Mop 2 (`dreame.vacuum.p2140o`); other models are not tried. Not connected with Xiaomi.

1. Install [Node.js](https://nodejs.org) 24, and download the zip from [Releases](https://github.com/zekicandemiralay/Quarc_Home/releases). Unpack it where it can stay.
2. In that folder, run `node vacuum-setup.mjs` once and scan the code with the Xiaomi Home app. It saves a login to your Xiaomi account on this PC only: do not share that file.
3. On Windows, run `powershell -ExecutionPolicy Bypass -File game\make-shortcut.ps1` and open "Quarc Rover" on the desktop. Elsewhere: `node game/play.mjs --phone`.
4. On a phone, scan the code under Diğer → Telefonda aç. The language is under Diğer → Dil / Language.

To look around without a robot: `node game/play.mjs --pretend`.
