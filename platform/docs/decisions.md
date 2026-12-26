# Decisions register

This file records engineering decisions taken to build a working system, and business/platform topics that remain open and need an owner decision. Do not turn a provisional default into a customer promise without sign-off.

## A. Decisions taken for this build (safe defaults)

| # | Topic | Decision | Why / consequence |
|---|---|---|---|
| A1 | Product name | "Velocity Forze Digital Signage" is used as a working name under the Velocity Forze parent brand. | The brand and DNS are not finally approved. Rename text, manifests and docs when approved. |
| A2 | Application split | Dashboard (`/app/`), player (`/player/`) and API are separate build artifacts that share one versioned API and shared packages. | Matches the requirement for separate dashboard and receiver; enables different release cadence and hosting. |
| A3 | Local profile | Node 24 + Fastify 5 + SQLite (`node:sqlite`) + local private file folder + in-process worker. | One command runs everything on a laptop with no external service. Schema and service layer are written so PostgreSQL/object storage can replace them. |
| A4 | Device credentials | Pairing code is single-use, 6 characters, 8-minute expiry. After claim the player receives its own bearer credential once; the server stores only a hash. Every device call uses that credential; unpairing revokes it. | A TV never holds a dashboard password; a displayed code cannot be reused as a token. Bearer tokens require HTTPS in production. |
| A5 | Asset delivery | Device downloads assets through authenticated `/api/v1/device/assets/:id`, only for assets in its current release manifest. | Avoids public URLs and signed-URL expiry complexity for the local profile; range requests are supported for video. |
| A6 | Manifest | `vf-manifest/1` JSON per screen per generation, delivered with ETag/If-None-Match. The manifest contains everything needed to play offline. | One self-contained artifact; no runtime dependency on the dashboard for playback. |
| A7 | Releases | Releases are compiled synchronously inside a transaction and are immutable. Every state change that affects screens compiles a release for only the affected screens. | Deterministic, immediately consistent; volume is low (tens to hundreds of screens per org). Move to a queue when compile volume grows. |
| A8 | Rollback | Rollback compiles a new generation from a previous release's per-screen snapshot. | Keeps generations monotonic and audit-friendly; duplicate `applied` calls are idempotent. |
| A9 | Direct publish roles | `owner` and `franchise_owner` publish directly. Other roles submit immutable proposals for approval; price changes by non-privileged roles are always proposals. | Matches "owner direct path, restricted edits need approval". |
| A10 | Staff availability | `menus.availability` holders toggle availability immediately inside their scope; owners are notified and an audit entry is written. A policy toggle `allowStaffAvailability` (default on) can restrict this to owners/franchise owners. Timed restore is 1 minute – 7 days. | Spec allows immediate availability for authorised staff; the toggle gives owners a way to tighten it without code changes. |
| A11 | Outlet overrides | Effective menu values = base value with outlet override applied. Overrides exist for price and availability. | Simple precedence that is easy to explain. A franchise may later require central locks on specific items or fields; not built. |
| A12 | Schedules | Deterministic end-exclusive windows in the rule's timezone; midnight-crossing windows count the starting day; priority decides overlaps (higher wins, tie by id); default playlist is the fallback. | Shared function between API validation and device evaluation avoids drift. Conflict validation requires explicit priority, never silent overlap. |
| A13 | Playlists | Sequential entries; video plays to end or trim end, images/designs/menus use `durationMs`. `fade` exists in data but the player cuts. Audio policy applies to video sound only. | Matches the tested scope; no background music or multi-zone composition yet. |
| A14 | Menus on screens | Menus render from structured data on the player at play time. A price or availability change only needs a new manifest, not a redesign. Designs bind to products and menus for live values; static images never change. | Core product requirement. |
| A15 | Device time vs server time | Player evaluates schedules with its own clock and the rule timezone. Server `last_seen_at` is the dashboard's source for online state. | Offline playback must still follow schedules. Device clock drift can change schedule timing; there is no NTP check yet. |
| A16 | Heartbeat / online threshold | Heartbeat every 15–20 s; online when last heartbeat is newer than `offlineThresholdSeconds` (default 90 s, configurable 20–3600). Offline alert after `offlineAlertMinutes` (default 3). | Avoids flapping on slow TV browsers while showing offline quickly. |
| A17 | Remote commands | Only `sync_now`, `restart_player`, `clear_cache`, `request_logs`. `restart_player` reloads the player page in the browser player. | No shell, no arbitrary commands, no remote desktop. Native apps would map `restart_player` to process restart. |
| A18 | Storage quota | Configurable `mediaQuotaBytes` per organisation (default 5 GB) enforced on upload. | It is a technical limit, not a commercial tariff. |
| A19 | Retention | Audit log, rejected approvals and price history are kept. Media can only be archived when unreferenced, and deleted only after archiving. Archived items are hidden from pickers. | Protects rollback and future schedules from broken references. Automatic purge is not implemented. |
| A20 | Invitations | Invitations create a single-use link (7 days) returned in the response for the inviter to copy. No email is sent. | No email provider is configured. |
| A21 | MFA | TOTP with recovery codes; optional per user; enforceable for owners with `VF_REQUIRE_OWNER_MFA=true`. | Owner MFA required by spec; enforcement defaults off for local demos. |
| A22 | Errors | Stable envelope `{ error: { code, message, details, requestId } }`; UI shows plain messages and field details. | Predictable client handling and support diagnostics. |
| A23 | Honest telemetry | Empty values stay blank ("Never", "—"). No estimated viewers, revenue or reach. Playback report counts reported started/ended events only. | Spec forbids fake counts. |
| A24 | Currency | Integer minor units; formatting per currency; price input accepts decimal or minor units with 2-decimal validation. | Avoids floating point money bugs. |
| A25 | Screen groups | Reusable sets of screens for targeting; membership is explicit; publishing always resolves to concrete screens. | Groups never become an implicit publish target at playback time. |
| A26 | Localisation | English UI only; times shown in browser locale in the dashboard; schedules evaluated in rule timezone. | Additional languages are not built. |

## B. Open decisions (need business or platform sign-off)

| Topic | Provisional default in this build | Decision needed |
|---|---|---|
| Final product name, logo, DNS | Working name and placeholder generated logo endpoint (`/api/v1/brand/logo`) | Approved brand assets and domains |
| Supported hardware | Browser player only (TV browser, PC, tablet, phone) | Which TV models/browsers are officially supported, whether Wi-Fi/autoplay with sound/kiosk are acceptable, and which native apps to build first (Android/Google TV recommended next) |
| Cloud provider, region, budget | None chosen; local profile only | Provider, hosting region (latency/legal), monthly budget, data residency |
| Screen entitlement / pricing | Configurable storage quota only | Plan limits, trial limits, billing approach (not built) |
| File formats and limits | Content-sniffed image/video/audio accepted within 300 MB; no transcoding | Tested codec/resolution/bitrate list per device, max duration/size, whether server transcoding is required |
| Retention policy | Nothing purged automatically; archiving gates deletion | Retention for rejected drafts, trash, telemetry, audit, backups; warning schedule |
| Email notifications | In-app only; invitation links copied manually | Provider, sender domain, which events email users, opt-out |
| Franchise authority model | Roles + outlet scope + org policy toggles | Central locks vs local overrides per field, who counts as local approver, COCO/FOCO/FOFO policies (operating model is stored on outlets but not yet enforced) |
| Price/discount rules | Base + outlet override; no percentage promos, no tax display, no scheduled price changes | Promo model, tax display, rounding rules, free-price rules, currency changes after creation |
| Schedule conflict policy | Priority decides; validation warns about overlaps | Whether "combine" or "explicit overwrite" UI is required, max priority usage, temporary "play now" override (not built) |
| Canvas/timeline ambition | Sequential playlists, single scene canvas, 5 templates + 3 menu layouts | Animation, multi-zone/split-screen, audio tracks, touch interactivity, template set expansion |
| Monitoring depth | Heartbeat, last seen, errors, version, desired/applied generation, current item, proof-of-play events | Screenshot/screen preview from device (not built), sample rates, event retention, diagnostics consent |
| Identity | Local accounts with TOTP | Enterprise SSO/identity provider, MFA enforcement for all roles, session lifetime policy |
| Privacy/legal | No third-party analytics or trackers; audit log in SQLite | Privacy notice, consent, data processing agreements, log retention and procurement requirements |
| Pilot and launch | None run | Representative TVs and outlets, pilot sites, test plan sign-off, support ownership |

## C. How defaults are changed

Most provisional defaults are configurable without code changes:

- Organisation settings (`Settings` page or `PATCH /api/v1/org`): name, currency, timezone, `offlineThresholdSeconds`, `offlineAlertMinutes`, `mediaQuotaBytes`, `allowStaffAvailability`.
- Screen settings (`PATCH /api/v1/screens/:id`): name, outlet, orientation, orientation mode (`fixed`, `auto`, `landscape`, `portrait`).
- Player/playlist settings: transition, audio policy and volume, entry durations and video trims.
- Environment: `VF_APP_SECRET`, `VF_COOKIE_SECURE`, `VF_REQUIRE_OWNER_MFA`, `VF_OPS_TOKEN`, `VF_DATA_DIR`, `VF_STORAGE_DIR`, `PORT`, `HOST`, `LOG_LEVEL` (see `.env.example`).

Anything in section B that needs new behaviour must be written here as a new decision with its test and documentation update.
