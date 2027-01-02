import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  openNow, byCourse, courseFilter, ofType, firstType,
  whenLabel, clockLabel, timerLabel, deadlineFrom, secondsLeft, isLowTime,
  cardBadge, cardAction, cardWhen, cardGroups, dayTime, cardMeta, activeCards,
  answersFrom, answerBody, isAnswered, answeredCount, countdownSeconds, isLastQuestion, isTimeUp, saveLabel,
  createAutosaver, marksLabel, percentLabel, resultView, questionVerdict, canExplain, optionMark, quizScreen, sourceLabel,
} from './quiz.js'

// ─── times ───────────────────────────────────────────────────────────────────

test('quiz times are shown as written (Malaysia time), never shifted to the phone zone', () => {
  assert.equal(whenLabel('2026-11-30T09:05:00'), '30 Nov, 09:05')
  assert.equal(whenLabel('2026-01-02 23:59:59.123'), '2 Jan, 23:59')
  for (const bad of [null, undefined, '', 'soon', '2026-13-01T10:00:00', 42]) assert.equal(whenLabel(bad), '')
})

test('the countdown clock rounds up and never goes below zero', () => {
  assert.equal(clockLabel(0), '0:00')
  assert.equal(clockLabel(0.2), '0:01')
  assert.equal(clockLabel(65), '1:05')
  assert.equal(clockLabel(3723), '1:02:03')
  assert.equal(clockLabel(-5), '0:00')
  assert.equal(clockLabel(null), '0:00')
  assert.equal(isLowTime(60), true)
  assert.equal(isLowTime(61), false)
})

test('the timer label names the time per question or for the whole quiz', () => {
  assert.equal(timerLabel({ timer_mode: 'quiz', timer_seconds: 1200 }), '20 min')
  assert.equal(timerLabel({ timer_mode: 'quiz', timer_seconds: 7200 }), '2 h')
  assert.equal(timerLabel({ timer_mode: 'quiz', timer_seconds: 90 }), '1 min 30 s')
  assert.equal(timerLabel({ timer_mode: 'question', timer_seconds: 30 }), '30 s per question')
})

test('the local deadline counts from the server remaining seconds, not the phone clock', () => {
  const now = 1_000_000
  const d = deadlineFrom(90.5, now)
  assert.equal(secondsLeft(d, now), 90.5)
  assert.equal(secondsLeft(d, now + 30_000), 60.5)
  assert.equal(secondsLeft(d, now + 200_000), 0)
  assert.equal(deadlineFrom(-3, now), now)
})

// ─── cards ───────────────────────────────────────────────────────────────────

const card = (over) => ({
  id: 1, type: 'graded', state: 'open', attempt_status: null, course_code: 'WIA1002', question_count: 3,
  timer_mode: 'quiz', timer_seconds: 600, opens_at: null, closes_at: '2026-12-01T17:00:00', submitted_at: null, ...over,
})

test('card badges and actions follow the state and the student own attempt', () => {
  assert.deepEqual(cardBadge(card()), { variant: 'green', label: 'Open' })
  assert.equal(cardAction(card()), 'start')
  assert.deepEqual(cardBadge(card({ attempt_status: 'in_progress' })), { variant: 'orange', label: 'In progress' })
  assert.equal(cardAction(card({ attempt_status: 'in_progress' })), 'resume')
  assert.deepEqual(cardBadge(card({ state: 'upcoming' })), { variant: 'blue', label: 'Upcoming' })
  assert.equal(cardAction(card({ state: 'upcoming' })), null)
  assert.deepEqual(cardBadge(card({ state: 'attempted', attempt_status: 'submitted' })), { variant: 'gray', label: 'Submitted' })
  assert.equal(cardAction(card({ state: 'attempted', attempt_status: 'submitted' })), 'result')
  // time ran out while away: attempted though the attempt still reads in progress until touched
  assert.equal(cardAction(card({ state: 'attempted', attempt_status: 'in_progress' })), 'result')
  assert.deepEqual(cardBadge(card({ state: 'closed' })), { variant: 'gray', label: 'Missed' })
  assert.equal(cardAction(card({ state: 'closed' })), null)
  // a game is played live in class: its card opens the game while open, and the podium once played
  assert.equal(cardAction(card({ type: 'game' })), 'game')
  assert.equal(cardAction(card({ type: 'game', state: 'attempted', attempt_status: 'submitted' })), 'game')
  assert.equal(cardAction(card({ type: 'game', state: 'upcoming' })), null)
  assert.equal(cardAction(card({ type: 'game', state: 'closed' })), null)
})

test('cards say when they close, open or were submitted', () => {
  const now = Date.parse('2026-11-29T12:00:00+08:00')
  const when = (over) => cardWhen(card(over), now)
  assert.deepEqual(when(), { text: 'Closes Tue 1 Dec 2026, 17:00', tone: 'green' })
  assert.deepEqual(when({ closes_at: '2026-11-29T18:00:00' }), { text: 'Closes Today, 18:00', tone: 'orange' })
  assert.deepEqual(when({ closes_at: null }), { text: 'No closing time', tone: 'green' })
  assert.deepEqual(when({ state: 'upcoming', opens_at: '2026-11-30T08:00:00' }), { text: 'Opens Tomorrow, 08:00', tone: 'blue' })
  assert.deepEqual(when({ state: 'attempted', submitted_at: '2026-11-28T10:11:00' }), { text: 'Submitted Yesterday, 10:11', tone: 'gray' })
  assert.deepEqual(when({ state: 'closed' }), { text: 'Closed Tue 1 Dec 2026, 17:00', tone: 'gray' })
  assert.equal(when({ state: 'closed', closed_at: '2026-11-20T09:00:00' }).text, 'Closed Fri 20 Nov 2026, 09:00', 'closed by hand')
  assert.equal(dayTime('2026-11-30T00:30:00', Date.parse('2026-11-29T16:10:00Z')), 'Today, 00:30', 'days are Malaysian days')
  assert.equal(dayTime(null, now), '')
  assert.equal(cardMeta(card()), 'WIA1002 · 3 questions · 10 min')
  assert.equal(cardMeta(card({ question_count: 1, type: 'game' })), 'WIA1002 · Live game · 1 question')
})

test('Home lists only the quizzes still to do', () => {
  const cards = [card({ id: 1 }), card({ id: 2, state: 'upcoming' }), card({ id: 3, state: 'attempted' }), card({ id: 4, state: 'closed' })]
  assert.deepEqual(activeCards(cards).map(c => c.id), [1, 2])
  assert.deepEqual(activeCards(null), [])
})

// ─── the attempt ─────────────────────────────────────────────────────────────

const attempt = (over) => ({
  quiz_id: 9, status: 'in_progress', timer_mode: 'quiz', timer_seconds: 600, remaining_seconds: 321.4,
  current_number: null, question_remaining_seconds: null, question_count: 3,
  questions: [
    { id: 11, number: 1, type: 'mcq', options: [{ index: 2, text: 'C' }, { index: 0, text: 'A' }], option_index: 0, answer_text: null },
    { id: 12, number: 2, type: 'short', options: null, option_index: null, answer_text: 'Unit testing' },
    { id: 13, number: 3, type: 'mcq', options: [{ index: 0, text: 'A' }], option_index: null, answer_text: null },
  ],
  ...over,
})

test('a resumed attempt fills in the saved answers', () => {
  assert.deepEqual(answersFrom(attempt()), { 11: 0, 12: 'Unit testing', 13: null })
  assert.deepEqual(answersFrom({ questions: [] }), {})
  assert.deepEqual(answersFrom(null), {})
})

test('answers are sent as the option own index or the text; empty clears', () => {
  assert.deepEqual(answerBody('mcq', 2), { option_index: 2 })
  assert.deepEqual(answerBody('mcq', 0), { option_index: 0 })
  assert.deepEqual(answerBody('mcq', null), { option_index: null })
  assert.deepEqual(answerBody('short', '  Unit testing '), { text: 'Unit testing' })
  assert.deepEqual(answerBody('short', '   '), { text: null })
  assert.equal(isAnswered('mcq', 0), true)
  assert.equal(isAnswered('short', ' '), false)
  assert.equal(answeredCount(attempt().questions, answersFrom(attempt())), 2)
})

test('the countdown is the question own time with a per-question timer', () => {
  assert.equal(countdownSeconds(attempt()), 321.4)
  assert.equal(countdownSeconds(attempt({ timer_mode: 'question', current_number: 2, question_remaining_seconds: 12 })), 12)
  assert.equal(countdownSeconds(attempt({ status: 'submitted', remaining_seconds: 0 })), 0)
  assert.equal(countdownSeconds(null), 0)
  assert.equal(isLastQuestion(attempt({ timer_mode: 'question', current_number: 3 })), true)
  assert.equal(isLastQuestion(attempt({ timer_mode: 'question', current_number: 2 })), false)
  assert.equal(isLastQuestion(attempt()), false)
  assert.equal(isTimeUp({ status: 409 }), true)
  assert.equal(isTimeUp({ status: 422 }), false)
})

test('the save line says saving, saved or not saved', () => {
  assert.equal(saveLabel({ saving: false, queued: 0, error: null, saved: false }), '')
  assert.equal(saveLabel({ saving: true, queued: 0, error: null, saved: false }), 'Saving…')
  assert.equal(saveLabel({ saving: false, queued: 1, error: null, saved: true }), 'Saving…')
  assert.equal(saveLabel({ saving: false, queued: 1, error: 'x', saved: true }), 'Not saved')
  assert.equal(saveLabel({ saving: false, queued: 0, error: 'x', saved: true }), 'Not saved')
  assert.equal(saveLabel({ saving: false, queued: 0, error: null, saved: true }), 'Saved')
})

// ─── autosave ────────────────────────────────────────────────────────────────

function deferred() {
  let resolve, reject
  const p = new Promise((res, rej) => { resolve = res; reject = rej })
  return { p, resolve, reject }
}

test('autosave sends one save at a time, in order, and a newer value replaces a queued one', async () => {
  const calls = []
  const gates = []
  let inFlight = 0
  let maxInFlight = 0
  const saver = createAutosaver({
    save: async (qid, body) => {
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight)
      calls.push([qid, body])
      const g = deferred(); gates.push(g)
      await g.p
      inFlight--
    },
  })
  saver.put(11, { option_index: 0 })
  saver.put(12, { text: 'a' })
  saver.put(12, { text: 'ab' })      // replaces 'a' while it waits
  saver.put(11, { option_index: 1 }) // 11 is in flight: queued again with the new value
  await Promise.resolve()
  assert.equal(calls.length, 1)
  const done = saver.flush()
  for (let i = 0; i < 3; i++) {
    while (gates.length <= i) await new Promise(r => setTimeout(r, 0))
    gates[i].resolve()
  }
  assert.equal(await done, true)
  assert.deepEqual(calls, [[11, { option_index: 0 }], [12, { text: 'ab' }], [11, { option_index: 1 }]])
  assert.equal(maxInFlight, 1)
  assert.equal(saveLabel(saver.state()), 'Saved')
})

test('a failed save is kept and sent again on retry or flush', async () => {
  let fail = true
  const sent = []
  const states = []
  const saver = createAutosaver({
    save: async (qid, body) => {
      if (fail) throw Object.assign(new Error('Network request failed'), { status: undefined })
      sent.push([qid, body])
    },
    onState: s => states.push(saveLabel(s)),
  })
  saver.put(12, { text: 'Unit testing' })
  assert.equal(await saver.flush(), false)
  assert.equal(saveLabel(saver.state()), 'Not saved')
  assert.equal(saver.state().queued, 1)                  // still waiting to be sent
  assert.equal(states.includes('Saving…'), true)
  fail = false
  assert.equal(await saver.flush(), true)
  assert.deepEqual(sent, [[12, { text: 'Unit testing' }]])
  assert.equal(saveLabel(saver.state()), 'Saved')
})

test('a 409 (time is up) drops the queue and tells the screen to re-read the attempt', async () => {
  const sent = []
  let timeUp = 0
  const saver = createAutosaver({
    save: async (qid) => { sent.push(qid); if (qid === 11) throw Object.assign(new Error('Time is up'), { status: 409 }) },
    onTimeUp: () => { timeUp++ },
  })
  saver.put(11, { option_index: 0 })
  saver.put(12, { text: 'x' })
  assert.equal(await saver.flush(), true)
  assert.deepEqual(sent, [11])
  assert.equal(timeUp, 1)
  assert.equal(saver.state().queued, 0)
})

test('a stopped autosaver sends nothing more', async () => {
  const sent = []
  const saver = createAutosaver({ save: async (qid) => { sent.push(qid) } })
  saver.stop()
  saver.put(11, { option_index: 0 })
  assert.equal(await saver.flush(), true)
  assert.deepEqual(sent, [])
})

// ─── the result ──────────────────────────────────────────────────────────────

const result = (over) => ({
  status: 'submitted', released_at: '2026-11-30T11:00:00', marks_released: true, answers_released: true,
  marks: { score: 2.5, max_score: 3, percent: 83.33, pending_count: 0 }, questions: [], ...over,
})

test('the result shows only what was released', () => {
  assert.deepEqual(resultView(result()), { kind: 'released', marks: true, answers: true })
  assert.deepEqual(resultView(result({ answers_released: false })), { kind: 'released', marks: true, answers: false })
  assert.deepEqual(resultView(result({ released_at: null })), { kind: 'waiting' })
  assert.deepEqual(resultView(result({ marks_released: false, answers_released: false })), { kind: 'waiting' })
  assert.deepEqual(resultView(result({ status: 'in_progress' })), { kind: 'in_progress' })
  assert.deepEqual(resultView(null), { kind: 'none' })
  assert.equal(marksLabel(result().marks), '2.5 / 3')
  assert.equal(marksLabel({ score: 2, max_score: 3 }), '2 / 3')
  assert.equal(percentLabel(result().marks), '83%')
  assert.equal(marksLabel(null), '')
})

test('each question says correct, wrong, part marks, not answered or being marked', () => {
  const mcq = { type: 'mcq', option_index: 1, correct_option_index: 1, score: 1, correct: true, pending: false }
  assert.deepEqual(questionVerdict(mcq), { variant: 'green', label: 'Correct' })
  assert.deepEqual(questionVerdict({ ...mcq, option_index: 0, score: 0, correct: false }), { variant: 'red', label: 'Wrong' })
  assert.deepEqual(questionVerdict({ ...mcq, option_index: null, score: 0, correct: false }), { variant: 'red', label: 'Not answered' })
  const short = { type: 'short', answer_text: 'Unit', score: 0.5, correct: true, pending: false }
  assert.deepEqual(questionVerdict(short), { variant: 'green', label: 'Correct · 0.5 mark' })
  assert.deepEqual(questionVerdict({ ...short, score: 0.25, correct: false }), { variant: 'orange', label: '0.25 mark' })
  assert.deepEqual(questionVerdict({ ...short, pending: true, score: null, correct: null }), { variant: 'yellow', label: 'Being marked' })
  // answers without marks: no verdict (each would give the other away)
  assert.equal(questionVerdict({ type: 'mcq', option_index: 1, correct_option_index: null, score: null, correct: null, pending: null }), null)
})

test('options mark the student pick and the right answer', () => {
  const q = { option_index: 0, correct_option_index: 2 }
  assert.equal(optionMark(q, 0), 'mine-wrong')
  assert.equal(optionMark(q, 2), 'right')
  assert.equal(optionMark(q, 1), 'none')
  assert.equal(optionMark({ option_index: 2, correct_option_index: 2 }, 2), 'mine-right')
  assert.equal(optionMark({ option_index: 2, correct_option_index: null }, 2), 'mine')
})

test('Quizzes page: open ones by nearest closing time, then grouped by course', () => {
  const cards = [
    { id: 1, course_id: 9, course_code: 'WIB', course_name: 'B', state: 'open', closes_at: '2026-12-12T09:00:00' },
    { id: 2, course_id: 8, course_code: 'WIA', course_name: 'A', state: 'open', closes_at: null },
    { id: 3, course_id: 8, course_code: 'WIA', course_name: 'A', state: 'open', closes_at: '2026-12-11T09:00:00' },
    { id: 4, course_id: 8, course_code: 'WIA', course_name: 'A', state: 'attempted', closes_at: '2026-12-10T09:00:00' },
    { id: 5, course_id: 9, course_code: 'WIB', course_name: 'B', state: 'upcoming', closes_at: null },
  ]
  assert.deepEqual(openNow(cards).map(c => c.id), [3, 1, 2])
  assert.deepEqual(byCourse(cards).map(g => [g.code, g.cards.map(c => c.id)]), [['WIA', [2, 3, 4]], ['WIB', [1, 5]]])
  assert.deepEqual(openNow(null), [])
  assert.deepEqual(courseFilter(cards, 'done').map(c => c.id), [4])
  assert.deepEqual(courseFilter(cards, 'upcoming').map(c => c.id), [5])
  assert.equal(courseFilter(cards, 'all').length, 5)
})

test("a course's quizzes are grouped, the latest done on top", () => {
  const cards = [
    { id: 1, state: 'open' }, { id: 2, state: 'upcoming' },
    { id: 3, state: 'closed', closes_at: '2027-01-20T09:00:00', closed_at: '2026-12-01T09:00:00' },
    { id: 4, state: 'attempted', submitted_at: '2026-12-05T09:00:00', closed_at: '2026-12-30T09:00:00' },
  ]
  assert.deepEqual(cardGroups(cards).map(g => [g.label, g.cards.map(c => c.id)]), [['Open', [1]], ['Upcoming', [2]], ['Done', [4, 3]]])
  assert.deepEqual(cardGroups([]), [])
})

test('what a quiz card (or its notification) opens follows the quiz state', () => {
  const graded = (extra) => ({ id: 7, type: 'graded', state: 'open', attempt_status: null, ...extra })
  assert.equal(quizScreen(graded()).screen, 'QuizAttempt')
  assert.equal(quizScreen(graded({ attempt_status: 'in_progress' })).screen, 'QuizAttempt')
  assert.deepEqual(quizScreen(graded({ attempt_status: 'submitted' })), { screen: 'QuizResult', params: { quizId: 7 } })
  assert.equal(quizScreen({ id: 8, type: 'game', state: 'open' }).screen, 'QuizGame')
  assert.equal(quizScreen(graded({ state: 'closed' })), null)
  assert.equal(quizScreen(undefined), null)
})

test('a question source names the file and the page or slide', () => {
  assert.equal(sourceLabel({ title: 'Week 5 slides', location_type: 'slide', open_page: 12 }), 'Week 5 slides · slide 12')
})

test('"Why was I wrong?" shows only under a released answer that is not right', () => {
  assert.equal(canExplain({ correct: false, pending: false }), true)
  assert.equal(canExplain({ correct: true, pending: false }), false)
  assert.equal(canExplain({ correct: null, pending: false }), false)     // marks or answers not out yet
  assert.equal(canExplain({ correct: false, pending: true }), false)     // still being marked
})

test('a course page shows graded quizzes or live games', () => {
  const list = [{ id: 1, type: 'game' }, { id: 2, type: 'graded' }]
  assert.deepEqual([ofType(list, 'graded').map(q => q.id), ofType(list, 'game').map(q => q.id)], [[2], [1]])
  assert.deepEqual([firstType(list), firstType([list[0]]), firstType([]), firstType(null)], ['graded', 'game', 'graded', 'graded'])
})
