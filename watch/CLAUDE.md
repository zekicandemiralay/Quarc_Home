# Quarc Home (watch app)

The Venu 2 app for the home: the bulb (power, brightness, white and colour) and
the robot vacuum. It talks to the service one folder up (`../server.mjs`), which
does the cloud calls.
The watch holds only a shared token, never the cloud keys. It lived in GarminNet
`apps/quarc-home` until 2026-12-30.

## Watch, user and rules

- Garmin Venu 2 (`venu2`, 416x416 round AMOLED, touch plus 2 buttons, API 5.0), used with an **iPhone**.
- The user is new to Garmin development: explain Connect IQ concepts as they come up.
- This repo is **public**. `source/Secrets.mc` (the token) stays gitignored.
- Signing key: `Proton_Drive\Quarcnet_keys\garmin\developer_key.der`. Never copy it into a repo or regenerate it.
- Build output goes to `%LOCALAPPDATA%\QuarcHome\build`, never into this folder (Proton Drive makes conflict copies).
- Say something works only after it ran, and say where: simulator or watch. The simulator does not test the iPhone path.
- Check Monkey C APIs against the SDK's own docs (`%APPDATA%\Garmin\ConnectIQ\Sdks`).

## Status (update as it changes)

2026-12-30:

- The first version (on/off, brightness) **works on the watch** end to end (the user confirmed).
- Since then: lost taps fixed, own icon, colours screen, vibration, glance. **Tried in the simulator** against the pretend bulb; 5 unit tests pass. **Copied to the watch**, and the server is updated; not yet reported as tried there.
- **Not yet tried on the real bulb:** colours, white temperature, dimming in colour mode, "Bulb offline".

2026-12-31: vacuum screen added. **Tried in the simulator** against the pretend vacuum; not yet on the watch.

## What it does

- **First screen:** the power circle (or the top button) turns the bulb on/off, and takes the light's colour. Bottom left / right: brightness to the next ten down / up, never below 1%.
- **Colours** (swipe up, or tap the three dots): warm, neutral and cool white on top, six colours below. Swipe down or go back to return.
- **Vacuum** (swipe left, or tap the arrow on the right): what it is doing and its battery, *Start*/*Stop* (also the top button), *Dock*, and the suction (tap to change). A *Water* row appears while a water box is fitted. A brush or filter with 10% or less life left is named in orange. Swipe right to return.
- A tap shows at once, with a short buzz. `...` at the top means it is still on its way.
- Asks for the real state every 5 s, so it follows the Şımart app too.

| It says | Meaning |
|---|---|
| Bulb offline, Vacuum offline | The device has no power or Wi-Fi |
| Not set up | The server has no `private/vacuum.json` |
| Log in again | The Xiaomi login expired: run `vacuum-setup.mjs` again |
| Cloud error | Tuya or Xiaomi refused or could not be reached |
| Server down | Tailscale answers but the service does not |
| Update server | The server runs an older version |
| Can't reach server, No link (n) | Check Tailscale on the iPhone |
| No phone | No Bluetooth link to the iPhone |
| Bad token | `Secrets.mc` and the server's `watchToken` differ |

## Code

| Where | What |
|---|---|
| `source/Outbox.mc` | the commands still to be sent, and when an answer can be believed |
| `source/Model.mc`, `VacuumModel.mc` | what the app believes about each device; no network or screen |
| `source/Link.mc` | polls the service and sends the queue for one device |
| `source/Light.mc`, `Vacuum.mc` | each device's taps |
| `source/Api.mc` | web requests and the error words |
| `source/LightView.mc`, `LightDelegate.mc` | first screen |
| `source/Colours.mc` | colours screen |
| `source/VacuumView.mc` | vacuum screen |
| `source/Glance.mc`, `Buzz.mc`, `QuarcHomeApp.mc` | glance, vibration, entry point |
| `source/Tests.mc` | unit tests for the models |
| `config/prod`, `config/local` | server address (`monkey.jungle` / `local.jungle`) |
| `art/` | icon source; `render.ps1` makes `launcher_icon.png` |
| `dev/fake-home.mjs` | the real service with a pretend bulb and vacuum, for the simulator |

## Build, run, test

```powershell
.\watch\build.ps1 -Test            # unit tests, in the simulator
node watch\dev\fake-home.mjs       # one terminal: pretend bulb
.\watch\build.ps1 -Local -Run      # another: the app against it
.\watch\build.ps1 -Release         # for the watch
```

Install: plug the watch in and copy `quarc-home-venu2.prg` into its `GARMIN\Apps`, replacing the old one.

In the simulator, turn off **Settings > Use Device HTTPS Requirements** for the local server. It may start the app as its glance: click it. To click and screenshot it from a script: `GarminNet\scripts\simwin.ps1`.

## Things learned

- The watch asks for the state every 5 s, so a request is often in flight. The first version ignored taps then: five quick taps reached the bulb as one. Hence the queue in `Outbox.mc`.
- White and colour have separate brightness on the bulb (`bright_value_v2` and `v` in `colour_data_v2`); the service picks by `work_mode`.

## Milestones

1. [x] Service and first app: on/off and brightness, working from the watch
2. [ ] Colours and white temperature on the watch and real bulb
3. [ ] Quarc Music connection (`../music-reactive.md`)
4. [ ] The other devices: vacuum (Xiaomi) built, not yet tried on the watch; air purifier later
