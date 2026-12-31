# Quarc Lights

The bulb follows whatever this PC is playing: it knows the beats, flashes on
them, changes colour with the song, and stops when you pause. It works with any
player, because it listens to what goes to the speakers. Or it follows the
screen, for films and games, or does the two in turn: see *Screen glow*.

## Start

On Windows, with Python 3.12 and ffmpeg installed, and the bulb on the same
Wi-Fi as the PC:

```powershell
# once: copy the server's config.json (the Tuya keys) to %LOCALAPPDATA%\QuarcHome\
.\run.ps1 setup       # once: finds the bulb and fetches its local key
.\run.ps1             # the show, with its control page at http://127.0.0.1:4111
```

Play music. That is all. To stop, press *Stop the program* on the page, close the
window, or press Ctrl+C: each gives the bulb its own light back. Starting it a
second time only opens the page.

| Command | For |
|---|---|
| `.\run.ps1 analyze "D:\Music"` | prepare a music folder ahead of time (else each song is prepared the first time it plays, which takes a few seconds) |
| `.\run.ps1 measure` | measure this PC's delays with its camera and microphone |
| `.\run.ps1 restore` | give the bulb its own light back, if a show ended badly |

## What it does when

| You | The light |
|---|---|
| play a song from the music folder | recognises it in 2–3 s, then runs a show prepared for that song |
| pause | stops within a quarter second, glows softly, and after 4 s returns to your normal light |
| carry on | is back in step within half a second (after a pause over half a minute, about 2 s) |
| skip or jump | notices and finds the new place in 2–5 s |
| play music it does not know (a stream) | listens for 6–12 s, then follows the beat live |
| play talking, a video, anything without a steady beat | leaves your light alone (or shows your screen, with *Music, else screen*) |
| switch the lamp off at the wall | carries on without it, and picks it up again when it is back |
| switch the bulb off (watch, app, switch) | stays off |

**Songs it knows**, on the page, lists them. With **Learn new songs by listening**
on, a song it did not know is remembered after one play (its fingerprint and
beats, never the sound) and gets the full show next time. It needs at least a
minute of it, with a clear beat: talk and most films are not kept. *Forget*
removes a learned one. The title your player shows names it and
marks where one song ends and the next begins, so songs that run into each other
are kept apart. Hearing more of a song later replaces the part learned before.

## Screen glow

Three choices beside the lamp on the page:

| Choice | The lamp |
|---|---|
| Follow the music | does the shows described above |
| Follow the screen | takes the main colour of your main screen: for films and games |
| Music, else screen | does the music show while there is music it can follow, and shows the screen otherwise: in silence, with talk or game sounds, and while a song is being recognised |

In screen glow the colour always comes from the picture. How bright it is comes
from the picture, from how loud the sound is, or from a mix of the two, so that
a shot or an explosion flares up. A film or a game with a strong, steady beat
counts as music to *Music, else screen*; use *Follow the screen* for those.

| Control | Does |
|---|---|
| Film, Game, Desk work | ready-made settings; brightness stays as you set it |
| Follow the sound's loudness | left: the picture alone sets the brightness; right: the sound alone (loud is bright, quiet is dim). In silence the picture again. The volume setting makes no difference |
| Picture | the whole screen, its middle, or the window in front |
| Brightness | of screen glow alone, apart from the music show's |
| Glow on dark pictures | from nearly dark to always glowing |
| Colour strength | paler or deeper; the middle is closest to the screen |
| Softness | from following at once to changing gently (the colour, and the picture's brightness; the sound is always followed at once) |

With *Music, else screen* the page has a tab for each of the two sets of controls.

The black bars of wide films are left out. Some protected video reads as black,
and then the lamp stays dim.

The music show can use the screen too: under **Colour**, *From screen* keeps the
beats and takes the colour from the picture, for a music video.

**Controls** on the page, besides the looks:

| Control | Does |
|---|---|
| Ready-made settings | *Usual*, *Party*, *Bass*, *Chill* in one press, lit while they still hold; brightness stays as you set it |
| Flash on | every beat, every 2nd, each bar start, or the bass hits themselves |
| Bass sensitivity | for *Bass hits* and *Strobe*: from only the hardest hits to as many as three a second allows |
| Brightness follows the bass | from all flashes alike to only the bass ones shining |
| Brightness, glow between flashes, flash length | how much light, what is left between, how long it holds |
| Colour | a palette, one colour of your own, or white; changing per flash, bar or 4 bars |
| White flashes, slow colour in quiet parts | switch those off if you want |

A control the chosen look does not use is greyed out. The bass controls work on
songs the program knows, not while it follows live.

**Your own settings**, at the top of the page: *Save these settings* keeps
everything as it is now under a name, up to ten of them: what the lamp follows,
the look, colours, brightness, and all of screen glow. Press the name to have it
all back. *Edit* renames, overwrites or deletes one. The timing is not part of
it, as that belongs to the speakers. If you pressed a ready-made setting without
saving yours first, *Back to what I had before* brings yours back, also after
trying several.

**Looks:** *Auto* follows the song (slow colour in quiet parts, flashes when the
drums are in, a rise and a white hit when they come back), *Pulse* swells on
each beat, *Strobe* flashes white on the kick drum, *Calm* changes colour once a
bar. In *Auto*, a stretch where no even beat was found (free playing, some
classical and ambient pieces) gets slow colour, not flashes at odd moments.

**Timing:** if flash and beat do not feel as one, open *Timing* on the page, start
the metronome and move the nudge until they do. The nudge is kept for each output device,
because headphones and Bluetooth speakers lag more than the laptop's own.

## Flashing light

Flashing light can trigger seizures in people with photosensitive epilepsy. The
program never flashes more than three times a second and uses no pure red, but
if someone who is at risk may be in the room, use *Calm* or leave it off.

## What was measured

On one laptop and one Tuya Wi-Fi bulb (December 2026):

| | |
|---|---|
| Recognising: five places in each of 228 songs | 92 % sure and right from 3 s of sound, 97 % from 6 s; sure but wrong about 1 in 1000 |
| Where in the song it then is | within 2 ms |
| Four recordings of speech (computer voices) | the lamp is never taken over |
| Beat and downbeat model on made-up tracks with known beats | 97 % found; 4 ms average offset after correction |
| Following unknown music live (20 real songs) | 91 % of flashes on a beat when it says it is sure |
| Bulb, from command to light | about 30 ms over Wi-Fi |
| Screen glow following sound: from a sharp sound being heard to the lamp showing it | about 50 ms |
| Flashes the bulb actually shows (600 sent, watched by camera) | 97 %; 5 % arrive noticeably late. It comes in bad patches: one run of 60 lost 7 |
| Finding the place in a real song | 3 s from a standing start or after a jump, 0.4 s after a pause |
| Light against sound: a real song at low volume, with a pause and a jump, judged by camera and microphone | median −3 ms; half of all flashes between −5 and +1 ms; none while paused |

The camera and microphone have delays of their own which had to be partly
assumed, so treat the absolute figure as good to about 20 ms.

## Limits

- The bulb sometimes drops off Wi-Fi for about 20 s; the light stands still and
  is back in step afterwards. Bluetooth headphones next to it are the suspect.
  If it happens, use the speakers or move the lamp away from the laptop.
- The PC must be on the same network as the bulb, and the music must play on
  the PC. A phone's music is not heard.
- A song heard for the first time gets live following until its beat map is
  ready.
- The same recording saved twice is used once.
- Very repetitive music can be placed one repetition off. The flashes are still
  on the beat.
- Live following is much less reliable than a prepared song, especially for very
  slow music.

## Privacy

No sound and no picture of your screen is saved: screen glow makes a tiny copy
in memory, takes its colour and drops it. Fingerprints, beat maps (learned
songs under the title the player showed), settings (your saved ones too) and the bulb's key live in
`%LOCALAPPDATA%\QuarcHome`, outside this repository. The control page answers
only on this PC (127.0.0.1).

## Tests

```powershell
$env:PYTHONPATH = "."
& "$env:LOCALAPPDATA\QuarcHome\venv\Scripts\python.exe" -m unittest discover -s tests   # no hardware needed
```

See [CLAUDE.md](CLAUDE.md) for how it works and for the tests that use real
hardware.
