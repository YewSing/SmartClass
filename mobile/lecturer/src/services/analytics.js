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

// ─── time range (S66 rework, like Moodle's Attendance report) ────────────────
// A range is { kind: 'semester' } or { kind: 'week' | 'month' | 'custom', from, to } with YYYY-MM-DD dates.

export const RANGE_KINDS = [
  { value: 'semester', label: 'Whole semester' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'custom', label: 'Custom' },
]

const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December']

// "2026-12-07" → a local Date, or null when it isn't a real date
export function parseYmd(text) {
  const m = typeof text === 'string' && text.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d : null
}

function weekOf(day) {
  const mon = new Date(day.getFullYear(), day.getMonth(), day.getDate() - ((day.getDay() + 6) % 7))
  const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6)
  return { kind: 'week', from: ymd(mon), to: ymd(sun) }
}

function monthOf(day) {
  return { kind: 'month', from: ymd(new Date(day.getFullYear(), day.getMonth(), 1)),
    to: ymd(new Date(day.getFullYear(), day.getMonth() + 1, 0)) }
}

// The range of a kind around `today`: the whole week (Mon–Sun) or month it is in; custom starts as this month
export function makeRange(kind, today = new Date()) {
  if (kind === 'week') return weekOf(today)
  if (kind === 'month') return monthOf(today)
  if (kind === 'custom') return { ...monthOf(today), kind: 'custom' }
  return { kind: 'semester' }
}

// One week or month earlier (dir -1) or later (dir 1); other kinds don't step
export function stepRange(range, dir) {
  const start = parseYmd(range?.from)
  if (!start) return range
  if (range.kind === 'week') return weekOf(new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7 * dir))
  if (range.kind === 'month') return monthOf(new Date(start.getFullYear(), start.getMonth() + dir, 1))
  return range
}

export const canStep = (range) => range?.kind === 'week' || range?.kind === 'month'

// True when the range already reaches today, so › would only show the future
export function isLatest(range, today = new Date()) {
  const end = parseYmd(range?.to)
  return !end || end >= new Date(today.getFullYear(), today.getMonth(), today.getDate())
}

// The custom range from the picker's two dates, or { error }
export function customRange(fromText, toText) {
  const from = parseYmd(fromText)
  const to = parseYmd(toText)
  if (!from || !to) return { error: 'Enter both dates as YYYY-MM-DD.' }
  if (from > to) return { error: 'The start date must not be after the end date.' }
  return { range: { kind: 'custom', from: ymd(from), to: ymd(to) } }
}

// The query params of a range: {} for the whole semester
export const rangeParams = (range) => (range?.from && range?.to ? { from: range.from, to: range.to } : {})

// "Whole semester", "1–7 Dec", "30 Nov – 6 Dec", "29 Dec 2026 – 4 Jan 2027", "December 2026"
export function rangeLabel(range) {
  const a = parseYmd(range?.from)
  const b = parseYmd(range?.to)
  if (!a || !b) return 'Whole semester'
  if (range.kind === 'month') return `${FULL_MONTHS[a.getMonth()]} ${a.getFullYear()}`
  const mon = d => MONTHS[d.getMonth()]
  if (a.getFullYear() !== b.getFullYear()) {
    return `${a.getDate()} ${mon(a)} ${a.getFullYear()} – ${b.getDate()} ${mon(b)} ${b.getFullYear()}`
  }
  if (a.getMonth() !== b.getMonth()) return `${a.getDate()} ${mon(a)} – ${b.getDate()} ${mon(b)}`
  if (a.getDate() === b.getDate()) return `${a.getDate()} ${mon(a)}`
  return `${a.getDate()}–${b.getDate()} ${mon(a)}`
}

// ─── sections and their CSV ──────────────────────────────────────────────────

export const SECTIONS = [
  { key: 'overview', label: 'Overview', csv: 'everything' },
  { key: 'attendance', label: 'Attendance', csv: 'attendance' },
  { key: 'participation', label: 'Participation', csv: 'participation' },
  { key: 'quizzes', label: 'Quizzes', csv: 'quizzes' },
  { key: 'students', label: 'Students', csv: 'students' },
  { key: 'risk', label: 'At risk', csv: 'at_risk' },
  { key: 'settings', label: 'Thresholds', csv: null },
]

export const csvSection = (key) => SECTIONS.find(s => s.key === key)?.csv ?? null

// The server's file name: analytics_<course>[_<section>][_<from>_<to>].csv
const safeCode = (code) => String(code ?? '').split('').filter(ch => /[A-Za-z0-9_-]/.test(ch)).join('') || 'course'
const spanPart = (params) =>
  params.from && params.to ? `_${params.from.replaceAll('-', '')}_${params.to.replaceAll('-', '')}` : ''

export function csvFilename(code, section, params = {}) {
  const part = section && section !== 'everything' ? `_${section}` : ''
  // the at-risk list is the current one whatever the range, so its name carries no dates
  const span = section !== 'at_risk' ? spanPart(params) : ''
  return `analytics_${safeCode(code)}${part}${span}.csv`
}

// ─── Export sheet: categories (Shino 2026-12-13) ─────────────────────────────
// The lecturer ticks categories: one downloads its CSV, two or more one Excel file with a sheet per category.
// Keys are the server's section names; the order is the workbook's sheet order.

export const EXPORT_CATEGORIES = [
  { key: 'students', label: 'Students summary', sub: 'One row per student, all indicators' },
  { key: 'attendance', label: 'Attendance', sub: 'Each class: present, late, excused, absent' },
  { key: 'participation', label: 'Participation', sub: 'Each class: questions, polls, reactions' },
  { key: 'quizzes', label: 'Quizzes', sub: 'Graded quizzes, live games, weakest topics first' },
  { key: 'at_risk', label: 'At risk', sub: 'The current list of open alerts' },
]
const CATEGORY_KEYS = EXPORT_CATEGORIES.map(c => c.key)

// Ticked when the sheet opens: the tab being viewed (Overview = All, Thresholds = none)
export function defaultCategories(tabKey) {
  if (tabKey === 'overview') return [...CATEGORY_KEYS]
  const csv = csvSection(tabKey)
  return csv && CATEGORY_KEYS.includes(csv) ? [csv] : []
}

const ordered = (keys) => CATEGORY_KEYS.filter(k => keys.includes(k))

export function toggleCategory(picked = [], key) {
  return ordered(picked.includes(key) ? picked.filter(k => k !== key) : [...picked, key])
}

export const allPicked = (picked = []) => CATEGORY_KEYS.every(k => picked.includes(k))

// "All" ticks every category, or clears them all when every one is already ticked
export const toggleAll = (picked = []) => (allPicked(picked) ? [] : [...CATEGORY_KEYS])

// The server's workbook name: analytics_<course>[_<categories>][_<from>_<to>].xlsx (no category part for all)
export function xlsxFilename(code, sections, params = {}) {
  const keys = ordered(sections)
  const part = keys.length === CATEGORY_KEYS.length ? '' : `_${keys.join('-')}`
  // an at-risk-only workbook is the current list whatever the range
  const span = keys.length === 1 && keys[0] === 'at_risk' ? '' : spanPart(params)
  return `analytics_${safeCode(code)}${part}${span}.xlsx`
}

// What the Download button does: null with nothing ticked, the CSV of one category, or the workbook of several
export function exportPlan(picked = [], code, params = {}) {
  const keys = ordered(picked)
  if (!keys.length) return null
  if (keys.length === 1) {
    const label = EXPORT_CATEGORIES.find(c => c.key === keys[0]).label
    return { kind: 'csv', section: keys[0], filename: csvFilename(code, keys[0], params), button: `Download ${label} CSV` }
  }
  return {
    kind: 'xlsx', sections: keys, filename: xlsxFilename(code, keys, params),
    button: keys.length === CATEGORY_KEYS.length ? 'Download all (Excel)' : `Download ${keys.length} categories (Excel)`,
  }
}

// ─── colours by threshold ────────────────────────────────────────────────────
// good (green) at or above the threshold plus the near band, near (orange) just above it, bad (red) below it

export const NEAR_POINTS = 10          // attendance: within 10 percentage points above the minimum is "near"
export const QUIZ_PASS = 50            // quiz averages and topic mastery: below 50% is weak (no S63 rule for it)

export function toneFor(value, threshold, near = NEAR_POINTS) {
  if (value == null || threshold == null) return 'none'
  if (value < threshold) return 'bad'
  if (value < threshold + near) return 'near'
  return 'good'
}

// ─── chart data ──────────────────────────────────────────────────────────────

// How much data a chart has: 'none', 'one' (shown as a figure with a sentence) or 'many' (a chart)
export function density(points = []) {
  const n = points.filter(p => p.value != null).length
  return n === 0 ? 'none' : n === 1 ? 'one' : 'many'
}

// Attendance rate per class against the course's minimum attendance (S63 `min_attendance`)
export function attendanceSeries(trend = [], minAttendance = null) {
  const points = attendanceBars(trend).map(p => ({ ...p, tone: toneFor(p.value, minAttendance) }))
  return { points, max: 100, threshold: minAttendance, thresholdText: minAttendance == null ? null : `Minimum ${pct(minAttendance)}` }
}

// Participation per expected student per class. The dashed line is the course's drop threshold: the class's
// average lowered by the S63 `participation_drop` share (e.g. 50% below average).
export function participationSeries(trend = [], drop = null) {
  const base = participationBars(trend)
  const vals = base.map(p => p.value).filter(v => v != null)
  const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null
  const threshold = avg == null || drop == null ? null : Math.round(avg * (1 - drop) * 100) / 100
  const points = base.map(p => ({ ...p, tone: toneFor(p.value, threshold, threshold == null ? 0 : threshold * 0.25) }))
  const top = Math.max(0, ...vals, threshold ?? 0)
  return { points, max: top || 1, threshold,
    thresholdText: threshold == null ? null : `${Math.round(drop * 100)}% below average (${num(threshold, 2)})` }
}

// The sentence shown instead of a chart with one class
export function oneClassText(kind, point) {
  if (kind === 'attendance') return `1 class so far: ${point.text} attended`
  return `1 class so far: ${point.text} contributions per student`
}

// Present / Late / Excused / Absent over all classes in the range
export function attendanceSplit(trend = []) {
  const sum = k => trend.reduce((a, s) => a + (s[k] ?? 0), 0)
  return [
    { key: 'present', label: 'Present', value: sum('present'), tone: 'good' },
    { key: 'late', label: 'Late', value: sum('late'), tone: 'near' },
    { key: 'excused', label: 'Excused', value: sum('excused'), tone: 'none' },
    { key: 'absent', label: 'Absent', value: sum('absent'), tone: 'bad' },
  ]
}

// The whole range's attendance rate: (present + late) / (all - excused), 1 decimal; null without classes
export function overallAttendance(trend = []) {
  const split = Object.fromEntries(attendanceSplit(trend).map(x => [x.key, x.value]))
  const counted = split.present + split.late + split.absent
  return counted ? Math.round(1000 * (split.present + split.late) / counted) / 10 : null
}

// Students on track / needing attention / at risk. At risk = an open alert (the At-risk tab); needs attention =
// a rule holds in this range or attendance is near or below the minimum; everyone else is on track.
export function standingSplit(students = [], openIds = [], minAttendance = null) {
  const open = new Set(openIds)
  let risk = 0
  let attention = 0
  for (const s of students) {
    if (open.has(s.student_id)) risk++
    else if (s.at_risk?.length || (s.attendance_enough_data && ['near', 'bad'].includes(toneFor(s.attendance_rate, minAttendance)))) attention++
  }
  return [
    { key: 'on_track', label: 'On track', value: students.length - risk - attention, tone: 'good' },
    { key: 'attention', label: 'Needs attention', value: attention, tone: 'near' },
    { key: 'at_risk', label: 'At risk', value: risk, tone: 'bad' },
  ]
}

// The students with the most absences (none with 0), most first
export function mostAbsent(students = [], n = 5) {
  return students.filter(s => s.absences > 0)
    .sort((a, b) => b.absences - a.absences || b.consecutive_absences - a.consecutive_absences || a.name.localeCompare(b.name))
    .slice(0, n)
}

// Graded quizzes: the average with its lowest–highest range, coloured against QUIZ_PASS
export function quizBars(graded = []) {
  return graded.map(q => ({
    key: String(q.quiz_id), label: q.title, sub: shortDate(q.date), value: q.average, low: q.lowest, high: q.highest,
    text: pct(q.average), tone: toneFor(q.average, QUIZ_PASS),
  }))
}

// Topic mastery of one quiz type, weakest first; topics without enough data last and grey
export function topicBars(topics = [], type = 'graded') {
  return topics.filter(t => t.quiz_type === type)
    .map(t => {
      const value = t.correct_rate == null ? null : Math.round(t.correct_rate * 1000) / 10
      return { key: `${type}-${t.topic}`, label: t.topic ?? 'No topic', value, text: ratePct(t.correct_rate),
        enough: t.enough_data, sub: `${t.answered_count} answers from ${t.students} students`,
        tone: t.enough_data ? toneFor(value, QUIZ_PASS) : 'none' }
    })
    .sort((a, b) => (b.enough - a.enough) || ((a.value ?? 101) - (b.value ?? 101)) || a.label.localeCompare(b.label))
}

// The KPI cards. `riskCount` is the At-risk tab's number (students with open alerts), so the two always agree.
export function kpis(d, riskCount, minAttendance = null) {
  if (!d) return []
  const base = Object.fromEntries(overviewStats(d).map(s => [s.key, s]))
  const att = overallAttendance(d.attendance_trend)
  const graded = (d.graded_quizzes ?? []).map(q => q.average).filter(v => v != null)
  const quizAvg = graded.length ? graded.reduce((a, b) => a + b, 0) / graded.length : null
  return [
    { ...base.students, tab: 'students' },
    { key: 'at-risk', label: 'At risk', value: riskCount == null ? '…' : String(riskCount),
      sub: 'students with open alerts', tone: riskCount ? 'bad' : riskCount === 0 ? 'good' : 'none', tab: 'risk' },
    { key: 'sessions', label: 'Classes', value: base.sessions.value, tab: 'attendance' },
    { key: 'attendance', label: 'Attendance', value: pct(att), tone: toneFor(att, minAttendance), tab: 'attendance' },
    { ...base['quiz-average'], tone: toneFor(quizAvg, QUIZ_PASS), tab: 'quizzes' },
  ]
}
