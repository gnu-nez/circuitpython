def key(x):
    s = 0
    for i in range(20000):
        s += i
    return -x
print("sorted", sorted(range(20), key=key)[:3])
