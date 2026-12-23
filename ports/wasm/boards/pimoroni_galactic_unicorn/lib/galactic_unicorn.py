# SPDX-FileCopyrightText: 2026 CircuitPython WASM port contributors
# SPDX-FileCopyrightText: 2022 Pimoroni Ltd (the PIO program, the bitstream layout and the gamma table)
# SPDX-License-Identifier: MIT
"""galactic_unicorn: drive Pimoroni's Galactic, Cosmic and Stellar Unicorns from CircuitPython.

A port of Pimoroni's C++ drivers (pimoroni-pico/libraries/galactic_unicorn,
cosmic_unicorn, stellar_unicorn): their PIO program streams a bitstream to
the column shift registers and row selects, looped in the background
(rp2pio's ``background_write(loop=...)`` as 32-bit transfers, as Pimoroni's
DMA does), so drawing shows at once, with 14-bit gamma-corrected brightness.

    import galactic_unicorn
    gu = galactic_unicorn.GalacticUnicorn()     # or CosmicUnicorn(), StellarUnicorn(), or unicorn()
    gu.set_pixel(0, 0, 255, 0, 0)
    gu.text("Hello", 1, 1, (0, 255, 0))
    if gu.is_pressed(gu.SWITCH_A): ...

With firmware that has the native unicornmatrix module, ``display=True``
gives a displayio display instead (``gu.display``, a
framebufferio.FramebufferDisplay), for labels, shapes and bitmaps:

    gu = galactic_unicorn.unicorn(display=True)
    gu.display.root_group = label.Label(terminalio.FONT, text="Hi", color=0xFF00FF, y=4)

All three boards use the same pins (``board.COLUMN_CLOCK`` ... ``board.SW_SLEEP``),
as named in CircuitPython's pimoroni_galactic_unicorn, pimoroni_cosmic_unicorn and
pimoroni_stellar_unicorn board definitions (and their _2w versions, Pico 2 W aboard).

The bitstream, per row and per BCD frame (14 frames, frame n lit for 2^n ticks):
    0: pixels in the row - 1, 1: row select, then one byte per pixel, xxxxxrgb
    (blue bit 0, green bit 1, red bit 2), padding to a 32-bit boundary, and the
    frame's ticks (32-bit, little-endian) in the last four bytes.
"""

import array

import board
import digitalio

try:
    import rp2pio
except ImportError:  # not an RP2040 or RP2350 board
    rp2pio = None

__version__ = "0.4.2"
__repo__ = "https://github.com/OWNER/CircuitPython_Galactic_Unicorn.git"

_FRAMES = 14

# Pimoroni's galactic_unicorn.pio (cosmic_ and stellar_unicorn.pio are the same but for
# the padding they discard after the pixels: out null, 16), assembled with adafruit_pioasm,
# but for the row select: Pimoroni's "out pins, 8" writes the row byte to the 4 row pins
# (the PIO takes the low 4 bits), and CircuitPython's rp2pio refuses an OUT of more bits
# than out_pin_count ("program[1] shifts out more bits than pin count", on a real Galactic
# Unicorn), so "out pins, 4" and "out null, 4": the same 8 bits taken, the same bitstream,
# one instruction more.
#
#   .program galactic_unicorn
#   .side_set 1 opt
#   .wrap_target
#     out y, 8                        ; row pixel count (minus 1)
#     out pins, 4                     ; row select (the row byte's low 4 bits)
#     out null, 4                     ; (its other 4, unused)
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
#     out null, 8                     ; padding (16 on the Cosmic and Stellar)
#     set pins, 0b110 [5]             ; latch high, blank high
#     set pins, 0b000                 ; blank low: the row lights
#     out y, 32                       ; this frame's ticks
#   bcd_delay:
#     jmp y-- bcd_delay
#     set pins 0b100                  ; blank high
#   .wrap
_PROGRAM_GALACTIC = array.array(
    "H",
    (
        0x6048,
        0x6004,
        0x6064,
        0x7121,
        0xE004,
        0x0027,
        0xE005,
        0xBA42,
        0x7121,
        0xE004,
        0x002C,
        0xE005,
        0xBA42,
        0x7121,
        0xE004,
        0x0031,
        0xE005,
        0x7A65,
        0x0083,
        0x6068,
        0xE506,
        0xE000,
        0x6040,
        0x0097,
        0xE004,
    ),
)

# The Cosmic's and Stellar's: the same, discarding 16 bits of padding (instruction 19).
_PROGRAM_16 = array.array("H", _PROGRAM_GALACTIC)
_PROGRAM_16[19] = 0x6070

# 8-bit level to 14-bit LED on-time: Pimoroni's GAMMA_14BIT
# (pimoroni-pico/common/pimoroni_common.hpp), (n / 255) ** 2.2 * 16383 + 0.5,
# copied rather than computed so single-precision floats can't round it differently.
_GAMMA_14BIT = array.array(
    "H",
    (
        0,
        0,
        0,
        1,
        2,
        3,
        4,
        6,
        8,
        10,
        13,
        16,
        20,
        23,
        28,
        32,
        37,
        42,
        48,
        54,
        61,
        67,
        75,
        82,
        90,
        99,
        108,
        117,
        127,
        137,
        148,
        159,
        170,
        182,
        195,
        207,
        221,
        234,
        249,
        263,
        278,
        294,
        310,
        326,
        343,
        361,
        379,
        397,
        416,
        435,
        455,
        475,
        496,
        517,
        539,
        561,
        583,
        607,
        630,
        654,
        679,
        704,
        730,
        756,
        783,
        810,
        838,
        866,
        894,
        924,
        953,
        983,
        1014,
        1045,
        1077,
        1110,
        1142,
        1176,
        1210,
        1244,
        1279,
        1314,
        1350,
        1387,
        1424,
        1461,
        1499,
        1538,
        1577,
        1617,
        1657,
        1698,
        1739,
        1781,
        1823,
        1866,
        1910,
        1954,
        1998,
        2044,
        2089,
        2136,
        2182,
        2230,
        2278,
        2326,
        2375,
        2425,
        2475,
        2525,
        2577,
        2629,
        2681,
        2734,
        2787,
        2841,
        2896,
        2951,
        3007,
        3063,
        3120,
        3178,
        3236,
        3295,
        3354,
        3414,
        3474,
        3535,
        3596,
        3658,
        3721,
        3784,
        3848,
        3913,
        3978,
        4043,
        4110,
        4176,
        4244,
        4312,
        4380,
        4449,
        4519,
        4589,
        4660,
        4732,
        4804,
        4876,
        4950,
        5024,
        5098,
        5173,
        5249,
        5325,
        5402,
        5479,
        5557,
        5636,
        5715,
        5795,
        5876,
        5957,
        6039,
        6121,
        6204,
        6287,
        6372,
        6456,
        6542,
        6628,
        6714,
        6801,
        6889,
        6978,
        7067,
        7156,
        7247,
        7337,
        7429,
        7521,
        7614,
        7707,
        7801,
        7896,
        7991,
        8087,
        8183,
        8281,
        8378,
        8477,
        8576,
        8675,
        8775,
        8876,
        8978,
        9080,
        9183,
        9286,
        9390,
        9495,
        9600,
        9706,
        9812,
        9920,
        10027,
        10136,
        10245,
        10355,
        10465,
        10576,
        10688,
        10800,
        10913,
        11027,
        11141,
        11256,
        11371,
        11487,
        11604,
        11721,
        11840,
        11958,
        12078,
        12198,
        12318,
        12440,
        12562,
        12684,
        12807,
        12931,
        13056,
        13181,
        13307,
        13433,
        13561,
        13688,
        13817,
        13946,
        14076,
        14206,
        14337,
        14469,
        14602,
        14735,
        14868,
        15003,
        15138,
        15273,
        15410,
        15547,
        15685,
        15823,
        15962,
        16102,
        16242,
        16383,
    ),
)


class _Unicorn:
    """What the three Unicorns share: the pins, the PIO program, buttons, light, sound."""

    WIDTH = 0
    HEIGHT = 0
    _ROWS = 0  # rows in the bitstream
    _ROW_PIXELS = 0  # pixels per bitstream row
    _FRAME_BYTES = 0
    _DRIVER_CHIPS = 0
    _PROGRAM = None

    SWITCH_A = board.SW_A
    SWITCH_B = board.SW_B
    SWITCH_C = board.SW_C
    SWITCH_D = board.SW_D
    SWITCH_SLEEP = board.SW_SLEEP
    SWITCH_VOLUME_UP = board.SW_VOLUME_UP
    SWITCH_VOLUME_DOWN = board.SW_VOLUME_DOWN
    SWITCH_BRIGHTNESS_UP = board.SW_LUX_UP
    SWITCH_BRIGHTNESS_DOWN = board.SW_LUX_DOWN

    def __init__(self, brightness=0.5, *, display=False):
        self._buttons = {}
        self._audio = None
        self._tone = None
        self.display = None
        if display:
            # displayio draws: the native module streams the matrix (in C), and
            # framebufferio's refresh turns what displayio renders into the bitstream.
            import framebufferio
            import unicornmatrix

            self._matrix = unicornmatrix.UnicornMatrix(
                self.WIDTH,
                self.HEIGHT,
                column_clock=board.COLUMN_CLOCK,
                column_data=board.COLUMN_DATA,
                row_bit_0=board.ROW_BIT_0,
                brightness=brightness,
            )
            self.display = framebufferio.FramebufferDisplay(self._matrix)
            self._sm = None
            self._amp = digitalio.DigitalInOut(board.SPEAKER_ENABLE)
            self._amp.switch_to_output(True)
            return
        if rp2pio is None:
            raise RuntimeError("galactic_unicorn needs rp2pio (an RP2040 or RP2350 board)")
        self._brightness = 0
        self.brightness = brightness
        self._row_bytes = _FRAMES * self._FRAME_BYTES
        self._bitstream = bytearray(self._ROWS * self._row_bytes)
        for row in range(self._ROWS):
            for frame in range(_FRAMES):
                p = row * self._row_bytes + frame * self._FRAME_BYTES
                self._bitstream[p] = self._ROW_PIXELS - 1
                self._bitstream[p + 1] = row
                ticks = 1 << frame
                t = p + self._FRAME_BYTES - 4
                self._bitstream[t : t + 4] = bytes(
                    (ticks & 0xFF, (ticks >> 8) & 0xFF, (ticks >> 16) & 0xFF, ticks >> 24)
                )
        self._init_drivers(self._DRIVER_CHIPS)
        self._sm = rp2pio.StateMachine(
            self._PROGRAM,
            frequency=0,  # 0: the system clock, as Pimoroni's divider of 1 (RP2040 or RP2350)
            first_out_pin=board.ROW_BIT_0,
            out_pin_count=4,
            initial_out_pin_state=0b1111,
            first_set_pin=board.COLUMN_DATA,
            set_pin_count=3,
            initial_set_pin_state=0b100,
            first_sideset_pin=board.COLUMN_CLOCK,
            sideset_pin_count=1,
            sideset_enable=True,
            auto_pull=True,
            pull_threshold=32,
            out_shift_right=True,
            wrap_target=0,
            wrap=24,
        )
        # 32-bit transfers, as Pimoroni's DMA does: rp2pio moves one element of
        # the buffer per transfer, and the FIFO takes a whole word per transfer
        # (a byte would be repeated across it), so the bytes go as 32-bit words,
        # low byte first, which is the order the program shifts them out.
        # (CircuitPython re-arms the loop from its DMA interrupt, where Pimoroni
        # chains a second DMA channel: the FIFO and the last frame's long delay
        # cover the restart.)
        self._words = memoryview(self._bitstream).cast("L")
        self._sm.background_write(loop=self._words)
        self._amp = digitalio.DigitalInOut(board.SPEAKER_ENABLE)
        self._amp.switch_to_output(True)

    @staticmethod
    def _init_drivers(chips):
        """Set the column driver chips to full output current, as Pimoroni's drivers do."""
        pins = [
            digitalio.DigitalInOut(p)
            for p in (board.COLUMN_CLOCK, board.COLUMN_DATA, board.COLUMN_LATCH, board.COLUMN_BLANK)
        ]
        clock, data, latch, blank = pins
        for p, level in zip(pins, (False, False, False, True)):
            p.switch_to_output(level)
        rows = [
            digitalio.DigitalInOut(p)
            for p in (board.ROW_BIT_0, board.ROW_BIT_1, board.ROW_BIT_2, board.ROW_BIT_3)
        ]
        for r in rows:
            r.switch_to_output(True)  # a row that isn't shown, during set-up
        reg = 0b1111111111001110
        for chip in range(chips):
            for i in range(16):
                data.value = bool(reg & (1 << (15 - i)))
                clock.value = True
                clock.value = False
                if chip == chips - 1 and i == 4:
                    latch.value = True  # the last chip: latch it in
        latch.value = False
        blank.value = False
        blank.value = True
        for p in pins + rows:
            p.deinit()

    def _place(self, x, y):
        """(bitstream row, pixel index) for x, y: Pimoroni's drivers mirror both."""
        return self.HEIGHT - 1 - y, self.WIDTH - 1 - x

    # ── the matrix ──

    @property
    def brightness(self):
        """0.0 to 1.0."""
        if self.display is not None:
            return self.display.brightness
        return self._brightness / 255

    @brightness.setter
    def brightness(self, value):
        if getattr(self, "display", None) is not None:
            self.display.brightness = max(0.0, min(1.0, value))
            return
        self._brightness = int(max(0.0, min(1.0, value)) * 255)

    def set_brightness(self, value):
        self.brightness = value

    def get_brightness(self):
        return self.brightness

    def adjust_brightness(self, delta):
        self.brightness += delta

    def set_pixel(self, x, y, r, g, b):
        """Set one LED (0..255 per colour), scaled by the brightness; shown at once."""
        if self.display is not None:
            raise RuntimeError("display=True: draw with gu.display.root_group")
        if not (0 <= x < self.WIDTH and 0 <= y < self.HEIGHT):
            return
        row, i = self._place(x, y)
        k = self._brightness
        gr = _GAMMA_14BIT[(r * k) >> 8]
        gg = _GAMMA_14BIT[(g * k) >> 8]
        gb = _GAMMA_14BIT[(b * k) >> 8]
        bs = self._bitstream
        p = row * self._row_bytes + 2 + i
        for _ in range(_FRAMES):
            bs[p] = (gb & 1) | ((gg & 1) << 1) | ((gr & 1) << 2)
            gr >>= 1
            gg >>= 1
            gb >>= 1
            p += self._FRAME_BYTES

    def fill(self, r, g, b):
        for y in range(self.HEIGHT):
            for x in range(self.WIDTH):
                self.set_pixel(x, y, r, g, b)

    def clear(self):
        bs = self._bitstream
        blank = bytes(self._ROW_PIXELS)
        for row in range(self._ROWS):
            for frame in range(_FRAMES):
                p = row * self._row_bytes + frame * self._FRAME_BYTES + 2
                bs[p : p + self._ROW_PIXELS] = blank

    def show_bitmap(self, bitmap, palette, x=0, y=0):
        """Copy a displayio Bitmap (colours from a Palette) onto the matrix at x, y."""
        for by in range(min(bitmap.height, self.HEIGHT - y)):
            for bx in range(min(bitmap.width, self.WIDTH - x)):
                c = palette[bitmap[bx, by]]
                self.set_pixel(x + bx, y + by, (c >> 16) & 0xFF, (c >> 8) & 0xFF, c & 0xFF)

    # ── text ──

    @staticmethod
    def _font(font):
        if font is None:
            import terminalio

            return terminalio.FONT
        return font

    def text_width(self, string, font=None):
        """How many pixels wide string is in font (terminalio's by default)."""
        font = self._font(font)
        width = 0
        for ch in string:
            glyph = font.get_glyph(ord(ch))
            if glyph is not None:
                width += glyph.shift_x
        return width

    def text(self, string, x=0, y=0, colour=(255, 255, 255), *, font=None, background=None):  # noqa: PLR0913 (Pimoroni's text() takes these)
        """Draw string with its top-left at x, y (it may run off the edges, to scroll).

        font: terminalio.FONT (6x12, the default; its top row is blank, so y=-1
        fits capitals and most lowercase in 11 rows) or a font from
        adafruit_bitmap_font.  background: a colour for the glyphs' unlit
        pixels, or None to leave them.  Returns the x after the text.
        """
        font = self._font(font)
        r, g, b = colour
        # The line's baseline: terminalio's box is (width, height); a bitmap
        # font's is (width, height, x offset, y offset), the y offset its descent.
        box = font.get_bounding_box()
        baseline = y + box[1] + (box[3] if len(box) > 3 else 0)
        for ch in string:
            glyph = font.get_glyph(ord(ch))
            if glyph is None:
                continue
            # The glyph's cell in its bitmap (terminalio keeps all glyphs in one
            # strip, tile_index apart; adafruit_bitmap_font, one bitmap each).
            gx0 = glyph.tile_index * glyph.width
            top = baseline - glyph.height - glyph.dy
            for gy in range(glyph.height):
                py = top + gy
                if not 0 <= py < self.HEIGHT:
                    continue
                for gx in range(glyph.width):
                    px = x + glyph.dx + gx
                    if not 0 <= px < self.WIDTH:
                        continue
                    if glyph.bitmap[gx0 + gx, gy]:
                        self.set_pixel(px, py, r, g, b)
                    elif background is not None:
                        self.set_pixel(px, py, *background)
            x += glyph.shift_x
        return x

    # ── buttons, light, sound ──

    def is_pressed(self, button):
        """True while a button (e.g. SWITCH_A) is held."""
        io = self._buttons.get(button)
        if io is None:
            io = digitalio.DigitalInOut(button)
            io.switch_to_input(pull=digitalio.Pull.UP)
            self._buttons[button] = io
        return not io.value

    def light(self):  # noqa: PLR6301 (a method of the board, as Pimoroni's)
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
        wave = array.array(
            "h", (int(math.sin(2 * math.pi * i / length) * 12000) for i in range(length))
        )
        self._tone = audiocore.RawSample(wave, sample_rate=int(length * frequency))
        self._audio.play(self._tone, loop=True)
        if duration is not None:
            time.sleep(duration)
            self.stop_playing()

    def stop_playing(self):
        if self._audio is not None:
            self._audio.stop()

    def deinit(self):
        """Turn the matrix off and free its pins.  With ``display=True`` this releases
        the board's displays (``displayio.release_displays()``, the only way to end a
        display in CircuitPython; on a Unicorn the matrix is the board's one display),
        so a later ``unicorn(display=True)`` can make a new one.  A second call does nothing."""
        if getattr(self, "_deinited", False):
            return
        self._deinited = True
        if self.display is not None:
            import displayio

            self.display.root_group = None
            displayio.release_displays()      # (deinitialises the matrix too, as the display's framebuffer)
            self._matrix.deinit()
        else:
            self._sm.deinit()
        for io in self._buttons.values():
            io.deinit()
        self._amp.deinit()
        if self._audio is not None:
            self._audio.deinit()


class GalacticUnicorn(_Unicorn):
    """Galactic Unicorn: 53x11."""

    WIDTH = 53
    HEIGHT = 11
    _ROWS = 11
    _ROW_PIXELS = 53
    _FRAME_BYTES = 60  # 2 + 53 + 1 padding + 4
    _DRIVER_CHIPS = 10
    _PROGRAM = _PROGRAM_GALACTIC


class CosmicUnicorn(_Unicorn):
    """Cosmic Unicorn: 32x32, driven as 16 rows of 64 (the top half is the right half)."""

    WIDTH = 32
    HEIGHT = 32
    _ROWS = 16
    _ROW_PIXELS = 64
    _FRAME_BYTES = 72  # 2 + 64 + 2 padding + 4
    _DRIVER_CHIPS = 12
    _PROGRAM = _PROGRAM_16

    def _place(self, x, y):
        x, y = self.WIDTH - 1 - x, self.HEIGHT - 1 - y
        if y < 16:
            return y, x + 32
        return y - 16, x


class StellarUnicorn(_Unicorn):
    """Stellar Unicorn: 16x16."""

    WIDTH = 16
    HEIGHT = 16
    _ROWS = 16
    _ROW_PIXELS = 16
    _FRAME_BYTES = 24  # 2 + 16 + 2 padding + 4
    _DRIVER_CHIPS = 12
    _PROGRAM = _PROGRAM_16


def unicorn(brightness=0.5, *, display=False):
    """The Unicorn this is running on, from board.board_id (galactic, cosmic or stellar)."""
    name = board.board_id
    if "cosmic" in name:
        return CosmicUnicorn(brightness, display=display)
    if "stellar" in name:
        return StellarUnicorn(brightness, display=display)
    return GalacticUnicorn(brightness, display=display)


WIDTH = GalacticUnicorn.WIDTH
HEIGHT = GalacticUnicorn.HEIGHT
