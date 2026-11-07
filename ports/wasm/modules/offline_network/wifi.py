# SPDX-License-Identifier: MIT
"""wifi for the simulator, offline: the radio works, but no network is in range.

connect() fails as CircuitPython does when the SSID isn't found; scans find
nothing.  See modules/offline_network/README.md.
"""


class AuthMode:
    OPEN = "OPEN"
    WEP = "WEP"
    WPA = "WPA"
    WPA2 = "WPA2"
    WPA3 = "WPA3"
    PSK = "PSK"
    ENTERPRISE = "ENTERPRISE"


class Power:
    pass


class Network:
    """A network found by a scan (none are, offline)."""

    def __init__(self, ssid="", bssid=b"\x00" * 6, rssi=-100, channel=1, country="", authmode=()):
        self.ssid, self.bssid, self.rssi, self.channel = ssid, bssid, rssi, channel
        self.country, self.authmode = country, authmode


class _Scan:
    def __iter__(self):
        return self

    def __next__(self):
        raise StopIteration


class Radio:
    """Native Wi-Fi radio.  Offline: enabled, but never connected."""

    def __init__(self):
        self._enabled = True
        self._mac = b"\x7c\xdf\xa1\x00\x5e\x01"   # an Espressif-style MAC, made up
        self.hostname = "cpy-magtag-" + "".join("{:02x}".format(b) for b in self._mac[3:])
        self.tx_power = 20.0
        self.listen_interval = 0
        self.power_management = None

    @property
    def enabled(self):
        return self._enabled

    @enabled.setter
    def enabled(self, value):
        self._enabled = bool(value)

    @property
    def mac_address(self):
        return self._mac

    @property
    def mac_address_ap(self):
        return bytes(self._mac[:5]) + bytes([(self._mac[5] + 1) & 0xFF])

    connected = property(lambda self: False)
    ap_active = property(lambda self: False)
    ipv4_address = property(lambda self: None)
    ipv4_address_ap = property(lambda self: None)
    ipv4_gateway = property(lambda self: None)
    ipv4_gateway_ap = property(lambda self: None)
    ipv4_subnet = property(lambda self: None)
    ipv4_subnet_ap = property(lambda self: None)
    ipv4_dns = property(lambda self: None)
    ap_info = property(lambda self: None)
    stations_ap = property(lambda self: None)
    addresses = property(lambda self: ())
    dns = property(lambda self: ())

    def start_scanning_networks(self, *, start_channel=1, stop_channel=11):
        if not self._enabled:
            raise RuntimeError("Wifi is not enabled")
        return _Scan()

    def stop_scanning_networks(self):
        pass

    def start_station(self):
        pass

    def stop_station(self):
        pass

    def start_ap(self, ssid, password="", *, channel=1, authmode=(), max_connections=4):
        raise NotImplementedError("Access point mode isn't simulated")

    def stop_ap(self):
        pass

    def connect(self, ssid, password="", *, channel=0, bssid=None, timeout=None):
        if not self._enabled:
            raise RuntimeError("Wifi is not enabled")
        if not ssid:
            raise ValueError("ssid can't be empty")
        raise ConnectionError("No network with that ssid")

    def ping(self, ip, *, timeout=0.5):
        return None

    def set_ipv4_address(self, *, ipv4, netmask, gateway, ipv4_dns=None):
        pass

    def set_ipv4_address_ap(self, *, ipv4, netmask, gateway):
        pass

    def start_dhcp(self, *, ipv4=True, ipv6=False):
        pass

    def stop_dhcp(self):
        pass

    def start_dhcp_ap(self):
        pass

    def stop_dhcp_ap(self):
        pass


radio = Radio()
