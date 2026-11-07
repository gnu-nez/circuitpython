# Audio modules (simulated)

`audiocore` and `audioio` in Python, frozen into boards whose real firmware has them (the Circuit Playground Express). The API, the timing and the errors behave as on a board:
- `AudioOut.play()` plays for as long as the sample lasts at its sample rate (or until `stop()` when looping);
- `playing` and `paused` follow along.

The samples go through `_simaudio` (`port/simaudio.c`) to the host. On the page they play through WebAudio, when the speaker is enabled and sound isn't muted. In Node (tests, MCP) they're recorded, with a pitch estimate. These modules may become C later, like the real ones.
