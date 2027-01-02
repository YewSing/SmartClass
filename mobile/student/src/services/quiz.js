// Graded quizzes on the student app (FR-607, FR-608, FR-616). The server owns
// every rule: it times the attempt, refuses late answers and submits when time is up. The app only
// counts down from the server's `remaining_seconds` (phone clocks differ), saves answers one at a
// time (the server keeps the last save to arrive), and shows what the lecturer has released.

// ─── times ───────────────────────────────────────────────────────────────────
// Quiz times are naive Malaysia time ("2026-11-30T10:00:00"), so they're shown as written, never
// moved into the phone's own time zone.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function whenLabel(s) {
  const m = typeof s === 'string' && s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/)
  if (!m) return ''
  const month = MONTHS[Number(m[2]) - 1]
  if (!month) return ''
  return `${Number(m[3])} ${month}, ${m[4]}:${m[5]}`
}

// "1:05" / "12:00" / "1:02:03"
export function clockLabel(seconds) {
  const s = Math.max(0, Math.ceil(Number(seconds) || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

function durationLabel(seconds) {
  const s = Number(seconds) || 0
  if (s < 60) return `${s} s`
  if (s % 3600 === 0) return `${s / 3600} h`
  if (s % 60 === 0) return `${s / 60} min`
  return `${Math.floor(s / 60)} min ${s % 60} s`
}

// "20 min" (the whole quiz) / "30 s per question"
export function timerLabel(q) {
  const d = durationLabel(q.timer_seconds)
  return q.timer_mode === 'question' ? `${d} per question` : d
}

// A local deadline from the server's remaining seconds, and the seconds left at `now` (ms)
export const deadlineFrom = (remainingSeconds, now) => now + Math.max(0, Number(remainingSeconds) || 0) * 1000
export const secondsLeft = (deadline, now) => Math.max(0, (deadline - now) / 1000)

// Under a minute left: the clock turns red
export const isLowTime = (seconds) => seconds <= 60

// ─── cards (GET /student/me/quizzes) ─────────────────────────────────────────

export function cardBadge(c) {
  if (c.state === 'open' && c.attempt_status === 'in_progress') return { variant: 'orange', label: 'In progress' }
  switch (c.state) {
    case 'open': return { variant: 'green', label: 'Open' }
    case 'upcoming': return { variant: 'blue', label: 'Upcoming' }
    case 'attempted': return { variant: 'gray', label: 'Submitted' }
    default: return { variant: 'gray', label: c.attempt_status ? 'Submitted' : 'Missed' }
  }
}

// What tapping the card does: start, resume, see the result, the live game (open while it can be
// joined or runs, and once played to see the final podium), or nothing
export function cardAction(c) {
  if (c.type === 'game') return c.state === 'open' || c.state === 'attempted' ? 'game' : null
  if (c.type !== 'graded') return null
  if (c.attempt_status === 'submitted' || c.state === 'attempted') return 'result'
  if (c.state === 'open') return c.attempt_status === 'in_progress' ? 'resume' : 'start'
  return null
}

// The screen a quiz card opens: { screen, params }, or null when there is nothing to open yet (or any more)
export function quizScreen(card) {
  if (!card) return null
  const action = cardAction(card)
  if (action === 'start' || action === 'resume') return { screen: 'QuizAttempt', params: { quizId: card.id, card } }
  if (action === 'result') return { screen: 'QuizResult', params: { quizId: card.id } }
  if (action === 'game') return { screen: 'QuizGame', params: { quizId: card.id, card } }
  return null
}

const DAY_MS = 86400000
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MYT_MS = 8 * 3600000
// A Malaysia time as a number to compare with `now + MYT_MS`, whatever the phone's own zone
const mytMs = (s) => (s ? Date.parse(`${String(s).slice(0, 19)}Z`) : NaN)

// "Today, 11:00", "Tomorrow, 09:00" or "Wed 20 Jan 2027, 01:46"
export function dayTime(s, now = Date.now()) {
  const at = mytMs(s)
  if (Number.isNaN(at)) return ''
  const days = Math.floor(at / DAY_MS) - Math.floor((now + MYT_MS) / DAY_MS)
  const d = new Date(at)
  const day = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday'
    : `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
  return `${day}, ${String(s).slice(11, 16)}`
}

// The one date of a quiz card, with the colour of its state (orange: closes within a day)
export function cardWhen(c, now = Date.now()) {
  const line = (word, at, none, tone) => ({ text: at ? `${word} ${dayTime(at, now)}` : none, tone })
  switch (c.state) {
    case 'open': {
      const soon = mytMs(c.closes_at) - (now + MYT_MS) <= DAY_MS
      return line('Closes', c.closes_at, 'No closing time', soon ? 'orange' : 'green')
    }
    case 'upcoming': return line('Opens', c.opens_at, 'Opens soon', 'blue')
    case 'attempted': return line('Submitted', c.submitted_at, 'Submitted', 'gray')
    default: return line('Closed', c.closed_at ?? c.closes_at, 'Closed', 'gray')
  }
}

// A course's quizzes under the headings Open, Upcoming and Done. Open and upcoming ones come from the
// server with the next to close or open on top; done ones have the latest on top.
export function cardGroups(cards) {
  const at = (c) => mytMs(c.submitted_at ?? c.closed_at ?? c.closes_at ?? c.published_at) || 0
  return COURSE_FILTERS.slice(1).map(({ key, label }) => {
    const own = [...courseFilter(cards ?? [], key)]
    return { key, label, cards: key === 'done' ? own.sort((a, b) => at(b) - at(a)) : own }
  }).filter(g => g.cards.length)
}

export function cardMeta(c) {
  const n = `${c.question_count} question${c.question_count === 1 ? '' : 's'}`
  if (c.type === 'game') return `${c.course_code} · Live game · ${n}`
  return `${c.course_code} · ${n} · ${timerLabel(c)}`
}

// Home shows the quizzes the student can still do something with
export const activeCards = (cards) => (cards ?? []).filter(c => c.state === 'open' || c.state === 'upcoming')

// The Quizzes page: "Open now" first, the nearest closing time on top (no
// closing time last); then one group per course with all its quizzes (open, upcoming, done, closed)
export function openNow(cards) {
  const end = (c) => (c.closes_at ? new Date(c.closes_at).getTime() : Infinity)
  return (cards ?? []).filter(c => c.state === 'open').sort((a, b) => end(a) - end(b))
}

// A course's quiz page: All / Open / Upcoming / Done (submitted or closed)
export const COURSE_FILTERS = [
  { key: 'all', label: 'All' }, { key: 'open', label: 'Open' }, { key: 'upcoming', label: 'Upcoming' }, { key: 'done', label: 'Done' },
]
// The two kinds on a course's quiz page, chosen before the pills
export const QUIZ_TYPES = [{ key: 'graded', label: 'Graded quizzes' }, { key: 'game', label: 'Live games' }]
export const ofType = (cards, type) => (cards ?? []).filter(c => (c.type === 'game' ? 'game' : 'graded') === type)
// The kind shown first: graded, unless the course only has games
export const firstType = (cards) => (!ofType(cards, 'graded').length && ofType(cards, 'game').length ? 'game' : 'graded')

export function courseFilter(cards, key) {
  if (key === 'all') return cards
  if (key === 'done') return cards.filter(c => c.state === 'attempted' || c.state === 'closed')
  return cards.filter(c => c.state === key)
}

export function byCourse(cards) {
  const groups = new Map()
  for (const c of cards ?? []) {
    if (!groups.has(c.course_id)) groups.set(c.course_id, { id: c.course_id, code: c.course_code, name: c.course_name, cards: [] })
    groups.get(c.course_id).cards.push(c)
  }
  return [...groups.values()].sort((a, b) => a.code.localeCompare(b.code))
}

// ─── the attempt (AttemptOut) ────────────────────────────────────────────────

// The local answer per question id, from the server's saved answers
export function answersFrom(attempt) {
  const out = {}
  for (const q of attempt?.questions ?? []) {
    out[q.id] = q.type === 'mcq' ? (q.option_index ?? null) : (q.answer_text ?? '')
  }
  return out
}

// The request body for one answer: null / empty clears it
export function answerBody(type, value) {
  if (type === 'mcq') return { option_index: Number.isInteger(value) ? value : null }
  const text = typeof value === 'string' ? value.trim() : ''
  return { text: text || null }
}

export const isAnswered = (type, value) =>
  type === 'mcq' ? Number.isInteger(value) : (typeof value === 'string' && value.trim() !== '')

export function answeredCount(questions, answers) {
  return (questions ?? []).filter(q => isAnswered(q.type, answers[q.id])).length
}

// The clock to count down: the question's own with a per-question timer, else the attempt's
export function countdownSeconds(a) {
  if (!a || a.status !== 'in_progress') return 0
  if (a.timer_mode === 'question' && a.question_remaining_seconds != null) return a.question_remaining_seconds
  return a.remaining_seconds
}

export const isLastQuestion = (a) => a?.timer_mode === 'question' && a.current_number === a.question_count

// A save, next or submit answered 409 because time ran out (or the question's turn is over): the
// screen re-reads the attempt, which the server has moved on or submitted
export const isTimeUp = (e) => e?.status === 409

// "Saving…" / "Saved" / "Not saved" under the questions
export function saveLabel(s) {
  if (s.saving) return 'Saving…'
  if (s.error) return 'Not saved'          // the failed answer waits in the queue for a retry
  if (s.queued) return 'Saving…'
  return s.saved ? 'Saved' : ''
}

// One save at a time, in order: the server keeps the last save to arrive, so two in flight
// could leave the older one. A new value for a question waiting in the queue replaces it.
// `flush()` resolves once everything queued so far has been sent.
export function createAutosaver({ save, onState = () => {}, onTimeUp = () => {} }) {
  const queue = new Map()          // question id → body, in first-queued order
  let running = null
  let error = null
  let saved = false
  let stopped = false

  const state = () => ({ saving: running != null, queued: queue.size, error, saved })
  const emit = () => onState(state())

  async function run() {
    while (queue.size && !stopped) {
      const [qid, body] = queue.entries().next().value
      queue.delete(qid)
      try {
        await save(qid, body)
        error = null
        saved = true
      } catch (e) {
        if (isTimeUp(e)) { queue.clear(); error = null; emit(); onTimeUp(e); break }
        error = e.message || 'Not saved'
        if (!queue.has(qid)) queue.set(qid, body)   // keep it for the next try (a newer value wins)
        break
      }
      emit()
    }
    running = null
    emit()
  }

  function kick() {
    if (!running && !stopped) running = run()
    return running
  }

  return {
    put(qid, body) {
      if (stopped) return
      queue.set(qid, body)
      emit()
      if (!running) kick()
    },
    // Send what is waiting (also a failed save) and wait for it
    async flush() {
      while (!stopped && (running || queue.size)) {
        if (running) await running
        else { await kick() }
        if (error) return false
      }
      return !error
    },
    retry() { error = null; emit(); kick() },
    stop() { stopped = true; queue.clear() },
    state,
  }
}

// ─── the result (StudentResultOut) ───────────────────────────────────────────

const fmt = (n) => (Number.isInteger(n) ? String(n) : (Math.round(n * 100) / 100).toString())

export function marksLabel(m) {
  if (!m) return ''
  return `${fmt(m.score)} / ${m.max_score}`
}

export function percentLabel(m) {
  return m ? `${Math.round(m.percent)}%` : ''
}

// What the result page can show
export function resultView(r) {
  if (!r) return { kind: 'none' }
  if (r.status !== 'submitted') return { kind: 'in_progress' }
  if (!r.released_at || (!r.marks_released && !r.answers_released)) return { kind: 'waiting' }
  return { kind: 'released', marks: r.marks_released, answers: r.answers_released }
}

// "Week 5 slides · slide 12"
export function sourceLabel(s) {
  return `${s.title} · ${s.location_type} ${s.open_page}`
}

// One question's verdict once marks and answers are out; null when they aren't
export function questionVerdict(q) {
  if (q.pending) return { variant: 'yellow', label: 'Being marked' }
  if (q.correct == null && q.score == null) return null
  const answered = q.type === 'mcq' ? q.option_index != null : !!(q.answer_text && q.answer_text.trim())
  if (!answered) return { variant: 'red', label: 'Not answered' }
  if (q.correct) {
    return q.score != null && q.score < 1 ? { variant: 'green', label: `Correct · ${fmt(q.score)} mark` }
      : { variant: 'green', label: 'Correct' }
  }
  return q.score ? { variant: 'orange', label: `${fmt(q.score)} mark` } : { variant: 'red', label: 'Wrong' }
}

// "Why was I wrong?" (FR-823): once marks and answers are both out, under an answer that isn't right.
// `correct` is null until then.
export function canExplain(q) {
  return !q.pending && q.correct === false
}

// How one option is marked in the result: the student's pick and, when given, the right one
export function optionMark(q, index) {
  const mine = q.option_index === index
  const right = q.correct_option_index === index
  if (right) return mine ? 'mine-right' : 'right'
  if (mine) return q.correct_option_index != null ? 'mine-wrong' : 'mine'
  return 'none'
}
