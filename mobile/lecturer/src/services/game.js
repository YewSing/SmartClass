// Hosting a live game quiz in the browser (plan-shino.md S52; FR-610–FR-615). The server owns every
// rule (S48): it times each question, reveals it when the time is up and never sends the correct
// answer before the reveal. This file only reads its state: which controls to show, the countdown
// (from `remaining_seconds`, never the browser clock), the reveal and the leaderboard. No React here,
// so it runs under `npm test` (game.test.js).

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

// A local deadline from the server's remaining seconds, and the seconds left at `now` (ms)
export const deadlineFrom = (remainingSeconds, now) => now + Math.max(0, Number(remainingSeconds) || 0) * 1000
export const secondsLeft = (deadline, now) => Math.max(0, (deadline - now) / 1000)

// "0:20"
export function clockLabel(seconds) {
  const s = Math.max(0, Math.ceil(Number(seconds) || 0))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const PHASES = {
  lobby: { label: 'Lobby', variant: 'blue' },
  question: { label: 'Question running', variant: 'green' },
  paused: { label: 'Paused', variant: 'orange' },
  revealed: { label: 'Answer shown', variant: 'yellow' },
  skipped: { label: 'Skipped', variant: 'gray' },
  ended: { label: 'Ended', variant: 'gray' },
}
export const phaseBadge = (phase) => PHASES[phase] ?? PHASES.lobby

// "Question 2 of 5" (or "5 questions" in the lobby)
export function progressLabel(s) {
  if (!s) return ''
  if (s.current_number == null) return `${s.question_count} question${s.question_count === 1 ? '' : 's'}`
  return `Question ${s.current_number} of ${s.question_count}`
}

export const playersLabel = (n) => `${n} player${n === 1 ? '' : 's'}`

// "2 of 3 answered" while a question is on the screen
export function answeredLabel(s) {
  if (!s || !['question', 'paused', 'revealed'].includes(s.phase)) return null
  return `${s.answered_count} of ${s.player_count} answered`
}

// ─── controls ────────────────────────────────────────────────────────────────
// Every action names the question it is meant for, so a double click changes nothing (S48).

// While the game goes on by itself: "Next question in 5 s" / "The game ends in 5 s"; null otherwise
export function advanceLabel(s, seconds) {
  if (!s || s.advance_seconds == null) return null
  const n = Math.max(0, Math.ceil(seconds))
  return isLastDone(s) ? `The game ends in ${n} s` : `Next question in ${n} s`
}

// One question of the review: "12 answered · 9 right · 3 wrong", or why it has nothing
export function reviewCounts(q) {
  if (!q.played) return 'Not played: the game ended before this question'
  if (!q.answered_count) return 'Nobody answered'
  return `${q.answered_count} answered · ${q.correct_count} right · ${q.incorrect_count} wrong`
}

export function hostControls(s) {
  if (!s) return []
  const n = s.current_number
  switch (s.phase) {
    case 'lobby':
      return s.question_count ? [{ key: 'release', label: 'Start question 1', number: 1, icon: 'play' }] : []
    case 'question':
      return [
        { key: 'reveal', label: 'Show answer', number: n, icon: 'eye-outline' },
        { key: 'pause', label: 'Pause', number: n, icon: 'pause' },
        { key: 'skip', label: 'Skip', number: n, icon: 'play-skip-forward-outline' },
      ]
    case 'paused':
      return [
        { key: 'resume', label: 'Resume', number: n, icon: 'play' },
        { key: 'skip', label: 'Skip', number: n, icon: 'play-skip-forward-outline' },
      ]
    case 'revealed':
    case 'skipped':
      return n < s.question_count
        ? [{ key: 'release', label: `Next question (${n + 1} of ${s.question_count})`, number: n + 1, icon: 'arrow-forward' }]
        : []
    default:
      return []
  }
}

// After the last question the only step left is ending the game
export const isLastDone = (s) =>
  !!s && (s.phase === 'revealed' || s.phase === 'skipped') && s.current_number === s.question_count

// ─── the reveal ──────────────────────────────────────────────────────────────

const LETTERS = 'ABCDEF'
export const letter = (i) => LETTERS[i] ?? String(i + 1)

// The options as shown: counts and the correct one only once revealed
export function optionRows(s) {
  const q = s?.question
  if (!q || q.type !== 'mcq') return []
  const r = s.phase === 'revealed' ? s.reveal : null
  const total = r ? r.answered_count : 0
  return q.options.map((o, i) => {
    const count = r?.option_counts?.[o.index] ?? null
    return {
      index: o.index, text: o.text, letter: letter(i),
      correct: r ? r.correct_option_index === o.index : null,
      count,
      percent: r && total ? Math.round((count ?? 0) * 100 / total) : r ? 0 : null,
    }
  })
}

// "2 right · 1 wrong · 1 being marked"
export function revealSummary(r) {
  if (!r) return ''
  const parts = [`${r.correct_count} right`, `${r.incorrect_count} wrong`]
  if (r.pending_count) parts.push(`${r.pending_count} being marked`)
  return parts.join(' · ')
}

// ─── the leaderboard ─────────────────────────────────────────────────────────
// It isn't pushed (S49): it is read when the phase becomes revealed, skipped or ended, and again
// when a short answer's AI grade changes the counts (S48 review).

export function boardKey(s) {
  if (!s || !['revealed', 'skipped', 'ended'].includes(s.phase)) return null
  return `${s.phase}:${s.current_number}:${s.reveal?.pending_count ?? ''}:${s.reveal?.correct_count ?? ''}`
}

export function entryName(e) {
  if (e.hidden && !e.name) return 'Hidden player'
  return e.name
}

export function boardTitle(board) {
  if (!board || board.number == null) return 'Leaderboard'
  return board.final ? 'Final results' : `Leaderboard after question ${board.number}`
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
