"""The control page, for this PC only (127.0.0.1)."""
import json
import queue
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PAGE = Path(__file__).with_name("web") / "index.html"


class Server(ThreadingHTTPServer):
    # On Windows "reuse" would let a second program take the same port: two shows
    # fighting over one bulb.
    allow_reuse_address = False
    asked = False  # whether a page has called


def server(app, port, quit=None):
    """quit(): what the page's Stop button does."""
    hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}

    class Handler(BaseHTTPRequestHandler):
        def _answer(self, code, body=b"", kind="application/json"):
            self.send_response(code)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _json(self, data):
            self._answer(200, json.dumps(data).encode())

        def _lights(self):
            """Each light the moment it is sent, for as long as the page listens.
            Asking now and then would miss flashes and show others late."""
            mine = queue.Queue(maxsize=100)
            app.engine.watchers.add(mine)
            try:
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                mine.put_nowait(app.engine.light)
                while True:
                    try:
                        light = mine.get(timeout=2)
                    except queue.Empty:
                        self.wfile.write(b": still here\n\n")  # notices a closed page
                        continue
                    data = None if light is None else {
                        "h": light.h, "s": light.s, "v": light.v, "white": light.white, "fade": light.fade}
                    self.wfile.write(f"data: {json.dumps(data)}\n\n".encode())
            except OSError:
                pass  # the page went away
            finally:
                app.engine.watchers.discard(mine)

        def _ours(self):
            # A page elsewhere must not steer the program through the browser,
            # not even by pointing its own name at 127.0.0.1.
            return self.headers.get("Host") in hosts

        def do_GET(self):
            if not self._ours():
                return self._answer(403)
            if self.path == "/":
                return self._answer(200, PAGE.read_bytes(), "text/html; charset=utf-8")
            if self.path == "/api/status":
                self.server.asked = True
                return self._json(app.status())
            if self.path == "/api/songs":
                return self._json([{"key": key, "name": name, "seconds": round(seconds), "learned": learned}
                                   for key, name, seconds, learned in app.library.known()])
            if self.path == "/api/light":
                return self._lights()
            self._answer(404)

        def do_POST(self):
            # Read before any answer: hanging up on an unread request looks like a fault.
            try:
                sent = self.rfile.read(max(0, min(int(self.headers.get("Content-Length") or 0), 4096)))
            except ValueError:
                return self._answer(400)
            # Asking for a JSON body makes browsers refuse cross-site requests.
            if not self._ours() or self.headers.get("Content-Type") != "application/json":
                return self._answer(403)
            try:
                body = json.loads(sent or b"{}")
                if self.path == "/api/settings":
                    app.change(body)
                elif self.path == "/api/enabled":
                    app.engine.set_enabled(bool(body.get("on")))
                elif self.path == "/api/metronome":
                    app.play_metronome(bool(body.get("on")))
                elif self.path == "/api/forget":
                    if not app.library.forget(str(body.get("key"))):
                        return self._answer(404)
                elif self.path in ("/api/save", "/api/rename", "/api/unsave"):
                    name = body.get("name")
                    if not (app.save(name, bool(body.get("replace"))) if self.path == "/api/save"
                            else app.rename(name, body.get("to")) if self.path == "/api/rename"
                            else app.unsave(name)):
                        return self._answer(409)
                elif self.path == "/api/quit" and quit:
                    self._json({"stopping": True})
                    return quit()
                else:
                    return self._answer(404)
            except (ValueError, TypeError, AttributeError):
                return self._answer(400)
            self._json(app.status())

        def log_message(self, *args):
            pass

    return Server(("127.0.0.1", port), Handler)
