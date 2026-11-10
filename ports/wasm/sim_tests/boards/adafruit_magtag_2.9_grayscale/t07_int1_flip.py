# The dishwasher guide's accelerometer setup (wake_on_flip/code.py, ST DT0008
# 4D orientation detection), with INT1 polled instead of deep sleep.
# The board is turned over 0.5 s after "INT1 before:" (the test's schedule waits
# for it); INT1 must rise promptly after that, not at the 3 s limit (how promptly
# depends on the frames, so a busy machine makes it a little later).
import time, board, digitalio, adafruit_lis3dh
i2c = board.I2C()
lis = adafruit_lis3dh.LIS3DH_I2C(i2c, address=0x19)
lis._write_register_byte(0x20, 0x3F)  # low power mode with ODR = 25Hz
lis._write_register_byte(0x22, 0x40)  # AOI1 interrupt generation is routed to INT1 pin
lis._write_register_byte(0x23, 0x80)  # FS = +-2g low power mode with BDU bit enabled
lis._write_register_byte(0x24, 0x0C)  # INT1 latched, D4D_INT1 enabled
lis._write_register_byte(0x32, 0x20)  # Threshold = 500 mg
lis._write_register_byte(0x33, 0x01)  # Duration = 0.04 s
_ = lis._read_register_byte(0x31)     # read to clear
_, y, _ = lis.acceleration
print("right side up:", y > 0)
lis._write_register_byte(0x30, 0b01000100)   # 6D movement towards Y low (turned over)
int1 = digitalio.DigitalInOut(board.ACCELEROMETER_INTERRUPT)
int1.switch_to_input()
print("INT1 before:", int1.value)
t0 = time.monotonic()
while not int1.value and time.monotonic() - t0 < 3:
    time.sleep(0.01)
dt = time.monotonic() - t0
print("INT1 after the flip:", int1.value, "promptly:", 0.45 <= dt <= 1.0)
print("INT1_SRC: 0x%02x" % lis._read_register_byte(0x31))
print("INT1 after reading INT1_SRC:", int1.value)
