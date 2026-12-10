// Quiz results and short-answer review (Module 6, plan-shino.md S53; FR-617–FR-619): labels, the
// score distribution, per-question rows, the release choice and the re-score form. Pure functions, so
// they're unit-tested (quizResults.test.js). The server (S45/S46) checks everything again.

export const FEEDBACK_MAX = 1000
export const SCORE_STEPS = [0, 0.25, 0.5, 0.75, 1]       // a share of the question's one mark

// 0.4 -> "40%"; '–' for none
export function pct(rate) {
  return rate == null ? '–' : `${Math.round(rate * 100)}%`
}

// 1.5 -> "1.5", 2 -> "2"
export function num(value) {
  if (value == null) return '–'
  return String(Math.round(value * 100) / 100)
}

// "2.5 / 3" for marks, with what is still pending
export function marksLabel(marks) {
  if (!marks) return 'In progress'
  const base = `${num(marks.score)} / ${marks.max_score}`
  return marks.pending_count ? `${base} · ${marks.pending_count} to mark` : `${base} · ${Math.round(marks.percent)}%`
}

// The summary numbers at the top of the page
export function summaryStats(r) {
  return [
    { key: 'submitted', label: 'Submitted', value: `${r.submitted_count} of ${r.enrolled_count}` },
    { key: 'average', label: 'Average', value: r.average_percent == null ? '–' : `${Math.round(r.average_percent)}%` },
    { key: 'highest', label: 'Highest', value: r.highest_score == null ? '–' : `${num(r.highest_score)} / ${r.question_count}` },
    { key: 'lowest', label: 'Lowest', value: r.lowest_score == null ? '–' : `${num(r.lowest_score)} / ${r.question_count}` },
  ]
}

// Students with a short answer the AI flagged for the lecturer to check
export function flaggedStudents(answers) {
  return new Set((answers ?? []).filter(a => a.state === 'flagged').map(a => a.student_id))
}

// The "Live results" card (Shino's shino-new layout, 2026-12-10): in progress, submitted, needs review, average
export function liveCells(r, needsReview) {
  const [submitted, average] = summaryStats(r)
  return [
    { key: 'in-progress', label: 'In progress', value: String(r.in_progress_count), tone: 'text' },
    { ...submitted, tone: 'green' },
    { key: 'needs-review', label: 'Needs review', value: String(needsReview), tone: 'orange' },
    { ...average, label: 'Avg score', tone: 'sub' },
  ]
}

// Where one student's attempt stands: answering, being marked by the AI, needs the lecturer, or graded
export function attemptState(sub, flagged) {
  if (sub.status === 'in_progress') return 'in_progress'
  if (flagged.has(sub.student_id)) return 'needs_review'
  if (sub.marks?.pending_count) return 'marking'
  return 'graded'
}

const ATTEMPT = {
  in_progress: { label: 'In progress', variant: 'blue' },
  marking: { label: 'Being marked', variant: 'gray' },
  needs_review: { label: 'Needs review', variant: 'orange' },
  graded: { label: 'Graded', variant: 'green' },
}
export const attemptBadge = (state) => ATTEMPT[state] ?? ATTEMPT.graded

export const ATTEMPT_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'graded', label: 'Graded' },
  { key: 'needs_review', label: 'Needs review' },
]

export function filterAttempts(subs, filter, flagged) {
  return filter === 'all' ? subs : subs.filter(sub => attemptState(sub, flagged) === filter)
}

// The score at the right of a row: "50%", "1.5 / 3 so far", or "--" while answering
export function attemptScore(sub) {
  if (!sub.marks) return '--'
  return sub.marks.pending_count ? `${num(sub.marks.score)} / ${sub.marks.max_score} so far` : `${Math.round(sub.marks.percent)}%`
}

// The line under the numbers: who hasn't finished, what is still to be marked
export function progressNote(r) {
  const parts = []
  if (r.in_progress_count) parts.push(`${r.in_progress_count} still answering`)
  if (r.not_started_count) parts.push(`${r.not_started_count} not started`)
  if (r.pending_answer_count) parts.push(`${r.pending_answer_count} short answer${r.pending_answer_count === 1 ? '' : 's'} still being marked`)
  if (r.submitted_count > r.graded_count) {
    const n = r.submitted_count - r.graded_count
    parts.push(`the averages leave out ${n} submission${n === 1 ? '' : 's'} not fully marked`)
  }
  return parts.length ? parts.join(' · ') : null
}

// Bands as bars: label "40–50%", share of the tallest band (0–1) for the bar's height
export function distributionBars(bands) {
  const top = Math.max(0, ...bands.map(b => b.count))
  return bands.map(b => ({
    key: b.from_percent,
    label: `${b.from_percent}–${b.to_percent}%`,
    count: b.count,
    share: top ? b.count / top : 0,
  }))
}

// One per-question row; `missed` when it is in the most-missed list
export function questionRows(r) {
  const missed = new Set(r.most_missed)
  return r.questions.map(q => ({
    id: q.id,
    number: q.number,
    text: q.text,
    topic: q.topic,
    type: q.type === 'mcq' ? 'Multiple choice' : 'Short answer',
    rate: pct(q.correct_rate),
    share: q.correct_rate ?? 0,
    counts: `${q.correct_count} right · ${q.incorrect_count} wrong · ${q.unanswered_count} blank`
      + (q.pending_count ? ` · ${q.pending_count} to mark` : ''),
    missed: missed.has(q.id),
  }))
}

// The most-missed questions in the server's order (lowest correct rate first)
export function mostMissed(r) {
  const byId = new Map(questionRows(r).map(q => [q.id, q]))
  return r.most_missed.map(id => byId.get(id)).filter(Boolean)
}

// ── release (FR-618) ──────────────────────────────────────────────────────────

export const RELEASE_CHOICES = [
  { key: 'none', label: 'Nothing', marks: false, answers: false },
  { key: 'marks', label: 'Marks', marks: true, answers: false },
  { key: 'answers', label: 'Answers', marks: false, answers: true },
  { key: 'both', label: 'Marks and answers', marks: true, answers: true },
]

// What students see now, as one of RELEASE_CHOICES' keys
export function releaseKey(r) {
  if (!r.released_at) return 'none'
  if (r.marks_released && r.answers_released) return 'both'
  if (r.marks_released) return 'marks'
  if (r.answers_released) return 'answers'
  return 'none'
}

// What the release card says, and whether the choice can be saved
export function releaseState(r) {
  const now = releaseKey(r)
  const shown = RELEASE_CHOICES.find(c => c.key === now).label.toLowerCase()
  if (!r.can_release) {
    return {
      now, canChange: false,
      text: r.release === 'on_close'
        ? 'Results come out by themselves when the quiz closes. Close it to release them now.'
        : 'Students can still take this quiz. Close it to release results.',
    }
  }
  return {
    now, canChange: true,
    text: now === 'none' ? 'Students see nothing of their result yet.' : `Students now see their ${shown}.`,
  }
}

// The body for PUT /release, or null when nothing would change
export function releaseBody(choiceKey, r) {
  if (choiceKey === releaseKey(r)) return null
  const c = RELEASE_CHOICES.find(x => x.key === choiceKey)
  return c ? { marks: c.marks, answers: c.answers } : null
}

// ── short answers (FR-617) ────────────────────────────────────────────────────

const STATE = {
  flagged: { label: 'Check this', variant: 'orange' },
  pending: { label: 'Being marked', variant: 'gray' },
  graded: { label: 'Marked', variant: 'green' },
}
export function answerBadge(state) {
  return STATE[state] ?? STATE.graded
}

// "AI · 50% sure", "You" — who gave the score shown
export function gradedByLabel(a) {
  if (a.state === 'pending') return 'Not marked yet'
  if (a.graded_by === 'lecturer') return 'Changed by you'
  return a.confidence == null ? 'Marked by the AI' : `Marked by the AI · ${Math.round(a.confidence * 100)}% sure`
}

export function scoreLabel(score) {
  return score == null ? '–' : `${num(score)} / 1`
}

// The form when the sheet opens: the current score (or the nearest step) and feedback
export function scoreForm(a) {
  const near = a.score == null ? null : SCORE_STEPS.reduce((best, s) => (Math.abs(s - a.score) < Math.abs(best - a.score) ? s : best), 0)
  return { score: near, feedback: a.feedback ?? '' }
}

// The PUT body, or { error }
export function scoreBody(form) {
  if (form.score == null || !SCORE_STEPS.includes(form.score)) return { error: 'Choose a score.' }
  const feedback = (form.feedback ?? '').trim()
  if (!feedback) return { error: 'Write feedback for the student.' }
  if (feedback.length > FEEDBACK_MAX) return { error: `Feedback can have at most ${FEEDBACK_MAX} characters.` }
  return { body: { score: form.score, feedback } }
}

// Filter choices for the short-answer list, with the counts from the server
export function answerFilters(list) {
  return [
    { key: 'flagged', label: `To check (${list?.flagged_count ?? 0})` },
    { key: 'pending', label: `Being marked (${list?.pending_count ?? 0})` },
    { key: 'all', label: 'All' },
  ]
}
