# Licence texts kept with the port

Licence texts for code the simulator's firmware is built from that doesn't carry its own licence file in this tree.
`tools/make_notices.py` puts them, with every other component's, beside the notices it writes for the website.

| File | What | From |
| --- | --- | --- |
| `Apache-2.0.txt` | The Apache License 2.0: Espressif's ESP-IDF headers in `shims/`, AnimatedGIF, esp32-camera | SPDX's licence list (`spdx/license-list-data`, `text/Apache-2.0.txt`) |
| `wasi-libc/` | wasi-libc, the C library wasi-sdk 34 links into every build: its `LICENSE`, `LICENSE-MIT`, musl's `COPYRIGHT` (as `musl-COPYRIGHT`) and cloudlibc's `LICENSE` (as `cloudlibc-LICENSE`) | `WebAssembly/wasi-libc` at `2e6fb9d8ee0cdf9e431fbcabe8af3115de000a13`, the commit wasi-sdk 34 (`wasi-sdk-34`) builds |
| `re1.5-LICENSE` | re1.5, the regular-expression engine of `re` (`lib/re1.5`; MicroPython's `LICENSE_MicroPython` lists it as BSD-3-Clause, its files carry no notice) | `pfalcon/re1.5`, `LICENSE` |
