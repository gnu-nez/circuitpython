# Offline network modules

`wifi`, `socketpool`, `ssl` and `ipaddress` for simulated boards whose chip has Wi-Fi (the MagTag's ESP32-S2), frozen into those boards only.

They're "offline": the radio works, but there are no networks to join.
- **Imports succeed,** so code that never goes online runs, including the many guides that only import `adafruit_magtag` / `adafruit_portalbase`.
- **Code that does go online fails where it really connects,** with CircuitPython's own errors:
  - `wifi.radio.connect()` raises `ConnectionError: No network with that ssid`;
  - `SocketPool.getaddrinfo()` raises `gaierror(-2, 'Name or service not known')`;
  - a socket's `connect()` raises `OSError: [Errno 113] EHOSTUNREACH`.

These are written in Python, to keep the API's names and behavior without the C network stack. Real network data (a `fetch()` shim, or a WebSocket-to-TCP proxy) is a FUTURE-WORK item, and may replace them.
