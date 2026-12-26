# Operations: configuration, backup, runbook

## 1. Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | API listen port |
| `HOST` | `127.0.0.1` | Bind address. Keep loopback unless a TLS reverse proxy sits in front |
| `VF_APP_SECRET` | `development-only-secret-change-me` | HMAC secret for device tokens. **Set a long random value** before any shared use. Changing it invalidates every paired device token (players must be re-paired) |
| `VF_COOKIE_SECURE` | `false` | `true` adds `Secure` to the session cookie — required with HTTPS |
| `VF_REQUIRE_OWNER_MFA` | `false` | `true` blocks owner API calls (except auth) until MFA is enrolled |
| `VF_OPS_TOKEN` | unset | Token for `GET /api/v1/internal/health` via `X-Ops-Token`. Unset = endpoint returns 404 |
| `VF_DATA_DIR` | `apps/api/data` | Folder for `signage.db` (+ `-wal`, `-shm`) |
| `VF_STORAGE_DIR` | `apps/api/storage` | Folder for private objects under `objects/` |
| `LOG_LEVEL` | `info` | Fastify/pino level (`silent` used by tests) |

The API reads variables from the process environment; it does not load `.env` by itself. Use your service manager or export them before `node apps/api/src/server.ts`.

Organisation settings live in the database and are changed in the dashboard (Settings, owners only): offline threshold, offline alert delay, media quota, staff availability policy. Player/config defaults: heartbeat ~15 s, manifest check ~8 s, command poll ~8 s, playback event flush ~6 s (constants in `player-web/src/sync/playerCore.ts`); worker tick 30 s (`worker.ts`).

## 2. Start and stop

```bash
cd platform
npm install            # first time only
npm run build          # after any dashboard/player source change
npm start:api          # foreground; Ctrl+C stops it
```

Run under a process manager for anything long-lived (systemd, Windows Service wrapper, PM2, container). A container needs Node 24 and a writable volume for `VF_DATA_DIR` and `VF_STORAGE_DIR`.

Health checks:

```bash
curl http://127.0.0.1:8787/api/v1/health          # public liveness
curl -H "X-Ops-Token: $VF_OPS_TOKEN" http://127.0.0.1:8787/api/v1/internal/health   # staff summary (DB counts, storage, screens)
```

## 3. Data locations

| Data | Location | Notes |
|---|---|---|
| Database | `$VF_DATA_DIR/signage.db` plus `signage.db-wal` and `signage.db-shm` | SQLite WAL. Never copy only `.db` while the API is running |
| Media objects | `$VF_STORAGE_DIR/objects/<orgId>/<assetId>.<ext>` | Referenced from `assets.storage_key` |
| Built frontends | `apps/dashboard/dist`, `apps/player-web/dist` | Rebuildable from source |

Back up the database and the storage folder together; a DB restored without its objects leaves assets "missing" on devices (downloads fail with FILE_MISSING).

## 4. Backup

Consistent online snapshot of the database (works while the API runs; requires Node 24):

```bash
cd platform
mkdir -p backup
node -e "const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync(process.env.VF_DATA_DIR ? process.env.VF_DATA_DIR + '/signage.db' : 'apps/api/data/signage.db'); const out = 'backup/signage-' + new Date().toISOString().slice(0,19).replace(/[:T]/g,'-') + '.db'; db.exec(\"VACUUM INTO '\" + out + \"'\"); console.log('wrote', out); db.close()"
```

Then copy media objects (robocopy/cp -r) next to the snapshot, e.g. `cp -r apps/api/storage backup/storage-<timestamp>`. Keep both with the same timestamp.

Simple cold backup: stop the API, copy `VF_DATA_DIR` and `VF_STORAGE_DIR`, start again. This is the least error-prone option for small pilots.

## 5. Restore procedure (run a drill before relying on it)

1. Stop the API process.
2. Move the current `VF_DATA_DIR` and `VF_STORAGE_DIR` aside (do not delete until verified).
3. Create fresh folders and place the snapshot as `signage.db` (remove any stale `-wal`/`-shm` files) and the media snapshot as `objects/...`.
4. Start the API; check `/api/v1/health` and `/api/v1/internal/health`.
5. Sign in to `/app/`, open Screens and Releases: desired/applied generations and last-seen times are the values from the backup time.
6. Players: their local cache is usually newer than the restored DB. On the next sync they send `If-None-Match` with their applied hash; if the restored server state differs they receive the restored manifest, download missing assets, re-apply and acknowledge. A player holding a credential issued after the backup time gets 401 and shows the pairing screen; pair it again.
7. If `VF_APP_SECRET` changed, all devices get 401 and must be re-paired.

The drill has not been automated in this repository; do it once in a test folder before trusting a production runbook.

## 6. Routine tasks

- **Invite a team member:** Team & Permissions → Invite member → copy the single-use link (7 days) → send it yourself (no email is sent). Pending invitations are listed in the same page.
- **Reset a forgotten password:** no email reset exists. An owner can remove and re-invite a member; any signed-in user can change their own password in Settings (this signs out their other sessions). If an owner is locked out, remove their `sessions` rows with an SQLite client to force sign-out, or insert a new invitation through the API after signing in as another owner.
- **Enforce MFA for owners:** set `VF_REQUIRE_OWNER_MFA=true`, restart, then each owner enrols a TOTP app in Settings.
- **Rotate `VF_APP_SECRET`:** set the new value, restart. All screens stop authenticating and show the pairing screen; pair them again (creates new screen rows and credentials; old rows remain retired/active with stale tokens until unpaired — unpair old rows first to keep reports clean).
- **Free disk space:** archive unused media in Media Library, then delete archived assets that have no references. SQLite file does not shrink automatically; `VACUUM` while stopped if needed. Audit, playback events and device events grow without automatic purge (see limitations).
- **Update the app:** `npm install` if dependencies changed, `npm run build`, restart the API. The dashboard and player are served fresh on reload (player reloads on next visit or via `restart_player`).

## 7. Runbook: common symptoms

| Symptom | Check | Action |
|---|---|---|
| Player stuck on "Pairing" with retry message | API reachable from the TV network? HTTPS/TLS valid? Player shows an error message from the pairing request | Fix network/URL; press "Retry now". Remember `http://` on a LAN IP is not a secure context for SHA-256; use HTTPS or localhost |
| Pairing code rejected: expired/used | Player shows the current code with countdown; codes are single-use and last 8 minutes | Press "Get a new code" on the player and enter the new code |
| Dashboard shows screen Offline while TV plays | Last heartbeat older than threshold. TV browser may have suspended the tab, network dropped, or credential rejected | Check the TV browser, Wi-Fi, and whether the screen was unpaired (player would return to pairing screen). "Offline does not mean playback stopped" |
| Delivery stuck at `pending`/`delivered` | Screen offline, or manifest fetched but files not verified | Open screen detail → events/commands. When online, "Sync now" command. Check `sync_failed` alerts for the error (e.g. HTTP 404 file missing, size/SHA mismatch) |
| `failed` with SHA-256 or size mismatch | Download truncated or storage proxy altered the file; or the asset file is missing on the server | Check API log and storage folder for the asset; re-upload the media and publish again (creates a new asset hash) |
| Player shows "Secure context is required…" | Player opened over plain HTTP on a non-localhost origin | Serve over HTTPS |
| Player says audio blocked / plays silently | Browser autoplay policy | Tap the screen once; or configure the kiosk browser to allow autoplay with sound; or set audio policy to `mute_all` deliberately |
| Release failed / alert "Update failed on …" | Sync events for the screen, worker logs | Fix cause (network/storage), then Releases → retry or send `sync_now`. If the release itself is wrong, roll back |
| API returns 500 `UNIQUE constraint failed: device_events.event_uuid` | Older builds re-posted `applied`; fixed by idempotent handler | Ensure current code is running; re-sending applied for the same generation is now a 200 no-op |
| `/api/v1/internal/health` returns 404 | `VF_OPS_TOKEN` not set in the environment of the running process | Set it and restart; send it as `X-Ops-Token` |
| 401 loop in dashboard | Session expired or cookie blocked | Sign in again. With HTTPS set `VF_COOKIE_SECURE=true`; with separate dashboard origin cookie settings need changing (not supported out of the box) |
| Invite link does not open | API base URL changed, link expired (7 days) or already accepted | Create a new invitation |
| Storage quota reached on upload | Reports → Storage usage vs quota | Archive/delete unused media or raise quota in Settings (owner) |
| Worker-dependent actions missing (timed availability restore, offline alerts) | Worker runs inside the API every 30 s | Check API log for `[worker] tick failed`; fix error; next tick re-evaluates state |

## 8. Monitoring and logs

- Fastify logs JSON lines to stdout (`LOG_LEVEL`). Request logs include method, URL, status, response time; unhandled errors log stack with `reqId` matching the API error envelope `requestId`.
- Worker errors log `[worker] tick failed` / `initial tick failed`.
- Useful SQLite checks with any SQLite client (`apps/api/data/signage.db`): screens by status, `release_targets` not `applied`, open `alerts`, `pairing_sessions` pending, `commands` queued/expired.
- No metrics/tracing exporter is built. Add a log shipper and uptime probe on `/api/v1/health` for a pilot.

## 9. Scaling path

1. Replace SQLite with managed PostgreSQL (`db.ts` helpers, schema types, `INSERT OR IGNORE` → `ON CONFLICT DO NOTHING`, `LIKE` cases). Add migrations.
2. Move private files to S3-compatible storage; keep `/api/v1/device/assets/:id` as the device endpoint (stream/proxy or redirect to short-lived signed URL; the player accepts any HTTPS URL but downloads through `devFetch`, so keep same-origin or add signed URL support in the player).
3. Move the worker tick and release compile to a separate worker service with a queue; keep database state machine and idempotent handlers.
4. Add Redis (or gateway) rate limiting, shared session store is already in DB.
5. Put the API behind TLS load balancer; set `VF_APP_SECRET` from a secret manager, `VF_COOKIE_SECURE=true`.
6. Add email transport for invitations and alert notifications.
7. Add media processing (probe, thumbnails, optional transcodes) if device testing shows codec problems.

None of steps 1–7 is implemented in this repository; they are the agreed direction, not claims.
