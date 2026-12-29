# Offline Wi-Fi: the network modules exist and behave as on a MagTag with no
# network in range.
import wifi, socketpool, ssl, ipaddress
print("radio", type(wifi.radio).__name__, wifi.radio.enabled, wifi.radio.connected, wifi.radio.ipv4_address)
print("scan", list(wifi.radio.start_scanning_networks()))
try:
    wifi.radio.connect("my-network", "my-password")
except ConnectionError as e:
    print("connect:", e)
pool = socketpool.SocketPool(wifi.radio)
try:
    pool.getaddrinfo("adafruit.com", 443)
except OSError as e:
    print("getaddrinfo:", type(e).__name__, e.args)
s = pool.socket(pool.AF_INET, pool.SOCK_STREAM)
try:
    ssl.create_default_context().wrap_socket(s, server_hostname="adafruit.com").connect(("1.2.3.4", 443))
except OSError as e:
    print("connect socket:", e.args)
print("ip", ipaddress.ip_address("192.168.1.2"), ipaddress.IPv4Address(0x7F000001))
raw = pool.socket(pool.AF_INET, pool.SOCK_RAW, pool.IPPROTO_ICMP)
try:
    raw.sendto(b"\x08\x00\xf7\xff\x00\x00\x00\x00", ("1.2.3.4", 0))
except OSError as e:
    print("raw:", e.args)
import adafruit_requests, adafruit_connection_manager  # frozen, as on the real board
requests = adafruit_requests.Session(pool, ssl.create_default_context())
try:
    requests.get("https://adafruit.com")
except OSError as e:
    print("requests.get:", type(e).__name__, e.args)
