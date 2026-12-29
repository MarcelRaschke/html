---
name: audio-visuals
description: Beat Architekt demo, DJ tooling, loudness, stems, live visuals
weight: 1
keywords: beat architekt, dj, rekordbox, cdj, xdj, ableton, touchdesigner, audio, loudness, true peak, stems, stem separation, visuals, webgl, osc, dmx, ndi, ipfs, track analysis, playlist, mix, crossfade, clipping, export, wav, mp3, lufs, track, bpm, key detection, beat, sequencer, synth, midi, visualizer, mixes, release master, mastering, master
---

# Audio and visuals expert

Contributes repo facts for skills about `demos/beat-architekt/` and related DJ tooling.

## Facts

- The demo is one large `demos/beat-architekt/index.html` plus `assets/`, `bridge/`, `deploy/` (relay, IPFS, Firebase) and `docs/` (roadmaps, privacy and accessibility notes).
- Tests are Playwright specs in `demos/beat-architekt/tests/specs/` (26 files). They measure values (EBU R128 loudness, true peak, exported files with ffprobe) instead of checking that functions exist.
- The Content Security Policy is inserted by a loader script because the build validator rejects `'wasm-unsafe-eval'` in a static meta tag.
- IPFS: never expose the API port 5001 publicly; use a reverse proxy with authentication.
- AI-generated audio and video must carry the provenance marking described in `demos/beat-architekt/docs/DATENSCHUTZ-KI-BARRIEREFREIHEIT.md`.

## Commands

```bash
cd demos/beat-architekt/tests && npx playwright test
```

## Gotchas

- Some specs need `ffmpeg`, `xmllint`, Java or network access and skip locally; in CI they are mandatory.
- Do not add audio files to the repository; fixtures are generated.
