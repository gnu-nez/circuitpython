# Debugging code.py in the simulator (VS Code)

`adapter.mjs` is a Debug Adapter Protocol server. It runs a board's **debug build** headless, with `mcp/simulator.mjs`, and gives VS Code (or any DAP client):
- breakpoints, and continue / step over / step in / step out / pause;
- the call stack;
- each frame's **arguments** and the module's **globals**;
- **evaluate** (the Debug Console, and hovers) in the stopped frame;
- the board's serial output in the Debug Console.

## 1. Build the debug build

From `ports/wasm`, in its own build folder (normal builds have no debugger and aren't slowed):

```
make VARIANT=standard DEBUGGER=1 BUILD=build-standard-debug                       # board "generic"
make VARIANT=browser BOARD=adafruit_pyportal DEBUGGER=1 BUILD=build-adafruit_pyportal-debug
```

The adapter looks for `build-<board>-debug/circuitpython.wasm` (`build-standard-debug` for `generic`), or takes `wasm` in the launch configuration.

## 2. Load the extension

`vscode/` is a small extension that registers the `circuitpython-sim` debugger type. It starts `node ../adapter.mjs`, so it needs Node 20 or later on the PATH. Either:
- **open `vscode/` in VS Code** and press F5 ("Run Extension"), which opens a window with it loaded; or
- **link it into your extensions folder:** `ln -s "$PWD/vscode" ~/.vscode/extensions/circuitpython-simulator-debug`, then reload VS Code. On Windows, make a directory junction into `%USERPROFILE%\.vscode\extensions`.

## 3. Debug

Open your CIRCUITPY folder (code.py, lib/, assets) and add `.vscode/launch.json`:

```json
{
  "version": "0.2.0",
  "configurations": [
    { "type": "circuitpython-sim", "request": "launch", "name": "code.py in the simulator",
      "program": "${workspaceFolder}", "board": "adafruit_pyportal" }
  ]
}
```

Set breakpoints in code.py or your libraries, and press F5.

## What to expect

- **Variables:**
  - *Arguments* shows the stopped function's arguments, and *Globals* the module's globals;
  - other local variables have no names in MicroPython's compiled code, so they can't be listed;
  - you can evaluate expressions using the arguments and globals.
- **Breakpoints inside code that runs from C** (a generator's body, a `key=` function, an asyncio task step) stop at the next line back in ordinary code. The simulator pauses only where it can resume.
- **The simulated hardware isn't connected** to this debugger. The board's devices run headless, as for MCP, with no page: buttons and sensors stay as they start. The browser page doesn't have these controls yet.

The protocol is tested by `sim_tests/debugger/test_dap.mjs` (a DAP session as VS Code runs one), and the debugger itself by `sim_tests/debugger/test_debugger.mjs`.
