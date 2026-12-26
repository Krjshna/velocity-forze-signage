# Roles, permissions and outlet scope

Presets live in `packages/shared/src/permissions.ts` and are enforced on the server in every route (`requirePermission` + scope checks). The dashboard only hides controls the user cannot use; the server is the authority. Custom roles are not implemented.

## Role presets

| Key | Label | For | Can do |
|---|---|---|---|
| `owner` | Organisation Owner | Business owner | Everything, including publishing, settings, MFA policy, member management, rollback and price apply |
| `admin` | Operations / Outlet Manager | Runs outlets day to day | Manage outlets (within scope), media, designs (edit only), playlists (edit only), schedules (edit only), menus (edit + availability + price requests), pair screens; **cannot** publish directly, approve, change prices or manage members/settings |
| `designer` | Content / Designer | Content team | Media upload, designs, playlists, schedules (create/edit, submit for review), read menus/releases/screens; cannot publish, approve, change prices or availability |
| `menu_editor` | Menu Editor | Menu/catalogue staff | Create/edit items, toggle availability, propose prices; read designs/playlists/schedules/releases/screens; no publishing, no price apply |
| `franchise_owner` | Franchise Owner | Outlet owner/operator (scoped) | Approve, publish, rollback, apply prices, manage availability, media, designs, playlists, schedules, pair/command screens — inside their outlet scope. No org settings, member management or audit settings |
| `technician` | Technician / Device Admin | Field/device support | Screens, pairing, commands, releases view, reports; no content editing |
| `viewer` | Viewer / Auditor | Read-only | Read screens, releases, reports, audit, media, designs, playlists, schedules, menus |

## Permission keys

| Area | Keys | owner | admin | designer | menu_editor | franchise_owner | technician | viewer |
|---|---|---|---|---|---|---|---|---|
| Org | `org.read` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| | `org.update` | ✓ | | | | | | |
| Locations | `locations.read` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| | `locations.manage` | ✓ | ✓ | | | | | |
| Members | `members.read` | ✓ | ✓ | | | ✓ | | |
| | `members.manage`, `roles.manage` | ✓ | | | | | | |
| Media | `media.read` | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ |
| | `media.upload` | ✓ | ✓ | ✓ | ✓ | ✓ | | |
| | `media.manage` | ✓ | ✓ | ✓ | | ✓ | | |
| Designs | `designs.read` | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ |
| | `designs.edit` | ✓ | ✓ | ✓ | | ✓ | | |
| | `designs.publish` | ✓ | | | | ✓ | | |
| Playlists | `playlists.read` | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ |
| | `playlists.edit` | ✓ | ✓ | ✓ | | ✓ | | |
| | `playlists.publish` | ✓ | | | | ✓ | | |
| Schedules | `schedules.read` | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ |
| | `schedules.edit` | ✓ | ✓ | ✓ | | ✓ | | |
| | `schedules.publish` | ✓ | | | | ✓ | | |
| Menus | `menus.read` | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ |
| | `menus.edit` | ✓ | ✓ | | ✓ | ✓ | | |
| | `menus.availability` | ✓ | ✓ | | ✓ | ✓ | | |
| | `menus.price_request` | ✓ | ✓ | | ✓ | ✓ | | |
| | `menus.price_apply` | ✓ | | | | ✓ | | |
| Approvals | `content.approve` | ✓ | | | | ✓ | | |
| Releases | `releases.read` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| | `releases.publish`, `releases.rollback` | ✓ | | | | ✓ | | |
| Devices | `devices.read` | ✓ | ✓ | ✓ | | ✓ | ✓ | ✓ |
| | `devices.pair` | ✓ | ✓ | | | ✓ | ✓ | |
| | `devices.manage`, `devices.command` | ✓ | | | | ✓ | ✓ | |
| Reports | `reports.read` | ✓ | ✓ | | | ✓ | ✓ | ✓ |
| | `audit.read` | ✓ | | | | ✓ | | ✓ |
| Settings | `settings.manage` | ✓ | | | | | | |

Note: `owner` and `franchise_owner` are the only presets that can publish directly (`DIRECT_PUBLISH_ROLES`). `admin`, `designer` and `menu_editor` submit proposals to Approvals. `viewer` has `audit.read`; `admin` and `technician` do not.

## Outlet scope

- A membership has `location_ids_json`; **null/empty means all outlets in the organisation**.
- Scope is checked on: screen list/detail/pair/move/commands/unpair, groups (only explicit membership of visible screens), menus catalogue effective values and availability/price target outlet, schedules targets, reports/overview device and delivery rows, CSV exports, audit filter, media is organisation-wide (not outlet-scoped).
- Out-of-scope access returns 403 `OUT_OF_SCOPE` for known resources or 404 when the id does not belong to the organisation at all.
- A member with exactly one outlet scope is pinned to that outlet for availability and price requests when they cannot target the base/all-outlets value.
- Invitations carry the same role + scope; only `members.manage` (owner) can invite. Pending invitations can be listed; accepting sets the new user's password and creates the membership.

## Special rules

- **Last owner protection:** the organisation must keep at least one active owner; removing or demoting the last owner is rejected. Owners cannot be removed by non-owners.
- **Price changes:** any route that changes a price checks `menus.price_apply`. Without it, direct edits are rejected (`PRICE_APPROVAL_REQUIRED`) and only proposals (`menus.price_request`) are accepted.
- **Availability policy:** `allowStaffAvailability` (org setting, default on). When off, only owner and franchise owner roles may toggle availability.
- **Direct publish rights:** `canDirectPublish(role, permission)` returns true for owner/franchise_owner. All other roles go through `approval_requests`, including playlist/schedule/design/menu publish and price proposals. Approval handlers re-check permissions and re-validate the proposed payload against current data before applying.
- **Device credentials are not user roles:** a screen can only call `/api/v1/device/*` with its own credential and only see its own manifest and assets. It can never call dashboard endpoints.
- **Owner MFA:** with `VF_REQUIRE_OWNER_MFA=true`, owners without MFA enrolled receive 403 `MFA_ENROLLMENT_REQUIRED` for non-auth API calls until they enrol in Settings.
