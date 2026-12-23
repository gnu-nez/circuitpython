// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The esp32-camera driver's API for the simulator (ports/espressif/esp-camera/driver/include/esp_camera.h), which the
// ESP port's own espcamera chip layer (ports/espressif/common-hal/espcamera/Camera.c, compiled as it is) calls: the
// camera is the OV5640 part on the board (js/devices/ov5640.mjs).  esp_camera_init probes for it, as the driver does
// over the I2C bus (none: ESP_ERR_CAMERA_NOT_DETECTED, which the ESP port reports as "Flash error 0x20001"); the
// sensor is an OV5640 (its PID, so the driver's own sensor.c names it), its controls kept in its status as the
// driver's are, the picture's format, size, colour bar and mirrors given to the part; frames come from the part.
#include <string.h>
#include "py/runtime.h"
#include "esp_camera.h"
#include "supervisor/port_heap.h"
#include "port/hw_imports.h"

static sensor_t s_sensor;
static camera_fb_t s_fb;
static uint8_t *s_buf = NULL;
static size_t s_cap = 0;
static bool s_inited = false;

// The picture's settings to the part: format (0 RGB565, 1 grayscale, 2 JPEG, 3 YUV422), size, quality, flags.
static void push(void) {
    framesize_t fs = s_sensor.status.framesize;
    int kind = s_sensor.pixformat == PIXFORMAT_GRAYSCALE ? 1 : s_sensor.pixformat == PIXFORMAT_JPEG ? 2
        : s_sensor.pixformat == PIXFORMAT_YUV422 ? 3 : 0;
    uint32_t flags = (s_sensor.status.colorbar ? 1 : 0) | (s_sensor.status.hmirror ? 2 : 0) | (s_sensor.status.vflip ? 4 : 0);
    hw_espcam_config(kind, resolution[fs].width, resolution[fs].height, s_sensor.status.quality, flags);
}

#define SET_STATUS(name, field) \
    static int set_##name(sensor_t *s, int value) { s->status.field = value; push(); return 0; }
SET_STATUS(contrast, contrast)
SET_STATUS(brightness, brightness)
SET_STATUS(saturation, saturation)
SET_STATUS(sharpness, sharpness)
SET_STATUS(denoise, denoise)
SET_STATUS(quality, quality)
SET_STATUS(colorbar, colorbar)
SET_STATUS(whitebal, awb)
SET_STATUS(gain_ctrl, agc)
SET_STATUS(exposure_ctrl, aec)
SET_STATUS(hmirror, hmirror)
SET_STATUS(vflip, vflip)
SET_STATUS(awb_gain, awb_gain)
SET_STATUS(agc_gain, agc_gain)
SET_STATUS(aec_value, aec_value)
SET_STATUS(special_effect, special_effect)
SET_STATUS(wb_mode, wb_mode)
SET_STATUS(ae_level, ae_level)
SET_STATUS(dcw, dcw)
SET_STATUS(bpc, bpc)
SET_STATUS(wpc, wpc)
SET_STATUS(raw_gma, raw_gma)
SET_STATUS(lenc, lenc)
SET_STATUS(aec2, aec2)

static int set_gainceiling(sensor_t *s, gainceiling_t g) {
    s->status.gainceiling = g;
    push();
    return 0;
}
static int set_pixformat(sensor_t *s, pixformat_t f) {
    s->pixformat = f;
    push();
    return 0;
}
static int set_framesize(sensor_t *s, framesize_t f) {
    s->status.framesize = f;
    push();
    return 0;
}

esp_err_t esp_camera_init(const camera_config_t *config) {
    if (!hw_espcam_probe()) {
        return ESP_ERR_CAMERA_NOT_DETECTED;
    }
    memset(&s_sensor, 0, sizeof(s_sensor));
    s_sensor.id.PID = OV5640_PID;
    s_sensor.slv_addr = OV5640_SCCB_ADDR;
    s_sensor.xclk_freq_hz = config->xclk_freq_hz;
    s_sensor.pixformat = config->pixel_format;
    s_sensor.status.framesize = config->frame_size;
    s_sensor.status.quality = config->jpeg_quality;
    s_sensor.status.awb = 1;
    s_sensor.status.agc = 1;
    s_sensor.status.aec = 1;
    s_sensor.set_pixformat = set_pixformat;
    s_sensor.set_framesize = set_framesize;
    s_sensor.set_contrast = set_contrast;
    s_sensor.set_brightness = set_brightness;
    s_sensor.set_saturation = set_saturation;
    s_sensor.set_sharpness = set_sharpness;
    s_sensor.set_denoise = set_denoise;
    s_sensor.set_gainceiling = set_gainceiling;
    s_sensor.set_quality = set_quality;
    s_sensor.set_colorbar = set_colorbar;
    s_sensor.set_whitebal = set_whitebal;
    s_sensor.set_gain_ctrl = set_gain_ctrl;
    s_sensor.set_exposure_ctrl = set_exposure_ctrl;
    s_sensor.set_hmirror = set_hmirror;
    s_sensor.set_vflip = set_vflip;
    s_sensor.set_aec2 = set_aec2;
    s_sensor.set_awb_gain = set_awb_gain;
    s_sensor.set_agc_gain = set_agc_gain;
    s_sensor.set_aec_value = set_aec_value;
    s_sensor.set_special_effect = set_special_effect;
    s_sensor.set_wb_mode = set_wb_mode;
    s_sensor.set_ae_level = set_ae_level;
    s_sensor.set_dcw = set_dcw;
    s_sensor.set_bpc = set_bpc;
    s_sensor.set_wpc = set_wpc;
    s_sensor.set_raw_gma = set_raw_gma;
    s_sensor.set_lenc = set_lenc;
    s_inited = true;
    push();
    return ESP_OK;
}

esp_err_t esp_camera_deinit(void) {
    s_inited = false;
    if (s_buf) {
        port_free(s_buf);
        s_buf = NULL;
        s_cap = 0;
    }
    return ESP_OK;
}

sensor_t *esp_camera_sensor_get(void) {
    return s_inited ? &s_sensor : NULL;
}

bool esp_camera_available_frames(void) {
    return s_inited;
}

camera_fb_t *esp_camera_fb_get_timeout(int timeout_ms) {
    (void)timeout_ms;
    if (!s_inited) {
        return NULL;
    }
    framesize_t fs = s_sensor.status.framesize;
    size_t need = (size_t)resolution[fs].width * resolution[fs].height * 2;
    if (need > s_cap) {
        if (s_buf) {
            port_free(s_buf);
        }
        s_buf = port_malloc(need, false);
        s_cap = s_buf ? need : 0;
        if (!s_buf) {
            return NULL;
        }
    }
    int32_t n = hw_espcam_frame(s_buf, s_cap);
    if (n < 0) {
        return NULL;
    }
    s_fb = (camera_fb_t) { .buf = s_buf, .len = (size_t)n, .width = resolution[fs].width, .height = resolution[fs].height,
                           .format = s_sensor.pixformat };
    return &s_fb;
}

void esp_camera_fb_return(camera_fb_t *fb) {
    (void)fb;
}

// The camera DMA pipeline (the driver's private cam_hal.c): nothing to restart here.
esp_err_t cam_deinit(void) {
    return ESP_OK;
}
esp_err_t cam_init(const camera_config_t *config) {
    (void)config;
    return ESP_OK;
}
esp_err_t cam_config(const camera_config_t *config, framesize_t frame_size, uint16_t sensor_pid) {
    (void)config;
    (void)frame_size;
    (void)sensor_pid;
    return ESP_OK;
}
void cam_stop(void) {
}
void cam_start(void) {
}
