import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

// Covers: per-client rate limits behind a proxy that sets X-Real-IP (Railway public edge),
// header spoofing when VF_TRUST_PROXY is not set, and the optional demo owner seed.

const here = dirname(fileURLToPath(import.meta.url))
const serverPath = join(here, '..', 'src', 'server.ts')

const BASE_ENV = {
  VF_APP_SECRET: 'test-secret-for-rate-limit-tests-0123456789',
  VF_COOKIE_SECURE: 'false',
  VF_REQUIRE_OWNER_MFA: 'false',
  VF_TRUST_PROXY: '',
  VF_DEMO_LOGIN: '',
  VF_DEMO_PASSWORD: '',
  LOG_LEVEL: 'silent',
}

async function startServer(t, env) {
  const port = 8901 + Math.floor(Math.random() * 150)
  const dataDir = mkdtempSync(join(tmpdir(), 'vf-rl-'))
  const proc = spawn(process.execPath, [serverPath], {
    env: { ...process.env, ...BASE_ENV, ...env, PORT: String(port), VF_DATA_DIR: dataDir, VF_STORAGE_DIR: join(dataDir, 'storage') },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  proc.stdout.on('data', (d) => { log += d })
  proc.stderr.on('data', (d) => { log += d })
  t.after(async () => {
    proc.kill()
    await new Promise((r) => setTimeout(r, 300))
    try { rmSync(dataDir, { recursive: true, force: true }) } catch {}
  })
  const base = `http://127.0.0.1:${port}`
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(base + '/api/v1/health'); if (r.ok) return base } catch {}
    await new Promise((r) => setTimeout(r, 200))
  }
  assert.fail('server did not start: ' + log)
}

async function post(base, path, body, headers = {}) {
  const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  let json = null
  try { json = await res.json() } catch {}
  return { status: res.status, body: json }
}

const signupBody = (i) => ({ name: `Owner ${i}`, email: `owner${i}@example.test`, password: 'password123', orgName: `Cafe ${i}` })

test('behind the Railway proxy, the sign-in IP limit is separate for each visitor', async (t) => {
  const base = await startServer(t, { VF_TRUST_PROXY: 'true' })
  const ipA = '203.0.113.10'
  const ipB = '203.0.113.20'

  // 30 failed sign-ins for different accounts from visitor A: all reach the sign-in check.
  for (let i = 0; i < 30; i++) {
    const r = await post(base, '/api/v1/auth/signin', { email: `person${i}@example.test`, password: 'wrong-password' }, { 'x-real-ip': ipA })
    assert.equal(r.status, 401, JSON.stringify(r.body))
  }
  // 31st from visitor A is limited. A different X-Forwarded-For does not change the key.
  let r = await post(base, '/api/v1/auth/signin', { email: 'person30@example.test', password: 'wrong-password' }, { 'x-real-ip': ipA, 'x-forwarded-for': '198.51.100.77' })
  assert.equal(r.status, 429, JSON.stringify(r.body))
  assert.equal(r.body.error.code, 'RATE_LIMITED')

  // Visitor B is not affected by visitor A.
  const su = await post(base, '/api/v1/auth/signup', signupBody(1000), { 'x-real-ip': ipB })
  assert.equal(su.status, 200, JSON.stringify(su.body))
  r = await post(base, '/api/v1/auth/signin', { email: 'owner1000@example.test', password: 'password123' }, { 'x-real-ip': ipB })
  assert.equal(r.status, 200, JSON.stringify(r.body))

  // Visitor A stays limited, even with correct credentials, until the window ends.
  r = await post(base, '/api/v1/auth/signin', { email: 'owner1000@example.test', password: 'password123' }, { 'x-real-ip': ipA })
  assert.equal(r.status, 429, JSON.stringify(r.body))
})

test('behind the Railway proxy, the sign-up limit is separate for each visitor', async (t) => {
  const base = await startServer(t, { VF_TRUST_PROXY: 'true' })
  const ipA = '203.0.113.30'
  const ipB = '203.0.113.31'

  for (let i = 0; i < 10; i++) {
    const r = await post(base, '/api/v1/auth/signup', signupBody(i), { 'x-real-ip': ipA })
    assert.equal(r.status, 200, JSON.stringify(r.body))
  }
  let r = await post(base, '/api/v1/auth/signup', signupBody(10), { 'x-real-ip': ipA })
  assert.equal(r.status, 429, JSON.stringify(r.body))
  assert.equal(r.body.error.code, 'RATE_LIMITED')

  // Another visitor can still create a workspace.
  r = await post(base, '/api/v1/auth/signup', signupBody(11), { 'x-real-ip': ipB })
  assert.equal(r.status, 200, JSON.stringify(r.body))
})

test('forwarded headers do not bypass limits when VF_TRUST_PROXY is not set', async (t) => {
  const base = await startServer(t, { VF_TRUST_PROXY: '' })

  for (let i = 0; i < 10; i++) {
    const r = await post(base, '/api/v1/auth/signup', signupBody(2000 + i), { 'x-real-ip': `198.51.100.${10 + i}` })
    assert.equal(r.status, 200, JSON.stringify(r.body))
  }
  const r = await post(base, '/api/v1/auth/signup', signupBody(2010), { 'x-real-ip': '198.51.100.99', 'x-forwarded-for': '198.51.100.98' })
  assert.equal(r.status, 429, JSON.stringify(r.body))
})

test('optional demo owner can sign in with the login ID (not an email address)', async (t) => {
  const base = await startServer(t, { VF_TRUST_PROXY: 'true', VF_DEMO_LOGIN: 'VF_KS_Demo', VF_DEMO_PASSWORD: 'demo-password-123' })

  let r = await post(base, '/api/v1/auth/signin', { email: 'VF_KS_Demo', password: 'demo-password-123' }, { 'x-real-ip': '203.0.113.40' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.ok(r.body.csrfToken)

  r = await post(base, '/api/v1/auth/signin', { email: 'VF_KS_Demo', password: 'wrong-password' }, { 'x-real-ip': '203.0.113.41' })
  assert.equal(r.status, 401, JSON.stringify(r.body))
})
