"""Tests that need no bulb, no speakers and no neural model.

    python -m unittest discover -s tests -v       (from lightshow/)

The engine tests run a pretend music player in simulated time (sim.py) over
made-up tracks whose beats are known (synth.py).
"""
import json
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import numpy as np
from scipy.io import wavfile

import sim
import synth
from quarclights import analyze, fingerprint, library, live, metronome, paths, show, web
from quarclights.audio import SR
from quarclights.bulb import Guard, Light


def beatmap_of(track, bpm):
    """A beat map made from the truth, so these tests need no model."""
    _, beats, downbeats, kicks = track
    kick = [1.0 if len(kicks) and np.min(np.abs(kicks - t)) < 0.02 else 0.0 for t in beats]
    bars = [[0.0, 0.2, 0.0]]
    for i, start in enumerate(downbeats):
        inside = (beats >= start - 0.01) & (beats < start + 4 * 60 / bpm - 0.01)
        share = float(np.mean(np.array(kick)[inside]))
        bars.append([float(start), 0.9 if share else 0.3, share])
    return {"version": analyze.VERSION, "duration": len(track[0]) / SR, "bpm": float(bpm),
            "beats": [float(t) for t in beats], "downbeats": [float(t) for t in downbeats],
            "kick": kick, "kicks": [[float(t), 1.0] for t in kicks], "bars": bars}


class NoTracker:
    asked = 0

    def estimate(self, audio, end):
        self.asked += 1
        return None


class SteadyBeat:
    """Always sure of 120 beats a minute."""
    def estimate(self, audio, end):
        return live.Grid(period=0.5, anchor=end, downbeat=end, confidence=0.9)


TRACKS = {"one": (120, "four_on_floor", 1), "two": (100, "rock", 2), "three": (132, "four_on_floor", 3)}


class Library3(unittest.TestCase):
    """Three tracks on disk, fingerprinted as real songs would be."""

    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.TemporaryDirectory()
        music, cache = Path(cls.folder.name) / "music", Path(cls.folder.name) / "cache"
        music.mkdir()
        cls.tracks = {}
        for name, (bpm, style, seed) in TRACKS.items():
            track = synth.track(bpm=bpm, style=style, bars=48, seed=seed, noise=0.02)
            # A tune that wanders, so that no two bars sound the same (as in real songs).
            y, rng = track[0].copy(), np.random.default_rng(seed + 50)
            step = int(SR * 30 / bpm)
            for i in range(0, len(y) - step, step):
                x = np.arange(step) / SR
                y[i:i + step] += (0.12 * np.sin(2 * np.pi * rng.uniform(300, 3000) * x) * np.exp(-x * 9)).astype(np.float32)
            y /= max(1.0, np.abs(y).max())
            cls.tracks[name] = (y, *track[1:])
            wavfile.write(music / f"{name}.wav", SR, (y * 32000).astype(np.int16))
        cls.library = library.Library([music], cache)
        cls.library.load(workers=2)
        cls.maps = {}
        for i, song in enumerate(cls.library.songs):
            cls.maps[song.name] = beatmap_of(cls.tracks[song.name], TRACKS[song.name][0])
            cls.library._maps[song.key] = cls.maps[song.name]

    @classmethod
    def tearDownClass(cls):
        cls.folder.cleanup()

    def index(self, name):
        return next(i for i, s in enumerate(self.library.songs) if s.name == name)


class Recognising(Library3):
    def test_finds_song_and_place(self):
        rng = np.random.default_rng(1)
        for name, track in self.tracks.items():
            start = 21.37
            piece = track[0][int(start * SR):int((start + 4) * SR)] * 0.3
            piece = piece + 0.01 * rng.standard_normal(len(piece)).astype(np.float32)
            found = self.library.match(piece)
            self.assertEqual(self.library.songs[found.song].name, name)
            self.assertAlmostEqual(found.position, start, delta=0.02)
            self.assertTrue(found.certain, found)

    def test_the_same_song_saved_twice(self):
        with tempfile.TemporaryDirectory() as folder:
            y = self.tracks["one"][0]
            for name, lead in (("copy a", 0.0), ("copy b", 1.5)):  # one with silence in front
                padded = np.concatenate([np.zeros(int(lead * SR), np.float32), y])
                wavfile.write(Path(folder) / f"{name}.wav", SR, (padded * 32000).astype(np.int16))
            both = library.Library([folder], Path(folder) / "cache")
            both.load(workers=2)
            self.assertEqual(len(both.twins), 1)
            found = both.match(y[30 * SR:34 * SR])
            self.assertTrue(found.certain, found)
            self.assertEqual(both.songs[found.song].name, "copy b")  # the longer one

    def test_a_song_it_does_not_have(self):
        other = synth.track(bpm=90, style="half_time", bars=8, seed=40)[0]
        found = self.library.match(other[5 * SR:10 * SR])
        self.assertFalse(found and found.certain)


class Following(Library3):
    """Play, pause, resume, jump, change song."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        songs = {n: t[0] for n, t in cls.tracks.items()}
        player = sim.Player(songs)
        cls.sim = sim.Sim(cls.library, player, dict(paths.DEFAULTS, latency_ms=-25), tracker=NoTracker())
        sim.record_positions(cls.sim)
        cls.parts = {}

        def part(label, seconds):
            cls.parts[label] = (cls.sim.clock.t, cls.sim.clock.t + seconds)
            cls.sim.run(seconds)

        player.name, player.position, player.playing = "one", 10.0, True
        part("start", 15)
        player.playing = False
        part("pause", 7)
        player.playing = True
        part("resume", 10)
        player.volume = 0.0  # a break: the song runs on in silence
        part("break", 0.8)
        player.volume = 0.6
        part("after the break", 6)
        player.position += 31.3
        part("jump", 10)
        player.name, player.position = "two", 12.0
        part("other song", 12)
        player.playing = False
        part("stop", 7)

    def found_after(self, label, name):
        start, end = self.parts[label]
        for t, state, song in self.sim.states:
            if start + 0.1 <= t < end and state == "locked" and song == name:
                truly, position = self.sim.playing_at(t - 0.02)
                if truly == name and abs(self.sim.engine_position.get(t, -99) - position) < 0.1:
                    return t - start
        return None

    def check(self, label, name, within):
        found = self.found_after(label, name)
        self.assertIsNotNone(found, f"{label}: never found its place")
        self.assertLessEqual(found, within, label)
        errors = sim.beat_errors(self.sim, self.maps, self.parts[label][0] + found + 0.3, self.parts[label][1])
        self.assertGreater(len(errors), 5, label)
        self.assertLess(np.nanpercentile(np.abs(errors), 95), 15, f"{label}: flashes off the beat: {errors}")
        self.assertFalse(np.isnan(errors).any(), "a flash into silence")

    def test_start(self):
        self.check("start", "one", 4)

    def test_resume_is_immediate(self):
        self.check("resume", "one", 0.6)

    def test_break_in_the_song(self):
        start, end = self.parts["after the break"]
        errors = sim.beat_errors(self.sim, self.maps, start + 0.3, end)
        self.assertGreater(len(errors), 5)
        self.assertLess(np.nanmax(np.abs(errors)), 15, f"flashes off the beat after a silent break: {errors}")

    def test_jump_within_the_song(self):
        self.check("jump", "one", 5)

    def test_other_song(self):
        self.check("other song", "two", 5)

    def test_nothing_flashes_while_paused(self):
        for label in ("pause", "stop"):
            start, end = self.parts[label]
            self.assertEqual(len(sim.beat_errors(self.sim, self.maps, start + 0.35, end)), 0, label)

    def test_bulb_is_given_back_after_a_long_silence(self):
        for label in ("pause", "stop"):
            start, end = self.parts[label]
            self.assertTrue(any(start + 3.5 < t < end for t in self.sim.bulb.released), label)

    def test_no_more_than_three_flashes_a_second(self):
        times = np.array(self.sim.flashes())
        self.assertLessEqual(max(np.sum((times >= t) & (times < t + 1)) for t in times), 3)


class Metronome(unittest.TestCase):
    """The calibration ticks must be followed like a song."""

    def test_followed(self):
        self.follow(0.05)

    def test_followed_with_the_volume_turned_down(self):
        # What is captured shrinks with the volume slider: 16 % was -28 dB, a
        # factor of 27, and the page plays the ticks at 0.35.
        self.follow(0.35 / 27)
        self.follow(0.35 / 300)  # about 3 %

    def follow(self, volume):
        with tempfile.TemporaryDirectory() as folder:
            lib = library.Library([], folder)
            lib.load()
            y, beatmap = metronome.make()
            lib.add_builtin(metronome.KEY, metronome.NAME, y, beatmap)
            player = sim.Player({metronome.NAME: y})
            player.volume = volume
            run = sim.Sim(lib, player, dict(paths.DEFAULTS), tracker=NoTracker())
            player.name, player.playing = metronome.NAME, True
            run.run(15)
            self.assertEqual(run.engine.state, "locked")
            errors = sim.beat_errors(run, {metronome.NAME: beatmap}, run.clock.t - 8, run.clock.t)
            self.assertGreater(len(errors), 8)
            self.assertLess(np.abs(errors).max(), 15, errors)
            self.assertNotIn("silence", [text for _, text in run.engine.log])


class UnknownSound(unittest.TestCase):
    """What the library does not know must earn the lamp."""

    def lights_sent(self, tempos):
        class Tracker:  # sure of itself, with whatever tempo it is told
            def __init__(self):
                self.calls = 0

            def estimate(self, audio, end):
                self.calls += 1
                return live.Grid(end, 60 / tempos[self.calls % len(tempos)], 0.9)

        with tempfile.TemporaryDirectory() as folder:
            lib = library.Library([], folder)
            lib.load()
            player = sim.Player({"x": synth.track(bpm=120, bars=8)[0]})
            run = sim.Sim(lib, player, dict(paths.DEFAULTS), tracker=Tracker())
            player.name, player.playing = "x", True
            run.run(12)
            return len(run.bulb.sent)

    def test_a_steady_beat_takes_the_lamp(self):
        self.assertGreater(self.lights_sent([120]), 10)

    def test_guesses_that_disagree_do_not(self):
        self.assertEqual(self.lights_sent([104, 140, 97]), 0)


class QuietVolume(unittest.TestCase):
    def test_the_beat_tracker_hears_it_at_full_size(self):
        class Tracker:
            heard = []

            def estimate(self, audio, end):
                self.heard.append(float(np.sqrt(np.mean(np.square(audio)))))

        with tempfile.TemporaryDirectory() as folder:
            lib = library.Library([], folder)
            lib.load()
            player = sim.Player({"x": synth.track(bpm=120, bars=8)[0]})
            player.volume = 0.003
            run = sim.Sim(lib, player, dict(paths.DEFAULTS), tracker=Tracker())
            player.name, player.playing = "x", True
            run.run(8)
        self.assertTrue(Tracker.heard)
        self.assertAlmostEqual(np.median(Tracker.heard), 0.1, delta=0.02)


class Memory(unittest.TestCase):
    def test_keeps_the_last_twenty_seconds(self):
        from quarclights import engine
        from quarclights.bulb import NullBulb
        e = engine.Engine(library.Library([], tempfile.mkdtemp()), NullBulb(), dict(paths.DEFAULTS), tracker=NoTracker())
        sound = np.arange(int(75 * SR), dtype=np.float32)
        at = 0
        for size in [220, 441, 1000] * 2000:
            if at + size > len(sound):
                break
            e.feed(at / SR, sound[at:at + size])
            at += size
        np.testing.assert_array_equal(e._audio, sound[max(0, at - int(engine.KEEP * SR)):at])


class Dropouts(unittest.TestCase):
    def test_each_one_is_noted_with_its_length(self):
        from quarclights import engine
        from quarclights.bulb import NullBulb
        bulb = NullBulb()
        e = engine.Engine(library.Library([], tempfile.mkdtemp()), bulb, dict(paths.DEFAULTS), tracker=NoTracker())
        e.tick(10.0)
        bulb.error = "Device Unreachable"
        e.tick(20.0)
        e.tick(21.0)
        bulb.error = None
        e.tick(38.0)
        self.assertEqual([text for _, text in e.log],
                         ["the bulb dropped out: Device Unreachable", "the bulb is back after 18 s"])


class Safety(unittest.TestCase):
    def test_guard_stops_fast_flashing(self):
        guard, lit = Guard(3), []
        for i in range(100):  # ten white flashes a second for ten seconds
            now = i * 0.1
            if guard.allows(Light(v=1.0, white=0.5), now):
                lit.append(now)
            guard.allows(Light(v=0.0, white=0.5), now + 0.05)
        worst = max(sum(t <= u < t + 1 for u in lit) for t in lit)
        self.assertEqual(worst, 3)
        self.assertGreater(guard.dropped, 0)

    def test_guard_counts_flashes_that_come_in_small_steps(self):
        guard, level, rises, low = Guard(3), 0.0, [], True
        for i in range(400):  # up and down five times a second, never far at once
            wanted = [0.05, 0.12, 0.19, 0.26, 0.19, 0.12][i % 6]
            if guard.allows(Light(v=wanted, white=0.5), i / 30):
                level = wanted
            if low and level > 0.2:
                rises.append(i / 30)
                low = False
            elif level < 0.1:
                low = True
        self.assertGreater(guard.dropped, 0)
        self.assertLessEqual(max(sum(t <= u < t + 1 for u in rises) for t in rises), 3)

    def test_a_slow_brightening_is_one_flash(self):
        guard = Guard(3)
        self.assertTrue(all(guard.allows(Light(v=i / 50, white=0.5), i / 100) for i in range(51)))
        self.assertEqual(len(guard.rises), 1)

    def test_fast_songs_flash_every_other_beat(self):
        track = synth.track(bpm=210, bars=16, seed=5)
        lights = show.MapShow(beatmap_of(track, 210), dict(paths.DEFAULTS)).cues(0, 1e9)
        jumps = np.array([t for t, light in lights if not light.fade])
        self.assertGreater(len(jumps), 10)
        self.assertLessEqual(max(np.sum((jumps >= t) & (jumps < t + 1)) for t in jumps), 3)

    def test_no_flashes_where_the_beats_are_uneven(self):
        beatmap = beatmap_of(synth.track(bpm=120, bars=24, seed=6), 120)
        rng = np.random.default_rng(0)
        start, end = beatmap["downbeats"][8], beatmap["downbeats"][16]
        downs = set(beatmap["downbeats"])
        beatmap["beats"] = [t + (rng.uniform(-0.2, 0.2) if start <= t < end and t not in downs else 0)
                            for t in beatmap["beats"]]
        lights = show.MapShow(beatmap, dict(paths.DEFAULTS)).cues(start + 2, end - 2)
        self.assertTrue(lights)
        self.assertTrue(all(light.fade for _, light in lights), "only slow changes there")

    def test_no_saturated_red(self):
        for palette in show.PALETTES.values():
            for hue in palette:
                self.assertTrue(15 < hue < 345, hue)

    def test_looks(self):
        beatmap = beatmap_of(synth.track(bpm=120, bars=16, seed=2), 120)
        for look in show.LOOKS:
            self.assertTrue(show.MapShow(beatmap, dict(paths.DEFAULTS, look=look)).cues(0, 1e9), look)


class Bulb(unittest.TestCase):
    def test_messages(self):
        self.assertEqual(Light(240, 1.0, 1.0).payload(), "000f003e803e800000000")
        self.assertEqual(Light(v=0.5, white=1.0, fade=True).payload(), "100000000000001f403e8")


class Listening(unittest.TestCase):
    def test_onset_times(self):
        y = np.random.default_rng(0).standard_normal(4 * SR).astype(np.float32) * 0.002
        at = [0.5, 1.137, 1.8, 2.511, 3.2]
        for t in at:
            x = np.arange(int(0.08 * SR)) / SR
            y[int(t * SR):int(t * SR) + len(x)] += (np.sin(2 * np.pi * 900 * x) * np.exp(-x * 40)).astype(np.float32)
        env, times = analyze.onset_envelope(y)
        for t in at:
            a, z = np.searchsorted(times, [t - 0.08, t + 0.08])
            self.assertAlmostEqual(times[a + np.argmax(env[a:z])], t, delta=0.008)

    def test_finds_the_kick(self):
        y, _, _, kicks = synth.track(bpm=124, bars=12, seed=4)
        low, times = analyze.onset_envelope(y, 30, 130)
        found = [t for t, s in analyze.peaks(low, times, apart=0.12) if s >= analyze.KICK]
        self.assertGreater(synth.f_measure(found, kicks, window=0.03)[0], 0.95)

    def test_half_beats_in_one_part_are_evened_out(self):
        y, beats, downbeats, kicks = synth.track(bpm=128, bars=24, seed=8)
        right = beatmap_of((y, beats, downbeats, kicks), 128)
        middle = [(a + b) / 2 for a, b in zip(right["beats"][32:64], right["beats"][33:65])]
        wrong = dict(right, beats=sorted(right["beats"] + middle))
        wrong["kick"] = [right["kick"][right["beats"].index(t)] if t in right["beats"] else 0.0 for t in wrong["beats"]]
        fixed = analyze.single_time(wrong)
        np.testing.assert_allclose(fixed["beats"], right["beats"])
        self.assertIs(analyze.single_time(right), right)

    def test_bar_starts_stay_on_beats(self):
        y, beats, downbeats, kicks = synth.track(bpm=128, bars=24, seed=8)
        right = beatmap_of((y, beats, downbeats, kicks), 128)
        middle = [(a + b) / 2 for a, b in zip(right["beats"][32:64], right["beats"][33:65])]
        wrong = dict(right, beats=sorted(right["beats"] + middle))
        wrong["kick"] = [right["kick"][right["beats"].index(t)] if t in right["beats"] else 0.0 for t in wrong["beats"]]
        # One bar start counted half a beat late: on a beat that will be dropped.
        wrong["downbeats"] = list(right["downbeats"])
        wrong["downbeats"][10] = middle[8]
        wrong["bars"] = [list(bar) for bar in right["bars"]]
        wrong["bars"][11][0] = middle[8]  # bar 0 is the quiet lead-in
        fixed = analyze.single_time(wrong)
        self.assertTrue(set(fixed["downbeats"]) <= set(fixed["beats"]))
        self.assertTrue({bar[0] for bar in fixed["bars"][1:]} <= set(fixed["beats"]))
        self.assertEqual(len(fixed["bars"]), len(right["bars"]))

    def test_stray_beats_are_dropped(self):
        right = beatmap_of(synth.track(bpm=110, bars=24, seed=9), 110)
        strays = [right["beats"][k] + part * 60 / 110 for k, part in ((9, 0.25), (20, 0.5), (33, 0.15), (33, 0.6))]
        wrong = dict(right, beats=sorted(right["beats"] + strays))
        wrong["kick"] = [right["kick"][right["beats"].index(t)] if t in right["beats"] else 0.0 for t in wrong["beats"]]
        np.testing.assert_allclose(analyze.no_strays(wrong)["beats"], right["beats"])
        self.assertIs(analyze.no_strays(right), right)
        # A steady faster stretch is music, not strays.
        faster = [right["beats"][40] + k * 0.4 for k in range(1, 9)]
        changed = dict(right, beats=right["beats"][:41] + faster, kick=right["kick"][:41] + [1.0] * 8)
        self.assertIs(analyze.no_strays(changed), changed)

    def test_metronome(self):
        y, beatmap = metronome.make()
        prints = fingerprint.of(y)
        index = fingerprint.Index([prints])
        _, position, score, rival = index.match(y[int(33.3 * SR):int(37.3 * SR)])
        self.assertAlmostEqual(position, 33.3, delta=0.02)
        self.assertGreater(score, 1.5 * max(rival, 1), "ticks must be tellable apart")


class Controls(unittest.TestCase):
    """Each setting on the page does what it says."""

    @classmethod
    def setUpClass(cls):
        cls.map = beatmap_of(synth.track(bpm=120, bars=24, seed=2), 120)
        # Every beat carries bass of a different strength: strong, middling, weak, none.
        cls.map["kick"] = [(1.0, 0.6, 0.3, 0.0)[i % 4] for i in range(len(cls.map["beats"]))]
        cls.map["kicks"] = [[t, s] for t, s in zip(cls.map["beats"], cls.map["kick"]) if s >= analyze.KICK]
        # Bass hits: one on each beat that has any, and weak ones between the beats.
        cls.between = [(a + b) / 2 for a, b in zip(cls.map["beats"], cls.map["beats"][1:])]
        cls.map["bass"] = sorted([[t, s] for t, s in zip(cls.map["beats"], cls.map["kick"]) if s] +
                                 [[t, 0.2] for t in cls.between])

    def cues(self, **settings):
        return show.MapShow(self.map, dict(paths.DEFAULTS, **settings)).cues(0, 1e9)

    def jumps(self, **settings):
        return [t for t, light in self.cues(**settings) if not light.fade and light.v > 0.2]

    def test_flash_on(self):
        every = self.jumps(flash_on="beat", calm_parts=False)
        half = self.jumps(flash_on="half", calm_parts=False)
        bar = self.jumps(flash_on="bar", calm_parts=False)
        self.assertLess(len(half), 0.7 * len(every))
        self.assertLess(len(bar), 0.7 * len(half))
        self.assertTrue(set(bar) <= set(self.map["downbeats"]))

    def test_bass_sensitivity_sets_how_many_hits_flash(self):
        # Later on the bass moves between the beats.
        moved = dict(self.map, bass=[h for h in self.map["bass"] if (h[0] < self.map["beats"][64]) == (h[1] != 0.2)])

        def hits(sense):
            settings = dict(paths.DEFAULTS, flash_on="bass", bass_sense=sense, calm_parts=False, bass_punch=0.0)
            return [t for t, light in show.MapShow(moved, settings).cues(0, 1e9) if not light.fade and light.v > 0.2]
        counts = [len(hits(s)) for s in (0.0, 0.25, 0.5, 0.75, 1.0)]
        for fewer, more in zip(counts, counts[1:]):
            self.assertGreater(more, 1.15 * fewer, counts)
        # Few: only the strongest, bar starts first. All: the weak ones between beats too.
        strength = dict(moved["bass"])
        self.assertEqual({strength[t] for t in hits(0.0)}, {1.0})
        self.assertTrue(set(hits(0.0)) <= set(self.map["downbeats"]))
        self.assertTrue(set(hits(1.0)) & set(self.between))
        rate = show.MapShow(moved, dict(paths.DEFAULTS, flash_on="bass", bass_sense=0.0, calm_parts=False))
        self.assertAlmostEqual(rate.bass_per_minute, 18, delta=3)

    def test_few_bass_hits_are_spread_through_the_song(self):
        """A steady song: every hit as strong as the next."""
        steady = dict(self.map, bass=[[t, 1.0] for t in self.map["beats"]])
        style = show.Style(dict(paths.DEFAULTS, flash_on="bass", bass_sense=0.0))
        times = [t for t, _ in style.bass_hits(steady)]
        first = sum(t < steady["duration"] / 2 for t in times) / len(times)
        self.assertAlmostEqual(first, 0.5, delta=0.1)

    def test_the_hardest_bass_hit_wins_when_two_are_close(self):
        close = dict(self.map, bass=[[10.0, 0.3], [10.2, 1.0]])
        hits = show.Style(dict(paths.DEFAULTS, bass_sense=1.0)).bass_hits(close)
        self.assertEqual(hits, [(10.2, 1.0)])

    def test_brightness_can_follow_the_bass(self):
        strength = dict(zip(self.map["beats"], self.map["kick"]))
        plain = dict(calm_parts=False, white_flashes=False)
        self.assertIn(0.0, {strength[t] for t in self.jumps(bass_punch=0.0, **plain)})
        self.assertNotIn(0.0, {strength[t] for t in self.jumps(bass_punch=1.0, **plain)})

    def test_glow_and_length(self):
        for glow in (0.0, 0.3):
            lows = [light.v for _, light in self.cues(glow=glow, calm_parts=False) if light.fade]
            peak = show.Style(paths.DEFAULTS).peak
            self.assertAlmostEqual(min(lows), max(0.02, peak * glow))
        for length in (0.05, 0.25):
            cues = self.cues(flash_length=length, calm_parts=False)
            held = [b[0] - a[0] for a, b in zip(cues, cues[1:]) if not a[1].fade and b[1].fade]
            self.assertAlmostEqual(float(np.median(held)), length, delta=0.005)

    def test_colours(self):
        self.assertTrue(all(light.white is not None for _, light in self.cues(palette="white")))
        coloured = [light for _, light in self.cues(palette="one", hue=240, white_flashes=False)]
        self.assertEqual({(light.h, light.white) for light in coloured}, {(240, None)})
        self.assertTrue(any(light.white is not None for _, light in self.cues()))
        changes = [light.h for _, light in self.cues(colour_every="beat", calm_parts=False, white_flashes=False)
                   if not light.fade]
        self.assertTrue(all(a != b for a, b in zip(changes, changes[1:])))

    def test_no_setting_flashes_more_than_three_times_a_second(self):
        fast = beatmap_of(synth.track(bpm=200, bars=16, seed=5), 200)
        for look in show.LOOKS:
            for flash_on in show.FLASH_ON:
                settings = dict(paths.DEFAULTS, look=look, flash_on=flash_on, bass_sense=1.0, flash_length=0.3,
                                max_flashes=3.0, colour_every="beat", calm_parts=False)
                guard = Guard(3)
                for t, light in show.MapShow(fast, settings).cues(0, 1e9):
                    guard.allows(light, t)
                self.assertEqual(guard.dropped, 0, (look, flash_on))

    def test_values_from_the_page_are_checked(self):
        from unittest import mock
        from quarclights import app
        from quarclights.bulb import NullBulb
        with tempfile.TemporaryDirectory() as folder, \
                mock.patch.object(paths, "SETTINGS", Path(folder) / "lights.json"):
            running = app.App(library.Library([], folder), NullBulb(), dict(paths.DEFAULTS), capture=mock.Mock(device="x"))
            running.change({"mode": "both", "screen_sound": 7})
            self.assertEqual((running.settings["mode"], running.settings["screen_sound"]), ("both", 1))
            running.change({"max_flashes": 99, "hue": 0, "glow": 7, "look": "disco", "flash_on": "bass",
                            "bass_sense": "nan", "latency_ms": 500})
            self.assertEqual({k: running.settings[k] for k in ("max_flashes", "hue", "glow", "look", "flash_on",
                                                               "bass_sense", "latency_ms")},
                             {"max_flashes": 3, "hue": 20, "glow": 0.5, "look": "auto", "flash_on": "bass",
                              "bass_sense": 0.5, "latency_ms": 0})


def an_engine(settings, clock=None, title=None):
    from quarclights import engine
    from quarclights.bulb import NullBulb
    clock = clock or time.perf_counter
    return engine.Engine(library.Library([], tempfile.mkdtemp()), NullBulb(clock), dict(paths.DEFAULTS, **settings),
                         clock=clock, tracker=NoTracker(), title=title)


class Learning(unittest.TestCase):
    """What is kept of music it does not know."""

    def heard(self, script, titles=True, known=None, beat=True):
        """script: [(seconds, title; None is silence)] -> [(seconds, name)] learned.
        `known` is a title that is recognised as a song of the library."""
        now, title, since = [0.0], [None], [0.0]
        e = an_engine({"learn": True}, lambda: now[0], lambda: title[0] if titles else None)
        e.library.songs = [library.Song("k", "Known", 300.0)]
        track = beatmap_of(synth.track(bpm=120, bars=160), 120)
        e.library.beatmap = lambda i, compute=True: track
        e.library.add_bass = lambda i: None
        e.library.match = lambda y, **more: (library.Match(0, e._end - len(y) / SR - since[0], 99, 9)
                                             if known and title[0] == known and now[0] - since[0] > 3 else None)
        if beat:
            e.tracker = SteadyBeat()
        kept = []
        e._learn = lambda y, name: kept.append((len(y) / SR, name))
        noise = np.random.default_rng(1).normal(0, 0.1, SR // 10).astype(np.float32)
        for seconds, playing in script:
            if playing and playing != title[0]:
                title[0], since[0] = playing, now[0]
            for _ in range(int(seconds * 10)):
                e.feed(now[0], noise if playing else 0 * noise)
                now[0] += 0.1
                e.tick(now[0])
                e.listen(now[0])
        return kept

    def check(self, kept, *expected):
        self.assertEqual([name for _, name in kept], [name for _, name in expected], kept)
        for (got, _), (seconds, _) in zip(kept, expected):
            self.assertAlmostEqual(got, seconds, delta=3)

    def test_songs_with_no_pause_between_them(self):
        self.check(self.heard([(100, "A"), (80, "B"), (70, None)]), (100, "A"), (80, "B"))

    def test_a_pause_does_not_cut_a_song_in_two(self):
        self.check(self.heard([(50, "A"), (20, None), (50, "A"), (70, None)]), (100, "A"))

    def test_the_next_song_after_a_pause(self):
        self.check(self.heard([(90, "A"), (10, None), (90, "B"), (70, None)]), (90, "A"), (90, "B"))

    def test_talk_and_films_are_not_learned(self):
        self.check(self.heard([(100, "A"), (70, None)], beat=False))

    def test_without_titles_silence_ends_it(self):
        self.check(self.heard([(80, "A"), (5, None)], titles=False), (80, None))

    def test_less_than_a_minute_is_not_kept(self):
        self.check(self.heard([(40, "A"), (40, "B"), (70, None)]))

    def test_a_known_song_coming_after_an_unknown_one(self):
        self.check(self.heard([(90, "A"), (30, "B")], known="B"), (90, "A"))

    def test_a_known_song_recognised_late_is_not_learned_again(self):
        now_known = [(70, "A"), (30, "A"), (70, None)]
        self.check(self.heard(now_known, known="A"))


class Talk(unittest.TestCase):
    def test_the_beat_model_is_asked_less_once_there_is_clearly_no_beat(self):
        now = [0.0]
        e = an_engine({}, lambda: now[0])
        asked = []
        for i in range(800):
            e.feed(now[0], tone(0.1))
            now[0] += 0.1
            e.tick(now[0])
            e.listen(now[0])
            if i % 200 == 199:
                asked.append(e.tracker.asked)
        self.assertGreater(asked[0], 20)               # eager at first
        self.assertLessEqual(asked[3] - asked[1], 8)   # 40 s of talk later on
        e.tracker = SteadyBeat()  # then music starts, with no silence before it
        for _ in range(120):
            e.feed(now[0], tone(0.1))
            now[0] += 0.1
            e.tick(now[0])
            e.listen(now[0])
        self.assertIsNotNone(e._grid)

    def test_new_sound_after_a_silence_is_listened_to_eagerly_again(self):
        now = [0.0]
        e = an_engine({}, lambda: now[0])

        def play(seconds, loud=1):
            for _ in range(round(seconds * 10)):
                e.feed(now[0], tone(0.1) * loud)
                now[0] += 0.1
                e.tick(now[0])
                e.listen(now[0])

        play(20.0)
        while e._next_beat < now[0] + 5:  # just asked: the next time is far off
            play(0.1)
        play(1.0, loud=0)
        self.assertGreater(e._next_beat, now[0])  # a gap in the talk changes nothing
        play(1.0, loud=0)
        self.assertLess(e._next_beat, now[0])


class Forgetting(Library3):
    def test_a_learned_song_can_be_forgotten_a_file_cannot(self):
        from unittest import mock

        def beats(y):
            return {"version": analyze.VERSION, "duration": len(y) / SR, "bpm": 120.0,
                    "beats": [float(t) for t in np.arange(0, len(y) / SR, 0.5)]}

        y = self.tracks["one"][0]
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(analyze, "analyze", beats):
            lib = library.Library([], folder)
            key = lib.learn(y, "whole")
            self.assertEqual([(k, name, learned) for k, name, _, learned in lib.known()], [(key, "whole", True)])
            self.assertTrue(lib.forget(key))
            self.assertEqual((lib.known(), list(Path(folder).glob("*"))), ([], []))
            self.assertIsNone(lib.match(y[25 * SR:31 * SR]))
            self.assertFalse(lib.forget(key))
        song = self.library.songs[0]
        self.assertFalse(self.library.forget(song.key))
        self.assertEqual(len(self.library.known()), 3)


class Settings(unittest.TestCase):
    def test_the_file_is_never_half_written(self):
        from unittest import mock
        with tempfile.TemporaryDirectory() as folder, \
                mock.patch.object(paths, "SETTINGS", Path(folder) / "lights.json"):
            paths.save_settings(dict(paths.DEFAULTS))
            done, broken = threading.Event(), []

            def read():
                while not done.is_set():
                    try:
                        json.loads(paths.SETTINGS.read_text(encoding="utf-8"))
                    except ValueError:
                        broken.append(1)
                    except OSError:
                        pass

            reader = threading.Thread(target=read)
            reader.start()
            writers = [threading.Thread(target=lambda: [paths.save_settings(dict(paths.DEFAULTS, glow=i / 50))
                                                        for i in range(25)]) for _ in range(3)]
            for w in writers:
                w.start()
            for w in writers:
                w.join()
            done.set()
            reader.join()
            self.assertEqual(broken, [])

    def test_the_defaults_stay_the_defaults(self):
        from unittest import mock
        with mock.patch.object(paths, "SETTINGS", Path("not there")):
            paths.load_settings()["nudges"]["x"] = 5
            self.assertEqual(paths.load_settings()["nudges"], {})

    def test_a_bad_value_changes_nothing(self):
        from unittest import mock
        from quarclights import app
        from quarclights.bulb import NullBulb
        with tempfile.TemporaryDirectory() as folder, \
                mock.patch.object(paths, "SETTINGS", Path(folder) / "lights.json"):
            running = app.App(library.Library([], folder), NullBulb(), paths.load_settings(), mock.Mock(device="x"))
            with self.assertRaises(ValueError):
                running.change({"glow": 0.3, "hue": "x"})
            running.change({"offset_ms": float("nan")})
            self.assertEqual((running.settings["glow"], running.settings["offset_ms"]), (0.08, 0))
            running._tick.clear()
            running.change({"mode": "screen"})
            self.assertTrue(running._tick.is_set(), "the metronome is stopped: its button is not shown")


class OwnSettings(unittest.TestCase):
    """The user's own settings, saved by name."""

    def setUp(self):
        from unittest import mock
        from quarclights import app
        from quarclights.bulb import NullBulb
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        place = mock.patch.object(paths, "SETTINGS", Path(folder.name) / "lights.json")
        place.start()
        self.addCleanup(place.stop)
        self.app = app.App(library.Library([], folder.name), NullBulb(), paths.load_settings(), mock.Mock(device="x"))

    def names(self):
        return [s["name"] for s in paths.load_settings()["saved"]]  # as after a restart

    def test_everything_comes_back_after_a_ready_made_one(self):
        from quarclights import app
        mine = {"mode": "both", "look": "pulse", "palette": "one", "hue": 45, "colour_every": "beat", "white_flashes": False,
                "flash_on": "half", "bass_sense": 0.9, "bass_punch": 0.7, "glow": 0.2, "flash_length": 0.2,
                "calm_parts": False, "intensity": 0.3, "screen_smooth": 0.9, "screen_brightness": 0.2,
                "screen_floor": 0.3, "screen_colour": 0.1, "screen_area": "middle", "screen_sound": 0.1}
        self.assertEqual(set(mine), set(app.KEPT))
        self.assertFalse([k for k, v in mine.items() if v == paths.DEFAULTS[k]], "each differs from the default")
        self.app.change(mine)
        self.assertTrue(self.app.save("  My   evening "))
        self.app.change({k: paths.DEFAULTS[k] for k in app.KEPT})
        self.app.change({"offset_ms": -50, "learn": True})
        [saved] = paths.load_settings()["saved"]
        self.assertEqual(saved["name"], "My evening")
        self.app.change(saved["settings"])
        self.assertEqual({k: self.app.settings[k] for k in app.KEPT}, mine)
        self.assertEqual((self.app.settings["offset_ms"], self.app.settings["learn"]), (-50, True))

    def test_a_saved_one_is_replaced_only_when_told(self):
        self.app.save("Evening")
        self.app.change({"glow": 0.4})
        self.assertFalse(self.app.save("evening"))
        self.assertEqual(self.app.settings["saved"][0]["settings"]["glow"], 0.08)
        self.assertTrue(self.app.save("evening", replace=True))
        self.assertEqual(self.app.settings["saved"][0]["settings"]["glow"], 0.4)
        self.assertEqual(self.names(), ["evening"])

    def test_ten_at_most(self):
        self.assertEqual([self.app.save(f"No {i}") for i in range(11)], [True] * 10 + [False])
        self.assertTrue(self.app.save("No 3", replace=True))
        self.assertTrue(self.app.unsave("No 0"))
        self.assertTrue(self.app.save("one more"))
        self.assertEqual(self.names(), [*(f"No {i}" for i in range(1, 10)), "one more"])

    def test_renaming(self):
        self.app.save("a")
        self.app.save("b")
        self.assertFalse(self.app.rename("a", "B"))
        self.assertFalse(self.app.rename("c", "d"))
        self.assertTrue(self.app.rename("a", "A"))  # only its capitals
        self.assertTrue(self.app.rename("b", "x" * 60))
        self.assertEqual(self.names(), ["A", "x" * 40])
        for bad in ("", "   ", None, "a\0b"):
            with self.assertRaises(ValueError):
                self.app.save(bad)


class StuckWifi(unittest.TestCase):
    """The bulb over a line that stops answering."""

    def bulb(self):
        from quarclights import bulb
        b = bulb.LanBulb({"id": "", "ip": "", "key": "", "version": 3.5})
        sent = []

        class Device:
            socket = True
            set_value = staticmethod(lambda dp, payload, nowait: sent.append(payload))
            heartbeat = staticmethod(lambda nowait: sent.append("heartbeat"))
            close = staticmethod(lambda: None)

        b._dev = Device()
        b.answers = True

        def drain():
            if b.answers:
                b._asked = None
        b._drain = drain
        return b, sent

    def test_changes_do_not_pile_up(self):
        b, sent = self.bulb()
        self.assertTrue(b.show(Light(v=0.5)))
        b.answers = False
        b._asked = time.monotonic() - 1
        self.assertFalse(b.show(Light(v=0.6)))
        self.assertEqual(len(sent), 1)
        b.answers = True
        self.assertTrue(b.show(Light(v=0.7)))

    def test_no_answer_for_long_is_a_dropout_but_a_quiet_spell_is_not(self):
        b, _ = self.bulb()
        b._asked = time.monotonic() - 9  # the last heartbeat, its answer not yet read
        b.keep_alive(busy=True)
        self.assertIsNone(b.error)
        b.answers = False
        b._asked, b._last_send = time.monotonic() - 9, time.monotonic() - 0.1
        b.keep_alive(busy=True)
        self.assertEqual(b.error, "the bulb stopped answering")

    def test_a_change_never_answered_before_a_pause_is_not_a_dropout_after_it(self):
        for carry_on in (lambda b: b.keep_alive(busy=True), lambda b: b.show(Light(v=0.6))):
            b, sent = self.bulb()
            b.answers = False
            b.show(Light(v=0.5))
            b._asked = b._last_send = time.monotonic() - 5
            carry_on(b)
            self.assertIsNone(b.error)
            self.assertEqual(len(sent), 2)
            self.assertLess(b._unanswered(), 1)  # counted from here on


class Relearning(Library3):
    def test_hearing_more_of_a_song_replaces_the_part(self):
        from unittest import mock

        def beats(y):
            return {"version": analyze.VERSION, "duration": len(y) / SR, "bpm": 120.0,
                    "beats": [float(t) for t in np.arange(0, len(y) / SR, 0.5)]}

        y = self.tracks["one"][0]
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(analyze, "analyze", beats):
            lib = library.Library([], folder)
            part = lib.learn(y[:62 * SR], "part")
            self.assertTrue(part)
            self.assertTrue(lib.learn(y, "whole"))
            found = lib.match(y[25 * SR:31 * SR])
            self.assertTrue(found and found.certain)
            self.assertEqual(lib.songs[found.song].name, "whole")
            self.assertEqual(list(Path(folder).glob(part + ".*")), [])
            self.assertIsNone(lib.learn(y[:70 * SR], "again"))


def picture(*parts):
    """A screen of 36 rows: (rows, (r, g, b)) from the top."""
    return np.concatenate([np.tile(np.array(rgb, np.float32), (rows, 64, 1)) for rows, rgb in parts])


class ScreenGlow(unittest.TestCase):
    def lamp(self, *parts, **settings):
        from quarclights import screen
        pixels = parts[0] if len(parts) == 1 and isinstance(parts[0], np.ndarray) else picture(*parts)
        return screen.Glow().next(pixels, 0.0, dict(paths.DEFAULTS, **settings))

    def test_the_main_colour_not_the_average(self):
        light = self.lamp((22, (0.1, 0.2, 0.9)), (14, (0.9, 0.5, 0.1)))
        self.assertIsNone(light.white)
        self.assertAlmostEqual(light.h, 232, delta=8)
        self.assertGreater(light.s, 0.8)

    def test_grey_is_a_mix_without_the_lamps_strong_blue_and_black_is_dim(self):
        import colorsys
        for level in (0.05, 0.5, 1.0):
            light = self.lamp((36, (level, level, level)))
            self.assertIsNone(light.white)  # the lamp's white light cannot go dim
            r, g, b = colorsys.hsv_to_rgb(light.h / 360, light.s, 1.0)
            self.assertAlmostEqual(r, g, delta=0.01)
            self.assertAlmostEqual(b, 0.5, delta=0.01)
        self.assertLess(self.lamp((36, (0, 0, 0))).v, 0.1 * self.lamp((36, (1, 1, 1))).v)

    def test_a_small_colour_on_a_white_page_leaves_it_white(self):
        page, plain = self.lamp((34, (1, 1, 1)), (2, (0.9, 0.1, 0.1))), self.lamp((36, (1, 1, 1)))
        self.assertAlmostEqual(page.h, plain.h, delta=10)
        self.assertAlmostEqual(page.s, plain.s, delta=0.1)

    def test_never_quite_saturated_red(self):
        self.assertLessEqual(self.lamp((36, (1, 0, 0))).s, 0.8)

    def test_the_page_shows_the_screens_colour_not_the_corrected_one(self):
        from quarclights import screen
        glow = screen.Glow()
        glow.next(picture((36, (0.7, 0.7, 0.7))), 0.0, dict(paths.DEFAULTS))
        self.assertAlmostEqual(glow.seen.s, 0.0, delta=0.01)

    def test_black_bars_do_not_dim_a_film(self):
        from quarclights import screen
        film = picture((36, (0.6, 0.3, 0.1)))
        wide = film.copy()
        wide[:4] = wide[-4:] = 0
        self.assertAlmostEqual(self.lamp(wide).v, self.lamp(film).v, delta=0.01)
        # Black on one side only is part of the picture.
        self.assertEqual(screen.without_bars(picture((8, (0, 0, 0)), (28, (1, 1, 1)))).shape[0], 36)

    def test_two_equal_colours_do_not_take_turns(self):
        from quarclights import screen
        glow, settings = screen.Glow(), dict(paths.DEFAULTS, screen_smooth=0.0)
        first = glow.next(picture((18, (0.1, 0.2, 0.9)), (18, (0.1, 0.9, 0.2))), 0.0, settings)
        for i, more in enumerate((19, 17, 19, 17)):  # a little more of one, then of the other
            glow.next(picture((more, (0.1, 0.2, 0.9)), (36 - more, (0.1, 0.9, 0.2))), 0.1 * (i + 1), settings)
            self.assertAlmostEqual(glow.current.h, first.h, delta=3)

    def test_the_lamps_slow_fade_is_only_used_when_softness_is_wanted(self):
        self.assertFalse(self.lamp((36, (0.2, 0.5, 0.8)), screen_smooth=0.2).fade)
        self.assertTrue(self.lamp((36, (0.2, 0.5, 0.8)), screen_smooth=0.8).fade)

    def test_a_light_that_did_not_arrive_is_offered_again(self):
        from quarclights import screen
        glow, settings = screen.Glow(), dict(paths.DEFAULTS)
        still = picture((36, (0.2, 0.5, 0.8)))
        glow.next(still, 0.0, settings)
        self.assertIsNone(glow.next(still, 0.1, settings))
        glow.missed()
        self.assertIsNotNone(glow.next(still, 0.2, settings))
        self.assertEqual(glow.pause(0.3), screen.EVERY)
        self.assertEqual(glow.pause(5.0), screen.STILL_EVERY)

    def test_a_music_show_can_take_its_colours_from_the_screen(self):
        e = an_engine({"palette": "screen"})
        flash = Light(120, 1.0, 0.8)
        self.assertEqual(e._tinted(flash), flash)  # nothing seen yet
        e.screen_colour = Light(230, 0.9, 0.2)
        self.assertEqual(e._tinted(flash), Light(230, 0.9, 0.8))
        white = Light(white=0.7, v=0.8)
        self.assertEqual(e._tinted(white), white)  # the white hits stay white

    def test_changes_gently_and_stays_quiet_when_nothing_changes(self):
        from quarclights import screen
        glow, settings = screen.Glow(), dict(paths.DEFAULTS, screen_smooth=0.5)
        first = glow.next(picture((36, (0.1, 0.1, 0.1))), 0.0, settings)
        self.assertIsNone(glow.next(picture((36, (0.1, 0.1, 0.1))), 0.1, settings))
        brighter = [glow.next(picture((36, (0.4, 0.4, 0.4))), 0.2 + i / 10, settings) for i in range(10)]
        levels = [first.v] + [light.v for light in brighter if light]
        self.assertGreater(len(levels), 4)
        self.assertEqual(levels, sorted(levels))

    def test_screen_mode_follows_the_screen_not_the_music(self):
        now = [0.0]
        e = an_engine({"mode": "screen"}, lambda: now[0])
        noise = np.random.default_rng(1).normal(0, 0.1, SR // 10).astype(np.float32)
        for _ in range(100):
            e.feed(now[0], noise)
            now[0] += 0.1
            e.tick(now[0])
            e.listen(now[0])
        self.assertEqual((e.state, e.bulb.sent), ("screen", []))
        for i in range(20):  # a strobing film: ten changes a second
            now[0] += 0.1
            e.show_screen(Light(v=1.0 if i % 2 == 0 else 0.0, white=0.5))
        bright = [t for t, light in e.bulb.sent if light.v > 0.5]
        self.assertLessEqual(max(sum(a <= b < a + 1 for b in bright) for a in bright), 3)
        e.settings["mode"] = "music"
        e.tick(now[0])
        e.listen(now[0])
        self.assertEqual((e.state, len(e.bulb.released)), ("idle", 1))


def tone(level, seconds=0.1):
    return (level * np.random.default_rng(2).standard_normal(int(seconds * SR))).astype(np.float32)


class Sound(unittest.TestCase):
    """How loud it is, for screen glow that follows the sound."""

    def heard(self, meter, levels, seconds=1.5):
        """So long at each level; what is taken at the end of each."""
        out, t = [], 0.0
        for level in levels:
            for _ in range(int(seconds * 10)):
                meter.feed(t, tone(level))
                t += 0.1
                value = meter.take(t)
            out.append(value)
        return out

    def test_the_same_at_any_volume(self):
        from quarclights.audio import Loudness
        loud = self.heard(Loudness(3e-6), [0.3, 0.3, 0.05, 0.3])
        quiet = self.heard(Loudness(3e-6), [0.006, 0.006, 0.001, 0.006])
        np.testing.assert_allclose(loud, quiet, atol=0.01)
        self.assertGreater(loud[1], 0.95)
        self.assertLess(loud[2], 0.45)  # 16 dB down
        self.assertGreater(loud[3], 0.95)

    def test_silence_is_no_sound_after_a_while(self):
        from quarclights.audio import Loudness
        meter = Loudness(3e-6)
        self.assertIsNone(meter.take(0.0))
        values = self.heard(meter, [0.3, 0, 0, 0, 0, 0, 0, 0, 0], seconds=0.5)
        self.assertLess(values[2], 0.25)  # quiet: dim
        self.assertIsNone(values[-1])    # gone: the picture alone

    def test_a_shot_is_not_missed_between_two_looks(self):
        from quarclights.audio import Loudness
        meter = Loudness(3e-6)
        for i in range(30):
            meter.feed(i / 100, tone(0.02, 0.01))
        meter.take(0.3)
        meter.feed(0.30, tone(0.5, 0.03))
        for i in range(33, 60):
            meter.feed(i / 100, tone(0.02, 0.01))
        self.assertGreater(meter.take(0.6), 0.9)


class GlowWithSound(unittest.TestCase):
    def glow(self, sounds, rgb=(0.2, 0.5, 0.8), step=1.0, **settings):
        from quarclights import screen
        glow, settings = screen.Glow(), dict(paths.DEFAULTS, **settings)
        out = []
        for i, sound in enumerate(sounds):
            glow.next(picture((36, rgb)), i * step, settings, sound)
            out.append(glow.current)
        return out

    def test_loud_is_bright_and_the_colour_stays_the_screens(self):
        silent, loud, quiet = self.glow([None, 1.0, 0.2], rgb=(0.1, 0.25, 0.4), step=5.0)
        self.assertGreater(loud.v, silent.v + 0.1)
        self.assertLess(quiet.v, silent.v)
        self.assertEqual((loud.h, loud.s), (silent.h, silent.s))

    def test_without_sound_it_is_the_picture_again(self):
        first, _, after = self.glow([None, 1.0, None], step=5.0)
        self.assertAlmostEqual(after.v, first.v, delta=0.01)

    def test_the_picture_alone_when_asked(self):
        silent, loud = self.glow([None, 1.0], screen_sound=0.0)
        self.assertAlmostEqual(loud.v, silent.v, delta=0.001)

    def test_a_bang_does_not_wait_for_its_turn(self):
        from quarclights import screen
        glow, settings = screen.Glow(), dict(paths.DEFAULTS, screen_sound=1.0)
        dark = picture((36, (0.1, 0.25, 0.4)))
        self.assertIsNotNone(glow.next(dark, 0.0, settings, 0.3))
        self.assertIsNone(glow.next(dark, 0.04, settings, 0.4))     # a small change waits
        self.assertIsNotNone(glow.next(dark, 0.05, settings, 1.0))  # a bang does not
        self.assertIsNone(glow.next(dark, 0.06, settings, 0.3))
        self.assertIsNotNone(glow.next(dark, 0.12, settings, 0.3))  # its turn

    def test_no_slow_fade_while_following_sound(self):
        self.assertTrue(self.glow([None], screen_smooth=0.8)[0].fade)
        self.assertFalse(self.glow([0.5], screen_smooth=0.8)[0].fade)


class HearingAtOnce(unittest.TestCase):
    def test_loudness_comes_from_the_sound_not_yet_resampled(self):
        from unittest import mock
        from quarclights import app
        from quarclights.bulb import NullBulb
        capture = mock.Mock(device="x")
        running = app.App(library.Library([], tempfile.mkdtemp()), NullBulb(), dict(paths.DEFAULTS), capture)
        self.assertIsNone(running.engine.sound(1.0))
        capture.listener(1.0, tone(0.2, 0.01), 48000)
        self.assertAlmostEqual(running.engine.sound(1.01), 1.0, delta=0.01)


class MusicElseScreen(Library3):
    """Mode "both": the show while music plays, the screen when none does."""

    def test_takes_turns(self):
        songs = {n: t[0] for n, t in self.tracks.items()}
        player = sim.Player(songs)
        run = sim.Sim(self.library, player, dict(paths.DEFAULTS, mode="both", latency_ms=-25), tracker=NoTracker())
        engine, screen_light = run.engine, Light(210, 1.0, 0.3)
        took = {}

        def part(label, seconds):
            took[label] = []
            for _ in range(int(seconds * 10)):
                run.run(0.1)
                took[label].append(engine.show_screen(screen_light))

        part("silence", 3)
        player.name, player.position, player.playing = "one", 10.0, True
        part("music", 20)
        player.playing = False
        part("paused", 6)
        player.playing = True
        part("again", 8)
        self.assertTrue(all(took["silence"][2:]))
        self.assertFalse(any(took["music"][80:]))  # recognised by then: the show's
        self.assertFalse(any(took["paused"][:12]))  # a break in a song does not hand it over
        self.assertTrue(all(took["paused"][25:]))
        self.assertFalse(any(took["again"][15:]))
        self.assertEqual(run.bulb.released, [])  # the screen has it: not given back
        engine.settings["mode"] = "music"
        player.playing = False
        run.run(8)
        self.assertEqual(len(run.bulb.released), 1)

    def test_sound_without_a_beat_leaves_it_to_the_screen(self):
        now = [0.0]
        e = an_engine({"mode": "both"}, lambda: now[0])
        for i in range(60):
            e.feed(now[0], tone(0.1))
            now[0] += 0.1
            e.tick(now[0])
            e.listen(now[0])
        self.assertEqual(e.state, "live")
        self.assertTrue(e.show_screen(Light(210, 1.0, 0.3)))
        self.assertTrue(e.busy)


class Live(unittest.TestCase):
    def test_the_page_is_told_of_each_light_at_once(self):
        from quarclights import engine
        from quarclights.bulb import NullBulb
        e = engine.Engine(library.Library([], tempfile.mkdtemp()), NullBulb(), dict(paths.DEFAULTS), tracker=NoTracker())
        running = web.server(type("App", (), {"engine": e})(), 4198)
        threading.Thread(target=running.serve_forever, daemon=True).start()
        try:
            with urllib.request.urlopen("http://127.0.0.1:4198/api/light", timeout=5) as stream:
                self.assertEqual(stream.readline(), b"data: null\n")
                stream.readline()
                sent = time.perf_counter()
                e._send(Light(240, 1.0, 1.0), 1.0)
                line = stream.readline()
                self.assertLess(time.perf_counter() - sent, 0.05)
                self.assertEqual(json.loads(line[6:])["h"], 240)
        finally:
            running.shutdown()
            running.server_close()


class Page(unittest.TestCase):
    def test_the_page_shows_the_true_colours(self):
        import re
        page = web.PAGE.read_text(encoding="utf-8")
        shown = json.loads(re.search(r"const PALETTES = (\{.*?\});", page).group(1))
        self.assertEqual({name: tuple(hues) for name, hues in shown.items()}, show.PALETTES)

    def test_a_second_program_does_not_get_the_same_port(self):
        with self.assertRaises(OSError):
            web.server(None, 4199)

    @classmethod
    def setUpClass(cls):
        class App:
            class engine:
                set_enabled = staticmethod(lambda on: None)

            def status(self):
                return {"ok": True}

            def change(self, changes):
                pass

            save = rename = staticmethod(lambda name, other=None: name == "free")
            unsave = staticmethod(lambda name: name == "free")

        cls.server = web.server(App(), 4199)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def code(self, path, data=None, headers={}):
        request = urllib.request.Request(f"http://127.0.0.1:4199{path}", data=data, headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=5) as answer:
                return answer.status
        except urllib.error.HTTPError as error:
            return error.code

    def test_answers_this_pc_only(self):
        self.assertEqual(self.code("/api/status"), 200)
        self.assertEqual(self.code("/api/status", headers={"Host": "elsewhere.example"}), 403)
        self.assertEqual(self.code("/api/enabled", data=b"on=false"), 403)
        body = json.dumps({"on": False}).encode()
        self.assertEqual(self.code("/api/enabled", data=body, headers={"Content-Type": "application/json"}), 200)

    def test_a_refused_name_is_told(self):
        for path in ("/api/save", "/api/rename", "/api/unsave"):
            for name, code in (("free", 200), ("taken", 409)):
                self.assertEqual(self.code(path, data=json.dumps({"name": name, "to": "x"}).encode(),
                                           headers={"Content-Type": "application/json"}), code)


if __name__ == "__main__":
    unittest.main()
