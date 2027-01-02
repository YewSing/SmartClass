// The lecturer's Interaction tab (Module 5): their past and current class sessions that have interaction
// data, one card per course like the Attendance tab, filtered by course and time range. A card opens and
// closes; the first one and one with a class running now start open. Each row's counts use the live screens'
// section colours. A live session opens its live screen (LiveInteraction), an ended one its summary
// (InteractionSummary). Data: GET /lecturer/interaction/sessions.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, RefreshControl } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import Badge from '../components/Badge'
import CourseTitle from '../components/CourseTitle'
import { LoadError, Loading } from '../components/InteractionParts'
import { Dropdown, RangeBar } from '../components/PickerParts'
import { useLecturer } from '../context/LecturerContext'
import * as api from '../services/api'
import { allHistory, historyByCourse, historyRow, courseFilterItems } from '../services/interaction'
import { makeRange, rangeParams } from '../services/range'
import { TONES } from '../interactionTheme'
import { C } from '../theme'

const LATEST = 5   // classes shown per course before "Show all"

function SessionRow({ item, onPress }) {
  const r = historyRow(item)
  return (
    <TouchableOpacity style={[styles.row, r.live && styles.rowLive]} testID="ix-history-row" onPress={() => onPress(r)}
      accessibilityRole="button">
      <View style={[styles.dateBlock, r.live && styles.dateLive]}>
        <Text style={[styles.dateDay, r.live && { color: C.green }]}>{r.day}</Text>
        <Text style={[styles.dateMonth, r.live && { color: C.greenDk }]}>{r.month}</Text>
      </View>
      <View style={styles.info}>
        <View style={styles.rowGap}>
          <Text style={styles.title} numberOfLines={1}>{r.type || 'Class'}</Text>
          {r.live ? <Badge variant="green" dot style={styles.badge}>Live</Badge> : null}
        </View>
        {r.time ? <Text style={styles.sub}>{r.time}</Text> : null}
        <View style={styles.chips}>
          {r.chips.map(c => (
            <View key={c.key} style={[styles.chip, { backgroundColor: TONES[c.tone].lt, borderColor: TONES[c.tone].bd }]}
              testID={`ix-history-chip-${c.key}`}>
              <Text style={[styles.chipText, { color: TONES[c.tone].dk }]}>{c.label}</Text>
            </View>
          ))}
        </View>
      </View>
      <Ionicons name="chevron-forward" size={14} color={C.gray300} />
    </TouchableOpacity>
  )
}

function CourseCard({ card, open, all, onToggle, onShowAll, onPressRow }) {
  const total = card.sessions.length
  const listed = all ? card.sessions : card.sessions.slice(0, LATEST)
  return (
    <View style={styles.card} testID={`ix-history-card-${card.code}`}>
      <TouchableOpacity style={styles.cardHead} onPress={onToggle} testID={`ix-history-toggle-${card.code}`}
        accessibilityRole="button" accessibilityState={{ expanded: open }}>
        <View style={styles.cardName}><CourseTitle code={card.code} name={card.name} /></View>
        <Text style={styles.count} testID="ix-history-count">{total} class{total === 1 ? '' : 'es'}</Text>
        <Ionicons name={open ? 'chevron-down' : 'chevron-forward'} size={18} color={C.textHint} />
      </TouchableOpacity>
      {open ? listed.map(s => <SessionRow key={s.attendance_session_id} item={s} onPress={onPressRow} />) : null}
      {open && listed.length < total ? (
        <TouchableOpacity style={styles.more} onPress={onShowAll} testID={`ix-history-more-${card.code}`} accessibilityRole="button">
          <Text style={styles.moreText}>Show all {total} classes</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  )
}

export default function InteractionSessions({ navigation }) {
  const { state, loadAllClasses } = useLecturer()
  const [course, setCourse] = useState('all')
  const [range, setRange] = useState(() => makeRange('semester'))
  const filter = { courseId: course === 'all' ? null : course, ...rangeParams(range) }
  const filterKey = `${filter.courseId ?? ''}:${filter.from ?? ''}:${filter.to ?? ''}`
  const [items, setItems] = useState(null)        // null until the sessions arrive
  const [error, setError] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [toggled, setToggled] = useState({})      // course code -> opened or closed by hand
  const [showAll, setShowAll] = useState({})
  const seq = useRef(0)                            // a newer load wins over an older one
  const cards = useMemo(() => historyByCourse(items), [items])

  const load = useCallback(async () => {
    const mine = ++seq.current
    try {
      const sessions = await allHistory((offset, limit) => api.getInteractionSessions(offset, limit, filter))
      if (mine !== seq.current) return
      setItems(sessions)
      setError(null)
    } catch (e) {
      if (mine === seq.current) setError(e.message ?? 'Could not load the sessions')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- filterKey stands for filter
  }, [filterKey])

  useEffect(() => { if (!state.allClasses.length) loadAllClasses() }, [state.allClasses.length, loadAllClasses])
  useEffect(() => { setItems(null); setToggled({}); setShowAll({}) }, [filterKey])

  // Re-read whenever the tab comes back into view (a class may have run in between)
  useFocusEffect(useCallback(() => { load() }, [load]))
  useEffect(() => () => { seq.current += 1 }, [])

  const onRefresh = async () => {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  // With a period picked every course is open, to show what is in it
  const isOpen = (card, index) => toggled[card.code] ?? (index === 0 || range.kind !== 'semester' || card.live)
  const openRow = (r) => navigation.navigate(r.live ? 'LiveInteraction' : 'InteractionSummary', { sessionId: r.id })

  return (
    <View style={styles.flex}>
      <Topbar title="Interaction" />
      <View style={styles.filters} testID="ix-history-filters">
        <View style={styles.coursePick}>
          <Dropdown value={course} items={courseFilterItems(state.allClasses)} onChange={setCourse} testID="ix-history-course" />
        </View>
        <RangeBar range={range} onChange={setRange} testID="ix-history-range" />
      </View>
      <ScrollView style={styles.flex} contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} />}>
        {error ? <LoadError message={error} onRetry={load} testID="ix-history-error" /> : null}
        {items == null ? (error ? null : <Loading text="Loading sessions…" />) : !cards.length ? (
          <View style={styles.empty} testID="ix-history-empty">
            <Text style={styles.emptyText}>
              {course === 'all' && range.kind === 'semester' ? 'No class interaction yet.' : 'No class interaction in this period.'}
            </Text>
          </View>
        ) : cards.map((card, i) => {
          const open = isOpen(card, i)
          return (
            <CourseCard key={card.code} card={card} open={open} all={!!showAll[card.code]} onPressRow={openRow}
              onToggle={() => setToggled(t => ({ ...t, [card.code]: !open }))}
              onShowAll={() => setShowAll(a => ({ ...a, [card.code]: true }))} />
          )
        })}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  list: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 24, gap: 12 },
  empty: { alignItems: 'center', justifyContent: 'center', padding: 24 },
  emptyText: { fontSize: 14, color: C.textSub, textAlign: 'center' },
  card: { backgroundColor: C.card, borderRadius: 12, borderWidth: 1, borderColor: C.border, paddingHorizontal: 12, paddingVertical: 4 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 },
  cardName: { flex: 1, minWidth: 0 },
  count: { fontSize: 12, color: C.textSub },
  row: {
    flexDirection: 'row', alignItems: 'center', marginBottom: 8, borderRadius: 10, padding: 10,
    borderWidth: 1, borderColor: C.border, gap: 14,
  },
  rowLive: { borderColor: C.green, borderWidth: 1.5 },
  dateBlock: { width: 44, height: 50, borderRadius: 8, backgroundColor: C.gray100, alignItems: 'center', justifyContent: 'center' },
  dateLive: { backgroundColor: C.greenLt },
  dateDay: { fontSize: 20, fontWeight: '800', color: C.text },
  dateMonth: { fontSize: 10, fontWeight: '600', color: C.textSub, textTransform: 'uppercase', letterSpacing: 0.5 },
  info: { flex: 1, minWidth: 0, gap: 4 },
  title: { fontSize: 14, fontWeight: '600', color: C.text, flexShrink: 1 },
  sub: { fontSize: 12, color: C.textSub },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  badge: { paddingVertical: 2, paddingHorizontal: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  chip: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, borderWidth: 1 },
  chipText: { fontSize: 11, fontWeight: '500' },
  filters: {
    flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, paddingVertical: 10,
    backgroundColor: C.card, borderBottomWidth: 1, borderBottomColor: C.border,
  },
  coursePick: { flexGrow: 1, flexBasis: 220, flexDirection: 'row' },
  more: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  moreText: { fontSize: 13, fontWeight: '600', color: C.primary },
})
