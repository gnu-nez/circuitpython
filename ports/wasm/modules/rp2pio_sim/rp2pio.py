# SPDX-License-Identifier: MIT
"""rp2pio for the simulator: StateMachine.

The PIO hardware isn't emulated instruction by instruction.  A state machine
hands its program, its pin set-up and what's written to it to the host
(_simpio, js/devices/pio.mjs), where the board's model of whatever the pins
drive (the Galactic Unicorn's LED matrix) reads it.  A looping background
write is read straight from the buffer, as DMA would, so changing the buffer
changes what's shown.  The pins are claimed (and set to their initial
states) as rp2pio does.  Same names and arguments as the C module.
"""

import json
import digitalio
import microcontroller
import _simpio

_next_id = [0]


def _gpio(pin):
    if pin is None:
        return None
    for name in dir(microcontroller.pin):
        if getattr(microcontroller.pin, name) is pin and name.startswith("GPIO"):
            return int(name[4:])
    raise ValueError("Invalid pin")


def _pins_from(gpio):
    for name in dir(microcontroller.pin):
        if name == "GPIO%d" % gpio:
            return getattr(microcontroller.pin, name)
    raise ValueError("Pin count too large")


def _check_programs(programs, *, wait_gpio_pins, pins, jmp_pin, first_in_pin, in_pin_count, first_out_pin,
                    out_pin_count, first_set_pin, auto_pull, auto_push):
    """What CircuitPython's rp2pio checks before it starts a state machine
    (ports/raspberrypi/common-hal/rp2pio/StateMachine.c: consider_instruction and
    what follows it), with its messages: a program a real board refuses is refused
    here too.  (Pimoroni's Unicorn program, "out pins, 8" on 4 row pins, passed the
    simulator and was refused by a real Galactic Unicorn.)"""
    has_in, has_out, has_set = first_in_pin is not None, first_out_pin is not None, first_set_pin is not None
    used = set(pins) | set(wait_gpio_pins)
    offset = 16 if any(p >= 32 for p in used) else 0
    in_loaded = out_loaded = in_used = out_used = False
    for what, program in programs:
        if program is None:
            continue
        for i, word in enumerate(program):
            kind = word & 0xE000
            if kind == 0x8000:                                   # push / pull
                if (word & 0xE080) == 0x8000:
                    in_loaded = True
                else:
                    out_loaded = True
            if kind == 0x0000 and (word & 0x00E0) >> 5 == 6 and jmp_pin is None:
                raise ValueError("Missing jmp_pin. %s[%u] jumps on pin" % (what, i))
            if kind == 0x2000:                                   # wait
                source, index = (word & 0x0060) >> 5, word & 0x001F
                if source == 0 and index + offset not in used:
                    raise ValueError("%s[%u] uses extra pin" % (what, i))
                if source == 1:
                    if not has_in:
                        raise ValueError("Missing first_in_pin. %s[%u] waits based on pin" % (what, i))
                    if index >= in_pin_count:
                        raise ValueError("%s[%u] waits on input outside of count" % (what, i))
            if kind == 0x4000:                                   # in
                source, count = (word & 0x00E0) >> 5, word & 0x001F
                if source == 0:
                    if not has_in:
                        raise ValueError("Missing first_in_pin. %s[%u] shifts in from pin(s)" % (what, i))
                    if count > in_pin_count:
                        raise ValueError("%s[%u] shifts in more bits than pin count" % (what, i))
                if auto_push:
                    in_loaded = True
                in_used = True
            if kind == 0x6000:                                   # out
                count, destination = word & 0x001F, (word & 0x00E0) >> 5
                if destination in (0, 4):
                    if not has_out:
                        raise ValueError("Missing first_out_pin. %s[%u] shifts out to pin(s)" % (what, i))
                    if count > out_pin_count:
                        raise ValueError("%s[%u] shifts out more bits than pin count" % (what, i))
                if auto_pull:
                    out_loaded = True
                out_used = True
            if kind == 0xE000 and (word & 0x00E0) >> 5 in (0, 4) and not has_set:   # set
                raise ValueError("Missing first_set_pin. %s[%u] sets pin(s)" % (what, i))
            if kind == 0xA000:                                   # mov
                source, destination = word & 0x0007, (word & 0x00E0) >> 5
                if destination == 0 and not has_out:
                    raise ValueError("Missing first_out_pin. %s[%u] writes pin(s)" % (what, i))
                if source == 0 and not has_in:
                    raise ValueError("Missing first_in_pin. %s[%u] reads pin(s)" % (what, i))
                if destination == 6:
                    in_loaded = True
                elif destination == 7:
                    out_loaded = True
    if not in_loaded and in_used:
        raise ValueError("Program does IN without loading ISR")
    if not out_loaded and out_used:
        raise ValueError("Program does OUT without loading OSR")


class StateMachine:
    def __init__(self, program, frequency, *, init=None, may_exec=None,
                 first_out_pin=None, out_pin_count=1, initial_out_pin_state=0, initial_out_pin_direction=0xFFFFFFFF,
                 first_in_pin=None, in_pin_count=1, pull_in_pin_up=0, pull_in_pin_down=0,
                 first_set_pin=None, set_pin_count=1, initial_set_pin_state=0, initial_set_pin_direction=0x1F,
                 first_sideset_pin=None, sideset_pin_count=1, sideset_pindirs=False,
                 initial_sideset_pin_state=0, initial_sideset_pin_direction=0x1F, sideset_enable=False,
                 jmp_pin=None, jmp_pin_pull=None, exclusive_pin_use=True,
                 auto_pull=False, pull_threshold=32, out_shift_right=True, wait_for_txstall=True,
                 auto_push=False, push_threshold=32, in_shift_right=True, user_interruptible=True,
                 wrap_target=0, wrap=-1, offset=-1, **kwargs):
        if not 0 < len(program) <= 64:
            raise ValueError("Program size invalid")
        _ranges = [(first, count) for first, count in ((first_out_pin, out_pin_count), (first_in_pin, in_pin_count),
                   (first_set_pin, set_pin_count), (first_sideset_pin, sideset_pin_count), (jmp_pin, 1)) if first is not None]
        _check_programs((("program", program), ("init", init), ("may_exec", may_exec)),
                        wait_gpio_pins=[_gpio(p) for p in kwargs.get("wait_gpio_pins", ()) or ()],
                        pins=[_gpio(first) + i for first, count in _ranges for i in range(count)],
                        jmp_pin=jmp_pin, first_in_pin=first_in_pin, in_pin_count=in_pin_count,
                        first_out_pin=first_out_pin, out_pin_count=out_pin_count, first_set_pin=first_set_pin,
                        auto_pull=auto_pull, auto_push=auto_push)
        self._frequency = min(int(frequency), 125_000_000) if frequency else 125_000_000
        self._id = _next_id[0]
        _next_id[0] += 1
        self._pins = []
        groups = {}
        # Claim the pins and drive them to their initial states, as rp2pio does.
        for key, first, count, state, direction in (
                ("out", first_out_pin, out_pin_count, initial_out_pin_state, initial_out_pin_direction),
                ("set", first_set_pin, set_pin_count, initial_set_pin_state, initial_set_pin_direction),
                ("sideset", first_sideset_pin, sideset_pin_count, initial_sideset_pin_state, initial_sideset_pin_direction),
                ("in", first_in_pin, in_pin_count, 0, 0)):
            if first is None:
                continue
            base = _gpio(first)
            groups[key] = [base, count]
            for i in range(count):
                if any(p[0] == base + i for p in self._pins):
                    continue
                io = digitalio.DigitalInOut(_pins_from(base + i))
                if (direction >> i) & 1 and key != "in":
                    io.switch_to_output(bool((state >> i) & 1))
                self._pins.append((base + i, io))
        config = {"frequency": self._frequency, "pins": groups, "auto_pull": auto_pull, "pull_threshold": pull_threshold,
                  "out_shift_right": out_shift_right, "auto_push": auto_push, "in_shift_right": in_shift_right,
                  "sideset_enable": sideset_enable, "wrap_target": wrap_target, "wrap": wrap,
                  "push_threshold": push_threshold, "jmp_pin": _gpio(jmp_pin) if jmp_pin is not None else None,
                  "initial": {"out": initial_out_pin_state, "set": initial_set_pin_state, "sideset": initial_sideset_pin_state},
                  "program_length": len(program)}
        _simpio.start(self._id, memoryview(program).cast("B") if not isinstance(program, (bytes, bytearray)) else program,
                      json.dumps(config))
        self._looping = None
        self._deinited = False

    def _check(self):
        if self._deinited:
            raise ValueError("Object has been deinitialized and can no longer be used. Create a new object.")

    @property
    def frequency(self):
        return self._frequency

    @frequency.setter
    def frequency(self, value):
        self._frequency = min(int(value), 125_000_000)

    def write(self, buffer, *, start=0, end=None, swap=False):
        self._check()
        # start and end count elements, as rp2pio's do; the buffer keeps its element size.
        view = memoryview(buffer)
        _simpio.write(self._id, view[start:] if end is None else view[start:end])

    def background_write(self, once=None, *, loop=None, loop2=None, swap=False):
        self._check()
        if once is not None:
            _simpio.write(self._id, once)
        if loop is not None:
            self._looping = loop                      # kept alive: the host reads it in place
            _simpio.loop(self._id, loop)

    def stop_background_write(self):
        if self._looping is not None:
            _simpio.stop(self._id)
            self._looping = None

    @property
    def writing(self):
        return self._looping is not None

    @property
    def pending(self):
        return 0

    @property
    def pending_write(self):
        return 0

    @property
    def txstall(self):
        return False

    @property
    def rxstall(self):
        return False

    @property
    def rxfifo(self):
        return None

    @property
    def in_waiting(self):
        return 0

    @property
    def last_write(self):
        return self._looping

    def clear_txstall(self):
        pass

    def clear_rxfifo(self):
        pass

    def run(self, instructions):
        self._check()

    def restart(self):
        self._check()

    def readinto(self, buffer, *, start=0, end=None, swap=False):
        view = memoryview(buffer).cast("B")
        end = len(view) if end is None else end
        for i in range(start, end):
            view[i] = 0

    def write_readinto(self, buffer_out, buffer_in, **kwargs):
        self.write(buffer_out)
        self.readinto(buffer_in)

    def deinit(self):
        if self._deinited:
            return
        self.stop_background_write()
        _simpio.deinit(self._id)
        for _, io in self._pins:
            io.deinit()
        self._pins = []
        self._deinited = True

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.deinit()


def pins_are_sequential(pins):
    numbers = [_gpio(p) for p in pins]
    return all(b == a + 1 for a, b in zip(numbers, numbers[1:]))
