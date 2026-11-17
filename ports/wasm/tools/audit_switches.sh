#!/bin/bash
# For a target: the make files' -D value and the C code's final value of every CIRCUITPY_* switch.
cd $(cd "$(dirname "$0")/.." && pwd)
export PATH=${VENV:-/home/claude/repro3/venv}/bin:$PATH   # (a Python with the build's needs)
name=$1; dir=$2; shift 2
rm -f $dir/py/argcheck.o
cmd=$(make V=commands "$@" WASI_SDK=${WASI_SDK:-/home/claude/tools/wasi-sdk-34.0-x86_64-linux} WASM_OPT=${WASM_OPT:-/home/claude/tools/binaryen-version_133/bin/wasm-opt} -j1 2>/dev/null | grep -m1 "argcheck.c")
pp=$(echo "$cmd" | sed 's/ -c / /; s/ -o [^ ]*argcheck\.o/ /; s/ -MD / /; s/-MF [^ ]*//')
echo "$cmd" | grep -o -- "-DCIRCUITPY_[A-Z_0-9]*=[^ ]*" | sed 's/-D//' | sort > /tmp/fm-$name-make.txt
eval "$pp -dM -E" 2>/dev/null | grep -o "^#define CIRCUITPY_[A-Z_0-9]* .*" | sed 's/#define //; s/ (\(.*\))$/ \1/; s/ /=/' | sort > /tmp/fm-$name-final.txt
join -t= /tmp/fm-$name-make.txt /tmp/fm-$name-final.txt | awk -F= -v n=$name '$2 != $3 {print n": "$1" make="$2" C="$3}'
echo "$name: $(wc -l < /tmp/fm-$name-make.txt) switches from make, $(join -t= /tmp/fm-$name-make.txt /tmp/fm-$name-final.txt | awk -F= '$2 != $3' | wc -l) disagree"
