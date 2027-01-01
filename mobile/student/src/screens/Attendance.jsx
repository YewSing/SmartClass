import { useState, useCallback } from 'react'
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet, RefreshControl, ActivityIndicator,
  useWindowDimensions, Modal, Pressable,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect } from '@react-navigation/native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useStudent } from '../context/StudentContext'
import Badge from '../components/Badge'
import CourseTitle from '../components/CourseTitle'
import DateField from '../components/DateField'
import { STATUSES, statusInfo } from '../services/attendance'
import { dateFilterError, inDates } from '../services/range'
import { C } from '../theme'

const BADGE_COLORS = {
  green:  { bg: C.greenLt,  fg: C.green },
  yellow: { bg: C.yellowLt, fg: C.yellowDk },
  blue:   { bg: C.blueLt,   fg: C.primary },
  red:    { bg: C.redLt,    fg: C.red },
  gray:   { bg: C.gray100,  fg: C.gray500 },
}

const LATEST = 5   // classes shown per course before "Show all"

export default function Attendance({ navigation }) {
  const { state, loadAttendanceCourses } = useStudent()
  const { attendanceCourses, attendanceError } = state
  const insets = useSafeAreaInsets()
  const narrow = useWindowDimensions().width < 640
  const [toggled, setToggled] = useState({})       // course code -> opened or closed by hand
  const [showAll, setShowAll] = useState({})
  const [rateInfo, setRateInfo] = useState(false)
  const [activeFilter, setActiveFilter] = useState('All')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [refreshing, setRefreshing] = useState(false)

  useFocusEffect(useCallback(() => { loadAttendanceCourses() }, [loadAttendanceCourses]))

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    await loadAttendanceCourses()
    setRefreshing(false)
  }, [loadAttendanceCourses])

  const courses = attendanceCourses ?? []
  const filters = ['All', ...courses.map(c => c.code)]
  const visibleCourses = activeFilter === 'All' ? courses : courses.filter(c => c.code === activeFilter)
  const dateError = dateFilterError(from, to)
  const filtering = !dateError && Boolean(from || to)
  // The first course starts open, the others closed; with dates picked all are open, to show what matches
  const pickDates = (setDate) => (value) => { setDate(value); setToggled({}) }
  const isOpen = (code, index) => toggled[code] ?? (index === 0 || filtering)

  const loading = attendanceCourses === null && !attendanceError

  return (
    <View style={styles.flex}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <Text style={styles.headerTitle}>My Attendance</Text>
        <TouchableOpacity style={styles.infoBtn} onPress={() => setRateInfo(true)} testID="att-rate-info"
          accessibilityRole="button" accessibilityLabel="How your rate works">
          <Ionicons name="information-circle-outline" size={22} color={C.textSub} />
        </TouchableOpacity>
      </View>
      <Modal visible={rateInfo} transparent animationType="fade" onRequestClose={() => setRateInfo(false)}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setRateInfo(false)} accessibilityRole="button"
          accessibilityLabel="Close" />
        <View style={[styles.rateCard, { top: insets.top + 48 }]}>
          <Text style={styles.rateCardTitle}>How your rate works</Text>
          <Text style={styles.rateCardText}>Late counts as attended.</Text>
          <Text style={styles.rateCardText}>Excused classes are not counted.</Text>
        </View>
      </Modal>

      {/* Filter pills */}
      <View style={[styles.filterRow, narrow && styles.filterStack]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[styles.pills, narrow && styles.pillsStack]} contentContainerStyle={styles.filterContent}>
          {filters.map(f => (
            <TouchableOpacity
              key={f}
              style={[styles.pill, activeFilter === f && styles.pillActive]}
              onPress={() => setActiveFilter(f)}
            >
              <Text style={[styles.pillText, activeFilter === f && styles.pillTextActive]}>{f}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
        <View style={styles.dates}>
          <DateField value={from} onChange={pickDates(setFrom)} label="From date" testID="att-from" />
          <Text style={styles.dash}>–</Text>
          <DateField value={to} onChange={pickDates(setTo)} label="To date" testID="att-to" />
          {from || to ? (
            <TouchableOpacity style={styles.clearBtn} testID="att-dates-clear" accessibilityRole="button"
              accessibilityLabel="Clear dates" onPress={() => { setFrom(''); setTo('') }}>
              <Ionicons name="close" size={18} color={C.textSub} />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
      {dateError ? <Text style={styles.dateError} testID="att-dates-error">{dateError}</Text> : null}

      <ScrollView
        style={styles.flex}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} />}
      >
        {loading ? (
          <View style={styles.empty}>
            <ActivityIndicator color={C.primary} />
          </View>
        ) : attendanceCourses === null && attendanceError ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>Couldn't load your attendance. Pull down to try again.</Text>
          </View>
        ) : courses.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>You are not enrolled in any course yet.</Text>
          </View>
        ) : visibleCourses.map((course, index) => {
          const open = isOpen(course.code, index)
          const shown = course.sessions.filter(s => inDates(s.date, from, to))
          const listed = showAll[course.code] ? shown : shown.slice(0, LATEST)
          return (
          <View key={course.id} testID={`att-course-${course.code}`} style={styles.courseCard}>
            <TouchableOpacity style={styles.courseHeader} accessibilityRole="button"
              accessibilityState={{ expanded: open }}
              onPress={() => setToggled(prev => ({ ...prev, [course.code]: !open }))}>
              <View style={styles.courseNames}>
                <CourseTitle code={course.code} name={course.name} />
              </View>
              <View style={styles.rateBlock}>
                <Text testID={`att-rate-${course.code}`} style={styles.rateValue}>{course.rateText}</Text>
                {course.hasRate ? (
                  <Text testID={`att-note-${course.code}`} style={styles.rateLbl}>{course.note}</Text>
                ) : null}
              </View>
              <Ionicons
                name={open ? 'chevron-down' : 'chevron-forward'}
                size={18}
                color={C.textHint}
              />
            </TouchableOpacity>

            {course.hasRate ? null : (
              <Text testID={`att-note-${course.code}`} style={styles.rateNote}>{course.note}</Text>
            )}

            <View style={styles.countsRow}>
              {STATUSES.map(status => {
                const colors = BADGE_COLORS[statusInfo(status).badge] ?? BADGE_COLORS.gray
                return (
                  <View key={status} style={[styles.countChip, { backgroundColor: colors.bg }]}>
                    <Text
                      testID={`att-count-${status}-${course.code}`}
                      style={[styles.countText, { color: colors.fg }]}
                    >
                      {`${statusInfo(status).label} ${course.counts[status]}`}
                    </Text>
                  </View>
                )
              })}
            </View>

            {open && course.sessions.length === 0 && (
              <Text style={styles.noRecordText}>No classes yet for this course.</Text>
            )}

            {/* The rate and counts above stay those of the whole course */}
            {open && filtering && course.sessions.length > 0 && (
              <Text style={styles.shownText} testID={`att-shown-${course.code}`}>
                {shown.length ? `${shown.length} of ${course.sessions.length} classes are on these dates` : 'No classes between these dates'}
              </Text>
            )}

            {open && listed.map(session => {
              return (
                <TouchableOpacity
                  key={session.id}
                  testID={`att-session-${session.id}`}
                  style={[styles.sessionRow, session.isLive && styles.sessionRowLive]}
                  onPress={() => navigation.navigate('AttSessionDetail', {
                    courseId: course.id,
                    sessionId: session.id,
                  })}
                >
                  <View style={styles.dateBlock}>
                    <Text style={styles.dateDay}>{session.day}</Text>
                    <Text style={styles.dateMonth}>{session.month}</Text>
                  </View>
                  <View style={styles.sessionInfo}>
                    <Text style={styles.sessionTitle} numberOfLines={1}>{session.title}</Text>
                    <Text style={styles.sessionSub} numberOfLines={1}>{session.sub}</Text>
                  </View>
                  <Badge variant={session.badge} dot={session.isLive}>
                    {session.isLive && session.status === 'not_recorded' ? 'In progress' : session.label}
                  </Badge>
                </TouchableOpacity>
              )
            })}
            {open && listed.length < shown.length ? (
              <TouchableOpacity style={styles.showAll} testID={`att-show-all-${course.code}`} accessibilityRole="button"
                onPress={() => setShowAll(prev => ({ ...prev, [course.code]: true }))}>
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: C.card,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: C.text,
  },
  infoBtn: { width: 44, height: 44, marginVertical: -11, marginRight: -11, alignItems: 'center', justifyContent: 'center' },
  rateCard: {
    position: 'absolute', right: 14, width: 232, paddingHorizontal: 14, paddingVertical: 12,
    backgroundColor: C.card, borderRadius: 12, borderWidth: 1, borderColor: C.border, elevation: 6,
    shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 14, shadowOffset: { width: 0, height: 4 },
  },
  rateCardTitle: { fontSize: 13, lineHeight: 20, fontWeight: '600', color: C.text },
  rateCardText: { fontSize: 13, lineHeight: 20, color: C.textSub },
  showAll: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  showAllText: { fontSize: 13, fontWeight: '600', color: C.primary },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.card,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  // one above the other on a phone: a wrapping row squeezes the pills there instead of wrapping
  filterStack: { flexDirection: 'column', alignItems: 'stretch' },
  pills: { flexGrow: 1, flexShrink: 1 },
  pillsStack: { flexGrow: 0, flexShrink: 0 },
  dates: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingBottom: 10, paddingTop: 2 },
  dash: { fontSize: 13, color: C.textSub },
  clearBtn: { width: 36, height: 40, alignItems: 'center', justifyContent: 'center' },
  dateError: { fontSize: 12, color: C.red, paddingHorizontal: 16, paddingTop: 8 },
  shownText: { fontSize: 12, color: C.textSub, marginTop: 10 },
  filterContent: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.bg,
  },
  pillActive: {
    backgroundColor: C.primary,
    borderColor: C.primary,
  },
  pillText: {
    fontSize: 12,
    fontWeight: '600',
    color: C.textSub,
  },
  pillTextActive: {
    color: '#fff',
  },
  courseCard: {
    backgroundColor: C.card,
    marginHorizontal: 16,
    marginTop: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    padding: 12,
  },
  courseHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  courseNames: {
    flex: 1,
  },
  rateBlock: {
    alignItems: 'flex-end',
  },
  rateValue: {
    fontSize: 20,
    fontWeight: '800',
    color: C.primary,
  },
  rateLbl: {
    fontSize: 12,
    color: C.textSub,
  },
  rateNote: {
    fontSize: 11,
    color: C.textSub,
    marginTop: 4,
  },
  countsRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 8,
    marginBottom: 4,
  },
  countChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 20,
  },
  countText: {
    fontSize: 11,
    fontWeight: '700',
  },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.card,
    marginTop: 8,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: C.border,
    gap: 12,
  },
  sessionRowLive: {
    borderColor: C.primary,
    borderWidth: 1.5,
  },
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
    fontSize: 10,
    color: C.textSub,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  sessionInfo: {
    flex: 1,
  },
  sessionTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: C.text,
  },
  sessionSub: {
    fontSize: 12,
    color: C.textSub,
    marginTop: 2,
  },
  empty: {
    padding: 40,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 14,
    color: C.textSub,
    textAlign: 'center',
  },
  noRecordText: {
    fontSize: 13,
    color: C.textHint,
    marginTop: 8,
  },
})
