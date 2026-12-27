# SPDX-License-Identifier: MIT
"""wifi for the simulator.  Network off (the default): no network is in range.
Network on: connect() joins a simulated access point.  The board's own access
point (start_ap) works either way: its stations are the host's visitors (the
page, MCP, a test), and a server on it takes their connections.  See README.md."""

import _simnet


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
    """A network found by a scan."""

    def __init__(self, ssid="", bssid=b"\x00" * 6, rssi=-100, channel=1, country="", authmode=()):
        self.ssid, self.bssid, self.rssi, self.channel = ssid, bssid, rssi, channel
        self.country, self.authmode = country, authmode


class Radio:
    """Native Wi-Fi radio."""

    def __init__(self):
        # (The radio's enabled flag and MAC are _simnet's, shared with C, as the ESP espnow chip layer turns the radio on;
        # enabled at each run, as a board's Wi-Fi reset leaves it.)
        _simnet.radio_enabled(True)
        import os
        self._esp = "ESP32" in os.uname().machine      # (the MagTag: the ESP port's rules; else the RP2's, CYW43)
        if self._esp:
            # An Espressif-style MAC (made up), and the ESP port's default hostname (ports/espressif/common-hal/wifi/
            # __init__.c): "cpy-", the board ID's end (trimmed to fit 32 characters with the MAC, a leading "_"
            # skipped), "-", the whole MAC in hex: the MagTag's "cpy-2.9_grayscale-7cdfa1005e01".
            # The station MAC is the chip's base MAC, which is also microcontroller.cpu.uid on an ESP32-S2
            # (ports/espressif: esp_efuse_mac_get_default): the run's own when given, else 7c:df:a1:00:5e:01
            # (common-hal/microcontroller/Processor.c), one source for both, as on the chip.
            import microcontroller
            self._mac = bytes(microcontroller.cpu.uid)
            import board
            bid = board.board_id
            keep = min(32 - (6 * 2 + 6), len(bid))
            trim = len(bid) - keep
            if bid[trim] == "_":
                trim += 1
            self._hostname = "cpy-" + bid[trim:] + "-" + "".join("{:02x}".format(b) for b in self._mac)
        else:
            # A Raspberry Pi-style MAC (made up), and the CYW43 driver's default hostname, "PYBD" (lib/cyw43-driver/
            # src/cyw43_lwip.c, CYW43_HOST_NAME; CircuitPython's RP2 port doesn't set one).
            self._mac = _simnet.host_mac() or b"\x28\xcd\xc1\x00\x5e\x01"   # (the run's own, when given)
            self._hostname = "PYBD"
        self._hostname_set = False          # (the RP2's mdns uses a hostname a program set, else its own cpy-XXXXXX)
        _simnet.radio_mac(self._mac)      # (C's view of the radio's MAC: ESP-NOW's packets carry it)
        self.tx_power = 20.0
        self.listen_interval = 0
        self.power_management = None
        self._ap = None                            # the Network joined, when connected
        self._own_ap = None                        # the board's own access point, when started: (ssid, channel)

    @property
    def hostname(self):
        return self._hostname

    @hostname.setter
    def hostname(self, value):
        self._hostname = str(value)
        self._hostname_set = True

    @property
    def enabled(self):
        return _simnet.radio_enabled()

    @enabled.setter
    def enabled(self, value):
        _simnet.radio_enabled(bool(value))
        if not value:
            self._ap = None
            self._own_ap = None

    @property
    def mac_address(self):
        return self._mac

    @property
    def mac_address_ap(self):
        return bytes(self._mac[:5]) + bytes([(self._mac[5] + 1) & 0xFF])

    @property
    def connected(self):
        return self._ap is not None

    def _addr(self, text):
        if self._ap is None:
            return None
        import ipaddress
        return ipaddress.ip_address(text)

    ipv4_address = property(lambda self: self._addr("192.168.4.2"))
    ipv4_gateway = property(lambda self: self._addr("192.168.4.1"))
    ipv4_subnet = property(lambda self: self._addr("255.255.255.0"))
    ipv4_dns = property(lambda self: self._addr("192.168.4.1"))
    def _ap_addr(self, text):
        if self._own_ap is None:
            return None
        import ipaddress
        return ipaddress.ip_address(text)

    # The access point's addresses, as the ESP-IDF and CYW43 drivers give them by default.
    ipv4_address_ap = property(lambda self: self._ap_addr("192.168.4.1"))
    ipv4_gateway_ap = property(lambda self: self._ap_addr("192.168.4.1"))
    ipv4_subnet_ap = property(lambda self: self._ap_addr("255.255.255.0"))
    ap_active = property(lambda self: self._own_ap is not None)
    ap_info = property(lambda self: self._ap)
    # (The host's visitors don't join as stations here: none are listed.)
    stations_ap = property(lambda self: [] if self._own_ap is not None else None)

    @property
    def addresses_ap(self):
        return ("192.168.4.1",) if self._own_ap is not None else ()

    @property
    def addresses(self):
        return ("192.168.4.2",) if self._ap else ()

    @property
    def dns(self):
        return ("192.168.4.1",) if self._ap else ()

    def start_scanning_networks(self, *, start_channel=1, stop_channel=11):
        if not _simnet.radio_enabled():
            raise RuntimeError("Wifi is not enabled")
        # Offline: nothing in range.  Online: the access point joined, if any.
        return iter([self._ap] if self._ap else [])

    def stop_scanning_networks(self):
        pass

    def start_station(self):
        pass

    def stop_station(self):
        self._ap = None

    def start_ap(self, ssid, password=b"", *, channel=1, authmode=(), max_connections=4):
        # The checks shared-bindings/wifi/Radio.c makes, then the port's (ESP-IDF's on the MagTag, CYW43's on the RP2).
        modes = set()
        for m in authmode:
            if m not in (AuthMode.OPEN, AuthMode.WEP, AuthMode.WPA, AuthMode.WPA2, AuthMode.WPA3, AuthMode.PSK,
                         AuthMode.ENTERPRISE):
                raise TypeError("authmode must be of type AuthMode")
            modes.add(m)
        ssid_b = ssid.encode() if isinstance(ssid, str) else bytes(ssid)
        if not 1 <= len(ssid_b) <= 32:
            raise ValueError("ssid length must be 1-32")
        password_b = password.encode() if isinstance(password, str) else bytes(password)
        if not modes:
            modes = {AuthMode.OPEN} if not password_b else {AuthMode.WPA, AuthMode.WPA2, AuthMode.PSK}
        if not 1 <= channel <= 165:
            raise ValueError("channel must be 1-165")
        if modes == {AuthMode.OPEN} and password_b:
            raise ValueError("AuthMode.OPEN is not used with password")
        if modes != {AuthMode.OPEN}:
            if not 8 <= len(password_b) <= 64:
                raise ValueError("password length must be 8-64")
            if len(password_b) == 64 and any(c not in b"0123456789abcdefABCDEF" for c in password_b):
                raise ValueError("Invalid hex password")
        if self._esp:
            if modes not in ({AuthMode.OPEN}, {AuthMode.WPA, AuthMode.PSK}, {AuthMode.WPA2, AuthMode.PSK},
                             {AuthMode.WPA, AuthMode.WPA2, AuthMode.PSK}):
                raise ValueError("Invalid authmode")
            if not 0 <= max_connections <= 10:
                raise ValueError("max_connections must be 0-10")
            if channel > 13:
                raise ValueError("Invalid channel")      # (the IDF's ESP_ERR_INVALID_ARG: a 2.4 GHz radio)
        else:
            if not _simnet.radio_enabled():
                raise RuntimeError("WiFi is not enabled")
            if channel > 13:
                raise ValueError("channel must be <= 13")
        self._own_ap = (ssid_b.decode(), channel)

    def stop_ap(self):
        if not self._esp and not _simnet.radio_enabled():
            raise RuntimeError("WiFi is not enabled")
        self._own_ap = None

    def connect(self, ssid, password="", *, channel=0, bssid=None, timeout=None):
        if not _simnet.radio_enabled():
            raise RuntimeError("Wifi is not enabled")
        if not ssid:
            raise ValueError("ssid can't be empty")
        if not _simnet.enabled():
            raise ConnectionError("No network with that ssid")
        if isinstance(ssid, (bytes, bytearray)):
            ssid = ssid.decode()
        self._ap = Network(ssid=ssid, bssid=b"\x02\x00\x00\x5e\x00\x01", rssi=-48, channel=channel or 6,
                           country="US", authmode=(AuthMode.WPA2, AuthMode.PSK) if password else (AuthMode.OPEN,))

    def ping(self, ip, *, timeout=0.5):
        # As the bridge answers an ICMP echo (socketpool's raw sockets): 20 ms from every address, when connected; None
        # (no reply) offline, or when the timeout is shorter than that.
        import socketpool
        if self._ap is None or timeout < socketpool._ECHO_RTT:
            return None
        import time
        time.sleep(socketpool._ECHO_RTT)
        return socketpool._ECHO_RTT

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
