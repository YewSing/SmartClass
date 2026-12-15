// Building blocks of the quiz pages (Module 6, plan-shino.md S50): a row of choice buttons, the question
// editor and the "regenerate" sheet. The other quiz page parts are in QuizKit.
import { useEffect, useState } from 'react'
import { View, Text, TextInput, TouchableOpacity, StyleSheet } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { Btn, IxSheet, ixStyles } from './InteractionParts'
import { emptyQuestion, questionForm, questionBody, MAX_OPTIONS } from '../services/quiz'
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
    borderWidth: 1, borderColor: C.border, borderRadius: 8, paddingHorizontal: 12, minHeight: 48,
    justifyContent: 'center', backgroundColor: C.card,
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
