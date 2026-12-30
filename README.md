# Quarc Home

Control home devices from the Garmin watch. A small service holds the cloud keys
and exposes simple, token-guarded endpoints (on/off, brightness, white, colour);
the [watch app](watch/) calls it over Tailscale.

First device: a Şımart (Tuya) Wi-Fi bulb, driven through Tuya's cloud API.

See [CLAUDE.md](CLAUDE.md) for the design, endpoints, device codes and deploy notes.

Also here: [Quarc Lights](lightshow/), which keeps the bulb in time with the music playing on a PC.

## Quick start

```bash
cp config.example.json config.json   # fill in the Tuya keys, device id, a watch token
npm start
```

`npm test` runs the service against a stand-in for Tuya's cloud.

On the home server it runs in Docker behind `tailscale serve`: see [Deploy](CLAUDE.md#deploy-home-server).
