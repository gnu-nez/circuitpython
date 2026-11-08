# RFM69 ping between Feather RP2040 RFM69s: press BOOT (or the page's button)
# to send a ping; every packet received flashes the NeoPixel and is printed
# with its signal strength.  Open the page in two tabs and turn on "share the
# radio with this page's other tabs" to try it with two boards.
import time
import board
import digitalio
import keypad
import neopixel
import adafruit_rfm69

pixel = neopixel.NeoPixel(board.NEOPIXEL, 1, brightness=0.3)
button = keypad.Keys((board.BUTTON,), value_when_pressed=False)
rfm = adafruit_rfm69.RFM69(board.SPI(), digitalio.DigitalInOut(board.RFM_CS),
                           digitalio.DigitalInOut(board.RFM_RST), 915.0)
count = 0
print("Press BOOT to send a ping")
while True:
    event = button.events.get()
    if event and event.pressed:
        count += 1
        rfm.send(bytes("ping %d" % count, "utf-8"))
        print("sent ping", count)
    packet = rfm.receive(timeout=0.2)
    if packet is not None:
        print("received", str(packet, "utf-8"), "RSSI", rfm.last_rssi)
        pixel.fill((0, 80, 255))
        time.sleep(0.2)
        pixel.fill(0)
