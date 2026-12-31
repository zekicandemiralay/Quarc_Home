# Quarc Rover

The vacuum's own app: maps of the home with rooms, zones, doors and furniture; cleaning by room, area or spot; schedules, settings and care; a 3D view; and driving it by hand like a game. A page served by a small program on a PC **on the same home network as the robot**, used from that PC and from phones on the Wi-Fi. It is not part of the service on `quarcnet0` and is not deployed.

```
browser / phone --> play.mjs (PC at home) --UDP 54321 (miIO)--> robot
                                          --Xiaomi cloud-----> run logs, saved map
```

**Home network only for now.** The user wants a Tailscale option later and asked to be reminded (`home.mjs` refuses every other address until then). Never the public internet.

## Run

```bash
node game/play.mjs             # in the browser
node game/play.mjs --app       # in a window of its own
node game/play.mjs --phone     # also from phones on the Wi-Fi: scan the code (More → Phone)
node game/play.mjs --pretend   # a pretend robot in a pretend flat of six rooms
powershell -ExecutionPolicy Bypass -File game\make-shortcut.ps1   # desktop shortcut (--app --phone)
```

Needs the file `vacuum-setup.mjs` wrote. The robot's address and token are asked of the Xiaomi account at each start and not stored. Port 4120; started twice, the second just opens the running one. "Quit" is under More. Phones add it to the home screen from the browser; the PC has to be on and the app running.

**Data** is in `%LOCALAPPDATA%\QuarcHome\` (never in the repo, it is a plan of the home): `game.key`, and `rover\` with `maps\`, `versions\` (30 per map), `bin\` (deleted maps), `runs\` (every run's frames and record), `schedules.json`, `owed.json`.

## Pieces

| Where | What |
|---|---|
| `play.mjs` | starts it: finds the robot, serves, opens the window |
| `game.mjs` | the server: the page's files and its routes (key in `x-key`) |
| `robot.mjs` | the robot: state, runs and their records, tasks, driving, settings, before-mapping checks, schedules |
| `atlas.mjs` | the map library, every edit, cleaning plans for chosen rooms |
| `rooms.mjs` | separating rooms, split, merge, paint, rectangles |
| `map.mjs`, `cloud.mjs` | the robot's maps: frames, saved maps, run logs from the account |
| `home.mjs` | which callers are let in |
| `web/` | the page: `app.js`, `map2d.js` (look and edit), `view3d.js` (three.js 0.170, MIT, in `vendor/`) |
| `miio.mjs`, `qr.mjs` | the robot's local protocol; the QR code. No packages |
| `fake-robot.mjs`, `*.test.mjs` | a stand-in robot, flat and account; the tests (`npm test`, about a minute) |

## About this robot's maps

- `dreame.vacuum.p2140o` finds its way with a camera (**no video** is offered, and no lidar). It needs light, keeps **one** saved map, and saves it only after a run it finishes itself. The app's maps are its own, as many as wanted.
- Between runs it sends empty maps. A working map is floor and wall; a saved map also numbers rooms.
- Each run's log in the account has its map, AES-encrypted with the key in the file's name and a per-model constant (from Tasshack/dreame-vacuum, MIT).
- Rooms are cleaned as **zones** (rectangles covering them, work mode 19), so they work without the robot's own room map.
- "Map my home" tries fast mapping (work mode 21) and falls back to a quiet clean.
- Two traps the checklist handles: "Go on after charging" was off, and do-not-disturb runs on the robot's clock (China time, 7 h ahead: 22:00–08:00 there is 15:00–01:00 in Germany).
- What the app borrows (suction while driving, do-not-disturb while mapping) is written to `owed.json` and given back, also after a crash.

## What is tried and what is not (2026-12-31)

- **On the real robot and account** with this code: reading state and settings, the run logs and their maps, the saved-map list, giving back the suction, start from the shortcut, answering on the home network. With the earlier page: steering, leaving and returning to the dock, a one-minute clean.
- **Only against the pretend robot** (tests, and a headless browser at phone and PC sizes): mapping, fast mapping, rooms, areas, spot, sending no-go zones and walls, deleting the robot's map, resets, schedules.
- Not verified on the real robot: that a positive `spdw` turns it left, that speeds are mm/s and degrees/s (the guess between map frames assumes so), that it cleans while steered. Not tried: a real phone with this version, "Add to Home Screen" (the page is plain http).
