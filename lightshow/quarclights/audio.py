"""Decoding music files and naming them."""
import json
import subprocess

import numpy as np

SR = 22050  # everything is analysed as mono at this rate
AUDIO_SUFFIXES = {".mp3", ".m4a", ".flac", ".ogg", ".opus", ".wav", ".aac", ".webm"}


def decode(path, sr=SR):
    """The whole file as mono float32 samples."""
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-nostdin", "-i", str(path), "-vn", "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"],
        capture_output=True, check=True,
    ).stdout
    return np.frombuffer(raw, dtype=np.float32)


def title(path):
    """'Artist - Title' from the file's tags, else its name."""
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format_tags=title,artist", "-of", "json", str(path)],
            capture_output=True, check=True,
        ).stdout
        tags = {k.lower(): v for k, v in json.loads(out).get("format", {}).get("tags", {}).items()}
        name = " - ".join(x for x in (tags.get("artist"), tags.get("title")) if x)
        if name:
            return name
    except (subprocess.CalledProcessError, ValueError, OSError):
        pass
    return path.stem
