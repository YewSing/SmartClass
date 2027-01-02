import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  liveCells, attemptState, attemptBadge, attemptScore, attemptQuestion,
  pct, num, marksLabel, summaryStats, markingNote, distributionBars, questionRows, mostMissed,
  releaseKey, releaseState, releaseBody, answerBadge, gradedByLabel, scoreLabel, scoreForm, scoreBody,
  answerFilters, FEEDBACK_MAX,
} from './quizResults.js'

const RESULTS = {
  release: 'manual', marks_released: false, answers_released: false, released_at: null, can_release: true,
  quiz_id: 9, title: 'E2E', status: 'closed', question_count: 3, enrolled_count: 4, not_started_count: 1,
  in_progress_count: 0, submitted_count: 3, graded_count: 2, pending_answer_count: 1,
  average_score: 1.75, average_percent: 58.333, highest_score: 2.5, lowest_score: 1, distribution: [
    { from_percent: 0, to_percent: 10, count: 0 }, { from_percent: 30, to_percent: 40, count: 1 },
    { from_percent: 80, to_percent: 90, count: 2 },
  ],
  questions: [
    { id: 11, number: 1, type: 'mcq', text: 'Q1', topic: 'Design', correct_count: 3, incorrect_count: 0,
      unanswered_count: 0, pending_count: 0, correct_rate: 1, average_score: 1, option_counts: [3, 0] },
    { id: 12, number: 2, type: 'mcq', text: 'Q2', topic: null, correct_count: 1, incorrect_count: 1,
      unanswered_count: 1, pending_count: 0, correct_rate: 1 / 3, average_score: 1 / 3, option_counts: [1, 1] },
    { id: 13, number: 3, type: 'short', text: 'Q3', topic: 'Levels', correct_count: 1, incorrect_count: 0,
      unanswered_count: 0, pending_count: 1, correct_rate: 0.5, average_score: 0.75, option_counts: null },
  ],
  most_missed: [12, 13],
  submissions: [],
}

test('numbers and marks', () => {
  assert.equal(pct(1 / 3), '33%')
  assert.equal(pct(null), '–')
  assert.equal(num(1.755), '1.76')
  assert.equal(num(2), '2')
  assert.equal(marksLabel(null), 'In progress')
  assert.equal(marksLabel({ score: 2.5, max_score: 3, percent: 83.33, pending_count: 0 }), '2.5 / 3 · 83%')
  assert.equal(marksLabel({ score: 1, max_score: 3, percent: 33.3, pending_count: 1 }), '1 / 3 · 1 to mark')
})

test('summary and marking note', () => {
  assert.deepEqual(summaryStats(RESULTS).map(s => s.value), ['3 of 4', '58%', '2.5 / 3', '1 / 3'])
  assert.equal(markingNote(RESULTS), '1 short answer still being marked')
  assert.equal(markingNote({ ...RESULTS, pending_answer_count: 2 }), '2 short answers still being marked')
  const empty = { ...RESULTS, submitted_count: 0, graded_count: 0, not_started_count: 0, pending_answer_count: 0,
    average_percent: null, highest_score: null, lowest_score: null }
  assert.deepEqual(summaryStats(empty).map(s => s.value), ['0 of 4', '–', '–', '–'])
  assert.equal(markingNote(empty), null)
})

test('distribution bars are scaled to the tallest band', () => {
  const bars = distributionBars(RESULTS.distribution)
  assert.deepEqual(bars.map(b => [b.label, b.count, b.share]), [['0–10%', 0, 0], ['30–40%', 1, 0.5], ['80–90%', 2, 1]])
  assert.deepEqual(distributionBars([{ from_percent: 0, to_percent: 10, count: 0 }]).map(b => b.share), [0])
})

test('question rows and the most missed in the server order', () => {
  const rows = questionRows(RESULTS)
  assert.deepEqual(rows.map(r => [r.number, r.rate, r.missed]), [[1, '100%', false], [2, '33%', true], [3, '50%', true]])
  assert.equal(rows[2].counts, '1 right · 0 wrong · 0 blank · 1 to mark')
  assert.equal(rows[0].type, 'Multiple choice')
  assert.deepEqual(mostMissed(RESULTS).map(r => r.id), [12, 13])
  assert.deepEqual(mostMissed({ ...RESULTS, most_missed: [99] }), [])
})

test('release: what is out, what the card says, the body', () => {
  assert.equal(releaseKey(RESULTS), 'none')
  // chosen parts count only while released_at is set
  assert.equal(releaseKey({ ...RESULTS, marks_released: true }), 'none')
  const both = { ...RESULTS, released_at: '2026-11-30T10:00:00', marks_released: true, answers_released: true }
  assert.equal(releaseKey(both), 'both')
  assert.equal(releaseKey({ ...both, answers_released: false }), 'marks')
  assert.equal(releaseKey({ ...both, marks_released: false }), 'answers')

  assert.deepEqual(releaseState(RESULTS), { now: 'none', canChange: true, text: 'Students see nothing of their result yet.' })
  assert.equal(releaseState(both).text, 'Students now see their marks and answers.')
  const open = { ...RESULTS, can_release: false }
  assert.equal(releaseState(open).canChange, false)
  assert.match(releaseState(open).text, /Close it to release results/)
  assert.match(releaseState({ ...open, release: 'on_close' }).text, /by themselves when the quiz closes/)

  assert.equal(releaseBody('none', RESULTS), null)                     // nothing changes
  assert.deepEqual(releaseBody('marks', RESULTS), { marks: true, answers: false })
  assert.deepEqual(releaseBody('none', both), { marks: false, answers: false })
  assert.equal(releaseBody('weird', RESULTS), null)
})

test('short answers: badges, who marked, score labels', () => {
  assert.deepEqual(answerBadge('flagged'), { label: 'Check this', variant: 'orange' })
  assert.deepEqual(answerBadge('pending'), { label: 'Being marked', variant: 'gray' })
  assert.equal(gradedByLabel({ state: 'pending' }), 'Not marked yet')
  assert.equal(gradedByLabel({ state: 'flagged', graded_by: 'ai', confidence: 0.4 }), 'Marked by the AI · 40% sure')
  assert.equal(gradedByLabel({ state: 'graded', graded_by: 'lecturer', confidence: 0.4 }), 'Changed by you')
  assert.equal(scoreLabel(0.5), '0.5 / 1')
  assert.equal(scoreLabel(null), '–')
  assert.deepEqual(answerFilters({ flagged_count: 2, pending_count: 1 }).map(f => f.label),
    ['To check (2)', 'Being marked (1)', 'All'])
})

test('re-score form: nearest step, required feedback, limits', () => {
  assert.deepEqual(scoreForm({ score: 0.6, feedback: null }), { score: 0.5, feedback: '' })
  assert.deepEqual(scoreForm({ score: null, feedback: 'Was' }), { score: null, feedback: 'Was' })
  assert.deepEqual(scoreBody({ score: null, feedback: 'x' }), { error: 'Choose a score.' })
  assert.deepEqual(scoreBody({ score: 0.3, feedback: 'x' }), { error: 'Choose a score.' })
  assert.deepEqual(scoreBody({ score: 0.75, feedback: '  ' }), { error: 'Write feedback for the student.' })
  assert.match(scoreBody({ score: 1, feedback: 'x'.repeat(FEEDBACK_MAX + 1) }).error, /at most 1000/)
  assert.deepEqual(scoreBody({ score: 0, feedback: ' Missing the key point ' }),
    { body: { score: 0, feedback: 'Missing the key point' } })
})

test('live results card, attempt states and one question of an attempt', () => {
  const cells = liveCells(RESULTS)
  assert.deepEqual(cells.map(c => [c.key, c.value]), [['submitted', '3 of 4'], ['highest', '2.5 / 3'], ['lowest', '1 / 3'],
    ['average', '58%']])
  assert.equal(cells[3].label, 'Avg score')
  const subs = [
    { status: 'submitted', marks: { score: 3, max_score: 3, percent: 100, pending_count: 0 } },
    { status: 'submitted', marks: { score: 1, max_score: 3, percent: 33, pending_count: 1 } },
    { status: 'in_progress', marks: null },
  ]
  assert.deepEqual(subs.map(attemptState), ['graded', 'marking', 'in_progress'])
  assert.equal(attemptBadge('marking').label, 'Being marked')
  assert.deepEqual(subs.map(attemptScore), ['100%', '1 / 3 so far', '--'])
  assert.deepEqual(attemptQuestion({ type: 'mcq', option_index: 2, score: 1, correct: true, pending: false }),
    { answered: true, verdict: { label: 'Correct', variant: 'green' }, score: '1 / 1' })
  assert.equal(attemptQuestion({ type: 'mcq', option_index: null, score: 0, correct: false, pending: false }).verdict.label, 'No answer')
  assert.equal(attemptQuestion({ type: 'short', answer_text: 'x', score: 0.5, correct: true, pending: false }).score, '0.5 / 1')
  assert.equal(attemptQuestion({ type: 'short', answer_text: 'x', score: null, pending: true }).verdict.label, 'Being marked')
  assert.deepEqual(attemptQuestion({ type: 'mcq', option_index: 1, score: null, pending: null }), { answered: true, verdict: null, score: null })
})
