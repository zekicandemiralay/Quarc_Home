"""The songs that are known: their fingerprints (to recognise them) and beat
maps (to light them). Both are worked out once and cached.

No audio is ever stored here, only these derived numbers.
"""
import hashlib
import json
import threading
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from . import analyze, audio, fingerprint, paths


@dataclass
class Song:
    key: str
    name: str
    duration: float
    path: Path | None = None  # None: learned by listening


@dataclass
class Match:
    song: int
    position: float  # where in the song the snippet starts
    score: float
    ratio: float     # score against the best other explanation

    @property
    def certain(self):
        return self.score >= 25 and self.ratio >= 1.5

    @property
    def plausible(self):
        return self.score >= 12 and self.ratio >= 1.25


def key_of(path):
    stat = path.stat()
    return hashlib.sha1(f"{path.name}|{stat.st_size}".encode()).hexdigest()[:16]


class Library:
    def __init__(self, folders=(), cache=paths.CACHE):
        self.folders = [Path(f) for f in folders]
        self.cache = Path(cache)
        self.songs: list[Song] = []
        self.prints = []
        self.index = fingerprint.Index([])
        self.twins = {}
        self._maps = {}
        self._lock = threading.Lock()      # the song list and the index
        self._analysing = threading.Lock()  # one beat analysis at a time

    def files(self):
        found = []
        for folder in self.folders:
            if folder.is_dir():
                found += [p for p in folder.rglob("*") if p.suffix.lower() in audio.AUDIO_SUFFIXES]
        return sorted(found)

    def load(self, progress=None, workers=6):
        """Fingerprint what is new, then build the index."""
        self.cache.mkdir(parents=True, exist_ok=True)
        files = self.files()
        done = 0

        def one(path):
            nonlocal done
            try:
                entry = self._fingerprinted(path)
            except Exception as error:  # a broken file must not stop the rest
                print(f"skipped {path.name}: {error}")
                entry = None
            done += 1
            if progress:
                progress(done, len(files))
            return entry

        with ThreadPoolExecutor(workers) as pool:
            entries = [e for e in pool.map(one, files) if e]
        for saved in sorted(self.cache.glob("learned-*.npz")):
            entries.append(self._read(saved, None))
        with self._lock:
            self.songs = [song for song, _ in entries]
            self.prints = [p for _, p in entries]
            self.index = fingerprint.Index(self.prints)
            self.twins = self._find_twins()
            if self.twins:  # the same recording saved twice would look like a tie
                none = (self.prints[0][0][:0], self.prints[0][1][:0])
                self.prints = [none if i in self.twins else p for i, p in enumerate(self.prints)]
                self.index = fingerprint.Index(self.prints)
        return len(self.songs)

    def _find_twins(self):
        """{song: the song it is a copy of}. The same recording saved twice
        would look like a tie and never be recognised, so one is left out of the
        index (the longer file stays).

        Two copies share 20 % or more of their fingerprints, even when encoded
        differently; unrelated songs about 1 %. The shared part must also sit
        at the same offset in two places, which a sample or a remix does not."""
        twins = {}
        window = int(5 / fingerprint.FRAME)
        for i in sorted(range(len(self.songs)), key=lambda i: -self.songs[i].duration):
            if i in twins:
                continue
            h, t = self.prints[i]
            offsets = {}
            for where in (0.25, 0.5, 0.75):
                start = int(self.songs[i].duration * where / fingerprint.FRAME)
                inside = (t >= start) & (t < start + window)
                other = self.index.match_hashes(h[inside], t[inside] - start, skip=i)
                if other and other[2] >= max(30, 0.1 * inside.sum()):
                    offsets.setdefault(other[0], []).append(other[1] - start * fingerprint.FRAME)
            for other, found in offsets.items():
                if other not in twins and any(sum(abs(a - b) < 0.3 for b in found) >= 2 for a in found):
                    twins[other] = i
        return twins

    def _read(self, saved, path):
        with np.load(saved, allow_pickle=False) as data:
            song = Song(saved.stem, str(data["name"]), float(data["duration"]), path)
            return song, (data["h"].astype(np.int32), data["t"])

    def _write(self, key, name, duration, prints):
        np.savez(self.cache / f"{key}.npz", h=prints[0], t=prints[1], name=name, duration=duration)

    def _fingerprinted(self, path):
        key = key_of(path)
        saved = self.cache / f"{key}.npz"
        if saved.exists():
            try:
                return self._read(saved, path)
            except (OSError, ValueError, KeyError):
                saved.unlink()
        y = audio.decode(path)
        if len(y) < 5 * audio.SR:
            return None
        prints = fingerprint.of(y)
        name = audio.title(path)
        self._write(key, name, len(y) / audio.SR, prints)
        return Song(key, name, len(y) / audio.SR, path), prints

    # --- beat maps ---

    def has_map(self, i):
        song = self.songs[i]
        return song.key in self._maps or self._saved_map(song.key) is not None

    def _saved_map(self, key):
        try:
            found = json.loads((self.cache / f"{key}.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        return found if found.get("version") == analyze.VERSION else None

    def add_bass(self, i):
        """Measure the bass hits of a map made before they were kept (about a
        second), and keep them with it."""
        song = self.songs[i]
        found = self.beatmap(i, compute=False)
        if not found or "bass" in found or not song.path:
            return
        try:
            found["bass"] = analyze.bass_hits(audio.decode(song.path))
        except Exception as error:  # the strong hits in the map have to do
            print(f"no bass for {song.name}: {error}")
            found["bass"] = []
            return
        saved = self._saved_map(song.key)
        if saved:
            saved["bass"] = found["bass"]
            (self.cache / f"{song.key}.json").write_text(json.dumps(saved), encoding="utf-8")

    def beatmap(self, i, compute=True):
        """The song's beat map; works it out (a few seconds) if need be."""
        song = self.songs[i]
        found = self._maps.get(song.key)
        if not found and (saved := self._saved_map(song.key)):
            found = analyze.repair(saved)
        if not found and compute and song.path:
            with self._analysing:
                found = self._saved_map(song.key)
                if not found:
                    found = analyze.analyze(audio.decode(song.path))
                    self.cache.mkdir(parents=True, exist_ok=True)
                    (self.cache / f"{song.key}.json").write_text(json.dumps(found), encoding="utf-8")
        if found:
            self._maps[song.key] = found
        return found

    # --- recognising ---

    def match(self, y, only=None, near=None, tolerance=2.0):
        rms = float(np.sqrt(np.mean(np.square(y)))) if len(y) else 0.0
        if rms < 1e-6:
            return None
        found = self.index.match(y * (0.1 / rms), only=only, near=near, tolerance=tolerance)
        if not found:
            return None
        song, position, score, rival = found
        return Match(song, position, score, score / max(rival, 1.0))

    def add_builtin(self, key, name, y, beatmap):
        """A song made by the program itself (the calibration metronome)."""
        prints = fingerprint.of(y)
        self._maps[key] = beatmap
        with self._lock:
            songs = self.songs + [Song(key, name, len(y) / audio.SR)]
            all_prints = self.prints + [prints]
            self.index, self.songs, self.prints = fingerprint.Index(all_prints), songs, all_prints

    # --- learning by listening ---

    def learn(self, y, name):
        """Remember music that was just heard, so that next time it is known.
        Only if it has a steady beat; the sound itself is not kept."""
        if len(y) < 60 * audio.SR:
            return None
        y = y * (0.1 / max(1e-6, float(np.sqrt(np.mean(np.square(y))))))  # heard at any volume
        with self._analysing:
            beatmap = analyze.analyze(y)
        gaps = np.diff(beatmap["beats"])
        if len(gaps) < 60 or np.mean(np.abs(gaps - np.median(gaps)) < 0.1 * np.median(gaps)) < 0.8:
            return None
        prints = fingerprint.of(y)
        duration = len(y) / audio.SR
        # Pieces learned earlier that are only a part of this one give way to it.
        whole = fingerprint.Index([prints])
        parts = [i for i, song in enumerate(self.songs)
                 if song.path is None and song.duration < duration - 5 and self._inside(i, whole)]
        known = self.match(y[len(y) // 2 - 5 * audio.SR: len(y) // 2 + 5 * audio.SR])
        if known and known.certain and known.song not in parts:
            return None
        key = "learned-" + hashlib.sha1(prints[0].tobytes()).hexdigest()[:12]
        self.cache.mkdir(parents=True, exist_ok=True)
        self._write(key, name, duration, prints)
        (self.cache / f"{key}.json").write_text(json.dumps(beatmap), encoding="utf-8")
        with self._lock:
            songs = self.songs + [Song(key, name, duration)]
            all_prints = self.prints + [prints]
            # Emptied, not removed: others hold on to songs by their number.
            for i in parts:
                all_prints[i] = (prints[0][:0], prints[1][:0])
            index = fingerprint.Index(all_prints)
            self.index, self.songs, self.prints = index, songs, all_prints
        for i in parts:
            if self.songs[i].key != key:
                for kind in ("npz", "json"):
                    (self.cache / f"{self.songs[i].key}.{kind}").unlink(missing_ok=True)
        return key

    def known(self):
        """[(key, name, seconds, learned by listening)] of the songs, by name."""
        with self._lock:
            found = [(s.key, s.name, s.duration, s.path is None) for s, p in zip(self.songs, self.prints)
                     if s.path or (s.key.startswith("learned-") and len(p[0]))]
        return sorted(found, key=lambda s: s[1].lower())

    def forget(self, key):
        """Forget a song learned by listening. True if there was one."""
        if not key.startswith("learned-"):
            return False
        with self._lock:
            i = next((i for i, s in enumerate(self.songs) if s.key == key and len(self.prints[i][0])), None)
            if i is None:
                return False
            # Emptied, not removed: others hold on to songs by their number.
            prints = list(self.prints)
            prints[i] = (prints[i][0][:0], prints[i][1][:0])
            self.index, self.prints = fingerprint.Index(prints), prints
        for kind in ("npz", "json"):
            (self.cache / f"{self.songs[i].key}.{kind}").unlink(missing_ok=True)
        return True

    def _inside(self, i, index):
        """Whether the middle of song i is found in the indexed recording."""
        h, t = self.prints[i]
        start = int(self.songs[i].duration / 2 / fingerprint.FRAME)
        middle = (t >= start) & (t < start + int(10 / fingerprint.FRAME))
        found = index.match_hashes(h[middle], t[middle] - start)
        return bool(found) and found[2] >= max(30, 0.1 * middle.sum())
