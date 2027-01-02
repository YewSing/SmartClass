// The student's own result of a graded quiz (FR-616). Shows only what the lecturer
// released: the server sends null for a part that isn't out, and a question's mark, reason and feedback
// only when both marks and answers are out. Never ranked against classmates (FR-605, FR-613).
import { useCallback, useEffect, useRef, useState } from 'react'
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, RefreshControl, ActivityIndicator } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect } from '@react-navigation/native'
import Topbar from '../components/Topbar'
import Badge from '../components/Badge'
import WhyWrong from '../components/WhyWrong'
import { Btn, LoadError } from '../components/InteractionParts'
import { useStudent } from '../context/StudentContext'
import * as api from '../services/api'
import { openCitation } from '../services/openSource'
import { marksLabel, percentLabel, resultView, questionVerdict, canExplain, optionMark, whenLabel, sourceLabel } from '../services/quiz'
import { C } from '../interactionTheme'

const OPTION_LOOK = {
  'mine-right': { icon: 'checkmark-circle', color: C.greenDk, box: 'right', note: 'Your answer' },
  right: { icon: 'checkmark-circle-outline', color: C.greenDk, box: 'right', note: 'Correct answer' },
  'mine-wrong': { icon: 'close-circle', color: C.redDk, box: 'wrong', note: 'Your answer' },
  mine: { icon: 'radio-button-on', color: C.primary, box: 'mine', note: 'Your answer' },
  none: { icon: 'radio-button-off', color: C.gray400, box: null, note: null },
}

// One labelled part of a question's result, in its own tinted box so the parts are easy to tell apart
const BLOCK = {
  yours: { icon: 'person-circle-outline', bg: C.blueLt, bar: C.primary, fg: C.blueDk },
  right: { icon: 'checkmark-circle-outline', bg: C.greenLt, bar: C.green, fg: C.greenDk },
  marking: { icon: 'sparkles-outline', bg: C.purpleLt, bar: C.purple, fg: C.purple },
  lecturer: { icon: 'chatbubble-ellipses-outline', bg: C.orangeLt, bar: C.orange, fg: C.orangeDk },
  explain: { icon: 'bulb-outline', bg: C.gray50, bar: C.gray400, fg: C.textSub },
}

function Block({ kind, title, children, testID }) {
  const b = BLOCK[kind]
  return (
    <View style={[styles.block, { backgroundColor: b.bg, borderLeftColor: b.bar }]} testID={testID}>
      <View style={styles.blockHead}>
        <Ionicons name={b.icon} size={15} color={b.fg} />
        <Text style={[styles.blockTitle, { color: b.fg }]}>{title}</Text>
      </View>
      <Text style={styles.blockText}>{children}</Text>
    </View>
  )
}

// Where the question comes from in the course materials; opens the file at that page (a PDF in the app)
function SourceLink({ source, navigation }) {
  const { showToast } = useStudent()
  const [opening, setOpening] = useState(false)
  const label = sourceLabel(source)
  if (!source.file_url) return <Text style={styles.muted} testID="result-source-text">{label}</Text>
  const open = async () => {
    setOpening(true)
    try { await openCitation(source, navigation) } catch (e) { showToast(e.message, 'error') }
    setOpening(false)
  }
  return (
    <TouchableOpacity style={styles.source} onPress={open} disabled={opening} testID="result-source"
      accessibilityRole="button" accessibilityLabel={`Open ${label}`}>
      <Ionicons name="document-text-outline" size={18} color={C.primary} />
      <Text style={styles.sourceText}>{opening ? 'Opening…' : label}</Text>
      <Ionicons name="open-outline" size={16} color={C.primary} />
    </TouchableOpacity>
  )
}

function ResultQuestion({ q, courseId, quizId, navigation }) {
  const { showToast } = useStudent()
  const v = questionVerdict(q)
  return (
    <View style={styles.card} testID={`result-question-${q.number}`}>
      <View style={styles.qTop}>
        <View style={styles.qChips}>
          <View style={styles.qChip}><Text style={styles.qNum}>Question {q.number}</Text></View>
          {q.topic ? (
            <View style={[styles.qChip, styles.topicChip]} testID="result-question-topic">
              <Text style={[styles.qNum, styles.topicText]}>{q.topic}</Text>
            </View>
          ) : null}
        </View>
        {q.score != null ? <Text style={styles.qScore}>{Math.round(q.score * 100) / 100} / 1</Text> : null}
        {v ? <Badge variant={v.variant}>{v.label}</Badge> : null}
      </View>
      <Text style={styles.qText}>{q.text}</Text>
      <View style={styles.divider} />
      {q.type === 'mcq' ? (
        <View style={styles.options}>
          {(q.options ?? []).map(o => {
            const mark = optionMark(q, o.index)
            const look = OPTION_LOOK[mark]
            return (
              <View key={o.index} style={[styles.option, look.box && styles[`opt_${look.box}`]]}
                accessibilityLabel={`${o.text}${look.note ? `, ${look.note.toLowerCase()}` : ''}`}>
                <Ionicons name={look.icon} size={18} color={look.color} />
                <Text style={styles.optionText}>{o.text}</Text>
                {look.note ? <Text style={[styles.optionNote, { color: look.color }]}>{look.note}</Text> : null}
              </View>
            )
          })}
          {q.option_index == null ? <Text style={styles.muted}>Not answered</Text> : null}
        </View>
      ) : (
        <>
          <Block kind="yours" title="Your answer">{q.answer_text?.trim() ? q.answer_text : 'No answer'}</Block>
          {q.suggested_answer ? <Block kind="right" title="Suggested answer">{q.suggested_answer}</Block> : null}
        </>
      )}
      {q.reason ? <Block kind="marking" title="Marking">{q.reason}</Block> : null}
      {q.feedback ? <Block kind="lecturer" title="Lecturer's feedback" testID="result-feedback">{q.feedback}</Block> : null}
      {q.explanation ? <Block kind="explain" title="Explanation">{q.explanation}</Block> : null}
      {q.source ? <SourceLink source={q.source} navigation={navigation} /> : null}
      {canExplain(q) ? (
        <WhyWrong courseId={courseId} quizId={quizId} questionId={q.id}
          onOpen={c => openCitation(c, navigation).catch(e => showToast(e.message, 'error'))} />
      ) : null}
    </View>
  )
}

export default function QuizResult({ navigation, route }) {
  const { quizId } = route.params ?? {}
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const busy = useRef(false)

  const load = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    try {
      setResult(await api.getQuizResult(quizId))
      setError(null)
    } catch (e) {
      setError(e.message || "Couldn't load your result.")
    } finally {
      busy.current = false
    }
  }, [quizId])

  useFocusEffect(useCallback(() => { load() }, [load]))
  const onRefresh = async () => { setRefreshing(true); await load(); setRefreshing(false) }

  // While short answers are still being marked, look again now and then
  const pending = result?.marks?.pending_count > 0
  useEffect(() => {
    if (!pending) return undefined
    const id = setInterval(load, 15000)
    return () => clearInterval(id)
  }, [pending, load])

  const view = resultView(result)
  return (
    <View style={styles.flex}>
      <Topbar title={result?.title ?? 'Result'} sub={result?.course_code} onBack={() => navigation.goBack()} />
      <ScrollView
        contentContainerStyle={styles.body}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} />}
      >
        {error ? <LoadError title="Couldn't load your result" message={error} onRetry={load} testID="result-error" /> : null}
        {!result && !error ? <ActivityIndicator style={styles.spinner} color={C.primary} /> : null}
        {result ? (
          <View style={styles.card} testID="result-head">
            <Text style={styles.muted}>
              {result.submitted_at ? `Submitted ${whenLabel(result.submitted_at)}` : 'Not submitted yet'}
              {result.auto_submitted ? ' · when time ran out' : ''}
            </Text>
            {view.kind === 'released' && view.marks ? (
              <View style={styles.marks} testID="result-marks">
                <Text style={styles.score}>{marksLabel(result.marks)}</Text>
                <Text style={styles.percent}>{percentLabel(result.marks)}</Text>
              </View>
            ) : null}
            {pending ? (
              <Text style={styles.pending} testID="result-pending">
                {result.marks.pending_count} answer{result.marks.pending_count === 1 ? ' is' : 's are'} still being marked. The total may go up.
              </Text>
            ) : null}
            {view.kind === 'waiting' || view.kind === 'in_progress' ? (
              <View style={styles.waiting} testID="result-waiting">
                <Ionicons name="hourglass-outline" size={18} color={C.textSub} />
                <Text style={styles.waitingText}>
                  {view.kind === 'in_progress'
                    ? 'This attempt is still running.'
                    : "Your results aren't out yet."}
                </Text>
              </View>
            ) : null}
            {view.kind === 'waiting' ? <Btn label="Check again" icon="refresh" onPress={load} testID="result-refresh" /> : null}
            {view.kind === 'released' && !view.marks ? (
              <Text style={styles.muted} testID="result-no-marks">Marks aren't released yet.</Text>
            ) : null}
            {view.kind === 'released' && !view.answers ? (
              <Text style={styles.muted} testID="result-no-answers">Answers aren't released yet.</Text>
            ) : null}
          </View>
        ) : null}
        {view.kind === 'released' && view.answers
          ? (result.questions ?? []).map(q => <ResultQuestion key={q.id} q={q} courseId={result.course_id} quizId={result.quiz_id} navigation={navigation} />)
          : null}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  body: { padding: 16, paddingBottom: 40, gap: 12 },
  spinner: { marginTop: 48 },
  card: { backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 12, padding: 14, gap: 8 },
  muted: { fontSize: 13, color: C.textSub, lineHeight: 19 },
  marks: { flexDirection: 'row', alignItems: 'baseline', gap: 10, marginTop: 4 },
  score: { fontSize: 28, fontWeight: '600', color: C.text },
  percent: { fontSize: 15, fontWeight: '500', color: C.primary },
  pending: { fontSize: 13, color: C.yellowDk, backgroundColor: C.yellowLt, borderRadius: 8, padding: 10 },
  waiting: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', backgroundColor: C.gray50, borderRadius: 8, padding: 10 },
  waitingText: { flex: 1, fontSize: 13, color: C.text, lineHeight: 19 },
  qTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  qChip: { backgroundColor: C.blueLt, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  qNum: { fontSize: 12, fontWeight: '700', color: C.primary },
  qScore: { fontSize: 13, fontWeight: '700', color: C.text },
  qText: { fontSize: 15, fontWeight: '600', color: C.text, lineHeight: 22 },
  qChips: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  topicChip: { backgroundColor: C.tealLt, maxWidth: '100%' },
  topicText: { color: C.tealDk },
  divider: { height: 1, backgroundColor: C.border, marginVertical: 2 },
  options: { gap: 6 },
  option: {
    flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 9,
    borderRadius: 10, borderWidth: 1, borderColor: C.border,
  },
  opt_right: { borderColor: '#BBF7D0', backgroundColor: C.greenLt },
  opt_wrong: { borderColor: '#FECACA', backgroundColor: C.redLt },
  opt_mine: { borderColor: C.primary, backgroundColor: C.blueLt },
  optionText: { flex: 1, fontSize: 14, color: C.text },
  optionNote: { fontSize: 11, fontWeight: '600' },
  block: { borderRadius: 8, borderLeftWidth: 3, paddingHorizontal: 10, paddingVertical: 8, gap: 4 },
  blockHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  blockTitle: { fontSize: 12, fontWeight: '700' },
  blockText: { fontSize: 14, color: C.text, lineHeight: 20 },
  source: {
    flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingHorizontal: 12,
    borderRadius: 10, borderWidth: 1, borderColor: C.border,
  },
  sourceText: { flex: 1, fontSize: 13, fontWeight: '600', color: C.primary },
})
