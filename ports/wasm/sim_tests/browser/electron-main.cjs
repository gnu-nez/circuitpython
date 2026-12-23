// Minimal Electron app for sim_tests/browser: one window, no sandbox (CI
// containers run as root).  Playwright drives it through CDP.
const { app, BrowserWindow } = require('electron');
app.commandLine.appendSwitch('no-sandbox');
// A fake microphone (a beep) that needs no permission prompt, for the
// "use my microphone" test.
app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.whenReady().then(() => {
    const win = new BrowserWindow({ width: 1500, height: 1100, show: true });
    win.loadURL('about:blank');
});
