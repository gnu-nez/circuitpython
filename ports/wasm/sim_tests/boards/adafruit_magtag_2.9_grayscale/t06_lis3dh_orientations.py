# The board is turned over at 0.3 s and turned on its side at 0.6 s.
import time, board, adafruit_lis3dh
lis = adafruit_lis3dh.LIS3DH_I2C(board.I2C(), address=0x19)
print([round(v, 1) for v in lis.acceleration])
time.sleep(0.45)
print([round(v, 1) for v in lis.acceleration])
time.sleep(0.35)
print([round(v, 1) for v in lis.acceleration])
