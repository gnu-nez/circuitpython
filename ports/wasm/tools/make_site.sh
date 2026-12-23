#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# The simulator as a static website, for GitHub Pages or any static host: the page (board.html, magtag.html) and its
# modules (js/), the boards' demos and art (boards/, without their C sources and make files), every built target's
# firmware with its debug-info build and modules.json, the library installer's files (libraries/, from the Adafruit
# bundle with mpy-cross), the licence notices for all of it (licenses/), and a front page (index.html) linking each
# board.  It needs the submodules fetched (tools/fetch_submodules.sh: the components' licence files).  Everything is loaded by relative paths,
# so the site works in a subfolder (https://<user>.github.io/<repository>/).  A static host sends no cross-origin
# isolation headers: the page works without them, its logic analyzer with the browser's coarser clock (tools/serve.py).
#   tools/make_site.sh OUT [--source URL] [--releases URL] [--libraries a,b]      (from ports/wasm; every target built, mpy-cross built)
#     --source     the source's address, linked from the front page (CI gives the repository's ports/wasm)
#     --releases   where the download is (tools/make_release.sh's zip on each release), linked from the front page beside
#                  "Open the simulator" (CI gives the repository's Releases page for the website; none for a download)
#     --libraries  only these libraries and what they require in the installer (a test's few: the whole bundle takes
#                  minutes); the bundle as tools/run_tests.sh finds it (CPWASM_BUNDLE_LIB, else build-tools/)
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=${1:?usage: tools/make_site.sh OUT [--source URL] [--releases URL] [--libraries a,b]}; shift
SOURCE="" RELEASES="" ONLY=""
while [ $# -gt 0 ]; do
  case $1 in
    --source) SOURCE=$2; shift 2 ;;
    --releases) RELEASES=$2; shift 2 ;;
    --libraries) ONLY=$2; shift 2 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done
BUNDLE_DATE=20261106
for t in $(tools/targets.sh); do
  d=$(tools/targets.sh dir "$t")
  [ -f "$d/circuitpython.wasm" ] || { echo "$t isn't built ($d): make $(tools/targets.sh args "$t")" >&2; exit 2; }
done
[ -x ../../mpy-cross/build/mpy-cross ] || { echo "mpy-cross isn't built: make -C ../../mpy-cross" >&2; exit 2; }

rm -rf "$OUT"; mkdir -p "$OUT"
# The page, its modules and the boards' files: the tracked ones only (nothing a build or a test left beside them).
cp board.html magtag.html "$OUT/"
git ls-files js boards | grep -vE '\.(c|h|mk)$' | while read -r f; do mkdir -p "$OUT/$(dirname "$f")"; cp "$f" "$OUT/$f"; done
# Every target's firmware, its debug-info build (the page's ?debug), and modules.json (the library installer's view of
# what the board has built in).
for t in $(tools/targets.sh); do
  d=$(tools/targets.sh dir "$t"); mkdir -p "$OUT/$d"
  for f in circuitpython.wasm circuitpython.debuginfo.wasm modules.json; do [ -f "$d/$f" ] && cp "$d/$f" "$OUT/$d/"; done
done
# The library installer's files.
if [ -n "${CPWASM_BUNDLE_LIB:-}" ]; then B=$(dirname "$CPWASM_BUNDLE_LIB")
else
  B="build-tools/adafruit-circuitpython-bundle-py-$BUNDLE_DATE"
  if [ ! -d "$B/lib" ]; then
    mkdir -p build-tools
    curl -sSfL -o build-tools/bundle.zip \
      "https://github.com/adafruit/Adafruit_CircuitPython_Bundle/releases/download/$BUNDLE_DATE/adafruit-circuitpython-bundle-py-$BUNDLE_DATE.zip"
    unzip -q -o build-tools/bundle.zip -d build-tools && rm build-tools/bundle.zip
  fi
fi
python3 tools/make_library_index.py --bundle "$B" --out "$OUT/libraries" ${ONLY:+--only "$ONLY"} | tail -1
# The licence notices for what the site hands out: the code compiled into each firmware (from each build's dependency
# files), the libraries frozen into it, the installer's libraries, and the full licence texts (tools/make_notices.py).
python3 tools/make_notices.py "$OUT/licenses" --libraries "$OUT/libraries/index.json" --bundle "$B"

# The front page: what this is, each board (js/boards/index.mjs's list), the download, the source and the build it's from.
COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo unknown)
# The firmware's own version, which names the commit it was built from: CI may publish a later commit's site with an
# earlier run's builds, when the firmware's inputs are the same (.github/workflows/wasm-port.yml, tools/firmware_inputs.py).
FIRMWARE=$(sed -n 's/^#define MICROPY_GIT_TAG "\(.*\)"$/\1/p' "$(tools/targets.sh dir browser)/genhdr/mpversion.h" 2>/dev/null)
SOURCE="$SOURCE" RELEASES="$RELEASES" COMMIT="$COMMIT" FIRMWARE="${FIRMWARE:-unknown}" DATE="$(date -u +%Y-%m-%d)" node --input-type=module -e "
import { BOARDS } from './js/boards/index.mjs';
import { writeFileSync } from 'node:fs';
const esc = (s) => String(s).replace(/[&<>\"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;' })[c]);
const rows = BOARDS.map((b) => '<li><a href=\"board.html?board=' + encodeURIComponent(b.id) + '\">' + esc(b.name) + '</a>'
  + (b.chip ? ' <span class=\"muted\">' + esc(b.chip) + '</span>' : '') + (b.summary ? '<br><span class=\"muted\">' + esc(b.summary) + '</span>' : '') + '</li>').join('\n      ');
const src = process.env.SOURCE ? '<a href=\"' + esc(process.env.SOURCE) + '\">its source</a>' : 'its source';
const download = process.env.RELEASES ? '<a class=\"open download\" href=\"' + esc(process.env.RELEASES) + '\">Download it</a>\n'
  + '  <p class=\"muted\">The download runs the simulator on your own computer: each release has it as a zip, with a start script for\n'
  + '    Windows, macOS and Linux (it needs Python 3). There the logic analyzer\\'s clock is precise to about 5 µs.</p>' : '';
writeFileSync(process.argv[1], \`<!doctype html>
<html lang=\"en\">
<head>
  <meta charset=\"utf-8\">
  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">
  <title>CircuitPython WASM simulator</title>
  <link rel=\"icon\" href=\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' rx='3' fill='%236a3fb5'/%3E%3Ccircle cx='8' cy='8' r='3.5' fill='%23fff'/%3E%3C/svg%3E\">
  <style>
    :root { color-scheme: light dark; --bg: #fdfdfc; --fg: #1d1d1b; --muted: #66645f; --accent: #6a3fb5; }
    @media (prefers-color-scheme: dark) { :root { --bg: #17171a; --fg: #ecebe8; --muted: #a3a19b; --accent: #b79cf0; } }
    body { background: var(--bg); color: var(--fg); font: 16px/1.5 system-ui, sans-serif; max-width: 44rem; margin: 0 auto; padding: 2rem 16px; }
    a { color: var(--accent); }
    .muted { color: var(--muted); font-size: 0.92em; }
    .open { display: inline-block; margin: 0.5rem 0.5rem 1rem 0; padding: 0.6rem 1.1rem; border-radius: 6px; background: var(--accent); color: var(--bg); text-decoration: none; font-weight: 600; border: 2px solid var(--accent); }
    .open.download { background: transparent; color: var(--accent); }
    .open + .muted { margin-top: 0; }
    li { margin: 0.6rem 0; }
  </style>
</head>
<body>
  <h1>CircuitPython WASM simulator</h1>
  <p><strong>An independent, experimental project, not an official CircuitPython port</strong>, and not supported or
    maintained by Adafruit: CircuitPython 11.0.1 compiled to WebAssembly, running simulated boards in your browser.</p>
  <a class=\"open\" href=\"board.html\">Open the simulator</a>
  \${download}
  <h2>Boards</h2>
  <ul>
      \${rows}
  </ul>
  <p class=\"muted\">Programs run in your browser, and the board's drive is kept in its storage. The simulated network is off
    unless you turn it on for a board. Credits are with \${src} (ports/wasm/README.md);
    <a href=\"licenses/NOTICES.txt\">licences and notices</a> for the code built into each board's firmware.</p>
  <p class=\"muted\">Built from commit \${esc(process.env.COMMIT)} on \${esc(process.env.DATE)}; the boards' firmware is CircuitPython \${esc(process.env.FIRMWARE)}.</p>
</body>
</html>
\`);
" "$OUT/index.html"
touch "$OUT/.nojekyll"      # (served as it is: no Jekyll, which skips files starting with _)
echo "the site: $OUT ($(du -sh "$OUT" | cut -f1), $(find "$OUT" -type f | wc -l | tr -d ' ') files)"
