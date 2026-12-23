# The LED on the CYW43439 (board.LED, CYW0) blinks with digitalio, as on the board.
import board, digitalio, time
led = digitalio.DigitalInOut(board.LED)
led.direction = digitalio.Direction.OUTPUT
for _ in range(3):
    led.value = True
    time.sleep(0.05)
    led.value = False
    time.sleep(0.05)
led.value = True
print("blinked, now", led.value)
