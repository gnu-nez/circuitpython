# What a run leaves behind is reset before the next one, as on a board: a UART left open (the
# port has 8; review finding R30: the ninth run found "All UART ports in use"), and the lock
# on board.I2C() (the next run's try_lock() never succeeded).  Nine runs, by supervisor.reload().
import os
import board
import busio
import supervisor

try:
    with open("/runs") as f:
        runs = int(f.read())
except OSError:
    runs = 0


def default_i2c():
    try:
        return board.I2C()
    except (AttributeError, RuntimeError, NotImplementedError):
        return busio.I2C(board.SCL, board.SDA)     # a build without the board's default buses


if runs < 9:
    uart = busio.UART(board.TX, board.RX)          # left open
    i2c = default_i2c()
    locked = i2c.try_lock()                          # left locked
    if runs == 0:
        print("first run: UART open, I2C locked", locked)
    with open("/runs", "w") as f:
        f.write(str(runs + 1))
    supervisor.reload()
os.remove("/runs")
print("after", runs, "reloads: I2C lock", default_i2c().try_lock())
uart = busio.UART(board.TX, board.RX)
print("and a UART opens")
