// The computer's webcam as an OV5640 part's picture (the page only: the browser asks first).  Frames from
// getUserMedia drawn to a canvas, about ten a second, given to the camera as RGB (dev.setPicture), which scales
// them to the size the program's driver set; in worker mode that call goes to the worker's camera.
const running = new WeakMap();

export async function startWebcam(dev, { width = 320, height = 240, fps = 10 } = {}) {
    if (running.has(dev)) return;
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width, height } });
    const video = document.createElement('video');
    video.muted = true; video.playsInline = true; video.srcObject = stream;
    await video.play();
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    const timer = setInterval(() => {
        g.drawImage(video, 0, 0, width, height);
        const px = g.getImageData(0, 0, width, height).data, rgb = new Uint8Array(width * height * 3);
        for (let i = 0, o = 0; i < px.length; i += 4, o += 3) { rgb[o] = px[i]; rgb[o + 1] = px[i + 1]; rgb[o + 2] = px[i + 2]; }
        dev.setPicture(rgb, width, height);
    }, 1000 / fps);
    running.set(dev, () => { clearInterval(timer); stream.getTracks().forEach((t) => t.stop()); dev.setPicture(null); running.delete(dev); });
}

export function stopWebcam(dev) { running.get(dev)?.(); }
