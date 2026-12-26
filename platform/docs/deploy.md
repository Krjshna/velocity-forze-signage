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
   | `VF_TRUST_PROXY` | `true` (already set by the Dockerfile). Lets rate limits use the visitor IP from `X-Real-IP`. |

   Generate the secret, for example: `openssl rand -base64 32`.
5. Open **Settings → Networking → Generate Domain**. Railway gives a public `https://<name>.up.railway.app` address.
6. Check `https://<name>.up.railway.app/api/v1/health`, then open `/app/` and `/player/`.
7. Optional: to start with a ready owner account, add `VF_DEMO_LOGIN` and `VF_DEMO_PASSWORD` (optional: `VF_DEMO_NAME`, `VF_DEMO_ORG`). When the login does not exist yet, the API creates that owner with one outlet at start. Sign in at `/app/signin` with the login ID and the password. The login can be any text, for example `VF_KS_Demo`; sign-in ignores letter case. The password is never logged and is stored only as a scrypt hash.

On the deployed instance, new users can also create a fresh workspace at `/app/signup`. The local demo database is not part of the repository.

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
- Rate limits are in memory, per container, and reset on restart or redeploy.

## Rate limits behind the Railway proxy

Sign-up, sign-in and screen pairing are rate-limited in [`util.ts`](../apps/api/src/util.ts). Railway's public edge overwrites `X-Real-IP` and `X-Forwarded-For` on every request that comes through the public domain, and sets `X-Real-IP` to the visitor's address. The container runs with `VF_TRUST_PROXY=true`, so the limiter keys on `X-Real-IP` and each visitor gets a separate limit. Fastify `trustProxy` stays off because Railway does not keep a fixed number of proxy hops, so `X-Forwarded-For` hop counting can pick a proxy instead of the visitor.

| Endpoint | Limit |
|---|---|
| `POST /api/v1/auth/signup` | 10 per hour per visitor IP |
| `POST /api/v1/auth/signin` | 10 per 5 minutes per account, and 30 per 5 minutes per visitor IP |
| `POST /api/v1/device/pairing-sessions` | 40 per minute per visitor IP |

Keep the Railway project to this one service. Another service in the same project can reach the container over the private network and send its own `X-Real-IP`. Do not set `VF_TRUST_PROXY=true` when the API is reached without that proxy, because forwarded headers are ignored only when it is off. Visitors who share one public IP (for example one office network) share the per-IP limit.
