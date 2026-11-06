# The frozen adafruit_lis3dh driver against the accelerometer model.
import board, adafruit_lis3dh
lis = adafruit_lis3dh.LIS3DH_I2C(board.I2C(), address=0x19)
print("upright", [round(v, 1) for v in lis.acceleration])
lis.range = adafruit_lis3dh.RANGE_8_G
print("8 g range", lis.range == adafruit_lis3dh.RANGE_8_G, [round(v, 1) for v in lis.acceleration])
lis.data_rate = adafruit_lis3dh.DATARATE_100_HZ
print("100 Hz", lis.data_rate == adafruit_lis3dh.DATARATE_100_HZ)
