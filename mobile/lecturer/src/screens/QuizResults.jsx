// A graded quiz's results for the lecturer (Module 6, plan-shino.md S53; FR-617–FR-619): submissions,
// average/highest/lowest, the score distribution, the most-missed questions and each question's correct
// rate; the short answers the AI wasn't sure of (and any other) to re-score with feedback; and what
// students see of their result (marks, answers, both or nothing). The server (S45/S46) works it all out;
// the page re-reads it after each change, and every few seconds while short answers are being marked.
import { useCallback, useEffect, useRef, useState } from 'react'
import { View, Text, TextInput, ScrollView, StyleSheet } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import Topbar from '../components/Topbar'
import Badge from '../components/Badge'
import { Btn, Card, IxSheet, LoadError, Loading, Muted, Stat, ixStyles } from '../components/InteractionParts'
import { Choice } from '../components/QuizParts'
import { useLecturer } from '../context/LecturerContext'
import { useWideLayout } from '../hooks/useWideLayout'
import * as api from '../services/api'
import {
  answerBadge, answerFilters, distributionBars, gradedByLabel, marksLabel, mostMissed, progressNote, questionRows,
  releaseBody, releaseState, scoreBody, scoreForm, scoreLabel, summaryStats, FEEDBACK_MAX, RELEASE_CHOICES, SCORE_STEPS,
} from '../services/quizResults'
import { C } from '../theme'

const PENDING_POLL_MS = 5000

function Bar({ share, tone = C.primary }) {
  return (
    <View style={s.track}>
      <View style={[s.fill, { width: `${Math.round(share * 100)}%`, backgroundColor: tone }]} />
    </View>
  )
}

function Distribution({ bands }) {
  const bars = distributionBars(bands)
  return (
    <View style={s.bands}>
      {bars.map(b => (
        <View key={b.key} style={s.band} testID="results-band" accessibilityLabel={`${b.label}: ${b.count}`}>
          <Text style={s.bandCount}>{b.count || ''}</Text>
          <View style={s.bandTrack}>
            <View style={[s.bandFill, { height: `${Math.round(b.share * 100)}%` }]} />
          </View>
          <Text style={s.bandLabel} numberOfLines={1}>{b.key}</Text>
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

function AnswerCard({ a, onRescore, busy }) {
  const badge = answerBadge(a.state)
  return (
    <Card style={s.answer} testID="results-answer">
      <View style={s.answerHead}>
        <Text style={ixStyles.title} numberOfLines={1}>{a.student_name}</Text>
        <Text style={s.meta}>{a.matric_no}</Text>
        <View style={s.grow} />
        <View testID="results-answer-state"><Badge variant={badge.variant}>{badge.label}</Badge></View>
      </View>
      <Text style={s.meta} numberOfLines={2}>{a.question_text}</Text>
      <Text style={s.said} testID="results-answer-text">{a.text}</Text>
      <Text style={s.meta}>Suggested answer: {a.suggested_answer}</Text>
      <View style={s.scoreRow}>
        <Text style={s.score} testID="results-answer-score">{scoreLabel(a.score)}</Text>
        <Text style={s.meta}>{gradedByLabel(a)}</Text>
      </View>
      {a.reason ? <Text style={s.reason} testID="results-answer-reason">AI: {a.reason}</Text> : null}
      {a.feedback ? <Text style={s.feedback} testID="results-answer-feedback">Your feedback: {a.feedback}</Text> : null}
      <View style={s.top}>
        <Btn kind="soft" icon="create-outline" label="Change score" onPress={onRescore} disabled={busy}
          testID="results-answer-rescore" />
      </View>
    </Card>
  )
}

function ScoreSheet({ answer, onClose, onSave }) {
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

export default function QuizResults({ navigation, route }) {
  const { quizId, title } = route.params
  const { showToast } = useLecturer()
  const wide = useWideLayout()
  const [results, setResults] = useState(null)
  const [answers, setAnswers] = useState(null)
  const [filter, setFilter] = useState('flagged')
  const [error, setError] = useState(null)
  const [choice, setChoice] = useState(null)          // release choice not saved yet
  const [busy, setBusy] = useState(null)
  const [rescoring, setRescoring] = useState(null)    // the answer in the sheet
  const seq = useRef(0)

  const load = useCallback(async () => {
    const mine = ++seq.current
    try {
      const [r, a] = await Promise.all([
        api.getQuizResults(quizId), api.getShortAnswers(quizId, filter === 'all' ? null : filter)])
      if (mine === seq.current) { setResults(r); setAnswers(a); setError(null) }
    } catch (e) {
      if (mine === seq.current) setError(e.message ?? 'Could not load the results')
    }
  }, [quizId, filter])
  useFocusEffect(useCallback(() => { load() }, [load]))

  // While short answers are being marked, look again now and then
  const pending = results?.pending_answer_count ?? 0
  useFocusEffect(useCallback(() => {
    if (!pending) return undefined
    const t = setInterval(load, PENDING_POLL_MS)
    return () => clearInterval(t)
  }, [pending, load]))

  if (!results || !answers) {
    return (
      <View style={s.flex}>
        <Topbar title="Results" sub={title} onBack={() => navigation.goBack()} />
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
  const rows = questionRows(results)
  const hasShort = results.questions.some(q => q.type === 'short')
  const note = progressNote(results)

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

  const saveScore = async (b) => {
    await api.scoreShortAnswer(quizId, rescoring.id, b.score, b.feedback)
    showToast('Score saved', 'success')
    await load()
  }

  const left = (
    <>
      <Card testID="results-summary">
        <View style={s.stats}>
          {summaryStats(results).map(st => <Stat key={st.key} label={st.label} value={st.value} testID={`results-stat-${st.key}`} />)}
        </View>
        {note ? <Text style={s.note} testID="results-note">{note}</Text> : null}
      </Card>

      <Card testID="results-release">
        <Text style={ixStyles.title}>What students see</Text>
        <Text style={s.help} testID="results-release-text">{rel.text}</Text>
        {rel.canChange ? (
          <>
            <Choice items={RELEASE_CHOICES} value={picked} onChange={setChoice} disabled={!!busy}
              testIDPrefix="results-release-choice" />
            <View style={s.top}>
              <Btn kind="primary" icon="send-outline" label={picked === 'none' ? 'Take results back' : 'Release'}
                busy={busy === 'release'} disabled={!body || !!busy} onPress={saveRelease} testID="results-release-save" />
            </View>
          </>
        ) : null}
      </Card>

      <Card testID="results-distribution">
        <Text style={ixStyles.title}>Score distribution (%)</Text>
        {results.graded_count ? <Distribution bands={results.distribution} />
          : <Muted testID="results-distribution-empty">No fully marked submissions yet.</Muted>}
      </Card>

      <Card testID="results-most-missed">
        <Text style={ixStyles.title}>Most often missed</Text>
        {missed.length ? missed.map(q => <QuestionLine key={q.id} q={q} testID="results-missed-row" />)
          : <Muted testID="results-missed-empty">No question was missed.</Muted>}
      </Card>

      <Card testID="results-questions">
        <Text style={ixStyles.title}>Correct rate by question</Text>
        {rows.map(q => <QuestionLine key={q.id} q={q} testID="results-question-row" />)}
      </Card>
    </>
  )

  const right = (
    <>
      {hasShort ? (
        <Card testID="results-short">
          <Text style={ixStyles.title}>Short answers</Text>
          <Text style={s.help}>The AI marks short answers by itself. Check the ones it wasn't sure of; you can change any score with feedback.</Text>
          <Choice items={answerFilters(answers)} value={filter} onChange={setFilter} testIDPrefix="results-filter" />
          <View style={s.top}>
            {answers.answers.length ? answers.answers.map(a => (
              <AnswerCard key={a.id} a={a} busy={!!busy} onRescore={() => setRescoring(a)} />
            )) : (
              <Muted testID="results-answers-empty">
                {filter === 'flagged' ? 'Nothing to check.' : filter === 'pending' ? 'Every short answer is marked.' : 'No short answers yet.'}
              </Muted>
            )}
          </View>
        </Card>
      ) : null}

      <Card testID="results-submissions">
        <Text style={ixStyles.title}>Submissions</Text>
        {results.submissions.length ? results.submissions.map(sub => (
          <View key={sub.student_id} style={s.subRow} testID="results-submission">
            <View style={s.grow}>
              <Text style={s.subName} numberOfLines={1}>{sub.student_name}</Text>
              <Text style={s.meta}>{sub.matric_no}{sub.auto_submitted ? ' · time ran out' : ''}</Text>
            </View>
            <Text style={s.subMarks} testID="results-submission-marks">{marksLabel(sub.marks)}</Text>
          </View>
        )) : <Muted testID="results-submissions-empty">Nobody has started the quiz yet.</Muted>}
      </Card>
    </>
  )

  return (
    <View style={s.flex}>
      <Topbar title="Results" sub={results.title} onBack={() => navigation.goBack()}
        right={<Btn kind="link" icon="refresh" label="Refresh" onPress={load} testID="results-refresh" />} />
      <ScrollView style={s.flex} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        {wide ? (
          <View style={s.columns}>
            <View style={s.col}>{left}</View>
            <View style={s.col}>{right}</View>
          </View>
        ) : <>{left}{right}</>}
      </ScrollView>
      <ScoreSheet answer={rescoring} onClose={() => setRescoring(null)} onSave={saveScore} />
    </View>
  )
}

const s = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  pad: { padding: 16, paddingBottom: 40 },
  columns: { flexDirection: 'row', gap: 16, alignItems: 'flex-start' },
  col: { flex: 1, minWidth: 0 },
  top: { marginTop: 8 },
  grow: { flex: 1, minWidth: 0 },
  help: { fontSize: 13, color: C.textSub, lineHeight: 19, marginTop: 4, marginBottom: 10 },
  note: { fontSize: 12, color: C.textSub, marginTop: 10 },
  stats: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 },
  meta: { fontSize: 12, color: C.textSub, marginTop: 2 },
  multi: { minHeight: 72 },
  track: { height: 6, borderRadius: 3, backgroundColor: C.gray100, overflow: 'hidden', marginTop: 6 },
  fill: { height: 6, borderRadius: 3 },
  bands: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, marginTop: 10 },
  band: { flex: 1, alignItems: 'center', minWidth: 0 },
  bandCount: { fontSize: 11, color: C.textSub, height: 14 },
  bandTrack: { width: '100%', height: 80, justifyContent: 'flex-end', backgroundColor: C.gray50, borderRadius: 4 },
  bandFill: { width: '100%', backgroundColor: C.primary, borderRadius: 4 },
  bandLabel: { fontSize: 10, color: C.textHint, marginTop: 4 },
  qRow: { paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.border, marginTop: 6 },
  qHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  qNum: { fontSize: 12, fontWeight: '600', color: C.textSub },
  qText: { flex: 1, minWidth: 0, fontSize: 13, color: C.text },
  qRate: { fontSize: 13, fontWeight: '600', color: C.greenDk },
  qRateMissed: { color: C.orangeDk },
  answer: { marginBottom: 10 },
  answerHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  said: { fontSize: 14, color: C.text, marginTop: 8, marginBottom: 4, lineHeight: 20 },
  scoreRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 6, flexWrap: 'wrap' },
  score: { fontSize: 15, fontWeight: '600', color: C.text },
  reason: { fontSize: 12, color: C.textSub, marginTop: 4, fontStyle: 'italic' },
  feedback: { fontSize: 12, color: C.blueDk, marginTop: 4 },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.border, marginTop: 6 },
  subName: { fontSize: 13, fontWeight: '500', color: C.text },
  subMarks: { fontSize: 13, color: C.text },
})
