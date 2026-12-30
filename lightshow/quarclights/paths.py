"""Where things live. Everything personal stays outside the (public, synced)
repository, under %LOCALAPPDATA%\\QuarcHome."""
import json
import os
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
    "learn": False,        # remember unknown music by listening to it
}


def load_settings():
    try:
        saved = json.loads(SETTINGS.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        saved = {}
    return {**DEFAULTS, **saved}


def save_settings(settings):
    HOME.mkdir(parents=True, exist_ok=True)
    SETTINGS.write_text(json.dumps(settings, indent=2), encoding="utf-8")
