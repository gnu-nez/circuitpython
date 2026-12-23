# supervisor.reload() restarts the program at that call, as on a board (CircuitPython's VM
# raises what a method call scheduled as soon as the call returns), however long the frame
# has run.  Review finding R51: when the frame's time ran out at that same check, the pause
# was taken first and the program resumed past it, so the statement after reload() still ran
# (here it would leave a file; in t43_restart_frees_heap it removed the run counter).
import os
import supervisor
import time

def spend(n):                # a long stretch in C: no check until the next method call or jump
    return sum(range(n))

if "second" in os.listdir("/"):
    print("second run; the statement after reload() ran:", "ran_past" in os.listdir("/"))
    os.remove("/second")
else:
    n = 100000
    while True:              # how much summing takes 50 ms here (a frame is 8 ms)
        t = time.monotonic_ns()
        spend(n)
        if time.monotonic_ns() - t >= 50_000_000:
            break
        n *= 2
    with open("/second", "w") as f:
        f.write("x")
    sum(range(n))
    supervisor.reload()
    open("/ran_past", "w")
    print("still running after reload()")
