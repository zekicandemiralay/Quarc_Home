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

Maps of the home with rooms, doors, no-go zones and furniture; cleaning by room, area or spot; set times, settings and care; a 3D view; and driving the robot by hand like a game. In Turkish and English. It runs **on an Android phone by itself, with no computer**, or on a PC at home that phones use over the Wi-Fi. Either way it works on the home network only; nothing is open to the internet.

Made for the Mi Robot Vacuum-Mop 2 (`dreame.vacuum.p2140o`); other models are not tried. Not connected with Xiaomi.

From [Releases](https://github.com/zekicandemiralay/Quarc_Home/releases):

**Android phone only** (Android 8 or newer): install `Quarc-Rover-….apk`, open it and choose **Bu telefon** (this phone). Sign in to Xiaomi on the phone, once. The phone has to be on the Wi-Fi at home while you use it; for set times it has to be switched on and at home then.

**With a computer**, which can also serve an iPhone:

1. **Windows PC:** run `Quarc-Rover-Setup-….exe`. Windows warns of an unknown publisher, as the file is not signed: More info → Run anyway. Node.js comes with it. At the first start, allow it on private networks, or phones cannot reach it.
2. The first time, scan the code it shows with the Xiaomi Home app. This saves a login to your Xiaomi account on this PC only: do not share that file.
3. **Android phone:** in the apk choose Evdeki bilgisayar (a computer at home) and scan the code under Diğer → Telefonda aç on the PC. **iPhone:** scan the same code with the camera; the app opens in the browser.

The PC has to be on, with the app running. The language is under Diğer → Dil / Language.

Each device that runs the program keeps its own maps and set times; a map can be moved with Harita → Bu harita → Dosyaya kaydet. Do not give the phone and the PC set times for the same hour.

**Mac, Linux, or without installing:** the zip. Needs [Node.js](https://nodejs.org) 24. Unpack it, then run `node game/play.mjs --phone` in that folder.

To look around without a robot: `node game/play.mjs --pretend`.

It contains [three.js](https://threejs.org) (MIT), the font [Sofia Sans Semi Condensed](https://github.com/lettersoup/Sofia-Sans) (OFL 1.1), and in the Android app [ZXing](https://github.com/journeyapps/zxing-android-embedded) (Apache 2.0) and [Node.js for mobile](https://github.com/nodejs-mobile/nodejs-mobile) (MIT). That Node.js is version 18, which gets no more updates; here it only talks to your robot and to Xiaomi, and serves the app to the phone itself.
