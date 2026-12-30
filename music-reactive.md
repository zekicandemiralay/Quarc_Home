# Music-reactive lighting

**Built:** [lightshow/](lightshow/) (Quarc Lights) runs on the PC, listens to
what goes to the speakers and keeps the bulb in time with it.

This file used to hold the plan. What turned out differently:

| Planned | Found |
|---|---|
| Beat-sync needs a Zigbee or re-flashed bulb, because Tuya's cloud is too slow | The same Wi-Fi bulb can be driven **over the local network**: about 30 ms, up to 16 changes a second. The local key comes from Tuya's cloud once. No new hardware |
| Follow Quarc Music's track and position | Listening to the speakers works with any player, shows pauses and track changes by itself, and needed no change to Quarc Music |
| Real-time analysis lags; precompute beat maps | Both: prepared maps for known songs (found by fingerprint), and prediction of the next beats for unknown music |

The server on `quarcnet0` still uses Tuya's cloud for the watch: that works
away from home. The light show needs the PC on the same network as the bulb.

Still open: a "music mode" switch on the watch, and music that plays on the
phone instead of the PC.
