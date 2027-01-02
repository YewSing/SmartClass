import { Modal, View, Text, TouchableOpacity, StyleSheet } from 'react-native'
import { C } from '../theme'

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const minutes = (v) => v && /^\d{2}:\d{2}$/.test(v) ? Number(v.slice(0, 2)) * 60 + Number(v.slice(3)) : null

export default function StartSessionDialog({ visible, cls, sessions, classes, busy, onClose, onStart }) {
  if (!cls) return null
  const prior = sessions.find(s => s.class_id === cls.id && (s.class_date ?? s.date) === today() &&
    ['closed', 'needs_confirmation'].includes(s.status))
  const now = new Date()
  const slotStart = minutes(cls.start_time)
  const slotEnd = minutes(cls.end_time)
  const previousEnd = prior ? minutes(prior.ends_at?.slice(11, 16)) : null
  const currentSlot = Boolean(prior && cls.day_of_week === DAYS[now.getDay()] && slotStart != null && slotEnd != null &&
    now.getHours() * 60 + now.getMinutes() >= slotStart - 10 &&
    now.getHours() * 60 + now.getMinutes() < Math.max(slotEnd, previousEnd ?? slotEnd))
  const choiceNeeded = Boolean(prior && !currentSlot)
  const live = sessions.filter(s => s.open)
  const otherLive = live.find(s => s.class_id !== cls.id)
  const run = (previous_session, end_other_session = false) => onStart({ previous_session, end_other_session })
  const schedule = [cls.day_of_week, cls.start_time && cls.end_time ? `${cls.start_time}–${cls.end_time}` : null, cls.room]
    .filter(Boolean).join(' · ') || 'No fixed time'
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
    <View style={s.overlay}><View style={s.dialog}>
      <Text style={s.title}>Start this class?</Text>
      <Text style={s.className}>{cls.code} · {cls.name}</Text>
      <Text style={s.meta}>{cls.label || (cls.type === 'LECTURE' ? 'Lecture' : 'Tutorial')} · {schedule}</Text>
      {otherLive ? <Text style={s.note}>
        {live.filter(s => s.class_id !== cls.id).map(s => {
          const c = classes.find(x => x.id === s.class_id)
          return c ? `${c.code} ${c.label || (c.type === 'LECTURE' ? 'Lecture' : 'Tutorial')}` : 'Another class'
        }).join(', ')} {live.filter(s => s.class_id !== cls.id).length === 1 ? 'is' : 'are'} live.
        Ending it marks unrecorded students Absent and sends marks to SPeCTRUM.
      </Text> : null}
      {prior ? <Text style={s.note}>A session from today started at {prior.time || 'an earlier time'} and ended at {prior.closed_time || 'an earlier time'}.</Text> : null}
      <View style={s.actions}>
        <TouchableOpacity style={s.cancel} onPress={onClose} disabled={busy}><Text style={s.cancelText}>Cancel</Text></TouchableOpacity>
        {otherLive ? (choiceNeeded ? <>
          <TouchableOpacity style={s.primary} disabled={busy} onPress={() => run('continue', true)}><Text style={s.primaryText}>End it and continue previous</Text></TouchableOpacity>
          <TouchableOpacity style={s.secondary} disabled={busy} onPress={() => run('new', true)}><Text style={s.cancelText}>End it and start new</Text></TouchableOpacity>
        </> : <TouchableOpacity style={s.primary} disabled={busy}
          onPress={() => run(undefined, true)}><Text style={s.primaryText}>End it and start this one</Text></TouchableOpacity>) : choiceNeeded ? <>
          <TouchableOpacity style={s.primary} disabled={busy} onPress={() => run('continue')}><Text style={s.primaryText}>Continue previous session</Text></TouchableOpacity>
          <TouchableOpacity style={s.secondary} disabled={busy} onPress={() => run('new')}><Text style={s.cancelText}>Start new session</Text></TouchableOpacity>
        </> : <TouchableOpacity style={s.primary} disabled={busy} onPress={() => run(undefined)}><Text style={s.primaryText}>{busy ? 'Starting…' : 'Start'}</Text></TouchableOpacity>}
      </View>
    </View></View>
  </Modal>
}

const s = StyleSheet.create({ overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,.45)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  dialog: { width: '100%', maxWidth: 480, borderRadius: 14, padding: 20, backgroundColor: C.card, gap: 10 },
  title: { fontSize: 18, fontWeight: '700', color: C.text }, className: { fontSize: 15, fontWeight: '600', color: C.text },
  meta: { fontSize: 13, color: C.textSub }, note: { fontSize: 13, lineHeight: 19, color: C.textSub, marginTop: 4 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, marginTop: 10 },
  cancel: { paddingHorizontal: 14, paddingVertical: 11 }, secondary: { borderWidth: 1, borderColor: C.border, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 11 },
  primary: { backgroundColor: C.primary, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 11 },
  cancelText: { fontSize: 13, fontWeight: '600', color: C.text }, primaryText: { fontSize: 13, fontWeight: '700', color: '#fff' },
})
