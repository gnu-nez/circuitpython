# keypad.Keys on the four buttons, as in Adafruit's MagTag examples.
import time, board, keypad
keys = keypad.Keys((board.BUTTON_A, board.BUTTON_B, board.BUTTON_C, board.BUTTON_D),
                   value_when_pressed=False, pull=True)
t0 = time.monotonic()
events = []
while time.monotonic() - t0 < 1.2:
    e = keys.events.get()
    if e:
        events.append(("ABCD"[e.key_number], "pressed" if e.pressed else "released"))
    time.sleep(0.01)
print(events)
