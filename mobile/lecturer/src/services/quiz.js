// Quiz authoring helpers (Module 6): labels, the settings form and the question
// editor. Pure functions, so they're unit-tested (quiz.test.js). Limits mirror the server's
// (backend/app/models/quiz.py, schemas/quiz.py), which checks everything again.

import { dateLabel } from './attendance.js'

export const TIMER_LIMITS = { question: [5, 600], quiz: [60, 14400] }
export const MIN_OPTIONS = 2
export const MAX_OPTIONS = 6
export const TITLE_MAX = 200
export const PROMPT_MAX = 2000

export const PROMPT_EXAMPLE =
  'Game quiz, 10 MCQ and 2 short-answer on week 5 slides, 20 seconds per question'

export function originLabel(origin) {
  return origin === 'from_material' ? 'From material' : 'Extended'
}

const SOURCE_WORD = { page: 'page', slide: 'slide', section: 'section' }

// "Week 5.pptx · slide 3", or null when the question names no source
export function sourceLabel(q) {
  if (!q?.source_file) return null
  const where = q.source_type && q.source_page != null ? ` · ${SOURCE_WORD[q.source_type] ?? q.source_type} ${q.source_page}` : ''
  return `${q.source_file}${where}`
}

export function typeLabel(type) {
  return type === 'game' ? 'Live game' : 'Graded'
}

export function questionTypeLabel(type) {
  return type === 'mcq' ? 'Multiple choice' : 'Short answer'
}

const STATUS = {
  draft: { label: 'Draft', variant: 'gray' },
  published: { label: 'Published', variant: 'green' },
  closed: { label: 'Closed', variant: 'orange' },
}
export function statusBadge(status) {
  return STATUS[status] ?? STATUS.draft
}

// "2026-11-30T09:00:00" (Malaysia time, no zone) -> "2026-11-30 09:00"; '' for none
export function shownTime(iso) {
  return iso ? String(iso).slice(0, 16).replace('T', ' ') : ''
}

export function timerLabel(quiz) {
  const s = quiz.timer_seconds
  const amount = s % 60 === 0 && s >= 60 ? `${s / 60} min` : `${s} s`
  return quiz.timer_mode === 'question' ? `${amount} per question` : `${amount} for the whole quiz`
}

// One row of the quiz list
export function quizRow(q) {
  return {
    id: q.id,
    title: q.title,
    type: typeLabel(q.type),
    status: statusBadge(q.status),
    sub: `${q.question_count} question${q.question_count === 1 ? '' : 's'} · ${q.approved_count} approved`,
  }
}

// Publishing needs a draft with at least one approved question (only approved ones are published)
export function publishState(quiz) {
  if (quiz.status !== 'draft') return { canPublish: false, hint: null }
  const approved = quiz.questions.filter(q => q.approved).length
  if (!approved) return { canPublish: false, hint: 'Approve at least one question to publish.' }
  const left = quiz.questions.length - approved
  return {
    canPublish: true,
    hint: left ? `${approved} approved question${approved === 1 ? '' : 's'} will be published; ${left} not approved will be left out.`
      : `All ${approved} question${approved === 1 ? '' : 's'} will be published.`,
  }
}

// The question ids with one moved up (-1) or down (+1); unchanged at the ends
export function moveId(ids, id, delta) {
  const i = ids.indexOf(id)
  const j = i + delta
  if (i < 0 || j < 0 || j >= ids.length) return ids
  const out = [...ids]
  ;[out[i], out[j]] = [out[j], out[i]]
  return out
}

// ── settings ─────────────────────────────────────────────────────────────────

export function settingsForm(quiz) {
  return {
    title: quiz.title,
    type: quiz.type,
    timer_mode: quiz.timer_mode,
    timer_seconds: String(quiz.timer_seconds),
    opens_at: shownTime(quiz.opens_at),
    closes_at: shownTime(quiz.closes_at),
    shuffle: quiz.shuffle,
    release: quiz.release,
    release_marks: quiz.release_marks,
    release_answers: quiz.release_answers,
    speed_bonus: quiz.speed_bonus,
  }
}

const TIME_RE = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/

// "2026-11-30 09:00" -> "2026-11-30T09:00:00"; null for ''; undefined when it can't be read
export function parseTime(text) {
  const t = (text ?? '').trim()
  if (!t) return null
  const m = TIME_RE.exec(t)
  if (!m) return undefined
  const [, y, mo, d, h, mi] = m.map(Number)
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi))
  if (date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d || h > 23 || mi > 59) return undefined
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00`
}

// Accept the displayed format, ISO's T separator, YYYY/MM/DD, and Malaysia's DD/MM/YYYY.
export function normalizeTimeInput(text, whileTyping = false) {
  const raw = String(text ?? '')
  const value = raw.trim()
  if (!value) return ''
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{1,2})(?::\d{1,2})?$/.exec(value)
    ?? /^(\d{1,2})\/(\d{1,2})\/(\d{4})[ T](\d{1,2}):(\d{1,2})$/.exec(value)
  if (!match) return raw
  if (whileTyping && match[5].length < 2) return raw
  const parts = match[1].length === 4
    ? [match[1], match[2], match[3], match[4], match[5]]
    : [match[3], match[2], match[1], match[4], match[5]]
  const canonical = parts.map((part, i) => i === 0 ? part.padStart(4, '0') : part.padStart(2, '0'))
  const result = `${canonical[0]}-${canonical[1]}-${canonical[2]} ${canonical[3]}:${canonical[4]}`
  return parseTime(result) ? result : raw
}

const pad2 = (n) => String(n).padStart(2, '0')
// "YYYY-MM-DD HH:MM" <-> a Date on this device
export const dateToText = (d) =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
export function textToDate(text) {
  const iso = parseTime(text)
  return iso ? new Date(iso) : null
}

export const TIME_FORMAT = 'YYYY-MM-DD HH:MM'
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const FULL_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october',
  'november', 'december']
// "jan", "sept", "january" -> 1..12; 0 when it is no month
const monthNumber = (word) => (word.length < 3 ? 0 : FULL_MONTHS.findIndex((m, i) => m.startsWith(word) || word === `${MONTHS[i]}t`) + 1)

// The time at the end of what was typed: { rest, time: [hour, minute] | null }, or null for an impossible one
function splitTime(text) {
  const m = /(?:^|\s)(\d{1,2}):(\d{1,2})(?::\d{1,2})?\s*([ap]m)?$/.exec(text) ?? /(?:^|\s)(\d{1,2})(?:\.(\d{2}))?\s*([ap]m)$/.exec(text)
  if (!m) return { rest: text, time: null }
  let hour = Number(m[1])
  const minute = Number(m[2] ?? 0)
  if (m[3]) {
    if (hour < 1 || hour > 12) return null
    hour = (hour % 12) + (m[3] === 'pm' ? 12 : 0)
  }
  return hour > 23 || minute > 59 ? null : { rest: text.slice(0, m.index), time: [hour, minute] }
}

// [year | null, month, day] of "1/4", "1-1-2027", "2027-01-01", "Jan 1", "1 January 2027"; day before month
function splitDate(text) {
  let m = /^(\d{4})[-/. ](\d{1,2})[-/. ](\d{1,2})$/.exec(text)
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])]
  m = /^(\d{1,2})[-/. ](\d{1,2})(?:[-/. ](\d{4}|\d{2}))?$/.exec(text)
  if (m) {
    const year = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : null
    const [a, b] = [Number(m[1]), Number(m[2])]
    return b > 12 && a <= 12 ? [year, a, b] : [year, b, a]      // "1/31" can only be 31 January
  }
  m = /^(\d{1,2})(?:st|nd|rd|th)?[-/. ]*([a-z]+)[-/. ]*(\d{4})?$/.exec(text)
  if (m) return [m[3] ? Number(m[3]) : null, monthNumber(m[2]), Number(m[1])]
  m = /^([a-z]+)[-/. ]*(\d{1,2})(?:st|nd|rd|th)?(?:[-/. ]+(\d{4}))?$/.exec(text)
  if (m) return [m[3] ? Number(m[3]) : null, monthNumber(m[1]), Number(m[2])]
  return null
}

// What a lecturer typed as a date and time -> "YYYY-MM-DD HH:MM"; '' for nothing, null when it can't be read.
// Without a year it is the next such day. Without a time it is the start of the day, or its end (`end`) for
// a closing time.
export function readDateTime(text, { end = false, now = new Date() } = {}) {
  const typed = String(text ?? '').toLowerCase().replace(/(\d)t(\d)/, '$1 $2').replace(/,/g, ' ').replace(/\bat\b/, ' ')
    .replace(/\s+/g, ' ').trim()
  if (!typed) return ''
  const split = splitTime(typed)
  if (!split) return null
  const rest = split.rest.trim().replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.? /, '')
  const [hour, minute] = split.time ?? (end ? [23, 59] : [0, 0])
  let ymd
  if (rest === 'today' || rest === 'tomorrow') {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (rest === 'tomorrow' ? 1 : 0))
    ymd = [d.getFullYear(), d.getMonth() + 1, d.getDate()]
  } else ymd = splitDate(rest)
  if (!ymd || !ymd[1]) return null
  const [, month, day] = ymd
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const year = ymd[0] ?? now.getFullYear() + (new Date(now.getFullYear(), month - 1, day) < today ? 1 : 0)
  const out = `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)} ${pad2(hour)}:${pad2(minute)}`
  return parseTime(out) ? out : null
}

// The PATCH body with only what changed, or { error }. A game always times each question. Publishing
// (`publishing`) also needs a closing time.
export function settingsPatch(form, quiz, publishing = false) {
  const title = form.title.trim()
  if (!title) return { error: 'Give the quiz a title.' }
  if (title.length > TITLE_MAX) return { error: `The title can have at most ${TITLE_MAX} characters.` }
  const timerMode = form.type === 'game' ? 'question' : form.timer_mode
  const seconds = Number(form.timer_seconds)
  const [lo, hi] = TIMER_LIMITS[timerMode]
  if (!/^\d+$/.test(String(form.timer_seconds).trim()) || seconds < lo || seconds > hi) {
    return { error: `The timer must be ${lo} to ${hi} seconds ${timerMode === 'question' ? 'per question' : 'for the whole quiz'}.` }
  }
  const [openText, closeText] = [readDateTime(form.opens_at), readDateTime(form.closes_at, { end: true })]
  const unread = openText == null ? 'opening' : closeText == null ? 'closing' : null
  if (unread) return { error: `Can't read the ${unread} time. Write it as ${TIME_FORMAT}, e.g. 2027-01-31 09:00.` }
  if (publishing && !closeText) return { error: 'Set a closing time before publishing.', field: 'closes_at' }
  const [opens, closes] = [parseTime(openText), parseTime(closeText)]
  if (opens && closes && closes <= opens) return { error: 'The closing time must be after the opening time.' }
  if (closes && new Date(closes) <= new Date()) {
    return { error: opens ? 'The closing time must be after now and the opening time.' : 'The closing time must be in the future.' }
  }

  const next = {
    title, type: form.type, timer_mode: timerMode, timer_seconds: seconds, opens_at: opens, closes_at: closes,
    shuffle: form.shuffle, release: form.release, release_marks: form.release_marks,
    release_answers: form.release_answers, speed_bonus: form.speed_bonus,
  }
  const was = { ...quiz, opens_at: parseTime(shownTime(quiz.opens_at)), closes_at: parseTime(shownTime(quiz.closes_at)) }
  const body = Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== was[k]))
  return { body }
}

// ── one question ─────────────────────────────────────────────────────────────

export function emptyQuestion(type = 'mcq') {
  return { type, text: '', options: ['', '', '', ''], answer: 0, suggested_answer: '', topic: '', explanation: '' }
}

export function questionForm(q) {
  return {
    type: q.type,
    text: q.text,
    options: q.type === 'mcq' ? [...q.options] : ['', '', '', ''],
    answer: q.type === 'mcq' ? q.answer : 0,
    suggested_answer: q.suggested_answer ?? '',
    topic: q.topic ?? '',
    explanation: q.explanation ?? '',
  }
}

// The PUT/POST body for the question, or { error }. An edited question keeps its origin and source;
// a new one is the lecturer's own ("extended", no source).
export function questionBody(form, original = null) {
  const text = form.text.trim()
  if (!text) return { error: 'Write the question.' }
  const body = {
    type: form.type,
    text,
    topic: form.topic.trim() || null,
    explanation: form.explanation.trim() || null,
    origin: original?.origin ?? 'extended',
    source_file: original?.source_file ?? null,
    source_type: original?.source_type ?? null,
    source_page: original?.source_page ?? null,
  }
  if (form.type === 'mcq') {
    const filled = form.options.map((o, i) => ({ text: o.trim(), i })).filter(o => o.text)
    if (filled.length < MIN_OPTIONS || filled.length > MAX_OPTIONS) {
      return { error: `Give ${MIN_OPTIONS} to ${MAX_OPTIONS} options.` }
    }
    if (new Set(filled.map(o => o.text.toLowerCase())).size !== filled.length) return { error: 'The options must be different.' }
    const answer = filled.findIndex(o => o.i === form.answer)
    if (answer < 0) return { error: 'Mark the correct option.' }
    body.options = filled.map(o => o.text)
    body.answer = answer
  } else {
    const suggested = form.suggested_answer.trim()
    if (!suggested) return { error: 'Write a suggested answer.' }
    body.suggested_answer = suggested
  }
  return { body }
}

// Where a quiz stands for the lecturer's list: a draft; published but not open yet (scheduled); open;
// or closed (closed by hand, or its close time has passed). Times are Malaysia time without a zone.
export function quizPhase(q, now = new Date()) {
  if (q.status === 'draft') return 'draft'
  if (q.status === 'closed') return 'closed'
  if (q.closes_at && new Date(q.closes_at) <= now) return 'closed'
  if (q.opens_at && new Date(q.opens_at) > now) return 'scheduled'
  return 'open'
}

const PHASE = {
  draft: { label: 'Draft', dot: 'orange' },
  scheduled: { label: 'Scheduled', dot: 'blue' },
  open: { label: 'Open', dot: 'green' },
  closed: { label: 'Closed', dot: 'gray' },
}
export const phaseBadge = (phase) => PHASE[phase] ?? PHASE.draft

// The pills inside a course card (drafts show under All and in the Drafts list)
export const QUIZ_FILTERS = ['all', 'open', 'closed', 'scheduled']

// The two kinds on a course's quiz page, chosen before the pills
export const QUIZ_TYPES = [{ key: 'graded', label: 'Graded quizzes' }, { key: 'game', label: 'Live games' }]
export const ofType = (quizzes, type) => (quizzes ?? []).filter(q => (q.type === 'game' ? 'game' : 'graded') === type)
// The kind shown first: graded, unless the course only has games
export const firstType = (quizzes) => (!ofType(quizzes, 'graded').length && ofType(quizzes, 'game').length ? 'game' : 'graded')

export function filterQuizzes(quizzes, filter, now = new Date()) {
  return filter === 'all' ? quizzes : quizzes.filter(q => quizPhase(q, now) === filter)
}

const PHASE_ORDER = { open: 0, scheduled: 1, closed: 2, draft: 3 }
const ms = (iso) => (iso ? new Date(iso).getTime() : null)

// The list in time order: open quizzes first (the next to close on top), then scheduled ones (the next
// to open on top), then closed ones (the latest on top).
export function sortQuizzes(quizzes, now = new Date()) {
  const key = (q) => {
    const phase = quizPhase(q, now)
    if (phase === 'open') return [PHASE_ORDER.open, ms(q.closes_at) ?? Infinity]
    if (phase === 'scheduled') return [PHASE_ORDER.scheduled, ms(q.opens_at)]
    return [PHASE_ORDER[phase], -(ms(q.closed_at ?? q.closes_at ?? q.created_at) ?? 0)]
  }
  return quizzes.map(q => ({ q, k: key(q) }))
    .sort((a, b) => a.k[0] - b.k[0] || (a.k[1] === b.k[1] ? b.q.id - a.q.id : a.k[1] - b.k[1]))
    .map(x => x.q)
}

// "Today, 11:00", "Tomorrow, 09:00" or "Wed 20 Jan 2027, 01:46"
export function dayTime(iso, now = new Date()) {
  const d = new Date(iso)
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate())
    - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000)
  const day = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday' : `${dateLabel(iso)} ${d.getFullYear()}`
  return `${day}, ${String(iso).slice(11, 16)}`
}

// The one date of a quiz card: when it opens, closes or closed, with the colour of its state (orange:
// closes within a day).
export function quizWhen(q, now = new Date()) {
  const phase = quizPhase(q, now)
  if (phase === 'scheduled') return { label: 'Opens', time: dayTime(q.opens_at, now), tone: 'blue' }
  if (phase === 'open') {
    if (!q.closes_at) return { label: 'No closing time', time: null, tone: 'green' }
    const soon = ms(q.closes_at) - now.getTime() <= 86400000
    return { label: 'Closes', time: dayTime(q.closes_at, now), tone: soon ? 'orange' : 'green' }
  }
  const at = q.closed_at ?? q.closes_at
  return phase === 'closed' && at ? { label: 'Closed', time: dayTime(at, now), tone: 'gray' } : null
}

// "12 questions · 15 min · WIA2005"
export function quizMeta(q, code) {
  const n = `${q.question_count} question${q.question_count === 1 ? '' : 's'}`
  const s = q.timer_seconds
  const t = q.type === 'game' ? `${s} s each · live game`
    : q.timer_mode === 'question' ? `${s} s per question` : `${Math.round(s / 60)} min`
  return [n, t, code].filter(Boolean).join(' · ')
}

// ── the Create quiz page's "Quiz details" ──────────────────────────────────────
// A graded quiz has one time limit for the whole quiz, in minutes; a live game times each question, in
// seconds. A graded quiz has no per-question timer.

export const NEW_DETAILS = {
  title: '', type: 'graded', timer_mode: 'quiz', amount: '15', opens_at: '', closes_at: '', shuffle: false,
  release: 'manual', release_marks: true, release_answers: true, speed_bonus: true,
}

export const perQuestion = (form) => form.type === 'game'

export function detailsForm(quiz) {
  if (!quiz) return { ...NEW_DETAILS }
  const { timer_seconds: _, ...rest } = settingsForm(quiz)
  if (quiz.type === 'game') return { ...rest, timer_mode: 'question', amount: String(quiz.timer_seconds) }
  // a graded quiz once set per question shows its whole time: seconds x questions, in minutes
  const total = quiz.timer_mode === 'question' ? quiz.timer_seconds * Math.max(1, quiz.question_count ?? 1) : quiz.timer_seconds
  return { ...rest, timer_mode: 'quiz', amount: String(Math.max(1, Math.round(total / 60))) }
}

// The settings after an AI change: what the AI changed is taken over, everything else typed stays
export function keepTyped(form, before, after) {
  const old = detailsForm(before), next = detailsForm(after)
  return Object.fromEntries(Object.entries(form).map(([k, v]) => [k, next[k] === old[k] ? v : next[k]]))
}

// The PATCH body for the quiz (only what changed), or { error }
export function detailsPatch(form, quiz, publishing = false) {
  const raw = String(form.amount).trim()
  const n = Number(raw)
  const game = perQuestion(form)
  const [lo, hi] = game ? TIMER_LIMITS.question : TIMER_LIMITS.quiz.map(x => x / 60)
  if (!/^\d+$/.test(raw) || n < lo || n > hi) {
    return { error: game ? `The time per question must be ${lo} to ${hi} seconds.` : `The time limit must be ${lo} to ${hi} minutes.` }
  }
  return settingsPatch({ ...form, timer_mode: game ? 'question' : 'quiz', timer_seconds: String(game ? n : n * 60) }, quiz, publishing)
}

// ── materials of the AI draft, by Moodle section ─────────────────────────────

export const OTHER_SECTION = 'Other materials'

// [{ name, materials }] in natural order ("Week 2" before "Week 10"); files outside any section come last
export function materialSections(materials) {
  const sections = new Map()
  for (const m of materials ?? []) {
    const name = m.section?.trim() || OTHER_SECTION
    if (!sections.has(name)) sections.set(name, { name, materials: [] })
    sections.get(name).materials.push(m)
  }
  const byName = (a, b) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' })
  return [...sections.values()]
    .map(s => ({ ...s, materials: [...s.materials].sort((a, b) => byName(a.title ?? '', b.title ?? '')) }))
    .sort((a, b) => (a.name === OTHER_SECTION) - (b.name === OTHER_SECTION) || byName(a.name, b.name))
}

// Tick `ids`, or untick them when they are all ticked already
export function toggleMaterials(chosen, ids) {
  return ids.every(id => chosen.includes(id)) ? chosen.filter(id => !ids.includes(id))
    : [...chosen, ...ids.filter(id => !chosen.includes(id))]
}

// The files the draft was made from that the course still has; none when it was made from all of them
export function usedMaterials(scope, materials) {
  const ids = new Set(scope?.material_ids ?? [])
  return (materials ?? []).filter(m => ids.has(m.id)).map(m => m.id)
}

// What the draft was made from, said above the files in the "Change the draft with AI" sheet
export function usedNote(scope, used) {
  const from = used.length ? 'The ticked files are the ones used before.'
    : scope?.sections?.length ? `Used before: ${scope.sections.join(', ')}.` : 'Used before: all materials.'
  return scope?.only_material ? `${from} Questions stay within the material unless you ask for extended ones.` : from
}

// The materials to send with a change: undefined when they are still the ones used before
export function materialsChange(chosen, used) {
  if (chosen == null) return undefined
  return chosen.length === used.length && chosen.every(id => used.includes(id)) ? undefined : chosen
}

// What the AI did to the draft's questions, e.g. "2 added, 1 changed"
export function changeSummary(before, after) {
  const content = ({ position, approved, ...rest }) => JSON.stringify(rest)
  const old = new Map(before.map(q => [q.id, content(q)]))
  const kept = after.filter(q => old.has(q.id))
  const counts = [
    [after.length - kept.length, 'added'],
    [kept.filter(q => old.get(q.id) !== content(q)).length, 'changed'],
    [before.length - kept.length, 'removed'],
  ]
  return counts.filter(([n]) => n).map(([n, what]) => `${n} ${what}`).join(', ') || 'Nothing changed'
}

// Publishing to the chosen courses: the quiz itself goes to its own course when that is chosen; every
// other chosen course gets a copy. With its own course left out, the draft is removed afterwards.
export function publishPlan(ownCourseId, targets) {
  if (!targets.length) return { error: 'Choose at least one class to publish to.' }
  return { own: targets.includes(ownCourseId), copies: targets.filter(id => id !== ownCourseId) }
}

// The Finish section's line under the class chips
export function finishHint(quiz, targets) {
  const approved = quiz ? quiz.questions.filter(q => q.approved).length : 0
  if (!approved) return 'Approve at least one question above before publishing.'
  const left = quiz.questions.length - approved
  const where = `the ${targets.length === 1 ? 'selected class' : `${targets.length} selected classes`}`
  return `${approved} approved question${approved === 1 ? '' : 's'} will be published to ${where}` +
    (left ? `; ${left} not approved will be left out.` : '.')
}
