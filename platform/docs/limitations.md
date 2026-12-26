# Known limitations

These are real gaps in this codebase. Do not market or promise them as available.

## Platform and packaging

- **No native TV apps.** There are no builds or packages for Android TV / Google TV, Samsung Tizen, LG webOS, Amazon Fire TV, Windows, macOS or Apple TV. The only receiver in this repository is the browser player (`/player/`). See [device-compatibility.md](device-compatibility.md).
- **Browser player constraints.**
  - It runs only while the browser tab/page stays open. It cannot start itself after a TV reboot, cannot keep the screen awake, and cannot restart the browser. Kiosk mode depends on the device/browser, not on this software.
  - Autoplay with sound is controlled by the browser. If the browser blocks unmuted playback, the player plays muted and shows a notice ("tap once to enable sound"). There is no uploaded sound file or background music track.
  - `restart_player` reloads the page; it does not restart a TV or the browser process.
  - Files are cached in IndexedDB tied to the browser profile and origin. Clearing site data, private mode, or a different browser profile loses the cache (content re-downloads when online). There is no free-space management beyond the storage estimate shown in admin diagnostics.
  - SHA-256 verification needs WebCrypto, which browsers expose only in secure contexts: HTTPS or `localhost`. Opening the player by a plain `http://` LAN IP on a TV browser will fail verification with a clear error.
  - Browsers may throttle timers in background tabs; keep the player tab in front or fullscreen.
  - Only codecs supported by that browser/device decode.
- **No offline remote wipe.** Unpairing revokes the credential on the server immediately, but a device that is offline keeps its local files until it reconnects. The UI states this on unpair.
- **No continuous screen preview, screenshots or remote desktop.** The dashboard "Published preview" shows the compiled content (menu/scene/image/video preview), not a live capture of the TV. "Current item" is what the device reports in its heartbeat.
- **Device clock trust.** Schedules are evaluated with the device clock and the rule timezone. If the TV clock is wrong, scheduled content plays at the wrong time. There is no server time correction.

## Server and infrastructure

- **Local deployment profile only.** One Node process with SQLite and local disk files. No managed PostgreSQL, object storage, CDN, load balancer, multi-instance support, or infrastructure-as-code. Running two API instances against the same SQLite file is not supported.
- **Worker runs in-process.** Timed availability restore and offline alerts run inside the API process every 30 seconds. If the API is down, no ticks run; missed restores run on the next tick after start. A crash mid-tick is covered by transactions only per database call, not across the whole tick (each step is idempotent or re-evaluated).
- **Rate limiting is in-memory.** It resets on restart and does not coordinate across instances. Behind the Railway proxy (`VF_TRUST_PROXY=true`) limits are keyed per visitor IP from `X-Real-IP`; callers that share one public IP share one limit. Without the flag, the socket address is used and forwarded headers are ignored.
- **No TLS or domain setup.** Local profile serves plain HTTP on 127.0.0.1. Before exposing to devices: reverse proxy with HTTPS, set `VF_APP_SECRET` and `VF_COOKIE_SECURE=true`. Weak fallback secret is used if `VF_APP_SECRET` is unset.
- **Single origin assumption.** Dashboard and player are served from the same origin as the API. If you host them separately, cookies (`SameSite`), CSRF, CSP and fetch base URLs need configuration that is not implemented.
- **No email sending.** Invitations return a copyable link; notifications are in-app only. Password reset by email is not built (owners can invite again / members change their own password).
- **No database migrations framework.** `schema.sql` uses `CREATE TABLE IF NOT EXISTS` and is applied at every start for fresh databases. There is no versioned migration tool: changing an existing table needs a manual `ALTER TABLE` on the deployed database file. Moving to PostgreSQL should come with a proper migration tool.
- **Release compile is synchronous.** A publish or menu edit compiles manifests inline. With very large playlists or thousands of targeted screens this will be slow; move compile to the queue/worker at that scale.
- **No transcoding, thumbnails or media processing.** Files are content-checked and stored as uploaded. Video/audio metadata (`durationMs`, dimensions) comes from values supplied at upload or left empty; there is no ffmpeg-based probing, poster generation, codec conversion or bitrate limits. Unsupported codecs are stored and delivered but may not play on a given device.

## Product scope not implemented

- Background music playlists/tracks, split-screen or multi-zone layouts, overlays on top of video, picture-in-picture, live streams, web pages, RSS/social feeds, touch interactivity, menus in multiple simultaneous playlists beyond sequential entries.
- Playlist transitions: `fade` is stored and validated but playback cuts.
- "Play now" temporary override, discount/percentage promos, tax display, scheduled price changes, combo/option pricing, stock counts, multiple currencies per organisation, translated menus, allergens/nutrition fields.
- Custom roles (only the seven presets exist; permissions of a preset are fixed). Outlet-level role assignment beyond membership scope. Operating model (COCO/FOCO/FOFO) is stored per outlet for reference and does not change permission rules.
- Approval expiry, escalation, comments/chat, bulk approvals, or notifications to submitters other than the in-app result. Approval conflict detection marks some conflicts for re-check; it is not a full three-way merge.
- Automatic retention/purge jobs for drafts, rejected requests, audit, playback events, notifications or archived media. Deletion is manual (archive then delete) and the DB grows until purged.
- Billing, pricing plans, per-screen entitlement enforcement beyond the storage quota, usage reports per screen-minute.
- Reports limited to: device health, release delivery (with apply latency), playback proofs (started/ended counts), storage usage, alerts, audit log and CSV exports of the same. No audience estimates, uptime percentages, cost analytics or charts over time.
- Screen groups are selection helpers in the dashboard; there is no group-level command or bulk action endpoint.
- Mobile apps for the dashboard; dashboard is a desktop-first responsive web page.
- Localisation: English only, one layout direction. Currency formatting supports the listed currencies; prices use 2 decimals.
- Accessibility was considered (labels, keyboard focus styles, semantic buttons, accessible names on icon buttons) but has **not** been audited with a screen reader or automated WCAG tool, and contrast was tuned visually only.

## Security notes and cautions

- Device tokens are long-lived bearer tokens. HTTPS is mandatory in any non-local deployment; there is no token rotation or per-device certificate.
- TOTP MFA is available for all users and enforceable for owners, but there is no organisation-wide MFA enforcement for other roles and no WebAuthn/passkeys.
- No account lockout beyond in-memory rate limits; no CAPTCHA; no breached-password checks.
- Session lifetime and idle timeout are fixed defaults; there is no "remember me" or admin session management UI beyond disabling a member.
- CSP allows inline styles because the scene renderer uses style attributes. Scripts are self-only. No third-party scripts are loaded.
- Uploads: 300 MB limit per file (multipart), content-sniffed allow-list for image, video and audio. Malicious files inside allowed formats are not scanned by antivirus.
- Backup/restore is a documented manual copy procedure ([operations.md](operations.md)); it was not tested as part of an automated suite in this environment.

## Claims to avoid

Do not say: "runs on any smart TV", "works on Android TV / Samsung / LG / Fire TV", "auto-starts after power cut", "remote wipe of offline TVs", "email notifications", "cloud-hosted on PostgreSQL/S3", "transcodes any video", "real-time screen preview", "AI menus", "POS sync" or "billing plans". None of these are built.
