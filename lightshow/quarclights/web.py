"""The control page, for this PC only (127.0.0.1)."""
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PAGE = Path(__file__).with_name("web") / "index.html"


def server(app, port):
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
                return self._json(app.status())
            self._answer(404)

        def do_POST(self):
            # Asking for a JSON body makes browsers refuse cross-site requests.
            if not self._ours() or self.headers.get("Content-Type") != "application/json":
                return self._answer(403)
            try:
                length = min(int(self.headers.get("Content-Length") or 0), 4096)
                body = json.loads(self.rfile.read(length) or b"{}")
                if self.path == "/api/settings":
                    app.change(body)
                elif self.path == "/api/enabled":
                    app.engine.set_enabled(bool(body.get("on")))
                elif self.path == "/api/metronome":
                    app.play_metronome(bool(body.get("on")))
                else:
                    return self._answer(404)
            except (ValueError, TypeError, AttributeError):
                return self._answer(400)
            self._json(app.status())

        def log_message(self, *args):
            pass

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)
