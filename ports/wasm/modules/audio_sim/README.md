# Audio modules (simulated, silent for now)

`audiocore` and `audioio` in Python, frozen into boards whose real firmware has them (the Circuit Playground Express). The API, the timing and the errors behave as on a board:
- `AudioOut.play()` plays for as long as the sample lasts at its sample rate (or until `stop()` when looping);
- `playing` and `paused` follow along.

No sound comes out yet. Sending the samples to the page (WebAudio) is a FUTURE-WORK item, and these modules may then become C, like the real ones.
