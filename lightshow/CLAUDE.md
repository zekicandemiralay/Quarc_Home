# lightshow (Quarc Lights)

Beat-synced light for what this PC plays. User-facing description: `README.md`.

## Layout

| File | Does |
|---|---|
| `quarclights/capture.py` | WASAPI loopback of the speakers, timestamped 22 kHz chunks; `listener` gets them raw, sooner |
| `quarclights/audio.py` | decoding music files; `Loudness`, how loud it is now, for screen glow |
| `quarclights/fingerprint.py` | landmark hashes: which song, and where in it |
| `quarclights/analyze.py` | beat map: Beat This! beats and downbeats, onset nudge, repair of half and stray beats, kick strength, bar energy |
| `quarclights/live.py` | beat tracking for unknown music (`NeuralTracker` is used; `CombTracker` is the compared alternative) |
| `quarclights/library.py` | cached fingerprints and beat maps; learning |
| `quarclights/show.py` | beat map or live grid -> timed `Light`s; the looks |
| `quarclights/engine.py` | states idle / live / locked, pause and resume, when to send |
| `quarclights/bulb.py` | LAN driver and the flash-rate `Guard` |
| `quarclights/screen.py` | screen glow: a 64 x 36 copy of the screen -> the lamp's colour; brightness with the sound |
| `quarclights/app.py`, `web.py`, `web/index.html`, `__main__.py` | threads, control page, commands |
| `quarclights/measure.py` | delays, by camera and microphone |
| `quarclights/metronome.py` | the calibration "song" |

Python lives in `%LOCALAPPDATA%\QuarcHome\venv` (not in this synced folder).
Set `PYTHONDONTWRITEBYTECODE=1` so no `__pycache__` lands here.

## Why it is built this way

- **Loopback, not Quarc Music integration:** works with every player, gives
  pause and track change for free, and needs no change to Quarc Music. The
  Windows media session on this PC reports no position, so it cannot sync.
- **Sync once:** after recognising a song the PC's clock runs the show. The
  place is re-checked every 1.5 s, which costs about 15 ms.
- **Captured loudness follows the volume slider** (measured: 16 % = -28 dB on
  the laptop speakers). No fixed level may assume full volume: silence is
  `SILENT = 3e-6`, and sound is scaled to 0.1 RMS before matching, tracking
  and learning. At 1e-4 the metronome's gaps read as pauses and nothing lit.
- **Short silences:** sound back within 1.5 s means the music ran on (a break in
  the song), not that it was paused. After a pause over 30 s it listens before
  carrying on, as something else may be playing.
- **Unknown sound must earn the lamp:** four confident estimates in a row that
  agree on the tempo. Speech gets a few confident guesses but not that.
- **Twins:** two files of one recording tie and are never recognised, so one is
  dropped from the index (10 % shared fingerprints at one offset, twice; real
  twins share 20-36 %, strangers 1 %).
- **The model's beats are repaired** (`repair`, on analysis and on load, so no
  cache has to be rebuilt): some songs had half beats counted in places
  (Clarity: 250 BPM) or a beat split in two by an extra one. Bars that are still
  uneven are shown calm (`show.uneven`): flashes there look random.
- **`final0` offline, `small0` live:** on 20 real songs both scored F 0.77 when
  only hearing the past, and `small0` is 2.5x faster. The comb filter scored
  0.59 (`tests/eval_live.py`). librosa's tracker scored 0.74 on beats (0.97 for
  `final0`) and finds no downbeats.

## Settings

`show.Style` turns them into numbers; `app.SHOW_SETTINGS` lists those that
redraw the show. The defaults are the show the user first liked: a test run over
the whole library sent the same commands before and after the controls came.
`max_flashes` is capped at 3.

`App.change` checks everything first and takes all or none. The file is written
beside the old one and then swapped in (`paths.save_settings`): written in place,
it was found half-written in 46 of 122 reads while a slider was dragged, and a
program ended at such a moment would have lost every setting.

**The user's own settings** (`settings["saved"]`, ten at most) each hold
`app.KEPT`. A new setting on the page must be in `SHOW_SETTINGS`, `SCREEN_SETTINGS`
or `KEPT`, or it is lost when a saved one is chosen; a test compares. The page
applies one like any other change, so it is checked the same way. *Back to what I
had before* is the page's own (localStorage): the settings as they were before the
first ready-made or saved one was picked since something was last set by hand.

**Which bass hits flash** (`Style.bass_hits`): a map keeps every low onset
(`bass`, weak ones too). They are ranked by strength, then bar start, then beat,
with equals spread over the bars, and `bass_sense` sets how far down the list to
go: from one per 3 s to all that fit under the limit. A threshold on the strong
onsets alone, the first try, gave the same show at 50 % and 100 %. Older maps
get `bass` added when first played (`library.add_bass`, about 1 s a song).

## Learning

The player's title (Windows media session, ~8 ms to ask) is asked every 2 s
while unknown music is collected. A title seen twice that differs ends the
piece; a pause does not (60 s are waited). Without a title, 1.5 s of silence
ends it, as before. A longer hearing replaces a part learned earlier
(`library.learn`): the part's prints are emptied, not removed, because songs are
held by number. `library.forget` empties them the same way, and only for
`learned-` keys.

A piece in which no beat was ever trusted is not learned (`_keep_piece`): talk
and films with a title were.

**The beat model is heavy** (about 1 s of processor time a go, every 0.7 s: a
film kept a whole core busy). After `TALK_AFTER` without one confident estimate
it is asked every `TALK_EVERY` only; one confident estimate, or a silence longer
than `BREAK`, makes it eager again.

## Starting and ending

- **One program, one bulb:** `web.Server` turns `allow_reuse_address` off. With
  it on, Windows lets a second program take the same port, and two shows fight
  over the bulb. A second start finds the first by its page and opens that.
- **Closing the window** kills a program without a word: `at_close` uses the few
  seconds Windows allows to give the lamp back.
- The page is opened only if none from last time calls within 2.5 s.

## The page

- **No accent colour:** screen glow looks at the page too when it is in front.
  Only the drawn lamp and the small palette dots have colour. Checked by feeding
  the page's own picture back: any colour fades to grey within two looks.
- `PALETTES` there must equal the one in `show.py` (a test compares them).
- It polls every 0.4 s, and lets go of its connections while hidden: a browser
  allows six to one address, and forgotten tabs would use them up.
- Edits show at once and are sent one after the other, so that a dragged slider
  neither jumps back nor ends on an older value.
- Routes: `GET /api/status`, `/api/songs`, `/api/light`; `POST /api/settings`,
  `/api/enabled`, `/api/metronome`, `/api/forget`, `/api/save`, `/api/rename`,
  `/api/unsave`, `/api/quit`.

## Screen glow

`settings["mode"] == "screen"` puts the engine in state `screen`: sound is not
listened to for music, `App._look` feeds `engine.show_screen` (12 times a second,
4 while the picture is still), and the lights go through the same `Guard`. The colour is the
most present hue, not the average (which turns to mud). A GDI `StretchBlt` read
takes about 20 ms on this PC; no extra package is needed. The same look feeds
the music show's *From screen* palette (`engine.screen_colour`).

The page is told the screen's colour (`Glow.seen`), the lamp the corrected one.

**Music, else screen** (`mode == "both"`): the engine keeps the music states and
`screen_has_lamp` is true once the show has had nothing for `HOLD` (1.5 s, so a
break in a song does not hand the lamp over). "Nothing": silence, no prepared
show yet, or a live beat not trusted for `STALE_BEAT`. A pause sends the soft
`GLOW` but does not release the lamp.

**Following the sound** (`screen_sound`): `audio.Loudness` is relative to what
was loud lately, so the volume slider makes no difference; after 1.5 s of true
silence the picture alone counts. It is fed from the capture callback's raw
10 ms blocks (`Engine.hear`): resampled sound comes some 35 ms later, soxr
holding it. `_look` listens every 20 ms; lights go at most every `SPACING`, a
sudden brightening sooner. Waiting for a turn of 80 ms, as at first, cost 50 ms
on average. Measured (`tests/e2e_glow.py`): command 20-40 ms after the PC has the
sound, lamp half way up after about 100 ms, the sound heard after about 50.

**The limiter counts a rise from the lowest point since the last flash**, not one
step: brightness that follows sound climbs in small steps.

## The bulb (learned by measuring; do not rediscover)

LAN protocol 3.5 with a local key that `setup` gets from Tuya's cloud.

- **DP 28** (`control_data`) is the fast path: `{0 jump|1 fade}hhhhssssvvvvbbbbtttt`.
  About 30 ms to light, works in white and colour mode, nothing stored.
- DP 28 and 27 promise **no reply** (most are answered, but not each: 121 to 164
  changes): send with `nowait=True` or wait 3 s.
- Unread replies pile up: drain the socket after sending. `status()` on that
  connection returns old news; read over a fresh connection.
- A bulb that is **off ignores DP 28**, so off is respected for free.
- Re-sending DP 21-24 cancels a preview: that is how the light is given back.
- A heartbeat every 100 ms during a show keeps its Wi-Fi awake (late flashes
  from ~7 % to under 2 %). At 30 ms it drops the connection.
- Even so it has bad patches: ten runs of 60 flashes lost 0-7 each (3 % in all,
  5 % late), the same with the first driver. Compare drivers over several
  alternating runs; one run proves nothing.
- In normal use it is never quiet for more than 0.35 s. After `STUCK` (0.7 s) with
  no answer, changes are held back: they would all arrive together later, off the
  beat. After 3 s it counts as gone. Only time in which it is being asked counts:
  a change left unanswered just before a pause once read as a dropout after it.
- Neither fast sending (16 changes a second) nor handing the lamp back makes it
  drop the connection: no drop in either test. The drops are its own Wi-Fi.
- Connecting to an unreachable bulb takes 2 s: `LanBulb` does it on its own
  thread. Nothing on the conductor or listener thread may wait for the bulb.

- **Dropouts of ~20 s** (the bulb does not even answer ping; the router does):
  seen with Bluetooth headphones playing and a wireless mouse on, next to the
  bulb. With both off, 4 x 75 s at show message rates gave none. Bluetooth is
  the suspect, not yet proven by switching them back on. The show logs each one.
- **Colour and brightness, measured by webcam** (exposure locked; its white
  balance is not, so tints are rough). White light is 3.6 x the coloured light
  at the same setting and **cannot go dim**: at 1 % it gives 0.015 (coloured:
  0.0009), about as much as blue or orange at 50 %. Coloured light follows the
  setting nearly in a line. The bulb corrects colours partly itself: HSV hue 30
  gives green 0.29 of red (a linear lamp 0.50, a screen's orange 0.22). Its blue
  is strong: a mix needs about half the blue a screen would.
- **The bulb's own fade takes 0.3 s** (half done after about 0.25 s; a jump is
  done in under 0.1 s).
- **Short lags are the router's channel and the PC's band.** With 2.4 GHz on a
  crowded channel 1, 1 ping in 10 to the bulb took over 130 ms and 14 % were
  slower than 0.1 s or lost, while the router's own stayed at 4 ms. On the
  emptiest channel (13), PC on 5 GHz: 13 ms and 0.7 %. Changing the router left
  the PC on 2.4 GHz for an hour (10 % then): check the PC's band before
  comparing. Ping router and bulb side by side before blaming the program.
- **It cannot play a show on its own.** DP 25 (scene) loops by itself, but a
  step lasts `(105 - speed) * 0.1` s: 0.5 s at least, in 0.1 s steps, so it
  cannot hold a tempo. Stock firmware takes no timed list.

## Timing

A cue for the moment `t` of the captured sound is sent at
`t + offset_ms - latency_ms`. `offset_ms` is kept per output device (`nudges`). `latency_ms` = bulb delay - speaker delay, here
about -25 (negative: the speakers are slower than the bulb). It is in
`%LOCALAPPDATA%\QuarcHome\lights.json`.

The page is **pushed** each light as it is sent (`/api/light`, server-sent
events). It used to ask for the status some 9 times a second, so a 0.1 s flash
showed late or not at all. The lamp on screen is what the bulb was told, not
what the bulb did: a flash lost on the Wi-Fi still shows there.

## Testing

- `python -m unittest discover -s tests`: no hardware, no neural model.
- `python tests/sim.py [folder] [seed]`: play/pause/jump/next on real songs in
  simulated time; reports how far flashes are from the beat.
- `python tests/eval_live.py [folder] [n]`: the live trackers on real songs.
- `python tests/e2e_hardware.py [song] [volume]`: **real speakers and bulb**,
  judged by camera and microphone. Default volume 0.05 is about the least the
  laptop microphone picks up (below ~0.04 it hears nothing).
- `python tests/e2e_glow.py [song] [volume]`: **takes over the screen** (a plain
  window, ~80 s), plays game-like sounds and a song, and watches the lamp: sound
  following, its delays, and "music, else screen".
- `python -m quarclights measure`: **takes over the screen** to flash it.

Camera timing: it gives a frame every 32 ms and delivers it late. Interpolate
between frames, average many changes at random moments, and measure the lag
with the screen. The bulb stands in front of the screen, so **switch the bulb
off** for the screen test (`measure.in_the_dark`).

## Keep true

- Sound is never written to disk.
- Keys, ids and tokens stay in `%LOCALAPPDATA%\QuarcHome`: the repository is public.
- The `Guard` stays last before the bulb, whatever the show logic does.
- The page stays on 127.0.0.1.

## Ideas not built

A "music mode" switch on the watch; starting with Windows; hearing music that
plays on the phone (would need Quarc Music to report position).
