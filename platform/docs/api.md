# API reference (summary)

Base path: `/api/v1`. JSON request/response unless noted. Errors use one envelope:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Enter a valid price.", "details": { "field": "price" }, "requestId": "…" } }
```

Common error codes: `UNAUTHENTICATED` (401), `SESSION_EXPIRED` (401), `FORBIDDEN` (403), `OUT_OF_SCOPE` (403), `CSRF_INVALID` (403), `NOT_FOUND` (404), `VALIDATION_ERROR` (422), `STALE_REVISION` (409), `RATE_LIMITED` (429), `UNSUPPORTED_COMMAND` (422), `PRICE_APPROVAL_REQUIRED` (403), `MFA_ENROLLMENT_REQUIRED` (403).

## Dashboard authentication and headers

- `POST /auth/signup` — create user + organisation + first outlet; sets session cookie and returns `csrfToken`.
- `POST /auth/signin` — email + password (+ `mfaCode` when MFA enabled; or recovery code); sets cookie, returns `csrfToken`.
- `POST /auth/signout`, `GET /me`, `PATCH /me`, `POST /auth/change-password`
- `POST /auth/mfa/setup` → secret, otpauth URI, recovery codes; `POST /auth/mfa/enable` `{code}`; `POST /auth/mfa/disable` `{code}`.
- `GET /invites/:token` (public preview), `POST /invites/:token/accept` `{name, password}`.

Every non-GET dashboard request needs the session cookie (sent by the browser), header `X-CSRF-Token` from `/me` (or sign-in/signup response) and, when the user belongs to several organisations, `X-Org-Id` with the chosen organisation id. Members with outlet scope are limited to their outlets on every route.

## Organisation, members, notifications

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET/POST | `/members`, `/members/invite` | `members.read`, `members.manage` | Invite takes `email`, `role`, `locationIds[]`; returns `invitePath` and a note that no email was sent |
| PATCH/DELETE | `/members/:id` | `members.manage` | Role, outlet scope, status; last active owner is protected |
| GET | `/invitations` | `members.read` | Pending invitations |
| GET/POST/PATCH | `/locations`, `/locations/:id` | `locations.read`, `locations.manage` | Outlets; name, address, timezone, operating model |
| PATCH | `/org` | `org.update` | Name, currency, timezone, `settings` |
| GET | `/notifications`, `/notifications/unread-count` | signed in | In-app notifications |
| POST | `/notifications/:id/read`, `/notifications/read-all` | signed in | |

## Media, templates, designs

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/assets` | `media.read` | Filters: kind, search, archived |
| POST | `/assets` | `media.upload` | `multipart/form-data`: `file` plus optional metadata (width, height, durationMs, tags). Content-sniffed allow-list; rejects HTML/SVG/scripts (415); quota enforced |
| GET | `/assets/:id/file` | `media.read` | Streams the private file with no-store headers; video range supported |
| PATCH | `/assets/:id` | `media.manage` | Rename, tags |
| GET | `/assets/:id/references` | `media.read` | Where the asset is used |
| POST | `/assets/:id/archive`, `/assets/:id/restore` | `media.manage` | Archive only when unreferenced for delete path |
| DELETE | `/assets/:id` | `media.manage` | Only archived and unreferenced assets |
| GET | `/templates` | `designs.read` | 5 scene templates + 3 menu layouts metadata |
| GET/POST | `/designs` | `designs.read`, `designs.edit` | Create from template (`templateId`, optional `menuVersionId`) or blank |
| GET | `/designs/:id` | `designs.read` | Draft scene, versions, state |
| PUT | `/designs/:id/draft` | `designs.edit` | Save scene (`vf-scene/1`) |
| POST | `/designs/:id/duplicate`, `/designs/:id/archive` | `designs.edit` | |
| POST | `/designs/:id/publish`* | `designs.publish` or approval | Direct for roles with `content.approve`; others create an approval request |

\* Publish endpoints follow the same rule: roles with direct publish permission (owner, franchise owner) publish immediately; other roles submit an immutable proposal that appears in Approvals and changes nothing until approved.

## Dynamic menus

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/menus/catalogue?locationId=` | `menus.read` | Categories, effective items for the outlet (base + override), menus, pending price requests |
| POST/PATCH | `/menus/categories`, `/menus/categories/:id` | `menus.edit` | |
| POST | `/menus/items` | `menus.edit` (price without apply right is rejected) | `name`, `categoryId`, `price` or `priceMinor`, `description`, `imageAssetId`, `available`, `mealPeriod` |
| PATCH | `/menus/items/:id` | `menus.edit` | Optional `rowVersion` for optimistic concurrency; price edits require `menus.price_apply` (`PRICE_APPROVAL_REQUIRED` otherwise); compiles a release for affected screens |
| POST | `/menus/items/:id/archive` | `menus.edit` | |
| GET | `/menus/items/:id/history` | `menus.read` | Price history + audit |
| POST | `/menus/availability` | `menus.availability` | `itemId`, `available`, optional `locationId` (`"all"`/none for base where allowed), `reason`, `untilMinutes` (1–43200). Immediate for authorised staff within scope; compiles release; notifies owner when actor is not owner |
| POST | `/menus/price` | `menus.price_apply` (direct) or `menus.price_request` (proposal) | `itemId`, `price`/`priceMinor`, optional `locationId`, `reason` |
| GET/POST | `/menus` | `menus.read`, `menus.edit` | List; create with `name`, `orientation`, `template`, `config` (title, categoryIds, itemIds, unavailablePolicy, unavailableLabel) |
| GET/PUT | `/menus/:id` | `menus.read`, `menus.edit` | Read (with `data` for an outlet) / save draft config |
| POST | `/menus/:id/publish` | direct or approval | `versionId` optional (defaults to draft); empty menus rejected |
| POST | `/menus/:id/duplicate` | `menus.edit` | |
| GET | `/menus/versions/:versionId/preview?locationId=` | `menus.read` | Effective menu data for preview |

## Playlists, schedules, approvals, releases

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET/POST | `/playlists` | `playlists.read`, `playlists.edit` | List with versions and item names; create (`name`, `orientation`) |
| GET/PUT | `/playlists/:id` | `playlists.read`, `playlists.edit` | `entries[]` (image/video asset with duration & optional trim/fit, design version, menu version), `transition`, `audioPolicy`; returns `warnings[]` |
| POST | `/playlists/:id/duplicate`, `/archive` | `playlists.edit` | |
| POST | `/playlists/:id/publish` | `playlists.publish` or approval | `versionId`, `targetScreenIds[]`, `screenGroupIds[]` or `locationId`/all, `makeDefault`; `replaceDefault` handling; returns release or approval note |
| GET | `/schedules` | `schedules.read` | Schedules with playlist and preview of next occurrences |
| POST | `/schedules/validate` | `schedules.edit` | Validates rule and returns conflicts with the winning rule |
| POST/PUT/DELETE | `/schedules`, `/schedules/:id` | `schedules.edit` (+ publish rule) | Rule fields (`ScheduleRule`), targets, priority; save compiles releases for targets |
| GET | `/approvals?status=` | `org.read` | Inbox with requester, targets, payload, conflicts |
| POST | `/approvals/:id/approve` | approver permission (owner / franchise owner / content.approve) | Re-validates, applies or publishes, compiles release for exact targets |
| POST | `/approvals/:id/reject`, `/withdraw` | approver / requester | Reason required for reject; records retained |
| GET | `/releases`, `/releases/:id` | `releases.read` | Release list and detail with per-screen targets and statuses |
| POST | `/releases/:id/retry` | `devices.command`/publish | Recompiles for failed/pending targets |
| POST | `/releases/:id/rollback` | `releases.rollback` | Compiles a new generation from the chosen release snapshot for selected screens |

## Screens (dashboard)

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/screens?search=&status=&locationId=` | `devices.read` | Real status: `connection` (`online`/`offline`/`never_connected`), `delivery` (`no_content`/`up_to_date`/`update_pending`/`syncing`/`failed`/`needs_attention` …), generations, current item, open alerts, published preview |
| POST | `/screens/pair` | `devices.pair` | `code`, `name`, `locationId`, `orientation`; single-use claim |
| GET | `/screens/:id` | `devices.read` | Detail: platform facts, sync info, manifest summary, history, device events, playback events, commands, alerts, playlists |
| PATCH | `/screens/:id` | `devices.manage` | Name, outlet, orientation, orientation mode; a move recompiles content |
| POST | `/screens/:id/unpair` | `devices.manage` | Retires screen, revokes credential, expires queued commands; honest message for offline screens |
| POST | `/screens/:id/commands` | `devices.command` | `action` in `sync_now`, `restart_player`, `clear_cache`, `request_logs`; queued with expiry |
| GET/POST | `/screen-groups`, `/screen-groups/:id/members`, DELETE `/screen-groups/:id` | `devices.read`, `devices.manage` | |

## Reports and operations

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/overview` | `org.read` | Real counts: screens by state, releases, delivery, alerts, storage, approvals, recent activity |
| GET | `/reports/device-health` | `reports.read` | Per screen: connection, delivery, generations, last seen, current item, last error |
| GET | `/reports/delivery` | `reports.read` | Per release target status and publish→apply latency |
| GET | `/reports/playback?days=` | `reports.read` | Started/ended counts per screen and recent events |
| GET | `/reports/storage` | `reports.read` | Used/quota, by kind, archived, largest files |
| GET | `/audit?action=` | `audit.read` | Audit log, filterable |
| GET | `/reports/export?type=` | `reports.read` / `audit.read` | CSV: `device-health`, `delivery`, `playback`, `audit` |
| GET | `/alerts?state=` | reports/devices read | Open, acknowledged, resolved alerts |
| POST | `/alerts/:id/ack`, `/alerts/:id/resolve` | reports/devices manage | |
| GET | `/internal/health` | `X-Ops-Token: $VF_OPS_TOKEN` | Staff/ops health summary; 404 when `VF_OPS_TOKEN` is unset |
| GET | `/brand/logo` | public | Small SVG placeholder mark used by the dashboard sidebar |
| GET | `/health` | public | `{ok, service, version, time}` |

## Device API (player)

Public (bootstrap):
- `POST /device/pairing-sessions` — body: `platform`, `appVersion`, `model`, `osVersion`, `width`, `height`, `capabilities`; returns `pairingSessionId`, `pollSecret`, `code`, `expiresAt`, `pollIntervalMs`.
- `GET /device/pairing-sessions/:id` with `X-Device-Secret: <pollSecret>` — returns `pending` / `expired` / `claimed` (+ `deviceToken` only on the first claimed poll, plus `screen` info). Rate-limited.

Authenticated with `Authorization: Bearer dt.<screenId>.<hmac>` (401 `DEVICE_UNPAIRED` after unpair, 401 `DEVICE_UNAUTHORIZED` for bad tokens):

| Method | Path | Notes |
|---|---|---|
| GET | `/device/manifest` | Supports `If-None-Match`; 304 when the applied generation and hash match. Returns `{status:'waiting'}` or `{status:'ok', manifest, manifestHash, generation, releaseVersion}`. Marks `pending → delivered` |
| POST | `/device/heartbeat` | `deviceTime`, `state`, `currentItem`, `activeSource`, `freeBytes`, `cacheBytes`, `appVersion`, `platform`, `model`, `osVersion`, `width`, `height`, `syncing`, `syncOk`, `syncError`, `pendingGeneration`; returns `desiredGeneration`, `appliedGeneration`, `commandsPending` |
| POST | `/device/sync-events` | `{events:[{eventUuid, generation, phase, status, error, reportedAt, bytes}]}` phases `downloading`, `verified`, `failed`; idempotent per `eventUuid` |
| POST | `/device/applied` | `{generation, manifestHash, appliedAt}`; 409 `INVALID_RELEASE` if not issued to this screen; idempotent for the current generation; `stale:true` for older generations |
| POST | `/device/playback-events` | `{events:[{generation, itemType, itemLabel, eventType, startedAt, endedAt}]}` max 100 per call |
| GET | `/device/assets/:assetId` | Only assets in the screen's current manifest; supports `Range` |
| GET | `/device/commands` | Queued, unexpired commands; marks them `accepted` |
| POST | `/device/commands/:id/result` | `{ok, result?, message?}`; records state `succeeded`/`failed` |

Manifest document (`vf-manifest/1`): `schema`, `generation`, `releaseId`, `releaseVersion`, `issuedAt`, `screen {id,name,orientation,locationName}`, `defaultPlaylist` (PlaylistData or null), `schedules [{id,name,rule,playlist}]`, `designs {versionId: Scene}`, `menus {versionId: MenuData}`, `playlists {versionId: PlaylistData}`, `assets {assetId: {id,kind,sha256,sizeBytes,mime,name,width,height,durationMs}}`, `audioPolicy {mode, volume}`, `config {orientation, orientationMode}`.

## Static routes

- `/` → redirect `/app/`
- `/app/*` → dashboard SPA (built `apps/dashboard/dist`)
- `/player/*` → player SPA (built `apps/player-web/dist`)
- `/app/*` and `/player/*` return 503 HTML if the dist is missing ("Run npm run build").
