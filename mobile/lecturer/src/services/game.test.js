import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  newerState, deadlineFrom, secondsLeft, clockLabel, phaseBadge, progressLabel, playersLabel, answeredLabel,
  hostControls, isLastDone, optionRows, revealSummary, boardKey, entryName, boardTitle, connectGameLive, letter, advanceLabel, reviewCounts,
} from './game.js'

const state = (over = {}) => ({
  role: 'lecturer', game_id: 9, quiz_id: 4, title: 'E2E game', course_code: 'WIA0000', phase: 'lobby',
  timer_seconds: 20, speed_bonus: true, question_count: 3, current_number: null, question_ends_at: null,
  remaining_seconds: null, server_time: '2026-11-30T10:00:00', started_at: '2026-11-30T09:59:00', ended_at: null,
  question: null, reveal: null, player_count: 0, answered_count: 0, ...over,
})
const question = { id: 31, number: 1, type: 'mcq', text: 'Which?', options: [{ index: 2, text: 'C' }, { index: 0, text: 'A' }, { index: 1, text: 'B' }] }

test('the later server_time wins; a state of another game replaces the old one', () => {
  const a = state({ server_time: '2026-11-30T10:00:01.5' })
  const b = state({ server_time: '2026-11-30T10:00:01', phase: 'question' })
  assert.equal(newerState(a, b), a)                       // b is older: a websocket push that crossed a reply
  assert.equal(newerState(b, a), a)
  assert.equal(newerState(null, b), b)
  assert.equal(newerState(a, null), a)
  const other = state({ game_id: 10, server_time: '2026-11-29T10:00:00' })
  assert.equal(newerState(a, other), other)
  const same = state({ server_time: a.server_time, answered_count: 2 })
  assert.equal(newerState(a, same), same)                 // equal times: the one that arrived last
})

test('the countdown runs from the server\'s remaining seconds', () => {
  const d = deadlineFrom(12.5, 1000)
  assert.equal(d, 13500)
  assert.equal(secondsLeft(d, 3500), 10)
  assert.equal(secondsLeft(d, 99999), 0)
  assert.equal(deadlineFrom(null, 1000), 1000)
  assert.equal(clockLabel(9.2), '0:10')
  assert.equal(clockLabel(75), '1:15')
  assert.equal(clockLabel(-3), '0:00')
})

test('labels: phase, progress, players and answers', () => {
  assert.deepEqual(phaseBadge('question'), { label: 'Question running', variant: 'green' })
  assert.deepEqual(phaseBadge('weird'), phaseBadge('lobby'))
  assert.equal(progressLabel(state()), '3 questions')
  assert.equal(progressLabel(state({ current_number: 2 })), 'Question 2 of 3')
  assert.equal(playersLabel(1), '1 player')
  assert.equal(playersLabel(3), '3 players')
  assert.equal(answeredLabel(state()), null)
  assert.equal(answeredLabel(state({ phase: 'question', player_count: 3, answered_count: 2 })), '2 of 3 answered')
  assert.equal(answeredLabel(state({ phase: 'ended' })), null)
})

test('the host controls follow the phase and name the question they are for', () => {
  const keys = (s) => hostControls(s).map(c => `${c.key}:${c.number}`)
  assert.deepEqual(keys(state()), ['release:1'])
  assert.deepEqual(keys(state({ question_count: 0 })), [])
  assert.deepEqual(keys(state({ phase: 'question', current_number: 1 })), ['reveal:1', 'pause:1', 'skip:1'])
  assert.deepEqual(keys(state({ phase: 'paused', current_number: 2 })), ['resume:2', 'skip:2'])
  assert.deepEqual(keys(state({ phase: 'revealed', current_number: 1 })), ['release:2'])
  assert.equal(hostControls(state({ phase: 'skipped', current_number: 2 }))[0].label, 'Next question (3 of 3)')
  assert.deepEqual(keys(state({ phase: 'revealed', current_number: 3 })), [])
  assert.deepEqual(keys(state({ phase: 'ended', current_number: 3 })), [])
  assert.deepEqual(hostControls(null), [])
  assert.equal(isLastDone(state({ phase: 'revealed', current_number: 3 })), true)
  assert.equal(isLastDone(state({ phase: 'revealed', current_number: 2 })), false)
  assert.equal(isLastDone(state({ phase: 'question', current_number: 3 })), false)
})

test('options show no count and no correct one before the reveal (NFR-41)', () => {
  const rows = optionRows(state({ phase: 'question', current_number: 1, question }))
  assert.deepEqual(rows.map(r => [r.letter, r.text, r.correct, r.count, r.percent]),
    [['A', 'C', null, null, null], ['B', 'A', null, null, null], ['C', 'B', null, null, null]])
  assert.deepEqual(optionRows(state({ phase: 'question', question: { ...question, type: 'short', options: [] } })), [])
  assert.deepEqual(optionRows(state()), [])
})

test('the reveal marks the correct option and the class split, by option index', () => {
  const reveal = { correct_option_index: 0, suggested_answer: null, explanation: 'Because.', option_counts: [2, 0, 1],
    answered_count: 3, correct_count: 2, incorrect_count: 1, pending_count: 0 }
  const rows = optionRows(state({ phase: 'revealed', current_number: 1, question, reveal }))
  assert.deepEqual(rows.map(r => [r.text, r.correct, r.count, r.percent]),
    [['C', false, 1, 33], ['A', true, 2, 67], ['B', false, 0, 0]])
  // nobody answered: 0 %, never a division by zero
  const none = optionRows(state({ phase: 'revealed', question, reveal: { ...reveal, option_counts: [0, 0, 0], answered_count: 0 } }))
  assert.deepEqual(none.map(r => r.percent), [0, 0, 0])
  assert.equal(revealSummary(reveal), '2 right · 1 wrong')
  assert.equal(revealSummary({ ...reveal, pending_count: 2 }), '2 right · 1 wrong · 2 being marked')
  assert.equal(revealSummary(null), '')
  assert.equal(letter(1), 'B')
})

test('the leaderboard is read again when the phase, the question or a grade changes', () => {
  assert.equal(boardKey(state()), null)
  assert.equal(boardKey(state({ phase: 'question', current_number: 1 })), null)
  const r = { correct_count: 1, pending_count: 1 }
  const k1 = boardKey(state({ phase: 'revealed', current_number: 1, reveal: r }))
  const k2 = boardKey(state({ phase: 'revealed', current_number: 1, reveal: { correct_count: 2, pending_count: 0 } }))
  assert.ok(k1 && k2 && k1 !== k2)                        // the AI graded the short answer
  assert.notEqual(boardKey(state({ phase: 'skipped', current_number: 2 })), boardKey(state({ phase: 'skipped', current_number: 3 })))
  assert.ok(boardKey(state({ phase: 'ended', current_number: 3 })))
  assert.equal(entryName({ name: null, hidden: true }), 'Hidden player')
  assert.equal(entryName({ name: 'Ali', hidden: false }), 'Ali')
  assert.equal(boardTitle({ number: 2, final: false }), 'Leaderboard after question 2')
  assert.equal(boardTitle({ number: 3, final: true }), 'Final results')
  assert.equal(boardTitle({ number: null }), 'Leaderboard')
})

// ─── live ────────────────────────────────────────────────────────────────────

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
    baseUrl: 'http://api.test:8001', quizId: 4, getToken: () => token,
    refreshToken: async () => { refreshes += 1; token = 'tok2'; return over.refreshOk ?? true },
    onState: (s) => got.push(s), onGone: () => { gone += 1 },
    WebSocketImpl: FakeWS, schedule: (fn) => { timers.push(fn); return timers.length }, cancel: () => {},
  })
  return { made, timers, got, live, refreshes: () => refreshes, gone: () => gone }
}

test('the game socket passes on states only, and reconnects after a drop or a stalled send', async () => {
  const f = fakeLive()
  assert.equal(f.made[0].url, 'ws://api.test:8001/quizzes/4/game/ws?token=tok')
  f.made[0].onmessage({ data: JSON.stringify({ type: 'state', phase: 'lobby' }) })
  f.made[0].onmessage({ data: 'not json' })
  f.made[0].onmessage({ data: JSON.stringify({ type: 'other' }) })
  assert.deepEqual(f.got, [{ type: 'state', phase: 'lobby' }])
  await f.made[0].onclose({ code: 1011 })
  assert.equal(f.timers.length, 1)
  f.timers[0]()
  assert.equal(f.made.length, 2)
  await f.made[1].onclose({ code: 1006 })
  f.timers[1]()
  assert.equal(f.made.length, 3)
})

test('a refused token is refreshed once; refused again, the socket gives up', async () => {
  const f = fakeLive()
  await f.made[0].onclose({ code: 1008 })
  assert.equal(f.refreshes(), 1)
  f.timers[0]()
  assert.equal(f.made[1].url, 'ws://api.test:8001/quizzes/4/game/ws?token=tok2')
  await f.made[1].onclose({ code: 1008 })
  assert.equal(f.refreshes(), 1)
  assert.equal(f.gone(), 1)
  assert.equal(f.timers.length, 1)

  const g = fakeLive({ refreshOk: false })
  await g.made[0].onclose({ code: 1008 })
  assert.equal(g.gone(), 1)
  assert.equal(g.timers.length, 0)
})

test('a state after a refresh allows another refresh later; close stops everything', async () => {
  const f = fakeLive()
  await f.made[0].onclose({ code: 1008 })
  f.timers[0]()
  f.made[1].onmessage({ data: JSON.stringify({ type: 'state' }) })
  await f.made[1].onclose({ code: 1008 })
  assert.equal(f.refreshes(), 2)
  f.live.close()
  await f.made[1].onclose({ code: 1006 })
  assert.equal(f.timers.length, 2)
  assert.equal(f.made[1].closed, true)
})

test('auto-advance label and the review counts', () => {
  const s = { phase: 'revealed', current_number: 1, question_count: 3, advance_seconds: 7.2 }
  assert.equal(advanceLabel(s, 7.2), 'Next question in 8 s')
  assert.equal(advanceLabel({ ...s, current_number: 3 }, 0.4), 'The game ends in 1 s')
  assert.equal(advanceLabel({ ...s, advance_seconds: null }, 5), null)
  assert.equal(reviewCounts({ played: true, answered_count: 12, correct_count: 9, incorrect_count: 3 }),
    '12 answered · 9 right · 3 wrong')
  assert.equal(reviewCounts({ played: true, answered_count: 0 }), 'Nobody answered')
  assert.match(reviewCounts({ played: false }), /^Not played/)
})
