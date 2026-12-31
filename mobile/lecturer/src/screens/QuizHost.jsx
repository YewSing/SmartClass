// Hosting a live game quiz from the browser (FR-610–FR-614). The page is made for
// the projector: the question with a big countdown, how many players have answered, the controls
// (start the next question, pause/resume, show the answer now, skip, end), then the reveal (correct
// option, the class split, the explanation) and the leaderboard. The server runs the game and
// pushes the state over WS /quizzes/{id}/game/ws after each change; nothing of the answer exists on
// this page before the reveal. The leaderboard is read whenever a question is over. With "Go on by
// itself" the server moves to the next question (or ends the game) a few seconds after each reveal; the
// page counts down to it. Once the game is over, every question is listed for review.
import { useCallback, useEffect, useRef, useState } from 'react'
import { View, Text, ScrollView, StyleSheet } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import Badge from '../components/Badge'
import { Btn, Card, LoadError, Loading, Muted, SectionHead, Toggle } from '../components/InteractionParts'
import { useLecturer } from '../context/LecturerContext'
import { useWideLayout } from '../hooks/useWideLayout'
import * as api from '../services/api'
import { BASE, getToken } from '../services/client'
import {
  advanceLabel, answeredLabel, boardKey, boardTitle, clockLabel, connectGameLive, deadlineFrom, hostControls,
  isLastDone, newerState, optionRows, phaseBadge, playersLabel, progressLabel, revealSummary, reviewCounts, secondsLeft,
} from '../services/game'
import { C, TONES } from '../interactionTheme'

const OPTION_TONES = ['blue', 'purple', 'teal', 'orange', 'green', 'red']
const STUCK_MS = 2500           // at 0:00 the server reveals by itself; re-read if no push came by then

async function refreshViaApi() {
  try { await api.getLecturer(); return true } catch { return false }
}

function Clock({ seconds, paused }) {
  const low = seconds <= 5
  const t = TONES[paused ? 'orange' : low ? 'red' : 'blue']
  return (
    <View style={[styles.clock, { backgroundColor: t.lt, borderColor: t.bd }]} testID="game-clock"
      accessibilityLabel={`${paused ? 'Paused at' : 'Time left'} ${clockLabel(seconds)}`}>
      <Ionicons name={paused ? 'pause' : 'time-outline'} size={22} color={t.dk} />
      <Text style={[styles.clockText, { color: t.dk }]}>{clockLabel(seconds)}</Text>
    </View>
  )
}

function OptionRow({ row, i }) {
  const t = TONES[OPTION_TONES[i % OPTION_TONES.length]]
  const shown = row.correct != null
  const right = row.correct === true
  return (
    <View testID={right ? 'game-option-correct' : 'game-option'}
      style={[styles.option, { borderColor: right ? C.green : t.bd, backgroundColor: right ? C.greenLt : t.lt },
        shown && !right && styles.optionDim]}>
      <View style={[styles.letter, { backgroundColor: right ? C.green : t.solid }]}>
        <Text style={styles.letterText}>{row.letter}</Text>
      </View>
      <Text style={[styles.optionText, { color: right ? C.greenDk : t.dk }]}>{row.text}</Text>
      {right ? <Ionicons name="checkmark-circle" size={20} color={C.greenDk} /> : null}
      {shown ? (
        <Text style={[styles.optionCount, { color: right ? C.greenDk : t.dk }]} testID="game-option-count">
          {row.count} · {row.percent}%
        </Text>
      ) : null}
    </View>
  )
}

function QuestionPanel({ s, left }) {
  if (s.phase === 'lobby') {
    return (
      <Card testID="game-lobby" style={styles.panel}>
        <SectionHead icon="people-outline" title="Waiting for players" tone="blue" />
        <Text style={styles.big} testID="game-players">{playersLabel(s.player_count)}</Text>
        <Muted>Students join from the quiz card or the notification on their phone. Start the first question when the class is in.</Muted>
      </Card>
    )
  }
  if (s.phase === 'ended') {
    return (
      <Card testID="game-ended" style={styles.panel}>
        <SectionHead icon="flag-outline" title="The game has ended" tone="gray" />
        <Muted>{playersLabel(s.player_count)} played. The players' points are saved and the quiz is closed.</Muted>
      </Card>
    )
  }
  if (s.phase === 'skipped') {
    return (
      <Card testID="game-skipped" style={styles.panel}>
        <SectionHead icon="play-skip-forward-outline" title={`Question ${s.current_number} was skipped`} tone="gray" />
        <Muted>It counts for nothing. {isLastDone(s) ? 'That was the last question.' : 'Start the next one when ready.'}</Muted>
      </Card>
    )
  }
  const q = s.question
  const rows = optionRows(s)
  const r = s.phase === 'revealed' ? s.reveal : null
  return (
    <Card testID="game-question" style={styles.panel}>
      <View style={styles.qHead}>
        <Text style={styles.qNum}>{progressLabel(s)} · {q?.type === 'mcq' ? 'Multiple choice' : 'Short answer'}</Text>
        {s.phase !== 'revealed' ? <Clock seconds={left} paused={s.phase === 'paused'} /> : null}
      </View>
      <Text style={styles.qText} testID="game-question-text">{q?.text}</Text>
      {rows.map((row, i) => <OptionRow key={row.index} row={row} i={i} />)}
      {q?.type === 'short' && r?.suggested_answer ? (
        <View style={styles.suggested} testID="game-suggested">
          <Text style={styles.suggestedLabel}>Suggested answer</Text>
          <Text style={styles.suggestedText}>{r.suggested_answer}</Text>
        </View>
      ) : null}
      <View style={styles.answered}>
        <Ionicons name="people-outline" size={16} color={C.textSub} />
        <Text style={styles.answeredText} testID="game-answered">{answeredLabel(s)}</Text>
      </View>
      {s.phase === 'paused' ? <Text style={styles.paused} testID="game-paused">Paused. Students can't answer until you resume.</Text> : null}
      {r ? (
        <View style={styles.reveal}>
          <Text style={styles.revealSummary} testID="game-reveal-summary">{revealSummary(r)}</Text>
          {r.explanation ? <Text style={styles.explanation} testID="game-explanation">{r.explanation}</Text> : null}
        </View>
      ) : null}
    </Card>
  )
}

// Every question of the finished game: the right answer, how the class answered, the explanation
function GameReview({ review, error, onRetry }) {
  return (
    <Card testID="game-review" style={styles.panel}>
      <SectionHead icon="list-outline" title="Review the questions" tone="purple" />
      {error ? (
        <>
          <Muted testID="game-review-error">{error}</Muted>
          <Btn label="Try loading the questions again" icon="refresh" onPress={onRetry} testID="game-review-retry" />
        </>
      ) : null}
      {!review && !error ? <Muted>Loading the questions…</Muted> : null}
      {review?.questions.map(q => (
        <View key={q.id} style={styles.rq} testID="game-review-question">
          <View style={styles.rqHead}>
            <View style={styles.rqNum}><Text style={styles.rqNumText}>Q{q.number}</Text></View>
            <Text style={styles.rqCounts} testID="game-review-counts">{reviewCounts(q)}</Text>
          </View>
          <Text style={styles.rqText}>{q.text}</Text>
          {q.type === 'mcq' ? (q.options ?? []).map((o, i) => {
            const right = o.index === q.correct_option_index
            return (
              <View key={o.index} style={[styles.rqOption, right && styles.rqRight]}>
                <Text style={[styles.rqLetter, right && styles.rqRightText]}>{String.fromCharCode(65 + i)}</Text>
                <Text style={[styles.rqOptionText, right && styles.rqRightText]}>{o.text}</Text>
                <Text style={styles.rqChose}>{q.option_counts?.[o.index] ?? 0}</Text>
                {right ? <Ionicons name="checkmark-circle" size={16} color={C.green} /> : null}
              </View>
            )
          }) : (
            <View style={styles.suggested}>
              <Text style={styles.suggestedLabel}>Suggested answer</Text>
              <Text style={styles.suggestedText}>{q.suggested_answer}</Text>
            </View>
          )}
          {q.explanation ? <Text style={styles.explanation}>{q.explanation}</Text> : null}
        </View>
      ))}
    </Card>
  )
}

function Leaderboard({ board, error }) {
  return (
    <Card testID="game-board" style={styles.panel}>
      <SectionHead icon="trophy-outline" title={boardTitle(board)} tone="orange"
        right={board ? <Text style={styles.meta}>{playersLabel(board.player_count)}</Text> : null} />
      {error ? <Muted testID="game-board-error">{error}</Muted> : null}
      {!board && !error ? <Muted>Shown after each question.</Muted> : null}
      {board && !board.top.length ? <Muted testID="game-board-empty">Nobody has joined.</Muted> : null}
      {board?.top.map((e, i) => (
        <View key={`${i}-${e.rank}-${e.name}`} style={styles.boardRow} testID="game-board-row">
          <View style={[styles.rank, e.rank === 1 && styles.rankFirst]}>
            <Text style={[styles.rankText, e.rank === 1 && styles.rankTextFirst]}>{e.rank}</Text>
          </View>
          <Text style={styles.boardName} numberOfLines={1}>{e.name}</Text>
          {e.gained ? <Text style={styles.gained}>+{e.gained}</Text> : null}
          <Text style={styles.points}>{e.points}</Text>
        </View>
      ))}
    </Card>
  )
}

export default function QuizHost({ navigation, route }) {
  const { quizId, title } = route.params
  const { showToast } = useLecturer()
  const wide = useWideLayout()
  const [game, setGame] = useState(undefined)         // undefined: loading, null: not started
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null)
  const [left, setLeft] = useState(0)
  const [board, setBoard] = useState(null)
  const [boardError, setBoardError] = useState(null)
  const [confirmEnd, setConfirmEnd] = useState(false)
  const [advLeft, setAdvLeft] = useState(0)
  const [review, setReview] = useState(null)
  const [reviewError, setReviewError] = useState(null)
  const [reviewTry, setReviewTry] = useState(0)
  const deadline = useRef(0)
  const zeroAt = useRef(0)
  const alive = useRef(true)

  const take = useCallback((next) => {
    if (alive.current && next) setGame(cur => newerState(cur ?? null, next))
  }, [])

  const load = useCallback(async () => {
    try {
      take(await api.getGame(quizId))
      setError(null)
    } catch (e) {
      if (!alive.current) return
      if (e.status === 404) setGame(cur => cur ?? null)
      else setError(e.message ?? 'Could not load the game')
    }
  }, [quizId, take])

  useEffect(() => {
    alive.current = true
    load()
    return () => { alive.current = false }
  }, [load])

  // Live once the game exists
  const started = !!game
  useEffect(() => {
    if (!started) return undefined
    const live = connectGameLive({
      baseUrl: BASE, quizId, getToken, refreshToken: refreshViaApi, onState: take,
      onGone: () => showToast('Live updates stopped. Reload the page to see the game again.', 'error'),
    })
    return () => live.close()
  }, [started, quizId, take, showToast])

  // The countdown, from the server's remaining seconds of each new state
  useEffect(() => {
    if (!game) return undefined
    deadline.current = deadlineFrom(game.remaining_seconds, Date.now())
    zeroAt.current = 0
    setLeft(secondsLeft(deadline.current, Date.now()))
    if (game.phase !== 'question') return undefined
    const id = setInterval(() => {
      const now = Date.now()
      const s = secondsLeft(deadline.current, now)
      setLeft(s)
      if (s <= 0) {
        if (!zeroAt.current) zeroAt.current = now
        else if (now - zeroAt.current > STUCK_MS) { zeroAt.current = now; load() }
      }
    }, 250)
    return () => clearInterval(id)
  }, [game, load])

  // Going on by itself: count down to the server's next step
  useEffect(() => {
    if (game?.advance_seconds == null) return undefined
    const at = deadlineFrom(game.advance_seconds, Date.now())
    setAdvLeft(secondsLeft(at, Date.now()))
    const id = setInterval(() => setAdvLeft(secondsLeft(at, Date.now())), 250)
    return () => clearInterval(id)
  }, [game])

  // The review, once the game is over
  const over = game?.phase === 'ended'
  useEffect(() => {
    if (!over) return
    let current = true
    setReviewError(null)
    api.getGameReview(quizId)
      .then(r => { if (current && alive.current) setReview(r) })
      .catch(e => { if (current && alive.current) setReviewError(e.message ?? 'Could not load the questions') })
    return () => { current = false }
  }, [over, quizId, reviewTry])

  // "Tap again to end" is for the step on screen only: the game moved on, ask again
  const phaseNow = `${game?.phase}:${game?.current_number}`
  useEffect(() => { setConfirmEnd(false) }, [phaseNow])

  // The leaderboard after each question that is over (and again when a short answer is graded)
  const key = boardKey(game)
  useEffect(() => {
    if (!key) return
    let current = true
    api.getGameLeaderboard(quizId)
      .then(b => { if (current && alive.current) { setBoard(b); setBoardError(null) } })
      .catch(e => { if (current && alive.current) setBoardError(e.message ?? 'Could not load the leaderboard') })
    return () => { current = false }
  }, [key, quizId])

  const run = async (name, call, done) => {
    setBusy(name)
    try {
      take(await call())
      if (done) showToast(done, 'success')
    } catch (e) {
      showToast(e.message ?? 'Something went wrong', 'error')
      if (e.status === 409) load()                    // the game moved on meanwhile: show where it is
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  const end = () => {
    if (!confirmEnd) { setConfirmEnd(true); return }
    setConfirmEnd(false)
    run('end', () => api.endGame(quizId), 'Game ended')
  }

  const header = (
    <Topbar title={game?.title ?? title ?? 'Live game'} sub={game ? `${game.course_code} · Live game` : 'Live game'}
      onBack={() => navigation.goBack()}
      right={game ? <View testID="game-phase"><Badge variant={phaseBadge(game.phase).variant}>{phaseBadge(game.phase).label}</Badge></View> : null} />
  )

  if (game === undefined || (game === null && error)) {
    return (
      <View style={styles.flex}>
        {header}
        <View style={styles.pad}>
          {error ? <LoadError message={error} onRetry={load} testID="game-error" /> : <Loading text="Loading the game…" />}
        </View>
      </View>
    )
  }

  if (game === null) {
    return (
      <View style={styles.flex}>
        {header}
        <ScrollView contentContainerStyle={styles.pad}>
          <Card testID="game-start-card" style={styles.panel}>
            <SectionHead icon="game-controller-outline" title="Start the live game" tone="orange" />
            <Muted>
              Starting opens the lobby and tells the course's students to join. You then release one question at a time;
              each runs on the server's countdown. A game is played once.
            </Muted>
            <View style={styles.top}>
              <Btn kind="primary" tone="orange" icon="play" label="Start game" busy={busy === 'start'} disabled={!!busy}
                testID="game-start" onPress={() => run('start', () => api.startGame(quizId), 'Game started. Students were notified.')} />
            </View>
          </Card>
        </ScrollView>
      </View>
    )
  }

  const controls = hostControls(game)
  const ended = game.phase === 'ended'
  return (
    <View style={styles.flex}>
      {header}
      <ScrollView contentContainerStyle={styles.pad}>
        <View style={styles.statusRow}>
          <Text style={styles.status} testID="game-progress">{progressLabel(game)}</Text>
          <Text style={styles.status} testID="game-player-count">{playersLabel(game.player_count)}</Text>
        </View>
        <View style={[styles.cols, wide && styles.colsWide]}>
          <View style={[wide ? styles.main : null]}>
            <QuestionPanel s={game} left={left} />
            {!ended ? (
              <Card testID="game-controls" style={styles.panel}>
                <View style={styles.controls}>
                  {controls.map(c => (
                    <Btn key={c.key} kind={c.key === 'release' || c.key === 'resume' ? 'primary' : 'outline'}
                      tone={c.key === 'skip' ? 'gray' : c.key === 'pause' ? 'orange' : 'blue'} icon={c.icon} label={c.label}
                      busy={busy === c.key} disabled={!!busy} testID={`game-${c.key}`}
                      onPress={() => run(c.key, () => api.gameAction(quizId, c.key, c.number))} />
                  ))}
                  <Btn kind={isLastDone(game) ? 'primary' : 'link'} tone="red" icon="flag-outline"
                    label={confirmEnd ? 'Tap again to end the game' : 'End game'} busy={busy === 'end'} disabled={!!busy}
                    testID="game-end" onPress={end} />
                </View>
                {confirmEnd && game.phase === 'question'
                  ? <Text style={styles.warn}>The question running now will count for nothing.</Text> : null}
                {advanceLabel(game, advLeft) ? (
                  <Text style={styles.advance} testID="game-advance">{advanceLabel(game, advLeft)}</Text>
                ) : null}
                <View style={styles.autoRow}>
                  <Toggle label="Go on by itself: the next question (or the end) comes a few seconds after each answer is shown"
                    value={game.auto_advance} disabled={!!busy} testID="game-auto"
                    onChange={(v) => run('auto', () => api.setGameAuto(quizId, v))} />
                </View>
              </Card>
            ) : null}
            {ended ? <GameReview review={review} error={reviewError}
              onRetry={() => setReviewTry(n => n + 1)} /> : null}
          </View>
          <View style={[wide ? styles.side : null]}>
            <Leaderboard board={board} error={boardError} />
          </View>
        </View>
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  pad: { padding: 16, paddingBottom: 40 },
  top: { marginTop: 12 },
  panel: { marginBottom: 12 },
  cols: {},
  colsWide: { flexDirection: 'row', gap: 16, alignItems: 'flex-start' },
  main: { flex: 3 },
  side: { flex: 2 },
  statusRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8, gap: 8 },
  status: { fontSize: 13, color: C.textSub, fontWeight: '500' },
  big: { fontSize: 28, fontWeight: '600', color: C.primary, marginVertical: 8 },
  meta: { fontSize: 12, color: C.textSub },
  qHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8, flexWrap: 'wrap' },
  qNum: { fontSize: 13, fontWeight: '500', color: C.textSub },
  qText: { fontSize: 20, lineHeight: 28, color: C.text, marginBottom: 12 },
  clock: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 6, borderRadius: 20, borderWidth: 1 },
  clockText: { fontSize: 22, fontWeight: '600', fontVariant: ['tabular-nums'] },
  option: {
    flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1.5, borderRadius: 10, padding: 12, marginBottom: 8,
  },
  optionDim: { opacity: 0.7 },
  letter: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  letterText: { color: '#fff', fontWeight: '600', fontSize: 13 },
  optionText: { flex: 1, fontSize: 16 },
  optionCount: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  suggested: { backgroundColor: C.greenLt, borderRadius: 10, padding: 12, marginBottom: 8 },
  suggestedLabel: { fontSize: 12, fontWeight: '600', color: C.greenDk, marginBottom: 4 },
  suggestedText: { fontSize: 15, color: C.greenDk },
  answered: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  answeredText: { fontSize: 14, color: C.textSub, fontWeight: '500' },
  paused: { marginTop: 8, fontSize: 13, color: C.orangeDk },
  reveal: { marginTop: 10, borderTopWidth: 1, borderTopColor: C.border, paddingTop: 10, gap: 6 },
  revealSummary: { fontSize: 14, fontWeight: '600', color: C.text },
  explanation: { fontSize: 14, color: C.textSub, lineHeight: 20 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  warn: { marginTop: 8, fontSize: 12, color: C.redDk },
  advance: { marginTop: 10, fontSize: 15, fontWeight: '700', color: C.primary },
  autoRow: { marginTop: 10, borderTopWidth: 1, borderTopColor: C.border, paddingTop: 8 },
  rq: { borderTopWidth: 1, borderTopColor: C.border, paddingVertical: 12, gap: 6 },
  rqHead: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  rqNum: { backgroundColor: C.purpleLt, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
  rqNumText: { fontSize: 12, fontWeight: '800', color: C.purpleDk },
  rqCounts: { fontSize: 12, color: C.textSub },
  rqText: { fontSize: 15, fontWeight: '600', color: C.text, lineHeight: 21 },
  rqOption: {
    flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: C.border, borderRadius: 8,
    paddingHorizontal: 10, paddingVertical: 7, backgroundColor: C.gray50,
  },
  rqRight: { borderColor: C.green, backgroundColor: C.greenLt },
  rqLetter: { fontSize: 12, fontWeight: '800', color: C.textSub, width: 16 },
  rqOptionText: { flex: 1, fontSize: 14, color: C.text },
  rqRightText: { color: C.greenDk, fontWeight: '700' },
  rqChose: { fontSize: 12, fontWeight: '700', color: C.textSub, fontVariant: ['tabular-nums'] },
  boardRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.border },
  rank: { width: 28, height: 28, borderRadius: 14, backgroundColor: C.gray100, alignItems: 'center', justifyContent: 'center' },
  rankFirst: { backgroundColor: C.orangeLt },
  rankText: { fontSize: 13, fontWeight: '600', color: C.gray600 },
  rankTextFirst: { color: C.orangeDk },
  boardName: { flex: 1, fontSize: 15, color: C.text },
  gained: { fontSize: 12, color: C.greenDk, fontWeight: '500' },
  points: { fontSize: 15, fontWeight: '600', color: C.text, minWidth: 44, textAlign: 'right', fontVariant: ['tabular-nums'] },
})
