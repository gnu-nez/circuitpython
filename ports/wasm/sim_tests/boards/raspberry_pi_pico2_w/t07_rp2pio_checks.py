# rp2pio refuses what CircuitPython's own rp2pio refuses on a board, with its
# messages (ports/raspberrypi/common-hal/rp2pio/StateMachine.c, consider_instruction):
# a real Galactic Unicorn refused Pimoroni's "out pins, 8" on 4 row pins, which
# the simulator had taken.  Each program is assembled by hand (adafruit_pioasm).
import array, board, rp2pio

def attempt(what, program, **kw):
    try:
        sm = rp2pio.StateMachine(array.array("H", program), 1_000_000, **kw)
        sm.deinit()
        print(what, "ok")
    except ValueError as e:
        print(what, "ValueError", e)

pull = dict(auto_pull=True, pull_threshold=32)
attempt("out pins 8 on 4 pins", (0x6008,), first_out_pin=board.GP2, out_pin_count=4, **pull)
attempt("out pins 4 on 4 pins", (0x6004,), first_out_pin=board.GP2, out_pin_count=4, **pull)
attempt("out pins, no out pin", (0x6001,), **pull)
attempt("out without pull", (0x6001,), first_out_pin=board.GP2)
attempt("pull then out", (0x80A0, 0x6001), first_out_pin=board.GP2)
attempt("in pins 2 on 1 pin", (0x4002, 0x8020), first_in_pin=board.GP3)
attempt("jmp pin, no jmp_pin", (0x00C0,))
attempt("set pins, no set pin", (0xE001,))
attempt("mov pins, no out pin", (0xA001,))
attempt("wait on a pin not ours", (0x2004,))
