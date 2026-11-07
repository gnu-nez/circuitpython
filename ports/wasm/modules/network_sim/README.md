# Network modules (simulated)

`wifi`, `socketpool`, `ssl` and `ipaddress` for simulated boards whose chip has Wi-Fi (the MagTag's ESP32-S2), frozen into those boards only. They keep CircuitPython's API, names and errors, and reach the network through `_simnet` (`port/simnet.c`) and the JS network bridge (`js/net/bridge.mjs`). See DECISIONS.md D14.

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
