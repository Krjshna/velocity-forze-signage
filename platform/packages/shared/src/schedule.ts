// Deterministic schedule evaluation shared by the API and the player.
// All local date/time handling uses the IANA timezone stored in the rule.

export type ScheduleRule = {
  timezone: string
  startDate: string // YYYY-MM-DD, inclusive
  endDate: string | null // YYYY-MM-DD, inclusive, optional
  weekdays: number[] // 0 = Sunday ... 6 = Saturday
  startTime: string // HH:MM (24h), local, inclusive
  endTime: string // HH:MM (24h), local, exclusive; if end <= start the window crosses midnight
  recurrence: 'weekly' | 'daily' | 'interval' | 'once'
  intervalDays?: number
  anchorDate?: string
  priority: number // higher wins when windows overlap
}

export type LocalParts = { year: number; month: number; day: number; hour: number; minute: number; weekday: number; dateKey: string }

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

export function localParts(date: Date, timezone: string): LocalParts {
  let fmt: Intl.DateTimeFormat
  try {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
    })
  } catch {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
    })
  }
  const parts: Record<string, string> = {}
  for (const p of fmt.formatToParts(date)) parts[p.type] = p.value
  const year = Number(parts.year), month = Number(parts.month), day = Number(parts.day)
  return {
    year, month, day,
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    weekday: WEEKDAY_INDEX[parts.weekday] ?? 0,
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
  }
}

export function parseTime(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

export function minutesOfDay(p: LocalParts): number {
  return p.hour * 60 + p.minute
}

export function addDaysKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  dt.setUTCDate(dt.getUTCDate() + deltaDays)
  return dt.toISOString().slice(0, 10)
}

export function daysBetweenKeys(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number)
  const [by, bm, bd] = b.split('-').map(Number)
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000)
}

export function weekdayOfKey(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

function recurrenceMatches(rule: ScheduleRule, dateKey: string): boolean {
  if (dateKey < rule.startDate) return false
  if (rule.endDate && dateKey > rule.endDate) return false
  const wd = weekdayOfKey(dateKey)
  if (rule.recurrence === 'once') return dateKey === (rule.anchorDate || rule.startDate)
  if (rule.recurrence === 'daily') return true
  if (rule.recurrence === 'weekly') return rule.weekdays.includes(wd)
  if (rule.recurrence === 'interval') {
    const n = Math.max(1, rule.intervalDays || 2)
    const diff = daysBetweenKeys(rule.anchorDate || rule.startDate, dateKey)
    return diff >= 0 && diff % n === 0
  }
  return false
}

/**
 * True when the rule is active at `now`.
 * A window that crosses midnight counts the previous local day for its
 * recurrence check (so a Friday 22:00-02:00 rule includes Saturday 01:00).
 */
export function ruleActiveAt(rule: ScheduleRule, now: Date): boolean {
  const lp = localParts(now, rule.timezone)
  const nowMin = minutesOfDay(lp)
  const startMin = parseTime(rule.startTime)
  const endMin = parseTime(rule.endTime) || 1440
  const crossesMidnight = endMin <= startMin

  let activeDateKey = lp.dateKey
  let active = false
  if (!crossesMidnight) {
    active = nowMin >= startMin && nowMin < endMin
  } else if (nowMin >= startMin) {
    active = true
    activeDateKey = lp.dateKey
  } else if (nowMin < endMin) {
    active = true
    activeDateKey = addDaysKey(lp.dateKey, -1)
  }
  if (!active) return false
  return recurrenceMatches(rule, activeDateKey)
}

export type SchedulablePlaylist = { id: string; name: string; versionId: string }
export type ScheduleEntry = { id: string; name: string; rule: ScheduleRule; playlist: SchedulablePlaylist }

export type ResolvedPlayback = { source: 'schedule' | 'default'; scheduleId: string | null; scheduleName: string | null; playlist: SchedulablePlaylist } | null

export function resolvePlayback(
  manifest: { defaultPlaylist: SchedulablePlaylist | null; schedules: ScheduleEntry[] },
  now: Date,
): ResolvedPlayback {
  const matching = manifest.schedules
    .filter((s) => ruleActiveAt(s.rule, now))
    .sort((a, b) => (b.rule.priority - a.rule.priority) || a.id.localeCompare(b.id))
  if (matching.length > 0) {
    const s = matching[0]
    return { source: 'schedule', scheduleId: s.id, scheduleName: s.name, playlist: s.playlist }
  }
  if (manifest.defaultPlaylist) {
    return { source: 'default', scheduleId: null, scheduleName: null, playlist: manifest.defaultPlaylist }
  }
  return null
}

/** Preview next `count` start times for a rule, in its timezone. */
export function nextOccurrences(rule: ScheduleRule, from: Date, count = 5): { dateKey: string; startTime: string; endTime: string }[] {
  const out: { dateKey: string; startTime: string; endTime: string }[] = []
  const lp = localParts(from, rule.timezone)
  let key = rule.startDate > lp.dateKey ? rule.startDate : lp.dateKey
  const limitKey = rule.endDate || addDaysKey(lp.dateKey, 370)
  for (let i = 0; i < 400 && out.length < count && key <= limitKey; i++) {
    if (recurrenceMatches(rule, key)) {
      const startMin = parseTime(rule.startTime)
      if (key > lp.dateKey || minutesOfDay(lp) < startMin) {
        out.push({ dateKey: key, startTime: rule.startTime, endTime: rule.endTime })
      }
    }
    key = addDaysKey(key, 1)
  }
  return out
}
