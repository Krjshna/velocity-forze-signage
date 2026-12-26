# Velocity Forze Digital Signage — platform

Working name. Cloud-managed digital signage platform: a separate **dashboard**, a separate **player (receiver)** app, one **versioned API**, a database and private media storage. The static marketing website in the repository root is unchanged and separate from this folder.

Start here: run it, read what works, and check the honest limitations before promising anything to a customer.

## Quick start (local deployment profile)

Needs **Node.js 24 or newer** on Windows, macOS or Linux. No external database, object storage or build step is required for the API; the dashboard and player are built with Vite.

```bash
cd platform
npm install
npm run build          # builds the dashboard (/app/) and the player (/player/)
npm start:api          # http://127.0.0.1:8787
```

Open:

| What | URL |
|---|---|
| Dashboard | http://127.0.0.1:8787/app/ |
| Player (browser receiver) | http://127.0.0.1:8787/player/ |
| Health check | http://127.0.0.1:8787/api/v1/health |

Create the first workspace at `/app/signup` (name, business, first outlet, email, password). Then open the player on the display device, note the 6-character code, and pair it in **Screens → Add screen**.

### Development

```bash
npm run dev:api                     # API on 8787 with --watch
npm run dev -w @vf/dashboard        # dashboard on http://127.0.0.1:5173/app/ (proxies /api to 8787)
npm run dev -w @vf/player-web       # player on http://127.0.0.1:5174/player/
npm test                            # end-to-end API test (separate temp DB and port)
```

### Folder map

```
platform/
  apps/
    api/            Fastify 5 API + in-process worker (Node native TypeScript, no build)
      src/          server, routes, release compiler, worker, schema.sql
      data/         SQLite DB (signage.db) - local profile only
      storage/      private media files (objects/<orgId>/<assetId>.<ext>)
      test/         smoke.test.mjs - end-to-end flow
    dashboard/      React + Vite dashboard, served at /app/ (base /app/)
    player-web/     React + Vite browser player, served at /player/ (base /player/)
      src/sync/playerCore.ts  pairing, manifest, download/verify/activate, offline cache, commands
  packages/
    shared/         Contracts shared by API, dashboard and player: permissions, schedule rules,
                    money, scene model, manifest schema
    renderer/       SceneRenderer / ScaledScene used by the dashboard preview and the player
  docs/             Architecture, data model, API, permissions, compatibility, acceptance,
                    decisions, limitations, operations
  .env.example
```

## What is real and what is not (short version)

Working and tested on localhost:

- Signup/sign-in, scrypt passwords, HTTP-only session cookie, CSRF header, rate limits, owner TOTP MFA (opt-in, enforceable with `VF_REQUIRE_OWNER_MFA=true`), invitation links (no email sending).
- Organisations, outlets, role presets, outlet scopes, server-enforced permissions, audit log, in-app notifications.
- Screens: pairing with single-use 6-character code (8-minute expiry), separate revocable device credential, heartbeats, real online/offline state, delivery statuses `pending → delivered → verified → applied` (plus `failed`, `superseded`), sync failure alerts, offline alerts, supported remote commands (`sync_now`, `restart_player`, `clear_cache`, `request_logs`).
- Media upload with content-based type checks, private storage, authenticated delivery, archive/restore/delete rules.
- Releases: immutable compiled releases, per-screen manifest (`vf-manifest/1`), generation counter, rollback, retry, CSV exports.
- Content: Design Studio canvas (drag/resize/layers/bindings), templates, playlists with durations and preview, schedules with conflict validation, approvals for restricted roles.
- Dynamic menus: catalogue (categories, items, outlet overrides, price history), Create Menu, Quick Controls for availability (immediate, optional timed restore), price proposals with owner approval, menus/designs rendered live on the player.
- Browser player: pairing screen, download → SHA-256 verify → IndexedDB store → atomic activation, offline playback from the cached release, schedule evaluation on the device clock, proof-of-play events, admin diagnostics overlay.

Not built (do not claim):

- Native Android TV / Google TV, Samsung Tizen, LG webOS, Amazon Fire TV, Windows or Apple TV apps. No TV packages, no boot receiver, no kiosk lock.
- Managed cloud deployment (PostgreSQL, S3-compatible storage, CDN, email provider), CI pipelines, and commercial billing.
- Server-side transcoding/thumbnails (no ffmpeg), background music tracks, split-screen zones, touch interactivity, live streams, POS or ordering integrations.
- Device reboot, remote desktop, shell, or remote wipe of an offline device.

Details: [docs/limitations.md](docs/limitations.md), [docs/device-compatibility.md](docs/device-compatibility.md), [docs/acceptance-matrix.md](docs/acceptance-matrix.md).

## Documentation index

| File | Contents |
|---|---|
| [docs/architecture.md](docs/architecture.md) | Components, flows, security model, local vs production topology |
| [docs/data-model.md](docs/data-model.md) | Tables and how they relate |
| [docs/api.md](docs/api.md) | API groups, device API, errors, headers |
| [docs/permissions.md](docs/permissions.md) | Role presets, permission keys, scope rules |
| [docs/device-compatibility.md](docs/device-compatibility.md) | Browser player tested/targeted; native platforms not built |
| [docs/acceptance-matrix.md](docs/acceptance-matrix.md) | What was checked and how, by area |
| [docs/decisions.md](docs/decisions.md) | Decisions register (what was decided, what still needs business sign-off) |
| [docs/limitations.md](docs/limitations.md) | Known limitations and unsafe assumptions to avoid |
| [docs/operations.md](docs/operations.md) | Env vars, backup/restore, runbook, scaling path |
| [docs/deploy.md](docs/deploy.md) | Public demo on Railway: container, volume, variables, URLs |

## Verify

```bash
cd platform
npm run build
npm test
```

`npm test` starts a throwaway API on a random port with a temp data folder and runs the whole flow: signup, CSRF, catalogue, menu approval, uploads (PNG accepted, HTML rejected), design, playlist, pairing, publish, manifest, asset download, applied acknowledgement, 304, live availability, invitations, price proposal → owner approval, schedule publish and conflict validation, commands, rollback, reports/export, unpair revocation and cross-tenant checks.

Set environment variables from [.env.example](.env.example) before any shared or internet-facing use. In particular set `VF_APP_SECRET` to a long random value; the fallback value is for local development only.
