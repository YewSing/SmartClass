// Building blocks of the quiz pages: a section card with a
// coloured title chip, a number field with −/+ steppers, a date-time field with the device's own date picker,
// the block under a question that explains its answer, and small coloured action buttons for the question cards.
import { useState } from 'react'
import { View, Text, TextInput, TouchableOpacity, StyleSheet } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { C } from '../interactionTheme'
import SystemDateTime from './SystemDateTime'
import { normalizeTimeInput, phaseBadge, quizMeta, quizPhase, quizWhen, readDateTime, TIME_FORMAT } from '../services/quiz'

const TINT = {
  blue: [C.blueLt, C.blueDk], green: [C.greenLt, C.greenDk], red: [C.redLt, C.redDk],
  orange: [C.orangeLt, C.orangeDk], gray: [C.gray100, C.textSub], purple: [C.purpleLt, C.purpleDk],
  yellow: [C.yellowLt, C.yellowDk], teal: [C.tealLt, C.tealDk],
}

/** A white card with a coloured title chip on the left and `right` on the right. `topic`: the question's
 * topic, in its own colour beside the title chip (under it when there is no room). */
export function QuizSection({ tint = 'blue', badge, topic, right, children, style, testID }) {
  const [bg, fg] = TINT[tint] ?? TINT.blue
  return (
    <View style={[s.section, style]} testID={testID}>
      {badge != null ? (
        <View style={s.sectionHead}>
          <View style={s.sectionChips}>
            <View style={[s.sectionBadge, { backgroundColor: bg }]}>
              <Text style={[s.sectionBadgeText, { color: fg }]}>{badge}</Text>
            </View>
            {topic ? (
              <View style={[s.sectionBadge, s.topicBadge]} testID="question-topic">
                <Text style={[s.sectionBadgeText, { color: C.tealDk }]}>{topic}</Text>
              </View>
            ) : null}
          </View>
          {right}
        </View>
      ) : null}
      {children}
    </View>
  )
}

/** Why the answer is right, set apart under a question; the same block the student sees in their result. */
export function Explanation({ children, testID }) {
  return (
    <View style={s.explain}>
      <View style={s.explainHead}>
        <Ionicons name="bulb-outline" size={15} color={C.textSub} />
        <Text style={s.explainTitle}>Explanation</Text>
      </View>
      <Text style={s.explainText} testID={testID}>{children}</Text>
    </View>
  )
}

const ACTION = {
  green: { bg: C.green, fg: '#fff' },
  blue: { bg: C.blueLt, fg: C.blueDk, bd: C.blueBd },
  purple: { bg: C.purpleLt, fg: C.purpleDk, bd: C.purpleBd },
  orange: { bg: C.orangeLt, fg: C.orangeDk, bd: C.orangeBd },
  red: { bg: C.redLt, fg: C.redDk, bd: C.redBd },
  gray: { bg: C.card, fg: C.textSub, bd: C.border },
}

/** A small coloured button, one colour per kind of action; without a `label`, `hint` names it. */
export function ActionPill({ icon, label, hint, tone = 'gray', onPress, disabled, testID }) {
  const t = ACTION[tone] ?? ACTION.gray
  return (
    <TouchableOpacity onPress={onPress} disabled={disabled} testID={testID} accessibilityRole="button"
      accessibilityLabel={label || hint}
      style={[s.action, { backgroundColor: t.bg, borderColor: t.bd ?? t.bg }, disabled && s.dim]}>
      <Ionicons name={icon} size={14} color={t.fg} />
      {label ? <Text style={[s.actionText, { color: t.fg }]}>{label}</Text> : null}
    </TouchableOpacity>
  )
}

/** Number input with −/+ steppers (still typeable). */
export function NumberField({ value, onChange, min = 1, max = 999, step = 1, testID }) {
  const clamp = (v) => Math.max(min, Math.min(max, v))
  const bump = (dir) => {
    const cur = parseInt(value, 10)
    onChange(String(clamp((Number.isNaN(cur) ? min : cur) + dir * step)))
  }
  return (
    <View style={s.numRow}>
      <TouchableOpacity style={s.stepBtn} onPress={() => bump(-1)} testID={testID ? `${testID}-dec` : undefined}
        accessibilityLabel="Less">
        <Ionicons name="remove" size={16} color={C.text} />
      </TouchableOpacity>
      <TextInput style={s.inputNum} value={value} onChangeText={onChange} keyboardType="number-pad" testID={testID} />
      <TouchableOpacity style={s.stepBtn} onPress={() => bump(1)} testID={testID ? `${testID}-inc` : undefined}
        accessibilityLabel="More">
        <Ionicons name="add" size={16} color={C.text} />
      </TouchableOpacity>
    </View>
  )
}

/** A date-time field: `value` is "YYYY-MM-DD HH:MM" or ''. It can be typed in other ways too ("Jan 1", "1/4",
 *  "1-1-2027 9pm"), which become that format when the field is left, or picked with the device's own date picker.
 *  `end`: a day typed without a time means the end of that day. */
export function DateTimeField({ value, onChange, label = 'date and time', end = false, min, error, testID }) {
  const [unread, setUnread] = useState(false)
  const change = (text) => { setUnread(false); onChange(text) }
  const leave = () => {
    const read = readDateTime(value, { end })
    setUnread(read == null)
    if (read != null && read !== value) onChange(read)
  }
  const wrong = unread ? `Use ${TIME_FORMAT}` : error
  return (
    <View style={s.dateWrap}>
      <View style={[s.dateBtn, wrong && s.dateWrong]}>
        <TextInput style={s.dateInput} value={value} onChangeText={(text) => change(normalizeTimeInput(text, true))} onBlur={leave}
          placeholder={TIME_FORMAT} placeholderTextColor={C.textHint} autoCorrect={false} testID={testID} accessibilityLabel={label} />
        <SystemDateTime value={readDateTime(value, { end }) ?? ''} min={min} onPick={change} label={label} testID={testID} />
      </View>
      {wrong ? <Text style={s.dateError} testID={testID ? `${testID}-error` : undefined}>{wrong}</Text> : null}
    </View>
  )
}

const DOT = { green: C.green, blue: C.blueDk, orange: C.orange, gray: C.gray500 }
const TEXT = { green: C.greenDk, blue: C.blueDk, orange: C.orangeDk, gray: C.textSub }

function StatusPill({ quiz }) {
  const p = phaseBadge(quizPhase(quiz))
  return (
    <View style={[rs.pill, { backgroundColor: TINT[p.dot][0] }]} testID="quiz-row-status">
      <View style={[rs.pillDot, { backgroundColor: DOT[p.dot] }]} />
      <Text style={[rs.pillText, { color: TEXT[p.dot] }]}>{p.label}</Text>
    </View>
  )
}

/** A quiz in a course's list, always laid out the same: title and state, then its one date, then its size. */
export function QuizRow({ quiz, onPress }) {
  const when = quizWhen(quiz)
  return (
    <TouchableOpacity style={rs.quizCard} onPress={onPress} testID="quiz-row" accessibilityRole="button">
      <View style={rs.quizTitleRow}>
        <Text style={rs.quizTitle} numberOfLines={2}>{quiz.title || 'Untitled quiz'}</Text>
        <StatusPill quiz={quiz} />
      </View>
      {when ? (
        <View style={rs.when} testID="quiz-row-when">
          <Ionicons name="time-outline" size={15} color={TEXT[when.tone]} />
          <Text style={[rs.whenText, { color: TEXT[when.tone] }]}>{[when.label, when.time].filter(Boolean).join(' ')}</Text>
        </View>
      ) : null}
      <Text style={rs.quizMeta}>{quizMeta(quiz)}</Text>
    </TouchableOpacity>
  )
}

const rs = StyleSheet.create({
  quizCard: {
    gap: 6, backgroundColor: C.card, borderRadius: 10, padding: 14, marginBottom: 8, borderWidth: 1, borderColor: C.border,
  },
  quizTitleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  quizTitle: { fontSize: 15, fontWeight: '700', color: C.text, flexShrink: 1 },
  when: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  whenText: { fontSize: 13, fontWeight: '700', flexShrink: 1 },
  quizMeta: { fontSize: 12, color: C.textSub },
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3,
  },
  pillDot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontSize: 11, fontWeight: '700' },
})

export const kit = StyleSheet.create({
  subLabel: { fontSize: 12, fontWeight: '700', color: C.text, marginBottom: 6 },
  hint: { fontSize: 12, color: C.textHint, lineHeight: 17, marginBottom: 10 },
  input: {
    minHeight: 48, borderWidth: 1.5, borderColor: C.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8,
    fontSize: 14, color: C.text, backgroundColor: C.card, marginBottom: 10,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  chip: {
    paddingHorizontal: 12, minHeight: 48, justifyContent: 'center', borderRadius: 8, borderWidth: 1.5,
    borderColor: C.border, backgroundColor: C.card, maxWidth: '100%',
  },
  chipOn: { borderColor: C.primary, backgroundColor: C.blueLt },
  chipText: { fontSize: 12, color: C.text },
  chipTextOn: { color: C.primary, fontWeight: '700' },
  pills: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  pill: {
    flex: 1, minHeight: 48, borderRadius: 8, borderWidth: 1.5, borderColor: C.border, alignItems: 'center',
    justifyContent: 'center', backgroundColor: C.card,
  },
  pillOn: { backgroundColor: C.primary, borderColor: C.primary },
  pillText: { fontSize: 13, fontWeight: '600', color: C.textSub },
  pillTextOn: { color: '#fff' },
  btnRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  btn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 48, borderRadius: 10 },
  btnPrimary: { backgroundColor: C.primary },
  btnGreen: { backgroundColor: C.green },
  btnOutline: { borderWidth: 1.5, borderColor: C.border, backgroundColor: C.card },
  btnDisabled: { backgroundColor: C.gray300 },
  btnPrimaryText: { fontSize: 15, fontWeight: '700', color: '#fff' },
  btnOutlineText: { fontSize: 15, fontWeight: '600', color: C.text },
})

const s = StyleSheet.create({
  ...kit,
  dim: { opacity: 0.45 },
  section: { backgroundColor: C.card, borderRadius: 12, padding: 16, marginBottom: 12, borderWidth: 1, borderColor: C.border },
  sectionHead: { flexDirection: 'row', alignItems: 'center', marginBottom: 10, gap: 8 },
  sectionBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  sectionChips: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  topicBadge: { backgroundColor: C.tealLt, maxWidth: '100%' },
  sectionBadgeText: { fontSize: 12, fontWeight: '800' },
  explain: {
    marginTop: 10, borderRadius: 8, borderLeftWidth: 3, borderLeftColor: C.gray400, backgroundColor: C.gray50,
    paddingHorizontal: 10, paddingVertical: 8, gap: 4,
  },
  explainHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  explainTitle: { fontSize: 12, fontWeight: '700', color: C.textSub },
  explainText: { fontSize: 14, color: C.text, lineHeight: 20 },
  action: {
    flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 8, borderWidth: 1, paddingHorizontal: 12, minHeight: 48,
  },
  actionText: { fontSize: 12, fontWeight: '700' },
  numRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 10 },
  stepBtn: {
    width: 48, height: 48, borderRadius: 8, borderWidth: 1.5, borderColor: C.border, alignItems: 'center',
    justifyContent: 'center', backgroundColor: C.card,
  },
  inputNum: {
    flex: 1, minWidth: 40, height: 48, borderWidth: 1.5, borderColor: C.border, borderRadius: 8, paddingHorizontal: 8,
    fontSize: 14, color: C.text, backgroundColor: C.card, textAlign: 'center',
  },
  dateWrap: { marginBottom: 10 },
  dateBtn: {
    flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingLeft: 12, borderWidth: 1.5,
    borderColor: C.border, borderRadius: 10, backgroundColor: C.card, overflow: 'hidden',
  },
  dateWrong: { borderColor: C.red },
  dateError: { fontSize: 12, color: C.redDk, marginTop: 4 },
  dateInput: { flex: 1, minWidth: 0, minHeight: 44, fontSize: 14, color: C.text },
})
