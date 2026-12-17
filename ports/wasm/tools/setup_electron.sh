#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# The folder the page tests take as ELECTRON_DIR (tools/run_tests.sh): Electron (a full Chromium, downloaded from
# GitHub releases) and playwright-core (drives it), installed outside the CircuitPython tree.
#   tools/setup_electron.sh DIR [VERSION]          (VERSION: 33 by default)
# CI runs the tests with two, each in its own folder: Electron 33 (Chromium 130, no JSPI) with Node 22, and Electron
# 45 (Chromium 156, JSPI) with Node 26:
#   tools/setup_electron.sh ~/electron33 33; tools/setup_electron.sh ~/electron45 45
# then, from ports/wasm: ELECTRON_DIR=~/electron45 tools/run_tests.sh   (Linux: needs xvfb-run)
# tools/check_tools.sh checks that each opens.  Needs Node.js 22+ and npm.
set -euo pipefail
DIR=${1:?usage: tools/setup_electron.sh DIR [VERSION]}
VERSION=${2:-33}
mkdir -p "$DIR"
cd "$DIR"
[ -f package.json ] || npm init -y > /dev/null
npm install --no-audit --no-fund "electron@$VERSION" playwright-core
# Electron's program, unpacked?  Its install downloads a zip into a cache (~/.cache/electron) and unpacks it into
# node_modules/electron/dist/; an interrupted download leaves dist/ without the program, and a broken zip in the
# cache does it again each time.  If so: the cache and the package cleared, and installed once more.
installed() { node -e "const p = require('electron'); require('fs').accessSync(p, require('fs').constants.X_OK)" 2>/dev/null; }
if ! installed; then
  echo "Electron's program didn't unpack; clearing its download cache and installing it again"
  rm -rf node_modules/electron "${XDG_CACHE_HOME:-$HOME/.cache}/electron"
  npm install --no-audit --no-fund "electron@$VERSION"
fi
if ! installed; then
  echo "Electron $VERSION still didn't install: node node_modules/electron/install.js shows why (often the download)" >&2
  exit 1
fi
echo "Electron $(node -p "require('electron/package.json').version") installed"
echo "ELECTRON_DIR=$(pwd)"
