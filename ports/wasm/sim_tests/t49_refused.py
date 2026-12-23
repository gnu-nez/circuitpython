# What a board refuses, refused here too (review finding R45), with CircuitPython's own errors: the
# same pin twice in a bus (ports/raspberrypi and the others: "Invalid pins"), a PWM frequency of 0
# ("Invalid frequency", at construction and when set), a UART's write() with no TX pin and its
# read() with no RX pin ("No tx pin", "No rx pin").  After each refusal the pins are free again.
import board
import busio
import pwmio


def attempt(what, make):
    try:
        thing = make()
    except ValueError as e:
        print(what + ":", e)
    else:
        print(what + ": accepted")
        thing.deinit()


attempt("I2C, SCL and SDA the same pin", lambda: busio.I2C(board.D6, board.D6))
attempt("SPI, MOSI and MISO the same pin", lambda: busio.SPI(board.D8, MOSI=board.D9, MISO=board.D9))
attempt("SPI, clock and MOSI the same pin", lambda: busio.SPI(board.D8, MOSI=board.D8))
attempt("SPI, clock and MISO the same pin", lambda: busio.SPI(board.D8, MISO=board.D8))
attempt("UART, TX and RX the same pin", lambda: busio.UART(board.D6, board.D6))
attempt("PWM at 0 Hz", lambda: pwmio.PWMOut(board.D6, frequency=0))

pwm = pwmio.PWMOut(board.D6, frequency=500, variable_frequency=True)
try:
    pwm.frequency = 0
except ValueError as e:
    print("PWM set to 0 Hz:", e)
print("PWM frequency still", pwm.frequency)
pwm.deinit()

uart = busio.UART(rx=board.D7)
try:
    print("UART write with no TX: accepted,", uart.write(b"hello"))
except ValueError as e:
    print("UART write with no TX:", e)
uart.deinit()

uart = busio.UART(tx=board.D7)
try:
    print("UART read with no RX: accepted,", uart.read(1))
except ValueError as e:
    print("UART read with no RX:", e)
uart.deinit()

# The pins weren't left claimed by the refused constructors.
i2c = busio.I2C(board.D6, board.D7)
spi = busio.SPI(board.D8, MOSI=board.D9, MISO=board.D10)
print("D6 to D10 free after the refusals")
i2c.deinit()
spi.deinit()
