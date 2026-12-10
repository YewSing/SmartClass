// Lecturer learning analytics (Module 7, plan-shino.md S66): labels, chart bars, the at-risk list and the
// threshold form. No React here, so it runs under `npm test`. The API is in docs/interfaces.md
// ("Lecturer analytics views", "At-risk thresholds per course", "At-risk list and follow-up").

export const RULES = ['attendance_rate', 'consecutive_absences', 'declining_scores', 'participation_drop']

export const RULE_LABELS = {
  attendance_rate: 'Low attendance',
  consecutive_absences: 'Consecutive absences',
  declining_scores: 'Declining quiz scores',
  participation_drop: 'Participation drop',
}

export const ruleLabel = (rule) => RULE_LABELS[rule] ?? rule

export const RANGES = [
  { label: 'This semester', value: 'semester' },
  { label: 'This month', value: 'month' },
  { label: 'This week', value: 'week' },
]

const pad = n => String(n).padStart(2, '0')
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

// { from, to } for a range ending today; {} = the whole semester
export function dateParams(range, today = new Date()) {
  if (range === 'month') return { from: ymd(new Date(today.getFullYear(), today.getMonth(), 1)), to: ymd(today) }
  if (range === 'week') {
    const mon = new Date(today)
    mon.setDate(today.getDate() - ((today.getDay() + 6) % 7))
    return { from: ymd(mon), to: ymd(today) }
  }
  return {}
}

export function rangeQuery({ from, to } = {}) {
  const parts = [from && `from=${encodeURIComponent(from)}`, to && `to=${encodeURIComponent(to)}`].filter(Boolean)
  return parts.length ? `?${parts.join('&')}` : ''
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// "2026-10-05" or "2026-10-05T09:00:00" → "5 Oct" (dates are Malaysia time, read as written)
export function shortDate(value) {
  if (!value || typeof value !== 'string') return '—'
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return '—'
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}`
}

// 66.7 → "66.7%", 75 → "75%", null → "—"
export function pct(v) {
  if (v == null || Number.isNaN(Number(v))) return '—'
  const n = Math.round(Number(v) * 10) / 10
  return `${Number.isInteger(n) ? n : n.toFixed(1)}%`
}

// A 0-1 rate as a percentage
export const ratePct = (r) => (r == null ? '—' : pct(r * 100))

export function num(v, places = 1) {
  if (v == null) return '—'
  const n = Math.round(Number(v) * 10 ** places) / 10 ** places
  return String(n)
}

export const TREND_LABELS = { up: 'Improving', down: 'Declining', flat: 'Steady' }
export const trendLabel = (t) => TREND_LABELS[t] ?? '—'

// Bars of a chart: `value` per item, `height` 0-1 against `max` (or the largest value), `label` under it.
// Items without a value get height 0 and the "—" text.
export function bars(items, { value, label, max = null, format = v => String(v) }) {
  const values = items.map(value)
  const top = max ?? Math.max(0, ...values.filter(v => v != null))
  return items.map((it, i) => {
    const v = values[i]
    return {
      key: String(it.session_id ?? it.quiz_id ?? i),
      label: label(it),
      value: v,
      text: v == null ? '—' : format(v),
      height: v == null || !top ? 0 : Math.max(0, Math.min(1, v / top)),
    }
  })
}

export const attendanceBars = (trend = []) =>
  bars(trend, { value: s => s.rate, label: s => shortDate(s.date), max: 100, format: pct })

export const participationBars = (trend = []) =>
  bars(trend, { value: s => s.per_student, label: s => shortDate(s.date), format: v => num(v, 2) })

// The overview's figures
export function overviewStats(d) {
  if (!d) return []
  const graded = d.graded_quizzes ?? []
  const avgs = graded.map(q => q.average).filter(v => v != null)
  return [
    { key: 'students', label: 'Students', value: String(d.student_count) },
    { key: 'at-risk', label: 'At risk', value: String(d.at_risk_count) },
    { key: 'sessions', label: 'Sessions', value: String((d.attendance_trend ?? []).length) },
    { key: 'quiz-average', label: 'Quiz average',
      value: avgs.length ? pct(avgs.reduce((a, b) => a + b, 0) / avgs.length) : '—' },
  ]
}

// A student row of the class view: the figures, or "Not enough data" where the indicator has too little
export function studentCells(s) {
  return {
    attendance: s.attendance_enough_data ? pct(s.attendance_rate) : 'Not enough data',
    participation: s.participation_enough_data ? `${num(s.participation_per_session, 2)} / class` : 'Not enough data',
    graded: s.graded_enough_data ? pct(s.graded_average) : 'Not enough data',
    games: s.games_held ? `${s.games_played} / ${s.games_held}` : '—',
  }
}

// Students: at risk first, then by name
export function sortStudents(students = []) {
  return [...students].sort((a, b) =>
    (b.at_risk.length > 0) - (a.at_risk.length > 0) || a.name.localeCompare(b.name))
}

// ─── at-risk list and follow-up ──────────────────────────────────────────────

export const FOLLOW_UPS = [
  { value: 'acknowledged', label: 'Acknowledged', action: 'Acknowledge', variant: 'blue' },
  { value: 'followed_up', label: 'Followed up', action: 'Followed up', variant: 'green' },
  { value: 'dismissed', label: 'Dismissed', action: 'Dismiss', variant: 'gray' },
]
export const NOTE_MAX = 1000

export function followUpBadge(alert) {
  if (alert.state === 'cleared') return { label: 'Cleared', variant: 'gray' }
  const f = FOLLOW_UPS.find(x => x.value === alert.follow_up)
  return f ? { label: f.label, variant: f.variant } : { label: 'New', variant: 'red' }
}

// The follow-up request body, or an error to show
export function followUpBody(status, note) {
  if (!FOLLOW_UPS.some(f => f.value === status)) return { error: 'Choose what you did.' }
  const text = (note ?? '').trim()
  if (text.length > NOTE_MAX) return { error: `Keep the note under ${NOTE_MAX} characters.` }
  return { body: text ? { status, note: text } : { status } }
}

// The list after one alert was updated (the server answers with the alert)
export function replaceAlert(list, alert) {
  if (!list) return list
  return {
    ...list,
    students: list.students.map(s => (s.student_id !== alert.student_id ? s
      : { ...s, alerts: s.alerts.map(a => (a.id === alert.id ? alert : a)) })),
  }
}

// ─── thresholds (S63) ────────────────────────────────────────────────────────

// Each rule's thresholds: field, label, unit and limits as the server checks them
export const THRESHOLDS = [
  { rule: 'attendance_rate', field: 'min_attendance', label: 'Minimum attendance', unit: '%', min: 0, max: 100 },
  { rule: 'consecutive_absences', field: 'consecutive_absences', label: 'Absences in a row', unit: 'classes',
    min: 1, max: 50, integer: true },
  { rule: 'declining_scores', field: 'declining_quizzes', label: 'Falling quiz scores in a row', unit: 'quizzes',
    min: 2, max: 20, integer: true },
  { rule: 'participation_drop', field: 'participation_drop', label: 'Participation drop', unit: '%', min: 0,
    max: 99, percent: true },
  { rule: 'participation_drop', field: 'recent_sessions', label: 'Recent classes compared', unit: 'classes',
    min: 1, max: 20, integer: true },
]

const shown = (t, v) => (v == null ? '' : t.percent ? String(Math.round(v * 1000) / 10) : String(v))

// The form's starting values (text fields) from GET .../analytics/rules
export function rulesForm(settings) {
  const values = Object.fromEntries(THRESHOLDS.map(t => [t.field, shown(t, settings[t.field])]))
  return { values, enabled: { ...settings.enabled } }
}

export const defaultText = (t, settings) => `Default ${shown(t, settings.defaults?.[t.field])}${t.unit === '%' ? '%' : ''}`

// The PUT body with only what changed, or { error }. { body: null } when nothing changed.
export function rulesBody(form, settings) {
  const body = {}
  for (const t of THRESHOLDS) {
    const text = String(form.values[t.field] ?? '').trim()
    if (text === '') return { error: `${t.label}: enter a number.` }
    const n = Number(text)
    if (!Number.isFinite(n) || (t.integer && !Number.isInteger(n))) {
      return { error: `${t.label}: enter a ${t.integer ? 'whole ' : ''}number.` }
    }
    if (n < t.min || n > t.max) return { error: `${t.label}: between ${t.min} and ${t.max}.` }
    const value = t.percent ? Math.round(n * 10) / 1000 : n
    if (value !== settings[t.field]) body[t.field] = value
  }
  const enabled = {}
  for (const r of RULES) if (!!form.enabled[r] !== !!settings.enabled[r]) enabled[r] = !!form.enabled[r]
  if (Object.keys(enabled).length) body.enabled = enabled
  return { body: Object.keys(body).length ? body : null }
}

// What a student's at-risk rule says in the drill-down
export const hitText = (h) => `${ruleLabel(h.rule)}: ${h.detail}`
