// Playing a live game quiz on the phone (FR-610–FR-614). The lecturer runs the game
// from the browser; this screen follows it over WS /quizzes/{id}/game/ws: join, wait in the lobby, the
// question with its countdown (from the server's `remaining_seconds`), one answer per question, then
// the reveal with right/wrong feedback, points and a streak of right answers, and at the end a podium
// with the student's own place. Nothing says which answer is right before the reveal (the server sends
// nothing of it, NFR-11). Before the lecturer starts the game, the screen checks again every few seconds.
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  View, Text, ScrollView, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, AppState,
  KeyboardAvoidingView, Platform,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import { Btn, LoadError } from '../components/InteractionParts'
import { ClockPill } from '../components/QuizParts'
import WhyWrong from '../components/WhyWrong'
import { useStudent } from '../context/StudentContext'
import * as api from '../services/api'
import { openCitation } from '../services/openSource'
import { BASE, getToken, refreshAccessToken } from '../services/client'
import {
  answerBody, boardKey, canAnswer, connectGameLive, entryName, feedback, gameView, newerState, optionLabel,
  optionMark, podium, pointsLabel, progressLabel, rankLabel, recordResult, results, streakLabel, streakOf,
} from '../services/game'
import { deadlineFrom, secondsLeft } from '../services/quiz'
import { C, TONES } from '../interactionTheme'

const WAIT_POLL_MS = 3000       // before the start: is the game on yet?
const OPTION_TONES = ['blue', 'purple', 'teal', 'orange', 'green', 'red']
const FEEDBACK_TONE = { right: 'green', wrong: 'red', missed: 'gray', pending: 'orange' }
const FEEDBACK_ICON = { right: 'checkmark-circle', wrong: 'close-circle', missed: 'time-outline', pending: 'hourglass-outline' }
const MARK_ICON = { 'mine-right': 'checkmark-circle', right: 'checkmark-circle', 'mine-wrong': 'close-circle', mine: 'radio-button-on' }

function Panel({ children, testID, style }) {
  return <View style={[styles.card, style]} testID={testID}>{children}</View>
}

function Centre({ icon, tone = 'blue', title, text, testID, children }) {
  const t = TONES[tone]
  return (
    <Panel testID={testID} style={styles.center}>
      <View style={[styles.bigIcon, { backgroundColor: t.lt }]}><Ionicons name={icon} size={28} color={t.dk} /></View>
      <Text style={styles.title}>{title}</Text>
      {text ? <Text style={styles.muted}>{text}</Text> : null}
      {children}
    </Panel>
  )
}

function Option({ s, o, i, onPress, disabled }) {
  const mark = optionMark(s, o.index)
  const t = TONES[OPTION_TONES[i % OPTION_TONES.length]]
  const right = mark === 'right' || mark === 'mine-right'
  const wrong = mark === 'mine-wrong'
  const mine = mark === 'mine'
  const tone = right ? TONES.green : wrong ? TONES.red : t
  return (
    <TouchableOpacity
      style={[styles.option, { backgroundColor: tone.lt, borderColor: right || wrong || mine ? tone.solid : tone.bd },
        (right || wrong || mine) && styles.optionOn, disabled && !right && !wrong && !mine && styles.dim]}
      onPress={onPress} disabled={disabled} testID="game-option"
      accessibilityRole="button" accessibilityLabel={optionLabel(o.text, mark)}
      accessibilityState={{ disabled: !!disabled, selected: mark.startsWith('mine') }}
    >
      <View style={[styles.letter, { backgroundColor: tone.solid }]}>
        <Text style={styles.letterText}>{'ABCDEF'[i] ?? i + 1}</Text>
      </View>
      <Text style={[styles.optionText, { color: tone.dk }]}>{o.text}</Text>
      {MARK_ICON[mark] ? <Ionicons name={MARK_ICON[mark]} size={20} color={tone.dk} /> : null}
    </TouchableOpacity>
  )
}

// The top five of the final leaderboard as a list, the student's own row marked
function BoardList({ board }) {
  if (!board?.top?.length) return null
  return (
    <View style={styles.boardList} testID="game-final-board">
      {board.top.map((e, i) => (
        <View key={`${e.rank}-${i}`} style={[styles.boardRow, e.me && styles.boardRowMe]}>
          <Text style={styles.boardRank}>{e.rank}</Text>
          <Text style={[styles.boardName, e.me && styles.stepMe]} numberOfLines={1}>{entryName(e)}</Text>
          <Text style={styles.boardPoints}>{pointsLabel(e.points)}</Text>
        </View>
      ))}
    </View>
  )
}

// One question of the finished game: the right answer, the student's own, and the explanation
function ReviewQuestion({ q, courseId, quizId, onOpen }) {
  const mineGiven = q.my_option_index != null || !!q.my_answer_text
  return (
    <View style={styles.rq} testID="game-review-question">
      <View style={styles.rqHead}>
        <View style={styles.rqNum}><Text style={styles.rqNumText}>Q{q.number}</Text></View>
        <View style={styles.flex1} />
        {!q.played ? <Text style={styles.rqTag}>Not played</Text>
          : !mineGiven ? <Text style={styles.rqTag}>No answer</Text>
            : q.my_correct == null ? <Text style={styles.rqTag}>Being marked</Text>
              : <Text style={[styles.rqTag, { color: q.my_correct ? C.greenDk : C.redDk }]}>
                {q.my_correct ? `Right · +${q.my_points ?? 0}` : 'Wrong'}
              </Text>}
      </View>
      <Text style={styles.rqText}>{q.text}</Text>
      {q.type === 'mcq' ? (q.options ?? []).map((o, i) => {
        const right = o.index === q.correct_option_index
        const mine = o.index === q.my_option_index
        return (
          <View key={o.index} style={[styles.rqOption, right && styles.rqRight, mine && !right && styles.rqWrong]}>
            <Text style={[styles.rqLetter, right && styles.rqRightText]}>{'ABCDEF'[i] ?? i + 1}</Text>
            <Text style={[styles.rqOptionText, right && styles.rqRightText]}>{o.text}</Text>
            {mine ? <Text style={styles.rqMine}>Your answer</Text> : null}
            {right ? <Ionicons name="checkmark-circle" size={16} color={C.green} /> : null}
          </View>
        )
      }) : (
        <>
          <View style={styles.rqBox}>
            <Text style={styles.rqBoxLabel}>Your answer</Text>
            <Text style={styles.rqBoxText}>{q.my_answer_text || 'No answer'}</Text>
          </View>
          <View style={styles.suggested}>
            <Text style={styles.suggestedLabel}>Suggested answer</Text>
            <Text style={styles.suggestedText}>{q.suggested_answer}</Text>
          </View>
        </>
      )}
      {q.explanation ? (
        <View style={styles.rqWhy}>
          <Text style={styles.rqWhyLabel}>{q.my_correct === false ? 'Why your answer was wrong' : 'Explanation'}</Text>
          <Text style={styles.rqExplain}>{q.explanation}</Text>
        </View>
      ) : null}
      {q.my_correct === false ? <WhyWrong courseId={courseId} quizId={quizId} questionId={q.id} onOpen={onOpen} /> : null}
    </View>
  )
}

function Podium({ board }) {
  const top = podium(board)
  if (!top.length) return null
  const HEIGHT = { 1: 88, 2: 64, 3: 48 }
  const order = top.length === 3 ? [top[1], top[0], top[2]] : top.length === 2 ? [top[1], top[0]] : top
  return (
    <View style={styles.podium} testID="game-podium">
      {order.map((e, i) => (
        <View key={`${e.rank}-${i}`} style={styles.step}>
          <Text style={[styles.stepName, e.me && styles.stepMe]} numberOfLines={2}>{entryName(e)}</Text>
          <Text style={styles.stepPoints}>{pointsLabel(e.points)}</Text>
          <View style={[styles.stepBlock, { height: HEIGHT[e.rank] ?? 40 }, e.rank === 1 && styles.stepFirst]}>
            <Text style={[styles.stepRank, e.rank === 1 && styles.stepRankFirst]}>{e.rank}</Text>
          </View>
        </View>
      ))}
    </View>
  )
}

export default function QuizGame({ navigation, route }) {
  const { quizId, card } = route.params ?? {}
  const { showToast } = useStudent()
  const [game, setGame] = useState(undefined)          // undefined: loading, null: not started yet
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [left, setLeft] = useState(0)
  const [text, setText] = useState('')
  const [board, setBoard] = useState(null)
  const [boardFailed, setBoardFailed] = useState(false)
  const [boardTry, setBoardTry] = useState(0)
  const [outcomes, setOutcomes] = useState({})
  const [advLeft, setAdvLeft] = useState(0)
  const [review, setReview] = useState(null)
  const [reviewError, setReviewError] = useState(null)
  const [reviewTry, setReviewTry] = useState(0)
  const deadline = useRef(0)
  const alive = useRef(true)

  const take = useCallback((next) => {
    if (alive.current && next) setGame(cur => newerState(cur ?? null, next))
  }, [])

  const load = useCallback(async () => {
    try {
      take(await api.getMyGame(quizId))
      if (alive.current) setError(null)
    } catch (e) {
      if (!alive.current) return
      if (e.status === 404) { setGame(cur => cur ?? null); setError(null) }
      else setError(e.message ?? "Couldn't load the game")
    }
  }, [quizId, take])

  useEffect(() => {
    alive.current = true
    load()
    return () => { alive.current = false }
  }, [load])

  // Not started: look again every few seconds
  useEffect(() => {
    if (game !== null) return undefined
    const id = setInterval(load, WAIT_POLL_MS)
    return () => clearInterval(id)
  }, [game, load])

  // Live once the game exists; a phone back from the background reads the state again
  const started = !!game
  useEffect(() => {
    if (!started) return undefined
    const connect = () => connectGameLive({
      baseUrl: BASE, quizId, getToken, refreshToken: refreshAccessToken, onState: take,
      onGone: () => showToast('Live updates stopped. Open the game again.', 'error'),
    })
    let live = connect()
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') { live.close(); live = connect(); load() }
    })
    return () => { sub.remove(); live.close() }
  }, [started, quizId, take, load, showToast])

  // The countdown, from each new state's remaining seconds
  useEffect(() => {
    if (!game) return undefined
    deadline.current = deadlineFrom(game.remaining_seconds, Date.now())
    setLeft(secondsLeft(deadline.current, Date.now()))
    if (game.phase !== 'question') return undefined
    const id = setInterval(() => setLeft(secondsLeft(deadline.current, Date.now())), 250)
    return () => clearInterval(id)
  }, [game])

  // The game goes on by itself: count down to the next question (or the end)
  useEffect(() => {
    if (game?.advance_seconds == null) return undefined
    const at = deadlineFrom(game.advance_seconds, Date.now())
    setAdvLeft(secondsLeft(at, Date.now()))
    const id = setInterval(() => setAdvLeft(secondsLeft(at, Date.now())), 250)
    return () => clearInterval(id)
  }, [game])

  // Once the game is over: every question with the right answer and the student's own
  const over = game?.phase === 'ended'
  useEffect(() => {
    if (!over) return
    let current = true
    setReviewError(null)
    api.getMyGameReview(quizId)
      .then(r => { if (current && alive.current) setReview(r) })
      .catch(e => { if (current && alive.current) setReviewError(e.message ?? 'Could not load the questions') })
    return () => { current = false }
  }, [over, quizId, reviewTry])
  const onOpenCitation = (citation) =>
    openCitation(citation, navigation).catch(e => showToast(e.message, 'error'))

  // Outcomes for the streak, kept per game while the app runs
  const gameId = game?.game_id
  useEffect(() => {
    if (!game) return
    const before = results.get(game.game_id)
    const after = recordResult(before, game)
    if (after !== before) results.set(game.game_id, after)
    setOutcomes(after)
  }, [game])

  // A new question: a clean text box
  const number = game?.current_number
  useEffect(() => { setText('') }, [number, gameId])

  // The leaderboard after each question that is over (and once a short answer is graded)
  const key = boardKey(game)
  useEffect(() => {
    if (!key) return
    let current = true
    setBoardFailed(false)
    api.getMyGameLeaderboard(quizId)
      .then(b => { if (current && alive.current) setBoard(b) })
      .catch(() => { if (current && alive.current) setBoardFailed(true) })
    return () => { current = false }
  }, [key, quizId, boardTry])

  const act = async (call) => {
    setBusy(true)
    try {
      take(await call())
    } catch (e) {
      showToast(e.message ?? 'Something went wrong', 'error')
      if (e.status === 409) load()                     // time up or the game moved on: show where it is
    } finally {
      if (alive.current) setBusy(false)
    }
  }
  const join = () => act(() => api.joinGame(quizId))
  const answer = (value) => {
    if (!canAnswer(game) || busy) return
    act(() => api.answerGame(quizId, game.question.id, answerBody(game.question.type, value)))
  }

  const title = game?.title ?? card?.title ?? 'Live game'
  const view = gameView(game)
  const streak = streakOf(outcomes)
  const header = (
    <Topbar title={title} sub={game?.course_code ?? card?.course_code} onBack={() => navigation.goBack()}
      right={view === 'question' || view === 'paused'
        ? <ClockPill seconds={left} label="Time left for this question" testID="game-clock" />
        : null} />
  )

  if (game === undefined) {
    return (
      <View style={styles.flex}>
        {header}
        <View style={styles.body}>
          {error ? <LoadError title="Couldn't load the game" message={error} onRetry={load} testID="game-error" />
            : <ActivityIndicator style={styles.spinner} color={C.primary} />}
        </View>
      </View>
    )
  }

  const fb = feedback(game)
  const fbTone = fb ? TONES[FEEDBACK_TONE[fb.kind]] : null
  const q = game?.question
  const showQuestion = q && (view === 'question' || view === 'paused' || view === 'revealed')
  const locked = !canAnswer(game) || busy || left <= 0
  // Only the board of what is on screen: after this question, or the final one at the end
  const roundBoard = board && game && board.number === game.current_number && !board.final ? board : null
  const finalBoard = board?.final ? board : null

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {header}
      {game && game.joined ? (
        <View style={styles.statusBar}>
          <Text style={styles.statusText} testID="game-progress">{progressLabel(game)}</Text>
          {streakLabel(streak) ? (
            <View style={styles.streak} testID="game-streak">
              <Ionicons name="flame" size={14} color={C.orangeDk} />
              <Text style={styles.streakText}>{streakLabel(streak)}</Text>
            </View>
          ) : null}
          <Text style={styles.statusStrong} testID="game-points">{pointsLabel(game.points)}</Text>
        </View>
      ) : null}
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {error ? <Text style={styles.error}>{error}</Text> : null}

        {view === 'waiting' ? (
          <Centre icon="hourglass-outline" title="Waiting for your lecturer" testID="game-waiting"
            text="The game hasn't started yet. This page joins it as soon as your lecturer starts it." />
        ) : null}

        {view === 'join' ? (
          <Centre icon="game-controller-outline" tone="orange" title={title} testID="game-join-card"
            text={`${progressLabel(game)} · answer each one before the countdown ends. Faster right answers${game.speed_bonus ? ' earn more points' : ' all earn the same'}.`}>
            <Btn kind="primary" wide label="Join game" onPress={join} busy={busy} testID="game-join" />
          </Centre>
        ) : null}

        {view === 'lobby' ? (
          <Centre icon="people-outline" tone="green" title="You're in!" testID="game-lobby"
            text="Waiting for the first question. Keep this page open." />
        ) : null}

        {view === 'skipped' ? (
          <Centre icon="play-skip-forward-outline" tone="gray" title={`Question ${game.current_number} was skipped`}
            text="It counts for nothing. Wait for the next one." testID="game-skipped" />
        ) : null}

        {view === 'paused' ? (
          <View style={[styles.banner, { backgroundColor: TONES.orange.lt }]} testID="game-paused">
            <Ionicons name="pause" size={16} color={C.orangeDk} />
            <Text style={[styles.bannerText, { color: C.orangeDk }]}>Paused by your lecturer</Text>
          </View>
        ) : null}

        {fb ? (
          <View style={[styles.feedback, { backgroundColor: fbTone.lt, borderColor: fbTone.bd }]} testID="game-feedback">
            <Ionicons name={FEEDBACK_ICON[fb.kind]} size={28} color={fbTone.dk} />
            <View style={styles.flex1}>
              <Text style={[styles.fbTitle, { color: fbTone.dk }]}>{fb.title}</Text>
              <Text style={[styles.fbText, { color: fbTone.dk }]}>{fb.text}</Text>
            </View>
          </View>
        ) : null}

        {showQuestion ? (
          <Panel testID="game-question">
            <Text style={styles.qNum}>{progressLabel(game)} · {q.type === 'mcq' ? 'Choose one' : 'Short answer'}</Text>
            <Text style={styles.qText}>{q.text}</Text>
            {q.type === 'mcq' ? (
              <View style={styles.options}>
                {q.options.map((o, i) => (
                  <Option key={o.index} s={game} o={o} i={i} onPress={() => answer(o.index)} disabled={locked} />
                ))}
              </View>
            ) : game.answer ? (
              <View style={styles.given} testID="game-short-given">
                <Text style={styles.givenLabel}>Your answer</Text>
                <Text style={styles.givenText}>{game.answer.answer_text}</Text>
              </View>
            ) : view === 'question' || view === 'paused' ? (
              <>
                <TextInput style={styles.input} value={text} onChangeText={setText} editable={!locked} multiline
                  maxLength={2000} placeholder="Type your answer" placeholderTextColor={C.textHint} testID="game-short-input" />
                <Btn kind="primary" wide label="Send answer" disabled={locked || !text.trim()} busy={busy}
                  onPress={() => answer(text)} testID="game-short-send" />
              </>
            ) : null}
            {game.answer && view !== 'revealed' ? (
              <Text style={styles.sent} testID="game-answer-sent">Answer sent. Wait for the reveal.</Text>
            ) : null}
            {view === 'question' && !game.answer && left <= 0 ? (
              <Text style={styles.sent}>Time is up…</Text>
            ) : null}
            {view === 'revealed' && q.type === 'short' && game.reveal?.suggested_answer ? (
              <View style={styles.suggested} testID="game-suggested">
                <Text style={styles.suggestedLabel}>Suggested answer</Text>
                <Text style={styles.suggestedText}>{game.reveal.suggested_answer}</Text>
              </View>
            ) : null}
            {view === 'revealed' && game.reveal?.explanation ? (
              <Text style={styles.explanation} testID="game-explanation">{game.reveal.explanation}</Text>
            ) : null}
          </Panel>
        ) : null}

        {(view === 'revealed' || view === 'skipped') && roundBoard?.mine ? (
          <Text style={styles.rank} testID="game-rank">You're {rankLabel(roundBoard.mine)}</Text>
        ) : null}
        {(view === 'revealed' || view === 'skipped') && game.advance_seconds != null ? (
          <Text style={styles.advance} testID="game-advance">
            {game.current_number >= game.question_count ? 'The game ends' : 'Next question'} in {Math.max(0, Math.ceil(advLeft))} s
          </Text>
        ) : null}

        {view === 'ended' ? (
          <Panel testID="game-final" style={styles.center}>
            <Ionicons name="trophy" size={30} color={C.orangeDk} />
            <Text style={styles.title}>Game over</Text>
            <Podium board={finalBoard} />
            {finalBoard?.mine ? (
              <Text style={styles.finalMine} testID="game-final-mine">You finished {rankLabel(finalBoard.mine)}</Text>
            ) : !game.joined ? (
              <Text style={styles.muted}>You didn't play this game.</Text>
            ) : boardFailed ? (
              <Btn label="Couldn't load the results. Try again" icon="refresh" onPress={() => setBoardTry(n => n + 1)}
                testID="game-final-retry" />
            ) : (
              <Text style={styles.muted}>Loading the results…</Text>
            )}
            <BoardList board={finalBoard} />
          </Panel>
        ) : null}
        {view === 'ended' ? (
          <Panel testID="game-review">
            <Text style={styles.reviewTitle}>Review the questions</Text>
            {reviewError ? (
              <>
                <Text style={styles.reviewError} testID="game-review-error">{reviewError}</Text>
                <Btn label="Try loading the questions again" icon="refresh" kind="outline"
                  onPress={() => setReviewTry(n => n + 1)} testID="game-review-retry" />
              </>
            ) : review ? review.questions.length ? review.questions.map(q => (
              <ReviewQuestion key={q.id} q={q} courseId={review.course_id} quizId={quizId} onOpen={onOpenCitation} />
            )) : <Text style={styles.muted}>There are no questions to review.</Text>
              : <Text style={styles.muted} testID="game-review-loading">Loading the questions…</Text>}
          </Panel>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  flex1: { flex: 1 },
  body: { padding: 16, paddingBottom: 40, gap: 12 },
  spinner: { marginTop: 48 },
  card: { backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 12, padding: 16, gap: 10 },
  center: { alignItems: 'center' },
  bigIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 17, fontWeight: '600', color: C.text, textAlign: 'center' },
  muted: { fontSize: 13, color: C.textSub, lineHeight: 19, textAlign: 'center' },
  error: { fontSize: 13, color: C.redDk },
  statusBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 16,
    paddingVertical: 8, backgroundColor: C.card, borderBottomWidth: 1, borderBottomColor: C.border,
  },
  statusText: { fontSize: 12, color: C.textSub },
  statusStrong: { fontSize: 13, fontWeight: '600', color: C.primary },
  streak: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 12, backgroundColor: C.orangeLt },
  streakText: { fontSize: 12, fontWeight: '600', color: C.orangeDk },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10, padding: 10 },
  bannerText: { fontSize: 13, fontWeight: '500' },
  feedback: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 12, padding: 14 },
  fbTitle: { fontSize: 17, fontWeight: '600' },
  fbText: { fontSize: 13, marginTop: 2 },
  qNum: { fontSize: 12, fontWeight: '500', color: C.textSub },
  qText: { fontSize: 16, color: C.text, lineHeight: 23 },
  options: { gap: 8 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1.5, borderRadius: 12, padding: 12 },
  optionOn: { borderWidth: 2.5 },
  dim: { opacity: 0.6 },
  letter: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  letterText: { color: '#fff', fontWeight: '600', fontSize: 13 },
  optionText: { flex: 1, fontSize: 15, fontWeight: '500' },
  input: {
    minHeight: 72, borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 12, fontSize: 14,
    color: C.text, textAlignVertical: 'top', backgroundColor: C.gray50,
  },
  given: { backgroundColor: C.blueLt, borderRadius: 10, padding: 12 },
  givenLabel: { fontSize: 12, fontWeight: '600', color: C.blueDk, marginBottom: 2 },
  givenText: { fontSize: 14, color: C.blueDk },
  sent: { fontSize: 13, color: C.textSub, textAlign: 'center' },
  suggested: { backgroundColor: C.greenLt, borderRadius: 10, padding: 12 },
  suggestedLabel: { fontSize: 12, fontWeight: '600', color: C.greenDk, marginBottom: 2 },
  suggestedText: { fontSize: 14, color: C.greenDk },
  explanation: { fontSize: 13, color: C.textSub, lineHeight: 19 },
  advance: { fontSize: 14, fontWeight: '700', color: C.primary, textAlign: 'center' },
  boardList: { alignSelf: 'stretch', marginTop: 12, borderTopWidth: 1, borderTopColor: C.border },
  boardRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 4 },
  boardRowMe: { backgroundColor: C.blueLt, borderRadius: 8 },
  boardRank: { width: 22, fontSize: 13, fontWeight: '700', color: C.textSub, textAlign: 'center' },
  boardName: { flex: 1, fontSize: 14, color: C.text },
  boardPoints: { fontSize: 14, fontWeight: '700', color: C.text },
  reviewTitle: { fontSize: 16, fontWeight: '700', color: C.text, marginBottom: 4 },
  reviewError: { fontSize: 13, color: C.redDk, marginBottom: 8 },
  rq: { borderTopWidth: 1, borderTopColor: C.border, paddingVertical: 12, gap: 6 },
  rqHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rqNum: { backgroundColor: C.purpleLt, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
  rqNumText: { fontSize: 12, fontWeight: '800', color: C.purpleDk },
  rqTag: { fontSize: 12, fontWeight: '700', color: C.textSub },
  rqText: { fontSize: 15, fontWeight: '600', color: C.text, lineHeight: 21 },
  rqOption: {
    flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: C.border, borderRadius: 8,
    paddingHorizontal: 10, paddingVertical: 8, backgroundColor: C.gray50,
  },
  rqRight: { borderColor: C.green, backgroundColor: C.greenLt },
  rqWrong: { borderColor: C.red, backgroundColor: C.redLt },
  rqLetter: { fontSize: 12, fontWeight: '800', color: C.textSub, width: 16 },
  rqOptionText: { flex: 1, fontSize: 14, color: C.text },
  rqRightText: { color: C.greenDk, fontWeight: '700' },
  rqMine: { fontSize: 11, fontWeight: '700', color: C.textSub },
  rqBox: { backgroundColor: C.blueLt, borderRadius: 10, padding: 12, borderLeftWidth: 3, borderLeftColor: C.primary },
  rqBoxLabel: { fontSize: 12, fontWeight: '600', color: C.blueDk, marginBottom: 2 },
  rqBoxText: { fontSize: 14, color: C.text },
  rqWhy: { backgroundColor: C.gray50, borderRadius: 8, padding: 10 },
  rqWhyLabel: { fontSize: 12, fontWeight: '700', color: C.text, marginBottom: 3 },
  rqExplain: { fontSize: 13, color: C.textSub, lineHeight: 19 },
  rank: { fontSize: 14, fontWeight: '600', color: C.text, textAlign: 'center' },
  podium: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center', gap: 8, marginVertical: 8, alignSelf: 'stretch' },
  step: { flex: 1, alignItems: 'center', gap: 4, maxWidth: 120 },
  stepName: { fontSize: 13, fontWeight: '500', color: C.text, textAlign: 'center' },
  stepMe: { color: C.primary, fontWeight: '600' },
  stepPoints: { fontSize: 12, color: C.textSub },
  stepBlock: { alignSelf: 'stretch', borderTopLeftRadius: 8, borderTopRightRadius: 8, backgroundColor: C.blueLt, alignItems: 'center', justifyContent: 'center' },
  stepFirst: { backgroundColor: C.orangeLt },
  stepRank: { fontSize: 20, fontWeight: '600', color: C.blueDk },
  stepRankFirst: { color: C.orangeDk },
  finalMine: { fontSize: 15, fontWeight: '600', color: C.primary },
})
