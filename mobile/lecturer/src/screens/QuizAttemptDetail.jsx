// One student's attempt at a graded quiz, for the lecturer (Module 6, FR-617/FR-619; layout after Shino's
// shino-new branch, 2026-12-10). An "Attempt" card with the student's total and status, then every
// question in the quiz's order: the options with the student's choice and the right one, or their short
// answer beside the ideal answer, each with its verdict and score. A short answer's score can be changed
// with feedback. Data: GET /lecturer/quizzes/{id}/attempts/{student_id}, PUT .../short-answers/{id}/score.
import { useCallback, useRef, useState } from 'react'
import { View, Text, ScrollView, StyleSheet } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import Badge from '../components/Badge'
import { Btn, LoadError, Loading } from '../components/InteractionParts'
import { QuizSection } from '../components/QuizKit'
import { useLecturer } from '../context/LecturerContext'
import * as api from '../services/api'
import { attemptBadge, attemptQuestion, attemptScore, attemptState, gradedByLabel, marksLabel } from '../services/quizResults'
import { shownTime } from '../services/quiz'
import { C } from '../interactionTheme'
import { ScoreSheet } from './QuizResults'

function Option({ o, mine, right }) {
  return (
    <View style={[s.option, right && s.optionRight, mine && !right && s.optionWrong]} testID={mine ? 'attempt-option-mine' : undefined}>
      <View style={[s.letter, right && s.letterRight, mine && !right && s.letterWrong]}>
        <Text style={[s.letterText, (right || mine) && s.letterTextOn]}>{String.fromCharCode(65 + o.index)}</Text>
      </View>
      <Text style={[s.optionText, right && s.optionTextRight]}>{o.text}</Text>
      {mine ? <Text style={s.mine}>Student's answer</Text> : null}
      {right ? <Ionicons name="checkmark-circle" size={16} color={C.green} /> : null}
    </View>
  )
}

export default function QuizAttemptDetail({ navigation, route }) {
  const { quizId, studentId, name } = route.params
  const { showToast } = useLecturer()
  const [attempt, setAttempt] = useState(null)
  const [error, setError] = useState(null)
  const [rescoring, setRescoring] = useState(null)
  const seq = useRef(0)

  const load = useCallback(async () => {
    const mine = ++seq.current
    try {
      const a = await api.getQuizAttempt(quizId, studentId)
      if (mine === seq.current) { setAttempt(a); setError(null) }
    } catch (e) {
      if (mine === seq.current) setError(e.message ?? 'Could not load the attempt')
    }
  }, [quizId, studentId])
  useFocusEffect(useCallback(() => { load() }, [load]))

  const header = <Topbar title={attempt?.student_name ?? name ?? 'Attempt'} sub={attempt?.matric_no} onBack={() => navigation.goBack()} />
  if (!attempt) {
    return (
      <View style={s.flex}>
        {header}
        <View style={s.pad}>
          {error ? <LoadError message={error} onRetry={load} testID="attempt-error" /> : <Loading text="Loading the attempt…" />}
        </View>
      </View>
    )
  }

  const b = attemptBadge(attemptState(attempt))
  const saveScore = async (body) => {
    await api.scoreShortAnswer(quizId, rescoring.id, body.score, body.feedback)
    showToast('Score saved', 'success')
    await load()
  }

  return (
    <View style={s.flex}>
      {header}
      <ScrollView style={s.flex} contentContainerStyle={s.pad}>
        <QuizSection tint="blue" badge="Attempt" right={<Badge variant={b.variant} dot>{b.label}</Badge>} testID="attempt-summary">
          <View style={s.summaryRow}>
            <View style={s.cell}>
              <Text style={s.big} testID="attempt-score">{attemptScore(attempt)}</Text>
              <Text style={s.label}>Score</Text>
            </View>
            <View style={s.cell}>
              <Text style={s.mid} testID="attempt-marks">{marksLabel(attempt.marks)}</Text>
              <Text style={s.label}>Marks</Text>
            </View>
          </View>
          <Text style={s.meta}>
            Started {shownTime(attempt.started_at)}
            {attempt.submitted_at ? ` · submitted ${shownTime(attempt.submitted_at)}` : ' · still answering'}
            {attempt.auto_submitted ? ' · auto-submitted when time ran out' : ''}
          </Text>
        </QuizSection>

        {attempt.questions.map(q => {
          const v = attemptQuestion(q)
          return (
            <QuizSection key={q.id} tint={q.type === 'mcq' ? 'blue' : 'purple'} testID="attempt-question"
              badge={`Q${q.number} · ${q.type === 'mcq' ? 'MCQ' : 'Short answer'}`}
              right={
                <View style={s.right}>
                  {v.score ? <Text style={s.score} testID="attempt-question-score">{v.score}</Text> : null}
                  {v.verdict ? <View testID="attempt-question-verdict"><Badge variant={v.verdict.variant}>{v.verdict.label}</Badge></View> : null}
                </View>
              }>
              <Text style={s.question}>{q.text}</Text>
              {q.type === 'mcq' ? (
                <View style={s.options}>
                  {q.options.map(o => (
                    <Option key={o.index} o={o} mine={o.index === q.option_index} right={o.index === q.correct_option_index} />
                  ))}
                  {!v.answered ? <Text style={s.meta}>The student didn't answer this question.</Text> : null}
                </View>
              ) : (
                <>
                  <View style={s.box}>
                    <Text style={s.boxLabel}>Student's answer</Text>
                    <Text style={s.boxText} testID="attempt-answer-text">{q.answer_text || '(no answer)'}</Text>
                  </View>
                  <View style={[s.box, s.ideal]}>
                    <Text style={[s.boxLabel, { color: C.purpleDk }]}>Ideal answer (grading reference)</Text>
                    <Text style={s.boxText}>{q.suggested_answer}</Text>
                  </View>
                  {q.state ? <Text style={s.meta}>{gradedByLabel(q)}</Text> : null}
                  {q.reason ? <Text style={s.reason} testID="attempt-answer-reason">AI: {q.reason}</Text> : null}
                  {q.feedback ? <Text style={s.feedback} testID="attempt-answer-feedback">Your feedback: {q.feedback}</Text> : null}
                  {q.answer_id && attempt.status === 'submitted' ? (
                    <View style={s.top}>
                      <Btn kind="soft" icon="create-outline" label="Change score" testID="attempt-rescore"
                        onPress={() => setRescoring({
                          id: q.answer_id, student_name: attempt.student_name, question_text: q.text, text: q.answer_text,
                          suggested_answer: q.suggested_answer, reason: q.reason, score: q.score, feedback: q.feedback,
                        })} />
                    </View>
                  ) : null}
                </>
              )}
              {q.explanation ? <Text style={s.explain}>{q.explanation}</Text> : null}
            </QuizSection>
          )
        })}
      </ScrollView>
      <ScoreSheet answer={rescoring} onClose={() => setRescoring(null)} onSave={saveScore} />
    </View>
  )
}

const s = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  pad: { padding: 16, paddingBottom: 40 },
  top: { marginTop: 8 },
  summaryRow: { flexDirection: 'row', gap: 10, marginBottom: 6 },
  cell: { flex: 1, alignItems: 'center' },
  big: { fontSize: 24, fontWeight: '800', color: C.text },
  mid: { fontSize: 15, fontWeight: '700', color: C.text, marginTop: 6 },
  label: { fontSize: 11, color: C.textSub, marginTop: 2 },
  meta: { fontSize: 12, color: C.textSub, marginTop: 4 },
  right: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  score: { fontSize: 13, fontWeight: '800', color: C.text },
  question: { fontSize: 14, fontWeight: '700', color: C.text, lineHeight: 20, marginBottom: 10 },
  options: { gap: 6 },
  option: {
    flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.gray50, borderRadius: 8, padding: 8,
    borderWidth: 1, borderColor: C.border,
  },
  optionRight: { backgroundColor: C.greenLt, borderColor: C.green },
  optionWrong: { backgroundColor: C.redLt, borderColor: C.red },
  letter: { width: 24, height: 24, borderRadius: 12, backgroundColor: C.gray100, alignItems: 'center', justifyContent: 'center' },
  letterRight: { backgroundColor: C.green },
  letterWrong: { backgroundColor: C.red },
  letterText: { fontSize: 11, fontWeight: '800', color: C.text },
  letterTextOn: { color: '#fff' },
  optionText: { flex: 1, fontSize: 13, color: C.text },
  optionTextRight: { color: C.greenDk, fontWeight: '700' },
  mine: { fontSize: 11, fontWeight: '700', color: C.textSub },
  box: { backgroundColor: C.gray50, borderRadius: 8, padding: 10, marginBottom: 6, borderLeftWidth: 3, borderLeftColor: C.primary },
  ideal: { borderLeftColor: C.purple },
  boxLabel: { fontSize: 11, fontWeight: '800', color: C.blueDk, marginBottom: 4 },
  boxText: { fontSize: 13, color: C.text, lineHeight: 18 },
  reason: { fontSize: 12, color: C.textSub, marginTop: 4, fontStyle: 'italic' },
  feedback: { fontSize: 12, color: C.blueDk, marginTop: 4 },
  explain: { fontSize: 12, color: C.textHint, marginTop: 8 },
})
