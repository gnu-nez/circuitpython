# The CPX's identity, its SAMD21 pin names, and the two I2C buses.
import board, microcontroller, os, busio
print(board.board_id, os.uname().machine)
print(board.BUTTON_A, board.NEOPIXEL is microcontroller.pin.PB23, repr(microcontroller.pin.PA02))
i2c = busio.I2C(board.ACCELEROMETER_SCL, board.ACCELEROMETER_SDA)
while not i2c.try_lock():
    pass
print("internal", [hex(a) for a in i2c.scan()])
i2c.unlock(); i2c.deinit()
ext = board.I2C()
while not ext.try_lock():
    pass
print("external", [hex(a) for a in ext.scan()])
ext.unlock()
print(round(9.81, 1))
