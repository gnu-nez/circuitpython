// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// port/hw_imports.h — the hardware bus between C (the microcontroller) and
// JS (everything outside it).  Each call is synchronous: the JS host runs
// the device model and returns before C continues, so devices see the same
// order of bus traffic and pin changes as on real hardware.
//
//   hw.i2c_transfer  one I2C transaction: START, address, `out_len` bytes
//                    written, then (repeated START) `in_len` bytes read, STOP.
//                    Returns 0, or a negative errno: -MP_ENODEV when no
//                    device acknowledges the address, -MP_EIO on a data NACK.
//                    out_len == in_len == 0 is an address probe.
//   hw.spi_transfer  `len` bytes clocked on the SPI bus whose clock pin is
//                    `bus`.  `out` may be NULL (send `fill` bytes); `in` may
//                    be NULL (discard what comes back).  The JS host delivers
//                    the bytes to whichever device's chip-select pin is low.
//
//   hw.pixels        neopixel_write(): the bytes clocked out on `pin`
//                    (GRB or GRBW per pixel), for the strip model on it.
//   hw.pin_update    called before C reads an input pin, so device models can
//                    bring time-dependent outputs (a BUSY line that drops after
//                    the refresh time) up to date even while C is busy-waiting
//                    and JS gets no frame.
//
// Bus ids are pin numbers (I2C: SCL, SPI: clock), so several buses can
// coexist.  Pin levels are shared through the /hal/gpio slots in port_mem;
// C output changes also reach JS synchronously via ffi.notify.

#pragma once

#include <stdint.h>

__attribute__((import_module("hw"), import_name("i2c_transfer")))
int32_t hw_i2c_transfer(uint32_t bus, uint32_t addr,
    const uint8_t *out, uint32_t out_len, uint8_t *in, uint32_t in_len);

__attribute__((import_module("hw"), import_name("spi_transfer")))
void hw_spi_transfer(uint32_t bus, const uint8_t *out, uint8_t *in,
    uint32_t len, uint32_t fill);

// The logic analyzer's directives in comments (js/analyzer/directives.mjs): code.py's source goes
// to JavaScript before it's compiled (supervisor/compile.c); the length of the rewritten source
// comes back (-1: unchanged), then the source itself; __logic__("line|command|argument") calls
// hw.logic where a directive was.
__attribute__((import_module("hw"), import_name("source_filter")))
int32_t hw_source_filter(const char *path, size_t path_len, const char *src, size_t src_len);

__attribute__((import_module("hw"), import_name("source_filter_copy")))
void hw_source_filter_copy(char *dst);

__attribute__((import_module("hw"), import_name("logic")))
void hw_logic(const char *text, size_t len);

// For the logic analyzer (js/analyzer): a bus's pins and speed, when it's set up (and,
// for SPI, reconfigured), so a probe on a bus line can be drawn and decoded.  -1: no pin.
__attribute__((import_module("hw"), import_name("i2c_bus")))
void hw_i2c_bus(uint32_t scl, uint32_t sda, uint32_t frequency);

__attribute__((import_module("hw"), import_name("spi_bus")))
void hw_spi_bus(uint32_t clock, int32_t mosi, int32_t miso, uint32_t baudrate,
    uint32_t polarity, uint32_t phase, uint32_t bits);

__attribute__((import_module("hw"), import_name("pin_update")))
void hw_pin_update(uint32_t pin);

__attribute__((import_module("hw"), import_name("pixels")))
void hw_pixels(uint32_t pin, const uint8_t *data, uint32_t len);

// ── network bridge (js/net/bridge.mjs) ──
// All return at once; anything asynchronous is polled.  Negative results are
// -errno (WASI numbers); -EAGAIN (-6) means "not yet".
__attribute__((import_module("hw"), import_name("net_enabled")))
int32_t hw_net_enabled(void);
__attribute__((import_module("hw"), import_name("net_resolve")))
int32_t hw_net_resolve(const char *host, uint32_t host_len);
// _simnet.mdns: a JSON request (advertise, withdraw, find) to the simulated LAN's mDNS registry (js/net/bridge.mjs),
// its JSON reply in out (its length; negative: no network attached).
__attribute__((import_module("hw"), import_name("net_mdns")))
int32_t hw_net_mdns(const char *req, size_t req_len, char *out, size_t out_cap);
__attribute__((import_module("hw"), import_name("net_result")))
int32_t hw_net_result(int32_t id, char *out, uint32_t out_cap);
__attribute__((import_module("hw"), import_name("net_open")))
int32_t hw_net_open(uint32_t udp, const char *host, uint32_t host_len, uint32_t port,
    uint32_t tls, const char *sni, uint32_t sni_len);
__attribute__((import_module("hw"), import_name("net_state")))
int32_t hw_net_state(int32_t id);
__attribute__((import_module("hw"), import_name("net_send")))
int32_t hw_net_send(int32_t id, const uint8_t *data, uint32_t len,
    const char *to_host, uint32_t to_host_len, uint32_t to_port);
__attribute__((import_module("hw"), import_name("net_recv")))
int32_t hw_net_recv(int32_t id, uint8_t *buf, uint32_t cap);
__attribute__((import_module("hw"), import_name("net_close")))
int32_t hw_net_close(int32_t id);
// The program's server (socketpool's listen and accept): net_listen(port) -> a listening id or
// -errno; net_accept(id) -> a connection's id, -EAGAIN while none waits.  Connections come from
// the host's visitors (js/net/bridge.mjs visit()): the page, MCP, a test.
__attribute__((import_module("hw"), import_name("net_listen")))
int32_t hw_net_listen(int32_t port);
__attribute__((import_module("hw"), import_name("net_accept")))
int32_t hw_net_accept(int32_t id);
// The board's network stack reset: scope 1 at a program's end (what the program opened goes, the supervisor's stays),
// scope 0 at the chip's start (all of it).  A listen with bit 17 set is the supervisor's (the web workflow's).
__attribute__((import_module("hw"), import_name("net_reset")))
int32_t hw_net_reset(int32_t scope);
#define HW_NET_LISTEN_SUPERVISOR 0x20000

// ── audio out (js/audio/sink.mjs) ──
// audio_play: PCM samples (bits 8 or 16, signed or not, 1-2 channels,
// interleaved) at a sample rate, once or looping; returns an id.
__attribute__((import_module("hw"), import_name("audio_play")))
int32_t hw_audio_play(const uint8_t *data, uint32_t len, uint32_t sample_rate, uint32_t bits,
    uint32_t channels, uint32_t is_signed, uint32_t loop);
// audio_play_encoded: a whole encoded file (kind 0: MP3) for the host to
// decode and play (WebAudio's decodeAudioData); ms: its length, as the
// program computed it.
__attribute__((import_module("hw"), import_name("audio_play_encoded")))
int32_t hw_audio_play_encoded(const uint8_t *data, uint32_t len, uint32_t kind, uint32_t loop, uint32_t ms);
__attribute__((import_module("hw"), import_name("audio_stop")))
int32_t hw_audio_stop(int32_t id);
__attribute__((import_module("hw"), import_name("audio_pause")))
int32_t hw_audio_pause(int32_t id, uint32_t paused);

// ── pulse trains (IR) between a pin and its device (js/devices/ir.mjs) ──
// pulse_read: up to cap pulse lengths (µs, uint16) the device on that pin has
// sent since the last read; returns how many.  pulse_send: the program sent
// these pulse lengths out of that pin.
__attribute__((import_module("hw"), import_name("pulse_read")))
int32_t hw_pulse_read(uint32_t gpio, uint16_t *out, uint32_t cap);
__attribute__((import_module("hw"), import_name("pulse_send")))
int32_t hw_pulse_send(uint32_t gpio, const uint16_t *pulses, uint32_t count, uint32_t frequency, uint32_t duty);

// ── 8-bit parallel display bus (paralleldisplaybus) ──
// The bytes written on the bus whose data pins start at data0, as a command
// or as data, to the display controller's model (js/devices/ili9341.mjs).
// The bus's pins and write-strobe frequency, when it's made (for the logic analyzer's traces); read
// -1 when it has none.
__attribute__((import_module("hw"), import_name("parallel_bus")))
void hw_parallel_bus(uint32_t data0, uint32_t command, uint32_t chip_select, uint32_t write, int32_t read, uint32_t frequency);

__attribute__((import_module("hw"), import_name("parallel_send")))
int32_t hw_parallel_send(uint32_t data0_pin, uint32_t is_command, const uint8_t *data, uint32_t len);

// ── PIO state machines (rp2pio stand-in; js/devices/pio.mjs) ──
// op 0: start (data = the program, cfg = JSON: pins, shifts, frequency);
// 1: write once (data); 2: loop (data: the host reads it from memory until
// stopped, as a looping background write); 3: stop the loop; 4: deinit.
__attribute__((import_module("hw"), import_name("pio")))
int32_t hw_pio(uint32_t op, uint32_t sm, const uint8_t *data, uint32_t len, const char *cfg, uint32_t cfg_len);

// audio_record: count samples (bits 8 or 16, unsigned, around the midpoint)
// at sample_rate from the board's microphone, into out; returns how many.
__attribute__((import_module("hw"), import_name("audio_record")))
int32_t hw_audio_record(uint8_t *out, uint32_t count, uint32_t sample_rate, uint32_t bits);

// host_request: a request on a named channel to the host's handler for it
// (js/bus.mjs hostHandlers: the BLE air, later the LoRa air), answered at
// once into out (up to cap bytes); returns the answer's length, or -1 if no
// handler has that channel, -2 if the answer doesn't fit.
__attribute__((import_module("hw"), import_name("host_request")))
int32_t hw_host_request(const char *chan, uint32_t chan_len, const uint8_t *data, uint32_t len, uint8_t *out, uint32_t cap);

// ── UART (common-hal/busio/UART.c): to devices on its pins (js/bus.mjs) ──
// uart_open(port, tx, rx, baud) (pins as numbers, 255 for none); uart_write;
// uart_read (up to len bytes the devices sent to rx; returns how many);
// uart_available; uart_close; uart_baudrate(port, baud) (uart.baudrate set while it runs).
__attribute__((import_module("hw"), import_name("uart_open")))
int32_t hw_uart_open(uint32_t port, uint32_t tx, uint32_t rx, uint32_t baud);
__attribute__((import_module("hw"), import_name("uart_write")))
int32_t hw_uart_write(uint32_t port, const uint8_t *data, uint32_t len);
__attribute__((import_module("hw"), import_name("uart_read")))
int32_t hw_uart_read(uint32_t port, uint8_t *out, uint32_t len);
__attribute__((import_module("hw"), import_name("uart_available")))
int32_t hw_uart_available(uint32_t port);
__attribute__((import_module("hw"), import_name("uart_close")))
int32_t hw_uart_close(uint32_t port);
__attribute__((import_module("hw"), import_name("uart_baudrate")))
int32_t hw_uart_baudrate(uint32_t port, uint32_t baud);

// OneWire (common-hal/onewireio): the bus's slots done by the host, with the devices on that pin,
// rather than bit-banged with microsecond delays.  onewire_reset(gpio) -> 1 when a device answered
// the reset (its presence pulse); onewire_read_bit(gpio) -> 0 or 1 (the line's wired AND);
// onewire_write_bit(gpio, bit).
__attribute__((import_module("hw"), import_name("onewire_reset")))
int32_t hw_onewire_reset(uint32_t gpio);
__attribute__((import_module("hw"), import_name("onewire_read_bit")))
int32_t hw_onewire_read_bit(uint32_t gpio);
__attribute__((import_module("hw"), import_name("onewire_write_bit")))
void hw_onewire_write_bit(uint32_t gpio, uint32_t bit);

// pwm_set(pin, duty, frequency): a PWMOut's output changed (duty 0-65535,
// frequency in Hz; both 0 when it's deinited), for devices that listen to it
// (js/devices/pwm-speaker.mjs: a piezo or speaker beeping at that pitch).
__attribute__((import_module("hw"), import_name("pwm_set")))
int32_t hw_pwm_set(uint32_t pin, uint32_t duty, uint32_t frequency);

// analog_out(pin, value): an AnalogOut's (a DAC's) output changed (0-65535; 0 when it's deinited
// or its pin is reset), for the devices on the pin, the logic analyzer and MCP.
__attribute__((import_module("hw"), import_name("analog_out")))
int32_t hw_analog_out(uint32_t pin, uint32_t value);

// touch_state(pin): whether something touches a pin's pad (the device models'
// touch pads, js/bus.mjs), for alarm.touch.TouchAlarm.
__attribute__((import_module("hw"), import_name("touch_state")))
int32_t hw_touch_state(uint32_t pin);

// countio and frequencyio (common-hal): the edges a pin has had (kind 1 rising, 2 falling, 3 both; a uint32
// that wraps), and its frequency in Hz over a capture period (ms): js/bus.mjs, edgeCount and frequencyIn.
__attribute__((import_module("hw"), import_name("edge_count")))
uint32_t hw_edge_count(uint32_t gpio, uint32_t kind);
__attribute__((import_module("hw"), import_name("frequency_in")))
uint32_t hw_frequency_in(uint32_t gpio, uint32_t capture_ms);

// Audio streams (port/audio_stream.c: CircuitPython's own outputs pull their samples buffer by buffer and send
// each as it's played): js/audio/sink.mjs, streamOpen, streamWrite and streamClose.
__attribute__((import_module("hw"), import_name("audio_stream_open")))
uint32_t hw_audio_stream_open(uint32_t rate, uint32_t bits, uint32_t channels, uint32_t sample_signed, uint32_t loop);
__attribute__((import_module("hw"), import_name("audio_stream_write")))
uint32_t hw_audio_stream_write(uint32_t id, const uint8_t *buf, uint32_t len);
__attribute__((import_module("hw"), import_name("audio_stream_close")))
uint32_t hw_audio_stream_close(uint32_t id);
// Where a stream comes out: its output's pin + 1, or 255 the DVI port (port/audio_stream.h).
__attribute__((import_module("hw"), import_name("audio_stream_route")))
uint32_t hw_audio_stream_route(uint32_t id, uint32_t route);

// analogbufio (common-hal): n samples of a pin's analog level (16-bit) at rate, the first at now + offset_us
// (negative: a moment past), into out: js/bus.mjs, analogAt.
__attribute__((import_module("hw"), import_name("analog_samples")))
uint32_t hw_analog_samples(uint32_t gpio, uint16_t *out, uint32_t n, uint32_t rate, int32_t offset_us);

// i2ctarget (common-hal): the board as an I2C target, a controller part's transfers played to it (js/bus.mjs).
__attribute__((import_module("hw"), import_name("i2c_target_open")))
uint32_t hw_i2c_target_open(uint32_t scl, uint32_t sda, const uint16_t *addresses, uint32_t n);
__attribute__((import_module("hw"), import_name("i2c_target_close")))
uint32_t hw_i2c_target_close(uint32_t id);
__attribute__((import_module("hw"), import_name("i2c_target_addressed")))
uint32_t hw_i2c_target_addressed(uint32_t id, uint32_t *out3);
__attribute__((import_module("hw"), import_name("i2c_target_read")))
int32_t hw_i2c_target_read(uint32_t id);
__attribute__((import_module("hw"), import_name("i2c_target_write")))
uint32_t hw_i2c_target_write(uint32_t id, uint32_t byte);
__attribute__((import_module("hw"), import_name("i2c_target_ack")))
uint32_t hw_i2c_target_ack(uint32_t id, uint32_t ack);
__attribute__((import_module("hw"), import_name("i2c_target_done")))
uint32_t hw_i2c_target_done(uint32_t id);

// spitarget (common-hal): the board as an SPI target, a controller part's transfers clocked into its packet.
__attribute__((import_module("hw"), import_name("spi_target_open")))
uint32_t hw_spi_target_open(uint32_t sck, uint32_t mosi, uint32_t miso, uint32_t ss);
__attribute__((import_module("hw"), import_name("spi_target_close")))
uint32_t hw_spi_target_close(uint32_t id);
__attribute__((import_module("hw"), import_name("spi_target_start")))
uint32_t hw_spi_target_start(uint32_t id, uint8_t *mosi_packet, const uint8_t *miso_packet, uint32_t len);
__attribute__((import_module("hw"), import_name("spi_target_finished")))
uint32_t hw_spi_target_finished(uint32_t id);
__attribute__((import_module("hw"), import_name("spi_target_end")))
uint32_t hw_spi_target_end(uint32_t id);

// ps2io (common-hal): a PS/2 port, a keyboard part on its pins (js/bus.mjs).
__attribute__((import_module("hw"), import_name("ps2_open")))
uint32_t hw_ps2_open(uint32_t data, uint32_t clock);
__attribute__((import_module("hw"), import_name("ps2_close")))
uint32_t hw_ps2_close(uint32_t id);
__attribute__((import_module("hw"), import_name("ps2_len")))
uint32_t hw_ps2_len(uint32_t id);
__attribute__((import_module("hw"), import_name("ps2_pop")))
int32_t hw_ps2_pop(uint32_t id);
__attribute__((import_module("hw"), import_name("ps2_cmd")))
int32_t hw_ps2_cmd(uint32_t id, uint32_t byte);

// picodvi (common-hal): the framebuffer the HSTX scans out (the page's DVI monitor reads it), and its end.
__attribute__((import_module("hw"), import_name("picodvi_open")))
uint32_t hw_picodvi_open(uint32_t *framebuffer, uint32_t width, uint32_t height, uint32_t color_depth, uint32_t row_stride, uint32_t output_width);
__attribute__((import_module("hw"), import_name("picodvi_close")))
uint32_t hw_picodvi_close(void);

// imagecapture (common-hal): the frame the camera on these data pins clocks out now, into the buffer (the rest zeroed);
// the bytes it gave.
__attribute__((import_module("hw"), import_name("camera_capture")))
uint32_t hw_camera_capture(uint32_t data0, uint32_t data_count, void *buffer, uint32_t len);

// rgbmatrix (common-hal): the RGB565 framebuffer a HUB75 panel shows (width, its length in bytes, the bit depth),
// and its end (paused, deinit).
__attribute__((import_module("hw"), import_name("rgbmatrix_open")))
uint32_t hw_rgbmatrix_open(void *framebuffer, uint32_t width, uint32_t len, uint32_t bit_depth);
__attribute__((import_module("hw"), import_name("rgbmatrix_close")))
uint32_t hw_rgbmatrix_close(void);
// rgbmatrix: Protomatter's timer running (1) or stopped (0): the panel lit only while it runs.
__attribute__((import_module("hw"), import_name("rgbmatrix_running")))
uint32_t hw_rgbmatrix_running(uint32_t on);

// usb_host (port/usb_host_sim.c): the USB devices on the simulated host port (js/devices/usb_devices.mjs): how many
// (addresses 1..n); a descriptor (type, index, language) into buf, its length (negative: stall); a control transfer
// (the 8-byte setup, its data stage in or out); an IN transfer or poll, its length (-1: NAK, nothing yet; -2: no such
// device; -3: STALL); an OUT transfer.
__attribute__((import_module("hw"), import_name("usbh_count")))
uint32_t hw_usbh_count(void);
__attribute__((import_module("hw"), import_name("usbh_desc")))
int32_t hw_usbh_desc(uint32_t daddr, uint32_t type, uint32_t index, uint32_t langid, void *buf, uint32_t len);
__attribute__((import_module("hw"), import_name("usbh_ctrl")))
int32_t hw_usbh_ctrl(uint32_t daddr, const uint8_t *setup, void *data, uint32_t len);
__attribute__((import_module("hw"), import_name("usbh_in")))
int32_t hw_usbh_in(uint32_t daddr, uint32_t ep, void *buf, uint32_t len);
__attribute__((import_module("hw"), import_name("usbh_out")))
int32_t hw_usbh_out(uint32_t daddr, uint32_t ep, const void *buf, uint32_t len);

// espcamera (port/esp_camera_sim.c, the esp32-camera driver's API): is a camera on the bus (the driver's probe); the
// picture's settings (format 0 RGB565, 1 grayscale, 2 JPEG, 3 YUV422; width; height; JPEG quality; flags 1 colour bar,
// 2 horizontal mirror, 4 vertical flip); a frame into buf (its length; negative: none).
__attribute__((import_module("hw"), import_name("espcam_probe")))
uint32_t hw_espcam_probe(void);
__attribute__((import_module("hw"), import_name("espcam_config")))
uint32_t hw_espcam_config(uint32_t kind, uint32_t width, uint32_t height, uint32_t quality, uint32_t flags);
__attribute__((import_module("hw"), import_name("espcam_frame")))
int32_t hw_espcam_frame(void *buf, uint32_t cap);

// canio (port/twai_sim.c, ESP-IDF's TWAI driver): this board's controller as a node on the session's CAN bus
// (js/devices/can_bus.mjs): join (mode 0 normal, 1 listen-only, 2 no-ACK) and leave; send a frame (flags: extd 1,
// rtr 2, self 4; returns whether another node acknowledged it); the next frame received (14 bytes: identifier 4,
// flags 1, dlc 1, data 8; 0 when none); how many are waiting.
__attribute__((import_module("hw"), import_name("twai_open")))
uint32_t hw_twai_open(uint32_t mode);
__attribute__((import_module("hw"), import_name("twai_close")))
uint32_t hw_twai_close(void);
__attribute__((import_module("hw"), import_name("twai_send")))
uint32_t hw_twai_send(uint32_t id, uint32_t flags, uint32_t dlc, const uint8_t *data);
__attribute__((import_module("hw"), import_name("twai_recv")))
uint32_t hw_twai_recv(uint8_t *frame);
__attribute__((import_module("hw"), import_name("twai_pending")))
uint32_t hw_twai_pending(void);

// espnow (port/espnow_sim.c): this board's radio as a station on the realm's ESP-NOW air (js/devices/espnow_air.mjs):
// join by its MAC (6 bytes) and leave; send to a MAC (how many stations got it); the next frame received (source and
// destination MACs, its data; its length, or -1 when none).
__attribute__((import_module("hw"), import_name("espnow_open")))
uint32_t hw_espnow_open(const uint8_t *mac);
__attribute__((import_module("hw"), import_name("espnow_close")))
uint32_t hw_espnow_close(void);
__attribute__((import_module("hw"), import_name("espnow_send")))
uint32_t hw_espnow_send(const uint8_t *dest, const uint8_t *data, uint32_t len);
__attribute__((import_module("hw"), import_name("espnow_recv")))
int32_t hw_espnow_recv(uint8_t *src, uint8_t *dest, uint8_t *data, uint32_t cap);

// The board's own Wi-Fi radio MAC when the run gives one (mcp/simulator.mjs's mac option): 1 and its 6 bytes, else 0.
__attribute__((import_module("hw"), import_name("net_host_mac")))
uint32_t hw_net_host_mac(uint8_t *mac);

// usb_audio (port/usb_audio_sim.c): the host computer's side, in js (bus.usbAudio): whether it listens to the
// microphone (bit 0) and plays to the speaker (bit 1); the microphone's frames to it; its PCM for the speaker.
// floppyio (common-hal/floppyio): the floppy drive on these pins (js/devices/floppy_drive.mjs) captures a revolution into
// buf at rate; the entries, or -1 when no index pulse comes within wait_ms; *ms the capture's time.
__attribute__((import_module("hw"), import_name("floppy_flux")))
int32_t hw_floppy_flux(uint32_t data_pin, uint32_t index_pin, void *buf, uint32_t len, uint32_t rate, uint32_t wait_ms, uint32_t *ms);

// usb_video (port/usb_video_sim.c): the host computer's side, in js (bus.usbVideoHost()): whether it streams (and the
// frame interval it commits, ms); each frame the board sends.
// usb_hid (port/usb_hid_sim.c): the host computer's side, in js (bus.usbHidHost()): each report the board sends; an
// output report it has for the board (its bytes into buf, *meta = instance | report_id << 8; the length, 0 for none).
// usb_cdc (port/usb_cdc_sim.c): the host computer's side of usb_cdc.data, in js (bus.usbCdcHost()): what the board
// writes; what the host sends it (into buf: the count) with *flags bit 0 its DTR (a terminal has the port open).
__attribute__((import_module("hw"), import_name("usb_cdc_data")))
void hw_usb_cdc_data(const void *buf, uint32_t len);
__attribute__((import_module("hw"), import_name("usb_cdc_take")))
uint32_t hw_usb_cdc_take(void *buf, uint32_t cap, uint32_t *flags);

// usb_midi (port/usb_midi_sim.c): the host computer's side, in js (bus.usbMidiHost()): each USB-MIDI event packet the
// board sends (4 bytes); a packet it has for the board (into p: 1, or 0 for none).
__attribute__((import_module("hw"), import_name("usb_midi_packet")))
void hw_usb_midi_packet(const uint8_t *packet);
__attribute__((import_module("hw"), import_name("usb_midi_take")))
uint32_t hw_usb_midi_take(uint8_t *p);

__attribute__((import_module("hw"), import_name("usb_hid_report")))
void hw_usb_hid_report(uint32_t instance, uint32_t report_id, const void *buf, uint32_t len);
__attribute__((import_module("hw"), import_name("usb_hid_output")))
uint32_t hw_usb_hid_output(void *buf, uint32_t cap, uint32_t *meta);

__attribute__((import_module("hw"), import_name("usb_video_host_wants")))
uint32_t hw_usb_video_host_wants(uint32_t *interval_ms);
__attribute__((import_module("hw"), import_name("usb_video_frame")))
void hw_usb_video_frame(const void *buf, uint32_t len);

__attribute__((import_module("hw"), import_name("usb_audio_host_flags")))
uint32_t hw_usb_audio_host_flags(void);
__attribute__((import_module("hw"), import_name("usb_audio_mic")))
void hw_usb_audio_mic(const void *buf, uint32_t len);
__attribute__((import_module("hw"), import_name("usb_audio_spk")))
uint32_t hw_usb_audio_spk(void *buf, uint32_t cap);
