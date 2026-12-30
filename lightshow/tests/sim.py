"""The engine against a pretend music player, in simulated time.

The player hands the engine what a loopback capture would, 20 ms at a time,
while pausing, seeking and changing songs. Because the simulation knows what is
"really" playing at every moment, each flash can be compared with the true
beat. The bulb is a stand-in that records when it was told what.

    python tests/sim.py [music folder]     runs the script on real songs
"""
import sys
import warnings
from pathlib import Path

warnings.filterwarnings("ignore")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

sys.path.insert(0, str(Path(__file__).resolve().parent))

import numpy as np

import synth
from quarclights import engine as engine_module
from quarclights.audio import SR
from quarclights.bulb import NullBulb

CHUNK = int(0.02 * SR)
TICK = 0.005


class Clock:
    t = 1000.0

    def __call__(self):
        return self.t


class Player:
    """What is playing: a song and where in it, or nothing."""

    def __init__(self, songs, noise=0.0):
        self.songs, self.noise = songs, noise  # songs: {name: samples}
        self.rng = np.random.default_rng(0)
        self.name, self.position, self.playing = None, 0.0, False
        self.volume = 0.6

    def chunk(self):
        out = np.zeros(CHUNK, np.float32)
        if self.playing:
            i = int(round(self.position * SR))
            piece = self.songs[self.name][i:i + CHUNK]
            out[:len(piece)] = piece * self.volume
            if self.noise:  # other sounds mixed in
                out += self.noise * self.rng.standard_normal(CHUNK).astype(np.float32)
            self.position += CHUNK / SR
        return out


class Sim:
    def __init__(self, library, player, settings, tracker=None):
        self.clock = Clock()
        self.bulb = NullBulb(self.clock)
        self.engine = engine_module.Engine(library, self.bulb, settings, clock=self.clock, tracker=tracker)
        self.player = player
        self.truth = []  # (wall time of chunk start, song or None, position)
        self.states = []  # (wall time, state, song name)
        self._next_chunk = self.clock.t  # the capture's clock runs across calls to run()

    def run(self, seconds):
        end = self.clock.t + seconds
        next_listen = self.clock.t
        while self.clock.t < end:
            now = self.clock.t
            if now >= self._next_chunk + CHUNK / SR:  # a chunk is delivered once it has played
                p = self.player
                self.truth.append((self._next_chunk, p.name if p.playing else None, p.position))
                self.engine.feed(self._next_chunk, p.chunk())
                self._next_chunk += CHUNK / SR
            self.engine.tick(now)
            if now >= next_listen:
                self.engine.listen(now)
                next_listen = now + 0.1
                e = self.engine
                name = e.library.songs[e.song].name if e.state == "locked" else None
                self.states.append((now, e.state, name))
            self.clock.t = round(self.clock.t + TICK, 6)

    # --- what the simulation knows ---

    def playing_at(self, t):
        """(song, position) truly playing at wall time t."""
        starts = [c[0] for c in self.truth]
        i = int(np.searchsorted(starts, t, "right")) - 1
        if i < 0 or self.truth[i][1] is None:
            return None, 0.0
        return self.truth[i][1], self.truth[i][2] + (t - self.truth[i][0])

    def flashes(self):
        """Wall times at which the light is seen to jump up (send + latency)."""
        out, level = [], 0.0
        for t, light in self.bulb.sent:
            new = light.luminance()
            if new - level >= 0.1 and not light.fade:
                out.append(t + self.engine.settings["latency_ms"] / 1000)
            level = new
        return out

    def first(self, after, state, name=None):
        return next((t - after for t, s, n in self.states if t >= after and s == state and (name is None or n == name)), None)


def beat_errors(sim, maps, start, end):
    """ms from each flash in [start, end) to the nearest true beat."""
    out = []
    for t in sim.flashes():
        if not start <= t < end:
            continue
        song, position = sim.playing_at(t)
        if song is None:
            out.append(np.nan)  # a flash into silence
            continue
        beats = np.asarray(maps[song]["beats"])
        out.append(1000 * (position - beats[np.argmin(np.abs(beats - position))]))
    return np.array(out)


def scenario(library, names, noise=0.0, settings=None):
    """Play, pause, resume, seek, change song, change to an unknown one."""
    from quarclights import audio, paths

    by_name = {s.name: (i, s) for i, s in enumerate(library.songs)}
    songs = {n: audio.decode(by_name[n][1].path) for n in names if n in by_name}
    for n in names:
        if n not in songs:
            raise SystemExit(f"not in the library: {n}")
    maps = {n: library.beatmap(by_name[n][0]) for n in names}
    # Music the library does not have, with known beats.
    unknown, unknown_beats, _, _ = synth.track(bpm=126, style="four_on_floor", bars=24, seed=9)
    songs["unknown music"] = unknown
    maps["unknown music"] = {"beats": unknown_beats}
    player = Player(songs, noise)
    sim = Sim(library, player, {**paths.DEFAULTS, **(settings or {})})
    marks = {}

    def mark(label, seconds):
        marks[label] = (sim.clock.t, sim.clock.t + seconds)
        sim.run(seconds)

    a, b = names[0], names[1]
    player.name, player.position, player.playing = a, 30.0, True
    mark("start", 25)
    player.playing = False
    mark("pause", 6)
    player.playing = True
    mark("resume", 15)
    player.position += 61.7
    mark("seek", 15)
    player.name, player.position = b, 0.0
    mark("next song (no gap)", 25)
    player.playing = False
    mark("gap", 0.6)
    player.name, player.position, player.playing = a, 0.0, True
    mark("song after a gap", 25)
    player.playing = False
    mark("gap 2", 1.0)
    player.name, player.position, player.playing = "unknown music", 0.0, True
    mark("not in the library", 40)
    player.playing = False
    mark("stop", 8)
    return sim, maps, marks, a, b


def report(sim, maps, marks, a, b):
    expected = {"start": a, "resume": a, "seek": a, "next song (no gap)": b, "song after a gap": a}
    print(f"{'part':22} {'found after':>12} {'flashes':>8} {'off beat: median':>17} {'90th pct':>9} {'within 50 ms':>13}")
    for label, (start, end) in marks.items():
        if label in expected:
            want = expected[label]
            # when the engine says the right song *and* the right place
            found = None
            for t, state, name in sim.states:
                if start + 0.1 <= t < end and state == "locked" and name == want:
                    song, position = sim.playing_at(t - 0.02)
                    if song == want and abs(sim.engine_position.get(t, position) - position) < 0.1:
                        found = t - start
                        break
            settled = start + (found if found is not None else end - start) + 0.2
            errors = beat_errors(sim, maps, settled, end)
            good = errors[~np.isnan(errors)]
            line = f"{label:22} {'never' if found is None else f'{found:.1f} s':>12} {len(errors):8}"
            if len(good):
                line += f" {np.median(good):+14.0f} ms {np.percentile(np.abs(good), 90):6.0f} ms {100 * np.mean(np.abs(errors) <= 50):11.0f} %"
            print(line)
        elif label == "not in the library":
            errors = beat_errors(sim, maps, start + 8, end)  # after it has heard enough
            good = errors[~np.isnan(errors)]
            states = {s for t, s, _ in sim.states if start + 3 <= t < end}
            line = f"{label:22} {'/'.join(sorted(states)):>12} {len(errors):8}"
            if len(good):
                line += f" {np.median(good):+14.0f} ms {np.percentile(np.abs(good), 90):6.0f} ms {100 * np.mean(np.abs(errors) <= 70):8.0f} % <70"
            print(line)
        else:
            during = beat_errors(sim, maps, start + 0.35, end)
            print(f"{label:22} {'':>12} {len(during):8}   flashes while nothing plays")
    print(f"bulb given back {len(sim.bulb.released)} times | commands sent {len(sim.bulb.sent)} | "
          f"flashes blocked by the limiter {sim.engine.guard.dropped}")
    times = np.array(sim.flashes())
    if len(times):
        worst = max(np.sum((times >= t) & (times < t + 1)) for t in times)
        print(f"most flashes in any one second: {worst}")
    for t, text in sim.engine.log:
        print("  log:", text)


def record_positions(sim):
    """Keep the engine's idea of the position next to each state sample."""
    sim.engine_position = {}
    listen = sim.engine.listen

    def wrapped(now):
        listen(now)
        if sim.engine.state == "locked":
            sim.engine_position[now] = sim.engine.position(now)

    sim.engine.listen = wrapped


def main():
    from quarclights import library as library_module, paths

    folder = sys.argv[1] if len(sys.argv) > 1 else paths.DEFAULT_MUSIC[0]
    library = library_module.Library([folder])
    print("songs:", library.load())
    rng = np.random.default_rng(int(sys.argv[2]) if len(sys.argv) > 2 else 5)
    noise = float(sys.argv[3]) if len(sys.argv) > 3 else 0.0
    long_enough = [s.name for s in library.songs if s.duration > 160 and s.path]
    names = [long_enough[i] for i in rng.choice(len(long_enough), 2, replace=False)]
    print("playing:", *names, sep="\n  ")

    original = Sim.__init__

    def init(self, *args, **kwargs):
        original(self, *args, **kwargs)
        record_positions(self)

    Sim.__init__ = init
    report(*scenario(library, names, noise))


if __name__ == "__main__":
    main()
