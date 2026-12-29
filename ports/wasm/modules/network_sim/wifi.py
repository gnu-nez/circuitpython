# SPDX-License-Identifier: MIT
"""wifi for the simulator.  Network off (the default): no network is in range.
Network on: connect() joins a simulated access point.  The board's own access
point (start_ap) works either way: its stations are the host's visitors (the
page, MCP, a test), and a server on it takes their connections.  The names,
arguments and messages are CircuitPython's (shared-bindings/wifi), and where
the ports differ, the board's port's (ports/espressif on the MagTag,
ports/raspberrypi on the others).  See README.md."""

from collections import namedtuple as _namedtuple
import _simnet


class _Enum:
    def __init__(self, name=None):
        if name is None:
            raise TypeError("cannot create '%s' instances" % type(self).__name__)
        self._name = name

    def __repr__(self):
        return "wifi.%s.%s" % (type(self).__name__, self._name)


class AuthMode(_Enum):
    """The security protocols of a network."""


class PowerManagement(_Enum):
    """The radio's power saving."""


class Packet(_Enum):
    """The keys of a packet's dict (Monitor.packet)."""


for _cls, _names in ((AuthMode, ("OPEN", "WEP", "WPA", "WPA2", "WPA3", "PSK", "ENTERPRISE")),
                     (PowerManagement, ("MIN", "MAX", "NONE", "UNKNOWN")),
                     (Packet, ("CH", "LEN", "RAW", "RSSI"))):
    for _n in _names:
        setattr(_cls, _n, _cls(_n))
del _cls, _names, _n

Station = _namedtuple("WifiRadioStation", ("mac", "rssi", "ipv4_address"))


def _type_error(name, expected, value):
    return TypeError("%s must be of type %s, not %s" % (name, expected, type(value).__name__))


def _hostname_valid(name):
    # shared-bindings/wifi/Radio.c's hostname_valid(): parts of letters, digits and '-' (not first), 1-63 long.
    part = 0
    for c in name:
        if c == 46:                             # '.'
            if part == 0 or part > 63:
                return False
            part = 0
            continue
        part += 1
        if c == 45:                             # '-'
            if part == 1:
                return False
        elif not (48 <= c <= 57 or 65 <= c <= 90 or 97 <= c <= 122):
            return False
    return part <= 63


def _int(value):
    # mp_obj_get_int(): an int (or a bool), nothing else.
    if not isinstance(value, int):
        raise TypeError("can't convert %s to int" % type(value).__name__)
    return value


def _buffer(value):
    return value.encode() if isinstance(value, str) else bytes(memoryview(value))


class Network:
    """A network found by a scan, or the one joined (Radio.ap_info)."""

    def __init__(self, *args, **kw):
        if "_sim" not in kw:
            raise TypeError("cannot create 'Network' instances")
        self._ssid, self._bssid, self._rssi, self._channel, self._country, self._authmode = kw["_sim"]

    ssid = property(lambda self: self._ssid)
    bssid = property(lambda self: self._bssid)
    rssi = property(lambda self: self._rssi)
    channel = property(lambda self: self._channel)
    country = property(lambda self: self._country)
    authmode = property(lambda self: self._authmode)


class ScannedNetworks:
    """The networks a scan finds, as they come."""

    def __init__(self, *args, **kw):
        if "_sim" not in kw:
            raise TypeError("cannot create 'ScannedNetworks' instances")
        self._radio, self._left = kw["_sim"]

    def __iter__(self):
        return self

    def __next__(self):
        if self._left:
            return self._left.pop(0)
        if not self._radio._esp and self._radio._scan is self:
            self._radio._scan = None            # (the RP2's scan ends with its last network; the ESP's at stop)
        raise StopIteration


class Monitor:
    """Monitor mode: the ESP's radio hears every packet on a channel; none are simulated, so none come.  The RP2's
    port has none."""

    _live = None

    def __new__(cls, channel=1, queue=128):
        if not _simnet.radio_esp():
            raise NotImplementedError("wifi.Monitor not available")
        channel, queue = _int(channel), _int(queue)
        if not 1 <= channel <= 165:
            raise ValueError("channel must be 1-165")
        if queue < 0:
            raise ValueError("queue must be >= 0")
        if Monitor._live is None or Monitor._live._deinited:
            self = object.__new__(cls)
            self._channel, self._queue, self._deinited = channel, queue, False
            Monitor._live = self
        return Monitor._live

    def __init__(self, channel=1, queue=128):
        pass

    @property
    def channel(self):
        return self._channel

    @channel.setter
    def channel(self, value):
        if not 1 <= int(value) <= 165:
            raise ValueError("channel must be 1-165")
        self._channel = int(value)

    @property
    def queue(self):
        return self._queue

    def deinit(self):
        self._deinited = True

    def lost(self):
        return 0

    def queued(self):
        return 0

    def packet(self):
        if self._deinited:
            raise ValueError("Object has been deinitialized and can no longer be used. Create a new object.")
        return {}

    def __del__(self):
        self.deinit()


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
        # The ESP's AP MAC is the station's + 1 (ESP-IDF's default); the RP2's is the station's.
        self._mac_ap = bytes(self._mac[:5]) + bytes([(self._mac[5] + 1) & 0xFF]) if self._esp else self._mac
        # Transmit power, dBm: the ESP port sets 20 (CIRCUITPY_WIFI_DEFAULT_TX_POWER) when the radio starts; the
        # CYW43's own default.  Both keep it in quarter-dBm steps.
        self._tx_power = 20.0 if self._esp else 31.0
        # Power saving: ESP-IDF's default (WIFI_PS_MIN_MODEM), the CYW43's (PERFORMANCE_PM): both MIN.
        self._power = PowerManagement.MIN
        self._own_ap = None                        # the board's own access point, when started: (ssid, channel)
        self._scan = None                          # the scan under way (ScannedNetworks)
        self._static = None                        # set_ipv4_address()'s (ipv4, netmask, gateway)
        self._dns = None                           # a DNS server set (ipv4_dns, dns, set_ipv4_address)

    version = property(lambda self: None)          # (both ports: None, unless an ESP-Hosted co-processor)

    @property
    def hostname(self):
        return _simnet.radio_hostname()

    @hostname.setter
    def hostname(self, value):
        name = _buffer(value)
        if not 1 <= len(name) <= 253:
            raise ValueError("hostname length must be 1-253")
        if not _hostname_valid(name):
            raise ValueError("invalid hostname")
        _simnet.radio_hostname(name.decode())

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
        return Network(_sim=(ssid, b"\x02\x00\x00\x5e\x00\x01", -48, channel, "US",
                             (AuthMode.WPA2, AuthMode.PSK) if secured else (AuthMode.OPEN,)))

    @property
    def enabled(self):
        return _simnet.radio_enabled()

    @enabled.setter
    def enabled(self, value):
        _simnet.radio_enabled(bool(value))      # (off, the radio leaves its network)
        if not value:
            self._own_ap = None
            self._scan = None
            if self._esp:
                import sys
                m = sys.modules.get("mdns")
                if m is not None:
                    m._radio_off()          # (the ESP's mdns_server_deinit_singleton())

    # Settable on the ESP (CIRCUITPY_WIFI_RADIO_SETTABLE_MAC_ADDRESS); read-only on the RP2.
    def _mac_check(self, name, value):
        if not self._esp:
            raise AttributeError("can't set attribute '%s'" % name)
        mac = _buffer(value)
        if len(mac) != 6:
            raise ValueError("Invalid MAC address")
        return mac

    @property
    def mac_address(self):
        return self._mac

    @mac_address.setter
    def mac_address(self, value):
        self._mac = self._mac_check("mac_address", value)

    @property
    def mac_address_ap(self):
        return self._mac_ap

    @mac_address_ap.setter
    def mac_address_ap(self, value):
        self._mac_ap = self._mac_check("mac_address_ap", value)

    @property
    def tx_power(self):
        return self._tx_power

    @tx_power.setter
    def tx_power(self, value):
        self._tx_power = int(float(value) * 4) / 4

    @property
    def power_management(self):
        return self._power

    @power_management.setter
    def power_management(self, value):
        if not isinstance(value, PowerManagement):
            raise _type_error("power_management", "PowerManagement", value)
        if value is PowerManagement.UNKNOWN:
            raise ValueError("Invalid power_management")
        self._power = value

    @property
    def connected(self):
        return _simnet.radio_network() is not None

    def _addr(self, text):
        if self._ap is None:
            return None
        import ipaddress
        return ipaddress.ip_address(text)

    @property
    def ipv4_address(self):
        if self._ap is not None and self._static:
            return self._static[0]
        return self._addr("192.168.4.2")

    @property
    def ipv4_gateway(self):
        if self._ap is not None and self._static:
            return self._static[2]
        return self._addr("192.168.4.1")

    @property
    def ipv4_subnet(self):
        if self._ap is not None and self._static:
            return self._static[1]
        return self._addr("255.255.255.0")

    @property
    def ipv4_dns(self):
        if self._ap is not None and self._dns is not None:
            return self._dns
        return self._addr("192.168.4.1")

    @ipv4_dns.setter
    def ipv4_dns(self, value):
        self._dns = value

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
        return (str(self.ipv4_address),) if self._ap else ()

    @property
    def dns(self):
        return (str(self.ipv4_dns),) if self._ap else ()

    @dns.setter
    def dns(self, value):
        if len(value) > 1:
            raise ValueError("dns length must be <= 1")
        import ipaddress
        self._dns = ipaddress.ip_address(str(value[0])) if value else None

    def start_scanning_networks(self, *, start_channel=1, stop_channel=165):
        start_channel, stop_channel = _int(start_channel), _int(stop_channel)
        if not 1 <= start_channel <= 165:
            raise ValueError("start_channel must be 1-165")
        if not 1 <= stop_channel <= 165:
            raise ValueError("stop_channel must be 1-165")
        if self._scan is not None:
            raise RuntimeError("Already scanning for wifi networks")
        if not _simnet.radio_enabled():
            raise RuntimeError("WiFi is not enabled")
        # Offline: nothing in range.  Online: the access point joined, if any.
        self._scan = _ScannedNetworks(_sim=(self, [self._ap] if self._ap else []))
        return self._scan

    def stop_scanning_networks(self):
        self._scan = None

    def start_station(self):
        pass

    def stop_station(self):
        _simnet.radio_network(None)

    def start_ap(self, ssid, password=b"", *, channel=1, authmode=(), max_connections=4):
        channel, max_connections = _int(channel), _int(max_connections)
        # The checks shared-bindings/wifi/Radio.c makes, then the port's (ESP-IDF's on the MagTag, CYW43's on the RP2).
        modes = set()
        for m in authmode:
            if not isinstance(m, AuthMode):
                raise _type_error("authmode", "AuthMode", m)
            modes.add(m)
        ssid_b = _buffer(ssid)
        if not 1 <= len(ssid_b) <= 32:
            raise ValueError("ssid length must be 1-32")
        password_b = _buffer(password)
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

    def connect(self, ssid=None, password=b"", *, channel=0, bssid=None, timeout=None, network=None):
        channel = _int(channel)
        if timeout is not None:
            float(timeout)
        if network is not None:
            if ssid is not None:
                raise TypeError("Supply either ssid or network, not both")
            if not isinstance(network, Network):
                raise _type_error("network", "Network", network)
            ssid, bssid, channel = network.ssid, network.bssid, network.channel
        if ssid is None:
            raise TypeError("'ssid' argument required")
        ssid_b = _buffer(ssid)
        if not 1 <= len(ssid_b) <= 32:
            raise ValueError("ssid length must be 1-32")
        if password is not None:
            password_b = _buffer(password)
            if password_b:
                if not 8 <= len(password_b) <= 64:
                    raise ValueError("password length must be 8-64")
                if len(password_b) == 64 and any(c not in b"0123456789abcdefABCDEF" for c in password_b):
                    raise ValueError("Invalid hex password")
        else:
            password_b = b""
        if bssid is not None and len(_buffer(bssid)) != 6:
            raise ValueError("Invalid BSSID")
        if not _simnet.radio_enabled():
            raise RuntimeError("WiFi is not enabled")
        if not _simnet.enabled():
            raise ConnectionError("No network with that ssid")
        _simnet.radio_network(ssid_b.decode(), channel or 6, bool(password_b))

    def ping(self, ip, *, timeout=0.5):
        # As the bridge answers an ICMP echo (socketpool's raw sockets): 20 ms from every address, when connected; None
        # (no reply) offline, or when the timeout is shorter than that.
        import socketpool
        if timeout is None:
            timeout = 0.5
        if self._ap is None or timeout < socketpool._ECHO_RTT:
            return None
        import time
        time.sleep(socketpool._ECHO_RTT)
        return socketpool._ECHO_RTT

    def set_ipv4_address(self, *, ipv4, netmask, gateway, ipv4_dns=None):
        self._static = (ipv4, netmask, gateway)
        if ipv4_dns is not None:
            self._dns = ipv4_dns

    def set_ipv4_address_ap(self, *, ipv4, netmask, gateway):
        pass

    def start_dhcp(self, *, ipv4=True, ipv6=False):
        if ipv6:
            raise NotImplementedError("ipv6")
        self._static = None

    def stop_dhcp(self):
        pass

    def start_dhcp_ap(self):
        pass

    def stop_dhcp_ap(self):
        pass


radio = Radio()
_ScannedNetworks = ScannedNetworks
del ScannedNetworks
