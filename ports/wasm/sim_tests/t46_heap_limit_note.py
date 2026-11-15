# A long computation inside one call that runs Python from C (here a generator under sum())
# can't be collected in the simulator, which collects only between such calls: the heap grows to
# its limit with garbage and the allocation fails, where a board would have collected and gone
# on (review finding R23).  The console then says what happened, once, and names the build that
# collects anywhere (make SPILL_POINTERS=1), so the MemoryError isn't taken for the program's.
import time
try:
    result = sum(i * i for i in range(6000000))
except MemoryError:
    result = "MemoryError"
time.sleep(0.05)        # the note comes at the simulator's next step, at the latest here
print(result)
