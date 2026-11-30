// One quiz, as the lecturer reviews it (Module 6, plan-shino.md S50, FR-601–FR-606): the settings read
// from the prompt, every question with its type, topic, source and "From material"/"Extended" label,
// and the review actions: edit, delete, move, regenerate, add, approve, refine with a further prompt,
// then publish (approved questions only). A published quiz is read-only and can be closed or taken
// back to a draft. Every action answers with the whole quiz, which replaces what is shown.
import { useCallback, useRef, useState } from 'react'
import { View, Text, TextInput, ScrollView, StyleSheet } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import Topbar from '../components/Topbar'
import Badge from '../components/Badge'
import { Btn, Card, LoadError, Loading, Muted, ixStyles } from '../components/InteractionParts'
import { QuestionCard, QuestionSheet, RegenerateSheet, SettingsCard, SettingsSheet } from '../components/QuizParts'
import { useLecturer } from '../context/LecturerContext'
import * as api from '../services/api'
import { moveId, publishState, statusBadge, PROMPT_MAX } from '../services/quiz'
import { C } from '../theme'

export default function QuizEditor({ navigation, route }) {
  const { quizId, drafted } = route.params
  const { showToast } = useLecturer()
  const [quiz, setQuiz] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null)              // the running action's key
  const [sheet, setSheet] = useState(null)            // { kind: 'settings' | 'question' | 'regenerate', question? }
  const [refinePrompt, setRefinePrompt] = useState('')
  const [refineError, setRefineError] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState(null)   // question id waiting for a second tap
  const seq = useRef(0)

  const load = useCallback(async () => {
    const mine = ++seq.current
    try {
      const q = await api.getQuiz(quizId)
      if (mine === seq.current) { setQuiz(q); setError(null) }
    } catch (e) {
      if (mine === seq.current) setError(e.message ?? 'Could not load the quiz')
    }
  }, [quizId])
  useFocusEffect(useCallback(() => { load() }, [load]))

  // Run one change; its reply (the whole quiz) is shown. Errors go to a toast unless `quiet`, and are
  // re-thrown for the sheets, which show them inline.
  const run = async (key, call, { done, quiet } = {}) => {
    setBusy(key)
    try {
      const next = await call()
      seq.current += 1                                // an older read must not overwrite this
      if (next) setQuiz(next)
      if (done) showToast(done, 'success')
      return next
    } catch (e) {
      if (!quiet) showToast(e.message ?? 'Something went wrong', 'error')
      if (e.status === 409) load()                    // changed elsewhere: show what is there now
      throw e
    } finally { setBusy(null) }
  }
  const act = (key, call, opts) => run(key, call, opts).catch(() => {})

  if (!quiz) {
    return (
      <View style={styles.flex}>
        <Topbar title="Quiz" onBack={() => navigation.goBack()} />
        <View style={styles.pad}>
          {error ? <LoadError message={error} onRetry={load} testID="quiz-editor-error" /> : <Loading text="Loading the quiz…" />}
        </View>
      </View>
    )
  }

  const editable = quiz.status === 'draft'
  const status = statusBadge(quiz.status)
  const pub = publishState(quiz)
  const ids = quiz.questions.map(q => q.id)
  const unapproved = quiz.questions.filter(q => !q.approved).map(q => q.id)

  const refine = async () => {
    const text = refinePrompt.trim()
    if (!text) { setRefineError('Say what to change, e.g. "make question 3 harder".'); return }
    setRefineError(null)
    try {
      await run('refine', () => api.refineQuiz(quiz.id, text), { done: 'Draft updated', quiet: true })
      setRefinePrompt('')
    } catch (e) {
      setRefineError(e.message ?? 'The AI could not change the draft')
    }
  }

  const remove = (q) => {
    if (confirmDelete !== q.id) { setConfirmDelete(q.id); return }
    setConfirmDelete(null)
    act(`delete-${q.id}`, () => api.deleteQuizQuestion(quiz.id, q.id), { done: 'Question deleted' })
  }

  const deleteDraft = () => {
    if (confirmDelete !== 'quiz') { setConfirmDelete('quiz'); return }
    setConfirmDelete(null)
    run('delete-quiz', () => api.deleteQuiz(quiz.id), { done: 'Draft deleted' })
      .then(() => navigation.goBack()).catch(() => {})
  }

  return (
    <View style={styles.flex}>
      <Topbar title={quiz.title} sub={`${quiz.course_code} · ${quiz.question_count} questions`} onBack={() => navigation.goBack()}
        right={<View testID="quiz-status"><Badge variant={status.variant}>{status.label}</Badge></View>} />
      <ScrollView style={styles.flex} contentContainerStyle={styles.pad} keyboardShouldPersistTaps="handled">
        {drafted && editable ? (
          <Card style={styles.note} testID="quiz-drafted-note">
            <Text style={styles.noteText}>
              The AI drafted this quiz and filled in the settings from your prompt. Check both, approve the questions
              you want, then publish. Only approved questions are published.
            </Text>
          </Card>
        ) : null}

        <SettingsCard quiz={quiz} editable={editable} onEdit={() => setSheet({ kind: 'settings' })} />

        <View style={styles.listHead}>
          <Text style={ixStyles.title} testID="quiz-approved-count">
            Questions · {quiz.questions.length - unapproved.length} of {quiz.questions.length} approved
          </Text>
          {editable && unapproved.length ? (
            <Btn kind="soft" tone="green" icon="checkmark-done-outline" label="Approve all" busy={busy === 'approve-all'}
              disabled={!!busy} testID="quiz-approve-all"
              onPress={() => act('approve-all', () => api.approveQuizQuestions(quiz.id, unapproved, true))} />
          ) : null}
        </View>

        {!quiz.questions.length ? <Muted testID="quiz-no-questions">No questions yet. Add one, or ask the AI below.</Muted> : null}
        {quiz.questions.map((q, i) => (
          <View key={q.id}>
            <QuestionCard
              q={q} n={i + 1} total={quiz.questions.length} editable={editable} busy={!!busy}
              onApprove={() => act(`approve-${q.id}`, () => api.approveQuizQuestions(quiz.id, [q.id], !q.approved))}
              onEdit={() => setSheet({ kind: 'question', question: q })}
              onRegenerate={() => setSheet({ kind: 'regenerate', question: q })}
              onMove={(d) => act(`move-${q.id}`, () => api.reorderQuizQuestions(quiz.id, moveId(ids, q.id, d)))}
              onDelete={() => remove(q)}
            />
            {confirmDelete === q.id ? (
              <Text style={styles.confirm} testID="quiz-q-delete-confirm">Tap Delete again to delete question {i + 1}.</Text>
            ) : null}
          </View>
        ))}

        {editable ? (
          <>
            <Btn icon="add" label="Add a question" onPress={() => setSheet({ kind: 'question', question: null })}
              disabled={!!busy} testID="quiz-add-question" />

            <Card style={styles.refine} testID="quiz-refine">
              <Text style={ixStyles.title}>Ask the AI to change the draft</Text>
              <Text style={styles.help}>For example "make question 3 harder" or "add two questions on test oracles".</Text>
              <TextInput style={[ixStyles.input, styles.multi]} multiline value={refinePrompt} onChangeText={setRefinePrompt}
                maxLength={PROMPT_MAX} editable={busy !== 'refine'} testID="quiz-refine-input" textAlignVertical="top" />
              {refineError ? <Text style={[ixStyles.formError, styles.top]} testID="quiz-refine-error">{refineError}</Text> : null}
              <View style={styles.top}>
                <Btn kind="soft" icon="sparkles-outline" label="Refine with AI" onPress={refine} busy={busy === 'refine'}
                  disabled={!!busy} testID="quiz-refine-go" />
              </View>
            </Card>

            <Card testID="quiz-publish-card">
              <Text style={ixStyles.title}>Publish</Text>
              {pub.hint ? <Text style={styles.help} testID="quiz-publish-hint">{pub.hint}</Text> : null}
              <Btn kind="primary" icon="send-outline" label="Publish to students" wide busy={busy === 'publish'}
                disabled={!pub.canPublish || !!busy} testID="quiz-publish"
                onPress={() => act('publish', () => api.publishQuiz(quiz.id), { done: 'Quiz published. Students were notified.' })} />
            </Card>

            <View style={styles.deleteRow}>
              <Btn kind="link" tone="red" icon="trash-outline" label={confirmDelete === 'quiz' ? 'Tap again to delete the draft' : 'Delete draft'}
                disabled={!!busy} testID="quiz-delete" onPress={deleteDraft} />
            </View>
          </>
        ) : (
          <Card testID="quiz-published-card">
            {quiz.type === 'game' ? (
              <View style={styles.host}>
                <Btn kind="primary" tone="orange" icon="game-controller-outline" wide testID="quiz-host"
                  label={quiz.status === 'published' ? 'Host live game' : 'See the game'}
                  disabled={!!busy} onPress={() => navigation.navigate('QuizHost', { quizId: quiz.id, title: quiz.title })} />
              </View>
            ) : (
              <View style={styles.host}>
                <Btn kind="primary" icon="bar-chart-outline" wide testID="quiz-results" label="See results"
                  disabled={!!busy} onPress={() => navigation.navigate('QuizResults', { quizId: quiz.id, title: quiz.title })} />
              </View>
            )}
            <Text style={styles.help}>
              {quiz.status === 'published'
                ? 'Students can see this quiz. Its questions can no longer be edited here; take it back to a draft to change them (only before anyone has attempted it).'
                : 'This quiz is closed.'}
            </Text>
            <View style={ixStyles.wrap}>
              {quiz.status === 'published' ? (
                <Btn kind="soft" tone="orange" icon="lock-closed-outline" label="Close now" busy={busy === 'close'} disabled={!!busy}
                  testID="quiz-close" onPress={() => act('close', () => api.closeQuiz(quiz.id), { done: 'Quiz closed' })} />
              ) : null}
              <Btn icon="arrow-undo-outline" label="Back to draft" busy={busy === 'unpublish'} disabled={!!busy}
                testID="quiz-unpublish" onPress={() => act('unpublish', () => api.unpublishQuiz(quiz.id), { done: 'Quiz is a draft again' })} />
            </View>
          </Card>
        )}
      </ScrollView>

      <SettingsSheet visible={sheet?.kind === 'settings'} quiz={quiz} onClose={() => setSheet(null)}
        onSave={(body) => run('settings', () => api.updateQuiz(quiz.id, body), { done: 'Settings saved', quiet: true })} />
      <QuestionSheet visible={sheet?.kind === 'question'} original={sheet?.question ?? null} onClose={() => setSheet(null)}
        onSave={(body) => sheet?.question
          ? run('edit', () => api.editQuizQuestion(quiz.id, sheet.question.id, body), { done: 'Question saved', quiet: true })
          : run('add', () => api.addQuizQuestion(quiz.id, body), { done: 'Question added', quiet: true })} />
      <RegenerateSheet visible={sheet?.kind === 'regenerate'} question={sheet?.question} onClose={() => setSheet(null)}
        onRegenerate={(instruction) => run('regenerate',
          () => api.regenerateQuizQuestion(quiz.id, sheet.question.id, instruction), { done: 'New question written', quiet: true })} />
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  pad: { padding: 16, paddingBottom: 40 },
  top: { marginTop: 8 },
  note: { backgroundColor: C.blueLt, borderColor: C.blueLt },
  noteText: { fontSize: 13, color: C.blueDk, lineHeight: 19 },
  listHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginVertical: 8, flexWrap: 'wrap' },
  help: { fontSize: 13, color: C.textSub, lineHeight: 19, marginTop: 4, marginBottom: 10 },
  multi: { minHeight: 64 },
  refine: { marginTop: 12 },
  deleteRow: { alignItems: 'center' },
  host: { marginBottom: 8 },
  confirm: { fontSize: 12, color: C.redDk, marginTop: -6, marginBottom: 10 },
})
