# SPDX-FileCopyrightText: 2026 CircuitPython WASM port contributors
# SPDX-FileCopyrightText: 2022 Pimoroni Ltd (the PIO program and bitstream layout)
# SPDX-License-Identifier: MIT
"""galactic_unicorn: drive the Pimoroni Galactic Unicorn's 53x11 RGB LEDs from CircuitPython.

A port of Pimoroni's C++ driver (pimoroni-pico/libraries/galactic_unicorn):
its PIO program streams a bitstream to the column shift registers and row
selects, looped in the background (rp2pio's ``background_write(loop=...)``,
as Pimoroni's DMA does), so ``set_pixel`` shows at once.

    import galactic_unicorn
    gu = galactic_unicorn.GalacticUnicorn()
    gu.set_pixel(0, 0, 255, 0, 0)
    if gu.is_pressed(gu.SWITCH_A): ...

Pins are the board's (``board.COLUMN_CLOCK`` ... ``board.SW_SLEEP``), as named
in the pimoroni_galactic_unicorn board definition.

The bitstream, per row and per BCD frame (14 frames, frame n lit for 2^n ticks):
    0: pixel count - 1 (52), 1: row select, 2-54: one byte per column, xxxxxrgb
    with blue in bit 0, green bit 1, red bit 2, 55: padding, 56-59: ticks (LE).
"""

import array
import board
import digitalio

try:
    import rp2pio
except ImportError:          # not an RP2040 board
    rp2pio = None

__version__ = "0.1.0"

WIDTH = 53
HEIGHT = 11
_FRAMES = 14
_FRAME_BYTES = 60
_ROW_BYTES = _FRAMES * _FRAME_BYTES

# Pimoroni's galactic_unicorn.pio, assembled with adafruit_pioasm:
#
#   .program galactic_unicorn
#   .side_set 1 opt
#   .wrap_target
#     out y, 8                        ; row pixel count (minus 1)
#     out pins, 8                     ; row select
#   pixels:
#     out x, 1       side 0  [1]      ; blue bit
#     set pins, 0b100                 ; data low, blank high
#     jmp !x endb
#     set pins, 0b101                 ; data high, blank high
#   endb:
#     nop            side 1 [2]       ; clock it in
#     out x, 1       side 0 [1]       ; green bit (the same)
#     set pins, 0b100
#     jmp !x endg
#     set pins, 0b101
#   endg:
#     nop            side 1 [2]
#     out x, 1       side 0  [1]      ; red bit (the same)
#     set pins, 0b100
#     jmp !x endr
#     set pins, 0b101
#   endr:
#     out null, 5    side 1 [2]
#     jmp y-- pixels
#     out null, 8                     ; padding
#     set pins, 0b110 [5]             ; latch high, blank high
#     set pins, 0b000                 ; blank low: the row lights
#     out y, 32                       ; this frame's ticks
#   bcd_delay:
#     jmp y-- bcd_delay
#     set pins 0b100                  ; blank high
#   .wrap
_PROGRAM = array.array("H", (
    0x6048, 0x6008, 0x7121, 0xE004, 0x0026, 0xE005, 0xBA42, 0x7121,
    0xE004, 0x002B, 0xE005, 0xBA42, 0x7121, 0xE004, 0x0030, 0xE005,
    0x7A65, 0x0082, 0x6068, 0xE506, 0xE000, 0x6040, 0x0096, 0xE004,
))

# 8-bit level to 14-bit LED on-time (gamma 2.8).
_GAMMA_14BIT = array.array("H", (int(((i / 255) ** 2.8) * 16383 + 0.5) for i in range(256)))


class GalacticUnicorn:
    """The Galactic Unicorn's matrix, buttons, light sensor and speaker."""

    WIDTH = WIDTH
    HEIGHT = HEIGHT
    SWITCH_A = board.SW_A
    SWITCH_B = board.SW_B
    SWITCH_C = board.SW_C
    SWITCH_D = board.SW_D
    SWITCH_SLEEP = board.SW_SLEEP
    SWITCH_VOLUME_UP = board.SW_VOLUME_UP
    SWITCH_VOLUME_DOWN = board.SW_VOLUME_DOWN
    SWITCH_BRIGHTNESS_UP = board.SW_LUX_UP
    SWITCH_BRIGHTNESS_DOWN = board.SW_LUX_DOWN

    def __init__(self, brightness=0.5):
        if rp2pio is None:
            raise RuntimeError("galactic_unicorn needs rp2pio (an RP2040 board)")
        self._brightness = 0
        self.brightness = brightness
        self._bitstream = bytearray(HEIGHT * _ROW_BYTES)
        for row in range(HEIGHT):
            for frame in range(_FRAMES):
                p = row * _ROW_BYTES + frame * _FRAME_BYTES
                self._bitstream[p] = WIDTH - 1
                self._bitstream[p + 1] = row
                ticks = 1 << frame
                self._bitstream[p + 56] = ticks & 0xFF
                self._bitstream[p + 57] = (ticks >> 8) & 0xFF
                self._bitstream[p + 58] = (ticks >> 16) & 0xFF
                self._bitstream[p + 59] = (ticks >> 24) & 0xFF
        self._init_drivers()
        self._sm = rp2pio.StateMachine(
            _PROGRAM, frequency=125_000_000,
            first_out_pin=board.ROW_BIT_0, out_pin_count=4, initial_out_pin_state=0b1111,
            first_set_pin=board.COLUMN_DATA, set_pin_count=3, initial_set_pin_state=0b100,
            first_sideset_pin=board.COLUMN_CLOCK, sideset_pin_count=1, sideset_enable=True,
            auto_pull=True, pull_threshold=32, out_shift_right=True, wrap_target=0, wrap=23)
        self._sm.background_write(loop=self._bitstream)
        self._buttons = {}
        self._audio = None
        self._amp = digitalio.DigitalInOut(board.SPEAKER_ENABLE)
        self._amp.switch_to_output(True)

    @staticmethod
    def _init_drivers():
        """Set the 10 column driver chips to full output current, as Pimoroni's driver does."""
        pins = [digitalio.DigitalInOut(p) for p in (board.COLUMN_CLOCK, board.COLUMN_DATA,
                                                    board.COLUMN_LATCH, board.COLUMN_BLANK)]
        clock, data, latch, blank = pins
        for p, level in zip(pins, (False, False, False, True)):
            p.switch_to_output(level)
        rows = [digitalio.DigitalInOut(p) for p in (board.ROW_BIT_0, board.ROW_BIT_1, board.ROW_BIT_2, board.ROW_BIT_3)]
        for r in rows:
            r.switch_to_output(True)               # a row that isn't shown, during set-up
        reg = 0b1111111111001110
        for chip in range(10):
            for i in range(16):
                data.value = bool(reg & (1 << (15 - i)))
                clock.value = True
                clock.value = False
                if chip == 9 and i == 4:
                    latch.value = True
        latch.value = False
        blank.value = False
        blank.value = True
        for p in pins + rows:
            p.deinit()

    # ── the matrix ──

    @property
    def brightness(self):
        """0.0 to 1.0."""
        return self._brightness / 255

    @brightness.setter
    def brightness(self, value):
        self._brightness = int(max(0.0, min(1.0, value)) * 255)

    def set_brightness(self, value):
        self.brightness = value

    def get_brightness(self):
        return self.brightness

    def adjust_brightness(self, delta):
        self.brightness = self.brightness + delta

    def set_pixel(self, x, y, r, g, b):
        """Set one LED (0..255 per colour), scaled by the brightness; shown at once."""
        if not (0 <= x < WIDTH and 0 <= y < HEIGHT):
            return
        x = WIDTH - 1 - x
        y = HEIGHT - 1 - y
        k = self._brightness
        gr = _GAMMA_14BIT[(r * k) >> 8]
        gg = _GAMMA_14BIT[(g * k) >> 8]
        gb = _GAMMA_14BIT[(b * k) >> 8]
        bs = self._bitstream
        p = y * _ROW_BYTES + 2 + x
        for _ in range(_FRAMES):
            bs[p] = (gb & 1) | ((gg & 1) << 1) | ((gr & 1) << 2)
            gr >>= 1
            gg >>= 1
            gb >>= 1
            p += _FRAME_BYTES

    def fill(self, r, g, b):
        for y in range(HEIGHT):
            for x in range(WIDTH):
                self.set_pixel(x, y, r, g, b)

    def clear(self):
        bs = self._bitstream
        for row in range(HEIGHT):
            for frame in range(_FRAMES):
                p = row * _ROW_BYTES + frame * _FRAME_BYTES + 2
                bs[p:p + WIDTH] = bytes(WIDTH)

    def show_bitmap(self, bitmap, palette, x=0, y=0):
        """Copy a displayio Bitmap (colours from a Palette) onto the matrix at x, y."""
        for by in range(min(bitmap.height, HEIGHT - y)):
            for bx in range(min(bitmap.width, WIDTH - x)):
                c = palette[bitmap[bx, by]]
                self.set_pixel(x + bx, y + by, (c >> 16) & 0xFF, (c >> 8) & 0xFF, c & 0xFF)

    # ── buttons, light, sound ──

    def is_pressed(self, button):
        """True while a button (e.g. GalacticUnicorn.SWITCH_A) is held."""
        io = self._buttons.get(button)
        if io is None:
            io = digitalio.DigitalInOut(button)
            io.switch_to_input(pull=digitalio.Pull.UP)
            self._buttons[button] = io
        return not io.value

    def light(self):
        """The light sensor's reading, 0 to 65535."""
        import analogio
        with analogio.AnalogIn(board.LIGHT_SENSOR) as sensor:
            return sensor.value

    def play_tone(self, frequency, duration=None):
        """A sine tone through the speaker; with a duration, wait for it to end."""
        import math
        import time
        import audiobusio
        import audiocore
        if self._audio is None:
            self._audio = audiobusio.I2SOut(board.I2S_BCLK, board.I2S_LRCLK, board.I2S_DATA)
        length = 100
        wave = array.array("h", (int(math.sin(2 * math.pi * i / length) * 12000) for i in range(length)))
        sample = audiocore.RawSample(wave, sample_rate=int(length * frequency))
        self._audio.play(sample, loop=True)
        self._tone = sample
        if duration is not None:
            time.sleep(duration)
            self.stop_playing()

    def stop_playing(self):
        if self._audio is not None:
            self._audio.stop()

    def deinit(self):
        self._sm.deinit()
        for io in self._buttons.values():
            io.deinit()
        self._amp.deinit()
        if self._audio is not None:
            self._audio.deinit()
