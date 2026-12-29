# The network modules' API, values and messages (wifi, socketpool, ssl, ipaddress, mdns), printed the same way on a
# simulated board (sim_tests/net/test_net_api.mjs) and on a real one, to compare.  On a real board: copy it to
# CIRCUITPY, stop the program (Ctrl+C) and type `import net_api_probe` at the >>> prompt.  It reads what it can and
# provokes only errors raised before the radio acts: it joins no network, sets no MAC, starts no monitor mode, and
# prints no network names or addresses.  A web workflow connection (settings.toml) can stay up meanwhile.
import gc
import os

gc.collect()
before = gc.mem_free()
import wifi
import socketpool
import ssl
import ipaddress
try:
    import mdns
except ImportError:
    mdns = None
gc.collect()
print("heap taken by the imports:", before - gc.mem_free())

esp = "ESP" in os.uname().machine.upper()
radio = wifi.radio
pool = socketpool.SocketPool(radio)


def names(label, obj):
    print("names", label + ":", " ".join(n for n in sorted(dir(obj)) if not n.startswith("_")))


def show(label, fn):
    try:
        print(label + ":", fn())
    except Exception as e:
        print(label + ": " + type(e).__name__ + " " + repr(e.args))


def setter(obj, name, value):
    return lambda: setattr(obj, name, value)


for label, obj in (("wifi", wifi), ("wifi.Radio", wifi.Radio), ("wifi.Network", wifi.Network),
                   ("wifi.AuthMode", wifi.AuthMode), ("wifi.PowerManagement", wifi.PowerManagement),
                   ("wifi.Packet", wifi.Packet), ("wifi.Monitor", wifi.Monitor),
                   ("socketpool", socketpool), ("socketpool.SocketPool", socketpool.SocketPool),
                   ("socketpool.Socket", socketpool.Socket), ("a socket", pool.socket()),
                   ("ssl", ssl), ("ssl.SSLContext", ssl.SSLContext),
                   ("an SSL socket", ssl.create_default_context().wrap_socket(pool.socket())),
                   ("ipaddress", ipaddress), ("ipaddress.IPv4Address", ipaddress.IPv4Address)):
    names(label, obj)
if mdns:
    names("mdns", mdns)
    names("mdns.Server", mdns.Server)
    names("mdns.RemoteService", mdns.RemoteService)

# wifi: values
print("radio enabled, connected:", radio.enabled, radio.connected)
show("radio.version", lambda: radio.version)
show("radio.tx_power", lambda: (type(radio.tx_power).__name__, radio.tx_power))
show("radio.power_management", lambda: radio.power_management)
show("AuthMode.WPA2, PowerManagement.MIN, Packet.CH", lambda: (wifi.AuthMode.WPA2, wifi.PowerManagement.MIN,
                                                                 wifi.Packet.CH))
show("type(AuthMode.WPA2) is AuthMode", lambda: type(wifi.AuthMode.WPA2) is wifi.AuthMode)
show("mac types and lengths", lambda: (type(radio.mac_address).__name__, len(radio.mac_address),
                                       type(radio.mac_address_ap).__name__, len(radio.mac_address_ap)))
show("mac_address_ap - mac_address (last byte)", lambda: radio.mac_address_ap[5] - radio.mac_address[5])
show("hostname type", lambda: type(radio.hostname).__name__)
show("wifi.Station", lambda: wifi.Station)
show("stations_ap with no access point", lambda: radio.stations_ap)
show("ap_active, ap_info with no access point", lambda: (radio.ap_active, radio.addresses_ap))

# wifi: refusals made before the radio acts
show("hostname = ''", setter(radio, "hostname", ""))
show("hostname = '-x'", setter(radio, "hostname", "-x"))
show("hostname = 'a_b'", setter(radio, "hostname", "a_b"))
show("hostname = 64 letters", setter(radio, "hostname", "a" * 64))
show("hostname = 5", setter(radio, "hostname", 5))
show("mac_address = 5 bytes", setter(radio, "mac_address", b"12345"))
show("power_management = 1", setter(radio, "power_management", 1))
show("power_management = UNKNOWN", setter(radio, "power_management", wifi.PowerManagement.UNKNOWN))
show("dns = two addresses", setter(radio, "dns", ("1.1.1.1", "8.8.8.8")))
show("connect()", lambda: radio.connect())
show("connect('')", lambda: radio.connect(""))
show("connect(33 letters)", lambda: radio.connect("x" * 33))
show("connect('x', 'short')", lambda: radio.connect("x", "short"))
show("connect('x', 64 non-hex)", lambda: radio.connect("x", "g" * 64))
show("connect('x', bssid=5 bytes)", lambda: radio.connect("x", bssid=b"12345"))
show("connect('x', network=5)", lambda: radio.connect(network=5))
show("connect('x', channel='a')", lambda: radio.connect("x", channel="a"))
show("start_scanning_networks(start_channel=0)", lambda: radio.start_scanning_networks(start_channel=0))
show("start_ap('')", lambda: radio.start_ap(""))
show("start_ap('x', authmode=('WPA2',))", lambda: radio.start_ap("x", "password1", authmode=("WPA2",)))
show("start_ap('x', 'password1', authmode=(OPEN,))",
     lambda: radio.start_ap("x", "password1", authmode=(wifi.AuthMode.OPEN,)))
show("wifi.Network()", lambda: wifi.Network())
show("wifi.AuthMode()", lambda: wifi.AuthMode())
if not esp:
    show("wifi.Monitor()", lambda: wifi.Monitor())


# A scan run to its end, then another without stop_scanning_networks() (the RP2 ends a scan with its last network,
# the ESP at stop): only whether it was refused is printed, not what was found.
def scan_twice():
    if not radio.enabled:
        return "radio off"
    for _ in radio.start_scanning_networks():
        pass
    try:
        radio.start_scanning_networks()
        return "allowed"
    except RuntimeError as e:
        return "RuntimeError " + repr(e.args)
    finally:
        radio.stop_scanning_networks()


show("a second scan after the first ran out", scan_twice)

# socketpool
show("constants", lambda: (pool.AF_INET, pool.AF_INET6, pool.SOCK_STREAM, pool.SOCK_DGRAM, pool.SOCK_RAW,
                           pool.SOL_SOCKET, pool.SO_REUSEADDR, pool.TCP_NODELAY, pool.IPPROTO_IP, pool.IPPROTO_ICMP,
                           pool.IPPROTO_TCP, pool.IPPROTO_UDP, pool.IPPROTO_IPV6, pool.IPPROTO_RAW,
                           pool.IP_MULTICAST_TTL, pool.EAI_NONAME))
show("getaddrinfo('1.2.3.4', 80)", lambda: pool.getaddrinfo("1.2.3.4", 80))
show("getaddrinfo('1.2.3.4', 80, 0, SOCK_DGRAM)", lambda: pool.getaddrinfo("1.2.3.4", 80, 0, pool.SOCK_DGRAM))
show("getaddrinfo('1.2.3.4', 80, proto=0)", lambda: pool.getaddrinfo("1.2.3.4", 80, proto=0))
s = pool.socket()
show("socket type", lambda: s.type)
show("socket.listen()", lambda: s.listen())
show("socket.send() unconnected", lambda: s.send(b"x"))
show("socket.sendall() unconnected", lambda: s.sendall(b"x"))
show("socket.recv_into(4 bytes, 8)", lambda: s.recv_into(bytearray(4), 8))
show("socket.recv_into(0 bytes)", lambda: s.recv_into(bytearray(0)))
show("socket.bind(('', -1))", lambda: s.bind(("", -1)))
show("socket.connect(('1.2.3.4',))", lambda: s.connect(("1.2.3.4",)))
show("socket.connect(address=...)", lambda: s.connect(address=("1.2.3.4", 1)))
s.close()
show("socket.send() closed", lambda: s.send(b"x"))
show("socket.recv_into() closed", lambda: s.recv_into(bytearray(4)))
show("socket.accept() closed", lambda: s.accept())
show("pool.socket(AF_INET, 99)", lambda: type(pool.socket(pool.AF_INET, 99)).__name__)

# ssl
ctx = ssl.create_default_context()
show("check_hostname", lambda: ctx.check_hostname)
show("load_verify_locations(cafile='x')", lambda: ctx.load_verify_locations(cafile="x"))
show("load_verify_locations(capath='x')", lambda: ctx.load_verify_locations(capath="x"))
show("wrap_socket(UDP)", lambda: ctx.wrap_socket(pool.socket(pool.AF_INET, pool.SOCK_DGRAM)))
show("wrap_socket(server_side=True, server_hostname='x')",
     lambda: ctx.wrap_socket(pool.socket(), server_side=True, server_hostname="x"))
show("wrap_socket(sock, True)", lambda: ctx.wrap_socket(pool.socket(), True))
show("SSL socket type", lambda: type(ctx.wrap_socket(pool.socket())).__name__)

# ipaddress
show("IPv4Address(0x7F000001)", lambda: str(ipaddress.IPv4Address(0x7F000001)))
show("ip_address(0x0100007F)", lambda: str(ipaddress.ip_address(0x0100007F)))
show("ip_address(-1)", lambda: str(ipaddress.ip_address(-1)))
show("ip_address(0xC0A80001)", lambda: str(ipaddress.ip_address(0xC0A80001)))
show("repr(ip_address('1.2.3.4'))", lambda: repr(ipaddress.ip_address("1.2.3.4")))
show("ip_address(' 1.2.3.4 ')", lambda: str(ipaddress.ip_address(" 1.2.3.4 ")))
show("ip_address('1.2.3')", lambda: ipaddress.ip_address("1.2.3"))
show("ip_address('1.2.3.256')", lambda: ipaddress.ip_address("1.2.3.256"))
show("ip_address(b'1234')", lambda: ipaddress.ip_address(b"1234"))
show("IPv4Address(b'1234')", lambda: str(ipaddress.IPv4Address(b"1234")))
show("IPv4Address(b'123')", lambda: ipaddress.IPv4Address(b"123"))
show("IPv4Address(1.5)", lambda: ipaddress.IPv4Address(1.5))
show("IPv4Address(ip_address('1.2.3.4'))", lambda: ipaddress.IPv4Address(ipaddress.ip_address("1.2.3.4")))
show("ip_address('1.2.3.4') == '1.2.3.4'", lambda: ipaddress.ip_address("1.2.3.4") == "1.2.3.4")
show("packed", lambda: ipaddress.ip_address("1.2.3.4").packed)

# mdns: the server a program gets (the web workflow's while it has one, on either port)
if mdns:
    show("mdns.Server(object())", lambda: mdns.Server(object()))

    def servers():
        a = mdns.Server(radio)
        try:
            b = mdns.Server(radio)
        except RuntimeError as e:
            a.deinit()
            return "second: RuntimeError " + repr(e.args)
        same = a is b
        own = a.instance_name == a.hostname
        if not same:
            a.deinit()
            b.deinit()
        return "second: allowed, same object %s, instance name is the hostname %s" % (same, own)

    show("two mdns.Server(wifi.radio)", servers)
print("done")
