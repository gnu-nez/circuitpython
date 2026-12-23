# Star-argument calls in a loop: each call's argument array must be freed when
# the call returns (the stackless VM with the pystack used to keep it until the
# caller returned, so a loop ran out of pystack after a few hundred calls).
def f(a, b, c, d=0, *rest, e=0, **kw):
    s = 0
    for _ in range(20):          # some work, so the VM can pause inside f
        s += a + b + c + d + e
    return s + len(rest) + len(kw)

class K:
    def m(self, a, b, c):
        return a + b + c

t, k, o = (1, 2, 3), {"e": 1, "z": 2}, K()
total = 0
for i in range(5000):
    total += f(*t)
    total += f(1, *t, 9, **k)
    total += o.m(*t)
print("star-args calls:", total)
def nested(n):
    return n if n == 0 else nested(*(n - 1,))
print("nested star-args recursion:", nested(40))
