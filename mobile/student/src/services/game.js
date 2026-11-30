// Playing a live game quiz on the phone (plan-shino.md S52; FR-610–FR-615). The server runs the game
// (S48): it times each question, takes the first answer only and says whether it was right only at the
// reveal. This file reads its state: the countdown (from `remaining_seconds`, never the phone clock),
// what the student may do, the feedback after the reveal, a streak of right answers and the podium.
// No React here, so it runs under `npm test` (game.test.js).

// ─── state ───────────────────────────────────────────────────────────────────

const stamp = (s) => {
  const t = Date.parse(s?.server_time ?? '')
  return Number.isNaN(t) ? -Infinity : t
}

// Of two states (a REST reply and a websocket push may cross) the later `server_time` is newer
export function newerState(cur, next) {
  if (!next) return cur
  if (!cur || cur.game_id !== next.game_id) return next
  return stamp(next) >= stamp(cur) ? next : cur
}

// What the screen shows
export function gameView(s) {
  if (!s) return 'waiting'                              // not started yet (404)
  if (s.phase === 'ended') return 'ended'
  if (!s.joined) return 'join'
  if (s.phase === 'lobby') return 'lobby'
  return s.phase                                        // question | paused | revealed | skipped
}

// The student may answer: the question runs and they haven't answered it (the first answer stands)
export const canAnswer = (s) => !!s && s.joined && s.phase === 'question' && !s.answer && !!s.question

export function answerBody(type, value) {
  if (type === 'mcq') return { option_index: value }
  return { text: String(value ?? '').trim() }
}

// "Question 2 of 5"
export function progressLabel(s) {
  if (!s?.current_number) return `${s?.question_count ?? 0} question${s?.question_count === 1 ? '' : 's'}`
  return `Question ${s.current_number} of ${s.question_count}`
}

export const pointsLabel = (n) => `${n} point${n === 1 ? '' : 's'}`

// ─── after the reveal ────────────────────────────────────────────────────────

export function feedback(s) {
  if (!s || s.phase !== 'revealed' || !s.joined) return null
  const a = s.answer
  if (!a) return { kind: 'missed', title: 'No answer', text: "Time ran out before you answered." }
  if (a.pending) return { kind: 'pending', title: 'Being marked', text: 'Your answer is being marked. Points follow in a moment.' }
  if (a.correct) return { kind: 'right', title: 'Correct!', text: `+${pointsLabel(a.points ?? 0)}` }
  return { kind: 'wrong', title: 'Not quite', text: 'No points for this one.' }
}

// How one option is marked: before the reveal only the student's pick; after it the right one too
export function optionMark(s, index) {
  const mine = s?.answer?.option_index === index
  const r = s?.phase === 'revealed' ? s.reveal : null
  if (!r) return mine ? 'mine' : 'none'
  const right = r.correct_option_index === index
  if (right) return mine ? 'mine-right' : 'right'
  return mine ? 'mine-wrong' : 'none'
}

export function optionLabel(text, mark) {
  switch (mark) {
    case 'mine': return `${text}, your answer`
    case 'mine-right': return `${text}, your answer, correct`
    case 'mine-wrong': return `${text}, your answer, wrong`
    case 'right': return `${text}, correct answer`
    default: return text
  }
}

// ─── streak ──────────────────────────────────────────────────────────────────
// The server keeps no streak, so the app records each question's outcome as it sees the reveal:
// true (right), false (wrong or no answer), null (being marked), 'skipped'. A student who joins late
// or opens the screen again mid-game starts from what this phone saw (kept per game, see `results`).

export function recordResult(results, s) {
  if (!s?.joined || !s.current_number) return results
  let value
  if (s.phase === 'revealed') value = s.answer ? (s.answer.pending ? null : !!s.answer.correct) : false
  else if (s.phase === 'skipped') value = 'skipped'
  else return results
  if (Object.prototype.hasOwnProperty.call(results, s.current_number) && results[s.current_number] === value) return results
  return { ...results, [s.current_number]: value }
}

// Right answers in a row, counted back from the latest question; skipped and still-marked ones are
// stepped over, a wrong one ends it
export function streakOf(results) {
  const numbers = Object.keys(results).map(Number).sort((a, b) => b - a)
  let n = 0
  for (const k of numbers) {
    const v = results[k]
    if (v === 'skipped' || v === null) continue
    if (v !== true) break
    n += 1
  }
  return n
}

export const streakLabel = (n) => (n >= 2 ? `${n} in a row` : null)

const kept = new Map()     // game id → results, while the app runs (leaving the screen keeps them)
export const results = {
  get: (gameId) => kept.get(gameId) ?? {},
  set: (gameId, r) => { kept.set(gameId, r) },
  clear: () => kept.clear(),
}

// ─── the leaderboard ─────────────────────────────────────────────────────────
// Not pushed (S49): read when the phase becomes revealed, skipped or ended, and again when a short
// answer's AI grade changes the counts (S48 review).

export function boardKey(s) {
  if (!s || !['revealed', 'skipped', 'ended'].includes(s.phase)) return null
  const a = s.answer
  return `${s.phase}:${s.current_number}:${s.reveal?.pending_count ?? ''}:${a?.pending ?? ''}:${a?.points ?? ''}`
}

export function entryName(e) {
  if (e.me) return e.name ? `${e.name} (you)` : 'You'
  if (e.hidden && !e.name) return 'Hidden player'
  return e.name
}

// The podium: the first three places in order 1, 2, 3 (ties share a place, so there may be fewer)
export function podium(board) {
  return (board?.top ?? []).filter(e => e.rank <= 3).slice(0, 3)
}

export function rankLabel(mine) {
  if (!mine) return null
  return `#${mine.rank} · ${pointsLabel(mine.points)}`
}

// ─── live ────────────────────────────────────────────────────────────────────
// WS /quizzes/{id}/game/ws: every message is the viewer's whole state. Reconnects on any close; 1011
// means a send stalled (S48). A 1008 (bad or expired token) refreshes the token once; a second 1008
// stops (`onGone`).

export function connectGameLive({
  baseUrl, quizId, getToken, refreshToken, onState, onGone = () => {},
  WebSocketImpl = globalThis.WebSocket, schedule = setTimeout, cancel = clearTimeout, retryMs = 2000,
}) {
  let ws = null
  let closed = false
  let timer = null
  let refreshedOnce = false

  function open() {
    timer = null
    const token = getToken()
    if (!token || closed) return
    ws = new WebSocketImpl(`${baseUrl.replace(/^http/, 'ws')}/quizzes/${encodeURIComponent(quizId)}/game/ws?token=${encodeURIComponent(token)}`)
    ws.onmessage = (e) => {
      let data
      try { data = JSON.parse(e.data) } catch { return }
      if (data?.type !== 'state') return
      refreshedOnce = false
      onState(data)
    }
    ws.onclose = async (e) => {
      if (closed) return
      if (e?.code === 1008) {
        if (refreshedOnce) { onGone(); return }
        refreshedOnce = true
        const ok = await refreshToken()
        if (closed) return
        if (!ok) { onGone(); return }
      }
      timer = schedule(open, retryMs)
    }
    ws.onerror = () => {}
  }

  open()
  return {
    close() {
      closed = true
      cancel(timer)
      ws?.close()
    },
  }
}
