// Quiz authoring helpers (Module 6): labels, the settings form and the question
// editor. Pure functions, so they're unit-tested (quiz.test.js). Limits mirror the server's
// (backend/app/models/quiz.py, schemas/quiz.py), which checks everything again.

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

// The PATCH body with only what changed, or { error }. A game always times each question.
export function settingsPatch(form, quiz) {
  const title = form.title.trim()
  if (!title) return { error: 'Give the quiz a title.' }
  if (title.length > TITLE_MAX) return { error: `The title can have at most ${TITLE_MAX} characters.` }
  const timerMode = form.type === 'game' ? 'question' : form.timer_mode
  const seconds = Number(form.timer_seconds)
  const [lo, hi] = TIMER_LIMITS[timerMode]
  if (!/^\d+$/.test(String(form.timer_seconds).trim()) || seconds < lo || seconds > hi) {
    return { error: `The timer must be ${lo} to ${hi} seconds ${timerMode === 'question' ? 'per question' : 'for the whole quiz'}.` }
  }
  const opens = parseTime(form.opens_at)
  const closes = parseTime(form.closes_at)
  if (opens === undefined || closes === undefined) return { error: 'Write times as YYYY-MM-DD HH:MM, or leave them empty.' }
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

export function filterQuizzes(quizzes, filter, now = new Date()) {
  return filter === 'all' ? quizzes : quizzes.filter(q => quizPhase(q, now) === filter)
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

// The PATCH body for the quiz (only what changed), or { error }
export function detailsPatch(form, quiz) {
  const raw = String(form.amount).trim()
  const n = Number(raw)
  const game = perQuestion(form)
  const [lo, hi] = game ? TIMER_LIMITS.question : TIMER_LIMITS.quiz.map(x => x / 60)
  if (!/^\d+$/.test(raw) || n < lo || n > hi) {
    return { error: game ? `The time per question must be ${lo} to ${hi} seconds.` : `The time limit must be ${lo} to ${hi} minutes.` }
  }
  return settingsPatch({ ...form, timer_mode: game ? 'question' : 'quiz', timer_seconds: String(game ? n : n * 60) }, quiz)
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
