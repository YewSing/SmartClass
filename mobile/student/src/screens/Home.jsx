import { useEffect, useState, useCallback } from 'react'
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet, RefreshControl, Linking,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useStudent } from '../context/StudentContext'
import Badge from '../components/Badge'
import NotificationBell from '../components/NotificationBell'
import {
  useDashboard, SectionTitle, LoadingCard, ErrorCard, EmptyRow, PriorityNotifications, dashStyles,
} from '../components/DashboardParts'
import * as api from '../services/api'
import {
  attendanceBadge, classTypeLabel, classMeta, dueLabel, deadlineBadge, refreshedLabel, moodleLink, courseCards,
  liveActivityBySession,
} from '../services/dashboard'
import { timeLabel } from '../services/notifications'
import { liveClasses } from '../services/interaction'
import { useLiveHome } from '../components/useLiveHome'
import { QuizHomeSection } from '../components/QuizParts'
import { C } from '../theme'

function greeting() {
  const h = new Date().getHours()
  if (h < 12) return 'Good morning,'
  if (h < 17) return 'Good afternoon,'
  return 'Good evening,'
}

// A Moodle item (FR-203): "New" while its SPeCTRUM notification is unread; tapping marks that read and
// opens the item in SPeCTRUM
function MoodleRow({ item, sub, badge, first, testID, onSeen }) {
  const link = moodleLink(item)
  const open = () => {
    if (item.new && item.notification_id) onSeen(item.notification_id)
    if (link) Linking.openURL(link).catch(() => {})
  }
  return (
    <TouchableOpacity
      style={[dashStyles.row, !first && dashStyles.rowBorder]}
      disabled={!link && !item.new}
      onPress={open}
      testID={testID}
      accessibilityRole={link ? 'link' : 'button'}
      accessibilityLabel={`${item.new ? 'New: ' : ''}${item.title}`}
    >
      <View style={dashStyles.rowMain}>
        <View style={styles.titleRow}>
          {item.new ? <Badge variant="blue">New</Badge> : null}
          <Text style={[dashStyles.rowTitle, styles.flex1]} numberOfLines={2}>{item.title}</Text>
        </View>
        <Text style={dashStyles.rowSub}>{[item.course_code, sub].filter(Boolean).join(' · ')}</Text>
      </View>
      {badge ? <Badge variant={badge.variant}>{badge.label}</Badge> : null}
      {link ? <Ionicons name="open-outline" size={16} color={C.gray400} /> : null}
    </TouchableOpacity>
  )
}

const isLiveClass = (c) => liveClasses([c]).length === 1

// An open poll or quick question the student hasn't answered yet: one tap opens the live class
function LiveTask({ icon, label, text, onPress, testID }) {
  return (
    <TouchableOpacity style={styles.task} onPress={onPress} testID={testID} accessibilityRole="button"
      accessibilityLabel={`${label}: ${text}`}>
      <Ionicons name={icon} size={16} color={C.primary} />
      <View style={dashStyles.rowMain}>
        <Text style={styles.taskLabel}>{label}</Text>
        <Text style={styles.taskText} numberOfLines={1}>{text}</Text>
      </View>
      <Ionicons name="chevron-forward" size={16} color={C.primary} />
    </TouchableOpacity>
  )
}

function Dashboard({ data, navigation, openSession, onSeen }) {
  const { today_classes: today, moodle } = data
  const activity = liveActivityBySession(data.live_activity)
  return (
    <>
      <SectionTitle>Today</SectionTitle>
      <View style={dashStyles.card}>
        {today.length === 0 ? <EmptyRow text="No classes today." testID="dash-today-empty" /> : today.map((c, i) => {
          const b = attendanceBadge(c)
          const live = isLiveClass(c)
          const act = activity[c.session_id]
          const join = () => navigation.navigate('LiveClass', { sessionId: c.session_id })
          return (
            <View key={`${c.occurrence_id}`} style={i > 0 && dashStyles.rowBorder}>
              <TouchableOpacity
                style={dashStyles.row}
                onPress={() => (c.session_id ? openSession(c.session_id) : navigation.navigate('Attendance'))}
                testID="dash-today-class"
              >
                <View style={dashStyles.rowMain}>
                  <Text style={dashStyles.code}>{c.course_code} · {classTypeLabel(c)}</Text>
                  <Text style={dashStyles.rowTitle}>{c.course_name}</Text>
                  {classMeta(c) ? <Text style={dashStyles.rowSub}>{classMeta(c)}</Text> : null}
                </View>
                <Badge variant={b.variant} dot>{b.label}</Badge>
              </TouchableOpacity>
              {live ? (
                // FR-501: the class interaction is open while the class session runs
                <TouchableOpacity
                  style={styles.join}
                  onPress={join}
                  testID="dash-live-join"
                  accessibilityRole="button"
                  accessibilityLabel={`Join the live class, ${c.course_code}`}
                >
                  <View style={styles.liveDot} />
                  <Text style={styles.joinText}>Join live class</Text>
                  <Ionicons name="chevron-forward" size={16} color={C.primary} />
                </TouchableOpacity>
              ) : null}
              {live && act?.poll && !act.poll.voted ? (
                <LiveTask icon="bar-chart-outline" label="Vote in the poll" text={act.poll.question}
                  onPress={join} testID="dash-live-poll" />
              ) : null}
              {live && act?.quick_question && !act.quick_question.answered ? (
                <LiveTask icon="create-outline" label="Answer the quick question" text={act.quick_question.prompt}
                  onPress={join} testID="dash-live-quick" />
              ) : null}
            </View>
          )
        })}
      </View>

      <QuizHomeSection navigation={navigation} />

      <SectionTitle>From SPeCTRUM</SectionTitle>
      <View style={dashStyles.card} testID="dash-moodle">
        <Text style={styles.subHead}>Upcoming deadlines</Text>
        {moodle.deadlines.length === 0
          ? <EmptyRow text="No upcoming deadlines." testID="dash-deadlines-empty" />
          : moodle.deadlines.map((d, i) => (
            <MoodleRow key={`d${d.id}`} item={d} sub={dueLabel(d.date)} badge={deadlineBadge(d.date)} first={i === 0}
              testID="dash-deadline" onSeen={onSeen} />
          ))}
        <Text style={[styles.subHead, styles.subHeadGap]}>Latest announcements</Text>
        {moodle.announcements.length === 0
          ? <EmptyRow text="No announcements." testID="dash-announcements-empty" />
          : moodle.announcements.map((a, i) => (
            <MoodleRow key={`a${a.id}`} item={a} sub={timeLabel(a.date)} first={i === 0} testID="dash-announcement"
              onSeen={onSeen} />
          ))}
        {moodle.announcements.length > 0
          ? <Text style={dashStyles.note}>The newest from all your courses. Open a course below for all of its announcements.</Text>
          : null}
        <Text style={dashStyles.note} testID="dash-moodle-refreshed">{refreshedLabel(moodle.refreshed_at)}</Text>
      </View>
    </>
  )
}

export default function Home({ navigation }) {
  const { state, loadClasses, feed, markNotificationRead, openNotificationLink } = useStudent()
  const { classes, student } = state
  const insets = useSafeAreaInsets()
  const { dash, dispatch: dashDispatch, refresh } = useDashboard(api.getDashboard, feed.unread)
  useLiveHome(liveClasses(dash.data?.today_classes).map(c => c.session_id), refresh)

  useEffect(() => { loadClasses() }, [loadClasses])

  const [refreshing, setRefreshing] = useState(false)
  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    await Promise.all([loadClasses(), refresh()])
    setRefreshing(false)
  }, [loadClasses, refresh])

  const openPriority = useCallback(async (n) => {
    if (!(await markNotificationRead(n))) return
    dashDispatch({ type: 'read', id: n.id })
    if (n.link) openNotificationLink(n.link)
  }, [markNotificationRead, openNotificationLink, dashDispatch])

  const todayCount = dash.data?.today_classes?.length

  return (
    <View style={styles.flex}>
      <ScrollView
        style={styles.flex}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} />}
      >
        {/* Greeting banner */}
        <LinearGradient
          colors={['#0D47A1', '#1565C0', '#1976D2']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.banner, { paddingTop: insets.top + 20 }]}
        >
          <View style={styles.bannerTop}>
            <Text style={styles.greetingText}>{greeting()}</Text>
            <NotificationBell light count={feed.unread} onPress={() => navigation.navigate('Notifications')} />
          </View>
          <Text style={styles.greetingName}>{student?.name ?? '—'}</Text>
          <Text style={styles.greetingSub}>
            {todayCount != null
              ? (todayCount ? `${todayCount} class${todayCount !== 1 ? 'es' : ''} today` : 'No classes today')
              : classes.length > 0
                ? `${classes.length} enrolled class${classes.length !== 1 ? 'es' : ''}`
                : 'Loading classes…'}
          </Text>
        </LinearGradient>

        <View style={styles.dash}>
          {dash.status === 'loading' && <LoadingCard />}
          {dash.status === 'error' && <ErrorCard message={dash.error} onRetry={refresh} />}
          {dash.status === 'ready' && dash.error ? <ErrorCard inline message={dash.error} onRetry={refresh} /> : null}
          {dash.data ? (
            <>
              <PriorityNotifications
                items={dash.data.priority_notifications}
                onOpen={openPriority}
                onSeeAll={() => navigation.navigate('Notifications')}
              />
              <Dashboard data={dash.data} navigation={navigation}
                openSession={(id) => openNotificationLink(`/attendance/sessions/${id}`)}
                onSeen={async (id) => { if (await markNotificationRead({ id })) dashDispatch({ type: 'moodle_seen', id }) }} />
            </>
          ) : null}
        </View>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>My Courses</Text>
        </View>

        {courseCards(classes).map(course => (
          <TouchableOpacity
            key={course.courseId ?? course.code}
            style={styles.classCard}
            activeOpacity={0.7}
            onPress={() => navigation.navigate('CoursePage', { courseId: course.courseId, code: course.code, name: course.name })}
            disabled={course.courseId == null}
            testID="home-course-card"
            accessibilityRole="button"
            accessibilityLabel={`${course.code} ${course.name}, open the SPeCTRUM page`}
          >
            <View style={[styles.accent, { backgroundColor: course.accentColor }]} />
            <View style={styles.classBody}>
              <Text style={styles.classCode}>{course.code}</Text>
              <Text style={styles.classTitle}>{course.name}</Text>
              {course.slots.map(slot => (
                <View key={slot.id} style={styles.slotRow} testID="home-course-slot">
                  <Badge variant={slot.type === 'LECTURE' ? 'blue' : 'green'}>{slot.typeLabel}</Badge>
                  <Text style={styles.metaText} numberOfLines={1}>
                    {[slot.when, slot.venue].filter(Boolean).join(' · ') || 'No time set'}
                  </Text>
                </View>
              ))}
            </View>
            <View style={styles.cardArrow}>
              <Ionicons name="chevron-forward" size={20} color={C.gray400} />
            </View>
          </TouchableOpacity>
        ))}

        {classes.length === 0 && (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>No enrolled courses found.</Text>
          </View>
        )}

        <View style={{ height: 24 }} />
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  banner: {
    paddingHorizontal: 20,
    paddingBottom: 28,
  },
  bannerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  greetingText: {
    fontSize: 14,
    color: '#DBEAFE',
    fontWeight: '500',
  },
  greetingName: {
    fontSize: 24,
    fontWeight: '800',
    color: '#fff',
    marginTop: 4,
  },
  greetingSub: {
    fontSize: 13,
    color: '#BFDBFE',
    marginTop: 6,
  },
  dash: {
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  subHead: {
    fontSize: 12,
    fontWeight: '600',
    color: C.textSub,
    marginBottom: 2,
  },
  subHeadGap: {
    marginTop: 12,
  },
  flex1: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  task: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: C.blueLt,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 48,
    marginBottom: 8,
  },
  taskLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: C.primary,
  },
  taskText: {
    fontSize: 13,
    color: C.text,
  },
  join: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: C.blueLt,
    borderRadius: 8,
    paddingHorizontal: 12,
    minHeight: 48,
    marginBottom: 10,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: C.green,
  },
  joinText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: C.primary,
  },
  sectionHeader: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 8,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: C.textHint,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  classCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.card,
    marginHorizontal: 16,
    marginBottom: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    overflow: 'hidden',
  },
  accent: {
    width: 5,
    alignSelf: 'stretch',
  },
  classBody: {
    flex: 1,
    paddingVertical: 14,
    paddingLeft: 14,
    paddingRight: 6,
  },
  classCode: {
    fontSize: 12,
    fontWeight: '700',
    color: C.primary,
    marginBottom: 4,
  },
  classTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: C.text,
  },
  slotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  },
  metaText: {
    flex: 1,
    fontSize: 12,
    color: C.textSub,
  },
  cardArrow: {
    justifyContent: 'center',
    paddingRight: 14,
    paddingLeft: 4,
  },
  empty: {
    padding: 40,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 14,
    color: C.textSub,
  },
})
