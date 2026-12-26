# Device compatibility matrix

Honest status as of this build. "Tested" means exercised in the development browser on localhost against the running API (Chromium-based). Nothing here is certified on physical TVs.

| Platform | Status | What exists | What is missing / unknown |
|---|---|---|---|
| **Desktop / laptop browser (Chromium-based)** | **Built and tested** (localhost, development machine) | Full player at `/player/`: pairing code screen, download → SHA-256 verify → IndexedDB → activate, offline playback from cached release, schedules, menus/designs/images/video, heartbeats, commands, admin overlay (Shift+I or Admin button), proof-of-play events | Sound may need one tap (autoplay policy); kiosk/auto-start depends on OS/browser; no screen-awake lock |
| **Desktop Firefox / Safari** | Targeted (should work), **not tested** | Same web player | Different codec support and IndexedDB/storage behaviour; autoplay and fullscreen behaviour differ; not verified here |
| **Smart TV browser (Android TV browsers such as TV Bro / Puffin, Tizen browser, webOS browser)** | **Targeted, not tested on hardware** | The same web player can be opened in a TV browser over HTTPS | Real TV browsers often restrict codecs (H.264 profiles), storage quota, IndexedDB, fullscreen and autoplay; timer throttling; remote-control navigation is limited to what the browser supports; unclear how long tabs stay alive. Treat as "may work", not supported |
| **Android TV / Google TV native app** | **Not built** | Nothing. No APK/AAB, no Kotlin/Media3 shell, no boot receiver, no kiosk policy, no D-pad pairing UI | Needs a native shell reusing the same device API and manifest format (`docs/api.md`), local file cache, boot/foreground service, remote-key handling, store listing and physical device tests |
| **Samsung Tizen (TizenBrew / store)** | **Not built** | Nothing | Separate web-app packaging, store review, capability testing |
| **LG webOS** | **Not built** | Nothing | Separate packaging, store review, capability testing |
| **Amazon Fire TV** | **Not built** | Nothing | Separate native shell; treat as Android TV variant after Android TV is done |
| **Windows / macOS / Linux native desktop app** | **Not built** | Nothing | Browser player or an Electron/Tauri shell reusing the web player would both be new work |
| **Apple TV / iPad kiosk app** | **Not built** | Nothing | Future evaluation only |
| **Raspberry Pi / HDMI stick / BrightSign / other hardware players** | **Not built** | Nothing | Future evaluation only |

## Browser player capability checklist (what the device API requires)

A receiver must be able to:

1. Store a device credential and a manifest JSON locally across restarts.
2. Store binary blobs locally (IndexedDB in the browser player) and play them back.
3. Compute SHA-256 of downloaded bytes (WebCrypto in a secure context, or native crypto in a native app).
4. Make HTTPS requests with custom headers (`Authorization`, `If-None-Match`, `X-Device-Secret`) and read JSON plus binary responses with `Range` support for video.
5. Render the scene model (`packages/renderer`) and menu data, or implement the same layout rules natively.
6. Keep a timer/scheduler running for playback durations, heartbeats and schedule checks.

## Media support in the browser player

- **Images:** whatever the browser renders (PNG, JPEG, WebP, GIF). Served from verified local blobs.
- **Video:** whatever the browser can decode and play from a blob URL with `playsInline`; typically H.264/AAC in MP4 and some WebM. No transcoding is done on the server. A codec the device cannot play fails at playback (the item shows a missing/blank slide and the next entry continues after the trim/end fallback); there is no codec pre-check.
- **Audio:** audio assets can be uploaded and kept in the library but the player plays only video sound according to audio policy; standalone audio entries and background music are not played.
- **Orientation:** the stage is 1920×1080 or 1080×1920 scaled to fit. On a TV set to portrait rotation without a portrait display, use a portrait layout instead.
- **Autoplay with sound:** if blocked by the browser, playback starts muted with an on-screen notice; a tap tries to unmute (when audio policy is `video_only` with volume > 0). `mute_all` always plays muted.

## What must happen before claiming a TV platform

1. Build and sign the native package (start with Android TV / Google TV).
2. Reuse `/api/v1/device/*` and `vf-manifest/1` unchanged; add native storage/verification and a boot receiver.
3. Test on physical devices: pairing with remote only, code expiry/reuse, reboot recovery, network loss and recovery, power cut during download, codec set, long-duration looping, memory/storage limits, clock drift, DNS/TLS, kiosk policy and store requirements.
4. Record the tested models, firmware and results in this matrix. Until then, mark the platform "not built".
