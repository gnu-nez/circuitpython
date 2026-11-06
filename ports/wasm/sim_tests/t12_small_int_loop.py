def work(n):
    s = 0
    for i in range(n):
        s = (s + i) & 0xFFFFF
    return s
print("masked", work(300000), work(300000))
