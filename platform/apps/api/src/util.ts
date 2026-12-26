import crypto from 'node:crypto'
import { isIP } from 'node:net'

export class HttpError extends Error {
  status: number
  code: string
  details: any
  constructor(status: number, code: string, message: string, details?: any) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

export const uuid = (): string => crypto.randomUUID()
export const nowIso = (): string => new Date().toISOString()
export const sha256hex = (data: string | Buffer): string => crypto.createHash('sha256').update(data).digest('hex')

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url')
}

const PAIR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export function randomPairCode(): string {
  const bytes = crypto.randomBytes(6)
  let out = ''
  for (let i = 0; i < 6; i++) out += PAIR_ALPHABET[bytes[i] % PAIR_ALPHABET.length]
  return out
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16)
  const key = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 })
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`
}

export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  if (!stored) return false
  const [scheme, saltHex, keyHex] = stored.split('$')
  if (scheme !== 'scrypt' || !saltHex || !keyHex) return false
  try {
    const expected = Buffer.from(keyHex, 'hex')
    const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length, { N: 16384, r: 8, p: 1 })
    return crypto.timingSafeEqual(expected, actual)
  } catch { return false }
}

const APP_SECRET = process.env.VF_APP_SECRET || 'development-only-secret-change-me'
export function hmac(data: string): string {
  return crypto.createHmac('sha256', APP_SECRET).update(data).digest('base64url')
}
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a); const bb = Buffer.from(b)
  if (ab.length !== bb.length) return false
  return crypto.timingSafeEqual(ab, bb)
}

// ---- TOTP (RFC 6238) ----
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = ''
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5 }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}
export function base32Decode(str: string): Buffer {
  let bits = 0, value = 0
  const out: number[] = []
  for (const ch of str.replace(/=+$/, '').toUpperCase()) {
    const idx = B32.indexOf(ch)
    if (idx === -1) continue
    value = (value << 5) | idx; bits += 5
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8 }
  }
  return Buffer.from(out)
}
export function totpCode(secretB32: string, timeMs = Date.now(), step = 30): string {
  const counter = Math.floor(timeMs / 1000 / step)
  const buf = Buffer.alloc(8)
  buf.writeBigUInt64BE(BigInt(counter))
  const hmacDigest = crypto.createHmac('sha1', base32Decode(secretB32)).update(buf).digest()
  const offset = hmacDigest[hmacDigest.length - 1] & 0xf
  const code = ((hmacDigest.readUInt32BE(offset) & 0x7fffffff) % 1000000).toString().padStart(6, '0')
  return code
}
export function verifyTotp(secretB32: string, code: string, window = 1): boolean {
  const clean = String(code || '').replace(/\s/g, '')
  if (!/^\d{6}$/.test(clean)) return false
  for (let i = -window; i <= window; i++) {
    if (safeEqual(totpCode(secretB32, Date.now() + i * 30000), clean)) return true
  }
  return false
}

// ---- Simple in-memory rate limiter ----
const buckets = new Map<string, { count: number; resetAt: number }>()
export function rateLimit(key: string, limit: number, windowMs: number): void {
  const now = Date.now()
  const cur = buckets.get(key)
  if (!cur || cur.resetAt < now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return
  }
  cur.count++
  if (cur.count > limit) throw new HttpError(429, 'RATE_LIMITED', 'Too many requests. Please wait and try again.')
  if (buckets.size > 10000) for (const [k, v] of buckets) if (v.resetAt < now) buckets.delete(k)
}

// ---- Client IP behind a proxy ----
// Railway's public edge overwrites X-Real-IP and X-Forwarded-For on every request and sets
// X-Real-IP to the visitor's address. Railway does not keep a fixed number of proxy hops, so
// Fastify's trustProxy stays off and X-Real-IP is read here, only when VF_TRUST_PROXY=true.
// With VF_TRUST_PROXY unset, forwarded headers are ignored and the socket address is used.
const TRUST_PROXY = /^(1|true|yes)$/i.test(process.env.VF_TRUST_PROXY || '')

export function normalizeIp(value: unknown): string | null {
  if (typeof value !== 'string') return null
  let v = value.trim()
  if (!v) return null
  if (v.startsWith('[')) {
    const end = v.indexOf(']')
    if (end === -1) return null
    v = v.slice(1, end)
  }
  if (v.toLowerCase().startsWith('::ffff:')) v = v.slice(7)
  const zone = v.indexOf('%')
  if (zone !== -1) v = v.slice(0, zone)
  if (isIP(v)) return v.toLowerCase()
  const v4WithPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(v)
  if (v4WithPort && isIP(v4WithPort[1]) === 4) return v4WithPort[1]
  return null
}

/** IP address of the caller. Use it as the key for per-user rate limits. */
export function clientIp(req: any): string {
  const socketIp = normalizeIp(req?.socket?.remoteAddress) || normalizeIp(req?.ip) || 'unknown'
  if (!TRUST_PROXY) return socketIp
  const headers = req?.headers || {}
  const realIp = normalizeIp(String(headers['x-real-ip'] ?? '').split(',')[0])
  if (realIp) return realIp
  // Fallback when X-Real-IP is absent: the edge replaces X-Forwarded-For, so the first entry is the client.
  const forwardedIp = normalizeIp(String(headers['x-forwarded-for'] ?? '').split(',')[0])
  return forwardedIp || socketIp
}

export function requireString(value: any, name: string, max = 200): string {
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(422, 'VALIDATION_ERROR', `${name} is required.`, { field: name })
  const v = value.trim()
  if (v.length > max) throw new HttpError(422, 'VALIDATION_ERROR', `${name} is too long.`, { field: name })
  return v
}

export function optionalString(value: any, max = 2000): string {
  if (value == null) return ''
  if (typeof value !== 'string') return ''
  return value.trim().slice(0, max)
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

export function isValidTime(hhmm: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm)
}

export function isValidDateKey(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'))
}

export function isValidTimezone(tz: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date()); return true } catch { return false }
}

export function csvEscape(value: any): string {
  const s = value == null ? '' : String(value)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
