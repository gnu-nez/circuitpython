#!/usr/bin/env python3
# This file is part of the CircuitPython project: https://circuitpython.org
# SPDX-License-Identifier: MIT
#
# Serve the simulator (ports/wasm) for a browser, as `python3 -m http.server` does, with the two headers that make the
# page cross-origin isolated: Cross-Origin-Opener-Policy: same-origin and Cross-Origin-Embedder-Policy: require-corp.
# Isolated, the browser's clock is precise to about 5 us instead of about 0.1 ms (the logic analyzer's pin timing).
# The page works either way and never depends on it (DECISIONS D37): a plain `python3 -m http.server` still serves it,
# only with the coarser clock.  Everything the page loads is its own site's, which isolation allows; the simulated
# network goes through the WebSocket relay, which isolation doesn't touch.
#
#   python3 tools/serve.py [port] [--no-isolation]        (from ports/wasm; then open http://localhost:<port>/board.html)
import functools
import http.server
import os
import sys


class Handler(http.server.SimpleHTTPRequestHandler):
    isolate = True
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.wasm': 'application/wasm', '.mjs': 'text/javascript', '.js': 'text/javascript'}

    def end_headers(self):
        if self.isolate:
            self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
            self.send_header('Cross-Origin-Embedder-Policy', 'require-corp')
        super().end_headers()


def main(argv):
    args = [a for a in argv if not a.startswith('--')]
    port = int(args[0]) if args else 8000
    Handler.isolate = '--no-isolation' not in argv
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    handler = functools.partial(Handler, directory=root)
    with http.server.ThreadingHTTPServer(('127.0.0.1', port), handler) as httpd:
        mode = 'cross-origin isolated' if Handler.isolate else 'not isolated (--no-isolation)'
        print(f'Serving {root} on http://localhost:{httpd.server_address[1]}/board.html, {mode}', flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main(sys.argv[1:])
