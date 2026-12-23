#!/usr/bin/env python3
# This file is part of the CircuitPython project: https://circuitpython.org
# SPDX-License-Identifier: MIT
#
# Serve the simulator (ports/wasm) for a browser, as `python3 -m http.server` does, with the two headers that make the
# page cross-origin isolated: Cross-Origin-Opener-Policy: same-origin and Cross-Origin-Embedder-Policy: require-corp.
# Isolated, the browser's clock is precise to about 5 us instead of about 0.1 ms (the logic analyzer's pin timing).
# The page works either way and never depends on it: a plain `python3 -m http.server` still serves it,
# only with the coarser clock.  Everything the page loads is its own site's, which isolation allows; the simulated
# network goes through the WebSocket relay, which isolation doesn't touch.
#
#   python3 tools/serve.py [port] [--bind ADDRESS] [--no-isolation] [--open]     (from ports/wasm; then http://localhost:<port>/board.html)
#
# In a release (tools/make_release.sh) it sits beside the site's folder, site/, and serves that, its front page first;
# the start scripts run it with --open, which opens the page in the browser (Python's webbrowser: the system's
# default, or the BROWSER environment variable's).  Without a port it takes 8000, or the next free one up to 8019.
#
# It listens on this computer only (127.0.0.1) unless --bind says otherwise: --bind 0.0.0.0 lets other devices on the
# network open it, as `python3 -m http.server` does by default.  A browser honours the two headers only in a secure
# context, https or localhost: opened from another device at http://<this computer's address>:<port>/, the page works
# but isn't isolated (the coarser clock), whatever the headers say.
import errno
import functools
import http.server
import os
import sys
import webbrowser


class Handler(http.server.SimpleHTTPRequestHandler):
    isolate = True
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.wasm': 'application/wasm', '.mjs': 'text/javascript', '.js': 'text/javascript'}

    def end_headers(self):
        if self.isolate:
            self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
            self.send_header('Cross-Origin-Embedder-Policy', 'require-corp')
        super().end_headers()


def site_root():
    """What to serve: a release's site/ beside this file, else the port's folder (this file is in its tools/)."""
    here = os.path.dirname(os.path.abspath(__file__))
    site = os.path.join(here, 'site')
    return site if os.path.isfile(os.path.join(site, 'board.html')) else os.path.dirname(here)


class Server(http.server.ThreadingHTTPServer):
    # (On Windows SO_REUSEADDR lets a second server take a port already in use, so a busy 8000 wouldn't be seen.)
    allow_reuse_address = os.name != 'nt'


def listen(bind, port, handler):
    """The server on that port; with none asked for, 8000 or the next free one up to 8019."""
    if port is not None:
        return Server((bind, port), handler)
    for p in range(8000, 8020):
        try:
            return Server((bind, p), handler)
        except OSError as e:
            if e.errno != errno.EADDRINUSE and getattr(e, 'winerror', None) != 10048:
                raise
    sys.exit('Ports 8000 to 8019 are all in use: give a free one, as in  python3 serve.py 8080')


def main(argv):
    bind = '127.0.0.1'
    if '--bind' in argv:
        i = argv.index('--bind')
        bind = argv[i + 1]
        argv = argv[:i] + argv[i + 2:]
    args = [a for a in argv if not a.startswith('--')]
    port = int(args[0]) if args else None
    Handler.isolate = '--no-isolation' not in argv
    root = site_root()
    handler = functools.partial(Handler, directory=root)
    with listen(bind, port, handler) as httpd:
        mode = 'cross-origin isolated' if Handler.isolate else 'not isolated (--no-isolation)'
        where = '' if bind == '127.0.0.1' else f' (listening on {bind}: from another device, isolation needs https)'
        first = '' if os.path.isfile(os.path.join(root, 'index.html')) else 'board.html'
        url = f'http://localhost:{httpd.server_address[1]}/{first}'
        print(f'Serving {root} on {url}, {mode}{where}', flush=True)
        if '--open' in argv:
            print('Opening it in your browser.  Leave this window open while you use the simulator; close it, or press '
                  'Ctrl+C here, to stop.', flush=True)
            webbrowser.open(url)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main(sys.argv[1:])
