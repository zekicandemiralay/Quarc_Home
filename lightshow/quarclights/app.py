"""The running program: capture, engine and bulb, on their threads.

The conductor thread must never wait: it takes in sound and sends the light
changes on time. The listener thread does the thinking. A third looks at the
screen, in screen mode.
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


class App:
    def __init__(self, library, bulb, settings, capture):
        self.library, self.bulb, self.settings, self.capture = library, bulb, settings, capture
        self.engine = engine.Engine(library, bulb, settings)
        self.loading = None  # (done, total) while the library is being read
        self._stop = threading.Event()
        self._tick = threading.Event()  # set: stop the metronome
        self._metronome = None
        self._threads = []
        self._device = None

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
                self.bulb.keep_alive(busy=self.engine.state != "idle")
            except Exception:
                traceback.print_exc()
                time.sleep(1)
            # Cues need millisecond timing; silence does not, and the laptop's battery minds.
            time.sleep(0.02 if self.engine.state == "idle" else 0.004)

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
        """Screen glow: in screen mode, look at the screen ten times a second."""
        picture = glow = blind_since = None
        while not self._stop.is_set():
            started = time.perf_counter()
            try:
                if self.engine.state != "screen" or not self.engine.enabled:
                    glow = blind_since = None
                else:
                    picture, glow = picture or screen.Screen(), glow or screen.Glow()
                    pixels = picture.grab()
                    if pixels is None:  # locked: after a while the lamp gets its own light back
                        blind_since = blind_since or started
                        if started - blind_since > 5:
                            self.engine.release()
                            glow, blind_since = None, started
                    else:
                        blind_since = None
                        if light := glow.next(pixels, started, self.settings):
                            self.engine.show_screen(light)
            except Exception:
                traceback.print_exc()
                time.sleep(1)
            time.sleep(max(0.02, screen.EVERY - (time.perf_counter() - started)))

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
                           for k in (*SHOW_SETTINGS, "offset_ms", "latency_ms", "learn", "mode", "screen_smooth")}
        return out

    def change(self, changes):
        """Settings from the web page, checked."""
        def one_of(*names):
            return lambda v: v if v in names else None

        def within(low, high):
            return lambda v: min(high, max(low, float(v))) if math.isfinite(float(v)) else None

        allowed = {
            "look": one_of(*show.LOOKS),
            "palette": one_of("auto", "white", "one", *show.PALETTES),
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
            "offset_ms": lambda v: int(min(300, max(-300, float(v)))),
            "learn": bool,
            "mode": one_of("music", "screen"),
            "screen_smooth": within(0, 1),
        }
        redo = False
        for key, value in changes.items():
            if key in allowed and (value := allowed[key](value)) is not None:
                redo |= key in SHOW_SETTINGS and self.settings.get(key) != value
                self.settings[key] = value
                if key == "offset_ms":
                    self.settings.setdefault("nudges", {})[self.capture.device] = value
        paths.save_settings(self.settings)
        if redo:
            self.engine.settings_changed()

    def stop(self):
        self._stop.set()
        self._tick.set()
        for thread in self._threads[:3]:
            thread.join(timeout=10)
        self.engine.release()
        self.capture.close()
        self.bulb.close()
