// Time ranges for analytics, insights and history lists (like Moodle's Attendance report). No React here,
// so it runs under `npm test`. The same file is in both apps.
// A range is { kind: 'semester' } or { kind: 'week' | 'month' | 'custom', from, to } with YYYY-MM-DD dates.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = n => String(n).padStart(2, '0')
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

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

// "?from=…&to=…" for a range, "" for the whole semester
export function rangeSearch(range) {
  const p = rangeParams(range)
  return p.from ? `?from=${encodeURIComponent(p.from)}&to=${encodeURIComponent(p.to)}` : ''
}

// ─── From–To date filter of the attendance lists ("YYYY-MM-DD" or '') ─────────

// Either date may be left empty; null when fine
export function dateFilterError(from, to) {
  if ((from && !parseYmd(from)) || (to && !parseYmd(to))) return 'Enter dates as YYYY-MM-DD.'
  if (from && to && from > to) return 'The first date must not be after the second.'
  return null
}

// Whether a day is between the two dates, both included. Dates that make no sense filter nothing.
export const inDates = (date, from, to) =>
  !!dateFilterError(from, to) || ((!from || date >= from) && (!to || date <= to))

// "2026-12-07" → "07/12/2026"
export const shownDate = (date) => date.split('-').reverse().join('/')

// A calendar month, weeks starting on Monday: its label and its cells (null before the 1st)
export function monthGrid(year, month) {
  const blanks = (new Date(year, month - 1, 1).getDay() + 6) % 7
  const days = new Date(year, month, 0).getDate()
  return {
    label: `${FULL_MONTHS[month - 1]} ${year}`,
    cells: [...Array(blanks).fill(null),
      ...Array.from({ length: days }, (_, i) => `${year}-${pad(month)}-${pad(i + 1)}`)],
  }
}
