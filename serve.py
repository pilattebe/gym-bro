"""Serve Gym Bro locally, or over HTTPS with an explicitly supplied certificate."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import ssl

parser = argparse.ArgumentParser()
parser.add_argument("--port", type=int, default=8000)
parser.add_argument("--host", default="127.0.0.1")
parser.add_argument("--cert", type=Path)
parser.add_argument("--key", type=Path)
args = parser.parse_args()
root = Path(__file__).resolve().parent
class Handler(SimpleHTTPRequestHandler):
    allowed = {"/", "/index.html", "/app.js", "/store.js", "/persistence.js", "/detector.js", "/audio.js",
               "/coach.js", "/catalog.js", "/model-worker.js", "/styles.css", "/sw.js",
               "/manifest.webmanifest", "/icon.svg", "/icon-192.png",
               "/icon-512.png", "/icon-maskable.png"}

    def list_directory(self, path):
        self.send_error(403)
        return None

    def do_GET(self):
        # Do not expose tooling environments, tests, or private files over LAN.
        if self.path.split("?", 1)[0] not in self.allowed:
            self.send_error(404)
            return
        super().do_GET()

    def do_HEAD(self):
        if self.path.split("?", 1)[0] not in self.allowed:
            self.send_error(404)
            return
        super().do_HEAD()

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()

server = ThreadingHTTPServer((args.host, args.port), partial(Handler, directory=str(root)))
scheme = "http"
if bool(args.cert) != bool(args.key):
    parser.error("--cert and --key must be supplied together")
if args.cert:
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(args.cert, args.key)
    server.socket = context.wrap_socket(server.socket, server_side=True)
    scheme = "https"
print(f"Gym Bro: {scheme}://{args.host}:{args.port}", flush=True)
try:
    server.serve_forever()
except KeyboardInterrupt:
    server.server_close()
