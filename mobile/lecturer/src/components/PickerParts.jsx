// Pickers shared by list and analytics screens: a dropdown and the time-range bar (whole semester, a week or
// month stepped with ‹ ›, or a custom range).
import { useState } from 'react'
import { View, Text, TouchableOpacity, TextInput, Modal, FlatList, StyleSheet } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { IxSheet, Btn, ixStyles } from './InteractionParts'
import { RANGE_KINDS, makeRange, stepRange, canStep, isLatest, customRange, rangeLabel } from '../services/range'
import { C } from '../theme'

export function Dropdown({ value, items, onChange, testID }) {
  const [open, setOpen] = useState(false)
  const selected = items.find(i => i.value === value)
  return (
    <>
      <TouchableOpacity style={dd.box} onPress={() => setOpen(true)} activeOpacity={0.7} testID={testID}
        accessibilityRole="button">
        <Text style={dd.label} numberOfLines={1}>{selected?.label ?? '—'}</Text>
        <Ionicons name="chevron-down" size={14} color={C.text} />
      </TouchableOpacity>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <TouchableOpacity style={dd.overlay} onPress={() => setOpen(false)} activeOpacity={1}>
          <View style={dd.sheet}>
            <FlatList
              data={items}
              keyExtractor={i => String(i.value)}
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={[dd.option, item.value === value && dd.optionActive]}
                  onPress={() => { onChange(item.value); setOpen(false) }}
                  testID={testID ? `${testID}-option` : undefined}
                >
                  <Text style={[dd.optionText, item.value === value && dd.optionTextActive]}>{item.label}</Text>
                </TouchableOpacity>
              )}
            />
          </View>
        </TouchableOpacity>
      </Modal>
    </>
  )
}

export function RangeBar({ range, onChange, testID = 'analytics-range' }) {
  const [picking, setPicking] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [error, setError] = useState(null)

  const openCustom = () => {
    const start = range.from ? range : makeRange('custom')
    setFrom(start.from)
    setTo(start.to)
    setError(null)
    setPicking(true)
  }
  const pickKind = (kind) => {
    if (kind === 'custom') openCustom()
    else if (kind !== range.kind) onChange(makeRange(kind))
  }
  const apply = () => {
    const r = customRange(from, to)
    if (r.error) { setError(r.error); return }
    setPicking(false)
    onChange(r.range)
  }

  return (
    <View style={s.rangeRow}>
      <View style={s.rangeKind}>
        <Dropdown value={range.kind} items={RANGE_KINDS} onChange={pickKind} testID={testID} />
      </View>
      {canStep(range) ? (
        <View style={s.stepper}>
          <TouchableOpacity style={s.stepBtn} onPress={() => onChange(stepRange(range, -1))} testID={`${testID}-prev`}
            accessibilityRole="button" accessibilityLabel={`Earlier ${range.kind}`}>
            <Ionicons name="chevron-back" size={16} color={C.text} />
          </TouchableOpacity>
          <Text style={s.rangeLabel} testID={`${testID}-label`}>{rangeLabel(range)}</Text>
          <TouchableOpacity style={[s.stepBtn, isLatest(range) && s.disabled]} disabled={isLatest(range)}
            onPress={() => onChange(stepRange(range, 1))} testID={`${testID}-next`} accessibilityRole="button"
            accessibilityLabel={`Later ${range.kind}`} accessibilityState={{ disabled: isLatest(range) }}>
            <Ionicons name="chevron-forward" size={16} color={C.text} />
          </TouchableOpacity>
        </View>
      ) : range.kind === 'custom' ? (
        <TouchableOpacity style={s.stepper} onPress={openCustom} testID={`${testID}-custom`} accessibilityRole="button">
          <Ionicons name="calendar-outline" size={15} color={C.primary} />
          <Text style={s.rangeLabel} testID={`${testID}-label`}>{rangeLabel(range)}</Text>
        </TouchableOpacity>
      ) : null}
      <IxSheet visible={picking} title="Custom range" onClose={() => setPicking(false)} testID={`${testID}-sheet`}>
        <View style={s.sheetBody}>
          <Text style={ixStyles.label}>From</Text>
          <TextInput value={from} onChangeText={v => { setFrom(v); setError(null) }} placeholder="YYYY-MM-DD"
            style={ixStyles.input} testID={`${testID}-from`} accessibilityLabel="From date" maxLength={10} />
          <Text style={ixStyles.label}>To</Text>
          <TextInput value={to} onChangeText={v => { setTo(v); setError(null) }} placeholder="YYYY-MM-DD"
            style={ixStyles.input} testID={`${testID}-to`} accessibilityLabel="To date" maxLength={10} />
          <Text style={ixStyles.meta}>Both days are included.</Text>
          {error ? <Text style={ixStyles.formError} testID={`${testID}-error`}>{error}</Text> : null}
          <Btn label="Show this range" kind="primary" wide onPress={apply} testID={`${testID}-apply`} />
        </View>
      </IxSheet>
    </View>
  )
}

const s = StyleSheet.create({
  disabled: { opacity: 0.4 },
  rangeRow: { flexGrow: 1, flexBasis: 300, flexDirection: 'row', alignItems: 'center', gap: 8 },
  rangeKind: { width: 150, flexDirection: 'row' },
  stepper: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderWidth: 1, borderColor: C.border, borderRadius: 8, backgroundColor: C.card, minHeight: 48,
  },
  stepBtn: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  rangeLabel: { flex: 1, textAlign: 'center', fontSize: 13, fontWeight: '500', color: C.text },
  sheetBody: { gap: 10, paddingBottom: 8 },
})

const dd = StyleSheet.create({
  box: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6,
    borderWidth: 1, borderColor: C.border, borderRadius: 8, backgroundColor: C.card,
    paddingHorizontal: 12, minHeight: 48,
  },
  label: { flex: 1, fontSize: 13, fontWeight: '500', color: C.text },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: C.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, maxHeight: 320, paddingVertical: 8,
  },
  option: { paddingHorizontal: 20, paddingVertical: 14, minHeight: 48 },
  optionActive: { backgroundColor: C.blueLt },
  optionText: { fontSize: 14, color: C.text },
  optionTextActive: { color: C.primary, fontWeight: '600' },
})
