# Music-reactive lighting (idea / later)

Drive the bulb from whatever Quarc Music is playing: brightness that breathes
with the bass, colour that shifts between sections, and — the end goal — a
**tight strobe locked to the kick drum**. This is a wishlist, not built yet.
It's recorded here so we pick it up with the full picture.

## The one hard constraint: latency

Everything below splits into two tiers because of *how fast the bulb can be
told to change*:

- **The current Şımart bulb is controlled through Tuya's cloud.** A command goes
  PC → internet → Tuya's servers → bulb. That's a round trip of a few hundred
  milliseconds, and Tuya rate-limits to only a handful of commands per second.
- A kick drum at 120 BPM lands **every 500 ms**; a strobe that reads as "locked"
  needs timing accurate to tens of milliseconds. The cloud simply can't hit
  that — the command would arrive a whole beat late, and you'd blow the rate
  limit in the first second.

So:

| Tier | Effect | Needs |
|---|---|---|
| **1 — Mood** | Slow brightness "breathing" with the bass, colour drifting by section | Works on the **current cloud bulb**. Slow, smoothed, ≤ ~2 commands/sec. |
| **2 — Beat-sync** | Tight strobe / flashes on the kick, fast colour hits | Needs a **local** bulb: Zigbee (via a hub on the LAN) or a Tuya bulb flashed with ESPHome/Tasmota. Local = a few ms latency, no rate limit. |

Tier 1 is doable now and still looks good. Tier 2 is the fun one and is parked
until there's a local bulb. (There's a standing reminder to resurface the
strobe idea when a Zigbee bulb shows up.)

## Where the audio gets analysed

The watch can't do this — it has no access to the audio. Neither can the bulb.
The analysis has to run **where the music actually plays: the Quarc Music
player / backend on the PC/server.** That machine has the decoded audio and
already knows the current track and playback position (it feeds that to Quarc
Remote today). The light-sync logic rides alongside it, not on the watch.

The watch's only role would be a toggle: a "music mode on/off" button that hits
a new endpoint. The reacting happens server-side.

### Two ways to find the beat

1. **Real-time** — analyse the audio as it plays: run an FFT to get the energy
   in the bass band each frame, and an onset detector to spot kicks. Simple, but
   it always lags slightly (you detect the kick just *after* it happens), which
   fights the "tight" goal.
2. **Precomputed (better for the strobe)** — analyse each track **once**,
   offline, into a "beat map": a list of kick timestamps plus band-energy values
   along the track. At play time you just follow the player's position and fire
   the light at each kick timestamp **minus** the bulb's measured latency, so the
   flash lands *on* the beat instead of after it. You know the whole song ahead
   of time, so timing can be exact.

The latency offset (how far ahead to fire) is measured once and stored as a
config value.

## How it would plug into what's here

- **Quarc Music** exposes current track + position (same feed Quarc Remote
  uses — see `backend/src/routes/remote.js` over in the Quarc Music repo).
- A small **light-sync** piece subscribes to that and drives the bulb:
  - *Tier 1, now, cloud bulb:* take a smoothed bass-energy envelope → map to
    brightness; pick a colour per section. Throttle to the cloud's limit
    (~1–2 cmd/s). This reuses Quarc Home's existing `light.mjs` (it already does
    `brightness()` and can do `colour_data_v2`). Add a `POST /api/home/music`
    (on/off) endpoint and a loop that reads the player and posts updates.
  - *Tier 2, later, local bulb:* a strobe engine that plays the precomputed beat
    map in lockstep with the player position, firing **local** light commands at
    each kick time minus the latency offset. This bypasses the Tuya cloud path
    entirely — it talks straight to the local bulb.

## Build order

1. **Mood mode on the cloud bulb** — bass → brightness (smoothed), section →
   colour, rate-limited. Fully doable with today's hardware.
2. **Beat map generator** — analyse a track once → kick timestamps + energies
   stored next to the track. Useful on its own.
3. **Strobe engine** — needs a local bulb. Play the beat map against the
   player's position, fire local commands at kick-minus-offset.

## Honest status

Today's setup (Şımart bulb + Tuya cloud) can only do **Tier 1**. The strobe
is blocked on getting a **local** bulb. Nothing here is started.
