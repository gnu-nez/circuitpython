# The touchscreen, measured the way adafruit_touchscreen does (the PyPortal's
# calibration, 320x240): untouched, then touched at (240, 60) from 0.3 s.
import time, board, digitalio, analogio
def point():
    with digitalio.DigitalInOut(board.TOUCH_XR) as xp:
        xp.switch_to_output(False)
        with digitalio.DigitalInOut(board.TOUCH_YD) as ym:
            ym.switch_to_output(True)
            with analogio.AnalogIn(board.TOUCH_XL) as xm:
                z1 = xm.value
            with analogio.AnalogIn(board.TOUCH_YU) as yp:
                z2 = yp.value
    z = 65535 - (z2 - z1)
    if z < 10000:
        return None
    with digitalio.DigitalInOut(board.TOUCH_YU) as yp, digitalio.DigitalInOut(board.TOUCH_YD) as ym:
        with analogio.AnalogIn(board.TOUCH_XR) as xp:
            yp.switch_to_output(True); ym.switch_to_output(False)
            x = xp.value
    with digitalio.DigitalInOut(board.TOUCH_XR) as xp, digitalio.DigitalInOut(board.TOUCH_XL) as xm:
        with analogio.AnalogIn(board.TOUCH_YU) as yp:
            xp.switch_to_output(True); xm.switch_to_output(False)
            y = yp.value
    return (round((x - 5200) / (59000 - 5200) * 319), round((y - 5800) / (57000 - 5800) * 239))
print("before", point())
time.sleep(0.5)
print("touched", point())
