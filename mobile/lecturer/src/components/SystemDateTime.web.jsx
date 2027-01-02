// The calendar button of a date-time field in a browser: it opens the browser's own date and time picker.
// `value` and `min` are "YYYY-MM-DD HH:MM" or ''. SystemDateTime.jsx is the phone's.
import { createElement, useRef } from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { C } from '../interactionTheme'

const toInput = (text) => (text ? text.replace(' ', 'T') : '')

export default function SystemDateTime({ value, min, onPick, label, testID }) {
  const input = useRef(null)
  const open = () => {
    try { input.current.showPicker() } catch { input.current.focus() }   // an old browser has no showPicker
  }
  return (
    <View>
      {createElement('input', {
        ref: input, type: 'datetime-local', value: toInput(value), min: toInput(min) || undefined, tabIndex: -1,
        'aria-hidden': true, 'data-testid': testID ? `${testID}-native` : undefined,
        onChange: (e) => { if (e.target.value) onPick(e.target.value.slice(0, 16).replace('T', ' ')) },
        // kept under the button, so the browser opens its picker there
        style: { position: 'absolute', right: 0, bottom: 0, width: 44, height: 44, opacity: 0, border: 0, padding: 0, pointerEvents: 'none' },
      })}
      <TouchableOpacity style={s.button} onPress={open} testID={testID ? `${testID}-calendar` : undefined}
        accessibilityRole="button" accessibilityLabel={`Choose ${label}`}>
        <Ionicons name="calendar-outline" size={20} color={C.primary} />
      </TouchableOpacity>
    </View>
  )
}

const s = StyleSheet.create({
  button: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
})
