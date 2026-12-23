import board, microcontroller, espcamera, espidf
P = lambda n: getattr(microcontroller.pin, "GPIO%d" % n)
kw = dict(data_pins=[P(n) for n in range(38, 46)], pixel_clock_pin=P(2), vsync_pin=P(46), href_pin=board.A1, i2c=board.I2C())
try:
    cam = espcamera.Camera(**kw)
except espidf.IDFError as e:
    print("no camera:", e)
    raise SystemExit
print("sensor", cam.sensor_name, cam.width, cam.height, cam.supports_jpeg, cam.pixel_format == espcamera.PixelFormat.RGB565)
bmp = cam.take(1)
print("bitmap", type(bmp).__name__, bmp.width, bmp.height, hex(bmp[2, 2]), hex(bmp[102, 2]))
cam.hmirror = True
bmp = cam.take(1)
print("mirrored", cam.hmirror, hex(bmp[2, 2]), hex(bmp[157, 2]))
cam.hmirror = False
cam.reconfigure(pixel_format=espcamera.PixelFormat.JPEG, frame_size=espcamera.FrameSize.QVGA)
jpg = cam.take(1)
print("jpeg", type(jpg).__name__, len(jpg), bytes(jpg[:2]).hex(), bytes(jpg[-2:]).hex(), cam.width, cam.height)
cam.deinit()
print("done")
