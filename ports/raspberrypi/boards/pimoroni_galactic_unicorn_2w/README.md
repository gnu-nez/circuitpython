# Pimoroni Galactic Unicorn, Pico 2 W version (built; not yet tested on hardware)

The Galactic Unicorn as sold since December 2024 (PIM734), with a Raspberry Pi Pico 2 W (RP2350 + CYW43) aboard. It's based on `raspberry_pi_pico2_w`, with the same pins as the Pico W version (`pimoroni_galactic_unicorn`; see its README). The same `galactic_unicorn` library drives the matrix on both.

Built with ARM GCC 14.2.1 (xPack). The firmware uses 96% of the flash. USB_PID is a placeholder (0x0000), shared with the Pico W version until PIDs are assigned, so CircuitPython's duplicate VID/PID check reports them.
