"""Where things live. Everything personal stays outside the (public, synced)
repository, under %LOCALAPPDATA%\\QuarcHome."""
import copy
import json
import os
import threading
import time
from pathlib import Path

HOME = Path(os.environ.get("QUARC_HOME_DIR") or Path(os.environ.get("LOCALAPPDATA", Path.home())) / "QuarcHome")
CONFIG = HOME / "config.json"      # Tuya cloud keys (a copy of the server's)
BULB = HOME / "bulb.json"          # the bulb's LAN address and local key
SETTINGS = HOME / "lights.json"    # music folders, delay, look
CACHE = HOME / "cache"             # fingerprints and beat maps; safe to delete

# The songs already copied for the watch make a ready-made first library.
DEFAULT_MUSIC = [str(Path(os.environ.get("LOCALAPPDATA", "")) / "GarminNet" / "music" / "songs")]

DEFAULTS = {
    "music_folders": DEFAULT_MUSIC,
    "latency_ms": 0,       # bulb delay minus speaker delay; `measure` finds it
    "offset_ms": 0,        # your own nudge: + = lights later, - = earlier
    "nudges": {},          # the nudge of each output device (headphones lag more)
    "max_flashes": 3.0,    # per second; see README on flashing light
    "intensity": 0.8,      # 0..1
    "look": "auto",
    "palette": "auto",
    "hue": 200,            # the colour of the "one" palette, 20-340 (never pure red)
    "colour_every": "4bars",  # "beat", "bar", "4bars"
    "white_flashes": True,
    "flash_on": "beat",    # "beat", "half" (every 2nd), "bar", "bass"
    "bass_sense": 0.5,     # 0..1: higher counts weaker bass
    "bass_punch": 0.2,     # 0..1: how much a flash's brightness follows the bass
    "glow": 0.08,          # 0..0.5 of full: the light left between flashes
    "flash_length": 0.09,  # seconds
    "calm_parts": True,    # slow colour in quiet bars
    "learn": False,        # remember unknown music by listening to it
    "mode": "music",       # what the lamp follows: "music", "screen", or "both" (music, else screen)
    "screen_smooth": 0.3,  # 0..1: how gently screen glow changes
    "screen_brightness": 0.8,  # 0.05..1, apart from the music show's
    "screen_floor": 0.08,  # 0..0.6: how much glow a black picture leaves
    "screen_colour": 0.5,  # 0..1: paler or deeper colours; 0.5 matches the screen
    "screen_area": "whole",  # "whole", "middle", "window" (the one in front)
    "screen_sound": 0.5,   # 0..1: how much screen glow's brightness follows the sound's loudness
    "saved": [],           # the user's own, by name: [{"name": ..., "settings": {...}}]
}


def load_settings():
    try:
        saved = json.loads(SETTINGS.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        saved = {}
    return {**copy.deepcopy(DEFAULTS), **(saved if isinstance(saved, dict) else {})}


_saving = threading.Lock()


def save_settings(settings):
    """Written beside the old file and then put in its place, so that ending the
    program at a bad moment cannot leave half a file (all settings lost)."""
    with _saving:
        SETTINGS.parent.mkdir(parents=True, exist_ok=True)
        new = SETTINGS.with_suffix(".new")
        new.write_text(json.dumps(settings, indent=2), encoding="utf-8")
        for attempt in range(20):
            try:
                return os.replace(new, SETTINGS)
            except PermissionError:  # somebody is reading the old one just now
                if attempt == 19:
                    raise
                time.sleep(0.01)
