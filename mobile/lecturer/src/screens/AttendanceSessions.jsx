import { useEffect, useMemo, useState, useCallback } from 'react'
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet, RefreshControl, useWindowDimensions, Modal, Pressable,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useLecturer } from '../context/LecturerContext'
import Topbar from '../components/Topbar'
import Badge from '../components/Badge'
import CourseTitle from '../components/CourseTitle'
import DateField from '../components/DateField'
import {
  ALL_COURSES, filterSessions, sessionCourses, sessionsByCourse, sessionStateBadge, sessionStateLabel, syncInfo,
} from '../services/attendance'
import { dateFilterError } from '../services/range'
import { useWideLayout } from '../hooks/useWideLayout'
import { C } from '../theme'

const LATEST = 5   // classes shown per course before "Show all"

// One row: course pills on the left, the date range on the right. On a phone the dates are below the pills.
function FilterRow({ courses, course, onCourse, from, to, onFrom, onTo }) {
  const narrow = useWindowDimensions().width < 640
  return (
    <View style={[styles.filterRow, narrow && styles.filterStack]}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[styles.pills, narrow && styles.pillsStack]} contentContainerStyle={styles.pillsContent}>
        {courses.map(c => (
          <TouchableOpacity key={c} testID={`session-course-${c}`} style={[styles.pill, c === course && styles.pillActive]}
            onPress={() => onCourse(c)} hitSlop={{ top: 6, bottom: 6 }}
            accessibilityRole="button" accessibilityState={{ selected: c === course }}>
            <Text style={[styles.pillText, c === course && styles.pillTextActive]}>{c}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      <View style={styles.dates}>
        <DateField value={from} onChange={onFrom} label="From date" testID="session-from" />
        <Text style={styles.dash}>–</Text>
        <DateField value={to} onChange={onTo} label="To date" testID="session-to" />
        {from || to ? (
          <TouchableOpacity style={styles.clearBtn} testID="session-dates-clear" accessibilityRole="button"
            accessibilityLabel="Clear dates" onPress={() => { onFrom(''); onTo('') }}>
            <Ionicons name="close" size={18} color={C.textSub} />
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  )
}

function CountChips({ session: s }) {
  const chip = (n, label, bg, color) => (
    <View style={[styles.chip, { backgroundColor: bg }]}>
      <Text style={[styles.chipText, { color }]}>{n} {label}</Text>
    </View>
  )
  return (
    <View style={styles.chipsRow}>
      {chip(s.present, 'Present', C.greenLt, C.greenDk)}
      {s.late > 0 ? chip(s.late, 'Late', C.orangeLt, C.orangeDk) : null}
      {s.excused > 0 ? chip(s.excused, 'Excused', C.blueLt, C.blueDk) : null}
      {chip(s.absent, 'Absent', C.redLt, C.redDk)}
    </View>
  )
}

export default function AttendanceSessions({ navigation }) {
  const { state, loadSessions, selectSession } = useLecturer()
  const { sessions, allClasses } = state
  const insets = useSafeAreaInsets()
  const wide = useWideLayout()

  useEffect(() => { loadSessions() }, [])

  const [course, setCourse] = useState(ALL_COURSES)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [toggled, setToggled] = useState({})       // course code -> opened or closed by hand
  const [showAll, setShowAll] = useState({})
  const [rateInfo, setRateInfo] = useState(false)
  const courses = useMemo(() => sessionCourses(sessions), [sessions])
  const activeCourse = courses.includes(course) ? course : ALL_COURSES
  const cards = useMemo(() => sessionsByCourse(filterSessions(sessions, { course: activeCourse }), allClasses),
    [sessions, activeCourse, allClasses])
  const dateError = dateFilterError(from, to)
  const filtering = !dateError && Boolean(from || to)
  // The first course starts open, and one with a class running now; with dates picked all are, to show what matches
  const pickDates = (setDate) => (value) => { setDate(value); setToggled({}) }
  const isOpen = (card, index) => toggled[card.code] ?? (index === 0 || filtering || card.sessions.some(s => s.open))

  const [refreshing, setRefreshing] = useState(false)
  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    await loadSessions()
    setRefreshing(false)
  }, [loadSessions])

  const handleSessionClick = (session) => {
    selectSession(session)
    navigation.navigate('AttendanceDetail')
  }

  const renderSession = (s) => {
    const sync = syncInfo(s)
    const counts = s.status === 'open' || s.status === 'closed' ? <CountChips session={s} /> : null
    return (
      <TouchableOpacity key={s.id} style={[styles.sessionItem, s.open && styles.sessionLive]} testID="session-row"
        onPress={() => handleSessionClick(sessions.find(x => x.id === s.id))}>
        <View style={styles.dateBlock}>
          <Text style={styles.dateDay}>{s.day}</Text>
          <Text style={styles.dateMonth}>{s.month}</Text>
        </View>
        <View style={styles.sessionInfo}>
          <Text style={styles.sessionTitle}>{s.title}</Text>
          <View style={styles.rowGap}>
            <Text style={styles.sessionSub}>{s.when}</Text>
            {s.status !== 'closed' ? (
              <Badge variant={sessionStateBadge(s.status)} dot style={styles.stateBadge}>{sessionStateLabel(s.status)}</Badge>
            ) : sync && sync.badge !== 'green' ? (
              <Badge variant={sync.badge} dot style={styles.stateBadge}>{sync.label}</Badge>
            ) : null}
          </View>
          {wide ? null : counts}
        </View>
        {wide ? counts : null}
        {s.rate || wide ? <Text style={styles.rate} testID="session-rate">{s.rate}</Text> : null}
        <Ionicons name="chevron-forward" size={14} color={C.gray300} />
      </TouchableOpacity>
    )
  }

  return (
    <View style={styles.flex}>
      <Topbar title="Attendance" right={(
        <TouchableOpacity style={styles.infoBtn} onPress={() => setRateInfo(true)} testID="session-rate-info"
          accessibilityRole="button" accessibilityLabel="How the rate works">
          <Ionicons name="information-circle-outline" size={22} color={C.textSub} />
        </TouchableOpacity>
      )} />
      <Modal visible={rateInfo} transparent animationType="fade" onRequestClose={() => setRateInfo(false)}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setRateInfo(false)} accessibilityRole="button"
          accessibilityLabel="Close" />
        <View style={[styles.rateCard, { top: insets.top + 56 }]}>
          <Text style={styles.rateCardTitle}>How the rate works</Text>
          <Text style={styles.rateCardText}>Late counts as attended.</Text>
          <Text style={styles.rateCardText}>Excused students are not counted.</Text>
        </View>
      </Modal>
      {sessions.length > 0 ? (
        <FilterRow courses={courses} course={activeCourse} onCourse={setCourse}
          from={from} to={to} onFrom={pickDates(setFrom)} onTo={pickDates(setTo)} />
      ) : null}
      {dateError ? <Text style={styles.dateError} testID="session-dates-error" accessibilityLiveRegion="polite">{dateError}</Text> : null}
      <ScrollView
        style={styles.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} />}
      >
        {sessions.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>
              No sessions yet. Classes open by themselves at their scheduled time, or start one from a class on Home.
            </Text>
          </View>
        ) : null}
        {cards.map((card, index) => {
          const open = isOpen(card, index)
          const shown = filterSessions(card.sessions, { from, to })
          const listed = showAll[card.code] ? shown : shown.slice(0, LATEST)
          const total = card.sessions.length
          return (
            <View key={card.code} style={styles.courseCard} testID={`session-card-${card.code}`}>
              <TouchableOpacity style={styles.courseHeader} accessibilityRole="button" accessibilityState={{ expanded: open }}
                testID={`session-toggle-${card.code}`}
                onPress={() => setToggled(prev => ({ ...prev, [card.code]: !open }))}>
                <View style={styles.courseName}><CourseTitle code={card.code} name={card.name} /></View>
                <Text style={styles.classCount} testID={`session-count-${card.code}`}>{total} class{total === 1 ? '' : 'es'}</Text>
                <Ionicons name={open ? 'chevron-down' : 'chevron-forward'} size={18} color={C.textHint} />
              </TouchableOpacity>
              {open && filtering ? (
                <Text style={styles.shownText} testID={`session-shown-${card.code}`}>
                  {shown.length ? `${shown.length} of ${total} classes are on these dates` : 'No classes between these dates'}
                </Text>
              ) : null}
              {open && listed.map(renderSession)}
              {open && listed.length < shown.length ? (
                <TouchableOpacity style={styles.showAll} testID={`session-show-all-${card.code}`} accessibilityRole="button"
                  onPress={() => setShowAll(prev => ({ ...prev, [card.code]: true }))}>
                  <Text style={styles.showAllText}>Show all {shown.length} classes</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          )
        })}
        <View style={{ height: 24 }} />
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: C.card,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  // one above the other on a phone: a wrapping row squeezes the pills there instead of wrapping
  filterStack: { flexDirection: 'column', alignItems: 'stretch' },
  pills: { flexGrow: 1, flexShrink: 1 },
  pillsStack: { flexGrow: 0, flexShrink: 0 },
  pillsContent: { gap: 8, alignItems: 'center' },
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.bg,
  },
  pillActive: { backgroundColor: C.primary, borderColor: C.primary },
  pillText: { fontSize: 12, fontWeight: '600', color: C.textSub },
  pillTextActive: { color: '#fff' },
  dates: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dash: { fontSize: 13, color: C.textSub },
  clearBtn: { width: 36, height: 40, alignItems: 'center', justifyContent: 'center' },
  dateError: { fontSize: 12, color: C.redDk, paddingHorizontal: 16, paddingTop: 8 },
  list: { flex: 1 },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  emptyText: {
    fontSize: 14,
    color: C.textSub,
    textAlign: 'center',
  },
  infoBtn: { width: 44, height: 44, marginRight: -11, alignItems: 'center', justifyContent: 'center' },
  rateCard: {
    position: 'absolute', right: 14, width: 232, paddingHorizontal: 14, paddingVertical: 12,
    backgroundColor: C.card, borderRadius: 12, borderWidth: 1, borderColor: C.border, elevation: 6,
    shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 14, shadowOffset: { width: 0, height: 4 },
  },
  rateCardTitle: { fontSize: 13, lineHeight: 20, fontWeight: '600', color: C.text },
  rateCardText: { fontSize: 13, lineHeight: 20, color: C.textSub },
  courseCard: {
    backgroundColor: C.card, marginHorizontal: 16, marginTop: 12, borderRadius: 12,
    borderWidth: 1, borderColor: C.border, padding: 12,
  },
  courseHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  courseName: { flex: 1 },
  classCount: { fontSize: 12, color: C.textSub },
  shownText: { fontSize: 12, color: C.textSub, marginTop: 10 },
  showAll: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  showAllText: { fontSize: 13, fontWeight: '600', color: C.primary },
  sessionItem: {
    flexDirection: 'row', alignItems: 'center', marginTop: 8, borderRadius: 10, padding: 10,
    borderWidth: 1, borderColor: C.border, gap: 14,
  },
  sessionLive: { borderColor: C.primary, borderWidth: 1.5 },
  sessionTitle: { fontSize: 14, fontWeight: '600', color: C.text },
  stateBadge: { paddingVertical: 2, paddingHorizontal: 6 },
  rate: { minWidth: 52, textAlign: 'right', fontSize: 16, fontWeight: '800', color: C.primary },
  dateBlock: {
    width: 44,
    height: 50,
    borderRadius: 8,
    backgroundColor: C.gray100,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dateDay: {
    fontSize: 20,
    fontWeight: '800',
    color: C.text,
  },
  dateMonth: {
    color: C.textSub,
    fontSize: 10,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  sessionInfo: {
    flex: 1,
    gap: 4,
  },
  sessionSub: {
    fontSize: 12,
    color: C.textSub,
  },
  rowGap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  chipText: {
    fontSize: 11,
    fontWeight: '500',
  },
})
