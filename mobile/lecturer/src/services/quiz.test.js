import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  originLabel, sourceLabel, statusBadge, shownTime, timerLabel, quizRow, publishState, moveId,
  settingsForm, settingsPatch, parseTime, emptyQuestion, questionForm, questionBody,
} from './quiz.js'

const QUIZ = {
  id: 7, title: 'Boundary values quiz', type: 'graded', status: 'draft', timer_mode: 'quiz', timer_seconds: 600,
  opens_at: '2026-12-01T09:00:00', closes_at: null, shuffle: false, release: 'on_close', release_marks: true,
  release_answers: false, speed_bonus: true, question_count: 3, approved_count: 1,
  questions: [{ approved: true }, { approved: false }, { approved: false }],
}

test('labels: origin, source, status, times, timer', () => {
  assert.equal(originLabel('from_material'), 'From material')
  assert.equal(originLabel('extended'), 'Extended')
  assert.equal(sourceLabel({ source_file: 'Week 5.pptx', source_type: 'slide', source_page: 3 }), 'Week 5.pptx · slide 3')
  assert.equal(sourceLabel({ source_file: 'Notes.pdf', source_type: null, source_page: null }), 'Notes.pdf')
  assert.equal(sourceLabel({ source_file: null }), null)
  assert.deepEqual(statusBadge('published'), { label: 'Published', variant: 'green' })
  assert.deepEqual(statusBadge('weird'), { label: 'Draft', variant: 'gray' })
  assert.equal(shownTime('2026-12-01T09:00:00'), '2026-12-01 09:00')
  assert.equal(shownTime(null), '')
  assert.equal(timerLabel({ timer_mode: 'question', timer_seconds: 20 }), '20 s per question')
  assert.equal(timerLabel({ timer_mode: 'quiz', timer_seconds: 600 }), '10 min for the whole quiz')
  assert.deepEqual(quizRow({ ...QUIZ, question_count: 1 }).sub, '1 question · 1 approved')
})

test('publishing needs an approved question and says what is left out', () => {
  assert.deepEqual(publishState(QUIZ), {
    canPublish: true, hint: '1 approved question will be published; 2 not approved will be left out.' })
  assert.equal(publishState({ ...QUIZ, questions: [{ approved: false }] }).canPublish, false)
  assert.equal(publishState({ ...QUIZ, questions: [{ approved: true }, { approved: true }] }).hint,
    'All 2 questions will be published.')
  assert.deepEqual(publishState({ ...QUIZ, status: 'published' }), { canPublish: false, hint: null })
})

test('moving a question swaps it with its neighbour, never past the ends', () => {
  assert.deepEqual(moveId([1, 2, 3], 2, -1), [2, 1, 3])
  assert.deepEqual(moveId([1, 2, 3], 2, 1), [1, 3, 2])
  assert.deepEqual(moveId([1, 2, 3], 1, -1), [1, 2, 3])
  assert.deepEqual(moveId([1, 2, 3], 3, 1), [1, 2, 3])
  assert.deepEqual(moveId([1, 2, 3], 9, 1), [1, 2, 3])
})

test('times are read as YYYY-MM-DD HH:MM', () => {
  assert.equal(parseTime('2026-12-01 09:30'), '2026-12-01T09:30:00')
  assert.equal(parseTime(' '), null)
  assert.equal(parseTime('2026-02-30 09:00'), undefined)
  assert.equal(parseTime('2026-12-01 24:00'), undefined)
  assert.equal(parseTime('tomorrow'), undefined)
})

test('the settings form sends only what changed', () => {
  const form = settingsForm(QUIZ)
  assert.equal(form.opens_at, '2026-12-01 09:00')
  assert.deepEqual(settingsPatch(form, QUIZ), { body: {} })
  assert.deepEqual(settingsPatch({ ...form, title: '  New title ', shuffle: true }, QUIZ),
    { body: { title: 'New title', shuffle: true } })
  assert.deepEqual(settingsPatch({ ...form, opens_at: '' }, QUIZ), { body: { opens_at: null } })
  assert.deepEqual(settingsPatch({ ...form, closes_at: '2026-12-02 17:00' }, QUIZ),
    { body: { closes_at: '2026-12-02T17:00:00' } })
})

test('a game always times each question', () => {
  const r = settingsPatch({ ...settingsForm(QUIZ), type: 'game', timer_seconds: '20' }, QUIZ)
  assert.deepEqual(r, { body: { type: 'game', timer_mode: 'question', timer_seconds: 20 } })
})

test('the settings form refuses what the server would', () => {
  const form = settingsForm(QUIZ)
  assert.match(settingsPatch({ ...form, title: ' ' }, QUIZ).error, /title/)
  assert.match(settingsPatch({ ...form, timer_seconds: '30' }, QUIZ).error, /60 to 14400 seconds for the whole quiz/)
  assert.match(settingsPatch({ ...form, timer_mode: 'question', timer_seconds: '601' }, QUIZ).error, /5 to 600/)
  assert.match(settingsPatch({ ...form, timer_seconds: '2.5' }, QUIZ).error, /timer/)
  assert.match(settingsPatch({ ...form, opens_at: 'soon' }, QUIZ).error, /YYYY-MM-DD HH:MM/)
  assert.match(settingsPatch({ ...form, closes_at: '2026-12-01 08:00' }, QUIZ).error, /after the opening/)
})

test('a multiple-choice question: blank options dropped, answer follows its option', () => {
  const form = { ...emptyQuestion('mcq'), text: ' Which? ', options: ['a', '', 'c', 'd'], answer: 2, topic: ' T ' }
  assert.deepEqual(questionBody(form), { body: {
    type: 'mcq', text: 'Which?', topic: 'T', explanation: null, origin: 'extended', source_file: null,
    source_type: null, source_page: null, options: ['a', 'c', 'd'], answer: 1 } })
  assert.match(questionBody({ ...form, answer: 1 }).error, /Mark the correct option/)
  assert.match(questionBody({ ...form, options: ['a', '', '', ''], answer: 0 }).error, /2 to 6 options/)
  assert.match(questionBody({ ...form, options: ['a', 'A', '', ''], answer: 0 }).error, /different/)
  assert.match(questionBody({ ...form, text: '' }).error, /Write the question/)
})

test('an edited question keeps its origin and source; a short answer needs a suggested answer', () => {
  const original = {
    type: 'short', text: 'Explain', options: null, answer: null, suggested_answer: 'Because', topic: 'X',
    explanation: 'Why', origin: 'from_material', source_file: 'Notes.pdf', source_type: 'page', source_page: 2,
  }
  const form = questionForm(original)
  assert.deepEqual(questionBody({ ...form, text: 'Explain more' }, original), { body: {
    type: 'short', text: 'Explain more', topic: 'X', explanation: 'Why', origin: 'from_material',
    source_file: 'Notes.pdf', source_type: 'page', source_page: 2, suggested_answer: 'Because' } })
  assert.match(questionBody({ ...form, suggested_answer: ' ' }, original).error, /suggested answer/)
})
