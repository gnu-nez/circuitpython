// Test device for t39_uart_short_read.py: the generic board's TX (GPIO1) wired to its RX (GPIO0).
export function setup(bus) {
    bus.addPinDevice({ onUartWrite(tx, bytes, b) { if (tx === 1) b.uartFeed(0, bytes); } });
}
