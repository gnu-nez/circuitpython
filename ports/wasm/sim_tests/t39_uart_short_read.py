# busio.UART.read(n) with fewer than n bytes waiting returns the bytes there are, as on a
# board (once its timeout is up), and None only when there are none.  Review finding R29: it
# returned None and threw the bytes away.  TX is wired to RX (t39_uart_short_read.devices.mjs).
import board, busio

u = busio.UART(board.TX, board.RX, baudrate=9600, timeout=0)
u.write(b"ab")
print("waiting", u.in_waiting)
print("read(4)", u.read(4), "then waiting", u.in_waiting)
u.write(b"cdefgh")
buf = bytearray(4)
print("readinto(4)", u.readinto(buf), bytes(buf))
print("read(4)", u.read(4))
print("read(4), nothing there", u.read(4))
u.write(b"line one\nline")
print("readline", u.readline(), u.readline(), u.readline())
u.deinit()
