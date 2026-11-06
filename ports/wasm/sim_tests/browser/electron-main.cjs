// Minimal Electron app for sim_tests/browser: one window, no sandbox (CI
// containers run as root).  Playwright drives it through CDP.
const { app, BrowserWindow } = require('electron');
app.commandLine.appendSwitch('no-sandbox');
app.whenReady().then(() => {
    const win = new BrowserWindow({ width: 1500, height: 1100, show: true });
    win.loadURL('about:blank');
});
