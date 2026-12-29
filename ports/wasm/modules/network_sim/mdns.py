# SPDX-License-Identifier: MIT
"""mdns for the simulator: CircuitPython's mdns on the simulated LAN (js/net/bridge.mjs's registry, shared by the
simulated boards in a session), following each board's port (ports/espressif and ports/raspberrypi
common-hal/mdns/Server.c; CircuitPython's binding, shared-bindings/mdns, for the arguments and messages)."""
import json as _json
import time as _time
import _simnet
import wifi as _wifi

_live = None                # the ESP's one server of a program's own at a time (ports/espressif's _active_object)
_shared = None              # the web workflow's server, as a program is given it (one object, as the binding's)


def _deinited():
    raise ValueError("Object has been deinitialized and can no longer be used. Create a new object.")


def _radio_off():
    """The ESP's mdns_server_deinit_singleton(), when the radio is turned off (wifi.py): a program's own server ends;
    the web workflow's ends in C (port/wifi_sim.c)."""
    if _live is not None:
        _live.deinit()


class RemoteService:
    """A service found on the LAN (Server.find)."""

    def __init__(self, d):
        self._d = d

    @property
    def hostname(self):
        return self._d["hostname"]

    @property
    def instance_name(self):
        return self._d["instance"]

    @property
    def service_type(self):
        return self._d["type"]

    @property
    def protocol(self):
        return self._d["proto"]

    @property
    def port(self):
        return self._d["port"]

    @property
    def ipv4_address(self):
        ip = self._d.get("ip")
        if not ip:
            return None
        import ipaddress
        return ipaddress.ip_address(ip)


class Server:
    """The board's mDNS responder and querier.  While the web workflow has one, mdns.Server(wifi.radio) is that one
    (shared-bindings/mdns/Server.c: supervisor_web_workflow_mdns()), on both ports: its hostname, its instance name
    (CIRCUITPY_WEB_INSTANCE_NAME, else the board's name), and the same object each time."""

    def __new__(cls, network_interface):
        global _live, _shared
        if network_interface is not _wifi.radio:
            raise ValueError("mDNS only works with built-in WiFi")
        if _simnet.mdns_workflow() is not None:
            if _shared is None:
                _shared = object.__new__(cls)
                _shared._workflow = True
            return _shared
        r = _wifi.radio
        if r._esp and _live is not None:
            raise RuntimeError("mDNS already initialized")       # (the RP2's port never refuses a second)
        self = object.__new__(cls)
        self._workflow = False
        if r._esp:
            self._hostname = r.hostname                 # (the ESP's: the network interface's hostname)
            _live = self
        elif r._hostname_set and r.hostname:
            self._hostname = r.hostname                 # (the RP2's: one a program set ...)
        else:
            m = r.mac_address                           # (... else cpy- and the MAC's last three bytes)
            self._hostname = "cpy-%02x%02x%02x" % (m[3], m[4], m[5])
        self._instance = ""
        self._deinit = False
        return self

    def __init__(self, network_interface):
        pass

    def _check(self):
        if self._workflow:
            state = _simnet.mdns_workflow()
            if state is None or state[2]:
                _deinited()
            return state
        if self._deinit:
            _deinited()
        return None

    @property
    def hostname(self):
        state = self._check()
        return state[0] if state else self._hostname

    @hostname.setter
    def hostname(self, value):
        if self._check():
            _simnet.mdns_workflow("hostname", str(value))
        else:
            self._hostname = str(value)

    @property
    def instance_name(self):
        state = self._check()
        if state:
            return state[1]
        return self._instance or self._hostname          # (the hostname until one is set, as both ports)

    @instance_name.setter
    def instance_name(self, value):
        if self._check():
            _simnet.mdns_workflow("instance_name", str(value))
        else:
            self._instance = str(value)

    def find(self, *, service_type, protocol, timeout=1):
        """The services of a type on the LAN, after listening for timeout seconds, as a board does."""
        self._check()
        _time.sleep(timeout)
        reply = _simnet.mdns(_json.dumps({"op": "find", "type": service_type, "proto": protocol}))
        return tuple(RemoteService(d) for d in (_json.loads(reply) if reply else []))

    def advertise_service(self, *, service_type, protocol, port, txt_records=None):
        self._check()
        txt = []
        for t in txt_records or ():
            if not isinstance(t, (str, bytes)):
                raise ValueError("Failed to add service TXT record; non-string or bytes found in txt_records")
            txt.append(t if isinstance(t, str) else t.decode())
        if _wifi.radio._esp and txt:
            raise NotImplementedError("txt_records")      # (the ESP port rejects them rather than drop them)
        ip = _wifi.radio.ipv4_address
        _simnet.mdns(_json.dumps({"op": "advertise", "hostname": self.hostname, "instance": self.instance_name,
                                 "type": service_type, "proto": protocol, "port": int(port), "txt": txt,
                                 "ip": str(ip) if ip else None}))

    def deinit(self):
        global _live
        if self._workflow:
            state = _simnet.mdns_workflow()
            if state is not None and not state[2]:
                _simnet.mdns_workflow("deinit", "")
            return
        if self._deinit:
            return
        _simnet.mdns(_json.dumps({"op": "withdraw"}))
        self._deinit = True
        if _live is self:
            _live = None

    def __del__(self):
        if not self._workflow:
            self.deinit()
