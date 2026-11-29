// Building blocks of the quiz editor (Module 6, plan-shino.md S50): the settings card and form, one
// question as the lecturer reviews it, and the question editor.
import { useEffect, useState } from 'react'
import { View, Text, TextInput, TouchableOpacity, StyleSheet } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Badge from './Badge'
import { Btn, Card, IxSheet, Toggle, ixStyles } from './InteractionParts'
import {
  originLabel, sourceLabel, typeLabel, questionTypeLabel, shownTime, timerLabel, settingsForm, settingsPatch,
  emptyQuestion, questionForm, questionBody, MAX_OPTIONS, TIMER_LIMITS,
} from '../services/quiz'
import { C } from '../theme'

// One choice of a few, as a row of buttons
export function Choice({ items, value, onChange, testIDPrefix, disabled }) {
  return (
    <View style={s.choice} accessibilityRole="radiogroup">
      {items.map(it => {
        const on = it.key === value
        return (
          <TouchableOpacity key={it.key} onPress={() => onChange(it.key)} disabled={disabled}
            testID={`${testIDPrefix}-${it.key}`} accessibilityRole="radio" accessibilityState={{ selected: on, disabled: !!disabled }}
            style={[s.choiceItem, on && s.choiceOn, disabled && s.dim]}>
            <Text style={[s.choiceText, on && s.choiceTextOn]}>{it.label}</Text>
          </TouchableOpacity>
        )
      })}
    </View>
  )
}

function Field({ label, children }) {
  return (
    <View style={s.field}>
      <Text style={ixStyles.label}>{label}</Text>
      {children}
    </View>
  )
}

function Row({ label, value, testID }) {
  return (
    <View style={s.setRow}>
      <Text style={s.setLabel}>{label}</Text>
      <Text style={s.setValue} testID={testID}>{value}</Text>
    </View>
  )
}

// ── settings ─────────────────────────────────────────────────────────────────

export function SettingsCard({ quiz, editable, onEdit }) {
  const release = quiz.release === 'on_close' ? 'When the quiz closes' : 'When I release them'
  const shown = [quiz.release_marks && 'marks', quiz.release_answers && 'answers'].filter(Boolean).join(' and ') || 'nothing'
  return (
    <Card testID="quiz-settings">
      <View style={s.head}>
        <Text style={ixStyles.title}>Settings</Text>
        {editable ? <Btn kind="soft" icon="create-outline" label="Edit settings" onPress={onEdit} testID="quiz-settings-edit" /> : null}
      </View>
      <Row label="Type" value={typeLabel(quiz.type)} testID="quiz-set-type" />
      <Row label="Timer" value={timerLabel(quiz)} testID="quiz-set-timer" />
      <Row label="Opens" value={shownTime(quiz.opens_at) || 'When published'} testID="quiz-set-opens" />
      <Row label="Closes" value={shownTime(quiz.closes_at) || 'When I close it'} testID="quiz-set-closes" />
      <Row label="Shuffle" value={quiz.shuffle ? 'Yes' : 'No'} testID="quiz-set-shuffle" />
      {quiz.type === 'game'
        ? <Row label="Speed bonus" value={quiz.speed_bonus ? 'On' : 'Off'} testID="quiz-set-speed" />
        : <Row label="Results" value={`${release}: ${shown}`} testID="quiz-set-release" />}
    </Card>
  )
}

export function SettingsSheet({ visible, quiz, onClose, onSave }) {
  const [form, setForm] = useState(() => settingsForm(quiz))
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  // Filled when the sheet opens only, so a reload of the quiz behind it never wipes what is being typed
  useEffect(() => { if (visible) { setForm(settingsForm(quiz)); setError(null) } }, [visible]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (v) => setForm(f => ({ ...f, [k]: v }))
  const game = form.type === 'game'
  const mode = game ? 'question' : form.timer_mode
  const [lo, hi] = TIMER_LIMITS[mode]

  const save = async () => {
    const r = settingsPatch(form, quiz)
    if (r.error) { setError(r.error); return }
    if (!Object.keys(r.body).length) { onClose(); return }
    setBusy(true)
    try {
      await onSave(r.body)
      onClose()
    } catch (e) {
      setError(e.message ?? 'Could not save the settings')
    } finally { setBusy(false) }
  }

  return (
    <IxSheet visible={visible} title="Quiz settings" onClose={onClose} testID="quiz-settings-sheet">
      <Field label="Title">
        <TextInput style={ixStyles.input} value={form.title} onChangeText={set('title')} testID="quiz-set-title-input" />
      </Field>
      <Field label="Type">
        <Choice items={[{ key: 'graded', label: 'Graded' }, { key: 'game', label: 'Live game' }]}
          value={form.type} onChange={set('type')} testIDPrefix="quiz-set-type" />
      </Field>
      <Field label="Timer">
        <Choice items={[{ key: 'question', label: 'Per question' }, { key: 'quiz', label: 'Whole quiz' }]}
          value={mode} onChange={set('timer_mode')} testIDPrefix="quiz-set-mode" disabled={game} />
        {game ? <Text style={s.hint}>A live game always times each question.</Text> : null}
        <View style={[ixStyles.row, s.top]}>
          <TextInput style={[ixStyles.input, s.seconds]} value={form.timer_seconds} onChangeText={set('timer_seconds')}
            keyboardType="number-pad" testID="quiz-set-seconds" />
          <Text style={s.hint}>seconds ({lo}–{hi})</Text>
        </View>
      </Field>
      <Field label="Opens (YYYY-MM-DD HH:MM, empty = when published)">
        <TextInput style={ixStyles.input} value={form.opens_at} onChangeText={set('opens_at')} placeholder="2026-12-01 09:00"
          placeholderTextColor={C.textHint} testID="quiz-set-opens-input" />
      </Field>
      <Field label="Closes (empty = when you close it)">
        <TextInput style={ixStyles.input} value={form.closes_at} onChangeText={set('closes_at')} placeholder="2026-12-01 17:00"
          placeholderTextColor={C.textHint} testID="quiz-set-closes-input" />
      </Field>
      <Toggle label="Shuffle questions and options" value={form.shuffle} onChange={set('shuffle')} testID="quiz-set-shuffle-toggle" />
      {game ? (
        <Toggle label="Speed bonus (faster answers get more points)" value={form.speed_bonus} onChange={set('speed_bonus')}
          testID="quiz-set-speed-toggle" />
      ) : (
        <View>
          <Field label="Results come out">
            <Choice items={[{ key: 'on_close', label: 'When it closes' }, { key: 'manual', label: 'When I release them' }]}
              value={form.release} onChange={set('release')} testIDPrefix="quiz-set-release" />
          </Field>
          <Toggle label="Students see their marks" value={form.release_marks} onChange={set('release_marks')} testID="quiz-set-marks" />
          <Toggle label="Students see the correct answers" value={form.release_answers} onChange={set('release_answers')}
            testID="quiz-set-answers" />
        </View>
      )}
      {error ? <Text style={[ixStyles.formError, s.top]} testID="quiz-settings-error">{error}</Text> : null}
      <View style={[s.sheetActions]}>
        <Btn kind="primary" label="Save settings" onPress={save} busy={busy} testID="quiz-settings-save" wide />
      </View>
    </IxSheet>
  )
}

// ── one question ─────────────────────────────────────────────────────────────

export function QuestionCard({ q, n, total, editable, busy, onApprove, onEdit, onRegenerate, onMove, onDelete }) {
  const source = sourceLabel(q)
  return (
    <Card testID="quiz-question" style={[q.approved && s.approved]}>
      <View style={s.qHead}>
        <Text style={s.qNumber}>{n}</Text>
        <Badge variant="blue">{questionTypeLabel(q.type)}</Badge>
        <View testID="quiz-q-origin">
          <Badge variant={q.origin === 'from_material' ? 'green' : 'yellow'}>{originLabel(q.origin)}</Badge>
        </View>
        {q.topic ? <View testID="quiz-q-topic"><Badge variant="gray">{q.topic}</Badge></View> : null}
        <View style={s.flex1} />
        {q.approved ? <Badge variant="green" dot>Approved</Badge> : <Badge variant="orange">Not approved</Badge>}
      </View>
      <Text style={s.qText} testID="quiz-q-text">{q.text}</Text>
      {q.type === 'mcq' ? (
        <View style={s.options}>
          {q.options.map((o, i) => (
            <View key={i} style={[s.option, i === q.answer && s.optionRight]} testID={i === q.answer ? 'quiz-q-answer' : 'quiz-q-option'}>
              <Ionicons name={i === q.answer ? 'checkmark-circle' : 'ellipse-outline'} size={15}
                color={i === q.answer ? C.green : C.gray400} />
              <Text style={[s.optionText, i === q.answer && s.optionTextRight]}>{o}</Text>
            </View>
          ))}
        </View>
      ) : (
        <View style={s.suggested}>
          <Text style={ixStyles.label}>Suggested answer</Text>
          <Text style={s.body} testID="quiz-q-suggested">{q.suggested_answer}</Text>
        </View>
      )}
      {q.explanation ? <Text style={s.explanation}>{q.explanation}</Text> : null}
      {source ? (
        <View style={[ixStyles.row, s.top]} testID="quiz-q-source">
          <Ionicons name="document-text-outline" size={13} color={C.textSub} />
          <Text style={s.meta}>{source}</Text>
        </View>
      ) : null}
      {editable ? (
        <View style={s.actions}>
          <Btn kind={q.approved ? 'outline' : 'soft'} tone="green" icon={q.approved ? 'close-circle-outline' : 'checkmark-circle-outline'}
            label={q.approved ? 'Unapprove' : 'Approve'} onPress={onApprove} disabled={busy} testID="quiz-q-approve" />
          <Btn icon="create-outline" label="Edit" onPress={onEdit} disabled={busy} testID="quiz-q-edit" />
          <Btn icon="refresh-outline" label="Regenerate" onPress={onRegenerate} disabled={busy} testID="quiz-q-regenerate" />
          <Btn icon="arrow-up" label="Up" onPress={() => onMove(-1)} disabled={busy || n === 1} testID="quiz-q-up" />
          <Btn icon="arrow-down" label="Down" onPress={() => onMove(1)} disabled={busy || n === total} testID="quiz-q-down" />
          <Btn kind="link" tone="red" icon="trash-outline" label="Delete" onPress={onDelete} disabled={busy} testID="quiz-q-delete" />
        </View>
      ) : null}
    </Card>
  )
}

// Edit a question, or write a new one (`original` null)
export function QuestionSheet({ visible, original, onClose, onSave }) {
  const [form, setForm] = useState(emptyQuestion())
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (visible) { setForm(original ? questionForm(original) : emptyQuestion()); setError(null) }
  }, [visible, original])
  const set = (k) => (v) => setForm(f => ({ ...f, [k]: v }))
  const setOption = (i, v) => setForm(f => ({ ...f, options: f.options.map((o, j) => j === i ? v : o) }))

  const save = async () => {
    const r = questionBody(form, original)
    if (r.error) { setError(r.error); return }
    setBusy(true)
    try {
      await onSave(r.body)
      onClose()
    } catch (e) {
      setError(e.message ?? 'Could not save the question')
    } finally { setBusy(false) }
  }

  return (
    <IxSheet visible={visible} title={original ? 'Edit question' : 'New question'} onClose={onClose} testID="quiz-question-sheet">
      {!original ? (
        <Field label="Type">
          <Choice items={[{ key: 'mcq', label: 'Multiple choice' }, { key: 'short', label: 'Short answer' }]}
            value={form.type} onChange={set('type')} testIDPrefix="quiz-qe-type" />
        </Field>
      ) : null}
      <Field label="Question">
        <TextInput style={[ixStyles.input, s.multi]} multiline value={form.text} onChangeText={set('text')}
          testID="quiz-qe-text" textAlignVertical="top" />
      </Field>
      {form.type === 'mcq' ? (
        <Field label="Options (tap the circle of the correct one)">
          {form.options.map((o, i) => (
            <View key={i} style={[ixStyles.row, s.optionEdit]}>
              <TouchableOpacity onPress={() => set('answer')(i)} testID={`quiz-qe-correct-${i}`} accessibilityRole="radio"
                accessibilityState={{ selected: form.answer === i }} accessibilityLabel={`Option ${i + 1} is correct`}>
                <Ionicons name={form.answer === i ? 'checkmark-circle' : 'ellipse-outline'} size={20}
                  color={form.answer === i ? C.green : C.gray400} />
              </TouchableOpacity>
              <TextInput style={[ixStyles.input, s.flex1]} value={o} onChangeText={(v) => setOption(i, v)}
                placeholder={`Option ${i + 1}`} placeholderTextColor={C.textHint} testID={`quiz-qe-option-${i}`} />
            </View>
          ))}
          {form.options.length < MAX_OPTIONS ? (
            <Btn kind="link" icon="add" label="Add an option" onPress={() => set('options')([...form.options, ''])}
              testID="quiz-qe-add-option" />
          ) : null}
        </Field>
      ) : (
        <Field label="Suggested answer">
          <TextInput style={[ixStyles.input, s.multi]} multiline value={form.suggested_answer}
            onChangeText={set('suggested_answer')} testID="quiz-qe-suggested" textAlignVertical="top" />
        </Field>
      )}
      <Field label="Topic">
        <TextInput style={ixStyles.input} value={form.topic} onChangeText={set('topic')} testID="quiz-qe-topic" />
      </Field>
      <Field label="Explanation">
        <TextInput style={[ixStyles.input, s.multi]} multiline value={form.explanation} onChangeText={set('explanation')}
          testID="quiz-qe-explanation" textAlignVertical="top" />
      </Field>
      {original?.origin === 'from_material' ? (
        <Text style={s.hint}>It stays labelled "From material" with its source. Approve it again after saving.</Text>
      ) : null}
      {error ? <Text style={[ixStyles.formError, s.top]} testID="quiz-qe-error">{error}</Text> : null}
      <View style={s.sheetActions}>
        <Btn kind="primary" label={original ? 'Save question' : 'Add question'} onPress={save} busy={busy} testID="quiz-qe-save" wide />
      </View>
    </IxSheet>
  )
}

// Ask the AI for another question in this one's place
export function RegenerateSheet({ visible, question, onClose, onRegenerate }) {
  const [instruction, setInstruction] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (visible) { setInstruction(''); setError(null) } }, [visible])

  const go = async () => {
    setBusy(true); setError(null)
    try {
      await onRegenerate(instruction)
      onClose()
    } catch (e) {
      setError(e.message ?? 'The AI could not write another question')
    } finally { setBusy(false) }
  }

  return (
    <IxSheet visible={visible} title="Regenerate question" onClose={onClose} testID="quiz-regenerate-sheet">
      {question ? <Text style={s.body} numberOfLines={3}>{question.text}</Text> : null}
      <Field label="What should the new question be like? (optional)">
        <TextInput style={ixStyles.input} value={instruction} onChangeText={setInstruction}
          placeholder="e.g. harder, about test oracles" placeholderTextColor={C.textHint} testID="quiz-regenerate-input" />
      </Field>
      {error ? <Text style={[ixStyles.formError, s.top]} testID="quiz-regenerate-error">{error}</Text> : null}
      <View style={s.sheetActions}>
        <Btn kind="primary" icon="refresh-outline" label="Write another question" onPress={go} busy={busy}
          testID="quiz-regenerate-go" wide />
      </View>
    </IxSheet>
  )
}

const s = StyleSheet.create({
  flex1: { flex: 1 },
  dim: { opacity: 0.5 },
  top: { marginTop: 8 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  setRow: { flexDirection: 'row', paddingVertical: 5, borderTopWidth: 1, borderTopColor: C.gray100, gap: 12 },
  setLabel: { width: 96, fontSize: 13, color: C.textSub },
  setValue: { flex: 1, fontSize: 13, color: C.text },
  field: { marginBottom: 12, gap: 6 },
  hint: { fontSize: 12, color: C.textSub },
  seconds: { width: 90 },
  multi: { minHeight: 64 },
  choice: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  choiceItem: {
    borderWidth: 1, borderColor: C.border, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: C.card,
  },
  choiceOn: { borderColor: C.primary, backgroundColor: C.blueLt },
  choiceText: { fontSize: 13, color: C.textSub, fontWeight: '500' },
  choiceTextOn: { color: C.primary },
  sheetActions: { marginTop: 12, marginBottom: 8 },
  approved: { borderColor: C.green },
  qHead: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 8 },
  qNumber: {
    width: 24, height: 24, borderRadius: 12, backgroundColor: C.gray100, textAlign: 'center', lineHeight: 24,
    fontSize: 12, fontWeight: '700', color: C.gray600, overflow: 'hidden',
  },
  qText: { fontSize: 15, color: C.text, lineHeight: 21 },
  options: { gap: 6, marginTop: 10 },
  option: {
    flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: C.border, borderRadius: 8,
    paddingHorizontal: 10, paddingVertical: 7,
  },
  optionRight: { borderColor: C.green, backgroundColor: C.greenLt },
  optionText: { flex: 1, fontSize: 14, color: C.text },
  optionTextRight: { color: C.greenDk, fontWeight: '600' },
  optionEdit: { marginBottom: 6 },
  suggested: { marginTop: 10, gap: 4, backgroundColor: C.gray50, borderRadius: 8, padding: 10 },
  body: { fontSize: 14, color: C.text, lineHeight: 20 },
  explanation: { fontSize: 13, color: C.textSub, lineHeight: 19, marginTop: 10 },
  meta: { fontSize: 12, color: C.textSub, flexShrink: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 },
})
