# The heap a run grew into is given back when the VM restarts, and a file the run left open is
# closed (its data kept), as a board's end of run does.  Review finding R24: each restart
# started a new heap without freeing the areas the last one had added, so after enough runs
# that needed a big heap (256 MB in all) nothing more could be had; and no finaliser ran.
# Twelve runs of 300 KB each, by supervisor.reload(): with the memory model (the generic boards' pool, the Pico 2 W's
# 420 KB) a heap not given back fails by the second run (it was 30 MB each, against the simulator's old 256 MB).
import os
import supervisor

try:
    with open("/runs") as f:
        runs = int(f.read())
except OSError:
    runs = 0
if runs < 12:
    try:
        big = bytearray(300 * 1024)
    except MemoryError:
        print("run", runs, "couldn't have 300 KB")
        try:
            os.remove("/runs")
        except OSError:
            pass
        raise SystemExit
    with open("/runs", "w") as f:
        f.write(str(runs + 1))
    left_open = open("/left_open.txt", "w")
    left_open.write("written in run %d, never closed" % runs)
    supervisor.reload()
os.remove("/runs")
with open("/left_open.txt") as f:
    print("after", runs, "runs of 30 MB each, and the file left open holds:", repr(f.read()))
os.remove("/left_open.txt")
