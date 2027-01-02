import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  originLabel, sourceLabel, statusBadge, shownTime, timerLabel, quizRow, publishState, moveId,
  settingsForm, settingsPatch, parseTime, emptyQuestion, questionForm, questionBody,
  quizPhase, phaseBadge, filterQuizzes, sortQuizzes, quizWhen, usedMaterials, usedNote, materialsChange, quizMeta, detailsForm, detailsPatch, publishPlan, finishHint, changeSummary,
  normalizeTimeInput, NEW_DETAILS, keepTyped, readDateTime, dateToText, textToDate, materialSections, toggleMaterials, ofType, firstType,
} from './quiz.js'

const QUIZ = {
  id: 7, title: 'Boundary values quiz', type: 'graded', status: 'draft', timer_mode: 'quiz', timer_seconds: 600,
  opens_at: '2030-12-01T09:00:00', closes_at: null, shuffle: false, release: 'on_close', release_marks: true,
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

test('typed dates normalize to the displayed local format', () => {
  assert.equal(normalizeTimeInput('2030-12-1T9:5'), '2030-12-01 09:05')
  assert.equal(normalizeTimeInput('31/12/2030 8:05'), '2030-12-31 08:05')
  assert.equal(normalizeTimeInput('2030/12/31 08:05:45'), '2030-12-31 08:05')
  assert.equal(normalizeTimeInput('31/12/2030 '), '31/12/2030 ')
  assert.equal(normalizeTimeInput('31/12/2030 08:0', true), '31/12/2030 08:0')
  assert.equal(normalizeTimeInput('31/12/2030 08:00'), '2030-12-31 08:00')
  assert.equal(normalizeTimeInput('31/12/2030 08:00', true), '2030-12-31 08:00')
  assert.equal(normalizeTimeInput('2030-02-30 09:00'), '2030-02-30 09:00')
  assert.equal(normalizeTimeInput(''), '')
})

test('a date typed in any usual way is read, day before month', () => {
  const now = new Date(2026, 11, 20, 10, 0)            // 20 December 2026
  const read = (text, end) => readDateTime(text, { now, end })
  for (const [typed, want] of [
    ['Jan 1', '2027-01-01 00:00'], ['1 jan', '2027-01-01 00:00'], ['1st January 2027', '2027-01-01 00:00'],
    ['January 1, 2027 9am', '2027-01-01 09:00'], ['Fri, 1 Jan 2027 at 9:30 PM', '2027-01-01 21:30'], ['1Sept', '2027-09-01 00:00'],
    ['1/4', '2027-04-01 00:00'], ['25/12', '2026-12-25 00:00'], ['20/12', '2026-12-20 00:00'], ['1/31', '2027-01-31 00:00'],
    ['1-1-2027', '2027-01-01 00:00'], ['1.1.27 8:05', '2027-01-01 08:05'], ['2027/1/2', '2027-01-02 00:00'],
    ['2027-01-02T09:00', '2027-01-02 09:00'], ['2027-01-02 09:00:30', '2027-01-02 09:00'], ['12/1/2027 12am', '2027-01-12 00:00'],
    ['12/1/2027 12.15pm', '2027-01-12 12:15'], ['today 5pm', '2026-12-20 17:00'], ['Tomorrow', '2026-12-21 00:00'],
    ['  ', ''], [null, ''],
  ]) assert.equal(read(typed), want, String(typed))
  assert.equal(read('1/4', true), '2027-04-01 23:59', 'a closing day without a time ends that day')
  assert.equal(read('1/4 08:00', true), '2027-04-01 08:00')
  for (const bad of ['soon', '31/2', '2026-02-30 09:00', '1/1 25:00', '1/1 13pm', '9:00', 'ma 5', '1/13/13/2', '5']) {
    assert.equal(read(bad), null, bad)
  }
  assert.equal(dateToText(textToDate('2027-01-02 09:05')), '2027-01-02 09:05')
  assert.equal(textToDate('soon'), null)
})

test('an AI change keeps settings typed but not saved yet', () => {
  const typed = { ...detailsForm(QUIZ), title: 'Mine', closes_at: '2030-12-01 10:00' }
  assert.deepEqual(keepTyped(typed, QUIZ, { ...QUIZ, question_count: 9 }), typed)
  assert.deepEqual(keepTyped(typed, QUIZ, { ...QUIZ, title: 'From the AI', shuffle: !QUIZ.shuffle }),
    { ...typed, title: 'From the AI', shuffle: !QUIZ.shuffle })
})

test('publishing needs a closing time; a draft does not', () => {
  const form = detailsForm(QUIZ)
  assert.deepEqual(detailsPatch(form, QUIZ), { body: {} })
  assert.deepEqual(detailsPatch(form, QUIZ, true), { error: 'Set a closing time before publishing.', field: 'closes_at' })
  assert.deepEqual(detailsPatch({ ...form, closes_at: '2 dec 2030' }, QUIZ, true), { body: { closes_at: '2030-12-02T23:59:00' } })
  assert.match(detailsPatch({ ...form, closes_at: '1/12/2030 8am' }, QUIZ, true).error, /after the opening/)
  assert.match(detailsPatch({ ...form, closes_at: 'later' }, QUIZ).error, /closing time.*YYYY-MM-DD HH:MM/)
})

test('materials are grouped by Moodle section in natural order; a section is ticked as a whole', () => {
  const m = (id, title, section) => ({ id, title, section })
  const got = materialSections([m(1, 'Slides 10', 'Week 10'), m(2, 'Loose', null), m(3, 'Slides 2', 'Week 2'), m(4, 'Slides 1', 'Week 2')])
  assert.deepEqual(got.map(s => [s.name, s.materials.map(x => x.id)]), [['Week 2', [4, 3]], ['Week 10', [1]], ['Other materials', [2]]])
  assert.deepEqual(materialSections(null), [])
  assert.deepEqual(toggleMaterials([1], [3, 4]), [1, 3, 4])
  assert.deepEqual(toggleMaterials([1, 3], [3, 4]), [1, 3, 4], 'a half-ticked section becomes fully ticked')
  assert.deepEqual(toggleMaterials([1, 3, 4], [3, 4]), [1])
})

test('a course page shows graded quizzes or live games', () => {
  const list = [{ id: 1, type: 'game' }, { id: 2, type: 'graded' }]
  assert.deepEqual([ofType(list, 'graded').map(q => q.id), ofType(list, 'game').map(q => q.id)], [[2], [1]])
  assert.deepEqual([firstType(list), firstType([list[0]]), firstType([]), firstType(null)], ['graded', 'game', 'graded', 'graded'])
})

test('the settings form sends only what changed', () => {
  const form = settingsForm(QUIZ)
  assert.equal(form.opens_at, '2030-12-01 09:00')
  assert.deepEqual(settingsPatch(form, QUIZ), { body: {} })
  assert.deepEqual(settingsPatch({ ...form, title: '  New title ', shuffle: true }, QUIZ),
    { body: { title: 'New title', shuffle: true } })
  assert.deepEqual(settingsPatch({ ...form, opens_at: '' }, QUIZ), { body: { opens_at: null } })
  assert.deepEqual(settingsPatch({ ...form, closes_at: '2030-12-02 17:00' }, QUIZ),
    { body: { closes_at: '2030-12-02T17:00:00' } })
  assert.match(settingsPatch({ ...form, opens_at: '', closes_at: '2020-01-01 09:00' }, QUIZ).error,
    /closing time must be in the future/)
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
  assert.match(settingsPatch({ ...form, closes_at: '2030-12-01 08:00' }, QUIZ).error, /after the opening/)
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

test('quiz phase: draft, scheduled, open, closed by hand or by time', () => {
  const now = new Date('2026-12-10T12:00:00')
  assert.equal(quizPhase({ status: 'draft', opens_at: null, closes_at: null }, now), 'draft')
  assert.equal(quizPhase({ status: 'closed', opens_at: null, closes_at: null }, now), 'closed')
  assert.equal(quizPhase({ status: 'published', opens_at: '2026-12-11T09:00:00', closes_at: null }, now), 'scheduled')
  assert.equal(quizPhase({ status: 'published', opens_at: '2026-12-01T09:00:00', closes_at: '2026-12-09T09:00:00' }, now), 'closed')
  assert.equal(quizPhase({ status: 'published', opens_at: null, closes_at: '2026-12-11T09:00:00' }, now), 'open')
  assert.deepEqual(phaseBadge('scheduled'), { label: 'Scheduled', dot: 'blue' })
  const quizzes = [
    { id: 1, status: 'draft' }, { id: 2, status: 'published', opens_at: null, closes_at: null }, { id: 3, status: 'closed' },
  ]
  assert.deepEqual(filterQuizzes(quizzes, 'all', now).map(q => q.id), [1, 2, 3])
  assert.deepEqual(filterQuizzes(quizzes, 'open', now).map(q => q.id), [2])
  assert.deepEqual(filterQuizzes(quizzes, 'closed', now).map(q => q.id), [3])
  assert.equal(quizMeta({ ...QUIZ, question_count: 1 }, 'WIA2005'), '1 question · 10 min · WIA2005')
  assert.equal(quizMeta({ ...QUIZ, type: 'game', timer_mode: 'question', timer_seconds: 20 }), '3 questions · 20 s each · live game')
})

test('a course list is in time order: next to close, next to open, then latest closed', () => {
  const now = new Date('2026-12-10T12:00:00')
  const q = (id, status, opens_at, closes_at, closed_at = null) => ({ id, status, opens_at, closes_at, closed_at })
  const list = [
    q(1, 'published', null, '2026-12-01T09:00:00'), q(2, 'published', null, null), q(3, 'published', '2026-12-20T09:00:00', null),
    q(4, 'published', null, '2026-12-15T09:00:00'), q(5, 'closed', null, '2026-12-30T09:00:00', '2026-12-05T09:00:00'),
    q(6, 'published', '2026-12-12T09:00:00', null), q(7, 'published', null, '2026-12-11T09:00:00'), q(8, 'published', null, null),
    q(9, 'published', null, '2026-12-09T09:00:00'),
  ]
  assert.deepEqual(sortQuizzes(list, now).map(x => x.id), [7, 4, 8, 2, 6, 3, 9, 5, 1])
  assert.equal(list[0].id, 1, 'the given list is not changed')
})

test('the date label of a quiz card', () => {
  const now = new Date('2026-12-10T12:00:00')
  const when = (q) => quizWhen({ status: 'published', opens_at: null, closes_at: null, closed_at: null, ...q }, now)
  assert.deepEqual(when({ closes_at: '2026-12-10T18:00:00' }), { label: 'Closes', time: 'Today, 18:00', tone: 'orange' })
  assert.deepEqual(when({ closes_at: '2027-01-20T01:46:00' }), { label: 'Closes', time: 'Wed 20 Jan 2027, 01:46', tone: 'green' })
  assert.deepEqual(when({ opens_at: '2026-12-11T09:00:00' }), { label: 'Opens', time: 'Tomorrow, 09:00', tone: 'blue' })
  assert.deepEqual(when({ closes_at: '2026-12-09T09:00:00' }), { label: 'Closed', time: 'Yesterday, 09:00', tone: 'gray' })
  assert.deepEqual(when({}), { label: 'No closing time', time: null, tone: 'green' })
  assert.deepEqual(when({ status: 'closed', closes_at: '2027-01-20T01:46:00', closed_at: '2026-12-09T08:00:00' }),
    { label: 'Closed', time: 'Yesterday, 08:00', tone: 'gray' }, 'closed by hand before its closing time')
  assert.equal(when({ status: 'closed' }), null)
})

test('changing a draft starts from the materials it was made from', () => {
  const list = [{ id: 1 }, { id: 2 }, { id: 3 }]
  const used = usedMaterials({ material_ids: [3, 1, 99] }, list)
  assert.deepEqual(used, [1, 3], 'a file the course no longer has is left out')
  assert.deepEqual([usedMaterials(null, list), usedMaterials({ material_ids: [1] }, null)], [[], []])
  assert.equal(materialsChange(null, used), undefined)
  assert.equal(materialsChange([3, 1], used), undefined, 'the same files: nothing to send')
  assert.deepEqual([materialsChange([1], used), materialsChange([], used)], [[1], []])
  assert.match(usedNote({ material_ids: [1] }, [1]), /ticked files/)
  assert.equal(usedNote({ sections: ['week 5'] }, []), 'Used before: week 5.')
  assert.equal(usedNote(null, []), 'Used before: all materials.')
  assert.match(usedNote({ only_material: true }, []), /extended/)
})

test('quiz details: minutes for a whole-quiz timer, seconds per question, only changes sent', () => {
  assert.deepEqual(detailsForm(null), NEW_DETAILS)
  const form = detailsForm(QUIZ)
  assert.equal(form.amount, '10')
  assert.deepEqual(detailsPatch(form, QUIZ), { body: {} })
  assert.deepEqual(detailsPatch({ ...form, amount: '20' }, QUIZ), { body: { timer_seconds: 1200 } })
  assert.match(detailsPatch({ ...form, amount: '0' }, QUIZ).error, /1 to 240 minutes/)
  const game = { ...form, type: 'game', amount: '20' }
  assert.deepEqual(detailsPatch(game, QUIZ).body, { type: 'game', timer_mode: 'question', timer_seconds: 20 })
  assert.match(detailsPatch({ ...game, amount: '3' }, QUIZ).error, /5 to 600 seconds/)
  assert.equal(detailsPatch({ ...form, title: ' ' }, QUIZ).error, 'Give the quiz a title.')
  assert.equal(detailsForm({ ...QUIZ, type: 'game', timer_mode: 'question', timer_seconds: 30 }).amount, '30')
  // a graded quiz has no per-question timer: one stored per question becomes the whole time in minutes
  const perQ = { ...QUIZ, timer_mode: 'question', timer_seconds: 60, question_count: 3 }
  assert.deepEqual([detailsForm(perQ).timer_mode, detailsForm(perQ).amount], ['quiz', '3'])
  assert.deepEqual(detailsPatch(detailsForm(perQ), perQ).body, { timer_mode: 'quiz', timer_seconds: 180 })
})

test('publishing to classes: own course, copies, or none chosen', () => {
  assert.deepEqual(publishPlan(5, [5, 6, 7]), { own: true, copies: [6, 7] })
  assert.deepEqual(publishPlan(5, [6]), { own: false, copies: [6] })
  assert.equal(publishPlan(5, []).error, 'Choose at least one class to publish to.')
  assert.equal(finishHint(null, [5]), 'Approve at least one question above before publishing.')
  assert.equal(finishHint({ questions: [{ approved: true }, { approved: false }] }, [5, 6]),
    '1 approved question will be published to the 2 selected classes; 1 not approved will be left out.')
  assert.equal(finishHint({ questions: [{ approved: true }] }, [5]), '1 approved question will be published to the selected class.')
})

test('changeSummary counts added, changed and removed questions; place and approval are no change', () => {
  const q = (id, text, over) => ({ id, text, position: id, approved: true, ...over })
  const before = [q(1, 'A'), q(2, 'B'), q(3, 'C')]
  assert.equal(changeSummary(before, [...before, q(4, 'D'), q(5, 'E')]), '2 added')
  assert.equal(changeSummary(before, [q(2, 'B2'), q(3, 'C', { position: 0, approved: false }), q(4, 'D')]),
    '1 added, 1 changed, 1 removed')
  assert.equal(changeSummary(before, before), 'Nothing changed')
})
