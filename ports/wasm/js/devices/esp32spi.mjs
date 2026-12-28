// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/esp32spi.mjs — an ESP32 "AirLift" Wi-Fi coprocessor running
// Adafruit's NINA firmware, on SPI with its chip select, BUSY ("ready") and
// RESET pins, as adafruit_esp32spi talks to it (PyPortal, MatrixPortal M4,
// Metro M4 AirLift, AirLift FeatherWing...).
//
// The handshake: BUSY is low while the ESP32 is idle; selecting it (CS low)
// raises BUSY as an acknowledgement; deselecting it after a command lowers
// BUSY once the reply is ready (later, for a lookup still in progress).
// Commands are [0xE0, cmd, n, (len, bytes)..., 0xEE] padded to 4 bytes; a
// reply is [0xE0, cmd|0x80, n, (len, bytes)..., 0xEE].
//
// The network is the simulator's network bridge (js/net/bridge.mjs):
// off by default, so the ESP32 finds no networks (connect: "No such ssid");
// on, it joins a simulated access point and its sockets (TCP, TLS, UDP) are
// the bridge's, with its allow and deny lists and its log.  A TCP server
// (START_SERVER_TCP) is the bridge's listening socket: its visitors (the page,
// MCP, a test) are the clients AVAIL_DATA_TCP on it accepts, each on the
// lowest free socket, as nina-fw's availDataTcp gives them.

const START = 0xE0, END = 0xEE, ERR = 0xEF, REPLY = 0x80;
const WL = { IDLE: 0, NO_SSID: 1, SCAN_COMPLETED: 2, CONNECTED: 3, CONNECT_FAILED: 4, DISCONNECTED: 6 };
const SOCKET = { CLOSED: 0, LISTEN: 1, SYN_SENT: 2, ESTABLISHED: 4 };
const LEN16_COMMANDS = new Set([0x40, 0x41, 0x44, 0x45, 0x46]);   // parameters with 16-bit lengths
const enc = new TextEncoder(), dec = new TextDecoder();
// A lookup still unanswered after this long with the host given no turn since it began: the board is waiting for it
// in C that can't pause (CircuitPython's _airlift transport, on a host without JSPI), so the answer can't arrive.
const STUCK_MS = 300;
// How long an answer is kept for the same name (lwIP's DNS table on the ESP32 keeps its answers for their TTL).
const DNS_KEEP_MS = 60000;

export class Esp32Spi {
    // maxSockets: the firmware's sockets (nina-fw 1.7 on an ESP32: 10; 3.x on an ESP32-C6: 6, CONFIG_LWIP_MAX_SOCKETS).
    // irq: the firmware drives gpio0 (the board's ESP_IRQ) after each command and as data arrives, high while a socket
    // has data to read (nina-fw 3.x's updateGpio0Pin).
    constructor({ cs, busy, reset, gpio0 = null, clock = null, uartTx = null, uartRx = null, firmware = '1.7.7', maxSockets = 10, mac = null,
        irq = false } = {}) {
        // uartTx / uartRx: the board's pins to the ESP32's UART (ESP_TX, ESP_RX), for its BLE mode.
        this.uartTxPin = uartTx;
        this.uartRxPin = uartRx;
        this.mode = 'wifi';
        this.csLevel = 1;
        this.csPin = cs;                // for HardwareBus SPI routing
        this.clockPin = clock ?? undefined;
        this.busyPin = busy;
        this.resetPin = reset;
        this.gpio0Pin = gpio0;
        this.firmware = firmware;
        this.maxSockets = maxSockets;
        this.irq = irq;
        this.mac = mac || [0x24, 0x0A, 0xC4, 0x12, 0x34, 0x56];
        this.powerOn();
    }

    powerOn() {
        // A reset drops the firmware's sockets and servers: the bridge's ends of them close.
        for (const s of this.sockets?.values() || []) if (s.id !== null && s.id !== undefined) this._net?.close(s.id);
        this.status = WL.IDLE;
        this.ssid = '';
        this.rx = [];
        this.tx = [];
        this.busy = 0;
        this.sockets = new Map();       // socket number -> {id (bridge handle), mode, udpOut}
        this.dns = null;                // a lookup in progress: {id, name, at, turn}
        this.resolved = [0, 0, 0, 0];   // the last lookup's address (GET_HOST_BY_NAME)
        this.lookups = new Map();       // name -> {id, at}: the lookups made, whose answers serve the same name again
        this.pending = null;            // a reply waiting on the network
        this.log = [];
        this.irqLevel = 0;
        this._drive();
    }

    attach(bus) { this._bus = bus; this._drive(); }

    get _net() { return this._bus?.network || null; }

    _drive() {
        if (!this._bus) return;
        this._bus.drivePin(this.busyPin, this.busy);
        if (this.irq && this.gpio0Pin !== null) this._bus.drivePin(this.gpio0Pin, this.irqLevel);
    }

    // After a command: high while one of the sockets has bytes to read, or a server a client waiting.
    _updateIrq() {
        const net = this._net;
        this.irqLevel = net && [...this.sockets.values()].some((s) => s.id !== null && (s.server ? net.waiting(s.id) > 0 : net.available(s.id) > 0)) ? 1 : 0;
    }

    onUartWrite(tx, bytes) { if (tx === this.uartTxPin) this.uartLog = (this.uartLog || 0) + bytes.length; }   // HCI from the board: not needed

    onPinChanged(pin, value) {
        if (pin === this.resetPin && value === 0) { this.powerOn(); return; }
        if (pin === this.resetPin && value === 1) {
            // Out of reset: CS low means Bluetooth (adafruit_airlift's
            // reset(ESP32.BLUETOOTH)), high Wi-Fi.  It prints its boot messages
            // on its UART, which adafruit_airlift waits for; in BLE mode its UART
            // then speaks HCI, which the _bleio stand-in doesn't need.
            this.mode = this.csLevel === 0 ? 'ble' : 'wifi';
            if (this.uartRxPin !== null && this._bus) {
                this._bus.uartFeed(this.uartRxPin, enc.encode('ets Jun  8 2016 00:22:57\r\n\r\nrst:0x1 (POWERON_RESET),boot:0x13 (SPI_FAST_FLASH_BOOT)\r\n' +
                    (this.mode === 'ble' ? 'Bluetooth HCI over UART\r\n' : 'NINA firmware ' + this.firmware + '\r\n')));
            }
            return;
        }
        if (pin === this.csPin) this.csLevel = value;
        if (pin !== this.csPin) return;
        if (value === 0) {              // selected: acknowledge
            this.busy = 1;
        } else {                        // deselected: a command is complete, or a reply was read
            if (this.rx.length) {
                const cmd = this.rx;
                this.rx = [];
                this._handle(cmd);
                if (this.irq) this._updateIrq();
            } else {
                this.tx = [];
            }
            this.busy = this.pending ? 1 : 0;
        }
        this._drive();
    }

    tick() {
        if (this.pending && this.pending()) { this.pending = null; this.busy = 0; }
        if (this.irq) this._updateIrq();          // (nina-fw also updates it when the network delivers data)
        this._drive();
    }

    spiTransfer(out, len) {
        if (out) { for (const b of out) this.rx.push(b); return null; }
        const r = new Uint8Array(len).fill(0xFF);
        for (let i = 0; i < len && this.tx.length; i++) r[i] = this.tx.shift();
        return r;
    }

    // ── commands ──

    _reply(cmd, params, { len16 = false } = {}) {
        const out = [START, cmd | REPLY, params.length];
        for (const p of params) {
            const bytes = typeof p === 'string' ? [...enc.encode(p)] : [...p];
            if (len16) out.push(bytes.length >> 8);
            out.push(bytes.length & 0xFF, ...bytes);
        }
        out.push(END);
        this.tx = out;
    }

    _parse(bytes) {
        if (bytes[0] !== START) return null;
        const cmd = bytes[1], n = bytes[2], len16 = LEN16_COMMANDS.has(cmd), params = [];
        let i = 3;
        for (let k = 0; k < n; k++) {
            let len = bytes[i++];
            if (len16) len = (len << 8) | bytes[i++];
            params.push(Uint8Array.from(bytes.slice(i, i + len)));
            i += len;
        }
        return { cmd, params };
    }

    _online() { return Boolean(this._net?.enabled); }

    _handle(bytes) {
        const c = this._parse(bytes);
        if (!c) { this.tx = [ERR]; return; }
        const { cmd, params } = c, p = params, net = this._net;
        const ok = () => this._reply(cmd, [[1]]);
        const sock = (b) => this.sockets.get(b?.[0]);
        switch (cmd) {
        case 0x37: return this._reply(cmd, [this.firmware + '\0']);                 // firmware version
        case 0x20: return this._reply(cmd, [[this.status]]);                        // connection status
        case 0x22: return this._reply(cmd, [this.mac.slice().reverse()]);          // MAC (the firmware sends it reversed)
        case 0x10: case 0x11: {                                                     // join a network
            this.ssid = dec.decode(p[0]);
            if (this._online()) { this.status = WL.CONNECTED; net.log(`ESP32 joined "${this.ssid}" (simulated access point)`); }
            else this.status = WL.NO_SSID;
            return ok();
        }
        case 0x30: this.status = WL.DISCONNECTED; return ok();                     // disconnect
        case 0x21: return this.status === WL.CONNECTED                              // IP, netmask, gateway
            ? this._reply(cmd, [[192, 168, 4, 3], [255, 255, 255, 0], [192, 168, 4, 1]])
            : this._reply(cmd, [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
        case 0x23: return this._reply(cmd, [this.status === WL.CONNECTED ? this.ssid : '']);
        case 0x24: return this._reply(cmd, [[0x01, 0x00, 0x5E, 0x00, 0x00, 0x02]]);
        case 0x25: return this._reply(cmd, [[0xD0, 0xFF, 0xFF, 0xFF]]);           // RSSI -48, little-endian int32
        case 0x26: return this._reply(cmd, [[4]]);                                  // WPA2
        case 0x36: return ok();                                                     // start a scan
        case 0x27: return this._reply(cmd, this._online() ? [this.ssid || 'simulated-ap'] : []);
        case 0x32: return this._reply(cmd, [[0xD0, 0xFF, 0xFF, 0xFF]]);
        case 0x33: return this._reply(cmd, [[4]]);
        case 0x3C: return this._reply(cmd, [[0x01, 0x00, 0x5E, 0x00, 0x00, 0x02]]);
        case 0x3D: return this._reply(cmd, [[6]]);
        case 0x14: case 0x15: case 0x16: case 0x1A: case 0x50: case 0x51: case 0x52: return ok();
        case 0x53: return this._reply(cmd, [[0]]);
        case 0x54: return this._reply(cmd, [[0, 0]]);
        case 0x3B: {                                                                // time (NTP), little-endian
            const t = Math.floor(Date.now() / 1000);
            return this._reply(cmd, [[t & 255, (t >> 8) & 255, (t >> 16) & 255, (t >>> 24) & 255]]);
        }
        case 0x3E: return this._reply(cmd, [[20, 0]]);                             // ping: 20 ms
        case 0x34: {                                                                // look a name up
            // As nina-fw's reqHostByName: the lookup is done before the reply (BUSY stays high meanwhile), which says
            // whether it worked (1) or not (0); GET_HOST_BY_NAME then gives the address.
            const name = dec.decode(p[0]);
            if (!net || this.status !== WL.CONNECTED) { this.resolved = [0, 0, 0, 0]; return this._reply(cmd, [[0]]); }
            if (/^\d+\.\d+\.\d+\.\d+$/.test(name)) { this.resolved = name.split('.').map(Number); return ok(); }
            // An answer to the same name kept from before (one that came after a stand-in address was given too).
            const kept = this.lookups.get(name);
            const keptResult = kept && Date.now() - kept.at < DNS_KEEP_MS ? net.result(kept.id) : null;
            const d = keptResult && !keptResult.error ? { id: kept.id, name, at: Date.now(), turn: false }
                : { id: net.resolve(name), name, at: Date.now(), turn: false };
            if (d.id !== kept?.id) this.lookups.set(name, { id: d.id, at: d.at });
            setTimeout(() => { d.turn = true; }, 0);     // (runs once the host gets a turn: a frame's end, a suspension)
            const answer = () => {
                const r = net.result(d.id);
                if (!r) return null;
                if (r.error) return 0;
                // The real address, remembered with its name: a socket opened to it is opened by name, so the
                // bridge's lists and TLS see the name.  (The fetch backend answers 0.0.0.0: then a stand-in address.)
                const ip = r.addrs[0] && r.addrs[0] !== '0.0.0.0' ? r.addrs[0].split('.').map(Number) : this._mapName(d.name);
                (this._ipNames ||= new Map()).set(ip.join('.'), d.name);
                this.resolved = ip;
                return 1;
            };
            const now = answer();
            if (now !== null) return this._reply(cmd, [[now]]);
            this.dns = d;
            this.pending = () => {
                let a = answer();
                if (a === null && !d.turn && Date.now() - d.at > STUCK_MS) {
                    // The board waits in C that can't pause, on a host without JSPI: the answer can't come while it
                    // waits.  A stand-in address instead, whose connections go by name (the bridge looks it up then).
                    const ip = this._mapName(d.name);
                    (this._ipNames ||= new Map()).set(ip.join('.'), d.name);
                    this.resolved = ip;
                    net.log(`lookup ${d.name}: answered with a stand-in address, ${ip.join('.')} (the board waits for it in C, and this host, without JSPI, can't let the lookup finish meanwhile); connections to it go by name`);
                    a = 1;
                }
                if (a === null) return false;
                this._reply(cmd, [[a]]);
                this.dns = null;
                return true;
            };
            return undefined;
        }
        case 0x35: return this._reply(cmd, [this.resolved]);                       // the last lookup's address
        case 0x3F: {                                                                // the first socket not in use (not reserved: it's taken when opened)
            for (let s = 0; s < this.maxSockets; s++) if (!this.sockets.has(s)) return this._reply(cmd, [[s]]);
            return this._reply(cmd, [[255]]);
        }
        case 0x2D: {                                                                // open a client socket
            // 4 parameters (ip, port, socket, mode) or 5 (name, ip, port, socket, mode)
            const [host, port, sn, mode] = p.length === 5
                ? [dec.decode(p[0]), (p[2][0] << 8) | p[2][1], p[3][0], p[4][0]]
                : [this._unmapIp(p[0]), (p[1][0] << 8) | p[1][1], p[2][0], p[3][0]];
            const s = this.sockets.get(sn) || {};
            if (!net || this.status !== WL.CONNECTED) { s.id = null; this.sockets.set(sn, s); return this._reply(cmd, [[1]]); }
            s.mode = mode;
            s.id = net.open(mode === 1 ? 'udp' : 'tcp', host, port, mode === 2, mode === 2 ? host : null);
            s.udpOut = [];
            this.sockets.set(sn, s);
            return ok();
        }
        case 0x2F: case 0x29: {                                                    // socket state
            const s = sock(p[0]);
            if (!s || s.id === null || !net) return this._reply(cmd, [[SOCKET.CLOSED]]);
            if (s.server) return this._reply(cmd, [[cmd === 0x29 ? SOCKET.LISTEN : SOCKET.CLOSED]]);
            const st = net.state(s.id);
            return this._reply(cmd, [[st === 0 ? SOCKET.SYN_SENT : st === 1 ? SOCKET.ESTABLISHED : SOCKET.CLOSED]]);
        }
        case 0x2B: {                                                                // bytes available
            const s = sock(p[0]);
            if (s?.server) {
                // A server's: a client waiting is accepted onto the lowest free socket, whose number is the
                // reply; 255 while none waits (or no socket is free, and the client waits on).
                let free = -1;
                for (let n = 0; n < this.maxSockets; n++) if (!this.sockets.has(n)) { free = n; break; }
                const c = net && free >= 0 && net.waiting(s.id) > 0 ? net.accept(s.id) : -1;
                if (c < 0) return this._reply(cmd, [[255, 0]]);
                this.sockets.set(free, { id: c, mode: 0, udpOut: [], inbound: true });
                return this._reply(cmd, [[free, 0]]);
            }
            const n = s && s.id !== null && net ? Math.min(65535, net.available(s.id)) : 0;
            return this._reply(cmd, [[n & 255, n >> 8]]);
        }
        case 0x45: {                                                                // read
            const s = sock(p[0]);
            const want = p[1] ? p[1][0] | (p[1][1] << 8) : 0;
            const data = s && s.id !== null && net ? net.recv(s.id, want || 64) : new Uint8Array(0);
            return this._reply(cmd, [data], { len16: true });
        }
        case 0x44: {                                                                // write (TCP)
            const s = sock(p[0]);
            if (!s || s.id === null || !net) return this._reply(cmd, [[0]]);
            const n = Math.max(0, net.send(s.id, p[1]));
            return this._reply(cmd, [[n & 255, n >> 8]]);           // (nina-fw's sendDataTcp: the count, 16 bits)
        }
        case 0x46: {                                                                // write (UDP, buffered)
            const s = sock(p[0]);
            if (s) s.udpOut.push(...p[1]);
            return this._reply(cmd, [[p[1].length ? 1 : 0]]);
        }
        case 0x39: {                                                                // send the UDP packet
            const s = sock(p[0]);
            if (!s || s.id === null || !net) return this._reply(cmd, [[0]]);
            net.send(s.id, Uint8Array.from(s.udpOut));
            s.udpOut = [];
            return ok();
        }
        case 0x2A: return ok();                                                     // data sent
        case 0x2E: {                                                                // close
            const s = sock(p[0]);
            if (s?.id !== null && s?.id !== undefined && net) net.close(s.id);
            this.sockets.delete(p[0]?.[0]);
            return ok();
        }
        case 0x28: {                                                                // start a server
            // 3 parameters (port, socket, mode) or 4 (a multicast address first, for UDP): TCP only here.
            const q = p.length === 4 ? p.slice(1) : p;
            const port = (q[0][0] << 8) | q[0][1], sn = q[1][0], mode = q[2][0];
            if (!net || this.status !== WL.CONNECTED || mode !== 0 || net.listening().includes(port)) return this._reply(cmd, [[0]]);
            const id = net.listen(port);
            if (id < 0) return this._reply(cmd, [[0]]);
            this.sockets.set(sn, { id, mode, udpOut: [], server: true, port });
            return ok();
        }
        case 0x3A: {                                                                // the remote end's address and port
            const s = sock(p[0]);
            const peer = s?.inbound && net ? net.peer(s.id) : null;
            const ip = peer ? peer.host.split('.').map(Number) : [0, 0, 0, 0], port = peer ? peer.port : 0;
            return this._reply(cmd, [ip, [port & 255, port >> 8]]);
        }
        default:
            this.tx = [ERR];
            return undefined;
        }
    }

    // Stand-in addresses 10.73.x.y for names whose real address isn't known
    // (the fetch backend), mapping back to the name.
    _mapName(name) {
        this._names ||= [];
        let i = this._names.indexOf(name);
        if (i < 0) { this._names.push(name); i = this._names.length - 1; }
        return [10, 73, (i >> 8) & 255, i & 255];
    }

    _unmapIp(b) {
        const ip = [...b].join('.');
        return this._ipNames?.get(ip) || ip;
    }
}
