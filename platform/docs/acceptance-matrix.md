# Acceptance matrix and verification evidence

What was actually checked for this build, and what was not. Re-run the commands in `README.md` after any change.

## 1. Automated and direct checks run for this build

| # | Check | How | Result |
|---|---|---|---|
| 1 | API end-to-end flow | `node --test apps/api/test/smoke.test.mjs` (spawns a fresh API on a random port with a temp data folder) | **Pass** (ran repeatedly, including after the idempotent `/device/applied` change) |
| 2 | Dashboard type check | `npx tsc -p apps/dashboard/tsconfig.json --noEmit` | **Pass**, no errors |
| 3 | Player type check | `npx tsc -p apps/player-web/tsconfig.json --noEmit` | **Pass**, no errors |
| 4 | Production builds | `npm run build` (Vite build of dashboard and player) | **Pass**; dashboard `dist` and player `dist` written |
| 5 | Server start and static routes | `PORT=8787 node apps/api/src/server.ts`; `GET /api/v1/health`, `/app/`, `/app/signup`, `/player/` | **Pass** (200s; health JSON) |
| 6 | Browser: dashboard sign-in and first-run | Local Chromium preview: open `/app/` → redirected to `/app/signin`; opened `/app/signup`; filled the form; created a workspace; landed on Overview with real counts, setup checklist and audit entry | **Pass**; no page errors (one expected 401 from `/me` before sign-in) |
| 7 | Browser: pairing | Player tab showed a 6-character code and live countdown; entered the code with a screen name in Screens → Add screen; dashboard showed "Screen paired"; player tab switched to "Waiting for content" without a reload | **Pass** |
| 8 | Browser: content compile and first playback | Seeded demo content against the running API (category, 4 items, menu approved, design from template, one uploaded PNG asset, playlist with image + design + menu) and published to the paired screen. Player log showed manifest 200 → sync-events → asset 200 → applied 200 → blob image load → playback-events 200; menu board rendered on the stage with real prices | **Pass** |
| 9 | Browser: cached resume | Reloaded the player tab; it resumed from the locally stored manifest and reached a new manifest check that returned 304 | **Pass** |
| 10 | Browser: live availability update | Marked "Masala Chai" unavailable through `POST /api/v1/menus/availability`; within one heartbeat/poll cycle the player pulled the new generation and showed the item struck through with a "SOLD OUT" label; restored afterwards | **Pass** |
| 11 | Browser: telemetry and reports | Reports → Device health showed Counter TV online, generation ratio, applied release, current item from heartbeat; Playback tab loaded "Playback evidence" with reported events | **Pass** |
| 12 | Browser: page sweep | Visited Studio, Playlists, Master Menu, Create Menu, Quick Controls, Schedule, Releases, Approvals, Outlets, Team, Settings, Help, Media, Screens inside the running dashboard | Rendered without console errors (structural check only, not every control exercised) |
| 13 | Idempotent apply acknowledgement | Found during browser test: repeated `POST /device/applied` for the same generation returned 500 (unique `device_events.event_uuid`). Fixed: early idempotent return + `INSERT OR IGNORE`. Re-ran smoke test and browser flow | **Pass** after fix |
| 14 | Asset rendering stability | Found during browser test: manifest re-checks recreated blob URLs for unchanged assets, which could reload the current image. Fixed: existing object URLs are kept for assets that remain in the manifest | Code changed; re-observed playback after reload without failing image loads |

Not run here: automated UI tests, accessibility audit (screen reader / axe), load or soak testing, Firefox/Safari checks, physical TV hardware, backup-restore drill, email delivery.

## 2. Requirement coverage (build status)

Legend: **Done** (implemented and exercised by the API test and/or browser check), **Done – UI only light check** (implemented; UI loaded but every control not individually exercised), **Partial**, **Not built**.

| Area | Requirement | Status | Evidence / notes |
|---|---|---|---|
| Auth | Signup/signin/signout, sessions, CSRF, scrypt, rate limits | Done | Smoke test (CSRF 403, signin, cross-tenant 404s); browser signup |
| Auth | Owner MFA (TOTP + recovery codes, enforcement flag) | Implemented, not exercised end-to-end | TOTP setup/enable/disable routes and Settings UI exist; the smoke test does not cover the TOTP round trip and it was not tested with an authenticator app in the browser check |
| Access | Roles, permissions, outlet scopes, invitations | Done | Smoke test invites an admin and checks restricted staff behaviour; Team UI render checked |
| Screens | 6-char single-use pairing code, expiry, one-time credential delivery, revoke on unpair | Done | Smoke test covers pending → claim → token once → second poll no token → reuse 409 → unpair 401; browser pairing |
| Screens | Heartbeats, real online/offline, current item, device facts | Done | Smoke test heartbeat; browser showed online + current item |
| Releases | Immutable releases, per-screen manifest, generations, statuses, 304, rollback, retry | Done | Smoke test: publish, manifest, asset, applied, 304, availability generations, rollback; browser 304 loop |
| Releases | Apply latency and delivery report, CSV exports | Done | Reports API + UI tabs; CSV endpoint in smoke test |
| Media | Upload validation by content, private storage, authenticated delivery, archive/restore/delete rules | Done | Smoke test PNG 201, HTML 415, file 200; browser downloaded the asset via device API |
| Media | Server transcoding, thumbnails, duration probing | Not built | No ffmpeg in environment; documented |
| Design Studio | Canvas editor (drag, resize, layers), templates, bindings, revision on publish, preview | Done – UI only light check | Editor page loaded; template scene compiled into release and displayed on the player (browser check showed the design slide "OUR MENU …") |
| Playlists | Sequential timeline, durations, image/video/design/menu entries, preview, publish, audio policy | Done | API test creates playlist with 3 entry types and publishes; browser played all three slides |
| Playlists | Fade transition rendering, background music, split screen | Not built | Documented |
| Dynamic menu | Master catalogue, outlet overrides, Create Menu, snapshot versions, approve/publish | Done – UI only light check | API test creates category/items/menu, approves; browser rendered menu board from the compiled release |
| Dynamic menu | Immediate availability for authorised staff + timed auto-restore + owner notification | Done for immediate toggle; timed restore implemented, not covered by the automated test | Smoke test: staff availability is immediate (generation bumps, owner notification exists); browser showed live SOLD OUT then restored. The worker's timed restore code path exists but was not exercised by a test |
| Dynamic menu | Price proposals, owner approval, price history, applies only after approval | Done | Smoke test: proposal → owner approve → new price on device (27900) |
| Approvals | Restricted roles submit immutable proposals; approve/reject/withdraw; exact targets | Done | Smoke test restricted playlist submit → approve; rejects/withdraw endpoints exist |
| Schedule | Rules (weekly/daily/interval/once, dates, cross-midnight, priority, timezone), validation, conflicts, compile into release, offline device evaluation | Done | Smoke test schedule publish + conflict validation; shared `resolvePlayback` used by player (browser playback used default playlist; scheduled switching not separately watched in browser) |
| Player | Pairing UI, download → verify → cache → activate, offline cached playback, heartbeats, commands, proof-of-play, admin overlay | Done (browser tested on Chromium localhost) | Browser checks 7–12; admin overlay and commands not clicked in browser (commands covered in API test `sync_now`, reject `shell_exec`) |
| Player | Native Android TV / Tizen / webOS / Fire TV packages | Not built | Documented in `device-compatibility.md` |
| Ops | Overview, reports, alerts, audit, notifications, internal ops endpoint, health | Done – UI light check | Smoke test covers overview, notifications, export, audit and playback reports; browser opened Reports (device health, playback). `/internal/health` and alert ack/resolve were not exercised by the automated test |
| Ops | Email delivery of invitations/alerts | Not built | Invitations return copyable link; notifications in-app |
| Deployment | Local single-process deployment, env template, run instructions, backup/restore docs | Done (docs + local run) | `.env.example`, `operations.md`, `README.md` |
| Deployment | Managed PostgreSQL/S3/queue deployment, CI/CD, TLS setup | Not built | Upgrade path documented |
| QA | Load/resilience/a11y/Firefox-Safari/physical TV tests | Not run | See limitations |

## 3. Spec milestone gates (from the product brief) — status

| Phase | Gate summary | Status in this repository |
|---|---|---|
| P0 Design & decisions | ADRs, compatibility investigation, decision register | **Partial**: decision register (`decisions.md`), architecture and compatibility matrix written; wireframes/OpenAPI/cost model are this API doc and UI, not separate artifacts; open business decisions listed |
| P1 Foundation | Monorepo, auth, org/location, shared contracts, audit | **Done for local profile** (PostgreSQL/CI not built) |
| P2 Player & pairing | Separate dashboard/receiver, single-use code, screen registry, heartbeat, browser receiver | **Done for browser player**; native Android/Google player not built |
| P3 Media & publish pipeline | Upload, private storage, manifest/release compiler, verify/activate, statuses, rollback, offline loop | **Done**; server transcoding/thumbnails not built |
| P4 Full Content Studio | Canvas, templates, layers, revisions, shared renderer, timeline, preview, audio/transitions | **Mostly done** for single-canvas designs and sequential playlists; fade, animation, multi-track not built |
| P5 Dynamic Menu | Catalogue, Create Menu, Change controls, bindings, effective outlet values, availability/price | **Done** |
| P6 Multi-outlet + approvals | Scoped roles, invitations, approvals, notifications | **Done**; custom scoped roles and email not built |
| P7 Calendar/advanced publishing | Recurrences, conflicts, fallback, history, rollback, preview | **Done**; temporary "play now" override not built |
| P8 Operational controls | Settings, alerts/reports/export, commands, internal ops, help docs | **Done** for local profile; retention purge and usage accounting beyond storage not built |
| P9 Platform validation & QA | Physical Android/Google TV, Tizen/webOS, capability matrix, cross-device/perf/a11y/security tests | **Not done** (no hardware, no native packages). Compatibility matrix states "not built" |
| P10 Production readiness | Managed deployment, monitoring, backup restore drill, pilots, approvals | **Not done**; local deployment and runbook only |

## 4. What to verify next (priority order)

1. Run a backup and restore drill with the procedure in `operations.md` on a copy of the data folder.
2. Exercise every dashboard editor control in a browser (Studio drag/resize, playlist reorder, schedule calendar, approvals approve/reject/withdraw) and add UI tests.
3. Test the player in Firefox/Safari and in a real TV browser over HTTPS (pairing, video codec, storage quota, autoplay, kiosk).
4. TOTP enrol/disable round trip with an authenticator app.
5. Load test: 50–100 simulated devices polling manifest/heartbeat/download concurrently; measure compile time on large playlists.
6. Accessibility pass and responsive screenshots at mobile/tablet widths.
