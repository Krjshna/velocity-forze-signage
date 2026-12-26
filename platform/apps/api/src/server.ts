import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import { fileURLToPath } from 'node:url'
import { dirname, join, extname } from 'node:path'
import { existsSync, statSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { HttpError } from './util.ts'
import accountRoutes from './routes/account.ts'
import { mediaRoutes } from './routes/media.ts'
import menuRoutes from './routes/menus.ts'
import contentRoutes from './routes/content.ts'
import deviceRoutes from './routes/devices.ts'
import opsRoutes from './routes/ops.ts'
import { startWorker } from './worker.ts'
import { seedDemoOwner } from './seed.ts'

const here = dirname(fileURLToPath(import.meta.url))
const platformRoot = join(here, '..', '..', '..')
const PORT = Number(process.env.PORT || 8787)
const HOST = process.env.HOST || '127.0.0.1'

const app = Fastify({
  logger: { level: process.env.LOG_LEVEL || 'info' },
  bodyLimit: 2 * 1024 * 1024,
  genReqId: () => randomUUID(),
  // Keep off: Railway does not keep a fixed hop count. Rate limits use clientIp() (util.ts),
  // which reads X-Real-IP only when VF_TRUST_PROXY=true.
  trustProxy: false,
})

await app.register(cookie)
await app.register(multipart, { limits: { fileSize: 300 * 1024 * 1024, files: 1 } })

app.addHook('onSend', async (req, reply, payload) => {
  reply.header('X-Content-Type-Options', 'nosniff')
  reply.header('Referrer-Policy', 'no-referrer')
  reply.header('X-Frame-Options', 'SAMEORIGIN')
  reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  if (!req.url.startsWith('/api/v1/assets/') && !req.url.startsWith('/api/v1/device/assets/') && !req.url.startsWith('/api/v1/device/manifest')) {
    reply.header('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self'; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'")
  }
  return payload
})

app.setErrorHandler((err: any, req, reply) => {
  const requestId = String(req.id || '')
  if (err instanceof HttpError) {
    return reply.code(err.status).send({ error: { code: err.code, message: err.message, details: err.details ?? null, requestId } })
  }
  if (err?.statusCode === 413 || err?.code === 'FST_REQ_FILE_TOO_LARGE') {
    return reply.code(413).send({ error: { code: 'FILE_TOO_LARGE', message: 'The file is too large. The limit is 300 MB.', details: null, requestId } })
  }
  if (err?.statusCode && err.statusCode < 500) {
    return reply.code(err.statusCode).send({ error: { code: err.code || 'BAD_REQUEST', message: err.message || 'Bad request.', details: null, requestId } })
  }
  req.log.error({ err }, 'unhandled error')
  return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong on the server. Try again.', details: null, requestId } })
})

app.get('/api/v1/health', async () => ({ ok: true, service: 'velocity-forze-signage-api', version: '1.0.0', time: new Date().toISOString() }))

const BRAND_LOGO_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4f8cff"/><stop offset="1" stop-color="#7a5cff"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#g)"/><path d="M14 18l18 32 18-32h-9l-9 17-9-17z" fill="#fff"/></svg>'
app.get('/api/v1/brand/logo', async (_req, reply) => {
  reply.header('Content-Type', 'image/svg+xml').header('Cache-Control', 'public, max-age=3600').header('X-Content-Type-Options', 'nosniff')
  return reply.send(BRAND_LOGO_SVG)
})

await app.register(accountRoutes)
await app.register(mediaRoutes)
await app.register(menuRoutes)
await app.register(contentRoutes)
await app.register(deviceRoutes)
await app.register(opsRoutes)

// Serve the built dashboard (/app/) and the separate player app (/player/) from the same deployment.
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.map': 'application/json',
}
const dists: [string, string][] = [
  ['/app/', join(platformRoot, 'apps', 'dashboard', 'dist')],
  ['/player/', join(platformRoot, 'apps', 'player-web', 'dist')],
]

app.get('/', async (_req, reply) => reply.redirect('/app/'))
app.get('/app', async (_req, reply) => reply.redirect('/app/'))
app.get('/player', async (_req, reply) => reply.redirect('/player/'))

app.setNotFoundHandler((req, reply) => {
  const url = req.url.split('?')[0]
  for (const [prefix, dist] of dists) {
    if (url === prefix || url.startsWith(prefix)) {
      if (!existsSync(dist)) return reply.code(503).type('text/html').send('<h1>App not built</h1><p>Run <code>npm run build</code> in the platform folder.</p>')
      const rel = url.slice(prefix.length)
      const file = join(dist, rel)
      if (rel && !rel.includes('..') && existsSync(file) && statSync(file).isFile()) {
        reply.header('Content-Type', MIME[extname(file)] || 'application/octet-stream')
        reply.header('Cache-Control', rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache')
        return reply.send(readFileSync(file))
      }
      if (!rel.includes('.')) {
        reply.header('Content-Type', 'text/html; charset=utf-8').header('Cache-Control', 'no-cache')
        return reply.send(readFileSync(join(dist, 'index.html')))
      }
      return reply.code(404).send('Not found')
    }
  }
  return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Not found.' } })
})

seedDemoOwner(app.log)
await app.listen({ port: PORT, host: HOST })
startWorker()
app.log.info(`Velocity Forze Digital Signage API listening on http://${HOST}:${PORT} (dashboard: /app/, player: /player/)`)
