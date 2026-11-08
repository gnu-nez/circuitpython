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
in the pimoroni_galactic_unicorn (Pico W) and pimoroni_galactic_unicorn_2w
(Pico 2 W) board definitions.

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

__version__ = "0.2.1"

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

# 8-bit level to 14-bit LED on-time: Pimoroni's GAMMA_14BIT
# (pimoroni-pico/common/pimoroni_common.hpp), (n / 255) ** 2.2 * 16383 + 0.5,
# copied rather than computed so single-precision floats can't round it differently.
_GAMMA_14BIT = array.array("H", (
    0, 0, 0, 1, 2, 3, 4, 6, 8, 10, 13, 16,
    20, 23, 28, 32, 37, 42, 48, 54, 61, 67, 75, 82,
    90, 99, 108, 117, 127, 137, 148, 159, 170, 182, 195, 207,
    221, 234, 249, 263, 278, 294, 310, 326, 343, 361, 379, 397,
    416, 435, 455, 475, 496, 517, 539, 561, 583, 607, 630, 654,
    679, 704, 730, 756, 783, 810, 838, 866, 894, 924, 953, 983,
    1014, 1045, 1077, 1110, 1142, 1176, 1210, 1244, 1279, 1314, 1350, 1387,
    1424, 1461, 1499, 1538, 1577, 1617, 1657, 1698, 1739, 1781, 1823, 1866,
    1910, 1954, 1998, 2044, 2089, 2136, 2182, 2230, 2278, 2326, 2375, 2425,
    2475, 2525, 2577, 2629, 2681, 2734, 2787, 2841, 2896, 2951, 3007, 3063,
    3120, 3178, 3236, 3295, 3354, 3414, 3474, 3535, 3596, 3658, 3721, 3784,
    3848, 3913, 3978, 4043, 4110, 4176, 4244, 4312, 4380, 4449, 4519, 4589,
    4660, 4732, 4804, 4876, 4950, 5024, 5098, 5173, 5249, 5325, 5402, 5479,
    5557, 5636, 5715, 5795, 5876, 5957, 6039, 6121, 6204, 6287, 6372, 6456,
    6542, 6628, 6714, 6801, 6889, 6978, 7067, 7156, 7247, 7337, 7429, 7521,
    7614, 7707, 7801, 7896, 7991, 8087, 8183, 8281, 8378, 8477, 8576, 8675,
    8775, 8876, 8978, 9080, 9183, 9286, 9390, 9495, 9600, 9706, 9812, 9920,
    10027, 10136, 10245, 10355, 10465, 10576, 10688, 10800, 10913, 11027, 11141, 11256,
    11371, 11487, 11604, 11721, 11840, 11958, 12078, 12198, 12318, 12440, 12562, 12684,
    12807, 12931, 13056, 13181, 13307, 13433, 13561, 13688, 13817, 13946, 14076, 14206,
    14337, 14469, 14602, 14735, 14868, 15003, 15138, 15273, 15410, 15547, 15685, 15823,
    15962, 16102, 16242, 16383,
))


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
            _PROGRAM, frequency=0,            # 0: the system clock, as Pimoroni's divider of 1 (RP2040 or RP2350)
            first_out_pin=board.ROW_BIT_0, out_pin_count=4, initial_out_pin_state=0b1111,
            first_set_pin=board.COLUMN_DATA, set_pin_count=3, initial_set_pin_state=0b100,
            first_sideset_pin=board.COLUMN_CLOCK, sideset_pin_count=1, sideset_enable=True,
            auto_pull=True, pull_threshold=32, out_shift_right=True, wrap_target=0, wrap=23)
        # 32-bit transfers, as Pimoroni's DMA does: rp2pio moves one element of
        # the buffer per transfer, and the FIFO takes a whole word per transfer
        # (a byte would be repeated across it), so the bytes go as 32-bit words,
        # low byte first, which is the order the program shifts them out.
        # (CircuitPython re-arms the loop from its DMA interrupt, where Pimoroni
        # chains a second DMA channel: the FIFO and the last frame's long delay
        # cover the restart.)
        self._words = memoryview(self._bitstream).cast("L")
        self._sm.background_write(loop=self._words)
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
