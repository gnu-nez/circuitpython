import time
def key(x):
    time.sleep(0.005)
    return -x
print("sorted2", sorted([3, 1, 2], key=key))
