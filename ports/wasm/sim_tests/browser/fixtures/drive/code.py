# Interval timer for the Pimoroni Galactic Unicorn (53x11 LEDs):
# AMRAP, FOR TIME, EMOM, TABATA, and CONFIG for the defaults.
#
# ===== IF YOUR COMPUTER CAN'T SAVE FILES TO CIRCUITPY, READ THIS =====
# CircuitPython lets only one side write the drive: your computer, or this
# program.  boot.py decides which, once, when the board powers on or is reset:
#   TIMER MODE   timer.toml is on the drive and A isn't held: this program
#                saves CONFIG changes to timer.toml; your computer sees
#                CIRCUITPY read-only (it can copy files off, not save them).
#   EDIT MODE    A (the left button) held while the board starts, or no
#                timer.toml on the drive: your computer can change any file;
#                the screen shows USB EDIT at power-on; CONFIG changes last
#                until the next restart (READ ONLY when you save one).
# To edit files: unplug the board, hold A, plug it in (or hold A and press
# RESET), let go when USB EDIT shows.  Save as often as you like: saving only
# restarts code.py, and boot.py (which reads A) runs only at power-on or reset.
# Back to the timer: restart without holding A.  Without a timer.toml the board
# stays in edit mode (built-in defaults); copy timer.toml on and restart.
# Still stuck?  README.md, "If you're stuck".
# =====================================================================
#
# Buttons: A = left (back), B = up, C = down, D = right (enter, next, start).
#   Menu:    B/C choose a timer, D enters it.
#   Setting: B/C tap = +/- 1 s; hold = +/- 10 s, and +/- 1 min once a whole
#            minute has gone by in 10 s steps (counts: tap +/- 1, hold repeats).
#            D = next setting / start, A = back.
#   Running: D pauses and resumes; A pauses, and A again (paused or done) goes
#            back to the timer's settings.
#   CONFIG:  B/C choose a default, D edits it, B/C change it, D saves it to
#            /timer.toml, A leaves it as it was.
#   On the board's side: VOLUME +/- and BRIGHTNESS +/- change them until restart.
#
# The defaults are read from /timer.toml (built-in ones without it).  CONFIG
# saves a value by changing just its line (your comments and order stay), or
# writes the whole file if there isn't one.
import array
import math
import os
import time

import audiobusio
import audiocore
import board
import keypad
import storage

import galactic_unicorn

SETTINGS = "/timer.toml"
DEFAULTS = {  # key: (value, minimum, maximum, kind); kind "time" is seconds
    "amrap": (600, 10, 5999, "time"),
    "fortime": (600, 10, 5999, "time"),
    "emom_every": (60, 10, 5999, "time"),
    "emom_rounds": (3, 1, 99, "count"),
    "tabata_rounds": (8, 1, 99, "count"),
    "tabata_work": (20, 5, 5999, "time"),
    "tabata_rest": (10, 5, 5999, "time"),
    "countdown": (10, 3, 60, "time"),
    "volume": (100, 0, 100, "count"),
    "brightness": (60, 10, 100, "count"),
}
KEYS = ("amrap", "fortime", "emom_every", "emom_rounds", "tabata_rounds", "tabata_work",
        "tabata_rest", "countdown", "volume", "brightness")   # the file's order (dicts have none here)


def load_settings():
    values = {k: DEFAULTS[k][0] for k in KEYS}
    try:
        with open(SETTINGS) as f:
            for line in f:
                line = line.split("#", 1)[0].strip()
                if "=" not in line:
                    continue
                key, value = (part.strip() for part in line.split("=", 1))
                if key in DEFAULTS:
                    lo, hi = DEFAULTS[key][1], DEFAULTS[key][2]
                    try:
                        values[key] = max(lo, min(hi, int(value)))
                    except ValueError:      # this line only: the rest still count
                        print("timer.toml: %s = %r isn't a whole number (keeping %d)" % (key, value, values[key]))
    except OSError as e:
        print("timer.toml:", e, "(using the built-in defaults)")
    return values


def drive_writable():
    """Can this program write the drive (timer mode)?  boot.py decided."""
    return not storage.getmount("/").readonly


def _write_atomically(text):
    """/timer.toml via a temporary file, so a power cut can't leave half a file."""
    with open(SETTINGS + ".new", "w") as f:
        f.write(text)
    try:
        os.remove(SETTINGS)
    except OSError:
        pass
    os.rename(SETTINGS + ".new", SETTINGS)


def save_setting(values, key):
    """Save one value: change just its line in /timer.toml (comments and order
    stay; added at the end if it has no line), or write the whole file if there
    is none.  False if the drive isn't this program's (edit mode)."""
    try:
        try:
            with open(SETTINGS) as f:
                lines = f.read().split("\n")
        except OSError:
            lines = None
        if lines is None:
            text = "\n".join(["# The interval timer's defaults (CONFIG on the board writes this file).",
                              "# Times are in seconds; volume and brightness are 0-100."]
                             + ["%s = %d" % (k, values[k]) for k in KEYS]) + "\n"
        else:
            for i, line in enumerate(lines):
                name = line.split("#", 1)[0].split("=", 1)[0].strip()
                if name == key and "=" in line.split("#", 1)[0]:
                    comment = line[len(line.split("#", 1)[0]):]      # a comment after the value stays
                    lines[i] = "%s = %d" % (key, values[key]) + ("  " + comment.strip() if comment else "")
                    break
            else:
                while lines and lines[-1] == "":
                    lines.pop()
                lines += ["%s = %d" % (key, values[key]), ""]
            text = "\n".join(lines)
        _write_atomically(text)
        return True
    except OSError as e:  # edit mode: the drive is the computer's (see the top of this file)
        print("couldn't save timer.toml:", e)
        return False


# ---- fonts: 5x7 for the big text, 3x5 for labels (rows of '#' and '.') ----
def _font(spec):
    out = {}
    for ch, rows in spec.items():
        rows = rows.split()
        out[ch] = (len(rows[0]), [[x for x, c in enumerate(r) if c == "#"] for r in rows])
    return out


BIG = _font({
    "0": ".###. #...# #..## #.#.# ##..# #...# .###.", "1": "..#.. .##.. ..#.. ..#.. ..#.. ..#.. .###.",
    "2": ".###. #...# ....# ...#. ..#.. .#... #####", "3": "##### ...#. ..#.. ...#. ....# #...# .###.",
    "4": "...#. ..##. .#.#. #..#. ##### ...#. ...#.", "5": "##### #.... ####. ....# ....# #...# .###.",
    "6": "..##. .#... #.... ####. #...# #...# .###.", "7": "##### ....# ...#. ..#.. .#... .#... .#...",
    "8": ".###. #...# #...# .###. #...# #...# .###.", "9": ".###. #...# #...# .#### ....# ...#. .##..",
    ":": ". . # . # . .", " ": "... ... ... ... ... ... ...",
    "A": ".###. #...# #...# ##### #...# #...# #...#", "B": "####. #...# #...# ####. #...# #...# ####.",
    "C": ".###. #...# #.... #.... #.... #...# .###.", "D": "###.. #..#. #...# #...# #...# #..#. ###..",
    "E": "##### #.... #.... ####. #.... #.... #####", "F": "##### #.... #.... ####. #.... #.... #....",
    "G": ".###. #...# #.... #.### #...# #...# .####", "I": "### .#. .#. .#. .#. .#. ###",
    "M": "#...# ##.## #.#.# #.#.# #...# #...# #...#", "N": "#...# #...# ##..# #.#.# #..## #...# #...#",
    "O": ".###. #...# #...# #...# #...# #...# .###.", "P": "####. #...# #...# ####. #.... #.... #....",
    "R": "####. #...# #...# ####. #.#.. #..#. #...#", "S": ".#### #.... #.... .###. ....# ....# ####.",
    "T": "##### ..#.. ..#.. ..#.. ..#.. ..#.. ..#..", "U": "#...# #...# #...# #...# #...# #...# .###.",
    "V": "#...# #...# #...# #...# #...# .#.#. ..#..", "L": "#.... #.... #.... #.... #.... #.... #####",
    "H": "#...# #...# #...# ##### #...# #...# #...#", "Y": "#...# #...# .#.#. ..#.. ..#.. ..#.. ..#..",
    "J": "..### ...#. ...#. ...#. ...#. #..#. .##..", "K": "#...# #..#. #.#.. ##... #.#.. #..#. #...#",
    "Q": ".###. #...# #...# #...# #.#.# #..#. .##.#", "W": "#...# #...# #...# #.#.# #.#.# #.#.# .#.#.",
    "X": "#...# #...# .#.#. ..#.. .#.#. #...# #...#", "Z": "##### ....# ...#. ..#.. .#... #.... #####",
    "-": "..... ..... ..... ##### ..... ..... .....", "/": "....# ....# ...#. ..#.. .#... #.... #....",
    "!": "# # # # # . #",
})
SMALL = _font({
    "A": ".#. #.# ### #.# #.#", "B": "##. #.# ##. #.# ##.", "C": ".## #.. #.. #.. .##", "D": "##. #.# #.# #.# ##.",
    "E": "### #.. ##. #.. ###", "F": "### #.. ##. #.. #..", "G": ".## #.. #.# #.# .##", "H": "#.# #.# ### #.# #.#",
    "I": "### .#. .#. .#. ###", "K": "#.# #.# ##. #.# #.#", "L": "#.. #.. #.. #.. ###", "M": "#...# ##.## #.#.# #...# #...#",
    "N": "#..# ##.# #.## #..# #..#", "O": ".#. #.# #.# #.# .#.", "P": "##. #.# ##. #.. #..", "R": "##. #.# ##. #.# #.#",
    "S": ".## #.. .#. ..# ##.", "T": "### .#. .#. .#. .#.", "U": "#.# #.# #.# #.# ###", "V": "#.# #.# #.# #.# .#.",
    "W": "#...# #...# #.#.# #.#.# .#.#.", "Y": "#.# #.# .#. .#. .#.", "X": "#.# #.# .#. #.# #.#",
    "0": "### #.# #.# #.# ###", "1": ".#. ##. .#. .#. ###", "2": "##. ..# .#. #.. ###", "3": "##. ..# .#. ..# ##.",
    "4": "#.# #.# ### ..# ..#", "5": "### #.. ##. ..# ##.", "6": ".## #.. ### #.# ###", "7": "### ..# .#. .#. .#.",
    "8": "### #.# ### #.# ###", "9": "### #.# ### ..# ##.", "/": "..# ..# .#. #.. #..", ":": ". # . # .",
    "J": "..# ..# ..# #.# .#.", "Q": ".#. #.# #.# #.# .##", "Z": "### ..# .#. #.. ###", "-": "... ... ### ... ...",
    " ": ".. .. .. .. ..",
})


class Screen:
    """A frame drawn in memory, then only the LEDs that changed are sent: no flicker."""

    def __init__(self, gu):
        self.gu = gu
        self.w, self.h = gu.WIDTH, gu.HEIGHT
        self.frame = [(0, 0, 0)] * (self.w * self.h)
        self.shown = [None] * (self.w * self.h)

    def clear(self):
        self.frame = [(0, 0, 0)] * (self.w * self.h)

    def pixel(self, x, y, colour):
        if 0 <= x < self.w and 0 <= y < self.h:
            self.frame[y * self.w + x] = colour

    @staticmethod
    def width(text, font):
        return sum(font[c][0] + 1 for c in text if c in font) - 1 if text else 0

    def text(self, text, x, y, colour, font=BIG):
        for c in text:
            if c not in font:
                continue
            w, rows = font[c]
            for dy, xs in enumerate(rows):
                for dx in xs:
                    self.pixel(x + dx, y + dy, colour)
            x += w + 1
        return x

    def show(self, force=False):
        gu, w = self.gu, self.w
        for i, c in enumerate(self.frame):
            if force or c != self.shown[i]:
                gu.set_pixel(i % w, i // w, c[0], c[1], c[2])   # (not *c: see the notes)
                self.shown[i] = c


class Beeper:
    """Tones at the set volume that start and stop without holding up the timer."""

    def __init__(self, volume):
        self.i2s = audiobusio.I2SOut(board.I2S_BCLK, board.I2S_LRCLK, board.I2S_DATA)
        self.volume = volume
        self.queue = []
        self.until = None
        self._samples = {}

    def _sample(self, freq, square):
        key = (freq, square, self.volume)
        if key not in self._samples:
            n = 32
            amp = int(32000 * self.volume / 100)
            if square:
                wave = array.array("h", [amp if i < n // 2 else -amp for i in range(n)])
            else:
                wave = array.array("h", [int(amp * math.sin(2 * math.pi * i / n)) for i in range(n)])
            if len(self._samples) > 12:
                self._samples.clear()
            self._samples[key] = audiocore.RawSample(wave, sample_rate=freq * n)
        return self._samples[key]

    def play(self, *notes):
        """notes: (Hz, ms[, square]); Hz 0 is a rest."""
        self.queue = list(notes)
        self.i2s.stop()
        self.until = None
        self.update(time.monotonic_ns() // 1_000_000)

    def update(self, now):
        if self.until is not None and now < self.until:
            return
        if self.until is not None:
            self.i2s.stop()
            self.until = None
        if self.queue:
            note = self.queue.pop(0)
            freq, ms, square = note[0], note[1], note[2] if len(note) > 2 else False
            if freq and self.volume:
                self.i2s.play(self._sample(freq, square), loop=True)
            self.until = now + ms

    def short(self):
        self.play((880, 120))

    def long(self):
        self.play((1320, 600))

    def buzzer(self):
        self.play((440, 400, True), (0, 150), (440, 400, True), (0, 150), (440, 900, True))


def mmss(seconds):
    seconds = max(0, int(seconds))
    return "%d:%02d" % (seconds // 60, seconds % 60)


def shown_value(value, kind):
    return mmss(value) if kind == "time" else str(value)


MODES = ("AMRAP", "FOR TIME", "EMOM", "TABATA", "CONFIG")
# Both fonts have every letter and digit (a missing one would be a gap on the screen).
for _name, _font_ in (("big", BIG), ("small", SMALL)):
    for _c in "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:/":
        if _c not in _font_:
            print("font: the %s font has no %r" % (_name, _c))
COLOURS = {"AMRAP": (255, 120, 0), "FOR TIME": (0, 140, 255), "EMOM": (0, 220, 90),
           "TABATA": (255, 40, 60), "CONFIG": (255, 255, 255)}
WHITE, DIM, YELLOW = (255, 255, 255), (130, 130, 150), (255, 210, 0)
GREEN, RED = (0, 230, 60), (255, 30, 30)
# The steps each timer asks for: (setting key, label line 1, label line 2).
STEPS = {
    "AMRAP": [("amrap", "AMRAP", "TIME")],
    "FOR TIME": [("fortime", "FOR", "TIME")],
    "EMOM": [("emom_every", "EMOM", "EVERY"), ("emom_rounds", "RNDS", None)],
    "TABATA": [("tabata_rounds", "TABATA", "RNDS"), ("tabata_work", "TABATA", "WORK"), ("tabata_rest", "TABATA", "REST")],
}
CONFIG_ITEMS = [("amrap", "AMRAP", "TIME"), ("fortime", "FOR", "TIME"), ("emom_every", "EMOM", "EVERY"),
                ("emom_rounds", "EMOM", "RNDS"), ("tabata_rounds", "TABATA", "RNDS"), ("tabata_work", "TABATA", "WORK"),
                ("tabata_rest", "TABATA", "REST"), ("countdown", "GET", "READY"), ("volume", "VOL", None),
                ("brightness", "LIGHT", None)]

LONG_MS, REPEAT_MS = 500, 200   # hold this long for repeats, this often


class App:
    def __init__(self):
        self.settings = load_settings()
        self.gu = galactic_unicorn.unicorn(brightness=self.settings["brightness"] / 100)
        self.screen = Screen(self.gu)
        self.beeper = Beeper(self.settings["volume"])
        self.keys = keypad.Keys((board.SW_A, board.SW_B, board.SW_C, board.SW_D), value_when_pressed=False, pull=True)
        self.extra = keypad.Keys((board.SW_VOLUME_UP, board.SW_VOLUME_DOWN, board.SW_LUX_UP, board.SW_LUX_DOWN),
                                 value_when_pressed=False, pull=True)
        self.state = "menu"
        self.menu = 0
        self.held = None        # (key, pressed at ms, repeats so far, change so far)
        self.toast = None       # (text, colour, until ms): a short message over the screen
        self.dirty = True
        self.writable = drive_writable()
        print("interval timer: defaults", self.settings)
        if not self.writable:
            # Edit mode (see the top of this file): A was held at power-on, or there's no timer.toml.
            print("Edit mode: the computer can write CIRCUITPY, so CONFIG changes last until restart.")
            print("For the timer to save them: put timer.toml on the drive and restart without holding A.")
            self.show_toast("USB EDIT", YELLOW, 2500)

    # ---- time and input ----
    @staticmethod
    def now():
        return time.monotonic_ns() // 1_000_000

    def poll_keys(self, now):
        ev = self.keys.events.get()
        while ev:
            key = "LUDR"[ev.key_number]
            if ev.pressed:
                if key in "UD":
                    self.held = [key, now, 0, 0]
                else:
                    self.on_key(key)
            elif key in "UD" and self.held and self.held[0] == key:
                if self.held[2] == 0:   # released before it repeated: a tap
                    self.on_step(key, "tap", 0)
                self.held = None
            ev = self.keys.events.get()
        if self.held:
            key, since, repeats, change = self.held
            if now - since >= LONG_MS + repeats * REPEAT_MS:
                self.held[2] += 1
                self.held[3] = self.on_step(key, "hold", change) or change
        ev = self.extra.events.get()
        while ev:
            if ev.pressed:
                self.on_extra(ev.key_number)
            ev = self.extra.events.get()

    def on_extra(self, n):
        s = self.settings
        if n in (0, 1):
            s["volume"] = max(0, min(100, s["volume"] + (10 if n == 0 else -10)))
            self.beeper.volume = s["volume"]
            self.beeper.short()
            self.show_toast("VOL %d" % s["volume"])
        else:
            s["brightness"] = max(10, min(100, s["brightness"] + (10 if n == 2 else -10)))
            self.gu.brightness = s["brightness"] / 100
            self.screen.show(force=True)
            self.show_toast("LIGHT %d" % s["brightness"])

    def show_toast(self, text, colour=WHITE, ms=900):
        self.toast = (text, colour, self.now() + ms)
        self.dirty = True

    # ---- changing a value with B/C ----
    def step_value(self, key, value, kind, lo, hi, how, change):
        """The new value, and the total change of this hold (for the 10 s -> 1 min switch)."""
        sign = 1 if key == "U" else -1
        if kind == "time":
            if how == "tap":
                step = 1
            else:
                step = 60 if abs(change) >= 60 else 10   # 10 s steps until a whole minute has gone by
        else:
            step = 10 if (how == "hold" and hi >= 100) else 1   # volume and brightness hold by 10s
        new = max(lo, min(hi, value + sign * step))
        return new, change + (new - value)

    def on_step(self, key, how, change):
        if self.state == "menu":
            if how == "tap" or True:
                self.menu = (self.menu + (-1 if key == "U" else 1)) % len(MODES)
                self.dirty = True
            return 0
        if self.state == "setup":
            k = STEPS[self.mode][self.step][0]
            _, lo, hi, kind = DEFAULTS[k]
            self.values[k], change = self.step_value(key, self.values[k], kind, lo, hi, how, change)
            self.dirty = True
            return change
        if self.state == "config":
            if self.editing is None:
                self.cfg = (self.cfg + (-1 if key == "U" else 1)) % len(CONFIG_ITEMS)
                self.dirty = True
                return 0
            k = CONFIG_ITEMS[self.cfg][0]
            _, lo, hi, kind = DEFAULTS[k]
            self.editing, change = self.step_value(key, self.editing, kind, lo, hi, how, change)
            self.dirty = True
            return change
        return 0

    def on_key(self, key):
        st = self.state
        if st == "menu":
            if key == "R":
                self.enter(MODES[self.menu])
        elif st == "setup":
            if key == "R":
                if self.step + 1 < len(STEPS[self.mode]):
                    self.step += 1
                else:
                    self.start()
            elif key == "L":
                if self.step:
                    self.step -= 1
                else:
                    self.state = "menu"
            self.dirty = True
        elif st == "countdown":
            if key == "L":
                self.state, self.step = "setup", 0
                self.beeper.play()
                self.dirty = True
        elif st == "run":
            if key == "R" or key == "L":
                self.pause(True)
        elif st == "paused":
            if key == "R":
                self.pause(False)
            elif key == "L":
                self.state, self.step = "setup", 0
                self.dirty = True
        elif st == "done":
            if key in "LR":
                self.beeper.play()
                self.state, self.step = "setup", 0
                self.dirty = True
        elif st == "config":
            self.config_key(key)

    # ---- the timers ----
    def enter(self, mode):
        self.mode = mode
        if mode == "CONFIG":
            self.state, self.cfg, self.editing = "config", 0, None
        else:
            self.values = dict(self.settings)
            self.state, self.step = "setup", 0
        self.dirty = True

    def start(self):
        self.state = "countdown"
        self.t0 = self.now()
        self.last_second = None
        self.dirty = True

    def pause(self, on):
        if on:
            self.state = "paused"
            self.paused_at = self.now()
        else:
            self.state = "run"
            self.t0 += self.now() - self.paused_at   # the pause doesn't count
        self.dirty = True

    def phase(self, elapsed):
        """What the running timer shows at elapsed seconds: (label 1, label 2, value seconds,
        value colour, label colour, finished, seconds left in this interval, intervals boundary)."""
        v, m = self.values, self.mode
        if m == "AMRAP":
            total = v["amrap"]
            return "AMRAP", None, total - elapsed, WHITE, COLOURS[m], elapsed >= total, total - elapsed, None
        if m == "FOR TIME":
            cap = v["fortime"]
            return "FOR", "TIME", min(elapsed, cap), WHITE, COLOURS[m], elapsed >= cap, cap - elapsed, None
        if m == "EMOM":
            every, rounds = v["emom_every"], v["emom_rounds"]
            total = every * rounds
            if elapsed >= total:
                return "EMOM", "%d/%d" % (rounds, rounds), 0, WHITE, COLOURS[m], True, 0, None
            r = elapsed // every
            return "EMOM", "%d/%d" % (r + 1, rounds), every - elapsed % every, WHITE, COLOURS[m], False, every - elapsed % every, r
        # TABATA: rounds of work then rest, ending after the last work.
        rounds, work, rest = v["tabata_rounds"], v["tabata_work"], v["tabata_rest"]
        t = elapsed
        for r in range(rounds):
            if t < work:
                return "WORK", "%d/%d" % (r + 1, rounds), work - t, GREEN, GREEN, False, work - t, 2 * r
            t -= work
            if r == rounds - 1:
                break
            if t < rest:
                return "REST", "%d/%d" % (r + 1, rounds), rest - t, RED, RED, False, rest - t, 2 * r + 1
            t -= rest
        return "TABATA", "%d/%d" % (rounds, rounds), 0, WHITE, COLOURS[m], True, 0, None

    def tick(self, now):
        if self.state == "countdown":
            left = self.settings["countdown"] - (now - self.t0) // 1000
            if left != self.last_second:
                self.last_second = left
                self.dirty = True
                if left in (3, 2, 1):
                    self.beeper.short()
                elif left <= 0:
                    self.beeper.long()
                    self.state = "run"
                    self.t0 = now
                    self.last_second = None
                    self.boundary = None
        elif self.state == "run":
            elapsed = (now - self.t0) // 1000
            if elapsed != self.last_second:
                self.last_second = elapsed
                self.dirty = True
                ph = self.phase(elapsed)
                finished, left, boundary = ph[5], ph[6], ph[7]
                if finished:
                    self.state = "done"
                    self.final = ph
                    self.beeper.buzzer()
                    print("done:", self.mode, "after", mmss(elapsed))
                elif boundary is not None and boundary != self.boundary:
                    if self.boundary is not None:
                        self.beeper.long()          # a new interval starts
                    self.boundary = boundary
                elif boundary is not None and left in (3, 2, 1):
                    self.beeper.short()             # the last three seconds of an interval

    # ---- CONFIG ----
    def config_key(self, key):
        k = CONFIG_ITEMS[self.cfg][0]
        if self.editing is None:
            if key == "R":
                self.editing = self.settings[k]
            elif key == "L":
                self.state = "menu"
        elif key == "R":
            self.settings[k] = self.editing
            self.editing = None
            if k == "volume":
                self.beeper.volume = self.settings[k]
            if k == "brightness":
                self.gu.brightness = self.settings[k] / 100
                self.screen.show(force=True)
            if save_setting(self.settings, k):
                print("saved", k, "=", self.settings[k])
                self.show_toast("SAVED", GREEN)
            else:
                self.show_toast("NO SAVE" if self.writable else "READ ONLY", RED, 1500)
        elif key == "L":
            self.editing = None      # leave it as it was
        self.dirty = True

    # ---- drawing ----
    def labels(self, line1, line2, colour1, colour2=DIM):
        s = self.screen
        if line1:
            s.text(line1, 0, 0, colour1, SMALL)
        if line2:
            s.text(line2, 0, 6, colour2, SMALL)

    def value(self, text, colour, underline=False):
        s = self.screen
        x = s.w - s.width(text, BIG)
        s.text(text, x, 2, colour)
        if underline:
            for i in range(x, s.w):
                s.pixel(i, 10, colour)

    def draw(self, now):
        s = self.screen
        s.clear()
        st = self.state
        blink = (now // 500) % 2 == 0
        if self.toast and now < self.toast[2]:
            text, colour, _ = self.toast
            s.text(text, (s.w - s.width(text, BIG)) // 2, 2, colour)
        elif st == "menu":
            name = MODES[self.menu]
            s.text(name, (s.w - s.width(name, BIG)) // 2, 1, COLOURS[name])
            x0 = (s.w - (len(MODES) * 4 - 1)) // 2       # where we are in the menu: a dot each
            for i in range(len(MODES)):
                c = WHITE if i == self.menu else DIM
                s.pixel(x0 + i * 4, 10, c)
                s.pixel(x0 + i * 4 + 1, 10, c)
        elif st == "setup":
            k, l1, l2 = STEPS[self.mode][self.step]
            if k == "emom_rounds":
                l2 = mmss(self.values["emom_every"] * self.values[k])   # the total time
            self.labels(l1, l2, COLOURS[self.mode], DIM)
            self.value(shown_value(self.values[k], DEFAULTS[k][3]), WHITE, underline=True)
        elif st == "countdown":
            left = max(0, self.settings["countdown"] - (now - self.t0) // 1000)
            self.labels("GET", "READY", YELLOW, YELLOW)
            self.value(str(left), YELLOW)
        elif st in ("run", "paused"):
            if st == "run":
                elapsed = (now - self.t0) // 1000
            else:
                elapsed = (self.paused_at - self.t0) // 1000
            l1, l2, secs, vcol, lcol, _, _, _ = self.phase(elapsed)
            if st == "run" and elapsed < 1:
                s.text("GO!", (s.w - s.width("GO!", BIG)) // 2, 2, GREEN)
            else:
                if st == "paused":
                    l1, lcol = ("PAUSE" if blink else ""), YELLOW
                self.labels(l1, l2, lcol)
                self.value(mmss(secs), vcol)
        elif st == "done":
            l1, l2, secs = self.final[0], self.final[1], self.final[2]
            self.labels("DONE", l2 or self.mode.split()[0], RED, DIM)
            self.value(mmss(secs), RED)
        elif st == "config":
            k, l1, l2 = CONFIG_ITEMS[self.cfg]
            editing = self.editing is not None
            value = self.editing if editing else self.settings[k]
            self.labels(l1, l2 or "%d/%d" % (self.cfg + 1, len(CONFIG_ITEMS)), WHITE if not editing else YELLOW)
            self.value(shown_value(value, DEFAULTS[k][3]), YELLOW if editing else WHITE, underline=editing)
        s.show()

    def run(self):
        while True:
            now = self.now()
            self.poll_keys(now)
            self.tick(now)
            self.beeper.update(now)
            if self.toast and now >= self.toast[2]:
                self.toast = None
                self.dirty = True
            if self.state == "paused" or (self.state == "run" and self.last_second is None):
                self.dirty = True      # blinking, and the first frame after the countdown
            if self.dirty:
                self.dirty = False
                self.draw(now)
            time.sleep(0.01)


App().run()
