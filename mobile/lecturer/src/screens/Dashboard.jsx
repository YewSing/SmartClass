import { useEffect, useMemo, useState, useCallback } from 'react'
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet, RefreshControl,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect } from '@react-navigation/native'
import { useLecturer } from '../context/LecturerContext'
import Badge from '../components/Badge'
import CourseTitle from '../components/CourseTitle'
import AttendanceCounts from '../components/AttendanceCounts'
import InteractionHomeCard from '../components/InteractionHomeCard'
import NotificationBell from '../components/NotificationBell'
import {
  useDashboard, SectionTitle, TitleLink, LoadingCard, ErrorCard, PriorityNotifications, dashStyles,
} from '../components/DashboardParts'
import * as api from '../services/api'
import { hhmm, sessionCounts, weekday } from '../services/attendance'
import { courseCards, participationLine } from '../services/dashboard'
import { pendingLabel } from '../services/faceReview'
import AnnouncementSheet from '../components/AnnouncementSheet'
import StartSessionDialog from '../components/StartSessionDialog'
import { QuizzesCard, AtRiskCard } from '../components/DashboardExtras'
import { C } from '../theme'

const COURSE_COLORS = [C.primary, C.red, C.green, '#7C3AED']

const DAY_ORDER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function nowHHMM() {
  const n = new Date()
  return `${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')}`
}

function computeNextClasses(allClasses, limit = 3) {
  if (!allClasses.length) return []
  const todayIdx = (new Date().getDay() + 6) % 7
  const hhmm = nowHHMM()

  return allClasses
    .filter(c => c.day_of_week && c.start_time && c.end_time)   // a class with no schedule has no "next"
    .map(c => {
      const dayIdx = DAY_ORDER.indexOf(c.day_of_week)
      let daysAway = (dayIdx - todayIdx + 7) % 7
      if (daysAway === 0 && c.end_time < hhmm) daysAway = 7
      if (daysAway === 0 && c.start_time <= hhmm) return null
      return { ...c, daysAway }
    })
    .filter(Boolean)
    .sort((a, b) => a.daysAway - b.daysAway || a.start_time.localeCompare(b.start_time))
    .slice(0, limit)
}

function nextLabel(c) {
  if (!c) return ''
  const when = c.daysAway === 0 ? 'Today' : c.daysAway === 1 ? 'Tomorrow' : c.day_of_week
  return `${when} · ${c.start_time}–${c.end_time}`
}

const EXTEND_MINUTES = 15

// End early or add time to the running class from the session card (FR-220: M3's extend and
// close, through LecturerContext)
function SessionControls({ session, onChanged }) {
  const { doExtendSession, doCloseSession } = useLecturer()
  const [busy, setBusy] = useState(false)
  const [confirmEnd, setConfirmEnd] = useState(false)

  const run = async (fn, changed = false) => {
    setBusy(true)
    try { await fn(); if (changed) onChanged?.() } catch { /* toast shown in context */ } finally { setBusy(false); setConfirmEnd(false) }
  }

  if (confirmEnd) {
    return (
      <View style={styles.controls}>
        <Text style={styles.cardExtraText}>
          End the class now? Anyone not recorded is marked Absent and the marks are sent to SPeCTRUM.
        </Text>
        <View style={styles.btnRow}>
          <TouchableOpacity style={[styles.ctrlBtn, styles.ctrlOutline]} disabled={busy}
            testID="home-session-keep" onPress={() => setConfirmEnd(false)}>
            <Text style={styles.ctrlOutlineText}>Keep running</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.ctrlBtn, styles.ctrlDanger, busy && styles.btnDisabled]} disabled={busy}
            testID="home-session-end-confirm" onPress={() => run(() => doCloseSession(session.id), true)}>
            <Ionicons name="stop-circle-outline" size={16} color="#fff" />
            <Text style={styles.toggleText}>{busy ? 'Ending…' : 'End now'}</Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }
  return (
    <View style={[styles.btnRow, styles.controls]}>
      <TouchableOpacity style={[styles.ctrlBtn, styles.ctrlOutline, busy && styles.btnDisabled]} disabled={busy}
        testID="home-session-extend" onPress={() => run(() => doExtendSession(session.id, EXTEND_MINUTES))}>
        <Ionicons name="add-circle-outline" size={16} color={C.text} />
        <Text style={styles.ctrlOutlineText}>+{EXTEND_MINUTES} min</Text>
      </TouchableOpacity>
      <TouchableOpacity style={[styles.ctrlBtn, styles.ctrlDanger, busy && styles.btnDisabled]} disabled={busy}
        testID="home-session-end" onPress={() => setConfirmEnd(true)}>
        <Ionicons name="stop-circle-outline" size={16} color="#fff" />
        <Text style={styles.toggleText}>End class</Text>
      </TouchableOpacity>
    </View>
  )
}

export default function Dashboard({ navigation }) {
  const {
    state, loadClasses, loadAllClasses, loadSessions, doOpenSession, selectSession, feed,
    markNotificationRead, openNotificationLink, showToast,
  } = useLecturer()
  const [announcing, setAnnouncing] = useState(false)
  const { sessions, classes, allClasses, lecturer } = state
  const insets = useSafeAreaInsets()
  const [starting, setStarting] = useState(false)
  const [startDialog, setStartDialog] = useState(false)
  const { dash, dispatch: dashDispatch, refresh: refreshDash } = useDashboard(api.getDashboard, feed.unread)

  const openPriority = useCallback(async (n) => {
    if (!(await markNotificationRead(n))) return
    dashDispatch({ type: 'read', id: n.id })
    if (n.link) openNotificationLink(n.link)
  }, [markNotificationRead, openNotificationLink, dashDispatch])

  useEffect(() => {
    loadClasses()
    loadAllClasses()
  }, [])
  // The schedule opens and closes classes by itself, so re-read the sessions on every visit
  useFocusEffect(useCallback(() => { loadSessions() }, [loadSessions]))

  // Face enrolments waiting for this lecturer (FR-113); a failed count just hides the banner
  const [pendingFaces, setPendingFaces] = useState(0)
  const loadPendingFaces = useCallback(async () => {
    try { setPendingFaces((await api.getPendingFaceSubmissions()).length) } catch { setPendingFaces(0) }
  }, [])
  useFocusEffect(useCallback(() => { loadPendingFaces() }, [loadPendingFaces]))

  const [refreshing, setRefreshing] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)   // a pull to refresh re-reads the interaction card too
  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    setRefreshKey(k => k + 1)
    await Promise.all([loadClasses(), loadSessions(), loadAllClasses(), loadPendingFaces(), refreshDash()])
    setRefreshing(false)
  }, [loadClasses, loadSessions, loadAllClasses, loadPendingFaces, refreshDash])
  const onSessionChanged = () => { setRefreshKey(k => k + 1); refreshDash() }

  const activeSession = sessions.find(s => s.open)
  const sessionOpen   = Boolean(activeSession)
  const nowTime = nowHHMM()
  const todayName = DAY_ORDER[(new Date().getDay() + 6) % 7]
  const firstClass = classes.find(c => c.day_of_week === todayName && c.start_time && c.end_time && c.start_time <= nowTime && nowTime <= c.end_time)
  const nextClasses   = useMemo(() => computeNextClasses(allClasses), [allClasses])
  const nextClass     = nextClasses[0] ?? null
  const startClass = firstClass ?? nextClass ?? allClasses[0] ?? null

  const openLive = (session) => {
    selectSession(session)
    navigation.navigate('Attendance', { screen: 'AttendanceDetail', initial: false })
  }

  // Start the current class; if the schedule opened it since this screen loaded, go to it
  // instead (that used to give a 409)
  const handleSessionButton = () => {
    if (!starting && startClass) setStartDialog(true)
  }

  const confirmStart = async (options) => {
    if (starting || !startClass) return
    setStarting(true)
    try {
      const opened = await doOpenSession(startClass.id, options)
      setStartDialog(false)
      await Promise.all([loadSessions(), refreshDash()])
      openLive(opened)
    } catch { /* toast shown in context */ } finally {
      setStarting(false)
    }
  }

  // While a class is live the card is about that class: End class and +15 min act on it, and with two
  // classes at the same time the first one scheduled can be the other one
  const runningClass = activeSession && (
    [...classes, ...allClasses].find(c => c.id === activeSession.class_id)
    ?? { id: activeSession.class_id, code: activeSession.class_code, name: activeSession.class_name })
  const headerClass = runningClass ?? startClass
  const headerClassId = headerClass?.id
  const openClass = (classId) => navigation.navigate('ClassDetail', { classId })

  const headerMeta = runningClass
    ? [   // the session's own times: a class started by hand can run outside its timetable
        runningClass.label || (runningClass.type && (runningClass.type === 'LECTURE' ? 'Lecture' : 'Tutorial')),
        weekday(activeSession.starts_at),
        activeSession.ends_at ? `${hhmm(activeSession.starts_at)}–${hhmm(activeSession.ends_at)}` : null,
        runningClass.room ?? null,
      ].filter(Boolean).join(' · ')
    : firstClass
    ? [
        firstClass.label || (firstClass.type === 'LECTURE' ? 'Lecture' : 'Tutorial'),
        firstClass.day_of_week,
        firstClass.start_time && firstClass.end_time
          ? `${firstClass.start_time}–${firstClass.end_time}`
          : null,
        firstClass.room ?? null,
      ].filter(Boolean).join(' · ')
    : startClass
      ? (startClass.day_of_week ? `Next: ${nextLabel(startClass)}` : 'No fixed time')
      : ''

  return (<>
    <ScrollView
      style={styles.flex}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + 8 }]}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} />}
    >
      {/* App header */}
      <View style={styles.appHeader}>
        <View style={styles.brand}>
          <View style={styles.logoIcon}>
            <Ionicons name="school" size={18} color={C.primary} />
          </View>
          <Text style={styles.brandName}>SmartClass</Text>
        </View>
        <View style={styles.headerActions}>
          <NotificationBell count={feed.unread} onPress={() => navigation.navigate('Notifications')} />
          <TouchableOpacity style={styles.profileTouch} accessibilityRole="button" accessibilityLabel="Profile"
            onPress={() => navigation.navigate('Profile')}>
            <View style={styles.profileBtn}>
              <Text style={styles.profileInitials}>{lecturer?.initials ?? 'ME'}</Text>
            </View>
          </TouchableOpacity>
        </View>
      </View>

      {dash.status === 'error' && <ErrorCard message={dash.error} onRetry={refreshDash} />}
      {dash.status === 'ready' && dash.error ? <ErrorCard inline message={dash.error} onRetry={refreshDash} /> : null}
      {/* Unread urgent/important stay on top until read (FR-208) */}
      {dash.data ? <PriorityNotifications items={dash.data.priority_notifications} onOpen={openPriority} onSeeAll={() => navigation.navigate('Notifications')} /> : null}

      {/* Dash header card */}
      <View style={styles.dashHeader}>
        <View style={styles.dashHeaderTop}>
          <TouchableOpacity
            style={styles.tappableClass}
            testID="home-class-card"
            disabled={!headerClassId}
            onPress={() => openClass(headerClassId)}
          >
            <View style={styles.tappableText}>
              {headerClass
                ? <CourseTitle code={headerClass.code} name={headerClass.name} size={16} />
                : <Text style={styles.className}>No classes this week</Text>}
              {headerMeta ? <Text style={styles.classMeta}>{headerMeta}</Text> : null}
            </View>
            {headerClassId ? <Ionicons name="chevron-forward" size={16} color={C.gray300} /> : null}
          </TouchableOpacity>
          {sessionOpen ? <Badge variant="green" dot>Live</Badge> : firstClass ? <Badge variant="yellow">Not started</Badge> : null}
        </View>
        {/* Once the class is open the card controls it (End class / +15 min below); the
            Attendance card opens the live screen */}
        {!sessionOpen && (
          <TouchableOpacity
            style={[styles.startBtn, (starting || !allClasses.length) && styles.btnDisabled]}
            testID="home-start-now"
            onPress={handleSessionButton}
            disabled={starting || !allClasses.length}
          >
            <Ionicons name="play-circle-outline" size={18} color="#fff" />
            <Text style={styles.toggleText}>{starting ? 'Starting…' : 'Start now'}</Text>
          </TouchableOpacity>
        )}

        {sessionOpen && <SessionControls session={activeSession} onChanged={onSessionChanged} />}
        {sessions.filter(s => s.open && s.id !== activeSession?.id).map(s => {
          const c = allClasses.find(row => row.id === s.class_id)
          return <TouchableOpacity key={s.id} style={styles.cardExtra} testID="home-additional-live-session"
            onPress={() => openLive(s)}>
            <Ionicons name="radio-outline" size={14} color={C.green} />
            <Text style={styles.cardExtraText}>{c ? `${c.code} · ${c.label || (c.type === 'LECTURE' ? 'Lecture' : 'Tutorial')}` : s.class_code} · live · opened {s.time}</Text>
            <Ionicons name="chevron-forward" size={14} color={C.gray300} />
          </TouchableOpacity>
        })}

        {!sessionOpen && !firstClass && nextClasses.length ? (
          <View style={styles.upcoming}>
            <Text style={styles.cardExtraMeta}>Upcoming</Text>
            {nextClasses.map((c, i) => (
              <TouchableOpacity
                key={c.id}
                style={[dashStyles.row, i > 0 && dashStyles.rowBorder]}
                testID="home-upcoming-class"
                onPress={() => openClass(c.id)}
              >
                <View style={dashStyles.rowMain}>
                  <CourseTitle code={c.code} name={c.name} size={14} />
                  <Text style={dashStyles.rowSub}>
                    {c.label || (c.type === 'LECTURE' ? 'Lecture' : 'Tutorial')} · {nextLabel(c)}{c.room ? ` · ${c.room}` : ''}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={C.gray300} />
              </TouchableOpacity>
            ))}
          </View>
        ) : null}
      </View>
      <StartSessionDialog visible={startDialog} cls={startClass} sessions={sessions} classes={allClasses}
        busy={starting} onClose={() => setStartDialog(false)} onStart={confirmStart} />

      {pendingFaces > 0 && (
        <TouchableOpacity
          style={styles.faceBanner}
          testID="home-face-review"
          onPress={() => navigation.navigate('FaceVerification')}
        >
          <Ionicons name="id-card-outline" size={18} color={C.orangeDk} />
          <Text style={styles.faceBannerText}>{pendingLabel(pendingFaces)}</Text>
          <Ionicons name="chevron-forward" size={16} color={C.orangeDk} />
        </TouchableOpacity>
      )}

      {/* Attendance and interaction show only while a class is live */}
      {sessionOpen && (
        <>
          {/* Attendance */}
          <SectionTitle>Attendance</SectionTitle>
          <TouchableOpacity
            style={dashStyles.card}
            testID="home-attendance"
            accessibilityRole="button"
            onPress={() => openLive(activeSession)}
          >
            <View style={styles.attendCounts}>
              <AttendanceCounts
                counts={sessionCounts(activeSession)}
                open
                testIDPrefix="home-count"
              />
            </View>

            <View style={styles.cardTapHint}>
              <Text style={styles.cardTapHintText}>
                Tap to view full attendance
              </Text>
              <Ionicons name="chevron-forward" size={14} color={C.gray400} />
            </View>
          </TouchableOpacity>

          {/* The running class's questions, polls and signals (Module 5) */}
          <SectionTitle>Interaction</SectionTitle>
          <InteractionHomeCard
            sessionId={activeSession.id} live
            testID="home-interaction" refreshKey={refreshKey}
            participation={participationLine(dash.data?.participation, activeSession.id)}
            onPress={() => navigation.navigate('Interaction', {
              screen: 'LiveInteraction', params: { sessionId: activeSession.id }, initial: false,
            })}
          />
        </>
      )}

      {dash.status === 'loading' && <LoadingCard />}
      {/* Running and recent quizzes (Module 6) and students at risk (Module 7) */}
      {dash.data ? (
        <>
          <QuizzesCard quizzes={dash.data.quizzes}
            onAll={() => navigation.navigate('Quiz', { screen: 'QuizHome' })}
            onHost={(q) => navigation.navigate('Quiz', { screen: 'QuizHost', params: { quizId: q.id, title: q.title }, initial: false })}
            onResults={(q) => navigation.navigate('Quiz', { screen: 'QuizResults', params: { quizId: q.id, title: q.title }, initial: false })} />
          <AtRiskCard risk={dash.data.at_risk_alerts} onOpen={(id) => openNotificationLink(`/analytics/courses/${id}`)} />
        </>
      ) : null}

      {/* Every class taught, to set its schedule or start it (FR-219, FR-221) */}
      {allClasses.length > 0 && (
        <>
          <SectionTitle right={(
            <TitleLink label="Post announcement" onPress={() => setAnnouncing(true)} testID="home-announce" />
          )}>My classes</SectionTitle>
          <AnnouncementSheet visible={announcing} classes={allClasses} onClose={() => setAnnouncing(false)}
            onPosted={(a) => {
              setAnnouncing(false)
              showToast(`Announcement sent to ${a.recipient_count} student${a.recipient_count === 1 ? '' : 's'} and being posted to SPeCTRUM`, 'success')
            }} />
          {/* The same card as on student Home; here each line opens its class */}
          {courseCards(allClasses.map(c => ({ ...c, courseId: c.course_id, venue: c.room }))).map((course, i) => (
            <View key={course.courseId ?? course.code} style={styles.courseCard} testID="home-course-card">
              <View style={[styles.courseAccent, { backgroundColor: COURSE_COLORS[i % COURSE_COLORS.length] }]} />
              <View style={styles.courseBody}>
                <CourseTitle code={course.code} name={course.name} style={styles.courseTitle} />
                {course.slots.map(slot => (
                  <TouchableOpacity key={slot.id} style={styles.slotRow} testID="home-my-class"
                    accessibilityRole="button" onPress={() => openClass(slot.id)}
                    accessibilityLabel={[`${course.code} ${slot.typeLabel}`, slot.when || 'No fixed time', slot.venue,
                      sessions.some(s => s.class_id === slot.id && s.open) && 'Live'].filter(Boolean).join(', ')}>
                    <Badge variant={slot.type === 'LECTURE' ? 'blue' : 'green'} style={styles.slotType}>{slot.typeLabel}</Badge>
                    <Text style={styles.slotText}>
                      {[slot.when || 'No fixed time', slot.venue].filter(Boolean).join(' · ')}
                    </Text>
                    {sessions.some(s => s.class_id === slot.id && s.open)
                      ? <Badge variant="green" dot>Live</Badge>
                      : null}
                    <Ionicons name="chevron-forward" size={16} color={C.gray400} />
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          ))}
        </>
      )}

      <View style={{ height: 20 }} />
    </ScrollView>
  </>)
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  content: { backgroundColor: C.bg, paddingHorizontal: 16, paddingBottom: 20 },
  faceBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, backgroundColor: C.orangeLt,
    borderWidth: 1, borderColor: C.orange, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12,
    marginBottom: 20,
  },
  cardTapHint: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingTop: 12,
    marginTop: 8,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  cardTapHintText: {
    fontSize: 12,
    fontWeight: '500',
    color: C.textSub,
  },
  faceBannerText: { flex: 1, fontSize: 14, fontWeight: '600', color: C.orangeDk },
  appHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  logoIcon: { width: 32, height: 32, borderRadius: 8, backgroundColor: C.blueLt, alignItems: 'center', justifyContent: 'center' },
  brandName: { fontSize: 18, fontWeight: '700', color: C.text },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  profileTouch: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  profileBtn: {
    width: 36, height: 36, borderRadius: 18, backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center',
  },
  profileInitials: { fontSize: 13, fontWeight: '600', color: '#fff' },
  dashHeader: {
    backgroundColor: C.card, borderRadius: 12, padding: 16, marginBottom: 20, borderWidth: 1, borderColor: C.border,
    gap: 12,
  },
  dashHeaderTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  className: { fontSize: 16, fontWeight: '600', color: C.text },
  classMeta: { fontSize: 13, color: C.textSub },
  startBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 48, borderRadius: 10,
    backgroundColor: C.green,
  },
  toggleText: { fontSize: 14, fontWeight: '600', color: '#fff' },
  btnDisabled: { opacity: 0.45 },
  controls: { gap: 8 },
  btnRow: { flexDirection: 'row', gap: 8 },
  ctrlBtn: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', minHeight: 48, borderRadius: 10 },
  ctrlOutline: { borderWidth: 1, borderColor: C.border, backgroundColor: C.card },
  ctrlDanger: { backgroundColor: C.red },
  ctrlOutlineText: { fontSize: 14, fontWeight: '600', color: C.text },
  attendCounts: { paddingVertical: 8 },
  upcoming: { borderTopWidth: 1, borderTopColor: C.border, paddingTop: 12, marginBottom: -8 },
  cardExtra: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
  cardExtraText: { flex: 1, fontSize: 13, color: C.textSub, lineHeight: 19 },
  cardExtraMeta: { fontSize: 12, color: C.textSub },
  tappableClass: { flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 6 },
  tappableText: { flex: 1, gap: 3 },
  courseCard: {
    flexDirection: 'row', backgroundColor: C.card, borderRadius: 12, borderWidth: 1, borderColor: C.border,
    overflow: 'hidden', marginBottom: 12,
  },
  courseAccent: { width: 5 },
  courseBody: { flex: 1, paddingTop: 12, paddingHorizontal: 14, paddingBottom: 2 },
  courseTitle: { marginBottom: 10 },
  slotRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingVertical: 6,
    borderTopWidth: 1, borderTopColor: C.border,
  },
  slotType: { minWidth: 60, justifyContent: 'center' },
  slotText: { flex: 1, fontSize: 12, color: C.textSub },
})
