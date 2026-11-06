def work(n):
    s = 0
    for i in range(n):
        s += i
    return s
def outer():
    a = work(200000)
    b = work(200000)
    return a + b
print("sum", outer())
