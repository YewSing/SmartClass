// A small date box holding "YYYY-MM-DD" or ''. In a browser it is the browser's own date picker; on a
// phone it opens a small calendar. The same file is in both apps.
import { createElement, useState } from 'react'
import { Modal, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { monthGrid, shownDate } from '../services/range'
import { C } from '../theme'

const SYSTEM_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
const WEEK = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

const box = {
  width: 136, minWidth: 112, flexShrink: 1, height: 40, borderWidth: 1, borderStyle: 'solid', borderColor: C.border, borderRadius: 8,
  paddingLeft: 8, paddingRight: 8, backgroundColor: C.card,
}

export default function DateField(props) {
  return Platform.OS === 'web' ? <BrowserDate {...props} /> : <CalendarDate {...props} />
}

function BrowserDate({ value, onChange, label, testID }) {
  return createElement('input', {
    type: 'date', value, 'aria-label': label, 'data-testid': testID,
    onChange: (e) => onChange(e.target.value),
    // the page body has no app font to inherit, so name the one React Native Web gives its text
    style: { ...box, fontSize: 13, color: value ? C.text : C.textSub, boxSizing: 'border-box', fontFamily: SYSTEM_FONT },
  })
}

function CalendarDate({ value, onChange, label, testID }) {
  const [month, setMonth] = useState(null)   // the open month as { y, m }, or null while closed
  const open = () => {
    const now = new Date()
    setMonth(value ? { y: +value.slice(0, 4), m: +value.slice(5, 7) } : { y: now.getFullYear(), m: now.getMonth() + 1 })
  }
  const close = () => setMonth(null)
  const step = (by) => setMonth(({ y, m }) => ({ y: y + Math.floor((m - 1 + by) / 12), m: ((m - 1 + by + 12) % 12) + 1 }))
  const grid = month ? monthGrid(month.y, month.m) : null
  return (
    <>
      <TouchableOpacity style={[box, s.box]} onPress={open} testID={testID} accessibilityRole="button"
        accessibilityLabel={value ? `${label}, ${shownDate(value)}` : label}>
        <Text style={[s.value, !value && s.hint]}>{value ? shownDate(value) : 'dd/mm/yyyy'}</Text>
        <Ionicons name="calendar-outline" size={15} color={C.textSub} />
      </TouchableOpacity>
      {grid ? (
        <Modal visible transparent animationType="fade" onRequestClose={close}>
          <View style={s.overlay}>
            <TouchableOpacity style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="Close calendar" />
            <View style={s.sheet} testID={`${testID}-calendar`}>
              <View style={s.head}>
                <TouchableOpacity style={s.step} onPress={() => step(-1)} accessibilityLabel="Earlier month">
                  <Ionicons name="chevron-back" size={18} color={C.text} />
                </TouchableOpacity>
                <Text style={s.month}>{grid.label}</Text>
                <TouchableOpacity style={s.step} onPress={() => step(1)} accessibilityLabel="Later month">
                  <Ionicons name="chevron-forward" size={18} color={C.text} />
                </TouchableOpacity>
              </View>
              <View style={s.grid}>
                {WEEK.map((d, i) => <Text key={i} style={[s.cell, s.week]}>{d}</Text>)}
                {grid.cells.map((date, i) => (date ? (
                  <TouchableOpacity key={date} style={[s.cell, s.day, date === value && s.dayOn]}
                    onPress={() => { onChange(date); close() }} testID={`${testID}-${date}`}
                    accessibilityRole="button" accessibilityLabel={shownDate(date)}>
                    <Text style={[s.dayText, date === value && s.dayTextOn]}>{+date.slice(8)}</Text>
                  </TouchableOpacity>
                ) : <View key={`blank${i}`} style={s.cell} />))}
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  )
}

const s = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  value: { fontSize: 13, color: C.text },
  hint: { color: C.textSub },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', alignItems: 'center', justifyContent: 'center' },
  sheet: { width: 328, padding: 10, borderRadius: 16, backgroundColor: C.card },
  head: { flexDirection: 'row', alignItems: 'center' },
  step: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  month: { flex: 1, textAlign: 'center', fontSize: 15, fontWeight: '700', color: C.text },
  grid: { flexDirection: 'row', flexWrap: 'wrap', width: 308 },
  cell: { width: 44, minHeight: 44 },
  week: { minHeight: 24, textAlign: 'center', fontSize: 12, color: C.textSub },
  day: { alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  dayOn: { backgroundColor: C.primary },
  dayText: { fontSize: 14, color: C.text },
  dayTextOn: { color: '#fff', fontWeight: '700' },
})
