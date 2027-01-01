import assert from 'node:assert/strict'
import test from 'node:test'
import {
  TOOLS, toolFor, inputPlaceholder, scoreLabel, countCorrect, answerIndex, isNearBottom, canFindVideos,
  videoTopic, youtubeSearchUrl, courseLabel, timeAgo, weakTopicsCard, assistantHint, appTag,
} from './assistantView.js'

test('the study tools menu has summary, flashcards and practice', () => {
  // Study guide left the menu on 2026-11-14; older chats that hold one still get its label
  assert.deepEqual(TOOLS.map(t => t.kind), ['summary', 'flashcards', 'practice_questions'])
  assert.equal(toolFor('flashcards').label, 'Flashcards')
  assert.equal(toolFor('study_guide').label, 'Study guide')
  assert.equal(toolFor('nope'), null)
})

test('the right option is found from its text, its case, or an old letter answer', () => {
  const options = ['statement', 'branch', 'neither', 'both']
  assert.equal(answerIndex({ options, answer: 'branch' }), 1)
  assert.equal(answerIndex({ options, answer: 'Both ' }), 3)
  assert.equal(answerIndex({ options, answer: 'B' }), 1)
  assert.equal(answerIndex({ options, answer: 'c)' }), 2)
  assert.equal(answerIndex({ options, answer: 'path' }), -1)
  // A letter answer counts the matching pick as right (the 2026-11-14 bug: every pick was wrong)
  assert.equal(countCorrect([{ options, answer: 'B' }], { 0: 1 }), 1)
})

test('the jump-to-latest button shows only when scrolled up', () => {
  const at = y => ({ contentOffset: { y }, contentSize: { height: 2000 }, layoutMeasurement: { height: 600 } })
  assert.equal(isNearBottom(at(1400)), true)
  assert.equal(isNearBottom(at(1300)), true)
  assert.equal(isNearBottom(at(900)), false)
})

test('a chosen tool changes the message box placeholder', () => {
  assert.equal(inputPlaceholder(null), 'Ask a question…')
  assert.equal(inputPlaceholder('flashcards'), 'Topic for flashcards…')
})

const questions = [
  { options: ['a', 'b'], answer: 'b' },
  { options: ['x', 'y', 'z'], answer: 'x' },
  { options: ['p', 'q'], answer: 'q' },
]

test('practice counts right answers, ignoring unanswered ones', () => {
  assert.equal(countCorrect(questions, { 0: 1, 1: 2 }), 1)
  assert.equal(countCorrect(questions, { 0: 1, 1: 0, 2: 1 }), 3)
  assert.equal(countCorrect(questions, {}), 0)
})

test('the last practice score shows only once there is one', () => {
  assert.equal(scoreLabel({ last_score: null }), null)
  assert.equal(scoreLabel({ last_score: { correct: 4, total: 5 } }), 'Last score 4 / 5')
})

test('related videos are offered under course answers and summaries only', () => {
  assert.equal(canFindVideos({ role: 'assistant', source_type: 'course', kind: 'chat' }), true)
  assert.equal(canFindVideos({ role: 'assistant', source_type: 'course', kind: 'study_guide' }), true)
  assert.equal(canFindVideos({ role: 'assistant', source_type: 'general', kind: 'chat' }), false)
  assert.equal(canFindVideos({ role: 'assistant', source_type: 'course', kind: 'flashcards' }), false)
  assert.equal(canFindVideos({ role: 'user', source_type: 'course', kind: 'chat' }), false)
})

test('videos search the topic label, else the tool topic', () => {
  assert.equal(videoTopic({ topic: 'Boundary value analysis', payload: { topic: 'bva' } }), 'Boundary value analysis')
  assert.equal(videoTopic({ topic: null, payload: { topic: 'bva' } }), 'bva')
  assert.equal(videoTopic({}), null)
  assert.equal(youtubeSearchUrl('bva tutorial'), 'https://www.youtube.com/results?search_query=bva%20tutorial')
})

test('the course shows short or long, without repeating the code', () => {
  const c = { code: 'WIF3001', name: 'WIF3001 Software Testing' }
  assert.equal(courseLabel(c), 'WIF3001')
  assert.equal(courseLabel(c, { long: true }), 'WIF3001 · Software Testing')
  assert.equal(courseLabel(null), 'Pick a course')
})

test('the quiz help card names one topic, or counts and lists more', () => {
  const box = { topic: 'Black-box testing', missed: 3, answered: 4 }
  const plan = { topic: 'Test planning', missed: 1, answered: 2 }
  assert.deepEqual(weakTopicsCard([box]), { title: 'Review Black-box testing', sub: 'You got 3 of 4 questions wrong' })
  assert.equal(weakTopicsCard([{ ...box, missed: 1, answered: 1 }]).sub, 'You got 1 of 1 question wrong')
  assert.deepEqual(weakTopicsCard([box, plan]), { title: 'Review 2 topics', sub: 'Black-box testing, Test planning' })
  assert.equal(weakTopicsCard([]), null)
})

test('the new-chat hint only offers what the course can answer', () => {
  assert.equal(assistantHint({ indexed_materials: 9, app_answers: true }), 'Ask about your slides, attendance or this app.')
  assert.equal(assistantHint({ indexed_materials: 9, app_answers: false }), 'Ask about your slides.')
  assert.match(assistantHint({ indexed_materials: 0, app_answers: true }), /^Ask about your attendance or this app\..*general knowledge only/)
  assert.doesNotMatch(assistantHint({ indexed_materials: 0, app_answers: false }), /attendance|slides/)
})

test('chats say how long ago they were used', () => {
  const now = new Date('2026-11-13T10:00:00Z').getTime()
  assert.equal(timeAgo('2026-11-13T09:59:50Z', now), 'just now')
  assert.equal(timeAgo('2026-11-13T09:30:00Z', now), '30 min ago')
  assert.equal(timeAgo('2026-11-13T07:00:00Z', now), '3 h ago')
})

test('answers about the app itself carry their own label, other answers none', () => {
  assert.equal(appTag({ source_type: 'app', payload: { app: 'help' } }).label, 'App help')
  assert.equal(appTag({ source_type: 'app', payload: { app: 'attendance' } }).label, 'From your SmartClass data')
  assert.equal(appTag({ source_type: 'course', payload: null }), null)
  assert.equal(appTag({ source_type: 'general' }), null)
})
