import { get, run, tx } from './db.ts'
import { hashPassword, nowIso, uuid } from './util.ts'

/**
 * Optional demo owner account, created at start when VF_DEMO_LOGIN and VF_DEMO_PASSWORD are set.
 * The login can be any text (for example "VF_KS_Demo"); sign-in lower-cases it before lookup.
 * An account that already exists is left unchanged. The password is never logged.
 */
export function seedDemoOwner(log: { info: (obj: object, msg: string) => void }): void {
  const login = (process.env.VF_DEMO_LOGIN || '').trim().toLowerCase()
  const password = process.env.VF_DEMO_PASSWORD || ''
  if (!login || !password) return
  if (login.length > 200 || password.length < 8) {
    log.info({}, 'Demo owner account skipped: VF_DEMO_LOGIN must be 1-200 characters and VF_DEMO_PASSWORD at least 8 characters.')
    return
  }
  if (get('SELECT id FROM users WHERE email = ?', login)) return
  const name = (process.env.VF_DEMO_NAME || 'Demo Owner').trim().slice(0, 120) || 'Demo Owner'
  const orgName = (process.env.VF_DEMO_ORG || 'Velocity Forze Demo').trim().slice(0, 160) || 'Velocity Forze Demo'
  const userId = uuid(); const orgId = uuid(); const locationId = uuid(); const now = nowIso()
  tx(() => {
    run('INSERT INTO users (id, email, password_hash, name, status, created_at) VALUES (?,?,?,?,?,?)', userId, login, hashPassword(password), name, 'active', now)
    run('INSERT INTO organisations (id, name, country, currency, timezone, settings_json, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', orgId, orgName, 'India', 'INR', 'Asia/Kolkata', '{}', userId, now)
    run('INSERT INTO locations (id, org_id, name, address, timezone, operation_model, status, created_at) VALUES (?,?,?,?,?,?,?,?)', locationId, orgId, 'Main Outlet', '', 'Asia/Kolkata', 'Independent', 'active', now)
    run('INSERT INTO memberships (id, org_id, user_id, role, location_ids_json, status, created_at) VALUES (?,?,?,?,?,?,?)', uuid(), orgId, userId, 'owner', null, 'active', now)
  })
  log.info({ login }, 'Demo owner account created')
}
