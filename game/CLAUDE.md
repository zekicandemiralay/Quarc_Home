# Quarc Rover

Drive the vacuum like a game: steer it by hand on a live map, quietly as a "toy car" or with more suction to clean. A page served by a small program on a PC **on the same home network as the robot**. It is not part of the service on `quarcnet0` and is not deployed.

```
browser / phone --> game.mjs (PC at home) --UDP 54321 (miIO)--> robot
```

## Run

```bash
node game/play.mjs             # play on this PC (opens the browser)
node game/play.mjs --phone     # also from a phone on the same Wi-Fi: scan the QR code
node game/play.mjs --pretend   # a pretend robot, no vacuum needed
```

Needs the file `vacuum-setup.mjs` wrote. The robot's address and token are asked of the Xiaomi account at each start and not stored. The page's key is kept in `%LOCALAPPDATA%\QuarcHome\game.key`. Ctrl+C leaves the robot standing still and puts its suction back.

With `--phone` the page on the PC shows a QR code of the address (again with its **Phone** button); the address is on the home network only. If the phone cannot connect, Windows' firewall has to let Node.js in on the kind of network the Wi-Fi is set to (public or private).

Drive with the arrows or WASD (Space stops), the round pad on a phone, or a gamepad.

## Pieces

| Where | What |
|---|---|
| `play.mjs` | starts it: finds the robot, prints the address |
| `game.mjs` | the server: steering, state, map |
| `index.html` | the page |
| `miio.mjs` | the robot's own protocol on the home network |
| `qr.mjs` | the QR code for the phone, no packages |
| `map.mjs` | reads the robot's map frames |
| `fake-robot.mjs`, `game.test.mjs` | a stand-in robot speaking the same protocol, and the tests (`npm test`) |

## What the robot gives

- **No camera picture.** It has a camera but uses it only to find its way; neither the device spec nor Xiaomi's FAQ offers video. The "view" is drawn from its map.
- **Steering** is MIoT `4.15`: `{"spdv":V,"spdw":W,...}`, sent every 0.25 s while the stick is held, then "stand still" three times. Negative speed backs up, which is how it leaves the dock.
- **Suction** cannot be switched off: the toy car uses the lowest level.
- **Map** (`6.1`): floor, walls, the path, the dock, the robot's place and heading. It comes seldom (5 of 36 requests in a one-minute clean), so between frames the page **guesses** the place from what the robot was told, and draws the robot paler.

## What is tried and what is not (2026-12-31)

- On the real robot, from earlier scripts: slow steering, leaving and returning to the dock, and reading the map. A one-minute quiet clean drew the first map.
- The game itself has run **only against the pretend robot** (tests, and the page in a headless browser by keys and touch). `--phone` has not been tried from a real phone; its QR code was read back with a QR library (zxing), from a screenshot of the page too.
- Not verified on the real robot: that a positive `spdw` turns it left, that speeds are mm/s and degrees/s (the guess assumes so), that it cleans while being steered, and what it does if the messages just stop.
