# Monkers (Windows Desktop)

Monkers is a gesture-based desktop app that switches preview images when it recognizes your hand pose.

## Consumer Run (Default)

```bash
cd finger-monkey-lab
npm install
npm run dev
```

This launches the **consumer profile**:
- Guided simple UI
- Start/Stop + Settings button
- Automatic quick tune at startup (no manual calibration step)
- Friendly status messaging and non-blocking startup
- No in-app diagnostics or engineering panels

## Dev Profile (Internal)

```bash
npm run dev:devtools
```

This launches the **dev profile** with full diagnostics:
- Debug overlays
- Mapping panel
- Confidence/analytics/log views
- Diagnostics export and gateway tools

## Gesture Image Setup

Put images in:

```text
finger-monkey-lab/meme/
```

Auto mapping uses filename hints:
- contains `mouth` -> finger in mouth
- contains `index` -> index finger up
- contains `middle` -> two middle fingers
- contains `banner` -> welcome banner
- contains `logo` -> app logo

Unknown names are ignored in consumer mode.

## Consumer Settings

Open `Settings` in the app to access:
- Camera selector (auto-picks best camera by default)
- Sound cues toggle
- On-device learning toggle (local only)
- One-tap support pack export
- App version

Support pack output is written under:

```text
finger-monkey-lab/data/support/
```

Support packs are sanitized and do not include raw frames or image buffers.

## Sidecar Runtime

Tracking launch priority:
1. `MONKERS_SIDECAR_BIN`
2. `native-tracker/build/monkers-tracker.exe`
3. `python native-tracker/sidecar.py`

Install sidecar requirements for Python mode:

```bash
python -m pip install -r native-tracker/requirements.txt
```

Optional sidecar executable build:

```bash
npm run sidecar:build
```

## Build Installer

```bash
npm run dist:win
```

## Tests

```bash
npm test
```

## Notes

- Consumer mode intentionally hides technical diagnostics.
- Dev profile keeps full engineering tooling.
- Startup overlay is deadline-based and should not block indefinitely.
- Use only local images you have rights to use.
