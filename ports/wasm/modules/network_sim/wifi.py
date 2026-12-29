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
        # The radio's C side (port/wifi_sim.c, through _simnet), one radio for this and the C code (the web workflow,
        # ESP-NOW, os.uname()): its init, as the wifi module's import does on a board (a program's start of the radio);
        # its MAC, hostname and the network joined.  A connection the web workflow made from settings.toml at start-up
        # shows here as on a board.  The rules are the board's port's: the ESP's on the MagTag (its MAC the chip's base
        # MAC, microcontroller.cpu.uid; its hostname "cpy-<board>-<MAC>"), the RP2's (CYW43) on the others (a made-up
        # Raspberry Pi MAC, or the run's own; the Pico SDK's hostname, "PicoW").
        _simnet.radio_init()
        self._esp = _simnet.radio_esp()
        self._mac = _simnet.radio_mac()
        self.tx_power = 20.0
        self.listen_interval = 0
        self.power_management = None
        self._own_ap = None                        # the board's own access point, when started: (ssid, channel)

    @property
    def hostname(self):
        return _simnet.radio_hostname()

    @hostname.setter
    def hostname(self, value):
        _simnet.radio_hostname(str(value))

    @property
    def _hostname_set(self):
        return _simnet.radio_hostname_set()     # (the RP2's mdns uses a hostname set, else its own cpy-XXXXXX)

    # The network joined (a scan's Network for it), when connected.
    @property
    def _ap(self):
        joined = _simnet.radio_network()
        if joined is None:
            return None
        ssid, channel, secured = joined
        return Network(ssid=ssid, bssid=b"\x02\x00\x00\x5e\x00\x01", rssi=-48, channel=channel, country="US",
                       authmode=(AuthMode.WPA2, AuthMode.PSK) if secured else (AuthMode.OPEN,))

    @property
    def enabled(self):
        return _simnet.radio_enabled()

    @enabled.setter
    def enabled(self, value):
        _simnet.radio_enabled(bool(value))      # (off, the radio leaves its network)
        if not value:
            self._own_ap = None

    @property
    def mac_address(self):
        return self._mac

    @property
    def mac_address_ap(self):
        return bytes(self._mac[:5]) + bytes([(self._mac[5] + 1) & 0xFF])

    @property
    def connected(self):
        return _simnet.radio_network() is not None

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
        _simnet.radio_network(None)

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
        _simnet.radio_network(ssid, channel or 6, bool(password))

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
