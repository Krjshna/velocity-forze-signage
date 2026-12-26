// Role presets and permission keys shared by API and dashboard.
export const PERMISSIONS = [
  'org.read', 'org.update', 'locations.read', 'locations.manage',
  'members.read', 'members.manage', 'roles.manage',
  'media.read', 'media.upload', 'media.manage',
  'designs.read', 'designs.edit', 'designs.publish',
  'playlists.read', 'playlists.edit', 'playlists.publish',
  'schedules.read', 'schedules.edit', 'schedules.publish',
  'menus.read', 'menus.edit', 'menus.availability', 'menus.price_request', 'menus.price_apply',
  'content.approve', 'releases.read', 'releases.publish', 'releases.rollback',
  'devices.read', 'devices.pair', 'devices.manage', 'devices.command',
  'reports.read', 'audit.read', 'settings.manage',
] as const

export type Permission = (typeof PERMISSIONS)[number]

export const ROLE_PRESETS: Record<string, { label: string; description: string; permissions: Permission[] }> = {
  owner: {
    label: 'Organisation Owner',
    description: 'Full control of the organisation, including publishing, settings and security.',
    permissions: [...PERMISSIONS],
  },
  admin: {
    label: 'Operations / Outlet Manager',
    description: 'Runs outlets: menus, screens and schedules. Price changes go for owner approval.',
    permissions: [
      'org.read', 'locations.read', 'locations.manage', 'members.read',
      'media.read', 'media.upload', 'media.manage',
      'designs.read', 'designs.edit',
      'playlists.read', 'playlists.edit',
      'schedules.read', 'schedules.edit',
      'menus.read', 'menus.edit', 'menus.availability', 'menus.price_request',
      'releases.read', 'devices.read', 'devices.pair',
      'reports.read',
    ],
  },
  designer: {
    label: 'Content / Designer',
    description: 'Creates media, designs, playlists and schedules and submits them for review.',
    permissions: [
      'org.read', 'locations.read', 'media.read', 'media.upload', 'media.manage',
      'designs.read', 'designs.edit', 'playlists.read', 'playlists.edit',
      'schedules.read', 'schedules.edit', 'menus.read', 'releases.read',
      'devices.read',
    ],
  },
  menu_editor: {
    label: 'Menu Editor',
    description: 'Maintains categories and items, toggles availability and proposes prices.',
    permissions: [
      'org.read', 'locations.read', 'media.read', 'media.upload',
      'menus.read', 'menus.edit', 'menus.availability', 'menus.price_request',
      'designs.read', 'playlists.read', 'schedules.read', 'releases.read',
    ],
  },
  franchise_owner: {
    label: 'Franchise Owner',
    description: 'Manages their own outlet scope and can approve and publish inside that scope.',
    permissions: [
      'org.read', 'locations.read', 'members.read',
      'media.read', 'media.upload', 'media.manage',
      'designs.read', 'designs.edit', 'designs.publish',
      'playlists.read', 'playlists.edit', 'playlists.publish',
      'schedules.read', 'schedules.edit', 'schedules.publish',
      'menus.read', 'menus.edit', 'menus.availability', 'menus.price_request', 'menus.price_apply',
      'content.approve', 'releases.read', 'releases.publish', 'releases.rollback',
      'devices.read', 'devices.pair', 'devices.manage', 'devices.command',
      'reports.read', 'audit.read',
    ],
  },
  technician: {
    label: 'Technician / Device Admin',
    description: 'Pairs screens, runs diagnostics and supported remote commands. No content editing.',
    permissions: ['org.read', 'locations.read', 'devices.read', 'devices.pair', 'devices.manage', 'devices.command', 'releases.read', 'reports.read'],
  },
  viewer: {
    label: 'Viewer / Auditor',
    description: 'Read-only access to screens, releases, reports and audit.',
    permissions: ['org.read', 'locations.read', 'media.read', 'designs.read', 'playlists.read', 'schedules.read', 'menus.read', 'releases.read', 'devices.read', 'reports.read', 'audit.read'],
  },
}

export const ROLE_KEYS = Object.keys(ROLE_PRESETS)

export function permissionsForRole(role: string): Permission[] {
  return ROLE_PRESETS[role]?.permissions ?? []
}

export function can(role: string, permission: Permission): boolean {
  return permissionsForRole(role).includes(permission)
}

// Roles that may publish directly without a separate approval step.
export const DIRECT_PUBLISH_ROLES = ['owner', 'franchise_owner']
