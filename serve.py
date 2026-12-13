#!/usr/bin/env python3
# Serves this folder on http://localhost:PORT (default 8000) with caching off,
# so the browser always loads the current files. Usage: ./serve.py [PORT]
# Web MIDI needs localhost or https, so the server listens on 127.0.0.1 only.

import functools
import http.server
import pathlib
import sys


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    root = pathlib.Path(__file__).resolve().parent
    handler = functools.partial(NoCacheHandler, directory=str(root))
    with http.server.ThreadingHTTPServer(("127.0.0.1", port), handler) as server:
        print(f"The server is at http://localhost:{port}/.", flush=True)
        print("Press Ctrl+C to stop the server.", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
