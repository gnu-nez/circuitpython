# SPDX-License-Identifier: MIT
"""mdns for the simulator: CircuitPython's mdns on the simulated LAN (js/net/bridge.mjs's registry, shared by the
simulated boards in a session), following each board's port (ports/espressif and ports/raspberrypi
common-hal/mdns/Server.c; CircuitPython's binding, shared-bindings/mdns, for the arguments and messages)."""
import json
import time
import _simnet
import wifi

_live = None                # (one Server at a time, as both ports)


def _deinited():
    raise ValueError("Object has been deinitialized and can no longer be used. Create a new object.")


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
    """The board's mDNS responder and querier."""

    def __init__(self, network_interface):
        global _live
        if network_interface is not wifi.radio:
            raise ValueError("mDNS only works with built-in WiFi")
        if _live is not None:
            raise RuntimeError("mDNS already initialized")
        r = wifi.radio
        if r._esp:
            self._hostname = r.hostname                 # (the ESP's: the network interface's hostname)
        elif r._hostname_set and r.hostname:
            self._hostname = r.hostname                 # (the RP2's: one a program set ...)
        else:
            m = r.mac_address                           # (... else cpy- and the MAC's last three bytes)
            self._hostname = "cpy-%02x%02x%02x" % (m[3], m[4], m[5])
        self._instance = ""
        self._deinit = False
        _live = self

    def _check(self):
        if self._deinit:
            _deinited()

    @property
    def hostname(self):
        self._check()
        return self._hostname

    @hostname.setter
    def hostname(self, value):
        self._check()
        self._hostname = str(value)

    @property
    def instance_name(self):
        self._check()
        return self._instance or self._hostname          # (the hostname until one is set, as both ports)

    @instance_name.setter
    def instance_name(self, value):
        self._check()
        self._instance = str(value)

    def find(self, *, service_type, protocol, timeout=1):
        """The services of a type on the LAN, after listening for timeout seconds, as a board does."""
        self._check()
        time.sleep(timeout)
        reply = _simnet.mdns(json.dumps({"op": "find", "type": service_type, "proto": protocol}))
        return tuple(RemoteService(d) for d in (json.loads(reply) if reply else []))

    def advertise_service(self, *, service_type, protocol, port, txt_records=None):
        self._check()
        txt = []
        for t in txt_records or ():
            if not isinstance(t, (str, bytes)):
                raise ValueError("Failed to add service TXT record; non-string or bytes found in txt_records")
            txt.append(t if isinstance(t, str) else t.decode())
        if wifi.radio._esp and txt:
            raise NotImplementedError("txt_records")      # (the ESP port rejects them rather than drop them)
        ip = wifi.radio.ipv4_address
        _simnet.mdns(json.dumps({"op": "advertise", "hostname": self._hostname, "instance": self.instance_name,
                                 "type": service_type, "proto": protocol, "port": int(port), "txt": txt,
                                 "ip": str(ip) if ip else None}))

    def deinit(self):
        global _live
        if self._deinit:
            return
        _simnet.mdns(json.dumps({"op": "withdraw"}))
        self._deinit = True
        if _live is self:
            _live = None

    def __del__(self):
        self.deinit()
