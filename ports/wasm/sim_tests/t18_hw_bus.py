# The hardware bus: whole I2C transactions, SPI routed by chip select, and
# device models driving MCU inputs (devices in t18_hw_bus.devices.mjs).
import board, busio, digitalio

i2c = busio.I2C(board.SCL, board.SDA)
while not i2c.try_lock():
    pass
print("scan", [hex(a) for a in i2c.scan()])
i2c.writeto(0x42, bytes([0x10, 1, 2, 3]))
buf = bytearray(3)
i2c.writeto_then_readfrom(0x42, bytes([0x10 | 0x80]), buf)   # bit 7: auto-increment
print("auto-inc", list(buf))
i2c.writeto_then_readfrom(0x42, bytes([0x10]), buf)
print("no-inc", list(buf))
try:
    i2c.writeto(0x50, b"\x00")
except OSError as e:
    print("missing", e.errno)
i2c.unlock()

spi = busio.SPI(board.SCK, MOSI=board.MOSI, MISO=board.MISO)
cs = digitalio.DigitalInOut(board.D5)
cs.switch_to_output(True)
while not spi.try_lock():
    pass
out = bytearray(3)
cs.value = False
spi.write_readinto(bytes([1, 2, 3]), out)
cs.value = True
print("spi", list(out))
one = bytearray(1)
spi.write_readinto(bytes([9]), one)          # nothing selected: MISO floats high
print("unselected", list(one))
spi.unlock()

a = digitalio.DigitalInOut(board.D6)
a.switch_to_output(False)
b = digitalio.DigitalInOut(board.D7)
b.switch_to_input()
a.value = True
print("mirror", b.value)
a.value = False
print("mirror", b.value)
