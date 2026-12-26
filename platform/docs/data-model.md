# Data model

SQLite schema in `apps/api/src/schema.sql` (local profile). All timestamps are ISO-8601 UTC strings. All money values are integers in minor units (paise/cents). JSON columns hold documents described below.

## Tables

### Identity and access
| Table | Purpose | Key columns |
|---|---|---|
| `users` | Dashboard accounts | `email` (unique), `password_hash` (scrypt), `name`, `status`, `mfa_secret`, `mfa_enabled`, `recovery_hashes` (JSON, hashed), `last_login` |
| `sessions` | Signed-in sessions | `user_id`, `csrf_token`, `expires_at`; the session token itself is stored hashed as `id` |
| `organisations` | Tenant | `name`, `country`, `currency`, `timezone`, `settings_json` (`offlineThresholdSeconds`, `offlineAlertMinutes`, `mediaQuotaBytes`, `allowStaffAvailability`) |
| `locations` | Outlets | `org_id`, `name`, `address`, `timezone`, `operation_model` (Independent / COCO / FOCO / FOFO, stored for reference), `status` |
| `memberships` | User ↔ org with role and scope | `org_id`, `user_id`, `role` (preset key), `location_ids_json` (null = all outlets), `status`; unique (`org_id`, `user_id`) |
| `invitations` | Pending invites | `org_id`, `email`, `role`, `location_ids_json`, `token_hash`, `expires_at`, `status` |
| `notifications` | In-app notifications | `user_id`, `type`, `title`, `body`, `link`, `read_at` |

### Screens and pairing
| Table | Purpose | Key columns |
|---|---|---|
| `pairing_sessions` | Short-lived pairing codes | `code` (unique, 6 chars), `bootstrap_hash`, `platform_json`, `status` (`pending`/`claimed`/`expired`), `org_id`, `location_id`, `screen_id`, `expires_at`, `token_delivered_at` |
| `screens` | Paired displays | `org_id`, `location_id`, `name`, `orientation`, `orientation_mode`, `platform`, `app_version`, `model`, `os_version`, `status` (`active`/`retired`), `device_token_hash`, `default_playlist_id`/`_version_id`, `desired_release_id`/`desired_generation`, `applied_release_id`/`applied_generation`/`applied_manifest_hash`/`applied_at`, `last_seen_at`, `device_time`, `state`, `current_item_json`, `active_source`, `free_bytes`, `cache_bytes`, `width`, `height`, `sync_json` (`lastError`, `pendingGeneration`, `lastHeartbeatState`), `capabilities_json`, `retired_at` |
| `screen_groups`, `screen_group_members` | Named sets of screens for targeting | `org_id`, `name`, `location_id`; membership (`group_id`, `screen_id`) |

### Media and designs
| Table | Purpose | Key columns |
|---|---|---|
| `assets` | Uploaded files and metadata | `org_id`, `name`, `kind` (`image`/`video`/`audio`), `mime`, `size_bytes`, `width`, `height`, `duration_ms`, `sha256`, `storage_key`, `status`, `tags_json`, `archived_at` |
| `designs` | Design documents | `org_id`, `name`, `orientation`, `draft_version_id`, `latest_approved_version_id`, `archived_at` |
| `design_versions` | Immutable design snapshots | `design_id`, `version_no`, `scene_json` (`vf-scene/1` scene: width, height, background, layers), `state` (`draft`/`approved`), `approved_by`, `approved_at` |

### Dynamic menu
| Table | Purpose | Key columns |
|---|---|---|
| `categories` | Menu categories | `org_id`, `name`, `sort_order` |
| `menu_items` | Master catalogue items | `org_id`, `category_id`, `name`, `description`, `price_minor`, `currency`, `image_asset_id`, `available`, `available_until`, `available_until_location_id`, `available_until_superseded`, `sort_order`, `meal_period`, `status`, `row_version` (optimistic concurrency) |
| `menu_item_overrides` | Outlet-specific values | `item_id`, `location_id`, `price_minor`, `available`, `name`, `description`, `updated_by`; unique (`item_id`, `location_id`) |
| `price_history` | Price change log | `item_id`, `old_price_minor`, `new_price_minor`, `location_id`, `actor_id`, `approval_id`, `reason` |
| `menus` | Menu boards | `org_id`, `name`, `orientation`, `template`, `draft_version_id`, `latest_approved_version_id`, `archived_at` |
| `menu_versions` | Immutable menu config snapshots | `menu_id`, `version_no`, `config_json` (title, template, currency, `categoryIds`, `itemIds`, `orderBySelection`, `unavailablePolicy`, `unavailableLabel`), `state`, `approved_by`, `approved_at` |

Effective item values for an outlet are computed, never stored twice: base row + matching override (if any). A menu version stores only which categories/items it includes and display policy; prices and availability come from the catalogue at compile time, which is why price/availability changes need only a release compile, not a new menu/design.

### Playlists, schedules, approvals
| Table | Purpose | Key columns |
|---|---|---|
| `playlists` | Playlists | `org_id`, `name`, `orientation`, `draft_version_id`, `latest_approved_version_id`, `archived_at` |
| `playlist_versions` | Immutable playlist snapshots | `playlist_id`, `version_no`, `entries_json` (ordered entries: image/video/design/menu with `durationMs`, optional video trims/fit), `transition` (`cut`/`fade`), `audio_policy_json` (`mode`, `volume`), `state` |
| `schedules` | Recurring playbook rules | `org_id`, `name`, `timezone`, `start_date`, `end_date`, `weekdays_json`, `start_time`, `end_time`, `recurrence`, `interval_days`, `anchor_date`, `priority`, `playlist_ids_json`, `target_screen_ids_json`, `status`, `version_no`, `archived_at` |
| `approval_requests` | Restricted-role proposals | `org_id`, `type` (`price_change`, `menu_publish`, `design_publish`, `playlist_publish`, `schedule_publish`), `title`, `summary`, `payload_json` (immutable snapshot + targets + diff fields), `target_screen_ids_json`, `requester_id`, `status` (`pending`/`approved`/`rejected`/`withdrawn`), `reason`, `decided_by`, `decided_at` |

### Releases and telemetry
| Table | Purpose | Key columns |
|---|---|---|
| `releases` | Immutable compiled releases | `org_id`, `version_no`, `actor_id`, `source` (`publish`, `schedule`, `menu_edit`, `price_change`, `availability_change`, `availability_restore`, `design_publish`, `screen_config`, `rollback`, …), `source_json`, `rollback_of` |
| `release_targets` | Per-screen manifest at a generation | `release_id`, `screen_id`, `generation`, `manifest_json` (full `vf-manifest/1`), `manifest_hash`, `status` (`pending`/`delivered`/`verified`/`applied`/`failed`/`superseded`), `delivered_at`, `verified_at`, `applied_at`, `error` |
| `device_events` | Sync/activation event log per device | `screen_id`, `release_id`, `generation`, `phase` (`downloading`/`verified`/`failed`/`activated`), `status`, `error`, `event_uuid` (unique), `reported_at`, `received_at`, `payload_json` |
| `playback_events` | Proof-of-play records | `screen_id`, `release_id`, `generation`, `item_type`, `item_label`, `event_type` (`started`/`ended`), `started_at`, `ended_at`, `received_at` |
| `commands` | Remote actions for a screen | `screen_id`, `action` (`sync_now`, `restart_player`, `clear_cache`, `request_logs`), `payload_json`, `state` (`queued`/`accepted`/`succeeded`/`failed`/`expired`), `requested_by`, `expires_at`, `acked_at`, `completed_at`, `result_json` |
| `alerts` | Operational alerts | `org_id`, `screen_id`, `type` (`offline`, `sync_failed`), `severity`, `state` (`open`/`acknowledged`/`resolved`), `message`, `dedup_key`, `first_at`, `last_at` |
| `audit_events` | Append-only audit trail | `org_id`, `actor_type` (`user`/`device`/`system`), `actor_id`, `action`, `resource_type`, `resource_id`, `summary`, `meta_json`, `created_at` |
| `jobs` | Reserved for queued jobs | Not used by the local profile (compile is synchronous, worker is in-process) |

## Relationships (simplified)

```
organisations 1─* locations
organisations 1─* memberships *─1 users
organisations 1─* screens *─1 locations
organisations 1─* assets
organisations 1─* menus 1─* menu_versions
organisations 1─* designs 1─* design_versions
organisations 1─* playlists 1─* playlist_versions
organisations 1─* schedules
organisations 1─* releases 1─* release_targets *─1 screens
releases 1─* release_targets (generation per screen, monotonic)
screens 1─* device_events / playback_events / commands / alerts
categories 1─* menu_items 1─* menu_item_overrides
approval_requests ──(approved)──▶ menu_versions / design_versions / playlist_versions / schedules / price_history
```

## Integrity rules worth knowing

- **Generations:** `screens.desired_generation` increases on every compile for that screen. `release_targets` is unique per (`screen_id`, `generation`). Older non-applied targets become `superseded`.
- **Manifest = complete input:** `manifest_json` embeds playlists, schedules and rules, design scenes, menu data (already resolved for the screen's outlet) and asset metadata. The player never fetches entities separately.
- **Menu version snapshots do not embed price/availability**; they embed the selected items/categories and policy. Effective values are resolved into the manifest at compile time for the screen's outlet.
- **Availability with timer:** `available_until` + `available_until_location_id` mark a timed unavailable state; `available_until_superseded = 1` prevents a timer from restoring an item that was made available manually in the meantime.
- **Retention guards:** an asset with references (design scene, menu item image, playlist entry, manifest) cannot be deleted; it must be archived first, and only unreferenced archived assets can be deleted.
- **Audit and price history** rows are insert-only; no API updates or deletes them.
- **Local files:** `assets.storage_key` is `<orgId>/<assetId>.<ext>` under `VF_STORAGE_DIR/objects`; `assets.sha256` is the content hash used both for device verification and to reuse cached blobs after reactivation.

## Indexes

Indexes exist on `screens(org_id, location_id)`, `assets(org_id, status)`, `menu_items(org_id, category_id)`, `approval_requests(org_id, status)` and unique keys listed above. For larger data sets add indexes on `release_targets(screen_id, generation)`, `playback_events(screen_id, received_at)`, `audit_events(org_id, created_at)` and `notifications(user_id, read_at)` (PostgreSQL migration step).
