import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  newerState, gameView, canAnswer, answerBody, progressLabel, pointsLabel, feedback, optionMark, optionLabel,
  recordResult, streakOf, streakLabel, results, boardKey, entryName, podium, rankLabel, connectGameLive,
} from './game.js'

const question = { id: 31, number: 1, type: 'mcq', text: 'Which?', options: [{ index: 1, text: 'B' }, { index: 0, text: 'A' }] }
const state = (over = {}) => ({
  role: 'student', game_id: 9, quiz_id: 4, title: 'E2E game', course_code: 'E2E052', phase: 'question',
  timer_seconds: 20, speed_bonus: true, question_count: 3, current_number: 1, remaining_seconds: 12,
  server_time: '2026-11-30T10:00:00', question, reveal: null, joined: true, points: 0, answer: null, ...over,
})
const revealed = (answer, over = {}) => state({
  phase: 'revealed', answer, reveal: { correct_option_index: 0, option_counts: [2, 1], answered_count: 3,
    correct_count: 2, incorrect_count: 1, pending_count: 0, explanation: 'Because.' }, ...over,
})

test('the later server_time wins; another game replaces the old one', () => {
  const a = state({ server_time: '2026-11-30T10:00:02' })
  const b = state({ server_time: '2026-11-30T10:00:01', phase: 'revealed' })
  assert.equal(newerState(a, b), a)
  assert.equal(newerState(b, a), a)
  assert.equal(newerState(null, b), b)
  assert.equal(newerState(a, undefined), a)
  const other = state({ game_id: 10, server_time: '2026-11-29T00:00:00' })
  assert.equal(newerState(a, other), other)
})

test('the screen follows the game: waiting, join, lobby, question, paused, revealed, skipped, ended', () => {
  assert.equal(gameView(null), 'waiting')
  assert.equal(gameView(state({ joined: false, question: null })), 'join')
  assert.equal(gameView(state({ phase: 'lobby', current_number: null })), 'lobby')
  for (const p of ['question', 'paused', 'revealed', 'skipped']) assert.equal(gameView(state({ phase: p })), p)
  assert.equal(gameView(state({ phase: 'ended' })), 'ended')
  assert.equal(gameView(state({ phase: 'ended', joined: false })), 'ended')
})

test('a question can be answered once, only while it runs', () => {
  assert.equal(canAnswer(state()), true)
  assert.equal(canAnswer(state({ answer: { option_index: 1 } })), false)
  assert.equal(canAnswer(state({ phase: 'paused' })), false)
  assert.equal(canAnswer(state({ joined: false })), false)
  assert.equal(canAnswer(null), false)
  assert.deepEqual(answerBody('mcq', 2), { option_index: 2 })
  assert.deepEqual(answerBody('short', '  unit testing '), { text: 'unit testing' })
  assert.equal(progressLabel(state()), 'Question 1 of 3')
  assert.equal(progressLabel(state({ current_number: null })), '3 questions')
  assert.equal(pointsLabel(1), '1 point')
  assert.equal(pointsLabel(180), '180 points')
})

test('feedback only after the reveal: right with points, wrong, no answer, being marked', () => {
  assert.equal(feedback(state({ answer: { option_index: 0 } })), null)
  assert.deepEqual(feedback(revealed({ option_index: 0, correct: true, pending: false, points: 175 })),
    { kind: 'right', title: 'Correct!', text: '+175 points' })
  assert.equal(feedback(revealed({ option_index: 1, correct: false, pending: false, points: 0 })).kind, 'wrong')
  assert.equal(feedback(revealed(null)).kind, 'missed')
  assert.equal(feedback(revealed({ answer_text: 'x', correct: null, pending: true, points: null })).kind, 'pending')
  assert.equal(feedback(revealed(null, { joined: false })), null)
})

test('options: only the own pick before the reveal; the right one after it', () => {
  const before = state({ answer: { option_index: 1 } })
  assert.equal(optionMark(before, 1), 'mine')
  assert.equal(optionMark(before, 0), 'none')                  // nothing says which is right yet
  const wrong = revealed({ option_index: 1, correct: false, pending: false, points: 0 })
  assert.equal(optionMark(wrong, 1), 'mine-wrong')
  assert.equal(optionMark(wrong, 0), 'right')
  const right = revealed({ option_index: 0, correct: true, pending: false, points: 100 })
  assert.equal(optionMark(right, 0), 'mine-right')
  assert.equal(optionMark(right, 1), 'none')
  assert.equal(optionLabel('A', 'mine'), 'A, your answer')
  assert.equal(optionLabel('A', 'right'), 'A, correct answer')
  assert.equal(optionLabel('A', 'mine-right'), 'A, your answer, correct')
  assert.equal(optionLabel('A', 'none'), 'A')
})

test('the streak counts right answers in a row; a wrong or missed one ends it, skipped ones do not', () => {
  let r = {}
  r = recordResult(r, state({ phase: 'lobby', current_number: null }))
  assert.deepEqual(r, {})
  r = recordResult(r, state())                                   // running: nothing yet
  assert.deepEqual(r, {})
  r = recordResult(r, revealed({ option_index: 0, correct: true, pending: false, points: 150 }))
  assert.equal(streakOf(r), 1)
  assert.equal(streakLabel(streakOf(r)), null)
  r = recordResult(r, state({ phase: 'skipped', current_number: 2, question: null }))
  r = recordResult(r, revealed({ option_index: 0, correct: true, pending: false, points: 120 }, { current_number: 3 }))
  assert.equal(streakOf(r), 2)
  assert.equal(streakLabel(2), '2 in a row')
  // the same state again changes nothing (same object back)
  assert.equal(recordResult(r, revealed({ option_index: 0, correct: true, pending: false, points: 120 }, { current_number: 3 })), r)
  r = recordResult(r, revealed(null, { current_number: 4 }))   // no answer
  assert.equal(streakOf(r), 0)
  // being marked is stepped over; once graded right it counts
  let s = { 1: true }
  s = recordResult(s, revealed({ answer_text: 'x', pending: true, correct: null }, { current_number: 2 }))
  assert.equal(streakOf(s), 1)
  s = recordResult(s, revealed({ answer_text: 'x', pending: false, correct: true, points: 100 }, { current_number: 2 }))
  assert.equal(streakOf(s), 2)
  assert.equal(recordResult(s, revealed(null, { joined: false, current_number: 3 })), s)
  // kept per game while the app runs
  results.set(9, s)
  assert.deepEqual(results.get(9), s)
  assert.deepEqual(results.get(10), {})
  results.clear()
})

test('the leaderboard is read again when the phase, question or the own grade changes', () => {
  assert.equal(boardKey(state()), null)
  const pending = boardKey(revealed({ answer_text: 'x', pending: true, points: null }))
  const graded = boardKey(revealed({ answer_text: 'x', pending: false, points: 100 }))
  assert.ok(pending && graded && pending !== graded)
  assert.ok(boardKey(state({ phase: 'ended' })))
  assert.equal(entryName({ name: 'Ali', me: true }), 'Ali (you)')
  assert.equal(entryName({ name: null, hidden: true, me: false }), 'Hidden player')
  assert.equal(entryName({ name: 'Mei', me: false }), 'Mei')
  const board = { top: [{ rank: 1 }, { rank: 2 }, { rank: 2 }, { rank: 4 }, { rank: 5 }] }
  assert.deepEqual(podium(board).map(e => e.rank), [1, 2, 2])
  assert.deepEqual(podium({ top: [{ rank: 1 }, { rank: 4 }] }).map(e => e.rank), [1])
  assert.deepEqual(podium(null), [])
  assert.equal(rankLabel({ rank: 2, points: 250 }), '#2 · 250 points')
  assert.equal(rankLabel(null), null)
})

function fakeLive(over = {}) {
  const made = []
  class FakeWS {
    constructor(url) { this.url = url; this.closed = false; made.push(this) }
    close() { this.closed = true }
  }
  const timers = []
  const got = []
  let token = 'tok'
  let refreshes = 0
  let gone = 0
  const live = connectGameLive({
    baseUrl: 'https://api.test', quizId: 4, getToken: () => token,
    refreshToken: async () => { refreshes += 1; token = 'tok2'; return over.refreshOk ?? true },
    onState: (s) => got.push(s), onGone: () => { gone += 1 },
    WebSocketImpl: FakeWS, schedule: (fn) => { timers.push(fn); return timers.length }, cancel: () => {},
  })
  return { made, timers, got, live, refreshes: () => refreshes, gone: () => gone }
}

test('the game socket passes on states, reconnects after a drop, refreshes a refused token once', async () => {
  const f = fakeLive()
  assert.equal(f.made[0].url, 'wss://api.test/quizzes/4/game/ws?token=tok')
  f.made[0].onmessage({ data: JSON.stringify({ type: 'state', phase: 'lobby' }) })
  f.made[0].onmessage({ data: '{' })
  assert.equal(f.got.length, 1)
  await f.made[0].onclose({ code: 1011 })
  f.timers[0]()
  await f.made[1].onclose({ code: 1008 })
  assert.equal(f.refreshes(), 1)
  f.timers[1]()
  assert.equal(f.made[2].url, 'wss://api.test/quizzes/4/game/ws?token=tok2')
  await f.made[2].onclose({ code: 1008 })
  assert.equal(f.gone(), 1)
  assert.equal(f.timers.length, 2)
  f.live.close()
  assert.equal(f.made[2].closed, true)

  const g = fakeLive({ refreshOk: false })
  await g.made[0].onclose({ code: 1008 })
  assert.equal(g.gone(), 1)
  assert.equal(g.timers.length, 0)
})
