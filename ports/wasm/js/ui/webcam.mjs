// The computer's webcam as an OV5640 part's picture (the page only: the browser asks first).  Frames from
// getUserMedia drawn to a canvas, about ten a second, given to the camera as RGB (dev.setPicture), which scales
// them to the size the program's driver set; in worker mode that call goes to the worker's camera.
const running = new WeakMap();

export async function startWebcam(dev, { width = 320, height = 240, fps = 10 } = {}) {
    if (running.has(dev)) return;
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width, height } });
    // The video in the page, out of sight (Safari plays a stream more surely in an element that's in the document),
    // and frames taken once it has one: play() isn't waited for (in Safari it can wait for a click, or for good).
    const video = document.createElement('video');
    video.muted = true; video.playsInline = true; video.setAttribute('playsinline', ''); video.srcObject = stream;
    video.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none';
    document.body.append(video);
    video.play().catch(() => {});
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    const timer = setInterval(() => {
        if (video.readyState < 2) { video.play().catch(() => {}); return; }      // (HAVE_CURRENT_DATA: a frame to draw)
        g.drawImage(video, 0, 0, width, height);
        const px = g.getImageData(0, 0, width, height).data, rgb = new Uint8Array(width * height * 3);
        for (let i = 0, o = 0; i < px.length; i += 4, o += 3) { rgb[o] = px[i]; rgb[o + 1] = px[i + 1]; rgb[o + 2] = px[i + 2]; }
        dev.setPicture(rgb, width, height);
    }, 1000 / fps);
    running.set(dev, () => { clearInterval(timer); stream.getTracks().forEach((t) => t.stop()); video.remove(); dev.setPicture(null); running.delete(dev); });
}

export function stopWebcam(dev) { running.get(dev)?.(); }
