# The ESP32 coprocessor with the network off (the default): it answers (its
# firmware version, its MAC), finds no network to join, and the program goes on.
import board, busio
from digitalio import DigitalInOut
from adafruit_esp32spi import adafruit_esp32spi
esp32_cs = DigitalInOut(board.ESP_CS)
esp32_ready = DigitalInOut(board.ESP_BUSY)
esp32_reset = DigitalInOut(board.ESP_RESET)
spi = busio.SPI(board.SCK, board.MOSI, board.MISO)
esp = adafruit_esp32spi.ESP_SPIcontrol(spi, esp32_cs, esp32_ready, esp32_reset)
print("status", esp.status, "firmware", esp.firmware_version)
print("MAC", ":".join("%02X" % b for b in esp.MAC_address))
try:
    esp.connect_AP("my-network", "secret")
except ConnectionError as e:
    print("connect:", e)
print("connected", esp.is_connected)
