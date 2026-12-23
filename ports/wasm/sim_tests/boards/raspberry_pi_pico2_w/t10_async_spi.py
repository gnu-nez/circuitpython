# async_spi (new in CircuitPython 11 on the RP2040 and RP2350): transfers awaited, holding the bus's lock, on the
# RP2's SPI pins (SCK on GPIO 2 mod 4).  The coroutine is run by hand (the board has no asyncio library here).
# Nothing is selected, so a read is MISO with its pull-up: 0xFF.
import board, async_spi
try:
    async_spi.SPI(board.GP3, MOSI=board.GP4)
except ValueError as e:
    print("GP3 as SCK:", e)
spi = async_spi.SPI(board.GP18, MOSI=board.GP19, MISO=board.GP16)


async def task():
    async with spi.lock:
        spi.configure(baudrate=8_000_000)
        await spi.write(b"\x01\x02")
        buf = bytearray(3)
        await spi.readinto(buf)
        both = bytearray(2)
        await spi.write_readinto(b"\x05\x06", both)
        return buf.hex() + " " + both.hex()


def run(coro):
    try:
        while True:
            coro.send(None)
    except StopIteration as e:
        return e.value


print("read", run(task()), "at", spi.frequency)
try:
    spi.configure(baudrate=1000)
except RuntimeError as e:
    print("configure without the lock:", e)
spi.deinit()
try:
    spi.frequency
except ValueError as e:
    print("after deinit:", e)
