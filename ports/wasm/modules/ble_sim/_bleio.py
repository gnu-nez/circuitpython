# SPDX-License-Identifier: MIT
"""_bleio for the simulator: Bluetooth LE between simulated boards.

The other side of every call is the host's BLE air (js/devices/ble.mjs),
reached through _simhost's "ble" channel: advertising and scanning,
connecting, the GATT table this board publishes as its program adds
services and characteristics, writes to a connected peer and notifications
from it.  What arrives (connections, writes, notifications) is queued by
the host and taken here whenever the program looks (values, buffers,
connection state).  adafruit_ble runs on it unchanged.  Same names as the
C module; pairing and bonding always succeed; there's no radio timing.
"""

import json
import time
import _simhost
import os as _os

# The SAMD51 and RP2 boards (the PyPortal, Titano, Feather RP2040 RFM, Pico 2 W, Unicorns) have CircuitPython's HCI
# _bleio (py/circuitpy_mpconfig.mk: CIRCUITPY_BLEIO_HCI on full builds): Bluetooth through a co-processor (an
# AirLift's ESP32) on a UART with RTS and CTS, no adapter until a program makes one and sets it.  The Bluefruit's
# nRF52840 has the native one (its adapter built in), as has the simulator's own generic board (no real counterpart).
_NATIVE = not any(chip in _os.uname().machine.lower() for chip in ("samd51", "rp2040", "rp2350"))
_MISSING = object()
# CircuitPython's one adapter object (common_hal_bleio_adapter_obj), which its services, characteristics and
# connections use whatever _bleio.adapter names: built in on native builds; on HCI ones claimed by Adapter(...),
# which enables it (so BLERadio(adapter) works without set_adapter, as on a board).
_obj = None


class BluetoothError(Exception):
    pass


class RoleError(BluetoothError):
    pass


class SecurityError(BluetoothError):
    pass


class ConnectionError(BluetoothError):  # noqa: A001 (the C module's name)
    pass


def _req(op, **kw):
    kw["op"] = op
    try:
        raw = _simhost.request("ble", json.dumps(kw).encode())
    except OSError as e:
        # No BLE radio on the bus (ENODEV): with an HCI adapter, no co-processor answers: the HCI layer's timeouts.
        if e.errno == 19 and adapter is not None and _obj._hci is not None:
            _obj._hci_timeout()
        raise
    r = json.loads(raw)
    if "error" in r:
        raise BluetoothError(r["error"])
    return r


def _bytes(data):
    """A value as bytes: any buffer, or a str (the C module takes a str's UTF-8
    bytes, as it takes any object with the buffer protocol)."""
    return data.encode() if isinstance(data, str) else bytes(data)


def _list(data):
    return list(_bytes(data)) if data is not None else []


class Attribute:
    NO_ACCESS = 0
    OPEN = 1
    ENCRYPT_NO_MITM = 2
    ENCRYPT_WITH_MITM = 3
    LESC_ENCRYPT_WITH_MITM = 4
    SIGNED_NO_MITM = 5
    SIGNED_WITH_MITM = 6


class UUID:
    """A 16-bit or 128-bit UUID (uuid128 is little-endian, as the C module's)."""

    def __init__(self, value):
        if isinstance(value, UUID):
            self._16, self._128 = value._16, value._128
        elif isinstance(value, int):
            if not 0 <= value <= 0xFFFF:
                raise ValueError("UUID integer value must be 0-0xffff")
            self._16, self._128 = value, None
        elif isinstance(value, str):
            h = value.replace("-", "")
            if len(h) != 32:
                raise ValueError("UUID string not 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'")
            self._16, self._128 = None, bytes(reversed(bytes.fromhex(h)))
        else:
            b = bytes(value)
            if len(b) != 16:
                raise ValueError("UUID value is not str, int or byte buffer")
            self._16, self._128 = None, b

    @property
    def uuid16(self):
        if self._16 is not None:
            return self._16
        return self._128[12] | (self._128[13] << 8)

    @property
    def uuid128(self):
        if self._128 is None:
            raise AttributeError("not a 128-bit UUID")
        return self._128

    @property
    def size(self):
        return 16 if self._16 is not None else 128

    def pack_into(self, buffer, offset=0):
        b = self._16.to_bytes(2, "little") if self._16 is not None else self._128
        buffer[offset:offset + len(b)] = b

    def _key(self):
        return "0x%04X" % self._16 if self._16 is not None else bytes(reversed(self._128)).hex()

    def __eq__(self, other):
        return isinstance(other, UUID) and self._key() == other._key()

    def __hash__(self):
        return hash(self._key())

    def __repr__(self):
        if self._16 is not None:
            return "UUID(0x%04x)" % self._16
        h = bytes(reversed(self._128)).hex()
        return "UUID('%s-%s-%s-%s-%s')" % (h[:8], h[8:12], h[12:16], h[16:20], h[20:])


def _uuid_from_key(key):
    return UUID(int(key, 16)) if key.startswith("0x") else UUID(key)


class Address:
    PUBLIC = 0
    RANDOM_STATIC = 1
    RANDOM_PRIVATE_RESOLVABLE = 2
    RANDOM_PRIVATE_NON_RESOLVABLE = 3

    def __init__(self, address, address_type):
        self.address_bytes = bytes(address)
        self.type = address_type

    def __eq__(self, other):
        return isinstance(other, Address) and self.address_bytes == other.address_bytes

    def __hash__(self):
        return hash(self.address_bytes)

    def __repr__(self):
        return "<Address %s>" % ":".join("%02x" % b for b in reversed(self.address_bytes))


def _structures(data):
    i, out = 0, []
    while i < len(data):
        n = data[i]
        if n == 0 or i + 1 + n > len(data):
            break
        out.append(bytes(data[i + 1:i + 1 + n]))
        i += 1 + n
    return out


class ScanEntry:
    def __init__(self, entry):
        self._peer = entry["id"]
        self.address = Address(bytes(reversed(bytes(entry["address"]))), Address.RANDOM_STATIC)
        self.advertisement_bytes = bytes(entry["data"])
        self.rssi = entry.get("rssi", -50)
        self.connectable = entry.get("connectable", True)
        self.scan_response = False

    def matches(self, prefixes, *, match_all=True):
        prefixes = _structures(bytes(prefixes))
        if not prefixes:
            return True
        have = _structures(self.advertisement_bytes)
        hits = [any(s.startswith(p) for s in have) for p in prefixes]
        return all(hits) if match_all else any(hits)


class Service:
    def __init__(self, uuid, *, secondary=False, _remote=None):
        self.uuid = uuid
        self.secondary = secondary
        self._chars = []
        self.remote = _remote is not None
        self.connection = _remote
        if _remote is None:
            _obj._local_services.append(self)

    @property
    def characteristics(self):
        return tuple(self._chars)


class Characteristic:
    BROADCAST = 0x01
    READ = 0x02
    WRITE_NO_RESPONSE = 0x04
    WRITE = 0x08
    NOTIFY = 0x10
    INDICATE = 0x20

    def __init__(self, service, uuid, properties, max_length, value, remote):
        self.service, self.uuid, self.properties, self.max_length = service, uuid, properties, max_length
        self._value = bytes(value)
        self._remote = remote
        self._buffers = []
        self.descriptors = ()
        self.user_description = None

    @classmethod
    def add_to_service(cls, service, uuid, *, properties=0, read_perm=Attribute.OPEN, write_perm=Attribute.OPEN,
                       max_length=20, fixed_length=False, initial_value=None, user_description=None):
        value = _bytes(initial_value) if initial_value is not None else bytes(max_length if fixed_length else 0)
        ch = cls(service, uuid, properties, max_length, value, False)
        ch.user_description = user_description
        service._chars.append(ch)
        _obj._publish()
        return ch

    @property
    def value(self):
        _obj._poll()
        if self._remote:
            self._value = bytes(_req("read", conn=self.service.connection._conn, service=self.service.uuid._key(),
                                     char=self.uuid._key())["data"])
        return self._value

    @value.setter
    def value(self, data):
        data = _bytes(data)[:self.max_length] if self.max_length else _bytes(data)
        if self._remote:
            _req("write", conn=self.service.connection._conn, service=self.service.uuid._key(),
                 char=self.uuid._key(), data=_list(data))
        else:
            self._value = data
            _req("set_value", service=self.service.uuid._key(), char=self.uuid._key(), data=_list(data),
                 notify=bool(self.properties & (Characteristic.NOTIFY | Characteristic.INDICATE)))

    def set_cccd(self, *, notify=False, indicate=False):
        pass                                 # the air delivers notifications to every connected central

    def _arrived(self, data):
        self._value = bytes(data)
        for b in self._buffers:
            b._feed(self._value)


class Descriptor:
    """A characteristic's descriptor (its user description, a report reference):
    kept on this side; a central reads it as the characteristic's."""

    def __init__(self, characteristic, uuid, value):
        self.characteristic, self.uuid, self.value = characteristic, uuid, _bytes(value)

    @classmethod
    def add_to_characteristic(cls, characteristic, uuid, *, read_perm=Attribute.OPEN, write_perm=Attribute.OPEN,
                              max_length=20, fixed_length=False, initial_value=b""):
        d = cls(characteristic, uuid, initial_value)
        characteristic.descriptors = tuple(characteristic.descriptors) + (d,)
        return d


class CharacteristicBuffer:
    def __init__(self, characteristic, *, timeout=1, buffer_size=64):
        self._ch, self._timeout, self._size = characteristic, timeout, buffer_size
        self._data = bytearray()
        characteristic._buffers.append(self)
        self._deinited = False

    def _feed(self, data):
        self._data.extend(data)
        if len(self._data) > self._size:
            self._data = self._data[-self._size:]

    @property
    def in_waiting(self):
        _obj._poll()
        return len(self._data)

    def _wait(self, count):
        end = time.monotonic() + self._timeout
        while len(self._data) < count:
            _obj._poll()
            if len(self._data) >= count or time.monotonic() >= end:
                break
            time.sleep(0.01)

    def read(self, nbytes=None):
        self._wait(nbytes or 1)
        n = len(self._data) if nbytes is None else min(nbytes, len(self._data))
        if n == 0:
            return None
        out = bytes(self._data[:n])
        self._data = self._data[n:]
        return out

    def readinto(self, buf, nbytes=None):
        data = self.read(nbytes or len(buf))
        if not data:
            return 0
        buf[:len(data)] = data
        return len(data)

    def readline(self):
        end = time.monotonic() + self._timeout
        while b"\n" not in self._data and time.monotonic() < end:
            _obj._poll()
            time.sleep(0.01)
        i = self._data.find(b"\n")
        n = i + 1 if i >= 0 else len(self._data)
        if n == 0:
            return None
        out = bytes(self._data[:n])
        self._data = self._data[n:]
        return out

    def reset_input_buffer(self):
        self._data = bytearray()

    def deinit(self):
        if self in self._ch._buffers:
            self._ch._buffers.remove(self)
        self._deinited = True


class PacketBuffer:
    def __init__(self, characteristic, *, buffer_size, max_packet_size=None):
        self._ch = characteristic
        self._packets = []
        self._size = buffer_size
        self.incoming_packet_length = max_packet_size or characteristic.max_length or 20
        self.outgoing_packet_length = max_packet_size or characteristic.max_length or 20
        characteristic._buffers.append(self)

    def _feed(self, data):
        self._packets.append(bytes(data))
        if len(self._packets) > self._size:
            self._packets.pop(0)

    def readinto(self, buf):
        _obj._poll()
        if not self._packets:
            return 0
        p = self._packets.pop(0)
        buf[:len(p)] = p
        return len(p)

    def write(self, data, *, header=None):
        payload = (bytes(header) if header else b"") + bytes(data)
        self._ch.value = payload
        return len(payload)

    def deinit(self):
        if self in self._ch._buffers:
            self._ch._buffers.remove(self)


class Connection:
    def __init__(self, conn, peer, role):
        self._conn, self._peer, self._role = conn, peer, role
        self._connected = True
        self.paired = False
        self._interval = 15.0
        self.max_packet_length = 20
        self._remote_services = []

    @property
    def connected(self):
        _obj._poll()
        return self._connected

    @property
    def connection_interval(self):
        return self._interval

    @connection_interval.setter
    def connection_interval(self, value):
        self._interval = float(value)

    def pair(self, *, bond=True):
        self.paired = True

    def disconnect(self):
        if self._connected:
            _req("disconnect", conn=self._conn)
            self._connected = False
            _obj._drop(self)

    def discover_remote_services(self, service_uuids_whitelist=None):
        if self._role != "central":
            raise RoleError("Not connected as a central")
        wanted = {u._key() for u in service_uuids_whitelist} if service_uuids_whitelist else None
        out = []
        for s in _req("discover", conn=self._conn)["services"]:
            if wanted is not None and s["uuid"] not in wanted:
                continue
            svc = Service(_uuid_from_key(s["uuid"]), _remote=self)
            for c in s["chars"]:
                svc._chars.append(Characteristic(svc, _uuid_from_key(c["uuid"]), c["props"], 20, c.get("value", []), True))
            out.append(svc)
        self._remote_services = out
        return tuple(out)


class Adapter:
    def __init__(self, *, uart=_MISSING, rts=_MISSING, cts=_MISSING, _native=False):
        if not _native:
            if _NATIVE:
                raise NotImplementedError("Cannot create a new Adapter; use _bleio.adapter;")
            # The HCI binding's arguments (shared-bindings/_bleio/Adapter.c: keyword-only, required, type-checked).
            import busio
            import digitalio
            for name, obj, typ in (("uart", uart, busio.UART), ("rts", rts, digitalio.DigitalInOut),
                                   ("cts", cts, digitalio.DigitalInOut)):
                if obj is _MISSING:
                    raise TypeError("'%s' argument required" % name)
                if not isinstance(obj, typ):
                    raise TypeError("%s must be of type %s, not %s" % (name, typ.__name__, type(obj).__name__))
        global _obj  # noqa: PLW0603
        if not _native and _obj is not None:
            raise RuntimeError("Too many Adapters")         # (common_hal_bleio_allocate_adapter_or_raise)
        _obj = self
        self._hci = None if _native else (uart, rts, cts)   # (an HCI adapter's UART and pins; the air is the same)
        self._hello = None
        self._local_services = []
        self._connections = []
        self._advertising = False
        self._name = None
        self.enabled = True

    def _hci_timeout(self):
        # No co-processor answering: hci.c's one-second waits and its errors; CTS is active low, so high means the
        # request never goes out.
        time.sleep(1)
        if self._hci[2].value:
            raise BluetoothError("Timeout waiting to write HCI request")
        raise BluetoothError("Timeout waiting for HCI response")

    def _id(self):
        if self._hello is None and self._hci is not None:
            # An HCI adapter's co-processor must be up in Bluetooth mode (an AirLift reset with CS low), else hci.c's
            # timeouts.
            if not _req("hci_ready").get("ready"):
                self._hci_timeout()
        if self._hello is None:
            self._hello = _req("hello")
        return self._hello

    @property
    def address(self):
        return Address(bytes(reversed(bytes(self._id()["address"]))), Address.RANDOM_STATIC)

    @property
    def name(self):
        return self._name or self._id()["name"]

    @name.setter
    def name(self, value):
        self._name = str(value)
        self._id()
        _req("name", name=self._name)

    def _publish(self):
        self._id()
        _req("publish", services=[{"uuid": s.uuid._key(), "chars": [
            {"uuid": c.uuid._key(), "props": c.properties, "value": _list(c._value)} for c in s._chars]}
            for s in self._local_services])

    def _poll(self):
        if self._hello is None:
            return
        r = _req("poll")
        for ev in r["events"]:
            kind = ev["ev"]
            if kind == "connected":
                self._connections.append(Connection(ev["conn"], ev["peer"], "peripheral"))
                self._advertising = False
            elif kind == "disconnected":
                for c in self._connections:
                    if c._conn == ev["conn"]:
                        c._connected = False
                self._connections = [c for c in self._connections if c._connected]
            elif kind == "written":
                for s in self._local_services:
                    if s.uuid._key() == ev["service"]:
                        for ch in s._chars:
                            if ch.uuid._key() == ev["char"]:
                                ch._arrived(ev["data"])
            elif kind == "notified":
                for c in self._connections:
                    if c._conn == ev["conn"]:
                        for s in c._remote_services:
                            if s.uuid._key() == ev["service"]:
                                for ch in s._chars:
                                    if ch.uuid._key() == ev["char"]:
                                        ch._arrived(ev["data"])

    def _drop(self, conn):
        if conn in self._connections:
            self._connections.remove(conn)

    def start_advertising(self, data, *, scan_response=None, connectable=True, anonymous=False, timeout=0,
                          interval=0.1, tx_power=0, directed_to=None):
        self._id()
        _req("advertise", data=_list(data), scan_response=_list(scan_response), connectable=connectable)
        self._advertising = True

    def stop_advertising(self):
        if self._hello is not None:
            _req("stop_advertising")
        self._advertising = False

    @property
    def advertising(self):
        self._poll()
        return self._advertising

    def start_scan(self, prefixes=b"", *, buffer_size=512, extended=False, timeout=None, interval=0.1,
                   window=0.1, minimum_rssi=-80, active=True):
        self._id()
        self._scanning = True
        end = None if timeout is None else time.monotonic() + timeout
        while self._scanning and (end is None or time.monotonic() < end):
            for e in _req("scan")["entries"]:
                entry = ScanEntry(e)
                if entry.rssi >= minimum_rssi and entry.matches(prefixes, match_all=False):
                    yield entry
                # An active scan also hears the scan response (the name, usually),
                # as its own entry, as on a board.
                if active and e.get("scan_response"):
                    sr = ScanEntry(dict(e, data=e["scan_response"]))
                    sr.scan_response = True
                    if sr.rssi >= minimum_rssi and sr.matches(prefixes, match_all=False):
                        yield sr
            time.sleep(interval)

    def stop_scan(self):
        self._scanning = False

    @property
    def connected(self):
        self._poll()
        return bool(self._connections)

    @property
    def connections(self):
        self._poll()
        return tuple(self._connections)

    def connect(self, address, *, timeout):
        self._id()
        for e in _req("scan")["entries"]:
            if bytes(reversed(bytes(e["address"]))) == address.address_bytes:
                c = Connection(_req("connect", peer=e["id"])["conn"], e["id"], "central")
                self._connections.append(c)
                return c
        raise ConnectionError("Failed to connect: timeout")

    def erase_bonding(self):
        pass


adapter = Adapter(_native=True) if _NATIVE else None


def set_adapter(new_adapter):
    global adapter  # noqa: PLW0603
    if _NATIVE:
        raise NotImplementedError("Read-only")              # (the binding, on native builds)
    if new_adapter is not None and not isinstance(new_adapter, Adapter):
        raise TypeError("adapter must be of type Adapter or None, not %s" % type(new_adapter).__name__)
    adapter = new_adapter
