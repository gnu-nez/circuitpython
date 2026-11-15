# A PWM output a program leaves running stops when the program ends, as on a board (its pins
# are reset).  Review finding R30: the pin was released but the device on it was never told, so
# a buzzer went on sounding.  The device (t41_pwm_stops.devices.mjs) lists what it was told.
import board
import pwmio

buzzer = pwmio.PWMOut(board.D5, frequency=440, duty_cycle=32768)
print("left on")
