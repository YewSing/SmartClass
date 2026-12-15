// Dashboard helpers (FR-201, FR-202, FR-208; plan-shino.md S20). No React here, so it runs under
// `npm test`. The same file is in the lecturer app.
import { parseTime, timeLabel } from './notifications.js'

// ─── Load state ──────────────────────────────────────────────────────────────
// { status: 'loading' | 'ready' | 'error', data, error }. A failed re-load keeps the last good data
// on screen (status stays 'ready', error set), so a flaky network doesn't blank the dashboard.

export const initialDashboard = { status: 'loading', data: null, error: null }

export function dashboardReducer(state, action) {
  switch (action.type) {
    case 'loading':
      return state.data ? state : { status: 'loading', data: null, error: null }
    case 'loaded':
      return { status: 'ready', data: action.data, error: null }
    case 'failed':
      return state.data
        ? { ...state, error: action.error }
        : { status: 'error', data: null, error: action.error }
    case 'read': {
      // A priority notification was opened (marked read): it leaves the top (FR-208)
      if (!state.data) return state
      const list = state.data.priority_notifications ?? []
      return {
        ...state,
        data: {
          ...state.data,
          priority_notifications: list.filter(n => n.id !== action.id),
          unread_count: action.unread ?? state.data.unread_count,
        },
      }
    }
    case 'moodle_seen': {
      // A New SPeCTRUM item was opened (its notification marked read): it stops being new
      const m = state.data?.moodle
      if (!m) return state
      const seen = items => (items ?? []).map(i => (i.notification_id === action.id ? { ...i, new: false } : i))
      return { ...state, data: { ...state.data, moodle: { ...m, announcements: seen(m.announcements), deadlines: seen(m.deadlines) } } }
    }
    case 'reset':
      return initialDashboard
    default:
      return state
  }
}

// ─── Classes and attendance ──────────────────────────────────────────────────

const ATTENDANCE = {
  present:      { variant: 'green',  label: 'Present' },
  late:         { variant: 'orange', label: 'Late' },
  excused:      { variant: 'blue',   label: 'Excused' },
  absent:       { variant: 'red',    label: 'Absent' },
  not_recorded: { variant: 'yellow', label: 'Not recorded yet' },
}

// The student's status in today's class; before the session opens there is nothing to show yet
export function attendanceBadge(cls) {
  if (cls?.attendance_status && ATTENDANCE[cls.attendance_status]) return ATTENDANCE[cls.attendance_status]
  if (cls?.session_status === 'needs_confirmation') return { variant: 'yellow', label: 'Being checked' }
  if (cls?.session_status === 'closed') return { variant: 'gray', label: 'Ended' }
  return { variant: 'gray', label: 'Not started' }
}

const SESSION = {
  open:               { variant: 'green',  label: 'Live' },
  closed:             { variant: 'gray',   label: 'Ended' },
  needs_confirmation: { variant: 'yellow', label: 'Needs confirmation' },
}

// The class session's state, for the lecturer's list of today's classes
export function sessionBadge(cls) {
  return SESSION[cls?.session_status] ?? { variant: 'blue', label: 'Not started' }
}

export function classTypeLabel(cls) {
  if (!cls) return ''
  return cls.class_type === 'LECTURE' ? 'Lecture' : (cls.class_label || 'Tutorial')
}

// "09:00–11:00 · DK1" (either part may be missing)
export function classMeta(cls) {
  if (!cls) return ''
  const time = cls.start_time && cls.end_time ? `${cls.start_time}–${cls.end_time}` : cls.start_time ?? null
  return [time, cls.room || null].filter(Boolean).join(' · ')
}

// FR-308: below 80% is a warning (orange), no counted session yet shows a dash
export function rateLabel(rate) {
  return rate == null ? '—' : `${Number(rate).toFixed(rate % 1 === 0 ? 0 : 1)}%`
}
export function rateVariant(rate) {
  if (rate == null) return 'gray'
  return rate >= 80 ? 'green' : 'orange'
}

// The five numbers of AttendanceCounts from the S18 overview (closed sessions have no "not yet")
export function overviewCounts(o) {
  return {
    present: o?.present ?? 0,
    late: o?.late ?? 0,
    excused: o?.excused ?? 0,
    absent: o?.absent ?? 0,
    not_recorded: o?.not_recorded ?? 0,
  }
}

// ─── Moodle (FR-203) ─────────────────────────────────────────────────────────

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const mytDay = (d) => Math.floor((d.getTime() + 8 * 3600000) / 86400000)

function mytParts(d) {
  const m = new Date(d.getTime() + 8 * 3600000)
  return {
    day: m.getUTCDate(), month: MONTHS[m.getUTCMonth()],
    hhmm: `${String(m.getUTCHours()).padStart(2, '0')}:${String(m.getUTCMinutes()).padStart(2, '0')}`,
  }
}

// "Due today, 23:59" / "Due tomorrow, 09:00" / "Due 25 Nov, 09:00" (MYT, any phone time zone)
export function dueLabel(iso, now = new Date()) {
  const t = parseTime(iso)
  if (!t) return ''
  const p = mytParts(t)
  const days = mytDay(t) - mytDay(now)
  if (days === 0) return `Due today, ${p.hhmm}`
  if (days === 1) return `Due tomorrow, ${p.hhmm}`
  return `Due ${p.day} ${p.month}, ${p.hhmm}`
}

// A badge for a deadline that is close: due today (red) or within the next 48 hours (orange); null otherwise
export function deadlineBadge(iso, now = new Date()) {
  const t = parseTime(iso)
  if (!t || t < now) return null
  if (mytDay(t) === mytDay(now)) return { variant: 'red', label: 'Due today' }
  if (t - now <= 48 * 3600000) return { variant: 'orange', label: 'Due soon' }
  return null
}

// When the snapshot was taken; null = never (the student hasn't signed in with SPeCTRUM yet)
export function refreshedLabel(iso, now = new Date()) {
  if (!iso) return 'Not synced yet. Sign in again to load SPeCTRUM items.'
  const label = timeLabel(iso, now)
  return label ? `Updated ${label === 'Just now' ? 'just now' : label}` : ''
}

// Only web links leave the app (the snapshot builds them from the Moodle URL; anything else is ignored)
export function moodleLink(item) {
  const link = item?.link
  return typeof link === 'string' && /^https?:\/\/[^\s]+$/i.test(link) ? link : null
}

// ─── Needs your attention (FR-208) ───────────────────────────────────────────
// One card: the newest few unread urgent/important notifications (urgent first, as the server
// sends them) and how many more wait in the notification centre.

export const ATTENTION_PREVIEW = 3

export function attentionPreview(items, max = ATTENTION_PREVIEW) {
  const list = items ?? []
  return { shown: list.slice(0, max), more: Math.max(0, list.length - max), total: list.length }
}

// ─── Course cards (student Home) ─────────────────────────────────────────────
// One card per course, with every class of it (lecture, tutorials) as a line: type, time, room.

const DAY_ORDER = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }

export function slotLabel(cls) {
  const time = cls?.start_time && cls?.end_time ? `${cls.start_time}–${cls.end_time}` : null
  return [cls?.day_of_week || null, time].filter(Boolean).join(' ')
}

export function courseCards(classes) {
  const byCourse = new Map()
  for (const cls of classes ?? []) {
    const key = cls.courseId ?? cls.code
    if (!byCourse.has(key)) {
      byCourse.set(key, { courseId: cls.courseId ?? null, code: cls.code, name: cls.name, accentColor: cls.accentColor, slots: [] })
    }
    byCourse.get(key).slots.push({
      id: cls.id,
      type: cls.type,
      typeLabel: cls.type === 'LECTURE' ? 'Lecture' : (cls.label || 'Tutorial'),
      when: slotLabel(cls),
      venue: cls.venue || '',
    })
  }
  const cards = [...byCourse.values()]
  for (const card of cards) {
    card.slots.sort((a, b) =>
      (a.type === 'LECTURE' ? 0 : 1) - (b.type === 'LECTURE' ? 0 : 1)
      || a.typeLabel.localeCompare(b.typeLabel)
      || (DAY_ORDER[a.when.slice(0, 3)] ?? 9) - (DAY_ORDER[b.when.slice(0, 3)] ?? 9))
  }
  return cards.sort((a, b) => String(a.code).localeCompare(String(b.code)))
}

// ─── Live class tasks (student Home) ─────────────────────────────────────────
// The dashboard's `live_activity` list keyed by class session id

export function liveActivityBySession(list) {
  const out = {}
  for (const a of list ?? []) out[a.session_id] = a
  return out
}

// ─── Lecturer Home: quizzes, at risk, participation (S80) ────────────────────

const pctText = (v) => (v == null ? '—' : `${Number(v).toFixed(v % 1 === 0 ? 0 : 1)}%`)

// A running quiz: a live game being played, or a graded quiz open now with how many have submitted
export function runningQuizRow(q, now = new Date()) {
  const live = q.state === 'live'
  const closes = q.closes_at ? dueLabel(q.closes_at, now).replace(/^Due/, 'closes') : ''
  const sub = live ? `${q.course_code} · live game` : [q.course_code, `${q.submitted} of ${q.expected} submitted`, closes].filter(Boolean).join(' · ')
  return { id: q.quiz_id, title: q.title, live, badge: live ? 'Live' : 'Open', sub }
}

// A graded quiz closed in the last two weeks, with its class average (green from 50%)
export function recentQuizRow(q) {
  const color = q.average == null ? '#6B7280' : q.average >= 50 ? '#15803D' : '#B91C1C'
  return { id: q.quiz_id, title: q.title, sub: `${q.course_code} · closed · ${q.takers} took it`,
    figure: q.average == null ? 'Marking' : pctText(q.average), color }
}

// "3 students" and one row per course: "WIF3001 · 2 students", newest alert named
export function riskSummary(risk) {
  const plural = (n) => `${n} student${n === 1 ? '' : 's'}`
  const newest = {}
  for (const a of risk?.newest ?? []) newest[a.course_id] ??= a
  return {
    headline: plural(risk?.students ?? 0),
    courses: (risk?.courses ?? []).map(c => ({
      id: c.course_id, title: c.course_code, badge: plural(c.students),
      sub: newest[c.course_id] ? `Newest: ${newest[c.course_id].student_name} · ${newest[c.course_id].rule_label}` : 'Open the at-risk list',
    })),
  }
}

// "3 of 4 students took part" for the class whose interaction card this is, or null
export function participationLine(p, sessionId) {
  if (!p || p.session_id !== sessionId) return null
  return `${p.participants} of ${p.expected} student${p.expected === 1 ? '' : 's'} took part`
}
