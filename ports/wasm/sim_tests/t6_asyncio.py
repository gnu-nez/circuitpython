import asyncio
async def t(n):
    await asyncio.sleep(0.01 * n)
    return n
async def main():
    r = await asyncio.gather(t(3), t(1), t(2))
    print("gather", r)
asyncio.run(main())
