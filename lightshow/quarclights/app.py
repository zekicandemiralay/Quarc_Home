"""The running program: capture, engine and bulb, on their threads.

The conductor thread must never wait: it takes in sound and sends the light
changes on time. The listener thread does the thinking. A third looks at the
screen, when the lamp or its colours come from there.
"""
import os
import math
import threading
import time
import traceback

import numpy as np

from . import engine, metronome, paths, screen, show
from .audio import SR


# The settings that change what the show looks like.
SHOW_SETTINGS = ("look", "palette", "hue", "colour_every", "white_flashes", "flash_on", "bass_sense",
                 "bass_punch", "glow", "flash_length", "calm_parts", "intensity", "max_flashes")
# Screen glow reads these at every look.
SCREEN_SETTINGS = ("screen_smooth", "screen_brightness", "screen_floor", "screen_colour", "screen_area",
                   "screen_sound")
# What a saved setting holds: all of the page but the timing (that belongs to the
# speakers) and learning.
KEPT = ("mode", *(k for k in SHOW_SETTINGS if k != "max_flashes"), *SCREEN_SETTINGS)
MOST_SAVED = 10


class App:
    def __init__(self, library, bulb, settings, capture):
        self.library, self.bulb, self.settings, self.capture = library, bulb, settings, capture
        self.engine = engine.Engine(library, bulb, settings)
        capture.listener = self.engine.hear
        self.loading = None  # (done, total) while the library is being read
        self._stop = threading.Event()
        self._tick = threading.Event()  # set: stop the metronome
        self._metronome = None
        self._threads = []
        self._device = None
        self._changing = threading.Lock()

    def _follow_device(self):
        """Each output has its own delay, so its own nudge."""
        if self.capture.device != self._device:
            self._device = self.capture.device
            nudges = self.settings.setdefault("nudges", {})
            # The first device seen takes over a nudge set before nudges were per device.
            self.settings["offset_ms"] = nudges.get(self._device, 0 if nudges else self.settings.get("offset_ms", 0))

    def start(self):
        for work in (self._conduct, self._listen, self._look, self._prepare):
            thread = threading.Thread(target=work, daemon=True, name=work.__name__.strip("_"))
            thread.start()
            self._threads.append(thread)

    def _prepare(self):
        def progress(done, total):
            self.loading = (done, total)
        try:
            import torch
            # Leave cores free: a song's beat map may be worked out during a show,
            # and the thread that sends the flashes must not have to wait.
            torch.set_num_threads(max(2, (os.cpu_count() or 4) // 3))
            self.library.load(progress)
            sound, beatmap = metronome.make()
            self.library.add_builtin(metronome.KEY, metronome.NAME, sound, beatmap)
            self.engine.tracker.estimate(np.zeros(5 * SR, np.float32), 5.0)  # load the model now, not mid-song
            self.bulb.connect()
        except Exception:
            traceback.print_exc()
        self.loading = None

    def _conduct(self):
        while not self._stop.is_set():
            try:
                self._follow_device()
                for t, samples in self.capture.read():
                    self.engine.feed(t, samples)
                self.engine.tick(time.perf_counter())
                self.bulb.keep_alive(busy=self.engine.busy)
            except Exception:
                traceback.print_exc()
                time.sleep(1)
            # Cues need millisecond timing; the rest does not, and the laptop's battery minds.
            time.sleep(0.004 if self.engine.state in ("live", "locked") else 0.02)

    def _listen(self):
        while not self._stop.is_set():
            try:
                if self.loading is None:
                    self.engine.listen()
            except Exception:
                traceback.print_exc()
                time.sleep(1)
            time.sleep(0.05)

    def _look(self):
        """Look at the screen: for screen glow, and for a music show that takes
        its colours from it. With the sound followed too, its loudness is heard
        50 times a second, so that a bang is not late."""
        picture = glow = blind_since = None
        look_at, lit_at = 0.0, time.perf_counter()
        while not self._stop.is_set():
            started = time.perf_counter()
            pause = 0.2
            try:
                lamp = self.engine.screen_has_lamp(started)
                colours = not lamp and self.engine.state != "idle" and self.settings.get("palette") == "screen"
                if not (self.engine.enabled and (lamp or colours)):
                    glow = blind_since = self.engine.screen_colour = None
                    lit_at = started
                else:
                    if glow is None:
                        glow, look_at = screen.Glow(), 0.0
                    picture = picture or screen.Screen()
                    if started >= look_at:
                        pixels = picture.grab(self.settings.get("screen_area", "whole"))
                        if pixels is None:  # locked: after a while the lamp gets its own light back
                            blind_since = blind_since or started
                            if lamp and started - blind_since > 5:
                                self.engine.release()
                                glow, blind_since = None, started
                        else:
                            blind_since = None
                            if pixels.max() > 0.02:
                                if started - lit_at > 20:
                                    self.engine.note(f"the screen read as black for {started - lit_at:.0f} s "
                                                     "(protected video cannot be followed)")
                                lit_at = started
                            glow.look(pixels, started, self.settings)
                            look_at = started + glow.pause(started) - 0.01
                    if glow and glow.tint is not None and not blind_since:
                        follows = lamp and self.settings.get("screen_sound", 0.5) > 0
                        sound = self.engine.sound(started) if follows else None
                        light = glow.light(started, self.settings, sound)
                        if not lamp:
                            self.engine.screen_colour = glow.current
                            glow.missed()  # the lamp has not had it
                        else:
                            if light and not self.engine.show_screen(light, glow.seen):
                                glow.missed()
                            pause = screen.LISTEN if follows else glow.pause(started)
            except Exception:
                traceback.print_exc()
                picture = None
                time.sleep(1)
            time.sleep(max(0.01, pause - (time.perf_counter() - started)))

    # --- calibration by eye ---

    def metronome_playing(self):
        return bool(self._metronome and self._metronome.is_alive())

    def play_metronome(self, on, volume=0.35):
        if not on:
            self._tick.set()
            return
        if self.metronome_playing():
            return
        self._tick.clear()

        def play():
            import pyaudiowpatch as pyaudio
            sound, _ = metronome.make()
            pa = pyaudio.PyAudio()
            out = pa.open(format=pyaudio.paFloat32, channels=2, rate=SR, output=True)
            step = SR // 10
            for i in range(0, len(sound), step):
                if self._tick.is_set() or self._stop.is_set():
                    break
                out.write(np.repeat(sound[i:i + step] * volume, 2).astype(np.float32).tobytes())
            out.stop_stream()
            out.close()
            pa.terminate()

        self._metronome = threading.Thread(target=play, daemon=True)
        self._metronome.start()

    # --- for the web page ---

    def status(self):
        out = self.engine.status()
        out["loading"] = self.loading
        out["metronome"] = self.metronome_playing()
        out["device"] = self.capture.device
        out["settings"] = {k: self.settings[k]
                           for k in (*SHOW_SETTINGS, "offset_ms", "latency_ms", "learn", "mode", *SCREEN_SETTINGS)}
        out["saved"], out["kept"], out["most_saved"] = self.settings["saved"], KEPT, MOST_SAVED
        return out

    def change(self, changes):
        """Settings from the web page, checked."""
        def one_of(*names):
            return lambda v: v if v in names else None

        def within(low, high, kind=float):
            return lambda v: kind(min(high, max(low, float(v)))) if math.isfinite(float(v)) else None

        allowed = {
            "look": one_of(*show.LOOKS),
            "palette": one_of("auto", "white", "one", "screen", *show.PALETTES),
            "hue": within(20, 340),
            "colour_every": one_of(*show.COLOUR_EVERY),
            "white_flashes": bool,
            "flash_on": one_of(*show.FLASH_ON),
            "bass_sense": within(0, 1),
            "bass_punch": within(0, 1),
            "glow": within(0, 0.5),
            "flash_length": within(0.04, 0.3),
            "calm_parts": bool,
            "intensity": within(0.05, 1),
            "max_flashes": within(1, 3),  # never more: see README on flashing light
            "offset_ms": within(-300, 300, int),
            "learn": bool,
            "mode": one_of("music", "screen", "both"),
            "screen_sound": within(0, 1),
            "screen_smooth": within(0, 1),
            "screen_brightness": within(0.05, 1),
            "screen_floor": within(0, 0.6),
            "screen_colour": within(0, 1),
            "screen_area": one_of(*screen.AREAS),
        }
        checked = {key: allowed[key](value) for key, value in changes.items() if key in allowed}  # all or none
        checked = {key: value for key, value in checked.items() if value is not None}
        with self._changing:
            redo = any(key in SHOW_SETTINGS and self.settings.get(key) != value for key, value in checked.items())
            self.settings.update(checked)
            if "offset_ms" in checked:
                self.settings.setdefault("nudges", {})[self.capture.device] = checked["offset_ms"]
            paths.save_settings(self.settings)
        if checked.get("mode") == "screen":  # its button is not on the page then
            self.play_metronome(False)
        if redo:
            self.engine.settings_changed()

    # --- the user's own settings, saved by name ---

    def _saved(self, name):
        """(the list, the place of that name in it or None)"""
        saved = self.settings["saved"]
        return saved, next((i for i, s in enumerate(saved) if s["name"].lower() == name.lower()), None)

    def _keep(self, saved):
        self.settings["saved"] = saved  # a new list each time: the page may be reading the old one
        paths.save_settings(self.settings)

    @staticmethod
    def _name(text):
        name = " ".join(str(text or "").split())[:40]
        if not name or not name.isprintable():
            raise ValueError("a name is needed")
        return name

    def save(self, name, replace=False):
        """Keep the settings as they are now. False if there are ten already, or
        the name is taken and may not be replaced."""
        name = self._name(name)
        with self._changing:
            saved, at = self._saved(name)
            if (len(saved) >= MOST_SAVED) if at is None else not replace:
                return False
            new = {"name": name, "settings": {k: self.settings[k] for k in KEPT}}
            self._keep([*saved, new] if at is None else [*saved[:at], new, *saved[at + 1:]])
        return True

    def rename(self, name, to):
        """False if there is none by that name, or the new one is taken."""
        to = self._name(to)
        with self._changing:
            saved, at = self._saved(str(name))
            if at is None or self._saved(to)[1] not in (None, at):
                return False
            self._keep([*saved[:at], {**saved[at], "name": to}, *saved[at + 1:]])
        return True

    def unsave(self, name):
        with self._changing:
            saved, at = self._saved(str(name))
            if at is None:
                return False
            self._keep([*saved[:at], *saved[at + 1:]])
        return True

    def stop(self):
        self._stop.set()
        self._tick.set()
        for thread in self._threads[:3]:
            thread.join(timeout=10)
        self.engine.release()
        self.capture.close()
        self.bulb.close()
