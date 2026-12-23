// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// usb_midi's USB side: the TinyUSB MIDI functions CircuitPython's shared module calls (shared-module/usb_midi), with the
// host computer played by the simulator.  The wire as a board's: tud_midi_n_stream_write and _stream_read are TinyUSB's
// own (lib/tinyusb/src/class/midi/midi_device.c, Copyright (c) 2019 Ha Thach (tinyusb.org), MIT), copied with their
// parsing unchanged (each complete MIDI message a 4-byte USB-MIDI event packet: the cable and code index number from
// the status byte, SysEx in pieces, a partial message held until complete; packets back to bytes), only their endpoint
// streams replaced: a written packet goes to js (bus.usbMidiHost()), received packets come from a queue js fills.
#include <string.h>
#include "py/mpconfig.h"
#if CIRCUITPY_USB_MIDI
#include "tusb.h"
#include "supervisor/usb.h"
#include "port/hw_imports.h"
#include "port/usb_device_sim.h"

typedef struct {
    uint8_t buffer[4];
    uint8_t index;
    uint8_t total;
} midi_stream_t;

static midi_stream_t stream_write, stream_read;
static int midi_itf = -1;
#define RX_PACKETS 64
static uint8_t rx[RX_PACKETS][4];
static uint32_t rx_head = 0, rx_count = 0;
static uint32_t packets_out = 0;

bool tud_midi_n_mounted(uint8_t itf) {
    (void)itf;
    return wasm_usb_device_enumerated() && midi_itf >= 0;
}

uint32_t tud_midi_n_available(uint8_t itf, uint8_t cable_num) {
    (void)itf;
    (void)cable_num;
    return rx_count * 4;                       // (TinyUSB's: the bytes in the endpoint's FIFO)
}

bool tud_midi_n_packet_read(uint8_t itf, uint8_t packet[4]) {
    (void)itf;
    if (rx_count == 0) {
        return false;
    }
    memcpy(packet, rx[rx_head], 4);
    rx_head = (rx_head + 1) % RX_PACKETS;
    rx_count--;
    return true;
}

// TinyUSB's (midi_device.c), its endpoint stream replaced by the host's: tu_edpt_stream_is_opened -> mounted,
// tu_edpt_stream_write_available -> always room (the host takes each packet), tu_edpt_stream_write -> to js.
uint32_t tud_midi_n_stream_write(uint8_t itf, uint8_t cable_num, const uint8_t *buffer, uint32_t bufsize) {
    midi_stream_t *stream = &stream_write;
    TU_VERIFY(tud_midi_n_mounted(itf), 0);
    uint32_t i = 0;
    while (i < bufsize) {
        const uint8_t data = buffer[i];
        i++;
        if (stream->index == 0) {
            const uint8_t msg = data >> 4;
            stream->index = 2;
            stream->buffer[1] = data;
            if (((stream->buffer[0]) & 0xF) == MIDI_CIN_SYSEX_START) {
                if (data == MIDI_STATUS_SYSEX_END) {
                    stream->buffer[0] = (uint8_t)((cable_num << 4) | MIDI_CIN_SYSEX_END_1BYTE);
                    stream->total = 2;
                } else {
                    stream->total = 4;
                }
            } else if ((msg >= 0x8 && msg <= 0xB) || msg == 0xE) {
                stream->buffer[0] = (uint8_t)((cable_num << 4) | msg);
                stream->total = 4;
            } else if (msg == 0xC || msg == 0xD) {
                stream->buffer[0] = (uint8_t)((cable_num << 4) | msg);
                stream->total = 3;
            } else if (msg == 0xf) {
                if (data == MIDI_STATUS_SYSEX_START) {
                    stream->buffer[0] = MIDI_CIN_SYSEX_START;
                    stream->total = 4;
                } else if (data == MIDI_STATUS_SYSCOM_TIME_CODE_QUARTER_FRAME || data == MIDI_STATUS_SYSCOM_SONG_SELECT) {
                    stream->buffer[0] = MIDI_CIN_SYSCOM_2BYTE;
                    stream->total = 3;
                } else if (data == MIDI_STATUS_SYSCOM_SONG_POSITION_POINTER) {
                    stream->buffer[0] = MIDI_CIN_SYSCOM_3BYTE;
                    stream->total = 4;
                } else {
                    stream->buffer[0] = MIDI_CIN_SYSEX_END_1BYTE;
                    stream->total = 2;
                }
                stream->buffer[0] |= (uint8_t)(cable_num << 4);
            } else {
                stream->buffer[0] = (uint8_t)(cable_num << 4 | 0xf);
                stream->buffer[2] = 0;
                stream->buffer[3] = 0;
                stream->total = 2;
            }
        } else {
            TU_ASSERT(stream->index < 4, i);
            stream->buffer[stream->index] = data;
            stream->index++;
            if ((stream->buffer[0] & 0xF) == MIDI_CIN_SYSEX_START && data == MIDI_STATUS_SYSEX_END) {
                stream->buffer[0] = (uint8_t)((cable_num << 4) | (MIDI_CIN_SYSEX_START + (stream->index - 1)));
                stream->total = stream->index;
            }
        }
        if (stream->index == stream->total) {
            for (uint8_t idx = stream->total; idx < 4; idx++) {
                stream->buffer[idx] = 0;
            }
            hw_usb_midi_packet(stream->buffer);
            packets_out++;
            stream->index = stream->total = 0;
        }
    }
    return i;
}

// TinyUSB's (midi_device.c), unchanged but for its packet source (tud_midi_n_packet_read above).
uint32_t tud_midi_n_stream_read(uint8_t itf, uint8_t cable_num, void *buffer, uint32_t bufsize) {
    (void)cable_num;
    TU_VERIFY(buffer != NULL && bufsize > 0, 0);
    uint8_t *buf8 = (uint8_t *)buffer;
    midi_stream_t *stream = &stream_read;
    uint32_t total_read = 0;
    while (bufsize > 0) {
        if (stream->total == 0) {
            if (!tud_midi_n_packet_read(itf, stream->buffer)) {
                return total_read;
            }
            const uint8_t code_index = stream->buffer[0] & 0x0f;
            switch (code_index) {
                case MIDI_CIN_MISC:
                case MIDI_CIN_CABLE_EVENT:
                    return 0;
                case MIDI_CIN_SYSEX_END_1BYTE:
                case MIDI_CIN_1BYTE_DATA:
                    stream->total = 1;
                    break;
                case MIDI_CIN_SYSCOM_2BYTE:
                case MIDI_CIN_SYSEX_END_2BYTE:
                case MIDI_CIN_PROGRAM_CHANGE:
                case MIDI_CIN_CHANNEL_PRESSURE:
                    stream->total = 2;
                    break;
                default:
                    stream->total = 3;
                    break;
            }
        }
        const uint8_t count = (uint8_t)tu_min32((uint32_t)(stream->total - stream->index), bufsize);
        memcpy(buf8, stream->buffer + 1 + stream->index, count);
        total_read += count;
        stream->index += count;
        buf8 += count;
        bufsize -= count;
        if (stream->index == stream->total) {
            stream->index = 0;
            stream->total = 0;
        }
    }
    return total_read;
}

// usb_midi's interface in the configuration: MIDI streaming (audio class, subclass 3).
void wasm_usb_midi_found(const uint8_t *desc, size_t len) {
    midi_itf = -1;
    for (size_t i = 0; i + 2 <= len && desc[i] >= 2; i += desc[i]) {
        if (desc[i + 1] == TUSB_DESC_INTERFACE && desc[i] >= 9 && desc[i + 5] == TUSB_CLASS_AUDIO && desc[i + 6] == 3) {
            midi_itf = desc[i + 2];
        }
    }
}

void wasm_usb_midi_reset(void) {
    midi_itf = -1;
    rx_count = 0;
    memset(&stream_write, 0, sizeof(stream_write));
    memset(&stream_read, 0, sizeof(stream_read));
}

// The host's view: the MIDI streaming interface + 1 (0: none); *count the packets the board sent.
__attribute__((export_name("usb_midi_host_state")))
uint32_t wasm_usb_midi_host_state(uint32_t *count) {
    if (count) {
        *count = packets_out;
    }
    return (uint32_t)(midi_itf + 1);
}

// Each millisecond of the host's: the packets js has for the board, into the endpoint's queue.
void wasm_usb_midi_host_step(void) {
    uint8_t p[4];
    while (rx_count < RX_PACKETS && hw_usb_midi_take(p)) {
        memcpy(rx[(rx_head + rx_count) % RX_PACKETS], p, 4);
        rx_count++;
    }
}
#endif
