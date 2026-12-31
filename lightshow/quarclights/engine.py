"""Keeps the light in time with what is playing.

The states:
  idle    silence. A soft glow at first, then the bulb's own light again.
  live    sound, not (yet) recognised: beats are followed as they come.
  locked  the song is known and so is the place in it: the show prepared for it
          runs on the PC's clock. The place is checked every so often.

"Sync once": after a lock the clock does the work. A pause is remembered and
resumed at once on the next sound; a seek or another song fails the next check
and is found again.

In screen mode the state is "screen": the sound is not listened to for music and
the lamp is told what the screen shows (screen.py). In mode "both" the states are
the music ones, and the screen has the lamp whenever the music show has nothing:
silence, talk, game sounds, a song not yet recognised.

feed() and tick() are quick and belong to one thread; listen() does the slow
work (recognising, live tracking) and belongs to another.
"""
import threading
import time
from collections import deque
from dataclasses import replace

import numpy as np

from . import live, show
from .audio import SR, Loudness
from .bulb import Guard, Light

KEEP = 20.0          # seconds of audio held in memory
# RMS under which nothing is playing. Very low: what is captured can follow the
# volume slider (16 % is -28 dB here), and a pause gives plain zeros anyway.
SILENT = 3e-6
PAUSE_AFTER = 0.25   # this much silence is a pause
BREAK = 1.5          # ...but if sound is back this soon, the music ran on: a break in the song
RELEASE_AFTER = 4.0  # then the bulb gets its own light back
LATENCY = 0.0        # default: send this long before the moment the light should change
CHECK_EVERY = 1.5
RESUME_WITHIN = 30.0  # carry on at once after a pause this long; after longer, listen first
SURE = 0.45          # confidence at which a live beat grid counts
SURE_TIMES = 4       # in a row and agreeing on the tempo, before unknown sound
                     # gets the lamp (music does this, talking does not)
# Talk, films, games: the beat model takes a second of processor time a go.
TALK_AFTER = 20.0    # seconds with no clear beat after which it is asked less often...
TALK_EVERY = 6.0     # ...than every 0.7 s: this often
GLOW = Light(white=0.0, v=0.12, fade=True)
# Music, else screen:
HOLD = BREAK         # the music show keeps the lamp this long after it last had something
STALE_BEAT = 8.0     # a live beat not trusted for this long is no longer music
# Learning unknown music:
TITLE_EVERY = 2.0    # how often the player is asked what it is playing
KEEP_PAUSED = 60.0   # a paused piece with a title is waited for this long
SAME_PIECE = 6.0     # recognised, and the title unchanged this long after: it was that song
LONGEST = 600        # seconds of one piece


class Engine:
    def __init__(self, library, bulb, settings, clock=time.perf_counter, tracker=None, title=None):
        self.library, self.bulb, self.settings, self.clock = library, bulb, settings, clock
        self.tracker = tracker or live.NeuralTracker()
        self.lock = threading.RLock()
        self.guard = Guard(settings.get("max_flashes", 3.0))
        self.enabled = True

        self._ring = np.zeros(2 * int(KEEP * SR), np.float32)  # filled in place; see _take_in
        self._filled = 0
        self._end = 0.0          # time just after the newest sample
        self._sound_since = None  # time the present stretch of sound began
        self._silent_since = None
        self._loud = deque(maxlen=600)  # RMS of the last chunks

        self.state = "idle"
        self.song = None          # index in the library
        self._anchor = (0.0, 0.0)  # (time, position in song)
        self._show = None
        self._grid = None
        self._sure = 0            # confident live estimates in a row
        self._sure_period = 0.0
        self._beat_heard = -1e9   # when a trusted beat was last there
        self._no_beat_since = None  # since when no estimate was confident
        self._next_beat = 0.0     # when the beat model is asked again
        self._paused = None       # (song, position, time)
        self._epoch = 0           # changes whenever the plan is thrown away
        self._sent_until = 0.0
        self._next_listen = 0.0
        self._misses = 0
        self._candidate = None
        self._lit = False         # we have taken the bulb over
        self._release_due = None
        self.verified = False
        self.drift_ms = 0.0
        self.log = deque(maxlen=200)
        self.light = None
        self.screen_colour = None  # the screen's colour now, for the palette taken from it
        self.loudness = Loudness(SILENT)  # for screen glow that follows the sound
        self._mode = "music"      # what the lamp follows, as acted on
        self._music_at = -1e9     # when the music show last had something to show
        self._bulb_lost = None  # since when, while the bulb is unreachable
        self.watchers = set()   # queues of those who want each light as it is sent

        self._title = title       # what the player calls the music; None: ask Windows
        self._next_title = 0.0
        self._forget()

    # --- sound coming in ---

    def feed(self, t, samples):
        """Audio that was playing from time t."""
        with self.lock:
            if self.state == "screen":
                return
            self._take_in(samples)
            self._end = t + len(samples) / SR
            rms = float(np.sqrt(np.mean(np.square(samples)))) if len(samples) else 0.0
            if rms > SILENT:
                self._loud.append(rms)
                if self._sound_since is None:
                    self._sound_since = t
                self._silent_since = None
            elif self._silent_since is None:
                self._silent_since = t
            # Short silences are part of the music, so they are kept too.
            if self.settings.get("learn") and self.state == "live" and self._learned < LONGEST * SR:
                self._learning.append((t, samples))
                self._learned += len(samples)

    def _take_in(self, samples):
        """Append to the memory of the last KEEP seconds without rebuilding it."""
        keep = len(self._ring) // 2
        samples = samples[-keep:]
        if self._filled + len(samples) > len(self._ring):
            self._ring[:keep] = self._ring[self._filled - keep:self._filled]
            self._filled = keep
        self._ring[self._filled:self._filled + len(samples)] = samples
        self._filled += len(samples)

    @property
    def _audio(self):
        return self._ring[max(0, self._filled - len(self._ring) // 2):self._filled]

    def _energy(self):
        """How loud it is now against the recent loudest, 0-1."""
        if len(self._loud) < 20:
            return 1.0
        recent = list(self._loud)
        now = np.mean(recent[-25:])
        top = np.percentile(recent, 90)
        return float(np.clip((20 * np.log10(now / top + 1e-9) + 18) / 18, 0, 1))

    # --- the quick part ---

    def _watch_bulb(self, now):
        """Note every dropout in the log, with how long it lasted."""
        if self.bulb.error and self._bulb_lost is None:
            self._bulb_lost = now
            self._note(f"the bulb dropped out: {self.bulb.error}")
        elif not self.bulb.error and self._bulb_lost is not None:
            self._note(f"the bulb is back after {now - self._bulb_lost:.0f} s")
            self._bulb_lost = None

    def tick(self, now):
        with self.lock:
            self._watch_bulb(now)
            mode = self.settings.get("mode", "music")
            if mode != self._mode:
                self._switch_mode(mode, now)
            if self.state == "screen":
                return
            silent = self._silent_since is not None and now - self._silent_since >= PAUSE_AFTER
            stalled = self._sound_since is not None and now - self._end > 0.5
            if (silent or stalled) and self.state != "idle":
                self._pause(self._silent_since if silent else self._end)
            elif (self.state == "idle" and self._sound_since is not None and not stalled
                  and self._silent_since is None and self._end - self._sound_since >= 0.2):
                self._start(now)
            if self.state == "idle":
                if silent:
                    self._sound_since = None
                return
            if self.state == "locked" and self.position(now) > self.library.songs[self.song].duration - 0.1:
                self._note("end of the song")
                self._go_live(now)
            if self._music_now(now):
                self._music_at = now
            self._send_due(now)

    def _switch_mode(self, mode, now):
        """Between following the music, the screen, or music else the screen."""
        old, self._mode = self._mode, mode
        if "screen" in (old, mode):  # the music states were left alone, or will be: start afresh
            self.state = "screen" if mode == "screen" else "idle"
            self._forget()
            self._grid = self._paused = self._candidate = self._sound_since = self._silent_since = None
            self.verified = False
            self._plan_changed(now)
        # With nothing left to drive it, the lamp is given back; music takes it again when it plays.
        self._release_due = now if mode == "music" and not self._music_now(now) else None

    def _music_now(self, now):
        """Whether the music show has something to show."""
        if self.state == "locked":
            return self._show is not None
        return self.state == "live" and self._grid is not None and now - self._beat_heard < STALE_BEAT

    def screen_has_lamp(self, now=None):
        """Whether the lamp is to show the screen at this moment."""
        with self.lock:
            if self.state == "screen":
                return True
            now = self.clock() if now is None else now
            return self._mode == "both" and not self._music_now(now) and now - self._music_at > HOLD

    def show_screen(self, light, seen=None):
        """What the screen shows now. True if it went out."""
        with self.lock:
            return self.enabled and self.screen_has_lamp() and self._send(light, self.clock(), seen)

    def hear(self, t, samples, rate=SR):
        """The same sound as feed() gets, but the moment it comes, for how loud
        it is. Called on the capture's own thread: nothing here may wait."""
        self.loudness.feed(t, samples, rate)

    def sound(self, now):
        """How loud it is, 0-1, or None for silence (see audio.Loudness)."""
        with self.lock:
            return self.loudness.take(now)

    @property
    def busy(self):
        """Whether lights are being sent, so the bulb should be kept wide awake."""
        return self.state != "idle" or (self._mode == "both" and self._lit)

    def position(self, now):
        t, pos = self._anchor
        return pos + (now - t)

    def _delay(self):
        """Seconds to add to a cue's time to get the time to send it."""
        s = self.settings
        return (s.get("offset_ms", 0) - s.get("latency_ms", 1000 * LATENCY)) / 1000

    def _send_due(self, now):
        if not self.enabled:
            return
        delay = self._delay()
        start, end = self._sent_until, now
        if end <= start:
            return
        self._sent_until = end
        if self._mode == "both" and not self._music_now(now):
            return  # the screen's
        if self.state == "locked" and self._show:
            due = self._show.cues(self.position(start - delay), self.position(end - delay))
        elif self._grid:
            due = show.live_cues(self._grid, self.settings, start - delay, end - delay, self._energy())
        else:
            return
        if due:  # if several came due at once (we were busy), only the last matters
            self._send(self._tinted(due[-1][1]), now)

    def _tinted(self, light):
        """With the palette taken from the screen: the show's timing and
        brightness, the screen's colour."""
        colour = self.screen_colour
        if self.settings.get("palette") != "screen" or colour is None or light.white is not None:
            return light
        return replace(light, h=colour.h, s=colour.s)

    def _send(self, light, now, shown=None):
        """True if the light went to the bulb. `shown`: what to tell the page,
        where that is not what the lamp is told."""
        self.guard.per_second = self.settings.get("max_flashes", 3.0)
        if not self.guard.allows(light, now):
            return False
        self._tell(shown or light)  # the page shows the show even while the bulb is away
        if not self.bulb.show(light):
            return False
        self._lit = True
        return True

    def _tell(self, light):
        self.light = light
        for watcher in tuple(self.watchers):
            if not watcher.full():
                watcher.put_nowait(light)

    def _plan_changed(self, now):
        self._epoch += 1
        self._sent_until = now

    def _start(self, now):
        """Sound again."""
        self._release_due = None
        self._plan_changed(now)
        self._misses, self._candidate, self.verified = 0, None, False
        self._next_listen = self._sound_since + 1.2
        paused = self._paused
        if paused and now - paused[2] < RESUME_WITHIN:
            song, position, silent_from = paused
            gap = self._sound_since - silent_from
            if gap < BREAK:
                position += gap
            if position < self.library.songs[song].duration - 3:
                # Most likely the same song goes on: carry on at once, check soon.
                self._lock_on(song, (self._sound_since, position), now)
                self._note("resumed")
                return
        self.state, self._grid = "live", None
        self._sure = SURE_TIMES if now - self._beat_heard < RESUME_WITHIN else 0

    def _pause(self, at):
        if self.state == "locked":
            self._paused = (self.song, self.position(at), at)
            self._note(f"paused at {self.position(at):.1f} s")
        else:
            self._note("silence")
        self.state, self._grid, self._sound_since = "idle", None, None
        self._plan_changed(self.clock())
        if not (self.enabled and self._lit):
            return
        if self._mode != "both":
            self._send(GLOW, self.clock())
            self._release_due = self.clock() + RELEASE_AFTER
        elif self.clock() - self._music_at < 1:  # not left on a flash until the screen takes over
            self._send(GLOW, self.clock())

    def _lock_on(self, song, anchor, now):
        if self.state == "locked" and song != self.song:
            self._grid = None  # it belonged to other music
        if song != self.song or self._show is None:
            beatmap = self.library.beatmap(song, compute=False)
            self._show = show.MapShow(beatmap, self.settings, seed=song) if beatmap else None
        self.state, self.song, self._anchor = "locked", song, anchor
        self._misses = 0
        self._plan_changed(now)

    def _go_live(self, now):
        self.state, self._grid, self.verified = "live", None, False
        self._sure = 0
        self._paused = None
        self._candidate, self._misses = None, 0
        self._next_listen = now
        self._plan_changed(now)

    def _note(self, text):
        self.log.append((time.time(), text))

    def note(self, text):
        with self.lock:
            self._note(text)

    # --- the slow part ---

    def listen(self, now=None):
        """Recognise, check or track, whichever is due. Call often."""
        now = self.clock() if now is None else now
        if self._release_due and now >= self._release_due:
            self.release()
        self._follow_title(now)
        with self.lock:
            if self.state == "idle":
                quiet_since = self._silent_since or self._end
                if now - quiet_since > BREAK:  # what comes next may well be music
                    self._no_beat_since, self._next_beat = None, 0.0
                if self._learning and now - quiet_since > (KEEP_PAUSED if self._piece else 1.5):
                    self._keep_piece()
                return
            if self.state == "screen":
                return
            need = None
            if self.state == "locked":
                known = self.library.beatmap(self.song, compute=False)
                if self._show is None or (known and "bass" not in known and self.library.songs[self.song].path):
                    need = self.song
        if need is not None:
            self.library.beatmap(need)  # takes a few seconds the first time
            self.library.add_bass(need)
            with self.lock:
                if self.state == "locked" and self.song == need:
                    self._show = show.MapShow(self.library.beatmap(need), self.settings, seed=need)
                    self._plan_changed(self.clock())
            return

        with self.lock:
            if now < self._next_listen or self._sound_since is None:
                return
            epoch, state = self._epoch, self.state
            heard = min(self._end - self._sound_since, len(self._audio) / SR)
            if heard < 1.2:
                return
            snapshot, end = self._audio.copy(), self._end
            self._next_listen = now + (CHECK_EVERY if state == "locked" and self.verified else 0.7)

        def last(seconds):
            y = snapshot[-int(min(seconds, heard) * SR):]
            return y, end - len(y) / SR

        if state == "locked":
            self._check(epoch, now, last)
        else:
            self._search(epoch, now, last, heard, snapshot, end)

    def _check(self, epoch, now, last):
        """Are we still where we think we are?"""
        y, t0 = last(3.0)
        with self.lock:
            if epoch != self._epoch:
                return
            song, expected = self.song, self.position(t0)
        found = self.library.match(y)
        agrees = found and found.song == song and abs(found.position - expected) < 0.6 and found.score >= 8
        if not agrees:  # a repeated chorus fits elsewhere too: ask about this spot only
            here = self.library.match(y, only=song, near=expected, tolerance=0.6)
            if here and here.score >= 10:
                if not (found and found.certain and found.score > 2 * here.score):
                    found, agrees = here, True
        with self.lock:
            if epoch != self._epoch:
                return
            if agrees:
                error = found.position - expected
                self.drift_ms = error * 1000
                self.verified, self._misses = True, 0
                t, pos = self._anchor
                if abs(error) > 0.08:
                    self._anchor = (t, pos + error)
                    self._plan_changed(self.clock())
                else:
                    self._anchor = (t, pos + 0.4 * error)
                return
            if found and found.certain:
                self._note(f"now at {self.library.songs[found.song].name}, {found.position:.0f} s")
                self._lock_on(found.song, (t0, found.position), self.clock())
                self.verified = True
                return
            self._misses += 1
            self._next_listen = now + 0.5
            # Unchecked (just resumed): doubt it sooner.
            if self._misses >= (3 if self.verified else 2):
                self._note("lost the song")
                self._go_live(self.clock())

    def _search(self, epoch, now, last, heard, snapshot, end):
        y, t0 = last(8.0)
        found = self.library.match(y) if heard >= 2.0 else None
        if found and not found.certain and len(y) > 4 * SR:
            shorter, t1 = last(3.5)  # the newest part alone, if older sound muddies it
            other = self.library.match(shorter)
            if other and other.certain:
                found, t0 = other, t1
        with self.lock:
            if epoch != self._epoch:
                return
            if found and found.plausible:
                anchor = (t0, found.position)
                same = (self._candidate and self._candidate[0] == found.song
                        and abs((self._candidate[1][1] - self._candidate[1][0]) - (anchor[1] - anchor[0])) < 0.15)
                if found.certain or same:
                    self._note(f"recognised {self.library.songs[found.song].name} at {found.position:.0f} s")
                    self._lock_on(found.song, anchor, self.clock())
                    self.verified = True
                    if self._piece is None:  # no titles to go by
                        self._forget()
                    else:  # the title will tell whether what was collected is another piece
                        self._recognised = (self.clock(), t0)
                    return
                self._candidate = (found.song, anchor)
        if now < self._next_beat:
            return
        recent = snapshot[-int(min(heard, 12.0) * SR):]
        # The beat model hears quiet sound badly: give it the same level at any volume.
        recent = recent * (0.1 / max(SILENT, float(np.sqrt(np.mean(np.square(recent))))))
        grid = self.tracker.estimate(recent, end)
        with self.lock:
            if epoch != self._epoch or self.state != "live":
                return
            trusted = self._sure >= SURE_TIMES
            clear = bool(grid and grid.confidence >= SURE)
            self._no_beat_since = None if clear else self._no_beat_since or now
            if not clear and not trusted and now - self._no_beat_since > TALK_AFTER:
                self._next_beat = now + TALK_EVERY
            if clear:
                agrees = abs(grid.period / self._sure_period - 1) < 0.05 if self._sure else False
                self._sure = SURE_TIMES if trusted else self._sure + 1 if agrees else 1
                self._sure_period = grid.period
                if self._sure >= SURE_TIMES:
                    self._beat_heard = self.clock()
                    self._grid = grid
            elif trusted:  # already music: a vague stretch only slows the show down
                self._grid = grid or self._grid
            else:
                self._sure = 0

    # --- learning unknown music ---

    def _forget(self):
        """Drop what was collected."""
        self._learning, self._learned = [], 0  # [(time, samples)] of unrecognised music
        self._piece = None        # the title it was playing under
        self._next_piece = None   # (title, when first seen): believed when seen twice
        self._recognised = None   # (when, time in the sound) a known song was recognised

    def _follow_title(self, now):
        """The player's title tells where one piece ends and the next begins,
        also with no pause between them."""
        if not self._learning or now < self._next_title:
            return
        self._next_title = now + TITLE_EVERY
        if self._title is None:
            from .capture import now_playing_title
            self._title = now_playing_title
        title = self._title()
        with self.lock:
            if not self._learning:
                return
            if title and self._piece and title != self._piece:
                if self._next_piece and self._next_piece[0] == title:
                    self._keep_piece(self._began(self._next_piece[1]))
                    self._piece = title
                else:
                    self._next_piece = (title, now)
                return
            self._next_piece = None
            self._piece = self._piece or title
            if self._recognised and now - self._recognised[0] > SAME_PIECE:
                self._forget()  # the same title all along: it was this known song

    def _began(self, seen):
        """Where in the sound the piece with the new title began: at the last
        break in what was collected, else about when the title showed."""
        began, ended = seen - TITLE_EVERY / 2, None
        for t, x in self._learning:
            if ended is not None and t - ended > 0.5 and seen - 10 < t <= seen + 1:
                began = t
            ended = t + len(x) / SR
        return min(began, self._recognised[1]) if self._recognised else began

    def _keep_piece(self, before=None):
        """Learn what was collected up to `before`; the rest belongs to what
        follows."""
        done = [c for c in self._learning if before is None or c[0] < before]
        rest = [] if before is None or self._recognised else self._learning[len(done):]
        name = self._piece
        self._forget()
        self._learning, self._learned = rest, sum(len(x) for _, x in rest)
        loud = [i for i, (_, x) in enumerate(done) if len(x) and float(np.sqrt(np.mean(np.square(x)))) > SILENT]
        if not loud or self._beat_heard < done[loud[0]][0]:
            return  # silence, or never a beat to trust: talk, a film
        y = np.concatenate([x for _, x in done[loud[0]:loud[-1] + 1]])
        if len(y) >= 60 * SR:
            self._learn(y, name)

    def _learn(self, y, name):
        def work():
            called = name or time.strftime("Heard %d %b %H:%M")
            if self.library.learn(y, called):
                self._note(f"learned {called}")

        threading.Thread(target=work, daemon=True).start()

    # --- control ---

    def release(self):
        """Give the bulb its own light back."""
        with self.lock:
            self._release_due = None
            lit, self._lit = self._lit, False
            self._tell(None)
        if lit:
            try:
                self.bulb.release()
            except OSError as error:
                self._note(f"bulb: {error}")

    def set_enabled(self, on):
        with self.lock:
            self.enabled = on
            self._plan_changed(self.clock())
        if not on:
            self.release()

    def settings_changed(self):
        """The look or the palette changed: redo the prepared show."""
        with self.lock:
            self._show = None
            self._plan_changed(self.clock())

    def status(self):
        with self.lock:
            now = self.clock()
            out = {"state": self.state, "enabled": self.enabled, "verified": self.verified, "lit": self._lit,
                   "screen": self.enabled and self.screen_has_lamp(now),
                   "drift_ms": round(self.drift_ms), "bulb_error": self.bulb.error,
                   "songs": len(self.library.songs), "flashes_dropped": self.guard.dropped,
                   "log": [[t, text] for t, text in list(self.log)[-12:]]}
            if self.state == "locked":
                song = self.library.songs[self.song]
                beatmap = self.library.beatmap(self.song, compute=False)
                out.update(song=song.name, position=round(self.position(now), 2), duration=round(song.duration, 1),
                           bpm=beatmap["bpm"] if beatmap else None, preparing=beatmap is None,
                           bass_per_minute=self._show.bass_per_minute if self._show else None)
            elif self.state == "live" and self._grid:
                out.update(bpm=round(60 / self._grid.period, 1), confidence=round(self._grid.confidence, 2))
            light = self.light
            out["light"] = None if light is None else {
                "h": light.h, "s": light.s, "v": light.v, "white": light.white, "fade": light.fade}
            return out
