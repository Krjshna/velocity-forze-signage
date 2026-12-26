-- Velocity Forze Digital Signage — SQLite schema (local/single-node deployment).
-- All timestamps are ISO-8601 UTC strings. Money is integer minor units.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', mfa_secret TEXT, mfa_enabled INTEGER NOT NULL DEFAULT 0,
  recovery_hashes TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, last_login TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS organisations (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, country TEXT NOT NULL DEFAULT 'India',
  currency TEXT NOT NULL DEFAULT 'INR', timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  settings_json TEXT NOT NULL DEFAULT '{}', created_by TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS locations (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organisations(id), name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '', timezone TEXT, operation_model TEXT NOT NULL DEFAULT 'Independent',
  status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS memberships (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organisations(id), user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL, location_ids_json TEXT, status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL,
  UNIQUE(org_id, user_id)
);
CREATE TABLE IF NOT EXISTS invitations (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, email TEXT NOT NULL, role TEXT NOT NULL, location_ids_json TEXT,
  token_hash TEXT NOT NULL UNIQUE, invited_by TEXT, expires_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pairing_sessions (
  id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, bootstrap_hash TEXT NOT NULL, platform_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending', org_id TEXT, location_id TEXT, screen_id TEXT,
  expires_at TEXT NOT NULL, claimed_at TEXT, token_delivered_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS screens (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, location_id TEXT NOT NULL, name TEXT NOT NULL,
  orientation TEXT NOT NULL DEFAULT 'landscape', orientation_mode TEXT NOT NULL DEFAULT 'fixed',
  platform TEXT NOT NULL DEFAULT 'web', app_version TEXT, model TEXT, os_version TEXT,
  status TEXT NOT NULL DEFAULT 'active', device_token_hash TEXT UNIQUE,
  default_playlist_id TEXT, default_playlist_version_id TEXT,
  desired_release_id TEXT, desired_generation INTEGER NOT NULL DEFAULT 0,
  applied_release_id TEXT, applied_generation INTEGER NOT NULL DEFAULT 0, applied_manifest_hash TEXT, applied_at TEXT,
  last_seen_at TEXT, device_time TEXT, state TEXT NOT NULL DEFAULT 'paired', current_item_json TEXT,
  active_source TEXT, free_bytes INTEGER, cache_bytes INTEGER, width INTEGER, height INTEGER,
  capabilities_json TEXT NOT NULL DEFAULT '{}', sync_json TEXT NOT NULL DEFAULT '{}',
  created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, retired_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_screens_org ON screens(org_id, location_id);

CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, filename TEXT,
  mime TEXT, size_bytes INTEGER NOT NULL DEFAULT 0, width INTEGER, height INTEGER, duration_ms INTEGER,
  sha256 TEXT, storage_key TEXT, status TEXT NOT NULL DEFAULT 'ready', tags_json TEXT NOT NULL DEFAULT '[]',
  uploaded_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_assets_org ON assets(org_id, status);

CREATE TABLE IF NOT EXISTS designs (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, name TEXT NOT NULL, orientation TEXT NOT NULL DEFAULT 'landscape',
  draft_version_id TEXT, latest_approved_version_id TEXT, status TEXT NOT NULL DEFAULT 'active',
  created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived_at TEXT
);
CREATE TABLE IF NOT EXISTS design_versions (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, design_id TEXT NOT NULL, version_no INTEGER NOT NULL,
  scene_json TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'draft', created_by TEXT, created_at TEXT NOT NULL,
  approved_by TEXT, approved_at TEXT
);

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, name TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS menu_items (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, category_id TEXT NOT NULL, name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '', price_minor INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'INR',
  image_asset_id TEXT, available INTEGER NOT NULL DEFAULT 1, available_until TEXT, available_until_location_id TEXT, available_until_superseded INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0, meal_period TEXT, status TEXT NOT NULL DEFAULT 'active',
  row_version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_org ON menu_items(org_id, category_id);
CREATE TABLE IF NOT EXISTS menu_item_overrides (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, item_id TEXT NOT NULL, location_id TEXT NOT NULL,
  price_minor INTEGER, available INTEGER, name TEXT, description TEXT, updated_by TEXT, updated_at TEXT NOT NULL,
  UNIQUE(item_id, location_id)
);
CREATE TABLE IF NOT EXISTS menus (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, name TEXT NOT NULL, orientation TEXT NOT NULL DEFAULT 'landscape',
  template TEXT NOT NULL DEFAULT 'classic-dark', draft_version_id TEXT, latest_approved_version_id TEXT,
  status TEXT NOT NULL DEFAULT 'active', created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived_at TEXT
);
CREATE TABLE IF NOT EXISTS menu_versions (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, menu_id TEXT NOT NULL, version_no INTEGER NOT NULL,
  config_json TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'draft', created_by TEXT, created_at TEXT NOT NULL,
  approved_by TEXT, approved_at TEXT
);

CREATE TABLE IF NOT EXISTS playlists (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, name TEXT NOT NULL, orientation TEXT NOT NULL DEFAULT 'landscape',
  draft_version_id TEXT, latest_approved_version_id TEXT, status TEXT NOT NULL DEFAULT 'active',
  created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived_at TEXT
);
CREATE TABLE IF NOT EXISTS playlist_versions (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, playlist_id TEXT NOT NULL, version_no INTEGER NOT NULL,
  entries_json TEXT NOT NULL DEFAULT '[]', transition TEXT NOT NULL DEFAULT 'cut',
  audio_policy_json TEXT NOT NULL DEFAULT '{"mode":"video_only","volume":0.8}', state TEXT NOT NULL DEFAULT 'draft',
  created_by TEXT, created_at TEXT NOT NULL, approved_by TEXT, approved_at TEXT
);

CREATE TABLE IF NOT EXISTS schedules (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, name TEXT NOT NULL, timezone TEXT NOT NULL,
  start_date TEXT NOT NULL, end_date TEXT, weekdays_json TEXT NOT NULL DEFAULT '[]',
  start_time TEXT NOT NULL, end_time TEXT NOT NULL, recurrence TEXT NOT NULL DEFAULT 'weekly',
  interval_days INTEGER, anchor_date TEXT, priority INTEGER NOT NULL DEFAULT 10,
  playlist_ids_json TEXT NOT NULL DEFAULT '[]', target_screen_ids_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'approved', version_no INTEGER NOT NULL DEFAULT 1,
  created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived_at TEXT
);

CREATE TABLE IF NOT EXISTS approval_requests (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, type TEXT NOT NULL, title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL, target_screen_ids_json TEXT NOT NULL DEFAULT '[]', requester_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', reason TEXT, decided_by TEXT, decided_at TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_approvals_org ON approval_requests(org_id, status);

CREATE TABLE IF NOT EXISTS releases (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, version_no INTEGER NOT NULL, actor_id TEXT,
  source TEXT NOT NULL DEFAULT 'publish', source_json TEXT NOT NULL DEFAULT '{}', rollback_of TEXT,
  status TEXT NOT NULL DEFAULT 'published', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS release_targets (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, release_id TEXT NOT NULL, screen_id TEXT NOT NULL,
  generation INTEGER NOT NULL, manifest_json TEXT NOT NULL, manifest_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', error TEXT, delivered_at TEXT, verified_at TEXT, applied_at TEXT,
  created_at TEXT NOT NULL, UNIQUE(screen_id, generation)
);
CREATE INDEX IF NOT EXISTS idx_targets_release ON release_targets(release_id);
CREATE INDEX IF NOT EXISTS idx_targets_screen ON release_targets(screen_id, generation);

CREATE TABLE IF NOT EXISTS commands (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, screen_id TEXT NOT NULL, action TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}', state TEXT NOT NULL DEFAULT 'queued', requested_by TEXT,
  result_json TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, acked_at TEXT, completed_at TEXT
);
CREATE TABLE IF NOT EXISTS device_events (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, screen_id TEXT NOT NULL, release_id TEXT, generation INTEGER,
  manifest_hash TEXT, phase TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ok', error TEXT,
  event_uuid TEXT UNIQUE, reported_at TEXT, received_at TEXT NOT NULL, payload_json TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS playback_events (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, screen_id TEXT NOT NULL, release_id TEXT, generation INTEGER,
  item_type TEXT, item_label TEXT, event_type TEXT NOT NULL, started_at TEXT, ended_at TEXT, received_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, screen_id TEXT, type TEXT NOT NULL, severity TEXT NOT NULL DEFAULT 'warning',
  state TEXT NOT NULL DEFAULT 'open', message TEXT NOT NULL, dedup_key TEXT NOT NULL,
  first_at TEXT NOT NULL, last_at TEXT NOT NULL, UNIQUE(org_id, dedup_key)
);
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, user_id TEXT NOT NULL, type TEXT NOT NULL,
  title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', link TEXT, read_at TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at);
CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY, org_id TEXT, actor_type TEXT NOT NULL, actor_id TEXT, action TEXT NOT NULL,
  resource_type TEXT, resource_id TEXT, summary TEXT NOT NULL DEFAULT '', meta_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_org ON audit_events(org_id, created_at);
CREATE TABLE IF NOT EXISTS price_history (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, item_id TEXT NOT NULL, old_price_minor INTEGER, new_price_minor INTEGER,
  location_id TEXT, actor_id TEXT, approval_id TEXT, reason TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS screen_groups (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, name TEXT NOT NULL, location_id TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS screen_group_members (
  group_id TEXT NOT NULL, screen_id TEXT NOT NULL, org_id TEXT NOT NULL, UNIQUE(group_id, screen_id)
);
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY, org_id TEXT, type TEXT NOT NULL, payload_json TEXT NOT NULL DEFAULT '{}',
  state TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0, error TEXT,
  run_at TEXT NOT NULL, created_at TEXT NOT NULL
);
