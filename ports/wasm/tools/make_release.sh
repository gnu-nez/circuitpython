#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# The simulator as a download: a zip that runs with an extract and a start, for anyone who wants it on their own
# computer, with the logic analyzer's precise clock (the website's is coarser: tools/serve.py).  What CI attaches to a
# published release on the fork's Releases page (.github/workflows/wasm-port.yml, its "release" job).
#
#   tools/make_release.sh OUT_DIR [--name NAME] [--site DIR] [--source URL] [--libraries a,b]
#     (from ports/wasm; every target built, mpy-cross built: tools/make_site.sh's needs)
#     OUT_DIR      where NAME.zip goes
#     --name       the zip's name and its folder's (CI: circuitpython-wasm-<the release's tag>); the default
#                  circuitpython-wasm-<the firmware's version>
#     --site       a site tools/make_site.sh already made (CI: from the tested builds); else it's made here, with
#                  --source and --libraries passed on to it
#
# The zip's folder: START-HERE.txt (what it is, how to start it), start-windows.bat, start-macos.command and
# start-linux.sh (each runs serve.py --open: the page opens in the browser), serve.py (tools/serve.py: it serves the
# site/ beside it, cross-origin isolated, on this computer only), and site/ (the website, its licences and notices in
# site/licenses/).  It needs Python 3: a browser won't load the firmware from files opened directly.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=${1:?usage: tools/make_release.sh OUT_DIR [--name NAME] [--site DIR] [--source URL] [--libraries a,b]}; shift
NAME="" SITE="" SOURCE="" ONLY=""
while [ $# -gt 0 ]; do
  case $1 in
    --name) NAME=$2; shift 2 ;;
    --site) SITE=$2; shift 2 ;;
    --source) SOURCE=$2; shift 2 ;;
    --libraries) ONLY=$2; shift 2 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done
case $NAME in */*|.*) echo "--name: a file name, not a path: $NAME" >&2; exit 2 ;; esac

# The firmware's version, as the builds have it (py/version.py, from the generic build's version header).
HDR=$(tools/targets.sh dir browser)/genhdr/mpversion.h
VERSION=$(sed -n 's/^#define MICROPY_GIT_TAG "\(.*\)"$/\1/p' "$HDR" 2>/dev/null || true)
[ -n "$VERSION" ] || { echo "the generic browser build has no version header ($HDR): build it first" >&2; exit 2; }
COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo unknown)
NAME=${NAME:-circuitpython-wasm-$VERSION}

mkdir -p "$OUT"; OUT=$(cd "$OUT" && pwd)
WORK=$(mktemp -d "${TMPDIR:-/tmp}/release-XXXXXX")
trap 'rm -rf "$WORK"' EXIT
DIR="$WORK/$NAME"; mkdir -p "$DIR"

# The site: the one given, or made now.
if [ -n "$SITE" ]; then
  [ -f "$SITE/board.html" ] && [ -f "$SITE/licenses/NOTICES.txt" ] || { echo "--site $SITE: no site there (tools/make_site.sh)" >&2; exit 2; }
  cp -R "$SITE" "$DIR/site"
else
  tools/make_site.sh "$DIR/site" ${SOURCE:+--source "$SOURCE"} ${ONLY:+--libraries "$ONLY"}
fi
rm -f "$DIR/site/.nojekyll"     # (GitHub Pages' alone)

cp tools/serve.py "$DIR/serve.py"
# The start scripts: each in the zip's folder, Python 3 running serve.py there.  (Executable in the zip: zip keeps
# their mode, and unzip and macOS's Archive Utility give it back.)
cat > "$DIR/start-linux.sh" <<'EOF'
#!/bin/sh
# The CircuitPython WASM simulator: serves it on this computer and opens it in your browser (START-HERE.txt).
cd "$(dirname "$0")" || exit 1
if command -v python3 > /dev/null 2>&1; then exec python3 serve.py --open "$@"; fi
if command -v python > /dev/null 2>&1; then exec python serve.py --open "$@"; fi
echo "Python 3 is needed (https://www.python.org/downloads/ or your system's packages): see START-HERE.txt." >&2
exit 1
EOF
cat > "$DIR/start-macos.command" <<'EOF'
#!/bin/sh
# The CircuitPython WASM simulator: serves it on this Mac and opens it in your browser (START-HERE.txt).
# (A .command file opens in Terminal when double-clicked.)
cd "$(dirname "$0")" || exit 1
if command -v python3 > /dev/null 2>&1; then exec python3 serve.py --open "$@"; fi
echo "Python 3 is needed (https://www.python.org/downloads/): see START-HERE.txt." >&2
exit 1
EOF
# (Windows: CRLF line endings; the py launcher first, as python.org's installer sets it up, then python.)
printf '%s\r\n' \
  '@echo off' \
  'rem The CircuitPython WASM simulator: serves it on this computer and opens it in your browser (START-HERE.txt).' \
  'cd /d "%~dp0"' \
  'where py >nul 2>nul' \
  'if %errorlevel%==0 (' \
  '  py -3 serve.py --open %*' \
  ') else (' \
  '  python serve.py --open %*' \
  ')' \
  'if errorlevel 1 echo If Python 3 is not installed: https://www.python.org/downloads/ (see START-HERE.txt).' \
  'pause' > "$DIR/start-windows.bat"
chmod 755 "$DIR/start-linux.sh" "$DIR/start-macos.command" "$DIR/serve.py"
chmod 644 "$DIR/start-windows.bat"

BOARDS=$(node --input-type=module -e "import { BOARDS } from './js/boards/index.mjs'; console.log(BOARDS.map((b) => '  ' + b.name).join('\n'))")
{
cat <<EOF
CircuitPython WASM simulator ($NAME)

An independent, experimental project, not an official CircuitPython port, and not supported or maintained by
Adafruit: CircuitPython compiled to WebAssembly, running simulated boards in your browser.  This is the website's
simulator to run on your own computer.

Firmware: Adafruit CircuitPython $VERSION (commit $COMMIT)
EOF
if [ -n "$SOURCE" ]; then echo "Source: $SOURCE"; fi
cat <<'EOF'

TO START IT

You need Python 3 (https://www.python.org/downloads/, or your system's) and a recent Chrome, Edge, Firefox or Safari.

  Windows   Double-click start-windows.bat.  If Windows asks whether to run it (it came from the internet): Run,
            or More info, then Run anyway.
  macOS     Double-click start-macos.command.  If macOS won't open it (it came from the internet): open Terminal,
            go to this folder (type cd and a space, drag the folder onto the window, press Return), and run
                python3 serve.py --open
  Linux     Run ./start-linux.sh in this folder (or double-click it, if your file manager runs scripts).
  Any       In this folder: python3 serve.py --open   (or without --open, then open the address it shows)

The simulator opens in your browser at http://localhost:8000/ (or the next free port, 8001 and up: the window says
which).  Leave that window open while you use it; close it, or press Ctrl+C in it, to stop.

Why a server, not just the files: a browser won't load the boards' firmware (WebAssembly) from files opened
directly.  serve.py, Python's own web server, sends the simulator to your browser on this computer only.  It also
sends the two headers that make the page "cross-origin isolated", so the browser's clock is precise to about 5
microseconds, which the logic analyzer's pin timing uses (on the website, about 0.1 ms).

Your boards' drives (code.py and the files your programs write) are kept in the browser's storage for this address:
open the same address (the same port) to find them again.

THE BOARDS

EOF
echo "$BOARDS"
cat <<'EOF'

WHAT'S HERE

  site/            the simulator: the page, each board's firmware, the library installer's libraries
  site/licenses/   the licences and notices for the code built into the firmware and for the libraries (NOTICES.txt)
  serve.py         the web server (run it with --no-isolation for the website's coarser clock, or a port number,
                   as in  python3 serve.py 8080)
  start-*          the start scripts above
EOF
} > "$DIR/START-HERE.txt"

rm -f "$OUT/$NAME.zip"
(cd "$WORK" && python3 - "$OUT/$NAME.zip" "$NAME" <<'EOF'
# The zip, each file with its mode (zipfile keeps it: the start scripts stay executable), in a stable order.
import os, sys, zipfile
out, top = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for d, dirs, files in os.walk(top):
        dirs.sort()
        z.write(d)
        for f in sorted(files):
            z.write(os.path.join(d, f))
EOF
)
echo "the release: $OUT/$NAME.zip ($(du -h "$OUT/$NAME.zip" | cut -f1), $(find "$DIR" -type f | wc -l | tr -d ' ') files)"
