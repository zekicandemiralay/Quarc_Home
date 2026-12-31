"""python -m quarclights <setup|analyze|run|measure|restore>"""
import argparse
import json
import sys
import threading
import time
import warnings
import webbrowser

from . import paths

PORT = 4111


def setup(args):
    """Find the bulb on this network and fetch its local key, once."""
    import tinytuya

    try:
        tuya = json.loads(paths.CONFIG.read_text(encoding="utf-8-sig"))["tuya"]
    except (OSError, ValueError, KeyError):
        sys.exit(f"Copy the server's config.json to {paths.CONFIG} first (it has the Tuya keys).")
    cloud = tinytuya.Cloud(apiRegion=args.region, apiKey=tuya["id"], apiSecret=tuya["secret"], apiDeviceID=tuya["device"])
    devices = cloud.getdevices()
    if not isinstance(devices, list):
        sys.exit(f"Tuya's cloud answered: {devices}")
    device = next((d for d in devices if d["id"] == tuya["device"]), None)
    if not device or not device.get("key"):
        sys.exit("Tuya's cloud did not give a local key for the bulb.")
    print("got the local key; looking for the bulb on this network...")
    found = tinytuya.find_device(tuya["device"])
    ip = args.ip or found.get("ip")
    if not ip:
        sys.exit("The bulb was not found. Is it on, and this PC on the same Wi-Fi? (or give --ip)")
    version = float(found.get("version") or 3.5)
    paths.HOME.mkdir(parents=True, exist_ok=True)
    paths.BULB.write_text(json.dumps({"id": tuya["device"], "key": device["key"], "ip": ip, "version": version}))
    from .bulb import LanBulb
    state = LanBulb().read()
    print(f"bulb at {ip}, protocol {version}: {'answers' if state else 'does NOT answer'}. Saved to {paths.BULB}")


def analyze(args):
    """Fingerprint the library and work out every beat map ahead of time."""
    from .library import Library

    settings = paths.load_settings()
    library = Library(args.folders or settings["music_folders"])
    if args.folders:
        settings["music_folders"] = args.folders
        paths.save_settings(settings)
    count = library.load(lambda done, total: print(f"\rfingerprints {done}/{total}", end="", flush=True))
    print(f"\n{count} songs")
    todo = [i for i in range(count) if library.songs[i].path and not library.has_map(i)]
    older = [i for i in range(count) if library.songs[i].path and i not in todo]
    for n, i in enumerate(older, 1):
        library.add_bass(i)  # maps from before the bass hits were kept
        print(f"\rbass {n}/{len(older)}", end="", flush=True)
    print()
    start = time.time()
    for n, i in enumerate(todo, 1):
        try:
            beatmap = library.beatmap(i)
            left = (time.time() - start) / n * (len(todo) - n) / 60
            print(f"beats {n}/{len(todo)}  {beatmap['bpm']:6.1f} BPM  {left:4.1f} min left  {library.songs[i].name[:60]}", flush=True)
        except Exception as error:
            print(f"skipped {library.songs[i].name}: {error}")


def at_close(give_back):
    """Closing the window (or logging off) ends a program without a word some
    seconds later. Use them, or the lamp stays as the show left it."""
    import ctypes

    @ctypes.WINFUNCTYPE(ctypes.c_int, ctypes.c_uint)
    def handler(event):
        if event < 2:  # Ctrl+C and Ctrl+Break go their usual way
            return 0
        give_back()
        return 1

    ctypes.windll.kernel32.SetConsoleCtrlHandler(handler, 1)
    return handler  # to be kept, or it is gone when Windows calls it


def running(url):
    import urllib.request
    try:
        with urllib.request.urlopen(url + "/api/status", timeout=2) as answer:
            return "bulb_error" in json.load(answer)
    except (OSError, ValueError):
        return False


def run(args):
    url = f"http://127.0.0.1:{args.port}"
    if running(url):
        print(f"Quarc Lights is running already: {url}")
        if not args.no_browser:
            webbrowser.open(url)
        return

    from .app import App
    from .bulb import LanBulb, NullBulb
    from .capture import Loopback
    from .library import Library
    from .web import server

    settings = paths.load_settings()
    if args.no_bulb or not paths.BULB.exists():
        if not args.no_bulb:
            print("No bulb set up yet (python -m quarclights setup): preview only.")
        bulb = NullBulb()
    else:
        bulb = LanBulb()
    app = App(Library(settings["music_folders"]), bulb, settings, Loopback())
    try:
        web = server(app, args.port, quit=lambda: web.shutdown())
    except OSError:
        sys.exit(f"Port {args.port} is taken by another program (--port picks a different one).")
    kept = at_close(lambda: app.engine.set_enabled(False))  # noqa: F841
    app.start()
    print(f"Quarc Lights at {url}  (Ctrl+C to stop)")

    def show_page():
        time.sleep(2.5)  # a page still open from last time calls by itself: no second one then
        if not web.asked:
            webbrowser.open(url)

    if not args.no_browser:
        threading.Thread(target=show_page, daemon=True).start()
    try:
        web.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        print("\ngiving the bulb back...")
        app.stop()


def measure(args):
    from . import measure as measuring

    settings = paths.load_settings()
    found = measuring.run(settings)
    if "latency_ms" in found:
        settings["latency_ms"] = found["latency_ms"]
        paths.save_settings(settings)
        print(f"saved latency_ms = {found['latency_ms']} to {paths.SETTINGS}")


def restore(args):
    from .bulb import LanBulb

    print("done" if LanBulb().release() else "the bulb does not answer")


def main():
    warnings.filterwarnings("ignore", category=UserWarning)
    warnings.filterwarnings("ignore", category=FutureWarning)
    parser = argparse.ArgumentParser(prog="quarclights", description="Lights in time with the music.")
    sub = parser.add_subparsers(dest="command", required=True)
    s = sub.add_parser("setup", help="find the bulb and fetch its local key")
    s.add_argument("--ip")
    s.add_argument("--region", default="eu")
    s.set_defaults(func=setup)
    a = sub.add_parser("analyze", help="prepare the music library ahead of time")
    a.add_argument("folders", nargs="*")
    a.set_defaults(func=analyze)
    r = sub.add_parser("run", help="the show and its control page")
    r.add_argument("--no-bulb", action="store_true")
    r.add_argument("--no-browser", action="store_true")
    r.add_argument("--port", type=int, default=PORT)
    r.set_defaults(func=run)
    sub.add_parser("measure", help="measure the delays with camera and microphone").set_defaults(func=measure)
    sub.add_parser("restore", help="give the bulb its own light back").set_defaults(func=restore)
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
