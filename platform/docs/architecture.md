# Architecture

## 1. Overview

```
                    ┌──────────────────────────────┐
                    │  Dashboard (React + Vite)    │  /app/    people, admin, menus, design, approvals
                    └──────────────┬───────────────┘
                                   │ HTTPS, session cookie + CSRF header, X-Org-Id
                                   ▼
┌─────────────────────────────────────────────────────────────────────────┐
│  API (Fastify 5, Node 24, TypeScript via native type stripping)         │
│   /api/v1/auth, /me, /members, /org, /locations, /notifications         │
│   /api/v1/assets, /designs, /templates                                  │
│   /api/v1/menus, /playlists, /schedules, /approvals, /releases          │
│   /api/v1/screens, /screen-groups, /device/* (device credential)        │
│   /api/v1/overview, /reports/*, /alerts, /audit, /internal/health       │
│                                                                         │
│   release.ts       immutable release compiler + per-screen manifests    │
│   menu-service.ts  availability, price, approvals, schedules            │
│   publish-service.ts approve / reject / withdraw requests               │
│   worker.ts        in-process tick (timed availability, offline alerts) │
└───────────────┬─────────────────────────────────┬───────────────────────┘
                │ SQLite (node:sqlite, WAL)       │ private files
                ▼                                 ▼
        apps/api/data/signage.db          apps/api/storage/objects/<org>/<asset>.<ext>
                                                  ▲
                                                  │ authenticated stream, range support
                    ┌─────────────────────────────┴──────────────┐
                    │  Player (browser receiver, React + Vite)   │  /player/
                    │  pairing → manifest → download → SHA-256   │
                    │  verify → IndexedDB store → activate       │
                    │  offline playback + schedule on device      │
                    └────────────────────────────────────────────┘
                    Device credential (Bearer dt.<screenId>.<hmac>) on all device calls
```

Three separately built artifacts (`apps/dashboard`, `apps/player-web`, `apps/api`) share one versioned API and the `packages/shared` contracts. The API serves the two built frontends under `/app/` and `/player/` for the local profile so one process is enough; they can also be hosted on separate origins (then adjust cookie/CSRF/CORS settings, see §7).

## 2. Technology choices (local profile)

| Concern | Local profile | Production upgrade path |
|---|---|---|
| Runtime | Node.js 24 (native TypeScript type stripping; no build step for the API) | Same |
| HTTP | Fastify 5, `@fastify/cookie`, `@fastify/multipart` | Same, behind a TLS terminator |
| Database | `node:sqlite` (`DatabaseSync`), WAL, foreign keys, `apps/api/data/signage.db` | Managed PostgreSQL. SQL is plain; move `db.ts` to a pool and translate `?` placeholders / `INSERT OR IGNORE` |
| Media storage | Local folder `apps/api/storage/objects/...`, streamed only through authenticated routes | Private S3-compatible bucket + signed short-lived URLs or a streaming proxy; keep the same asset IDs and SHA-256 |
| Worker | In-process `setInterval` tick every 30 s (`worker.ts`) + synchronous release compilation | Separate worker process; releases are already transactional; move periodic jobs to a queue with idempotent handlers |
| Rate limiting | In-memory fixed window (`util.ts`); keyed on the client IP from `X-Real-IP` when `VF_TRUST_PROXY=true` (Railway edge), else the socket address | Redis or gateway-level limiting |
| Sessions | Server-side `sessions` table, HttpOnly `vf_session` cookie | Same; add secure cookie (`VF_COOKIE_SECURE=true`) |
| Device auth | HMAC-signed bearer token bound to screen id and server secret; token hash stored on the screen row | Same, with a KMS-held secret; optionally short-lived refresh |
| Email | Not configured. Invitations return a single-use path the inviter copies | Transactional email provider for invitations and alerts |
| Transcoding | None (no ffmpeg). Files are validated and stored as uploaded | Media pipeline for thumbnails/renditions and codec normalisation |

The static marketing site in the repository root is not part of this platform.

## 3. Core flows

### 3.1 Pairing a screen
1. Player (unpaired) calls `POST /api/v1/device/pairing-sessions` with platform facts (platform, version, model, screen size, capabilities). API stores a session with a hashed bootstrap secret and returns a 6-character code (alphabet without ambiguous characters), the poll secret, and expiry (8 minutes).
2. Player polls `GET /api/v1/device/pairing-sessions/:id` with `X-Device-Secret`. Only pending/expired/claimed states are returned.
3. A signed-in member with `devices.pair` claims the code via `POST /api/v1/screens/pair` (code, name, outlet, orientation). Claim is a single `UPDATE ... WHERE status='pending'` inside a transaction; a code cannot be claimed twice, and expiry/use errors are explicit. The screen row is created with the reported platform facts.
4. On the next poll the API delivers the device token **once** (`deviceToken`), stores only its SHA-256 hash on the screen, and later polls return no token. A dashboard password is never entered on the display.
5. `POST /api/v1/screens/:id/unpair` retires the screen and clears the token hash; every device call then returns 401 `DEVICE_UNPAIRED`. The response says clearly when an offline screen cannot be wiped remotely.

### 3.2 Release compilation and delivery
- A **release** is created whenever the desired state of one or more screens changes: playlist publish, schedule save, menu/price/availability change affecting assigned screens, screen move/orientation change, rollback, timed availability restore. Releases are immutable.
- `compileRelease(orgId, actorId, source, screenIds, meta)` snapshots, per screen, the resolved default playlist, every schedule whose target set includes the screen (with the rule and effective playlist data for that screen's outlet), the design scenes, menu data (effective prices/availability for the screen's outlet) and asset metadata. It computes a manifest hash per screen, increments each screen's `desired_generation` monotonically, and marks older unfinished targets `superseded`.
- Each `release_targets` row holds the exact manifest JSON for one screen at one generation. The player only ever receives its own manifest.
- Delivery status per target: `pending` (compiled, not fetched), `delivered` (manifest fetched), `verified` (all files downloaded and checksum-verified on the device), `applied` (device activated the generation and acknowledged), `failed` (download/verify error on the device; alert raised), `superseded` (a newer generation replaced it before apply).
- Rollback compiles a new generation from the previous release's snapshot for the chosen screens. Generations never decrease.
- A player that reports `applied` for an older generation is answered with `stale: true`; a repeated `applied` for the same generation is idempotent.

### 3.3 Device sync (player core, `player-web/src/sync/playerCore.ts`)
1. Every 8 s (and on demand, on heartbeat hint, or after commands): `GET /api/v1/device/manifest` with `If-None-Match`. `304` means nothing to do. `{status:'waiting'}` means nothing published yet.
2. On a new manifest: for each asset, reuse the IndexedDB record if its SHA-256 matches; otherwise download `GET /api/v1/device/assets/:assetId` with the device credential, check byte length, compute SHA-256 with WebCrypto and compare with the manifest, then store the blob in IndexedDB (`vf-player-media`).
3. Report sync events: `downloading` → `verified`, or `failed` with the reason. A failure raises a `sync_failed` alert and notifies owners; the previous release keeps playing.
4. Activate atomically: persist the manifest to `localStorage`, create object URLs for the cached blobs, delete cached files that are not in the new manifest, then `POST /api/v1/device/applied`. If that call fails (network), the local activation stands and the acknowledgement is retried on later heartbeats; the manifest is re-fetched and acknowledged idempotently after a reload.
5. Heartbeat every 15 s: device time, state, current item (type, label, started time), active source, cache bytes, free bytes estimate, version, model, platform, screen size, sync flags. The API updates `last_seen_at`, current item and resolves offline/sync alerts. The heartbeat response carries `desiredGeneration`, `appliedGeneration`, `commandsPending`.
6. Commands: the player polls `GET /api/v1/device/commands` and posts results to `/device/commands/:id/result`. Allowed actions only: `sync_now`, `restart_player` (page reload in the browser player), `clear_cache` (delete unreferenced files, keep active release), `request_logs` (diagnostics returned as the command result). Unknown actions are rejected with `UNSUPPORTED_COMMAND`.
7. Playback events are batched every 6 s or 25 events to `/device/playback-events` (started/ended per item), giving proof-of-play evidence.

### 3.4 Playback
- On every second the player calls `resolvePlayback(manifest, now)` from `packages/shared/src/schedule.ts`: matching schedules are evaluated in each rule's IANA timezone (including windows crossing midnight, `weekly`, `daily`, `interval`, `once`, start/end dates), the highest priority wins, ties break by id; if none matches the default playlist applies; if neither exists nothing plays and an explanatory idle screen shows.
- Entries play in order: image/design/menu for `durationMs`; video until `ended` or `trimEndMs` (starting at `trimStartMs`). Designs render through the shared `SceneRenderer` with live menu bindings; menus render as a full-screen board with live items, prices and unavailable policy (`strike`, `dim`, `hide` plus a label); images/videos play from cached blobs.
- Audio policy: `video_only` with a volume, or `mute_all`. Browsers may block sound until a user gesture; the player then plays muted and shows a notice. A tap retries unmuted playback.
- The stage canvas is fixed 1920×1080 or 1080×1920 scaled to fit the viewport; `orientationMode: auto` picks the orientation from viewport shape.

### 3.5 Menus, availability and price approval
- Master catalogue: categories and items per organisation (`menu_items`), optional per-outlet overrides (`menu_item_overrides`). Effective values for an outlet are base values with the override applied; `effectiveItemsForLocation` computes them and `buildMenuData` renders the version snapshot used in manifests.
- Availability (`POST /api/v1/menus/availability`): requires `menus.availability`. Authorised staff/menu editors/outlet managers toggle immediately for their scope (outlet chosen; a single-outlet member is pinned to that outlet) when org setting `allowStaffAvailability` is on (default). Owners are notified of changes made by others and an audit entry is written. Staff without direct publish rights cannot change base availability across all outlets. Optional `untilMinutes` (1 minute – 7 days) restores availability automatically: the worker does it, compiles a release for affected screens and notifies owners. Every change compiles a release for affected screens only.
- Price (`POST /api/v1/menus/price`): only roles with `menus.price_apply` (owner, franchise owner) apply directly. Others with `menus.price_request` create an approval request with old and new price, outlet, reason and the affected screens that the change was validated against. A pending request changes nothing on any screen. On approval the service re-validates and applies; on rejection the request is kept with its reason. Price history rows record actor, outlet and approval id.
- Menu versions are snapshots: draft edits, then approve/publish (direct for roles with `content.approve`; others submit for approval). Publishing a menu alone does not change screens until a playlist that uses it is published or recompiled.

### 3.6 Approvals for restricted roles
- Direct publish roles: `owner`, `franchise_owner` (permission `releases.publish` / `content.approve`). Other roles submit immutable proposed versions through `POST /api/v1/playlists/:id/publish`, `POST /api/v1/schedules` (publish path), `POST /api/v1/designs/:id/publish`, `POST /api/v1/menus/:id/publish` or price requests; these create `approval_requests` with the target screens and a description.
- Approvers see a diff-style summary and the exact targets. Approving re-validates then publishes/compiles a release for those targets. Rejecting requires a reason and is retained. Requesters can withdraw pending requests.
- A conflicting change (e.g. the same item's price changed meanwhile) marks the request so the approver re-checks; the pending request still never changes a screen by itself.

### 3.7 Schedules
- `schedules` rows reference a playlist version and a JSON rule (`ScheduleRule`): timezone, start date, optional end date, weekdays, start/end time (end exclusive; end ≤ start crosses midnight), recurrence (`weekly`, `daily`, `interval` with `intervalDays` + anchor, `once`), priority, and target scope (screens, screen groups, outlet, or all).
- Validation (`POST /api/v1/schedules/validate`) reports invalid rules and overlapping windows, showing which rule wins by priority. Saving a schedule compiles releases for the target screens. Publishing a schedule for restricted roles goes through approval.

## 4. Security model

- **Tenant isolation:** every dashboard query filters by the active organisation from `X-Org-Id` (validated against the caller's memberships). Cross-organisation resource ids return 404. The smoke test asserts cross-tenant 404s.
- **Sessions:** random session token stored hashed; cookie `vf_session` is HttpOnly, SameSite=Lax, `Secure` when `VF_COOKIE_SECURE=true`. Sign-out and password change revoke sessions.
- **CSRF:** all non-GET dashboard requests need `X-CSRF-Token` equal to the session's CSRF token; missing or wrong token is 403.
- **Passwords:** scrypt with per-user salt; minimum length enforced. Sign-up, sign-in and pairing endpoints are rate-limited. IP keys come from `clientIp()` (`util.ts`): `X-Real-IP` only when `VF_TRUST_PROXY=true`, otherwise the socket address, so forwarded headers cannot bypass limits when no trusted proxy is in front.
- **MFA:** TOTP (RFC 6238) with recovery codes (hashed). Opt-in per user. `VF_REQUIRE_OWNER_MFA=true` makes owners enrol before other calls succeed. A TV pairing code is never a second factor for dashboard sign-in.
- **Permissions and scope:** preset roles map to permission keys (`packages/shared/src/permissions.ts`); routes call `requirePermission`. Outlet-scoped members are restricted by `inLocationScope` on screens, menus, availability, price, schedules, reports and exports. See [permissions.md](permissions.md).
- **Device credentials:** `dt.<screenId>.<hmac>` signed with the server secret; only a hash is stored on the screen; unpairing clears it. Assets are served to a device only when the asset id is in that screen's current manifest. Device tokens are bearer tokens — use HTTPS.
- **Uploads:** type detected from file content, not extension; HTML/SVG/scripts rejected (415); size limit 300 MB per file via multipart; served with `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`, and no inline execution outside safe image/video types; the dashboard previews media from the authenticated endpoint. Storage keys are random ids, not user file names.
- **Headers/CSP:** onSend sets `X-Content-Type-Options`, `Referrer-Policy: no-referrer`, `X-Frame-Options: SAMEORIGIN`, `Permissions-Policy`, and a strict `Content-Security-Policy` for HTML (self only, `img-src 'self' data: blob:`, `media-src 'self' blob:`, inline styles allowed for the renderer; asset endpoints are excluded so downloads are not affected).
- **Secrets:** `VF_APP_SECRET` must be set to a long random value outside local development; the fallback is a known development string. `VF_OPS_TOKEN` disables `/api/v1/internal/health` when unset (404).
- **Audit:** append-only `audit_events` for auth-affecting admin actions, approvals, price/availability changes, publishing, device pairing/unpair/commands, menu/design/playlist edits, alert open/resolve. Reports → Audit log and CSV export (permission `audit.read`).

## 5. Reliability and failure behaviour

| Failure | Behaviour |
|---|---|
| Device offline | Keeps playing last verified release and cached schedules using its own clock. Dashboard shows `offline` only after the heartbeat threshold; `last seen` is displayed. Offline alert opens after `offlineAlertMinutes` (default 3) by the worker; resolves on the next heartbeat. |
| Download interrupted / hash mismatch | Sync event `failed` sets the target error, keeps previous release playing, opens a `sync_failed` alert and notifies owners. Next sync retries; file bytes already verified in the same attempt are reused only if stored, otherwise re-downloaded. |
| API restarts | SQLite WAL keeps committed state. Players reconnect on their next poll. `/device/applied` is idempotent for the same generation. `VF_APP_SECRET` must be stable or device tokens become invalid (players would need re-pairing). |
| Duplicate or late device acknowledgements | Older-generation `applied` returns `stale: true` without change; repeated `applied` for the current generation is a no-op. |
| Unpair while device offline | Credential is revoked immediately on the server; local files on an offline device cannot be erased until it reconnects — the UI message states this. |
| Sync of a new generation while old one plays | Old manifest stays active until every asset of the new manifest is verified and stored; activation then swaps in one step. |
| Timed availability restore | Worker tick (30 s) restores, recompiles a release for affected screens and notifies owners. A superseded timer (`available_until_superseded`) does not restore an item that was made available again manually. |

## 6. Shared contracts (`packages/shared`)

- `permissions.ts` — permission keys, role presets, direct-publish roles.
- `schedule.ts` — `ScheduleRule`, `ruleActiveAt`, `resolvePlayback`, `nextOccurrences`, `localParts` (shared by API validation and player evaluation).
- `money.ts` — `formatMoney`, `parsePriceInput`, `minorToInput`; all prices are integer minor units.
- `scene.ts` — `Scene`/`SceneLayer` model for Design Studio, `MenuData`, asset ref, canvas orientations, font stacks.
- `manifest.ts` — `vf-manifest/1` schema: screen info, default playlist, schedules with playlists, designs, menus, playlists, assets (sha256, size, mime), audio policy, config.

The renderer (`packages/renderer/src/SceneRenderer.tsx`) is used both in the dashboard previews/editor and by the player, so previews and output use the same layout code.

## 7. Deployment topologies

### Local (what this repository runs)
Single Node process on `127.0.0.1:8787` with SQLite + local files, serving API, `/app/` and `/player/`. Good for development, demos and a single-machine pilot. Not suitable for multi-instance or internet exposure without TLS and the changes below.

### Single-server pilot
Run behind a TLS reverse proxy (Caddy/nginx) on a server with a stable domain, set `VF_APP_SECRET`, `VF_COOKIE_SECURE=true`, `VF_OPS_TOKEN`, back up `VF_DATA_DIR` and `VF_STORAGE_DIR`. Player devices need HTTPS (WebCrypto and browser storage expect a secure context; localhost is treated as secure). Browser autoplay with sound and kiosk/auto-start depend on the TV browser and are not guaranteed.

### Managed production
Move persistence to managed PostgreSQL and object storage, run the worker separately, terminate TLS at a load balancer, host dashboard and player on the same site (or add explicit CORS/CSRF handling for separate origins), add email delivery and identity/MFA policy as agreed, and add transcoding if device codecs require it. No code path prevents this; `db.ts`, `release.ts`, `worker.ts` and the upload handler are the main touch points. Multi-instance deployments must not share one SQLite file.
