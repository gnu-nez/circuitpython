# Base manifest for wasm-dist port.
# unix-ffi, mip, ssl removed — not useful in browser context.
# Runtime library installation is handled by fwip (JS-side).
# (No asyncio: no real board here freezes one; a program installs CircuitPython's in /lib, as on a board: D35.  The
# simulator's own adaptation of MicroPython's, modules/asyncio, is gone: select.poll's waits pause where the host can't
# suspend, port/vm_abort.c, so CircuitPython's own keeps the page responsive.)
