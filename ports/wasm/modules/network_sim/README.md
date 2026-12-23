# Network modules (simulated)

`wifi`, `socketpool`, `ssl` and `ipaddress` for simulated boards whose chip has Wi-Fi (the MagTag's ESP32-S2), frozen into those boards only. They keep CircuitPython's API, names and errors, and reach the network through `_simnet` (`port/simnet.c`) and the JS network bridge (`js/net/bridge.mjs`).

There are three situations:
- **Network off** (the default). The radio finds no networks: `wifi.radio.connect()` raises `ConnectionError: No network with that ssid`, and nothing goes out. Code that doesn't go online runs normally.
- **Network on.** `wifi.radio.connect()` joins a simulated access point named after the SSID it's given, with a made-up address (192.168.4.2). Lookups, TCP, TLS and UDP go through the bridge: `adafruit_requests`, MiniMQTT, NTP and ConnectionManager run unmodified, with real data.
- **Network on, but the bridge can't reach anything** (no backend, or the relay isn't running). Wi-Fi connects, but lookups and connections fail as if the internet were down (`gaierror -2`, `EHOSTUNREACH`). Programs keep running.

Blocking calls wait by polling the bridge with `time.sleep()`, which pauses the VM so the bridge can work. They honor `settimeout()`: `None` waits, `0` doesn't, and a number of seconds then raises `OSError(ETIMEDOUT)`.

Every lookup and connection is logged by the bridge (`[net] ...` in the console).

The bridge's backends (`js/net/`):
- **Node** (`bridge.mjs`, `nodeBackend`): real DNS, TCP, TLS and UDP. MCP and the tests use it.
- **The local relay** (`relay-client.mjs` with `tools/netrelay.mjs`): the same, for a browser page, over a WebSocket to 127.0.0.1 with a token.
- **fetch()** (`fetch-http.mjs`): a browser page without the relay. HTTP(S) only, where the site's CORS rules allow it.
- **Offline.**

On the page, the Network card turns it on (off by default), chooses fetch or the relay, and holds the allow and deny lists.

## Raw sockets (not simulated)

Real boards have raw sockets (`SOCK_RAW`, for example ICMP to ping a host): the ESP32-S2's socketpool has had them
all along, and CircuitPython 11 adds them on the RP2 boards with Wi-Fi (`MICROPY_PY_LWIP_SOCK_RAW`, which the
fidelity gate lists as a known gap for them).  The simulator doesn't: `pool.socket(pool.AF_INET, pool.SOCK_RAW,
pool.IPPROTO_ICMP)` raises `NotImplementedError`, rather than behaving as a TCP socket.

Adding them would take about a day.  The bridge can't send raw packets itself (a browser can't at all, and Node only
with administrator rights), so it would answer ICMP echo requests itself, with a made-up round-trip time, for hosts
it can resolve, and refuse other protocols.  The socket here would send the ICMP message and hand back the reply
with its IPv4 header in front, as lwIP's raw sockets do; and it would need tests in Node and on the page.  Even
then a ping would show the bridge's answer, not the real network's.

## The radio's identity, per port

`wifi.radio`'s MAC and default hostname follow the board's port (they were the MagTag's for every board until 415):

- the MagTag (ESP32-S2): an Espressif-style MAC (made up) and the ESP port's default hostname,
  `cpy-` + the end of the board ID (trimmed to fit 32 characters, a leading `_` skipped) + `-` + the whole MAC in hex:
  `cpy-2.9_grayscale-7cdfa1005e01` (ports/espressif/common-hal/wifi/__init__.c);
- the Pico 2 W and the Unicorns (RP2350/RP2040 with CYW43): a Raspberry Pi-style MAC (made up) and the CYW43
  driver's default hostname, `PYBD` (lib/cyw43-driver/src/cyw43_lwip.c, CYW43_HOST_NAME; CircuitPython's RP2 port
  doesn't set one).  Setting `wifi.radio.hostname` is recorded: the RP2's mdns uses only a hostname a program set.

## mdns

`mdns.py` is CircuitPython's `mdns` on the simulated LAN: a registry in js/net/bridge.mjs (through `_simnet.mdns`),
shared by the simulated boards in one JavaScript session, so they find each other; a board's own services aren't in
its own answers; with the network off, `find` finds nothing.  It follows each board's port (ports/espressif and
ports/raspberrypi common-hal/mdns/Server.c) and CircuitPython's binding (shared-bindings/mdns) for its arguments
(all keyword-only for `find` and `advertise_service`) and messages:

- `Server(network_interface)`: "mDNS only works with built-in WiFi" unless it's `wifi.radio`; "mDNS already
  initialized" while another is live; no connection needed;
- hostname: the RP2's, a hostname a program set on the radio, else `cpy-` and the MAC's last three bytes; the ESP's,
  the radio's (the interface's); the instance name is the hostname until one is set;
- `advertise_service(..., txt_records=...)`: the binding's check ("Failed to add service TXT record; non-string or
  bytes found in txt_records"); the ESP port rejects any TXT records (`NotImplementedError: txt_records`);
- `find(service_type=, protocol=, timeout=1)` listens for the whole timeout, as a board does.
