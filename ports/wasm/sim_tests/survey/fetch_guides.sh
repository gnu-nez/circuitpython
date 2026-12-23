#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# The Adafruit Learning System Guides, as the surveys use them (survey.mjs --guides DIR): a shallow clone without
# file contents (blob:none), then a sparse checkout of every program (code.py and the other .py files) and of the
# project folders named in this folder's *_projects.txt, whose assets the programs open.  Each step skipped if done.
#   sim_tests/survey/fetch_guides.sh DIR [more folder patterns ...]
set -euo pipefail
S=$(cd "$(dirname "$0")" && pwd)
G=${1:?usage: sim_tests/survey/fetch_guides.sh DIR [more folder patterns ...]}; shift
[ -d "$G/.git" ] || git clone -q --depth 1 --filter=blob:none --no-checkout https://github.com/adafruit/Adafruit_Learning_System_Guides "$G"
cd "$G"
git sparse-checkout init --no-cone > /dev/null 2>&1 || true
{ echo '**/*.py'; cat "$S"/*_projects.txt | sed 's/#.*//; s/[[:space:]]*$//' | grep -v '^$' | sed 's|$|/|'; for p in "$@"; do echo "$p"; done; } | sort -u > .git/info/sparse-checkout
git checkout -q HEAD
echo "guides: $(find . -path ./.git -prune -o -name code.py -print | wc -l | tr -d ' ') code.py, $(du -sh . | cut -f1), in $G"
