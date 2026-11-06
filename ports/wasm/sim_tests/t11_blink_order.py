import time
log = []
start = time.monotonic()
for i in range(2):
    log.append(("on", round(time.monotonic() - start, 1)))
    time.sleep(0.3)
    log.append(("off", round(time.monotonic() - start, 1)))
    time.sleep(0.3)
print(log)
