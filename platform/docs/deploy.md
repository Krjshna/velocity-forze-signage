# Deploy a public demo (single container)

One container runs the API, the dashboard and the player together:

| What | URL |
|---|---|
| Dashboard | `https://<your-domain>/app/` |
| Player (browser receiver) | `https://<your-domain>/player/` |
| Health check | `https://<your-domain>/api/v1/health` |

The image is built from the root `Dockerfile`. It installs the workspace, builds the dashboard and the player, and starts `node apps/api/src/server.ts` on `PORT` (default `8080`, `HOST=0.0.0.0`).

The database (SQLite) and uploaded media live on the local filesystem of the container. On a hosting platform you must attach a persistent volume, or the data is lost on every restart or redeploy.

## Railway (free plan, volume included)

Railway's Free plan has $5 of usage each month, no credit card, and one volume of 0.5 GB. Services sleep when idle and wake on the next request.

1. Sign in at <https://railway.com> with GitHub.
2. **New Project → Deploy from GitHub repo** and pick the repository. Railway reads `railway.json` and builds the root `Dockerfile`.
3. Open the service → **Settings → Volumes → Add Volume**. Set the mount path to `/data`.
4. Open **Variables** and add:

   | Variable | Value |
   |---|---|
   | `VF_APP_SECRET` | A long random string (32+ bytes). Keep it secret. |
   | `VF_COOKIE_SECURE` | `true` (already set by the Dockerfile) |
   | `VF_DATA_DIR` | `/data/data` (already set by the Dockerfile) |
   | `VF_STORAGE_DIR` | `/data/storage` (already set by the Dockerfile) |

   Generate the secret, for example: `openssl rand -base64 32`.
5. Open **Settings → Networking → Generate Domain**. Railway gives a public `https://<name>.up.railway.app` address.
6. Check `https://<name>.up.railway.app/api/v1/health`, then open `/app/` and `/player/`.

On the deployed instance, create a fresh workspace at `/app/signup`. The local demo database is not part of the repository.

## Environment variables

See [`.env.example`](../.env.example). For a public deployment:

- Set `VF_APP_SECRET`. The fallback value is for local development only.
- Keep `VF_COOKIE_SECURE=true` when the site is served over HTTPS.
- Leave `VF_REQUIRE_OWNER_MFA=false` for a demo. Set it to `true` if owners must enrol an authenticator before they can use the app.
- `VF_OPS_TOKEN` is optional. If it is not set, `/api/v1/internal/health` returns 404.

## What this deployment does not change

- Media is stored on the container volume, not in object storage or a CDN. One container only: do not scale it to more than one replica, because each replica would have its own SQLite file.
- Native TV apps are still not built. The player is the browser receiver at `/player/`.
- The free plan sleeps when idle. The first request after sleep can take some seconds.
- The in-memory rate limiter is per container and resets on restart.
