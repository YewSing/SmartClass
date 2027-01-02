// Choosing course materials for the AI quiz draft: the course's Moodle sections, folded, in a list that
// scrolls inside itself so many files never fill the sheet. Ticking a section ticks everything in it;
// opening it shows its files. Used by the "Draft with AI" and "Change the draft with AI" sheets.
import { useState } from 'react'
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { materialSections, toggleMaterials } from '../services/quiz'
import { C } from '../interactionTheme'

const TICK = { all: ['checkbox', C.primary], some: ['remove-circle', C.primary], none: ['square-outline', C.textHint] }

function Tick({ state }) {
  const [icon, color] = TICK[state]
  return <Ionicons name={icon} size={20} color={color} />
}

export default function MaterialPicker({ materials, chosen, onChange, disabled, testID, noneText, emptyText, emptyTestID }) {
  const [opened, setOpened] = useState({})
  if (materials == null) return <ActivityIndicator color={C.primary} style={s.spin} />
  if (!materials.length) return <Text style={s.none} testID={emptyTestID}>{emptyText}</Text>
  const sections = materialSections(materials)
  return (
    <View style={s.wrap}>
      <View style={s.status}>
        <Text style={s.statusText} testID={`${testID}-count`}>
          {chosen.length ? `${chosen.length} of ${materials.length} selected` : noneText ?? `All ${materials.length} materials`}
        </Text>
        {chosen.length ? (
          <TouchableOpacity style={s.clear} onPress={() => onChange([])} disabled={disabled} testID={`${testID}-clear`} accessibilityRole="button">
            <Text style={s.clearText}>Clear</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      <ScrollView style={s.list} nestedScrollEnabled keyboardShouldPersistTaps="handled">
        {sections.map((sec, i) => {
          const ids = sec.materials.map(m => m.id)
          const on = ids.filter(id => chosen.includes(id)).length
          const open = opened[sec.name] ?? sections.length === 1
          return (
            <View key={sec.name} style={i > 0 && s.line}>
              <View style={[s.head, on > 0 && s.headOn]}>
                <TouchableOpacity style={s.tick} disabled={disabled} onPress={() => onChange(toggleMaterials(chosen, ids))}
                  testID={`${testID}-section`} accessibilityRole="checkbox" accessibilityLabel={`Everything in ${sec.name}`}
                  accessibilityState={{ checked: on === ids.length ? true : on ? 'mixed' : false }}>
                  <Tick state={on === ids.length ? 'all' : on ? 'some' : 'none'} />
                  <Text style={s.name} numberOfLines={2}>{sec.name}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={s.fold} onPress={() => setOpened(o => ({ ...o, [sec.name]: !open }))}
                  testID={`${testID}-section-open`} accessibilityRole="button" accessibilityState={{ expanded: open }}
                  accessibilityLabel={`${open ? 'Hide' : 'Show'} the files of ${sec.name}`}>
                  <Text style={s.count}>{on ? `${on}/${ids.length}` : ids.length}</Text>
                  <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={C.textSub} />
                </TouchableOpacity>
              </View>
              {open ? sec.materials.map(m => {
                const ticked = chosen.includes(m.id)
                return (
                  <TouchableOpacity key={m.id} style={s.file} disabled={disabled} onPress={() => onChange(toggleMaterials(chosen, [m.id]))}
                    testID={testID} accessibilityRole="checkbox" accessibilityState={{ checked: ticked }}>
                    <Tick state={ticked ? 'all' : 'none'} />
                    <Text style={[s.fileName, ticked && s.fileOn]} numberOfLines={2}>{m.title}</Text>
                  </TouchableOpacity>
                )
              }) : null}
            </View>
          )
        })}
      </ScrollView>
    </View>
  )
}

const s = StyleSheet.create({
  spin: { alignSelf: 'flex-start', marginVertical: 8 },
  none: { fontSize: 12, color: C.textHint, lineHeight: 17, marginBottom: 10 },
  wrap: { borderWidth: 1.5, borderColor: C.border, borderRadius: 10, overflow: 'hidden', marginBottom: 12 },
  status: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48, paddingLeft: 12,
    backgroundColor: C.gray50, borderBottomWidth: 1, borderBottomColor: C.border,
  },
  statusText: { fontSize: 12, fontWeight: '700', color: C.textSub },
  clear: { minHeight: 48, paddingHorizontal: 14, justifyContent: 'center' },
  clearText: { fontSize: 12, fontWeight: '700', color: C.primary },
  list: { maxHeight: 232 },
  line: { borderTopWidth: 1, borderTopColor: C.border },
  head: { flexDirection: 'row', alignItems: 'center' },
  headOn: { backgroundColor: C.blueLt },
  tick: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingLeft: 12, paddingVertical: 6 },
  name: { flex: 1, fontSize: 13, fontWeight: '700', color: C.text },
  fold: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6, minWidth: 64, minHeight: 48, paddingRight: 12 },
  count: { fontSize: 12, fontWeight: '600', color: C.textSub },
  file: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingLeft: 30, paddingRight: 12, paddingVertical: 6 },
  fileName: { flex: 1, fontSize: 13, color: C.text },
  fileOn: { color: C.blueDk, fontWeight: '600' },
})
