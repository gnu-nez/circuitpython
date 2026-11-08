# Pimoroni Galactic Unicorn (not yet built or tested on hardware)

A CircuitPython board definition for Pimoroni's Galactic Unicorn: a Raspberry Pi Pico W (RP2040 and the CYW43 Wi-Fi chip) on board, with 53x11 RGB LEDs, nine buttons, a light sensor, an I2S amplifier and speaker, and a Qw/ST connector. It's based on `raspberry_pi_pico_w`, with the board's pins named for its parts in `pins.c`, from Pimoroni's driver (`pimoroni-pico/libraries/galactic_unicorn`).

The matrix is driven from Python by the `galactic_unicorn` library (`ports/wasm/boards/pimoroni_galactic_unicorn/lib/galactic_unicorn.py`). It's Pimoroni's PIO program and bitstream, through `rp2pio` with `background_write(loop=...)`. The simulator runs the same library unchanged.

Before this can go upstream:
- **It needs building** with CircuitPython's ARM toolchain, which this environment doesn't have.
- **It needs testing on a Galactic Unicorn,** with the library on the drive.
- **It needs a USB PID** (`mpconfigboard.mk` has 0x0000). Pimoroni's boards use Raspberry Pi's VID 0x2E8A with PIDs Raspberry Pi assigns.
