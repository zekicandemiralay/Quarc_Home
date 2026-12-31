"""What the light does, and when. Times are in the song's own seconds; getting
them to the bulb on time is the engine's job.

Looks:
  auto    follows the song: slow colour in quiet bars, flashes on the beat when
          the drums are in, a rise before them and a white hit when they land
  pulse   a soft swell on every beat
  strobe  hard white flashes on the kick drum
  calm    one slow colour change per bar

The other settings change how a look is played; see Style. Their defaults are
the show as it was first liked.
"""
from bisect import bisect_left, bisect_right

from .bulb import Light

LOOKS = ("auto", "pulse", "strobe", "calm")
FLASH_ON = ("beat", "half", "bar", "bass")
COLOUR_EVERY = ("beat", "bar", "4bars")
# No pure red: flashing saturated red is the riskiest kind for photosensitivity.
PALETTES = {
    "neon": (300, 195, 265, 170),
    "sunset": (28, 330, 45, 285),
    "ocean": (205, 235, 172, 262),
    "forest": (125, 85, 165, 55),
}
SATURATION = 0.95
WHITES = (0.0, 0.5, 1.0, 0.25)  # warm to cool: the colours of the "white" palette


def _clip(value, low, high):
    return max(low, min(high, value))


class Style:
    """The user's choices, turned into numbers."""

    def __init__(self, settings, seed=0):
        self.look = settings.get("look", "auto")
        self.peak = 0.3 + 0.7 * _clip(settings.get("intensity", 0.8), 0.0, 1.0)
        self.floor = max(0.02, self.peak * _clip(settings.get("glow", 0.08), 0.0, 0.5))
        self.glow = _clip(settings.get("glow", 0.08), 0.0, 0.5)
        self.length = _clip(settings.get("flash_length", 0.09), 0.04, 0.3)
        self.gap = 0.98 / _clip(settings.get("max_flashes", 3.0), 0.5, 3.0)
        # Bass hits can fall anywhere, so they are spaced so that no second holds a fourth.
        self.bass_gap = 1.02 / _clip(settings.get("max_flashes", 3.0), 0.5, 3.0)
        self.flash_on = settings.get("flash_on", "beat")
        self.punch = _clip(settings.get("bass_punch", 0.2), 0.0, 1.0)
        self.bass_sense = _clip(settings.get("bass_sense", 0.5), 0.0, 1.0)
        self.colour_every = settings.get("colour_every", "4bars")
        self.white_flashes = settings.get("white_flashes", True)
        self.calm_parts = settings.get("calm_parts", True)
        name = settings.get("palette", "auto")
        if name == "white":
            self.hues = None
        elif name == "one":  # not near pure red, see PALETTES
            self.hues = (_clip(settings.get("hue", 200), 20, 340),)
        else:
            self.hues = PALETTES.get(name) or list(PALETTES.values())[seed % len(PALETTES)]

    def light(self, i, v, fade=False):
        """Colour number i of the palette at brightness v."""
        if self.hues is None:
            return Light(v=v, white=WHITES[i % len(WHITES)], fade=fade)
        return Light(self.hues[i % len(self.hues)], SATURATION, v, fade=fade)

    def colour(self, bar, flash):
        """Which colour of the palette, by bar number and count of flashes."""
        if self.colour_every == "beat":
            return flash
        return bar if self.colour_every == "bar" else bar // 4

    def loudness(self, strength):
        """Brightness factor for a beat whose bass is this strong (0-1)."""
        return 1 - self.punch * (1 - strength)

    def wants(self, in_bar, stride):
        """Whether this beat of the bar gets a flash."""
        if self.flash_on == "bar":
            return in_bar == 0
        return in_bar % (max(2, stride) if self.flash_on == "half" else stride) == 0

    def flash(self, t, period, i, top, floor, white=None):
        """A jump to `top` on the beat, then easing down until the next one."""
        hold = min(self.length, period * (0.3 if self.length <= 0.09 else 0.7))
        if white is not None and self.white_flashes:
            return [(t, Light(v=top, white=white)), (t + hold, Light(v=floor, white=white, fade=True))]
        return [(t, self.light(i, top)), (t + hold, self.light(i, floor, True))]

    def bass_hits(self, m, allowed=None, share=1.0):
        """(time, strength) of the bass hits to flash on. They are ranked, the
        strongest first and among near equals those on a bar start or a beat; the
        sensitivity says how far down the list to go: from about one every three
        seconds to as many as fit under the flash limit in this song.
        allowed(time): where flashing is wanted at all; share: how much of the
        song that is."""
        def on(times, t):
            a = bisect_left(times, t - 0.07)
            return a < len(times) and times[a] <= t + 0.07

        def rank(hit):
            t, strength = hit
            place = 0.15 if on(m["downbeats"], t) else 0.08 if on(m["beats"], t) else 0.0
            # Equals are taken evenly through the song, not the earliest first:
            # reversing the bar number's bits gives every 8th bar, then every 4th...
            bar = max(0, bisect_left(m["downbeats"], t + 0.07) - 1)
            return round(strength, 1) + place, -int(format(bar, "016b")[::-1], 2), -t

        times, fitting = [], []  # in time order; in rank order
        for t, strength in sorted(m.get("bass") or m["kicks"], key=rank, reverse=True):
            a = bisect_left(times, t)
            if (a and t - times[a - 1] < self.bass_gap) or (a < len(times) and times[a] - t < self.bass_gap):
                continue
            if allowed is None or allowed(t):
                times.insert(a, t)
                fitting.append((t, strength))
        fewest = min(len(fitting), 0.3 * m["duration"] * share)
        return sorted(fitting[:round(fewest + (len(fitting) - fewest) * self.bass_sense)])


def uneven(bars, beats, duration):
    """Bars whose beats are not evenly spaced: free playing, or the model
    guessing. Flashes there would look random."""
    out = []
    ends = [b[0] for b in bars[1:]] + [duration]
    for (start, _, _), end in zip(bars, ends):
        a, z = bisect_left(beats, start - 0.05), bisect_left(beats, end - 0.05)
        near = beats[max(0, a - 2):z + 2]
        gaps = [y - x for x, y in zip(near, near[1:])]
        if len(gaps) < 2:
            out.append(True)
            continue
        usual = sorted(gaps)[len(gaps) // 2]
        out.append(sum(abs(g - usual) <= 0.15 * usual for g in gaps) < 0.6 * len(gaps))
    return out


def sections(bars, ragged=(), calm_parts=True):
    """Each bar as 'calm', 'groove', 'drive', 'build' or 'drop'. ragged: per
    bar, whether its beats are uneven (then it is calm)."""
    kinds = []
    for _, energy, kicks in bars:
        if calm_parts and (energy < 0.4 or (kicks < 0.25 and energy < 0.8)):
            kinds.append("calm")
        elif kicks >= 0.5 and energy >= 0.7:
            kinds.append("drive")
        else:
            kinds.append("groove")
        if len(ragged) >= len(kinds) and ragged[len(kinds) - 1]:
            kinds[-1] = "calm"
    # A quiet stretch giving way to a full one: the bar before rises, the
    # first full bar hits.
    for i in range(2, len(kinds)):
        if kinds[i] == "drive" and kinds[i - 1] == "calm" and kinds[i - 2] == "calm":
            kinds[i - 1], kinds[i] = "build", "drop"
    return kinds


class MapShow:
    """The whole show for an analysed song, worked out ahead."""

    def __init__(self, beatmap, settings, seed=0):
        style = Style(settings, seed)
        self._hits = None
        cues = self._build(beatmap, style)
        cues.sort(key=lambda c: c[0])
        self.times = [c[0] for c in cues]
        self.lights = [c[1] for c in cues]
        hits = style.bass_hits(beatmap) if self._hits is None else self._hits
        self.bass_per_minute = round(60 * len(hits) / max(1.0, beatmap["duration"]))

    def cues(self, start, end):
        """(time, Light) with start <= time < end."""
        a, z = bisect_left(self.times, start), bisect_left(self.times, end)
        return list(zip(self.times[a:z], self.lights[a:z]))

    def _build(self, m, style):
        look, peak, floor, gap = style.look, style.peak, style.floor, style.gap
        beats, kick = m["beats"], m["kick"]
        bars = m["bars"]
        starts = [b[0] for b in bars]
        on_bass = style.flash_on == "bass"
        # Bass hits are heard, not guessed, so uneven beats do not matter to them.
        ragged = () if on_bass else uneven(bars, beats, m["duration"])
        kinds = sections(bars, ragged, style.calm_parts)
        downs = set(m["downbeats"])
        period = 60 / m["bpm"] if m["bpm"] else 0.5

        def bar_of(t):
            return max(0, bisect_right(starts, t + 0.05) - 1)

        if look == "calm":
            return [(t, style.light(i, peak * (0.25 + 0.5 * e), fade=True)) for i, (t, e, _) in enumerate(bars)]

        if look == "strobe":
            hits = [t for t, _ in style.bass_hits(m)] or beats
            off = peak * style.glow if style.glow > 0.08 else 0.0
            out, last = [], -10.0
            for t in hits:
                if t - last >= gap:
                    out += [(t, Light(v=peak, white=0.8)), (t + style.length - 0.02, Light(v=off, white=0.8))]
                    last = t
            return out

        out = []
        stride = 1 if period >= gap else 2  # too fast to flash every beat
        in_bar, last_flash, count = 0, -10.0, 0
        for i, t in enumerate(beats):
            in_bar = 0 if t in downs else in_bar + 1
            bar = bar_of(t)
            kind = kinds[bar] if kinds else "groove"
            strength = kick[i] if i < len(kick) else 0.0

            if look != "pulse" and kind == "calm":
                if in_bar == 0:
                    out.append((t, style.light(bar, peak * 0.45, fade=True)))
                elif in_bar == 2:
                    out.append((t, style.light(bar, peak * 0.15, fade=True)))
                continue

            if on_bass or not style.wants(in_bar, stride):
                continue

            if look == "pulse":
                c = style.colour(bar, count)
                top = peak * (1.0 if in_bar == 0 else 0.75) * style.loudness(strength)
                out.append((t - 0.1, style.light(c, top, fade=True)))
                out.append((t + period * 0.4, style.light(c, floor * 2, fade=True)))
                count += 1
                continue

            if t - last_flash < gap:
                continue
            c = style.colour(bar, count)
            if kind == "build":
                end = bars[bar + 1][0] if bar + 1 < len(bars) else m["duration"]
                progress = min(1.0, max(0.0, (t - bars[bar][0]) / max(0.1, end - bars[bar][0])))
                out += style.flash(t, period, c, peak * (0.3 + 0.7 * progress), floor,
                                   white=0.3 if progress > 0.6 else None)
            elif kind == "drop" and in_bar == 0 and style.white_flashes:
                out += [(t, Light(v=1.0, white=0.7)),
                        (t + min(0.22, period * 0.6), style.light(c, floor, fade=True))]
            else:
                full = kind in ("drive", "drop")
                top = peak * (1.0 if in_bar == 0 else 0.75 if full else 0.55) * style.loudness(strength)
                accent = full and in_bar == 0 and bar % 4 == 0
                low = floor if full else floor * 2
                if accent and style.white_flashes:
                    out += style.flash(t, period, c, peak, low, white=0.7)
                elif top > low + 0.02:  # else no bass worth a flash
                    out += style.flash(t, period, c, top, low)
                else:
                    continue
            last_flash, count = t, count + 1

        if on_bass:
            out += self._on_bass(m, style, kinds, bar_of, period)
        return out

    def _on_bass(self, m, style, kinds, bar_of, period):
        """Flashes on the bass hits themselves, wherever they fall."""
        def flashing(t):
            return style.look == "pulse" or not kinds or kinds[bar_of(t)] != "calm"

        share = 1.0 if style.look == "pulse" or not kinds else sum(k != "calm" for k in kinds) / len(kinds)
        self._hits = style.bass_hits(m, flashing, share)
        out, count = [], 0
        for t, strength in self._hits:
            bar = bar_of(t)
            c = style.colour(bar, count)
            top = style.peak * style.loudness(strength)
            if top <= style.floor + 0.02:
                continue
            if style.look == "pulse":
                out.append((t - 0.1, style.light(c, top, fade=True)))
                out.append((t + period * 0.4, style.light(c, style.floor * 2, fade=True)))
            else:
                out += style.flash(t, period, c, top, style.floor)
            count += 1
        return out


def live_cues(grid, settings, start, end, energy=1.0, seed=0):
    """The show for music followed live: only the beats just ahead are known.
    energy: how loud it is now against its recent loudest, 0-1. The bass of
    what is coming is not known, so the bass settings do not apply."""
    style = Style(settings, seed)
    look, peak, floor = style.look, style.peak, style.floor
    stride = 1 if grid.period >= style.gap else 2
    sure = grid.confidence >= 0.45 and (energy >= 0.35 or not style.calm_parts)
    out = []
    # A little before the window too: the easing down after a beat may fall in it.
    for t, down in grid.beats(start - grid.period, end + 0.1):
        number = int(round((t - (grid.downbeat if grid.downbeat is not None else grid.anchor)) / grid.period))
        in_bar = number % 4
        if look == "calm" or not sure:
            if in_bar == 0:  # no clear beat: drift, do not guess
                out.append((t, style.light(number // 4, peak * (0.15 + 0.35 * energy), fade=True)))
            continue
        if not style.wants(in_bar, stride):
            continue
        c = style.colour(number // 4, number)
        top = peak * (1.0 if down else 0.7) * (0.6 + 0.4 * energy)
        if look == "pulse":
            out.append((t - 0.1, style.light(c, top, fade=True)))
            out.append((t + grid.period * 0.4, style.light(c, floor * 2, fade=True)))
        elif look == "strobe":
            out += [(t, Light(v=peak, white=0.8)), (t + style.length - 0.02, Light(v=0.0, white=0.8))]
        else:
            out += style.flash(t, grid.period, c, top, floor)
    return sorted((c for c in out if start <= c[0] < end), key=lambda c: c[0])
