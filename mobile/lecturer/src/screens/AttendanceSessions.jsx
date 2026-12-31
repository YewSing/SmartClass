import { useEffect, useMemo, useState, useCallback } from 'react'
import {
  View, Text, FlatList, ScrollView, TouchableOpacity, StyleSheet, RefreshControl, useWindowDimensions,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useLecturer } from '../context/LecturerContext'
import Topbar from '../components/Topbar'
import Badge from '../components/Badge'
import CourseTitle from '../components/CourseTitle'
import DateField from '../components/DateField'
import {
  ALL_COURSES, filterSessions, sessionCourses, sessionStateBadge, sessionStateLabel, syncInfo,
} from '../services/attendance'
import { dateFilterError } from '../services/range'
import { C } from '../theme'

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

export default function AttendanceSessions({ navigation }) {
  const { state, loadSessions, selectSession } = useLecturer()
  const { sessions } = state

  useEffect(() => { loadSessions() }, [])

  const [course, setCourse] = useState(ALL_COURSES)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const courses = useMemo(() => sessionCourses(sessions), [sessions])
  const activeCourse = courses.includes(course) ? course : ALL_COURSES
  const shown = useMemo(() => filterSessions(sessions, { course: activeCourse, from, to }), [sessions, activeCourse, from, to])
  const dateError = dateFilterError(from, to)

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

  const renderItem = ({ item: s }) => {
    const sync = syncInfo(s)
    const badgeStyle = { paddingVertical: 2, paddingHorizontal: 6 }
    return (
      <TouchableOpacity style={styles.sessionItem} testID="session-row" onPress={() => handleSessionClick(s)}>
        <View style={[styles.dateBlock, { backgroundColor: s.open ? C.greenLt : C.gray100 }]}>
          <Text style={[styles.dateDay, { color: s.open ? C.green : C.gray600 }]}>{s.day}</Text>
          <Text style={[styles.dateMonth, { color: s.open ? C.greenDk : C.gray500 }]}>{s.month}</Text>
        </View>
        <View style={styles.sessionInfo}>
          <CourseTitle code={s.class_code} name={s.class_name} />
          <View style={styles.rowGap}>
            <Text style={styles.sessionSub}>
              {s.time}{!s.open && s.duration ? ` · (${s.duration})` : ''}
            </Text>
            {s.status !== 'closed' ? (
              <Badge variant={sessionStateBadge(s.status)} dot style={badgeStyle}>{sessionStateLabel(s.status)}</Badge>
            ) : sync && sync.badge !== 'green' ? (
              <Badge variant={sync.badge} dot style={badgeStyle}>{sync.label}</Badge>
            ) : null}
          </View>
          {s.status === 'open' || s.status === 'closed' ? (
            <View style={styles.chipsRow}>
              <View style={[styles.chip, { backgroundColor: C.greenLt }]}>
                <Text style={[styles.chipText, { color: C.greenDk }]}>{s.present} Present</Text>
              </View>
              {s.late > 0 && (
                <View style={[styles.chip, { backgroundColor: C.orangeLt }]}>
                  <Text style={[styles.chipText, { color: C.orangeDk }]}>{s.late} Late</Text>
                </View>
              )}
              {s.excused > 0 && (
                <View style={[styles.chip, { backgroundColor: C.blueLt }]}>
                  <Text style={[styles.chipText, { color: C.blueDk }]}>{s.excused} Excused</Text>
                </View>
              )}
              <View style={[styles.chip, { backgroundColor: C.redLt }]}>
                <Text style={[styles.chipText, { color: C.redDk }]}>{s.absent} Absent</Text>
              </View>
            </View>
          ) : null}
        </View>
        <Ionicons name="chevron-forward" size={14} color={C.gray300} />
      </TouchableOpacity>
    )
  }

  return (
    <View style={styles.flex}>
      <Topbar title="Attendance" sub="All sessions" />
      {sessions.length > 0 ? (
        <FilterRow courses={courses} course={activeCourse} onCourse={setCourse}
          from={from} to={to} onFrom={setFrom} onTo={setTo} />
      ) : null}
      {dateError ? <Text style={styles.dateError} testID="session-dates-error" accessibilityLiveRegion="polite">{dateError}</Text> : null}
      <FlatList
        data={shown}
        keyExtractor={s => String(s.id)}
        renderItem={renderItem}
        ListHeaderComponent={
          sessions.length > 0
            ? (
              <Text style={styles.countLabel} testID="session-count">
                {shown.length < sessions.length ? `${shown.length} of ` : ''}{sessions.length} session{sessions.length !== 1 ? 's' : ''}
              </Text>
            )
            : null
        }
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyText}>
              {sessions.length > 0
                ? 'No sessions match these filters.'
                : 'No sessions yet. Classes open by themselves at their scheduled time, or start one from a class on Home.'}
            </Text>
          </View>
        }
        ListFooterComponent={<View style={{ height: 20 }} />}
        style={styles.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} />}
      />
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
  countLabel: {
    padding: 12,
    paddingBottom: 4,
    fontSize: 12,
    color: C.textSub,
  },
  sessionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.card,
    marginHorizontal: 16,
    marginBottom: 8,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: C.border,
    gap: 16,
  },
  dateBlock: {
    width: 44,
    height: 50,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dateDay: {
    fontSize: 20,
    fontWeight: '800',
  },
  dateMonth: {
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
    marginTop: 2,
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
