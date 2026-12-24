# Wi-Fi through the Fruit Jam's ESP32-C6: Adafruit's adafruit_esp32spi library talks to its nina-fw, and
# adafruit_requests fetches a quote from Adafruit's quotes API.  On the page, turn on the Network card first: its
# "stand-ins" choice answers offline.  The network's name and password come from settings.toml
# (CIRCUITPY_WIFI_SSID, CIRCUITPY_WIFI_PASSWORD), as in Adafruit's guides; the simulator joins any.
import os
import board
import adafruit_connection_manager
import adafruit_requests
from digitalio import DigitalInOut
from adafruit_esp32spi import adafruit_esp32spi

try:
    import _airlift
except ImportError:
    _airlift = None

if _airlift is not None and _airlift.active():
    # CircuitPython is using the ESP32-C6 itself (web workflow is set up in settings.toml): share it.
    esp = adafruit_esp32spi.ESP_SPIcontrol()
else:
    esp = adafruit_esp32spi.ESP_SPIcontrol(
        board.SPI(), DigitalInOut(board.ESP_CS), DigitalInOut(board.ESP_BUSY), DigitalInOut(board.ESP_RESET)
    )
print("ESP32-C6 firmware", esp.firmware_version)

ssid = os.getenv("CIRCUITPY_WIFI_SSID") or "my-network"
password = os.getenv("CIRCUITPY_WIFI_PASSWORD") or "my-password"
print("Joining", ssid, "...")
try:
    esp.connect_AP(ssid, password)
except ConnectionError as e:
    print("Couldn't join:", e)
    print("(On the page: turn on the Network card, then run this again.)")
    raise SystemExit
print("Joined, IP address", esp.pretty_ip(esp.ip_address))

pool = adafruit_connection_manager.get_radio_socketpool(esp)
ssl_context = adafruit_connection_manager.get_radio_ssl_context(esp)
requests = adafruit_requests.Session(pool, ssl_context)
with requests.get("https://www.adafruit.com/api/quotes.php") as response:
    quote = response.json()[0]
print()
print(quote["text"])
print("  -", quote["author"])
