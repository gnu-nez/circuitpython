#!/bin/sh
# SPDX-License-Identifier: MIT
# The git submodules the simulator's targets build from (each target's GIT_SUBMODULES, through `make submodules`), and
# lib/mbedtls's nested tf-psa-crypto and framework (hashlib's PSA hashing and its driver wrappers' generator) by name,
# as CircuitPython's tools/ci_fetch_deps.py fetches them: --recursive would pull much more than the build needs.
#   tools/fetch_submodules.sh [TARGET ...]      (from ports/wasm; every target unless named: tools/targets.sh)
set -e
cd "$(dirname "$0")/.."
TARGETS=${*:-$(tools/targets.sh)}
make VARIANT=browser submodules
if [ -f ../../lib/mbedtls/.gitmodules ]; then
  (cd ../../lib/mbedtls && git submodule update --init tf-psa-crypto framework)
fi
for t in $TARGETS; do
  case $t in
    standard|browser|standard-debug) ;;              # (the generic boards: the browser variant's, above)
    *) make $(tools/targets.sh args "$t") submodules ;;
  esac
done
