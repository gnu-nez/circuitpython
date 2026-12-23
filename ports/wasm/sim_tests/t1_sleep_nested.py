import time
def inner(n):
    for i in range(n):
        time.sleep(0.01)
        print("inner", i)
    return n * 10
def outer():
    r = inner(3)
    print("outer got", r)
    return r + 1
print("result", outer())
