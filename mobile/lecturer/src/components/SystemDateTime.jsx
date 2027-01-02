// The calendar button of a date-time field on a phone: it opens the phone's own date picker, then its time
// picker (Android), or one sheet with both (iOS). `value` and `min` are "YYYY-MM-DD HH:MM" or ''.
// SystemDateTime.web.jsx is the browser's.
import { useState } from 'react'
import { Alert, Modal, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { dateToText, textToDate } from '../services/quiz'
import { C } from '../interactionTheme'

// Loaded on the first tap: an app built before the picker was added doesn't have it, and can still type the time
const picker = () => {
  try { return require('@react-native-community/datetimepicker') } catch { return null }
}

export default function SystemDateTime({ value, min, onPick, label, testID }) {
  const [draft, setDraft] = useState(null)       // iOS: the time being chosen while the sheet is open
  const minimumDate = textToDate(min) ?? undefined

  const open = () => {
    const native = picker()
    if (!native) { Alert.alert('Type the date and time', 'This version of the app has no date picker.'); return }
    const start = textToDate(value) ?? minimumDate ?? new Date()
    if (Platform.OS === 'ios') { setDraft(start); return }
    const { DateTimePickerAndroid } = native
    DateTimePickerAndroid.open({
      value: start, mode: 'date', minimumDate,
      onChange: (event, day) => {
        if (event.type !== 'set' || !day) return
        DateTimePickerAndroid.open({
          value: start, mode: 'time', is24Hour: true,
          onChange: (e, time) => {
            if (e.type !== 'set' || !time) return
            const picked = new Date(day)
            picked.setHours(time.getHours(), time.getMinutes(), 0, 0)
            onPick(dateToText(picked))
          },
        })
      },
    })
  }

  const IosPicker = draft ? picker().default : null
  return (
    <>
      <TouchableOpacity style={s.button} onPress={open} testID={testID ? `${testID}-calendar` : undefined}
        accessibilityRole="button" accessibilityLabel={`Choose ${label}`}>
        <Ionicons name="calendar-outline" size={20} color={C.primary} />
      </TouchableOpacity>
      {IosPicker ? (
        <Modal visible transparent animationType="slide" onRequestClose={() => setDraft(null)}>
          <View style={s.overlay}>
            <TouchableOpacity style={StyleSheet.absoluteFill} onPress={() => setDraft(null)} accessibilityLabel="Close" />
            <View style={s.sheet}>
              <IosPicker value={draft} mode="datetime" display="inline" minimumDate={minimumDate} themeVariant="light"
                onChange={(_, d) => { if (d) setDraft(d) }} />
              <TouchableOpacity style={s.set} onPress={() => { onPick(dateToText(draft)); setDraft(null) }} accessibilityRole="button">
                <Text style={s.setText}>Set</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  )
}

const s = StyleSheet.create({
  button: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: C.card, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, paddingBottom: 32 },
  set: { minHeight: 48, borderRadius: 10, backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center' },
  setText: { fontSize: 15, fontWeight: '700', color: '#fff' },
})
