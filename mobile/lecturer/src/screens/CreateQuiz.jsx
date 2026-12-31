// Create quiz (Module 6, FR-601–FR-606), on one page.
// One page, top to bottom:
//   Build questions  — "Draft with AI" (a sheet: class, materials synced from Moodle, the lecturer's
//                       message and a level; once there are questions it asks the AI to add to or change the draft,
//                       and the last AI change can be undone)
//                       and "Add question manually", side by side in their own colours.
//   Review questions — every question with coloured Approve / Edit / Regenerate / move / Delete buttons.
//   Quiz details     — title, type, timer, open and close (calendar picker), shuffle, what students see.
//   Finish           — the classes to publish to, "Save as draft" and "Publish".
// The quiz is stored as a draft as soon as it has a question (the AI draft or the first one added by
// hand); leaving a new quiz without saving asks first and deletes it. Publishing to more than one class
// copies the quiz to the other courses (POST /lecturer/quizzes/{id}/copy) and publishes each copy.
// Opened with { quizId } for a saved draft, or { courseId } / nothing for a new quiz.
import { useCallback, useEffect, useRef, useState } from 'react'
import { View, Text, TextInput, ScrollView, TouchableOpacity, StyleSheet, ActivityIndicator, Switch, Alert, Platform } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import Badge from '../components/Badge'
import { IxSheet, LoadError, Loading } from '../components/InteractionParts'
import { QuestionSheet, RegenerateSheet } from '../components/QuizParts'
import { ActionPill, DateTimeField, NumberField, QuizSection, kit } from '../components/QuizKit'
import { useLecturer } from '../context/LecturerContext'
import * as api from '../services/api'
import {
  changeSummary, detailsForm, detailsPatch, finishHint, moveId, originLabel, perQuestion, publishPlan, sourceLabel,
  PROMPT_EXAMPLE, PROMPT_MAX, TIMER_LIMITS,
} from '../services/quiz'
import { C } from '../interactionTheme'

const LEVELS = ['beginner', 'intermediate', 'advanced']
const AI_MODES = [
  { key: 'add', label: 'Add questions', hint: 'Questions only add. You can also ask to update quiz details.' },
  { key: 'change', label: 'Change existing', hint: 'The AI may rewrite or remove questions and update quiz details you request.' },
]
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1)

function QuestionCard({ q, n, total, busy, confirming, onApprove, onEdit, onRegenerate, onMove, onDelete }) {
  const source = sourceLabel(q)
  return (
    <View style={[styles.qCard, q.approved && styles.qCardApproved]} testID="quiz-question">
      <View style={styles.qHead}>
        <Text style={styles.qNum}>Q{n}</Text>
        <Text style={styles.qText} testID="quiz-q-text">{q.text}</Text>
      </View>
      {q.type === 'mcq' ? (
        <View style={styles.options}>
          {q.options.map((o, i) => {
            const right = i === q.answer
            return (
              <View key={i} style={[styles.option, right && styles.optionRight]} testID={right ? 'quiz-q-answer' : 'quiz-q-option'}>
                <Text style={[styles.optionText, right && styles.optionTextRight]}>{String.fromCharCode(65 + i)}. {o}</Text>
              </View>
            )
          })}
        </View>
      ) : (
        <Text style={styles.ideal} testID="quiz-q-suggested">Ideal answer: {q.suggested_answer}</Text>
      )}
      <View style={styles.qMeta}>
        <Badge variant={q.approved ? 'green' : 'gray'} dot={q.approved}>{q.approved ? 'Approved' : 'Draft'}</Badge>
        <View testID="quiz-q-origin">
          <Badge variant={q.origin === 'from_material' ? 'blue' : 'yellow'}>{originLabel(q.origin)}</Badge>
        </View>
        <Text style={styles.metaText}>{q.type === 'mcq' ? 'MCQ' : 'Short answer'}</Text>
        {q.topic ? <Text style={styles.metaText} testID="quiz-q-topic">{q.topic}</Text> : null}
      </View>
      {source ? (
        <View style={styles.source} testID="quiz-q-source">
          <Ionicons name="document-text-outline" size={12} color={C.textHint} />
          <Text style={styles.metaText}>{source}</Text>
        </View>
      ) : null}
      <View style={styles.actions}>
        <ActionPill tone={q.approved ? 'orange' : 'green'} icon={q.approved ? 'arrow-undo-outline' : 'checkmark'}
          label={q.approved ? 'Unapprove' : 'Approve'} onPress={onApprove} disabled={busy} testID="quiz-q-approve" />
        <ActionPill tone="blue" icon="create-outline" label="Edit" onPress={onEdit} disabled={busy} testID="quiz-q-edit" />
        <ActionPill tone="purple" icon="refresh-outline" label="Regenerate" onPress={onRegenerate} disabled={busy}
          testID="quiz-q-regenerate" />
        <ActionPill icon="arrow-up" label="" onPress={() => onMove(-1)} disabled={busy || n === 1} testID="quiz-q-up" />
        <ActionPill icon="arrow-down" label="" onPress={() => onMove(1)} disabled={busy || n === total} testID="quiz-q-down" />
        <ActionPill tone="red" icon="trash-outline" label={confirming ? 'Tap again' : 'Delete'} onPress={onDelete}
          disabled={busy} testID="quiz-q-delete" />
      </View>
      {confirming ? <Text style={styles.confirm} testID="quiz-q-delete-confirm">Tap Delete again to delete question {n}.</Text> : null}
    </View>
  )
}

function Chips({ items, isOn, onPress, testIDPrefix, disabled }) {
  return (
    <View style={kit.chips}>
      {items.map(c => {
        const on = isOn(c)
        return (
          <TouchableOpacity key={c.id} onPress={() => onPress(c)} disabled={disabled} testID={`${testIDPrefix}-${c.code}`}
            style={[kit.chip, on && kit.chipOn]} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
            <Text style={[kit.chipText, on && kit.chipTextOn]}>{c.code}</Text>
          </TouchableOpacity>
        )
      })}
    </View>
  )
}

// On web the switch's own click must not also press the row around it
const stop = e => e.stopPropagation()
const SWITCH_ONLY = { onClick: stop, onKeyDown: stop }

function SwitchRow({ label, hint, value, onChange, testID }) {
  return (
    <TouchableOpacity style={styles.switchRow} onPress={() => onChange(!value)} activeOpacity={0.7} accessible={false}
      focusable={false}>
      <View style={styles.flex1}>
        <Text style={kit.subLabel}>{label}</Text>
        {hint ? <Text style={[kit.hint, styles.noGap]}>{hint}</Text> : null}
      </View>
      <View {...SWITCH_ONLY}>
        <Switch value={!!value} onValueChange={onChange} trackColor={{ true: C.green }} testID={testID} accessibilityLabel={label} />
      </View>
    </TouchableOpacity>
  )
}

export default function CreateQuiz({ navigation, route }) {
  const { showToast } = useLecturer()
  const quizIdParam = route.params?.quizId ?? null
  const [courses, setCourses] = useState(null)
  const [courseId, setCourseId] = useState(route.params?.courseId ?? null)
  const [quiz, setQuiz] = useState(null)
  const [form, setForm] = useState(detailsForm(null))
  const [targets, setTargets] = useState([])
  const [loadError, setLoadError] = useState(null)
  const [busy, setBusy] = useState(null)
  const [drafted, setDrafted] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(null)
  const [finishError, setFinishError] = useState(null)
  const [sheet, setSheet] = useState(null)          // { kind: 'ai' | 'question' | 'regenerate', question? }
  // the Draft-with-AI sheet
  const [materials, setMaterials] = useState(null)
  const [chosen, setChosen] = useState([])
  const [prompt, setPrompt] = useState('')
  const [level, setLevel] = useState('beginner')
  const [aiMode, setAiMode] = useState('add')
  const [aiDone, setAiDone] = useState(null)        // what the last AI change did, e.g. "2 added"
  const [aiError, setAiError] = useState(null)
  const [syncing, setSyncing] = useState(false)
  const createdHere = useRef(false)                 // a new quiz, stored only because it got questions
  const leaving = useRef(false)

  const load = useCallback(async () => {
    try {
      const [list, q] = await Promise.all([api.getQuizCourses(), quizIdParam ? api.getQuiz(quizIdParam) : null])
      setCourses(list)
      if (q) {
        setQuiz(q); setForm(detailsForm(q)); setCourseId(q.course_id); setTargets([q.course_id])
      } else {
        const id = route.params?.courseId ?? list[0]?.id ?? null
        setCourseId(id); setTargets(id == null ? [] : [id])
      }
      setLoadError(null)
    } catch (e) {
      setLoadError(e.message ?? 'Could not load the quiz')
    }
  }, [quizIdParam]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load() }, [load])

  const loadMaterials = useCallback(async (id) => {
    setMaterials(null)
    try {
      const list = await api.getMaterials(id)
      setMaterials(list.filter(m => m.status === 'indexed'))
    } catch { setMaterials([]) }
  }, [])

  // Leaving a new quiz without saving or publishing it: ask, then delete it
  useEffect(() => {
    const unsub = navigation.addListener('beforeRemove', (e) => {
      if (leaving.current || !createdHere.current || !quiz) return
      e.preventDefault()
      const action = e.data.action
      const discard = async () => {
        leaving.current = true
        try { await api.deleteQuiz(quiz.id) } catch { /* already gone or published */ }
        navigation.dispatch(action)
      }
      const msg = 'This new quiz will not be kept. Use “Save as draft” to edit it later.'
      if (Platform.OS === 'web') {
        if (window.confirm(`Leave without saving? ${msg}`)) discard()
        return
      }
      Alert.alert('Leave without saving?', msg, [
        { text: 'Stay', style: 'cancel' },
        { text: 'Save as draft', onPress: () => saveDraft() },
        { text: 'Leave without saving', style: 'destructive', onPress: discard },
      ])
    })
    return unsub
  }) // re-bound every render so it sees the current quiz and form

  // Run one change on the stored quiz; its reply (the whole quiz) is shown
  const run = async (key, call, { done, quiet } = {}) => {
    setBusy(key)
    try {
      const next = await call()
      if (next?.questions) setQuiz(next)
      if (done) showToast(done, 'success')
      return next
    } catch (e) {
      if (!quiet) showToast(e.message ?? 'Something went wrong', 'error')
      if (e.status === 409 && quiz) api.getQuiz(quiz.id).then(setQuiz).catch(() => {})
      throw e
    } finally { setBusy(null) }
  }
  const act = (key, call, opts) => run(key, call, opts).catch(() => {})

  // The stored draft, made now if this is a new quiz without questions yet
  const ensureQuiz = async () => {
    if (quiz) return quiz
    const code = courses?.find(c => c.id === courseId)?.code ?? 'New'
    const q = await api.createQuiz({ course_id: courseId, title: form.title.trim() || `${code} quiz`, type: form.type })
    createdHere.current = true
    setQuiz(q)
    if (!form.title.trim()) setForm(f => ({ ...f, title: q.title }))
    return q
  }

  const openAi = () => {
    setAiError(null)
    setChosen([])
    setAiMode('add')
    const id = quiz?.course_id ?? courseId
    if (id != null) loadMaterials(id)
    setSheet({ kind: 'ai' })
  }

  const pickCourse = (c) => {
    if (c.id === courseId) return
    setCourseId(c.id); setTargets([c.id]); setChosen([]); loadMaterials(c.id)
  }

  const draftWithAi = async () => {
    const text = prompt.trim()
    if (!text) { setAiError('Write what the quiz should be, e.g. the example.'); return }
    setAiError(null)
    try {
      const q = await run('ai', () => api.draftQuiz(courseId, `${text}\nLevel: ${level}`, chosen), { quiet: true })
      createdHere.current = true
      setQuiz(q); setForm(detailsForm(q)); setTargets([q.course_id]); setDrafted(true)
      setPrompt(''); setSheet(null)
      showToast('AI drafted the quiz — review the questions below', 'success')
    } catch (e) {
      setAiError(e.message ?? 'The AI could not draft the quiz')
    }
  }

  const refine = async () => {
    const text = prompt.trim()
    if (!text) { setAiError('Write what the AI should do, like the example above.'); return }
    setAiError(null)
    try {
      const next = await aiChange('ai', () => api.refineQuiz(quiz.id, text, aiMode, chosen), 'Draft updated')
      setForm(detailsForm(next))
      setPrompt(''); setSheet(null)
    } catch (e) {
      setAiError(e.message ?? 'The AI could not change the draft')
    }
  }

  // An AI change to the questions, with what it did for the Undo line
  const aiChange = async (key, call, done) => {
    const next = await run(key, call, { done, quiet: true })
    const summary = changeSummary(quiz.questions, next.questions)
    setAiDone(summary === 'Nothing changed' ? 'quiz details updated' : summary)
    return next
  }

  const sync = async () => {
    setSyncing(true)
    try {
      await api.syncMaterials(courseId)
      await loadMaterials(courseId)
      showToast('Materials synced from Moodle', 'success')
    } catch (e) {
      showToast(e.message ?? 'Sync failed', 'error')
    } finally { setSyncing(false) }
  }

  const removeQuestion = (q) => {
    if (confirmDelete !== q.id) { setConfirmDelete(q.id); return }
    setConfirmDelete(null)
    act(`delete-${q.id}`, () => api.deleteQuizQuestion(quiz.id, q.id), { done: 'Question deleted' })
  }

  // Save the details form onto the stored quiz; false (and the error shown) when it can't be read
  const saveDetails = async (q) => {
    const r = detailsPatch(form, q)
    if (r.error) { setFinishError(r.error); return false }
    setFinishError(null)
    if (Object.keys(r.body).length) {
      const next = await api.updateQuiz(q.id, r.body)
      setQuiz(next)
      return next
    }
    return q
  }

  async function saveDraft() {
    if (!quiz?.questions.length) { setFinishError('Add a question first.'); return }
    setBusy('save')
    try {
      if (!await saveDetails(quiz)) return
      leaving.current = true
      showToast(createdHere.current ? 'Saved as draft — find it under Draft on the Quiz page' : 'Draft saved', 'success')
      navigation.goBack()
    } catch (e) {
      setFinishError(e.message ?? 'Could not save the draft')
    } finally { setBusy(null) }
  }

  const publish = async () => {
    const plan = publishPlan(quiz.course_id, targets)
    if (plan.error) { setFinishError(plan.error); return }
    setBusy('publish')
    try {
      const saved = await saveDetails(quiz)
      if (!saved) return
      const published = []
      for (const cid of plan.copies) {
        const copy = await api.copyQuiz(saved.id, cid)
        published.push(await api.publishQuiz(copy.id))
      }
      if (plan.own) published.unshift(await api.publishQuiz(saved.id))
      else await api.deleteQuiz(saved.id)
      leaving.current = true
      const first = published[0]
      showToast(`Quiz published to ${published.length} class${published.length === 1 ? '' : 'es'}. Students were notified.`, 'success')
      navigation.reset({
        index: 1,
        routes: [
          { name: 'QuizHome' },
          { name: first.type === 'game' ? 'QuizHost' : 'QuizResults', params: { quizId: first.id, title: first.title } },
        ],
      })
    } catch (e) {
      setFinishError(e.message ?? 'Could not publish the quiz')
      api.getQuiz(quiz.id).then(setQuiz).catch(() => {})
    } finally { setBusy(null) }
  }

  const deleteDraft = () => {
    if (confirmDelete !== 'quiz') { setConfirmDelete('quiz'); return }
    setConfirmDelete(null)
    run('delete-quiz', () => api.deleteQuiz(quiz.id), { done: 'Draft deleted' })
      .then(() => { leaving.current = true; navigation.goBack() }).catch(() => {})
  }

  const course = courses?.find(c => c.id === (quiz?.course_id ?? courseId))
  const header = (
    <Topbar title={quizIdParam ? 'Edit draft quiz' : 'Create Quiz'} sub={course ? `${course.code} · ${course.name}` : undefined}
      onBack={() => navigation.goBack()} />
  )
  if (loadError || courses == null || (quizIdParam && !quiz)) {
    return (
      <View style={styles.flex}>
        {header}
        <View style={styles.content}>
          {loadError ? <LoadError message={loadError} onRetry={load} testID="quiz-editor-error" /> : <Loading text="Loading…" />}
        </View>
      </View>
    )
  }

  if (quiz && quiz.status !== 'draft') {
    return (
      <View style={styles.flex}>
        {header}
        <View style={styles.content}>
          <Text style={kit.hint}>This quiz is already published. Open it from the Quiz page to see its results.</Text>
        </View>
      </View>
    )
  }

  const questions = quiz?.questions ?? []
  const approved = questions.filter(q => q.approved).length
  const unapproved = questions.filter(q => !q.approved).map(q => q.id)
  const ids = questions.map(q => q.id)
  const set = (k) => (v) => setForm(f => ({ ...f, [k]: v }))
  const setType = (type) => setForm(f => ({
    ...f, type,
    // a game times each question in seconds; a graded quiz has one time limit in minutes
    ...(type !== f.type ? (type === 'game' ? { timer_mode: 'question', amount: '20' } : { timer_mode: 'quiz', amount: '15' }) : null),
  }))
  const [lo, hi] = perQuestion(form) ? TIMER_LIMITS.question : TIMER_LIMITS.quiz.map(x => x / 60)
  const working = !!busy

  return (
    <View style={styles.flex}>
      {header}
      <ScrollView style={styles.flex} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>

        {/* 1 — build */}
        <QuizSection tint="purple" badge="Build questions">
          <Text style={kit.hint}>
            <Text style={styles.bold}>Draft with AI</Text> picks the class and materials, reads your message and level, then
            drafts the questions and fills the details below. Include a title, schedule, shuffle or result-release request
            to have those details filled too. Or add questions by hand.
          </Text>
          <View style={styles.buildRow}>
            <TouchableOpacity style={[styles.buildBtn, { backgroundColor: C.blueLt, borderColor: C.blueBd }]} onPress={openAi}
              disabled={working || courseId == null} testID="quiz-generate" accessibilityRole="button">
              <Ionicons name="sparkles-outline" size={16} color={C.blueDk} />
              <Text style={[styles.buildText, { color: C.blueDk }]}>{questions.length ? 'Change with AI' : 'Draft with AI'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.buildBtn, { backgroundColor: C.yellowLt, borderColor: C.orangeBd }]}
              onPress={() => setSheet({ kind: 'question', question: null })} disabled={working || courseId == null}
              testID="quiz-add-question" accessibilityRole="button">
              <Ionicons name="add-circle-outline" size={16} color={C.yellowDk} />
              <Text style={[styles.buildText, { color: C.yellowDk }]}>Add question manually</Text>
            </TouchableOpacity>
          </View>
        </QuizSection>

        {/* 2 — review */}
        <QuizSection tint="green" badge="Review questions"
          right={<Text style={styles.counter} testID="quiz-approved-count">{approved} of {questions.length} approved</Text>}>
          {drafted ? (
            <View style={styles.note} testID="quiz-drafted-note">
              <Text style={styles.noteText}>
                The AI drafted these questions and filled in the quiz details from your message. Check both, approve the
                questions you want, then publish. Only approved questions are published.
              </Text>
            </View>
          ) : null}
          {quiz?.can_undo_ai ? (
            <View style={[styles.note, styles.undo]} testID="quiz-ai-done">
              <Text style={[styles.noteText, styles.flex1]}>Last AI change{aiDone ? `: ${aiDone}` : ''}</Text>
              <ActionPill tone="blue" icon="arrow-undo-outline" label="Undo" disabled={working} testID="quiz-ai-undo"
                onPress={() => act('undo', () => api.undoQuizAi(quiz.id), { done: 'AI change undone' })} />
            </View>
          ) : null}
          {busy === 'ai' ? <ActivityIndicator color={C.primary} style={styles.spin} /> : null}
          {questions.length ? (
            unapproved.length ? (
              <View style={styles.approveAll}>
                <ActionPill tone="green" icon="checkmark-done-outline" label={`Approve all (${unapproved.length})`}
                  disabled={working} testID="quiz-approve-all"
                  onPress={() => act('approve-all', () => api.approveQuizQuestions(quiz.id, unapproved, true))} />
              </View>
            ) : null
          ) : (
            <View style={styles.empty} testID="quiz-no-questions">
              <Ionicons name="create-outline" size={28} color={C.textHint} />
              <Text style={styles.emptyText}>No questions yet — draft with AI or add them manually.</Text>
            </View>
          )}
          {questions.map((q, i) => (
            <QuestionCard key={q.id} q={q} n={i + 1} total={questions.length} busy={working} confirming={confirmDelete === q.id}
              onApprove={() => act(`approve-${q.id}`, () => api.approveQuizQuestions(quiz.id, [q.id], !q.approved),
                { done: q.approved ? 'Back to draft' : 'Approved' })}
              onEdit={() => setSheet({ kind: 'question', question: q })}
              onRegenerate={() => setSheet({ kind: 'regenerate', question: q })}
              onMove={(d) => act(`move-${q.id}`, () => api.reorderQuizQuestions(quiz.id, moveId(ids, q.id, d)))}
              onDelete={() => removeQuestion(q)} />
          ))}
        </QuizSection>

        {/* 3 — details */}
        <QuizSection tint="yellow" badge="Quiz details">
          <Text style={kit.subLabel}>Title</Text>
          <TextInput style={kit.input} value={form.title} onChangeText={set('title')} placeholder="e.g. Week 3 quiz"
            placeholderTextColor={C.textHint} testID="quiz-title" />
          <Text style={kit.subLabel}>Type</Text>
          <View style={kit.pills}>
            {[['graded', 'Graded quiz'], ['game', 'Live game']].map(([k, label]) => (
              <TouchableOpacity key={k} style={[kit.pill, form.type === k && kit.pillOn]} onPress={() => setType(k)}
                testID={`quiz-type-${k}`} accessibilityRole="radio" aria-checked={form.type === k}>
                <Text style={[kit.pillText, form.type === k && kit.pillTextOn]}>{label}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {form.type === 'game' ? <Text style={kit.hint}>A live game times each question.</Text> : null}
          <View style={styles.detailRow}>
            <View style={styles.detailCol}>
              <Text style={kit.subLabel}>{perQuestion(form) ? 'Seconds per question' : 'Time limit (min)'}</Text>
              <NumberField value={form.amount} onChange={set('amount')} min={lo} max={hi} step={perQuestion(form) ? 5 : 1}
                testID="quiz-timelimit" />
            </View>
            <View style={styles.detailCol} />
          </View>
          <View style={styles.detailRow}>
            <View style={styles.detailCol}>
              <Text style={kit.subLabel}>Open</Text>
              <DateTimeField value={form.opens_at} onChange={set('opens_at')} testID="quiz-opens" />
            </View>
            <View style={styles.detailCol}>
              <Text style={kit.subLabel}>Close</Text>
              <DateTimeField value={form.closes_at} onChange={set('closes_at')} testID="quiz-closes" />
            </View>
          </View>
          <SwitchRow label="Shuffle questions and options" value={form.shuffle} onChange={set('shuffle')} testID="quiz-shuffle" />
          {form.type === 'game' ? (
            <SwitchRow label="Speed bonus" hint="Faster right answers get more points." value={form.speed_bonus}
              onChange={set('speed_bonus')} testID="quiz-speed" />
          ) : (
            <>
              <Text style={[kit.subLabel, styles.top]}>Results come out</Text>
              <View style={kit.pills}>
                {[['on_close', 'When it closes'], ['manual', 'When I release them']].map(([k, label]) => (
                  <TouchableOpacity key={k} style={[kit.pill, form.release === k && kit.pillOn]} onPress={() => set('release')(k)}
                    testID={`quiz-release-${k}`} accessibilityRole="radio" aria-checked={form.release === k}>
                    <Text style={[kit.pillText, form.release === k && kit.pillTextOn]}>{label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <SwitchRow label="Students see their marks" value={form.release_marks} onChange={set('release_marks')}
                testID="quiz-release-marks" />
              <SwitchRow label="Students see the correct answers" value={form.release_answers} onChange={set('release_answers')}
                testID="quiz-release-answers" />
            </>
          )}
        </QuizSection>

        {/* 4 — finish */}
        <QuizSection tint="orange" badge="Finish">
          <Text style={kit.subLabel}>Publish to class(es)</Text>
          <Chips items={courses} isOn={(c) => targets.includes(c.id)} testIDPrefix="quiz-target" disabled={working}
            onPress={(c) => setTargets(cur => cur.includes(c.id) ? cur.filter(x => x !== c.id) : [...cur, c.id])} />
          <Text style={kit.hint} testID="quiz-publish-hint">{finishHint(quiz, targets)}</Text>
          {finishError ? <Text style={styles.error} testID="quiz-finish-error">{finishError}</Text> : null}
          <View style={kit.btnRow}>
            <TouchableOpacity style={[kit.btn, kit.btnOutline, (!questions.length || working) && styles.dim]} onPress={saveDraft}
              disabled={!questions.length || working} testID="quiz-save-draft" accessibilityRole="button">
              {busy === 'save' ? <ActivityIndicator size="small" color={C.text} /> : <Ionicons name="document-text-outline" size={16} color={C.text} />}
              <Text style={kit.btnOutlineText}>{quizIdParam ? 'Save changes' : 'Save as draft'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[kit.btn, approved ? kit.btnGreen : kit.btnDisabled, working && styles.dim]} onPress={publish}
              disabled={!approved || working} testID="quiz-publish" accessibilityRole="button" accessibilityState={{ disabled: !approved || working }}>
              {busy === 'publish' ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="send-outline" size={16} color="#fff" />}
              <Text style={kit.btnPrimaryText}>Publish</Text>
            </TouchableOpacity>
          </View>
          {quiz ? (
            <TouchableOpacity style={styles.deleteLink} onPress={deleteDraft} disabled={working} testID="quiz-delete">
              <Ionicons name="trash-outline" size={14} color={C.redDk} />
              <Text style={styles.deleteText}>{confirmDelete === 'quiz' ? 'Tap again to delete this quiz' : 'Delete this quiz'}</Text>
            </TouchableOpacity>
          ) : null}
        </QuizSection>
      </ScrollView>

      {/* Draft with AI (a new quiz) / change the draft with AI (once it has questions) */}
      <IxSheet visible={sheet?.kind === 'ai'} title={quiz ? 'Change the draft with AI' : 'Draft with AI'} onClose={() => setSheet(null)}
        testID="quiz-ai-sheet">
        {quiz ? (
          <>
            <View style={kit.pills} accessibilityRole="radiogroup">
              {AI_MODES.map(m => (
                <TouchableOpacity key={m.key} style={[kit.pill, aiMode === m.key && kit.pillOn]} onPress={() => setAiMode(m.key)}
                  disabled={busy === 'ai'} accessibilityRole="radio" accessibilityState={{ checked: aiMode === m.key }}
                  aria-checked={aiMode === m.key} testID={`quiz-ai-mode-${m.key}`}>
                  <Text style={[kit.pillText, aiMode === m.key && kit.pillTextOn]}>{m.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={kit.hint} testID="quiz-ai-mode-hint">{AI_MODES.find(m => m.key === aiMode).hint}</Text>
            <Text style={kit.subLabel}>Materials (optional)</Text>
            {materials == null ? <ActivityIndicator color={C.primary} style={styles.spin} /> : materials.length ? (
              <>
                <Text style={kit.hint}>Pick files for the AI to use from now on; with none picked, it keeps using the same ones as before.</Text>
                <View style={kit.chips}>
                  {materials.map(m => {
                    const on = chosen.includes(m.id)
                    return (
                      <TouchableOpacity key={m.id} style={[kit.chip, on && kit.chipOn]} testID="quiz-refine-material"
                        disabled={busy === 'ai'}
                        onPress={() => setChosen(cur => cur.includes(m.id) ? cur.filter(x => x !== m.id) : [...cur, m.id])}
                        accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                        <Text style={[kit.chipText, on && kit.chipTextOn]} numberOfLines={1}>{m.title}</Text>
                      </TouchableOpacity>
                    )
                  })}
                </View>
              </>
            ) : <Text style={kit.hint}>No indexed materials in this course yet.</Text>}
            <Text style={kit.subLabel}>{aiMode === 'add' ? 'What to add' : 'What to change'}</Text>
            <TextInput style={[kit.input, styles.multi]} multiline value={prompt} onChangeText={setPrompt} maxLength={PROMPT_MAX}
              placeholder="e.g. Make question 3 harder; set the title and release marks when it closes"
              placeholderTextColor={C.textHint}
              editable={busy !== 'ai'} testID="quiz-refine-input" textAlignVertical="top" />
            {aiError ? <Text style={styles.error} testID="quiz-refine-error">{aiError}</Text> : null}
            <TouchableOpacity style={[kit.btn, kit.btnPrimary, busy === 'ai' && styles.dim]} onPress={refine} disabled={busy === 'ai'}
              testID="quiz-refine-go">
              {busy === 'ai' ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="sparkles" size={16} color="#fff" />}
              <Text style={kit.btnPrimaryText}>{busy === 'ai' ? 'Working…' : aiMode === 'add' ? 'Add with AI' : 'Change with AI'}</Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            <Text style={kit.subLabel}>Class</Text>
            <Chips items={courses} isOn={(c) => c.id === courseId} onPress={pickCourse} testIDPrefix="quiz-ai-course"
              disabled={busy === 'ai'} />
            <View style={styles.materialsHead}>
              <Text style={[kit.subLabel, styles.flex1]}>Course materials (synced from Moodle)</Text>
              <TouchableOpacity style={styles.syncBtn} onPress={sync} disabled={syncing} testID="quiz-sync">
                {syncing ? <ActivityIndicator size={12} color={C.primary} /> : <Ionicons name="sync" size={13} color={C.primary} />}
                <Text style={styles.syncText}>{syncing ? 'Syncing…' : 'Sync Moodle'}</Text>
              </TouchableOpacity>
            </View>
            {materials == null ? <ActivityIndicator color={C.primary} style={styles.spin} /> : materials.length ? (
              <>
                <Text style={kit.hint}>Pick files to draft from only those; with none picked, all of them are used.</Text>
                <View style={kit.chips}>
                  {materials.map(m => {
                    const on = chosen.includes(m.id)
                    return (
                      <TouchableOpacity key={m.id} style={[kit.chip, on && kit.chipOn]} testID="quiz-material"
                        onPress={() => setChosen(cur => cur.includes(m.id) ? cur.filter(x => x !== m.id) : [...cur, m.id])}
                        accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                        <Text style={[kit.chipText, on && kit.chipTextOn]} numberOfLines={1}>{m.title}</Text>
                      </TouchableOpacity>
                    )
                  })}
                </View>
              </>
            ) : <Text style={kit.hint} testID="quiz-no-materials">No indexed materials yet — press “Sync Moodle”.</Text>}
            <Text style={kit.subLabel}>Your message</Text>
            <TextInput style={[kit.input, styles.multi]} multiline value={prompt} onChangeText={setPrompt} maxLength={PROMPT_MAX}
              placeholder={PROMPT_EXAMPLE} placeholderTextColor={C.textHint} editable={busy !== 'ai'} testID="quiz-prompt"
              textAlignVertical="top" />
            <TouchableOpacity onPress={() => setPrompt(PROMPT_EXAMPLE)} disabled={busy === 'ai'} testID="quiz-prompt-example"
              style={styles.linkTouch} accessibilityRole="button">
              <Text style={styles.link}>Use the example</Text>
            </TouchableOpacity>
            <Text style={kit.subLabel}>Level</Text>
            <View style={kit.pills}>
              {LEVELS.map(l => (
                <TouchableOpacity key={l} style={[kit.pill, level === l && kit.pillOn]} onPress={() => setLevel(l)}
                  testID={`quiz-level-${l}`}>
                  <Text style={[kit.pillText, level === l && kit.pillTextOn]}>{cap(l)}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {aiError ? <Text style={styles.error} testID="quiz-compose-error">{aiError}</Text> : null}
            {busy === 'ai' ? (
              <Text style={kit.hint} testID="quiz-drafting">The AI is writing the draft from your materials. This can take a minute.</Text>
            ) : null}
            <View style={kit.btnRow}>
              <TouchableOpacity style={[kit.btn, kit.btnOutline]} onPress={() => setSheet(null)}>
                <Text style={kit.btnOutlineText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[kit.btn, kit.btnPrimary, busy === 'ai' && styles.dim]} onPress={draftWithAi}
                disabled={busy === 'ai'} testID="quiz-ai-go">
                {busy === 'ai' ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="sparkles" size={16} color="#fff" />}
                <Text style={kit.btnPrimaryText}>{busy === 'ai' ? 'Drafting…' : 'Draft with AI'}</Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </IxSheet>

      <QuestionSheet visible={sheet?.kind === 'question'} original={sheet?.question ?? null} onClose={() => setSheet(null)}
        onSave={(body) => sheet?.question
          ? run('edit', () => api.editQuizQuestion(quiz.id, sheet.question.id, body), { done: 'Question saved', quiet: true })
          : run('add', async () => api.addQuizQuestion((await ensureQuiz()).id, body), { done: 'Question added', quiet: true })} />
      <RegenerateSheet visible={sheet?.kind === 'regenerate'} question={sheet?.question} onClose={() => setSheet(null)}
        onRegenerate={(instruction) => aiChange('regenerate',
          () => api.regenerateQuizQuestion(quiz.id, sheet.question.id, instruction), 'New question written')} />
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  flex1: { flex: 1, minWidth: 0 },
  content: { padding: 16, paddingBottom: 40 },
  top: { marginTop: 6 },
  dim: { opacity: 0.55 },
  bold: { fontWeight: '700', color: C.textSub },
  spin: { alignSelf: 'flex-start', marginVertical: 8 },
  buildRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  buildBtn: {
    flexGrow: 1, flexBasis: 140, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    paddingVertical: 12, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1,
  },
  buildText: { fontSize: 13, fontWeight: '700', flexShrink: 1, textAlign: 'center' },
  counter: { fontSize: 11, color: C.textHint, fontWeight: '600' },
  note: { backgroundColor: C.blueLt, borderRadius: 8, padding: 10, marginBottom: 10 },
  undo: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  noteText: { fontSize: 12, color: C.blueDk, lineHeight: 18 },
  approveAll: { flexDirection: 'row', justifyContent: 'flex-end', marginBottom: 8 },
  empty: { alignItems: 'center', paddingVertical: 24, gap: 8 },
  emptyText: { fontSize: 13, color: C.textSub, textAlign: 'center' },
  qCard: { backgroundColor: C.gray50, borderRadius: 10, padding: 12, marginBottom: 8, borderWidth: 1, borderColor: C.border },
  qCardApproved: { borderColor: C.greenBd, backgroundColor: '#FAFFFB' },
  qHead: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  qNum: { fontSize: 13, fontWeight: '800', color: C.textHint },
  qText: { flex: 1, fontSize: 13, fontWeight: '700', color: C.text, lineHeight: 19 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 },
  option: {
    paddingHorizontal: 8, paddingVertical: 5, borderRadius: 8, borderWidth: 1, borderColor: C.border,
    backgroundColor: C.card, maxWidth: '100%',
  },
  optionRight: { borderColor: C.green, backgroundColor: C.greenLt },
  optionText: { fontSize: 12, color: C.textSub, flexShrink: 1 },
  optionTextRight: { color: C.greenDk, fontWeight: '700' },
  ideal: {
    fontSize: 12, fontWeight: '600', color: C.greenDk, lineHeight: 17, backgroundColor: C.greenLt, borderRadius: 8,
    padding: 8, marginBottom: 8,
  },
  qMeta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  metaText: { fontSize: 11, color: C.textHint },
  source: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 6 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  confirm: { fontSize: 12, color: C.redDk, marginTop: 6 },
  detailRow: { flexDirection: 'row', gap: 10 },
  detailCol: { flex: 1, minWidth: 0 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, marginBottom: 4 },
  noGap: { marginBottom: 0 },
  error: { fontSize: 12, color: C.redDk, marginBottom: 8 },
  deleteLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 48, marginTop: 4 },
  deleteText: { fontSize: 13, fontWeight: '600', color: C.redDk },
  multi: { minHeight: 90 },
  linkTouch: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start', marginTop: -8 },
  link: { fontSize: 13, fontWeight: '600', color: C.primary },
  materialsHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  syncBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, minHeight: 48, borderRadius: 8, backgroundColor: C.blueLt },
  syncText: { fontSize: 11, fontWeight: '700', color: C.blueDk },
})
