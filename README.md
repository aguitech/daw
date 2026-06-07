# 🎚️ DAW — Estación de Audio

Web-based Digital Audio Workstation. Multitrack audio creation & editing, 100% in the browser.

## Features

- **Multitrack timeline** — Unlimited tracks, drag-to-position, resize clips
- **3 track types**:
  - 🎵 **Audio** — Drop audio files (or click "add track" and import)
  - 🎹 **Synth** — Click on the timeline to add notes (sine, square, saw, triangle)
  - 🥁 **Drums** — Click to add 16-step drum patterns (kick, snare, hat)
- **Live mixer** — Per-track volume fader, pan knob, VU meter, mute/solo
- **Clip editor** — Select any clip to tweak gain, pitch, and waveform
- **Transport** — Play/Pause/Stop/Record/Loop + BPM control
- **Export WAV** — Render the full project to a downloadable .wav file
- **Drag & drop** audio files anywhere on the page
- **Keyboard shortcuts**:
  - `Space` — Play/Pause
  - `R` — Record
  - `L` — Loop
  - `Esc` — Stop

## Tech

- Pure Web Audio API
- Zero dependencies
- Runs entirely client-side
- Offline render via `OfflineAudioContext` for export

## Run locally

Just open `index.html` in a browser, or:

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

Live at: **https://aguitech.github.io/daw/**
