// Live results of a graded quiz (Module 6, plan-shino.md S53; FR-616, FR-617).
// The "Live results" card comes first (in progress, submitted, average
// score; highest/lowest, the quiz's status and Release results / Close now / Back to draft), then the two
// tabs under it:
//   Student attempts — every student's attempt; tapping one opens QuizAttempt (every question of it).
//   Questions        — the score distribution, the most missed, and each question with its options (the
//                      right one green, how many chose each) and correct rate.
// The server (S45/S46) works it all out; the page re-reads it every few seconds while the quiz is open
// or short answers are being marked, and after each change.
import { useCallback, useEffect, useRef, useState } from 'react'
import { View, Text, TextInput, ScrollView, StyleSheet, TouchableOpacity } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect } from '@react-navigation/native'
import Topbar from '../components/Topbar'
import Badge from '../components/Badge'
import { Btn, Card, IxSheet, LoadError, Loading, Muted, ixStyles } from '../components/InteractionParts'
import { QuizSection } from '../components/QuizKit'
import { Choice } from '../components/QuizParts'
import { useLecturer } from '../context/LecturerContext'
import * as api from '../services/api'
import {
  attemptBadge, attemptScore, attemptState, distributionBars,
  liveCells, marksLabel, mostMissed, progressNote, questionRows,
  releaseBody, releaseState, scoreBody, scoreForm, summaryStats, FEEDBACK_MAX, RELEASE_CHOICES, SCORE_STEPS,
} from '../services/quizResults'
import { quizPhase, phaseBadge, shownTime } from '../services/quiz'
import { C } from '../interactionTheme'

const POLL_MS = 5000

function Bar({ share, tone = C.primary }) {
  return (
    <View style={s.track}>
      <View style={[s.fill, { width: `${Math.round(share * 100)}%`, backgroundColor: tone }]} />
    </View>
  )
}

// Only the score ranges some student is in, as horizontal bars: "50–60%  ███  2 students"
function Distribution({ bands }) {
  const bars = distributionBars(bands).filter(b => b.count > 0)
  return (
    <View style={s.bands}>
      {bars.map(b => (
        <View key={b.key} style={s.band} testID="results-band" accessibilityLabel={`${b.label}: ${b.count}`}>
          <Text style={s.bandLabel}>{b.label}</Text>
          <View style={s.bandTrack}>
            <View style={[s.bandFill, { width: `${Math.max(4, Math.round(b.share * 100))}%` }]} />
          </View>
          <Text style={s.bandCount}>{b.count} student{b.count === 1 ? '' : 's'}</Text>
        </View>
      ))}
    </View>
  )
}

function QuestionLine({ q, testID }) {
  return (
    <View style={s.qRow} testID={testID}>
      <View style={s.qHead}>
        <Text style={s.qNum}>Q{q.number}</Text>
        <Text style={s.qText} numberOfLines={2}>{q.text}</Text>
        <Text style={[s.qRate, q.missed && s.qRateMissed]} testID={`${testID}-rate`}>{q.rate}</Text>
      </View>
      <Bar share={q.share} tone={q.missed ? C.orange : C.green} />
      <Text style={s.meta}>{[q.type, q.topic, q.counts].filter(Boolean).join(' · ')}</Text>
    </View>
  )
}


export function ScoreSheet({ answer, onClose, onSave }) {
  const [form, setForm] = useState({ score: null, feedback: '' })
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  // Filled when the sheet opens only, so a re-read behind it never wipes what is being typed
  useEffect(() => { if (answer) { setForm(scoreForm(answer)); setError(null) } }, [answer?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    const { body, error: err } = scoreBody(form)
    if (err) { setError(err); return }
    setBusy(true)
    try {
      await onSave(body)
      onClose()
    } catch (e) {
      setError(e.message ?? 'Could not save the score')
    } finally { setBusy(false) }
  }
  return (
    <IxSheet visible={!!answer} title="Change the score" onClose={onClose} testID="results-score-sheet">
      {answer ? (
        <View>
          <Text style={ixStyles.title}>{answer.student_name}</Text>
          <Text style={[s.meta, s.top]}>{answer.question_text}</Text>
          <Text style={s.said}>{answer.text}</Text>
          <Text style={s.meta}>Suggested answer: {answer.suggested_answer}</Text>
          {answer.reason ? <Text style={s.reason}>AI: {answer.reason}</Text> : null}
          <Text style={[ixStyles.label, s.top]}>Score (share of the question's mark)</Text>
          <Choice items={SCORE_STEPS.map(v => ({ key: v, label: String(v) }))} value={form.score} disabled={busy}
            onChange={(v) => setForm(f => ({ ...f, score: v }))} testIDPrefix="results-score" />
          <Text style={[ixStyles.label, s.top]}>Feedback for the student</Text>
          <TextInput style={[ixStyles.input, s.multi]} multiline value={form.feedback} maxLength={FEEDBACK_MAX}
            onChangeText={(t) => setForm(f => ({ ...f, feedback: t }))} editable={!busy} textAlignVertical="top"
            testID="results-score-feedback" />
          {error ? <Text style={[ixStyles.formError, s.top]} testID="results-score-error">{error}</Text> : null}
          <View style={s.top}>
            <Btn kind="primary" icon="checkmark" label="Save score" wide busy={busy} onPress={save} testID="results-score-save" />
          </View>
        </View>
      ) : null}
    </IxSheet>
  )
}

function Tab({ on, icon, label, onPress, testID }) {
  return (
    <TouchableOpacity style={[s.tabBtn, on && s.tabBtnOn]} onPress={onPress} testID={testID} accessibilityRole="tab"
      accessibilityState={{ selected: on }}>
      <Ionicons name={icon} size={16} color={on ? C.primary : C.textSub} />
      <Text style={[s.tabText, on && s.tabTextOn]}>{label}</Text>
    </TouchableOpacity>
  )
}

// One question as the class answered it: the options with the right one green and how many chose each
function QuestionResult({ q, row, detail }) {
  const counts = q.option_counts ?? []
  return (
    <QuizSection tint={q.type === 'mcq' ? 'blue' : 'purple'} testID="results-question-row"
      badge={`Q${q.number} · ${q.type === 'mcq' ? 'MCQ' : 'Short answer'}`}
      right={<Text style={[s.qRate, row.missed && s.qRateMissed]} testID="results-question-row-rate">{row.rate}</Text>}>
      <Text style={s.questionText}>{q.text}</Text>
      {q.type === 'mcq' && detail?.options ? (
        <View style={s.optionsList}>
          {detail.options.map((o, i) => {
            const right = i === detail.answer
            return (
              <View key={i} style={[s.optionItem, right && s.optionItemRight]}>
                <View style={[s.letter, right && s.letterRight]}>
                  <Text style={[s.letterText, right && s.letterTextRight]}>{String.fromCharCode(65 + i)}</Text>
                </View>
                <Text style={[s.optionText, right && s.optionTextRight]}>{o}</Text>
                <Text style={s.chose}>{counts[i] ?? 0} chose</Text>
                {right ? <Ionicons name="checkmark-circle" size={16} color={C.green} /> : null}
              </View>
            )
          })}
        </View>
      ) : detail?.suggested_answer ? (
        <View style={s.idealBox}>
          <Text style={s.idealLabel}>Ideal answer (grading reference)</Text>
          <Text style={s.idealText}>{detail.suggested_answer}</Text>
        </View>
      ) : null}
      <Bar share={row.share} tone={row.missed ? C.orange : C.green} />
      <Text style={s.meta}>{[q.topic && `Topic: ${q.topic}`, row.counts].filter(Boolean).join(' · ')}</Text>
    </QuizSection>
  )
}

export default function QuizResults({ navigation, route }) {
  const { quizId, title } = route.params
  const { showToast } = useLecturer()
  const [quiz, setQuiz] = useState(null)
  const [results, setResults] = useState(null)
  const [tab, setTab] = useState('attempts')
  const [error, setError] = useState(null)
  const [choice, setChoice] = useState(null)          // release choice not saved yet
  const [releaseOpen, setReleaseOpen] = useState(false)
  const [busy, setBusy] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const seq = useRef(0)

  const load = useCallback(async () => {
    const mine = ++seq.current
    try {
      const [q, r] = await Promise.all([api.getQuiz(quizId), api.getQuizResults(quizId)])
      if (mine === seq.current) { setQuiz(q); setResults(r); setError(null) }
    } catch (e) {
      if (mine === seq.current) setError(e.message ?? 'Could not load the results')
    }
  }, [quizId])
  useFocusEffect(useCallback(() => { load() }, [load]))

  // Live: look again now and then while students can answer or short answers are being marked
  const live = results ? results.status === 'published' || results.pending_answer_count > 0 : false
  useFocusEffect(useCallback(() => {
    if (!live) return undefined
    const t = setInterval(load, POLL_MS)
    return () => clearInterval(t)
  }, [live, load]))

  const header = (
    <Topbar title="Live Results" sub={quiz ? `${quiz.course_code} · ${quiz.title}` : title} onBack={() => navigation.goBack()}
      right={
        <TouchableOpacity style={s.refresh} onPress={load} testID="results-refresh" accessibilityRole="button" accessibilityLabel="Refresh">
          <Ionicons name="refresh-outline" size={18} color={C.primary} />
        </TouchableOpacity>
      } />
  )

  if (!results || !quiz) {
    return (
      <View style={s.flex}>
        {header}
        <View style={s.pad}>
          {error ? <LoadError message={error} onRetry={load} testID="results-error" /> : <Loading text="Loading the results…" />}
        </View>
      </View>
    )
  }

  const rel = releaseState(results)
  const picked = choice ?? rel.now
  const body = releaseBody(picked, results)
  const missed = mostMissed(results)
  const rows = new Map(questionRows(results).map(r => [r.id, r]))
  const details = new Map(quiz.questions.map(q => [q.id, q]))
  const [, , highest, lowest] = summaryStats(results)
  const note = progressNote(results)
  const phase = phaseBadge(quizPhase(quiz))

  const saveRelease = async () => {
    if (!body) return
    setBusy('release')
    try {
      await api.setQuizRelease(quizId, body.marks, body.answers)
      setChoice(null)
      showToast(body.marks || body.answers ? 'Results released to students' : 'Results taken back', 'success')
      await load()
    } catch (e) {
      showToast(e.message ?? 'Could not change the release', 'error')
      if (e.status === 409) { setChoice(null); load() }
    } finally { setBusy(null) }
  }


  const twice = (key, go) => {
    if (confirm !== key) { setConfirm(key); return }
    setConfirm(null)
    go()
  }
  const closeNow = () => twice('close', async () => {
    setBusy('close')
    try { await api.closeQuiz(quizId); showToast('Quiz closed', 'success'); await load() }
    catch (e) { showToast(e.message ?? 'Could not close the quiz', 'error') }
    finally { setBusy(null) }
  })
  const toDraft = () => twice('draft', async () => {
    setBusy('draft')
    try {
      await api.unpublishQuiz(quizId)
      showToast('Quiz is a draft again', 'success')
      navigation.replace('CreateQuiz', { quizId })
    } catch (e) { showToast(e.message ?? 'Could not take the quiz back', 'error'); setBusy(null) }
  })

  const NUM = { text: C.text, green: C.green, orange: C.orange, sub: C.textSub }

  return (
    <View style={s.flex}>
      {header}

      <ScrollView style={s.flex} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        {/* Live results: the numbers first, in sight on both tabs */}
        <QuizSection tint="blue" badge="Live results" testID="results-summary"
          right={results.in_progress_count
            ? <Badge variant="blue" dot>{results.in_progress_count} answering now</Badge>
            : <Badge variant="green" dot>{results.submitted_count} submitted</Badge>}>
          <View style={s.summaryRow}>
            {liveCells(results).map(c => (
              <View key={c.key} style={s.summaryCell}>
                <Text style={[s.summaryNum, { color: NUM[c.tone] }]} testID={`results-stat-${c.key}`}>{c.value}</Text>
                <Text style={s.summaryLbl}>{c.label}</Text>
              </View>
            ))}
          </View>
          <Text style={s.hint}>
            Highest <Text style={s.hintStrong} testID="results-stat-highest">{highest.value}</Text>
            {'  ·  '}Lowest <Text style={s.hintStrong} testID="results-stat-lowest">{lowest.value}</Text>
            {note ? `  ·  ${note}` : ''}
          </Text>
          <View style={s.statusRow}>
            <View style={s.statusPill} testID="quiz-status">
              <View style={[s.dot, { backgroundColor: phase.dot === 'green' ? C.green : phase.dot === 'blue' ? C.primary : C.gray500 }]} />
              <Text style={s.statusText}>{phase.label}</Text>
            </View>
            <Text style={s.statusMeta} numberOfLines={1}>
              {quiz.closes_at ? `closes ${shownTime(quiz.closes_at)}` : quiz.status === 'published' ? 'open until you close it' : ''}
              {live ? ' · updating live' : ''}
            </Text>
            <View style={s.grow} />
            <Btn kind="soft" tone="green" icon="send-outline" label="Release results" disabled={!!busy}
              onPress={() => { setChoice(null); setReleaseOpen(true) }} testID="results-release-open" />
            {quiz.status === 'published' ? (
              <Btn kind="soft" tone="orange" icon="lock-closed-outline" label={confirm === 'close' ? 'Tap to confirm' : 'Close now'}
                busy={busy === 'close'} disabled={!!busy} onPress={closeNow} testID="quiz-close" />
            ) : null}
            {!results.submitted_count && !results.in_progress_count ? (
              <Btn kind="soft" tone="gray" icon="arrow-undo-outline" label={confirm === 'draft' ? 'Tap to confirm' : 'Back to draft'}
                busy={busy === 'draft'} disabled={!!busy} onPress={toDraft} testID="quiz-unpublish" />
            ) : null}
          </View>
        </QuizSection>

        <View style={s.tabBar}>
          <Tab on={tab === 'attempts'} icon="people-outline" label={`Student attempts (${results.submissions.length})`}
            onPress={() => setTab('attempts')} testID="results-tab-attempts" />
          <Tab on={tab === 'questions'} icon="help-circle-outline" label={`Questions (${results.questions.length})`}
            onPress={() => setTab('questions')} testID="results-tab-questions" />
        </View>

        {tab === 'attempts' ? (
          <>
            <Text style={s.listTitle}>Attempts</Text>
            <View style={s.list} testID="results-submissions">
              {results.submissions.length ? results.submissions.map((sub, i) => {
                const st = attemptState(sub)
                const b = attemptBadge(st)
                return (
                  <TouchableOpacity key={sub.student_id} style={[s.row, i > 0 && s.rowBorder]} testID="results-submission"
                    onPress={() => navigation.navigate('QuizAttempt', { quizId, studentId: sub.student_id, name: sub.student_name })}>
                    <View style={s.grow}>
                      <Text style={s.rowStudent} numberOfLines={1}>{sub.student_name}</Text>
                      <Text style={s.rowMeta}>
                        {sub.matric_no}{sub.auto_submitted ? ' · auto-submitted when time ran out' : ''}
                      </Text>
                      <Text style={s.rowMeta} testID="results-submission-marks">{marksLabel(sub.marks)}</Text>
                    </View>
                    <View style={s.rowRight}>
                      <Badge variant={b.variant} dot>{b.label}</Badge>
                      <Text style={s.rowScore}>{attemptScore(sub)}</Text>
                    </View>
                  </TouchableOpacity>
                )
              }) : (
                <View style={s.empty} testID="results-submissions-empty">
                  <Ionicons name="people-outline" size={32} color={C.textHint} />
                  <Text style={s.emptyText}>No attempts yet</Text>
                  <Text style={s.emptySub}>Students take the quiz from the student app; this page updates by itself.</Text>
                </View>
              )}
            </View>
          </>
        ) : (
          <>
            <QuizSection tint="blue" badge="Score distribution" testID="results-distribution">
              {results.graded_count ? <Distribution bands={results.distribution} />
                : <Muted testID="results-distribution-empty">No fully marked submissions yet.</Muted>}
            </QuizSection>
            <QuizSection tint="orange" badge="Most often missed" testID="results-most-missed">
              {missed.length ? missed.map(q => <QuestionLine key={q.id} q={q} testID="results-missed-row" />)
                : <Muted testID="results-missed-empty">No question was missed.</Muted>}
            </QuizSection>
            {results.questions.map(q => <QuestionResult key={q.id} q={q} row={rows.get(q.id)} detail={details.get(q.id)} />)}
          </>
        )}
      </ScrollView>

      {/* What students see of their result (FR-616) */}
      <IxSheet visible={releaseOpen} title="Release results" onClose={() => setReleaseOpen(false)} testID="results-release">
        <Text style={s.help} testID="results-release-text">{rel.text}</Text>
        {rel.canChange ? (
          <>
            <Choice items={RELEASE_CHOICES} value={picked} onChange={setChoice} disabled={!!busy} testIDPrefix="results-release-choice" />
            <View style={s.top}>
              <Btn kind="primary" tone="green" icon="send-outline" label={picked === 'none' ? 'Take results back' : 'Release'} wide
                busy={busy === 'release'} disabled={!body || !!busy} onPress={saveRelease} testID="results-release-save" />
            </View>
          </>
        ) : null}
      </IxSheet>
    </View>
  )
}

const s = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  pad: { padding: 16, paddingBottom: 40 },
  top: { marginTop: 8 },
  grow: { flex: 1, minWidth: 0 },
  refresh: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', marginRight: -13 },
  help: { fontSize: 13, color: C.textSub, lineHeight: 19, marginBottom: 10 },
  note: { fontSize: 12, color: C.textSub, marginTop: 6 },
  counter: { fontSize: 11, color: C.textHint, fontWeight: '600' },
  meta: { fontSize: 12, color: C.textSub, marginTop: 2 },
  multi: { minHeight: 72 },
  summaryRow: { flexDirection: 'row', gap: 10 },
  summaryCell: { flex: 1, alignItems: 'center' },
  summaryNum: { fontSize: 22, fontWeight: '800', color: C.text },
  summaryLbl: { fontSize: 11, color: C.textSub, marginTop: 2, textAlign: 'center' },
  hint: { fontSize: 12, color: C.textHint, marginTop: 10 },
  hintStrong: { fontWeight: '700', color: C.textSub },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 6 },
  filterPill: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 14, backgroundColor: C.gray100, borderWidth: 1, borderColor: C.border },
  filterPillOn: { backgroundColor: C.primary, borderColor: C.primary },
  filterText: { fontSize: 12, fontWeight: '700', color: C.textSub },
  filterTextOn: { color: '#fff' },
  listTitle: { fontSize: 15, fontWeight: '700', color: C.text, marginTop: 8, marginBottom: 8 },
  listSub: { fontSize: 12, fontWeight: '400', color: C.textSub },
  list: { backgroundColor: C.card, borderRadius: 12, borderWidth: 1, borderColor: C.border, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 12 },
  rowBorder: { borderTopWidth: 1, borderTopColor: C.border },
  rowStudent: { fontSize: 14, fontWeight: '700', color: C.text },
  rowMeta: { fontSize: 11, color: C.textHint, marginTop: 2 },
  rowRight: { alignItems: 'flex-end', minWidth: 110, gap: 4 },
  rowScore: { fontSize: 15, fontWeight: '800', color: C.text },
  emptySub: { fontSize: 13, color: C.textSub, textAlign: 'center' },
  statusRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  statusPill: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: C.gray100, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  statusText: { fontSize: 12, fontWeight: '700', color: C.text },
  statusMeta: { fontSize: 12, color: C.textSub, flexShrink: 1 },
  tabBar: {
    flexDirection: 'row', backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 12,
    overflow: 'hidden', marginBottom: 12,
  },
  tabBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 48,
    borderBottomWidth: 2, borderBottomColor: 'transparent',
  },
  tabBtnOn: { borderBottomColor: C.primary },
  tabText: { fontSize: 13, fontWeight: '700', color: C.textSub },
  tabTextOn: { color: C.primary },
  empty: { alignItems: 'center', paddingVertical: 24, gap: 6 },
  emptyText: { fontSize: 14, fontWeight: '700', color: C.text },
  track: { height: 6, borderRadius: 3, backgroundColor: C.gray100, overflow: 'hidden', marginTop: 6 },
  fill: { height: 6, borderRadius: 3 },
  bands: { gap: 8, marginTop: 2 },
  band: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  bandLabel: { width: 70, fontSize: 12, fontWeight: '600', color: C.textSub },
  bandTrack: { flex: 1, height: 12, backgroundColor: C.gray100, borderRadius: 6, overflow: 'hidden' },
  bandFill: { height: 12, backgroundColor: C.primary, borderRadius: 6 },
  bandCount: { width: 76, fontSize: 12, color: C.text, textAlign: 'right' },
  qRow: { paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.border, marginTop: 6 },
  qHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  qNum: { fontSize: 12, fontWeight: '600', color: C.textSub },
  qText: { flex: 1, minWidth: 0, fontSize: 13, color: C.text },
  qRate: { fontSize: 13, fontWeight: '800', color: C.greenDk },
  qRateMissed: { color: C.orangeDk },
  questionText: { fontSize: 14, fontWeight: '700', color: C.text, marginBottom: 10, lineHeight: 20 },
  optionsList: { gap: 6, marginBottom: 4 },
  optionItem: {
    flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.gray50, borderRadius: 8, padding: 8,
    borderWidth: 1, borderColor: C.border,
  },
  optionItemRight: { backgroundColor: C.greenLt, borderColor: C.green },
  letter: { width: 24, height: 24, borderRadius: 12, backgroundColor: C.gray100, alignItems: 'center', justifyContent: 'center' },
  letterRight: { backgroundColor: C.green },
  letterText: { fontSize: 11, fontWeight: '800', color: C.text },
  letterTextRight: { color: '#fff' },
  optionText: { fontSize: 13, color: C.text, flex: 1 },
  optionTextRight: { color: C.greenDk, fontWeight: '700' },
  chose: { fontSize: 11, color: C.textSub },
  idealBox: { backgroundColor: C.gray50, borderRadius: 8, padding: 10, marginBottom: 4, borderLeftWidth: 3, borderLeftColor: C.purple },
  idealLabel: { fontSize: 11, fontWeight: '800', color: C.purpleDk, marginBottom: 4 },
  idealText: { fontSize: 13, color: C.text, lineHeight: 18 },
  answer: { marginBottom: 10 },
  answerHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  said: { fontSize: 14, color: C.text, marginTop: 8, marginBottom: 4, lineHeight: 20 },
  scoreRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 6, flexWrap: 'wrap' },
  score: { fontSize: 15, fontWeight: '600', color: C.text },
  reason: { fontSize: 12, color: C.textSub, marginTop: 4, fontStyle: 'italic' },
  feedback: { fontSize: 12, color: C.blueDk, marginTop: 4 },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, borderTopWidth: 1, borderTopColor: C.border },
  subRight: { alignItems: 'flex-end', gap: 4 },
  subName: { fontSize: 14, fontWeight: '700', color: C.text },
  subMarks: { fontSize: 13, fontWeight: '700', color: C.text },
})
