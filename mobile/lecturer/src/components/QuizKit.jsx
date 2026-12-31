// Building blocks of the quiz pages: a section card with a
// coloured title chip, a number field with −/+ steppers, a date-time field with a calendar picker that
// works on web too, and small coloured action buttons for the question cards.
import { useState } from 'react'
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, Modal, ScrollView, Platform, useWindowDimensions,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { C } from '../interactionTheme'
import { normalizeTimeInput, parseTime, phaseBadge, quizMeta, quizPhase, shownTime } from '../services/quiz'

const TINT = {
  blue: [C.blueLt, C.blueDk], green: [C.greenLt, C.greenDk], red: [C.redLt, C.redDk],
  orange: [C.orangeLt, C.orangeDk], gray: [C.gray100, C.textSub], purple: [C.purpleLt, C.purpleDk],
  yellow: [C.yellowLt, C.yellowDk], teal: [C.tealLt, C.tealDk],
}

/** A white card with a coloured title chip on the left and `right` on the right. */
export function QuizSection({ tint = 'blue', badge, right, children, style, testID }) {
  const [bg, fg] = TINT[tint] ?? TINT.blue
  return (
    <View style={[s.section, style]} testID={testID}>
      {badge != null ? (
        <View style={s.sectionHead}>
          <View style={[s.sectionBadge, { backgroundColor: bg }]}>
            <Text style={[s.sectionBadgeText, { color: fg }]}>{badge}</Text>
          </View>
          <View style={s.flex1} />
          {right}
        </View>
      ) : null}
      {children}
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

/** A small coloured button with an icon and an optional label, one colour per kind of action. */
export function ActionPill({ icon, label, tone = 'gray', onPress, disabled, testID }) {
  const t = ACTION[tone] ?? ACTION.gray
  return (
    <TouchableOpacity onPress={onPress} disabled={disabled} testID={testID} accessibilityRole="button"
      accessibilityLabel={label}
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

const pad = (n) => String(n).padStart(2, '0')
// "YYYY-MM-DD HH:MM" (Malaysia time, as the quiz settings keep it) <-> Date on this device
const toText = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
const fromText = (t) => {
  const parsed = parseTime(t)
  if (!parsed) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(parsed)
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : null
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

/** Editable date-time field ("YYYY-MM-DD HH:MM" or '') with a calendar picker and quick chips. */
export function DateTimeField({ value, onChange, placeholder = 'YYYY-MM-DD HH:MM', testID }) {
  const { height: windowHeight } = useWindowDimensions()
  const [open, setOpen] = useState(false)
  const [pickerHeight, setPickerHeight] = useState(0)
  const [month, setMonth] = useState(() => fromText(value) ?? new Date())
  const [sel, setSel] = useState(() => fromText(value) ?? new Date())
  const [hourText, setHourText] = useState(pad((fromText(value) ?? new Date()).getHours()))
  const [minuteText, setMinuteText] = useState(pad((fromText(value) ?? new Date()).getMinutes()))

  const show = () => {
    const base = fromText(value) ?? new Date()
    const viewportHeight = Platform.OS === 'web' && typeof window !== 'undefined' ? window.innerHeight : windowHeight
    setPickerHeight(Math.min(720, Math.floor(viewportHeight * 0.9)))
    setSel(base); setMonth(base)
    setHourText(pad(base.getHours())); setMinuteText(pad(base.getMinutes()))
    setOpen(true)
  }
  const first = new Date(month.getFullYear(), month.getMonth(), 1).getDay()
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const selectDate = (d) => {
    setSel(d); setMonth(d)
    setHourText(pad(d.getHours())); setMinuteText(pad(d.getMinutes()))
  }
  const bump = (mins) => selectDate(new Date(sel.getTime() + mins * 60000))
  const editTime = (part, text) => {
    if (!/^\d{0,2}$/.test(text)) return
    const hour = part === 'hour'
    const number = text === '' ? null : Number(text)
    if (hour) setHourText(text)
    else setMinuteText(text)
    if (number == null || number > (hour ? 23 : 59)) return
    const next = new Date(sel)
    if (hour) next.setHours(number)
    else next.setMinutes(number)
    setSel(next)
  }
  const commitTime = () => {
    const hour = /^\d{1,2}$/.test(hourText) ? Math.min(23, Number(hourText)) : sel.getHours()
    const minute = /^\d{1,2}$/.test(minuteText) ? Math.min(59, Number(minuteText)) : sel.getMinutes()
    const next = new Date(sel)
    next.setHours(hour); next.setMinutes(minute)
    selectDate(next)
    return next
  }
  const QUICK = [
    ['Now', () => new Date()],
    ['+1 hour', () => new Date(Date.now() + 3600000)],
    ['Tomorrow 8am', () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0); return d }],
    ['+2 days', () => new Date(Date.now() + 2 * 86400000)],
    ['+7 days', () => new Date(Date.now() + 7 * 86400000)],
  ]

  return (
    <View style={s.dateBtn}>
      <TextInput style={s.dateInput} value={value} onChangeText={(text) => onChange(normalizeTimeInput(text, true))}
        onBlur={() => onChange(normalizeTimeInput(value))} placeholder={placeholder}
        placeholderTextColor={C.textHint} testID={testID} accessibilityLabel="Date and time" />
      <TouchableOpacity onPress={show} testID={testID ? `${testID}-calendar` : undefined}
        accessibilityRole="button" accessibilityLabel="Choose date and time">
        <Ionicons name="calendar-outline" size={18} color={C.yellowDk} />
      </TouchableOpacity>
      <Modal visible={open} animationType="slide" transparent onRequestClose={() => setOpen(false)}>
        <View style={s.overlay}>
          <View style={[s.picker, { height: pickerHeight }]}
            testID={testID ? `${testID}-picker` : undefined}>
            <ScrollView style={s.pickerScroll} keyboardShouldPersistTaps="handled">
              <View style={s.chipRow}>
                {QUICK.map(([label, make]) => (
                  <TouchableOpacity key={label} style={s.quickChip} onPress={() => selectDate(make())}>
                    <Text style={s.quickText}>{label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={s.monthRow}>
                <TouchableOpacity style={s.stepBtn} onPress={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>
                  <Ionicons name="chevron-back" size={16} color={C.text} />
                </TouchableOpacity>
                <Text style={s.monthLabel}>{MONTHS[month.getMonth()]} {month.getFullYear()}</Text>
                <TouchableOpacity style={s.stepBtn} onPress={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>
                  <Ionicons name="chevron-forward" size={16} color={C.text} />
                </TouchableOpacity>
              </View>
              <View style={s.weekRow}>{DAYS.map((d, i) => <Text key={i} style={s.weekDay}>{d}</Text>)}</View>
              <View style={s.grid}>
                {Array.from({ length: first }).map((_, i) => <View key={`b${i}`} style={s.dayCell} />)}
                {Array.from({ length: days }).map((_, i) => {
                  const on = sel.getFullYear() === month.getFullYear() && sel.getMonth() === month.getMonth() && sel.getDate() === i + 1
                  return (
                    <TouchableOpacity key={i} style={[s.dayCell, on && s.dayOn]}
                      onPress={() => selectDate(new Date(month.getFullYear(), month.getMonth(), i + 1, sel.getHours(), sel.getMinutes()))}>
                      <Text style={[s.dayText, on && s.dayTextOn]}>{i + 1}</Text>
                    </TouchableOpacity>
                  )
                })}
              </View>
              <View style={s.timeRow}>
                {[
                  ['Hour', 'hour', 60, hourText],
                  ['Minute', 'minute', 5, minuteText],
                ].map(([label, part, step, text]) => (
                  <View key={label}>
                    <Text style={s.subLabel}>{label}</Text>
                    <View style={s.timeSteppers}>
                      <TouchableOpacity style={s.stepBtnSm} onPress={() => bump(-step)}><Ionicons name="remove" size={13} color={C.text} /></TouchableOpacity>
                      <TextInput style={s.timeInput} value={text} keyboardType="number-pad" maxLength={2}
                        onChangeText={(next) => editTime(part, next)} onBlur={commitTime}
                        testID={testID ? `${testID}-${part}` : undefined} accessibilityLabel={label} />
                      <TouchableOpacity style={s.stepBtnSm} onPress={() => bump(step)}><Ionicons name="add" size={13} color={C.text} /></TouchableOpacity>
                    </View>
                  </View>
                ))}
              </View>
            </ScrollView>
            <View style={s.btnRow}>
              <TouchableOpacity style={[s.btn, s.btnOutline]} onPress={() => { onChange(''); setOpen(false) }}>
                <Text style={s.btnOutlineText}>Clear</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.btn, s.btnOutline]} onPress={() => setOpen(false)}>
                <Text style={s.btnOutlineText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.btn, s.btnPrimary]} onPress={() => { onChange(toText(commitTime())); setOpen(false) }}
                testID={testID ? `${testID}-set` : undefined}>
                <Text style={s.btnPrimaryText}>Set</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  )
}

const DOT = { green: C.green, blue: C.blueDk, orange: C.orange, gray: C.gray500 }
const TEXT = { green: C.greenDk, blue: C.blueDk, orange: C.orangeDk, gray: C.textHint }

function StatusPill({ quiz }) {
  const p = phaseBadge(quizPhase(quiz))
  return (
    <View style={rs.pill} testID="quiz-row-status">
      <View style={[rs.pillDot, { backgroundColor: DOT[p.dot] }]} />
      <Text style={[rs.pillText, { color: TEXT[p.dot] }]}>{p.label}</Text>
    </View>
  )
}

export function QuizRow({ quiz, code, onPress }) {
  return (
    <TouchableOpacity style={rs.quizCard} onPress={onPress} testID="quiz-row">
      <View style={rs.flex1}>
        <View style={rs.quizTitleRow}>
          <Text style={rs.quizTitle} numberOfLines={1}>{quiz.title || 'Untitled quiz'}</Text>
          <StatusPill quiz={quiz} />
        </View>
        <Text style={rs.quizMeta}>{quizMeta(quiz, code)}</Text>
        {quiz.closes_at && quiz.status !== 'draft' ? (
          <Text style={rs.quizMeta}>until {shownTime(quiz.closes_at)}</Text>
        ) : null}
      </View>
      <Ionicons name={quiz.status === 'draft' ? 'document-text-outline' : quiz.type === 'game' ? 'game-controller-outline' : 'bar-chart-outline'}
        size={18} color={C.textHint} />
    </TouchableOpacity>
  )
}

const rs = StyleSheet.create({
  flex1: { flex: 1, minWidth: 0 },
  quizCard: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.card, borderRadius: 10,
    padding: 12, marginBottom: 8, borderWidth: 1, borderColor: C.border,
  },
  quizTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  quizTitle: { fontSize: 14, fontWeight: '700', color: C.text, flexShrink: 1 },
  quizMeta: { fontSize: 11, color: C.textHint, marginTop: 2 },
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: C.gray50, borderRadius: 8,
    paddingHorizontal: 6, paddingVertical: 2,
  },
  pillDot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontSize: 10, fontWeight: '700' },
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
  flex1: { flex: 1 },
  dim: { opacity: 0.45 },
  section: { backgroundColor: C.card, borderRadius: 12, padding: 14, marginBottom: 12, borderWidth: 1, borderColor: C.border },
  sectionHead: { flexDirection: 'row', alignItems: 'center', marginBottom: 10, gap: 8 },
  sectionBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  sectionBadgeText: { fontSize: 12, fontWeight: '800' },
  action: {
    flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 8, borderWidth: 1, paddingHorizontal: 12, minHeight: 48,
  },
  actionText: { fontSize: 12, fontWeight: '700' },
  numRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 10 },
  stepBtn: {
    width: 48, height: 48, borderRadius: 8, borderWidth: 1.5, borderColor: C.border, alignItems: 'center',
    justifyContent: 'center', backgroundColor: C.card,
  },
  stepBtnSm: {
    width: 48, height: 48, borderRadius: 8, borderWidth: 1.2, borderColor: C.border, alignItems: 'center',
    justifyContent: 'center', backgroundColor: C.card,
  },
  inputNum: {
    flex: 1, minWidth: 40, height: 48, borderWidth: 1.5, borderColor: C.border, borderRadius: 8, paddingHorizontal: 8,
    fontSize: 14, color: C.text, backgroundColor: C.card, textAlign: 'center',
  },
  dateBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, paddingHorizontal: 10, borderWidth: 1.5,
    borderColor: C.border, borderRadius: 8, backgroundColor: C.card, marginBottom: 10, alignSelf: 'stretch',
  },
  dateInput: { flex: 1, minWidth: 0, minHeight: 44, fontSize: 13, color: C.text },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end', alignItems: 'center' },
  picker: {
    width: '100%', maxWidth: 480, backgroundColor: C.card, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    paddingHorizontal: 20, paddingTop: 14, paddingBottom: 24,
  },
  pickerScroll: { flex: 1, minHeight: 0 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 },
  quickChip: { paddingHorizontal: 12, minHeight: 48, justifyContent: 'center', borderRadius: 8, backgroundColor: C.blueLt },
  quickText: { fontSize: 11, fontWeight: '700', color: C.blueDk },
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  monthLabel: { fontSize: 15, fontWeight: '800', color: C.text },
  weekRow: { flexDirection: 'row', marginBottom: 2 },
  weekDay: { flex: 1, textAlign: 'center', fontSize: 11, fontWeight: '700', color: C.textHint },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  dayCell: { width: `${100 / 7}%`, alignItems: 'center', justifyContent: 'center', height: 48, borderRadius: 8 },
  dayOn: { backgroundColor: C.primary },
  dayText: { fontSize: 13, color: C.text },
  dayTextOn: { color: '#fff', fontWeight: '800' },
  timeRow: { flexDirection: 'row', gap: 24, marginVertical: 12 },
  timeSteppers: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  timeInput: {
    width: 42, height: 48, borderWidth: 1.2, borderColor: C.border, borderRadius: 8, padding: 0,
    fontSize: 16, fontWeight: '800', color: C.text, textAlign: 'center', backgroundColor: C.card,
  },
})
