# Network modules (simulated)

`wifi`, `socketpool`, `ssl`, `ipaddress` and `mdns` for the simulated boards whose chip has Wi-Fi (the MagTag's ESP32-S2; the Pico 2 W's and the Unicorns' CYW43), frozen into those boards only. They keep CircuitPython's names, arguments, values and messages, each port's where the ports differ (below, "How close to a board"), and reach the network through `_simnet` (`port/simnet.c`) and the JS network bridge (`js/net/bridge.mjs`).

There are three situations:
- **Network off** (the default). The radio finds no networks: `wifi.radio.connect()` raises `ConnectionError: No network with that ssid`, and nothing goes out. Code that doesn't go online runs normally.
- **Network on.** `wifi.radio.connect()` joins a simulated access point named after the SSID it's given, with a made-up address (192.168.4.2). Lookups, TCP, TLS and UDP go through the bridge: `adafruit_requests`, MiniMQTT, NTP and ConnectionManager run unmodified, with real data.
- **Network on, but the bridge can't reach anything** (no backend, or the relay isn't running). Wi-Fi connects, but lookups and connections fail as if the internet were down (`gaierror -2`, `EHOSTUNREACH`). Programs keep running.

Blocking calls wait by polling the bridge with `time.sleep()`, which pauses the VM so the bridge can work. They honor `settimeout()`: `None` waits, `0` doesn't, and a number of seconds then raises `OSError(ETIMEDOUT)`.

Every lookup and connection is logged by the bridge (`[net] ...` in the console).

A program's server (`bind`, `listen`, `accept`) takes connections from the host's visitors (the bridge's
`visit(port)`: the page, MCP, a test), as from browsers on the board's network.

The bridge's backends (`js/net/`):
- **Node** (`bridge.mjs`, `nodeBackend`): real DNS, TCP, TLS and UDP. MCP and the tests use it.
- **The local relay** (`relay-client.mjs` with `tools/netrelay.mjs`): the same, for a browser page, over a WebSocket to 127.0.0.1 with a token.
- **fetch()** (`fetch-http.mjs`): a browser page without the relay. HTTP(S) only, where the site's CORS rules allow it. It answers lookups at once with `0.0.0.0` (fetch looks the name up itself when it connects).
- **Stand-ins** (`standins.mjs`): the Learning Guides' web services answered offline, at once.
- **Offline.**

On the page, the Network card turns it on (off by default), chooses fetch, the stand-ins or the relay, and holds the allow and deny lists.

## An ESP32 co-processor (AirLift; the Fruit Jam's ESP32-C6)

Boards whose Wi-Fi is an ESP32 running Adafruit's nina-fw (the PyPortal's ESP32, the Fruit Jam's ESP32-C6) don't use
these modules: their ESP32 is a device on the board's SPI bus (`js/devices/esp32spi.mjs`), spoken to with nina-fw's
commands by `adafruit_esp32spi` (given its pins, in Python), or by CircuitPython's own `_airlift` transport (in C:
`_airlift.init()`, then `ESP_SPIcontrol()` with no pins).  The ESP32 reaches the network through the same bridge.

A server works as nina-fw's does: `START_SERVER_TCP` listens on the bridge (refused, as "Could not start server",
offline or on a port already listened on), and on the server's socket `AVAIL_DATA_TCP` accepts a waiting visitor (the
host's `visit(port)`) onto the lowest free socket, whose number is its answer (255 while none waits);
`GET_REMOTE_DATA` gives the visitor's address.  So `adafruit_httpserver` over `adafruit_esp32spi`'s socketpool serves
pages on the PyPortal and the Fruit Jam.  A reset of the ESP32 drops its servers and sockets.

A lookup (`REQ_HOST_BY_NAME`) is done before the ESP32 answers, as nina-fw does: BUSY stays high meanwhile, and the
answer says whether it worked (`ConnectionError: Failed to request hostname` when it didn't).  Answers are kept for
a minute for the same name, as the ESP32's DNS table keeps them.

**On a host without JSPI** (Node 22, older browsers; see the main README) the board can't let the bridge work while C code
waits, and `_airlift`'s transport waits for BUSY in C.  So when the bridge's answer needs the host (Node's lookups,
the relay's), the ESP32 answers after 0.3 s with a stand-in address (`10.73.x.y`, logged in the console), whose
connections go by name: the bridge looks the name up when it connects, so an `adafruit_requests` GET works, and a
name that doesn't exist fails at its connection rather than at its lookup.  The real answer, once it has come, is
used for the same name next time.  Without this, the transport waited out its 10 s timeout (`TimeoutError`).
`adafruit_esp32spi` given its pins waits in Python, which can pause, and gets the real answer everywhere; the fetch
and stand-in backends answer at once, so they never need a stand-in address.

## The web workflow

Every board whose real firmware has the web workflow runs CircuitPython's own (`supervisor/shared/web_workflow`): the
file browser, the serial page (a websocket), the display page (VNC over a websocket) and the file API, over HTTP on
port 80.  It starts as on the board, given `CIRCUITPY_WIFI_SSID`, `CIRCUITPY_WIFI_PASSWORD` and
`CIRCUITPY_WEB_API_PASSWORD` in `settings.toml` and the network on, and the status bar shows the board's address.
Without the settings the bar says `Wi-Fi: off` (a Galactic Unicorn's six characters: `Wi-F..`, as on the board).

- **The AirLift boards** (CircuitPython 11.0.1's PyPortal and Fruit Jam: `CIRCUITPY_WEB_WORKFLOW = 1`,
  `CIRCUITPY_MDNS = 0`): over `_airlift` and the simulated ESP32, which joins the simulated access point
  (`192.168.4.3`).  With the network off the bar says `Wi-Fi: No IP`.  No mDNS, so it's reached by address, as the
  real ones are.
- **The Wi-Fi boards** (the MagTag, the Pico 2 W, the Unicorns; `CIRCUITPY_MDNS = 1` too): over the radio
  (`port/wifi_sim.c`, which the `wifi` stand-in shares), with the workflow's own sockets and mDNS server on the
  network bridge (`port/socketpool_sim.c`, `port/mdns_sim.c`: the sockets and the mdns server programs make are the
  stand-ins').  The board joins at power-on (`192.168.4.2`), advertises `_circuitpython._tcp` on the simulated LAN
  under its mDNS hostname (the port's rule: `cpy-` and the MAC's end on the RP2, the network hostname on the ESP), and
  `/cp/devices.json` lists the other simulated boards that do.  With the network off the radio can't join and is
  turned off again: `Wi-Fi: off`.

A file written through it (the file browser, the code editor, the file API) auto-reloads, as on the board: a running
program stops ("Code stopped by auto-reload. Reloading soon.") and runs again 750 ms after the last write, an idle
board runs its program again, and the REPL holds it off.  Keys typed on the serial page reach the board as on its USB
serial: Ctrl-C stops the program, a key at "Press any key" enters the REPL, Ctrl-D reloads.

Where a browser reaches it:
- **MCP and the tests:** the bridge's `visit(80)` (`sim_tests/net/visitor.mjs` speaks HTTP and websockets over it).
- **A real browser, from Node:** `sim.forward({ hostPort })` (`js/net/forward.mjs`) opens a port on this computer
  (127.0.0.1 only) whose connections go to the board: `http://127.0.0.1:<port>/` shows the board's own pages.  The MCP
  server does it for each online board when started with `--forward=PORT` (or `CPWASM_FORWARD`); `launch` says where.
- **A real browser, from the page:** the local relay with `--forward=PORT` (`node tools/netrelay.mjs --forward=8080`):
  connections to `http://127.0.0.1:8080/` go to the page that connected to the relay last, as visitors to its board.
  The page's network log says where once it connects.

At a program's end the board closes the sockets the program left open (both ports' `socket_user_reset`); the web
workflow's stay.  The chip's start closes all of them.

## Raw sockets and ping

**A limitation: no ping reaches the real network**, on any host: not from the page, not through the local relay, and
not from the MCP server.  The relay and the server's Node side carry DNS, TCP, TLS and UDP only.  Node has no ICMP of
its own, raw sockets take administrator rights, and a browser can't send ICMP at all.  So every ping and ICMP echo
below is answered by the simulator, and its 20 ms says nothing about the host pinged: an address that's down or
unreachable answers too.

Real boards have raw sockets (`SOCK_RAW`, for example ICMP to ping a host): the ESP32-S2's socketpool has had them
all along, and CircuitPython 11 adds them on the RP2 boards with Wi-Fi (`MICROPY_PY_LWIP_SOCK_RAW`).  The simulator's
socketpool answers ICMP echo requests itself: `pool.socket(pool.AF_INET, pool.SOCK_RAW, pool.IPPROTO_ICMP)`, an echo
request sent to any address (or a name the bridge resolves) while connected comes back as an echo reply 20 ms later,
the whole IPv4 packet with its header first, as lwIP's raw sockets hand it back (`recvfrom_into` gives the address it
came from).  Other ICMP messages and other protocols go nowhere: nothing comes back, and a read waits out its
timeout.  Offline, sending raises `EHOSTUNREACH`.  `wifi.radio.ping()` agrees: 20 ms while connected, `None` offline
or with a timeout shorter than that.  An AirLift board's `esp.ping()` (adafruit_esp32spi, nina-fw's ping command)
answers 20 ms as well.

## The board's own access point

`wifi.radio.start_ap(ssid, password)` starts the board's own access point, with the checks CircuitPython makes (the
SSID 1 to 32 bytes; a password of 8 to 64 characters, 64 being hex; `AuthMode.OPEN` without one) and the port's own
(on the MagTag, ESP-IDF's: the four authmode combinations it takes, at most 10 connections, channels 1 to 13; on the
RP2 boards, CYW43's: the radio enabled, channels up to 13).  Its address is 192.168.4.1 (`ipv4_address_ap`,
`ipv4_gateway_ap`; `ipv4_subnet_ap` 255.255.255.0), as both drivers give it.  A server listening while it's up is on
it: its stations, the host's visitors (`visit(port)`), reach it whether the network is on or off, since they don't
go through the bridge's internet.  `stations_ap` lists none (the visitors don't join as stations).

## The radio's identity, per port

`wifi.radio`'s MAC and default hostname follow the board's port (they were the MagTag's for every board until 415):

- the MagTag (ESP32-S2): an Espressif-style MAC (made up) and the ESP port's default hostname,
  `cpy-` + the end of the board ID (trimmed to fit 32 characters, a leading `_` skipped) + `-` + the whole MAC in hex:
  `cpy-2.9_grayscale-7cdfa1005e01` (ports/espressif/common-hal/wifi/__init__.c);
- the Pico 2 W and the Unicorns (RP2350/RP2040 with CYW43): a Raspberry Pi-style MAC (made up) and the CYW43
  driver's default hostname, `PicoW`: CYW43_HOST_NAME, which the Pico SDK's cyw43_configport.h sets (it was `PYBD`
  here until 11-77, the driver's own fallback, which the SDK's setting overrides).  A hostname set (by
  `CIRCUITPY_WIFI_HOSTNAME` or a program) is recorded: the RP2's mdns uses only a hostname set.

The radio is one for the stand-in and the C code that asks it (the web workflow, ESP-NOW, `os.uname().nodename`):
its state is C's (`port/wifi_sim.c`, through `_simnet`), with the ports' rules for who started it.  A program's import
of `wifi` starts it, and a program's end turns a radio the program started off again (both ports' `wifi_user_reset`);
one the web workflow started at power-on stays on its network, so a program sees `wifi.radio.connected` already, as on
a board.  `os.uname().nodename` is the hostname (11.0.1's, for a board with Wi-Fi).

## mdns

`mdns.py` is CircuitPython's `mdns` on the simulated LAN: a registry in js/net/bridge.mjs (through `_simnet.mdns`),
shared by the simulated boards in one JavaScript session, so they find each other; a board's own services aren't in
its own answers; with the network off, `find` finds nothing.  It follows each board's port (ports/espressif and
ports/raspberrypi common-hal/mdns/Server.c) and CircuitPython's binding (shared-bindings/mdns) for its arguments
(all keyword-only for `find` and `advertise_service`) and messages:

- `Server(network_interface)`: "mDNS only works with built-in WiFi" unless it's `wifi.radio`.  While the web workflow
  has a server (its Wi-Fi joined and `CIRCUITPY_WEB_API_PASSWORD` set), a program is given that one, on either port:
  the same object each time, its instance name `CIRCUITPY_WEB_INSTANCE_NAME` or the board's name; `deinit()` ends it
  until the workflow next starts (after the program).  Otherwise a server of the program's own: the ESP allows one at a
  time ("mDNS already initialized"), the RP2 any number (its port never sets the flag it checks); no connection needed.
  The ESP's radio turned off ends the server that's up;
- hostname: the RP2's, a hostname a program set on the radio, else `cpy-` and the MAC's last three bytes; the ESP's,
  the radio's (the interface's); the instance name is the hostname until one is set;
- `advertise_service(..., txt_records=...)`: the binding's check ("Failed to add service TXT record; non-string or
  bytes found in txt_records"); the ESP port rejects any TXT records (`NotImplementedError: txt_records`);
- `find(service_type=, protocol=, timeout=1)` listens for the whole timeout, as a board does.

## How close to a board

`sim_tests/net/test_net_api.mjs` runs `sim_tests/net/net_api_probe.py` on the MagTag and the Pico 2 W and compares
what it prints with `net_api_probe.<board>.txt`, written from CircuitPython 11.0.1's sources (shared-bindings and
each port's common-hal): every module's, class's and object's names; values (enums, constants, defaults); and the
messages of refusals made before the radio acts.  The probe runs unchanged on a real board, to check those files.

Where the ports differ, each board follows its own: the ESP's access-point MAC is the station's + 1 and both MACs are
settable (6 bytes, else "Invalid MAC address"), the RP2's are one and read-only; transmit power 20.0 dBm on the ESP
(the port sets it), 31.0 on the CYW43 (to be confirmed on a board); a scan run to its end ends on the RP2, and on the
ESP only at `stop_scanning_networks()` ("Already scanning for wifi networks" otherwise); `getaddrinfo` gives back the
type and protocol asked for on the ESP (lwIP's), always `SOCK_STREAM` and 0 on the RP2; `wifi.Monitor` exists on the
ESP (no packets are simulated, so none come) and raises `NotImplementedError` on the RP2; mDNS as above.

CircuitPython's own quirks are kept: an int given to `ipaddress` is the address as a 32-bit word in the chip's
(little-endian) byte order, so `IPv4Address(0x7F000001)` is 1.0.0.127, and one that doesn't fit 32 bits raises
`OverflowError`; `getaddrinfo`'s fifth argument is named `port` in the binding, so `proto=` is refused ("unexpected
keyword argument 'proto'"); a socket's methods take no keyword arguments.

Still different from a board:
- **Memory.** The stand-ins take about 8 KB of heap once imported (`net_api_probe.py` prints it); a board's modules
  are C, in flash.  The C versions would need JSPI on every host (FUTURE-WORK).
- **The wording of some argument errors.** Where CircuitPython's binding parses keyword arguments, an extra
  positional argument or a missing one reads "extra positional arguments given" or "'ssid' argument required" on a
  board, MicroPython's wording for a Python function here; the exception is the same (`TypeError`).
- **Addresses from `getaddrinfo`.** The backend's (Node's, the relay's), or a stand-in `10.73.x.y` when it has none
  (fetch) or another name already has it (the stand-ins answer one address for every name); a connection to either goes
  to the bridge by name, so its lists and TLS see the host the program asked for.
- **What only a radio does:** `stations_ap` lists no stations (the host's visitors don't join), monitor mode hears
  nothing, and `set_ipv4_address()` changes what the radio reports, not the address the host's visitors reach
  (192.168.4.2).
