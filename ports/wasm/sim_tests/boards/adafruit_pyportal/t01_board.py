# The PyPortal's identity, SAMD51 pins, its display, and the ADT7410.
import board, microcontroller, os, sys
print(board.board_id, sys.platform, os.uname().machine)
print(board.LCD_DATA0 is microcontroller.pin.PA16, repr(microcontroller.pin.PB31))
print(type(board.DISPLAY).__name__, board.DISPLAY.width, board.DISPLAY.height)
i2c = board.I2C()
while not i2c.try_lock():
    pass
print("i2c", [hex(a) for a in i2c.scan()])
i2c.unlock()
