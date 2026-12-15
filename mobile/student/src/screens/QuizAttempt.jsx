// A graded quiz attempt (plan-shino.md S51; FR-607, FR-608). The server owns the time: the clock counts
// down from its `remaining_seconds`, every answer is saved as it is given (one save at a time, see
// `createAutosaver`), and when the clock reaches zero the screen re-reads the attempt, which the server
// has submitted (or, with a timer per question, moved on to the next question). Leaving the screen
// never stops the time; coming back resumes the same attempt with the saved answers.
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  View, Text, ScrollView, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, AppState,
  KeyboardAvoidingView, Platform,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import { Btn } from '../components/InteractionParts'
import { ClockPill } from '../components/QuizParts'
import { useStudent } from '../context/StudentContext'
import * as api from '../services/api'
import {
  answersFrom, answerBody, answeredCount, countdownSeconds, createAutosaver, deadlineFrom, isLastQuestion,
  isTimeUp, saveLabel, secondsLeft, timerLabel,
} from '../services/quiz'
import { C } from '../theme'

const TYPING_SAVE_MS = 700      // a short answer is saved this long after the last key
const SYNC_GAP_MS = 1000        // at most one re-read a second while the clock shows zero
const SAVE_RETRY_MS = 4000

function QuestionCard({ q, value, onChoose, onType, onBlur, total, locked }) {
  return (
    <View style={styles.qCard} testID={`quiz-question-${q.number}`}>
      <Text style={styles.qNum}>Question {q.number}{total ? ` of ${total}` : ''} · {q.type === 'mcq' ? 'Choose one' : 'Short answer'}</Text>
      <Text style={styles.qText}>{q.text}</Text>
      {q.type === 'mcq' ? (
        <View style={styles.options}>
          {(q.options ?? []).map(o => {
            const on = value === o.index
            return (
              <TouchableOpacity
                key={o.index}
                style={[styles.option, on && styles.optionOn]}
                onPress={() => onChoose(q, o.index)}
                disabled={locked}
                testID={on ? 'quiz-choice-selected' : 'quiz-choice'}
                accessibilityRole="radio"
                accessibilityState={{ checked: on, disabled: !!locked }}
                accessibilityLabel={`${o.text}${on ? ', selected' : ''}`}
              >
                <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={18} color={on ? C.primary : C.gray400} />
                <Text style={[styles.optionText, on && styles.optionTextOn]}>{o.text}</Text>
              </TouchableOpacity>
            )
          })}
        </View>
      ) : (
        <TextInput
          style={styles.input}
          value={value ?? ''}
          onChangeText={t => onType(q, t)}
          onBlur={() => onBlur(q)}
          editable={!locked}
          multiline
          maxLength={2000}
          placeholder="Type your answer"
          placeholderTextColor={C.textHint}
          testID={`quiz-short-${q.number}`}
        />
      )}
    </View>
  )
}

export default function QuizAttempt({ navigation, route }) {
  const { quizId, card } = route.params ?? {}
  const { showToast } = useStudent()
  const [phase, setPhase] = useState('intro')          // intro | starting | running | submitted
  const [attempt, setAttempt] = useState(null)
  const [answers, setAnswers] = useState({})
  const [saveState, setSaveState] = useState({ saving: false, queued: 0, error: null, saved: false })
  const [left, setLeft] = useState(0)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState(null)

  const alive = useRef(true)
  const deadline = useRef(0)
  const saver = useRef(null)
  const typing = useRef({})                           // question id → pending save timer
  const answersRef = useRef(answers)
  answersRef.current = answers
  const attemptRef = useRef(attempt)
  attemptRef.current = attempt
  const lastSync = useRef(0)
  const syncing = useRef(false)

  // A fresh copy of the attempt from the server. Answers typed here win over the copy (they may not
  // have reached the server yet); a question new to the screen takes the server's.
  const apply = useCallback((a) => {
    if (!alive.current || !a) return
    setAttempt(a)
    if (a.status === 'submitted') {
      saver.current?.stop()
      for (const t of Object.values(typing.current)) clearTimeout(t)
      typing.current = {}
      setConfirming(false)
      setPhase('submitted')
      return
    }
    deadline.current = deadlineFrom(countdownSeconds(a), Date.now())
    setLeft(secondsLeft(deadline.current, Date.now()))
    setAnswers(cur => ({ ...answersFrom(a), ...cur }))
    setPhase('running')
  }, [])

  const sync = useCallback(async () => {
    if (syncing.current) return
    syncing.current = true
    lastSync.current = Date.now()
    try {
      apply(await api.getQuizAttempt(quizId))
    } catch (e) {
      if (alive.current && e.status) setError(e.message)
    } finally {
      syncing.current = false
    }
  }, [apply, quizId])

  // Pending typed answers go into the save queue now (before next/submit, on leaving)
  const flushTyping = useCallback(() => {
    const pending = typing.current
    typing.current = {}
    for (const [qid, t] of Object.entries(pending)) {
      clearTimeout(t)
      saver.current?.put(Number(qid), answerBody('short', answersRef.current[qid]))
    }
  }, [])

  const start = useCallback(async () => {
    setError(null)
    setPhase('starting')
    try {
      const a = await api.startQuizAttempt(quizId)
      if (!alive.current) return
      saver.current = createAutosaver({
        save: async (qid, body) => { apply(await api.saveQuizAnswer(quizId, qid, body)) },
        onState: s => { if (alive.current) setSaveState(s) },
        onTimeUp: () => { sync() },
      })
      apply(a)
    } catch (e) {
      if (!alive.current) return
      setError(e.message)
      setPhase('intro')
    }
  }, [apply, quizId, sync])

  // The clock; at zero the server has the next step (submitted, or the next question)
  useEffect(() => {
    if (phase !== 'running') return undefined
    const id = setInterval(() => {
      const now = Date.now()
      const s = secondsLeft(deadline.current, now)
      setLeft(s)
      if (s <= 0 && !syncing.current && now - lastSync.current >= SYNC_GAP_MS) sync()
    }, 250)
    return () => clearInterval(id)
  }, [phase, sync])

  // A failed save is tried again by itself
  useEffect(() => {
    if (!saveState.error || phase !== 'running') return undefined
    const id = setTimeout(() => saver.current?.retry(), SAVE_RETRY_MS)
    return () => clearTimeout(id)
  }, [saveState.error, phase])

  // Phones pause timers in the background: save what was typed, re-read the time on return
  useEffect(() => {
    const sub = AppState.addEventListener('change', st => {
      if (st === 'active') { if (attemptRef.current?.status === 'in_progress') sync() } else flushTyping()
    })
    return () => sub.remove()
  }, [sync, flushTyping])

  // Leaving: what was typed is still saved (the queue keeps sending after the screen is gone)
  useEffect(() => {
    alive.current = true
    return () => { flushTyping(); alive.current = false }
  }, [flushTyping])

  const choose = (q, index) => {
    setAnswers(cur => ({ ...cur, [q.id]: index }))
    saver.current?.put(q.id, answerBody('mcq', index))
  }
  const type = (q, text) => {
    setAnswers(cur => ({ ...cur, [q.id]: text }))
    clearTimeout(typing.current[q.id])
    typing.current[q.id] = setTimeout(() => {
      delete typing.current[q.id]
      saver.current?.put(q.id, answerBody('short', text))
    }, TYPING_SAVE_MS)
  }
  const blur = (q) => {
    if (!typing.current[q.id]) return
    clearTimeout(typing.current[q.id])
    delete typing.current[q.id]
    saver.current?.put(q.id, answerBody('short', answersRef.current[q.id]))
  }

  // Next (timer per question) or submit: everything typed is saved first
  const finishStep = async (call) => {
    setBusy(true)
    try {
      flushTyping()
      if (saver.current && !(await saver.current.flush())) {
        showToast("Your answer isn't saved yet. Check your connection and try again.", 'error')
        return
      }
      if (attemptRef.current?.status === 'submitted') return
      apply(await call())
    } catch (e) {
      if (isTimeUp(e)) sync()
      else showToast(e.message, 'error')
    } finally {
      if (alive.current) { setBusy(false); setConfirming(false) }
    }
  }
  const next = (q) => finishStep(() => api.nextQuizQuestion(quizId, q.id))
  const submit = () => finishStep(() => api.submitQuizAttempt(quizId))

  const leave = () => navigation.goBack()

  // ─── intro ─────────────────────────────────────────────────────────────────
  if (phase === 'intro' || phase === 'starting') {
    const resume = card?.attempt_status === 'in_progress'
    return (
      <View style={styles.flex}>
        <Topbar title={card?.title ?? 'Quiz'} sub={card?.course_code} onBack={leave} />
        <ScrollView contentContainerStyle={styles.body}>
          <View style={styles.card} testID="quiz-intro">
            <View style={styles.introIcon}><Ionicons name="document-text-outline" size={26} color={C.primary} /></View>
            <Text style={styles.introTitle}>{card?.title ?? 'Quiz'}</Text>
            {card ? (
              <Text style={styles.introMeta}>
                {card.question_count} question{card.question_count === 1 ? '' : 's'} · {timerLabel(card)}
              </Text>
            ) : null}
            <View style={styles.rules}>
              <Rule icon="time-outline" text="The time runs from when you start and doesn't stop if you leave this screen." />
              <Rule icon="cloud-done-outline" text="Answers are saved as you go. When time is up, they are submitted for you." />
              {card?.timer_mode === 'question'
                ? <Rule icon="arrow-forward-outline" text="Each question has its own time. You can't go back once you move on." />
                : null}
              <Rule icon="lock-closed-outline" text="You have one attempt. Results show once your lecturer releases them." />
            </View>
            {error ? <Text style={styles.error} testID="quiz-start-error">{error}</Text> : null}
            <Btn kind="primary" wide label={resume ? 'Continue quiz' : 'Start quiz'} onPress={start}
              busy={phase === 'starting'} testID="quiz-start" />
          </View>
        </ScrollView>
      </View>
    )
  }

  // ─── submitted ─────────────────────────────────────────────────────────────
  if (phase === 'submitted') {
    return (
      <View style={styles.flex}>
        <Topbar title={attempt?.title ?? 'Quiz'} sub={attempt?.course_code} onBack={leave} />
        <ScrollView contentContainerStyle={styles.body}>
          <View style={[styles.card, styles.center]} testID="quiz-submitted">
            <View style={[styles.introIcon, styles.doneIcon]}><Ionicons name="checkmark" size={28} color={C.greenDk} /></View>
            <Text style={styles.introTitle}>{attempt?.auto_submitted ? "Time's up" : 'Submitted'}</Text>
            <Text style={styles.introMeta}>
              {attempt?.auto_submitted
                ? 'Your saved answers were submitted when the time ran out.'
                : 'Your answers were submitted.'}
            </Text>
            <Text style={styles.introMeta} testID="quiz-submitted-count">
              {attempt?.answered_count} of {attempt?.question_count} answered
            </Text>
            <Btn kind="primary" wide label="See result" testID="quiz-see-result"
              onPress={() => navigation.replace('QuizResult', { quizId })} />
          </View>
        </ScrollView>
      </View>
    )
  }

  // ─── running ───────────────────────────────────────────────────────────────
  const perQuestion = attempt.timer_mode === 'question'
  const qs = attempt.questions ?? []
  const done = answeredCount(qs, answers)
  const status = saveLabel(saveState)
  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Topbar title={attempt.title} sub={attempt.course_code} onBack={leave}
        right={<ClockPill seconds={left} label={perQuestion ? 'Time left for this question' : 'Time left'} />} />
      <View style={styles.statusBar}>
        <Text style={styles.statusText} testID="quiz-progress">
          {perQuestion
            ? `Question ${attempt.current_number} of ${attempt.question_count}`
            : `${done} of ${attempt.question_count} answered`}
        </Text>
        <Text style={[styles.statusText, saveState.error && styles.statusError]} testID="quiz-save-status">{status}</Text>
      </View>
      {left <= 0 ? (
        <View style={styles.timeUp} testID="quiz-time-up">
          <ActivityIndicator size="small" color={C.orangeDk} />
          <Text style={styles.timeUpText}>{perQuestion ? 'Time is up for this question…' : 'Time is up. Submitting…'}</Text>
        </View>
      ) : null}
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {qs.map(q => (
          <QuestionCard key={q.id} q={q} value={answers[q.id]} onChoose={choose} onType={type} onBlur={blur}
            locked={left <= 0 || busy} total={perQuestion ? attempt.question_count : null} />
        ))}
        {perQuestion ? (
          qs[0] ? (
            <Btn kind="primary" wide label={isLastQuestion(attempt) ? 'Submit quiz' : 'Next question'}
              onPress={() => next(qs[0])} busy={busy} disabled={left <= 0} testID="quiz-next" />
          ) : null
        ) : confirming ? (
          <View style={styles.card} testID="quiz-confirm">
            <Text style={styles.confirmTitle}>Submit your answers?</Text>
            <Text style={styles.introMeta}>
              {done} of {attempt.question_count} answered. You can't change them after submitting.
            </Text>
            <View style={styles.confirmRow}>
              <Btn label="Keep going" onPress={() => setConfirming(false)} disabled={busy} testID="quiz-confirm-cancel" />
              <Btn kind="primary" label="Submit" onPress={submit} busy={busy} disabled={left <= 0} testID="quiz-confirm-submit" />
            </View>
          </View>
        ) : (
          <Btn kind="primary" wide label="Submit quiz" onPress={() => setConfirming(true)} disabled={left <= 0}
            testID="quiz-submit" />
        )}
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

function Rule({ icon, text }) {
  return (
    <View style={styles.rule}>
      <Ionicons name={icon} size={16} color={C.textSub} />
      <Text style={styles.ruleText}>{text}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  body: { padding: 16, paddingBottom: 40, gap: 12 },
  card: { backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 12, padding: 16, gap: 10 },
  center: { alignItems: 'center' },
  introIcon: {
    width: 48, height: 48, borderRadius: 24, backgroundColor: C.blueLt, alignItems: 'center', justifyContent: 'center',
  },
  doneIcon: { backgroundColor: C.greenLt },
  introTitle: { fontSize: 17, fontWeight: '600', color: C.text },
  introMeta: { fontSize: 13, color: C.textSub, lineHeight: 19 },
  rules: { gap: 8, marginTop: 4, marginBottom: 4 },
  rule: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  ruleText: { flex: 1, fontSize: 13, color: C.text, lineHeight: 19 },
  error: { fontSize: 13, color: C.redDk },
  statusBar: {
    flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 8,
    backgroundColor: C.card, borderBottomWidth: 1, borderBottomColor: C.border,
  },
  statusText: { fontSize: 12, color: C.textSub },
  statusError: { color: C.redDk },
  timeUp: {
    flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 10,
    backgroundColor: C.orangeLt,
  },
  timeUpText: { fontSize: 13, fontWeight: '500', color: C.orangeDk },
  qCard: { backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 12, padding: 14, gap: 10 },
  qNum: { fontSize: 12, fontWeight: '500', color: C.textSub },
  qText: { fontSize: 15, color: C.text, lineHeight: 22 },
  options: { gap: 8 },
  option: {
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8, minHeight: 48,
    borderRadius: 10, borderWidth: 1, borderColor: C.border, backgroundColor: C.card,
  },
  optionOn: { borderColor: C.primary, backgroundColor: C.blueLt },
  optionText: { flex: 1, fontSize: 14, color: C.text },
  optionTextOn: { color: C.blueDk, fontWeight: '500' },
  input: {
    minHeight: 80, borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 12, fontSize: 14,
    color: C.text, textAlignVertical: 'top', backgroundColor: C.gray50,
  },
  confirmTitle: { fontSize: 15, fontWeight: '600', color: C.text },
  confirmRow: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end' },
})
