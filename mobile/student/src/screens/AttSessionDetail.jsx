import { useState, useCallback } from 'react'
import {
  View, Text, ScrollView, StyleSheet, RefreshControl, TouchableOpacity,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect } from '@react-navigation/native'
import { useStudent } from '../context/StudentContext'
import Topbar from '../components/Topbar'
import CourseTitle from '../components/CourseTitle'
import { findSession, canFlag, flagView } from '../services/attendance'
import { C } from '../theme'

const STATUS_CONFIG = {
  present: {
    rowBg: C.greenLt, rowBorder: '#9DE8C5', iconBg: C.green, icon: 'checkmark', labelColor: C.greenDk,
    info: null,
  },
  late: {
    rowBg: C.yellowLt, rowBorder: '#FDE68A', iconBg: C.yellow, icon: 'time-outline', labelColor: C.yellowDk,
    info: 'Late still counts as attended.',
  },
  excused: {
    rowBg: C.blueLt, rowBorder: '#93C5FD', iconBg: C.primary, icon: 'document-text-outline',
    labelColor: C.primary,
    info: "Excused classes don't count against your attendance rate.",
  },
  absent: {
    rowBg: C.redLt, rowBorder: '#f5c5c5', iconBg: C.red, icon: 'close', labelColor: C.redDk,
    info: null,
  },
  not_recorded: {
    rowBg: C.gray100, rowBorder: C.border, iconBg: C.gray400, icon: 'radio-button-on',
    labelColor: C.gray600,
    info: null,
  },
}

function InfoRow({ iconBg, icon, iconColor, label, value, borderless }) {
  return (
    <View style={[styles.infoRow, borderless && { borderBottomWidth: 0 }]}>
      <View style={[styles.infoIcon, { backgroundColor: iconBg }]}>
        <Ionicons name={icon} size={16} color={iconColor} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.infoLbl}>{label}</Text>
        <Text style={styles.infoVal}>{value}</Text>
      </View>
    </View>
  )
}

// What the lecturer did with this class's record, and the steps of an "I'm here" flag (FR-315)
function LecturerUpdate({ view, overridden }) {
  const waiting = view?.state === 'pending'
  return (
    <>
      <View style={[styles.infoRow, { borderBottomWidth: 0 }]}>
        <View style={[styles.infoIcon, { backgroundColor: C.orangeLt }]}>
          <Ionicons name={waiting ? 'hourglass-outline' : 'create-outline'} size={16} color={C.orange} />
        </View>
        <Text testID="flag-status" style={[styles.infoVal, { flex: 1 }]}>{overridden || !view ? 'Updated by your lecturer' : view.title}</Text>
      </View>
      {view ? (
        <View style={styles.steps}>
          {view.steps.map(step => (
            <View key={step.text} style={styles.step}>
              <View style={[styles.stepDot, { backgroundColor: step.rejected ? C.red : step.done ? C.green : C.gray300 }]}>
                <Ionicons name={step.rejected ? 'close' : step.done ? 'checkmark' : 'time-outline'} size={13} color="#fff" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.stepText}>{step.text}</Text>
                {step.note ? <Text style={styles.stepNote}>{step.note}</Text> : null}
              </View>
              <Text style={styles.stepTime}>{step.time}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </>
  )
}

export default function AttSessionDetail({ route, navigation }) {
  const { state, loadAttendanceCourses, loadFlag, sendFlag } = useStudent()
  const { courseId, sessionId } = route.params ?? {}
  const sid = Number(sessionId)
  const [refreshing, setRefreshing] = useState(false)
  const [busy, setBusy] = useState(false)

  const found = findSession(state.attendanceCourses ?? [], courseId, sessionId)
  const session = found?.session
  const flag = state.flags[sid] ?? null

  useFocusEffect(useCallback(() => {
    if (Number.isFinite(sid)) loadFlag(sid)
  }, [loadFlag, sid]))

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    await Promise.all([loadAttendanceCourses(), loadFlag(sid)])
    setRefreshing(false)
  }, [loadAttendanceCourses, loadFlag, sid])

  const onFlag = async () => {
    setBusy(true)
    try {
      await sendFlag(sid)
    } catch { /* toast shown in context */ } finally {
      setBusy(false)
    }
  }

  if (!session) {
    return (
      <View style={styles.flex}>
        <Topbar title="Session Detail" onBack={() => navigation.goBack()} />
        <View style={styles.notFound}>
          <Text style={styles.notFoundText}>This class is no longer in your attendance history.</Text>
        </View>
      </View>
    )
  }

  const cfg = STATUS_CONFIG[session.status] ?? STATUS_CONFIG.not_recorded
  const recordedAt = (session.status === 'present' || session.status === 'late') ? session.checkinTime : null
  // The lecturer may set the status by hand without answering the flag: then there is nothing to wait for
  const view = session.overridden && flag?.status === 'pending' ? null : flagView(flag)
  const flaggable = canFlag(session, flag)

  return (
    <View style={styles.flex}>
      <Topbar title="Session Detail" onBack={() => navigation.goBack()} />
      <ScrollView
        style={styles.flex}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} />}
      >
        {/* Hero */}
        <View style={styles.hero}>
          <CourseTitle code={session.courseCode} name={session.courseName} size={18} />
          <View style={styles.heroMeta}>
            <Ionicons name="calendar-outline" size={17} color={C.primary} />
            <Text style={styles.heroMetaText}>{`${session.classLabel}, ${session.dateLong}`}</Text>
          </View>

          <View style={[styles.statusRow, { backgroundColor: cfg.rowBg, borderColor: cfg.rowBorder }]}>
            <View style={[styles.statusIcon, { backgroundColor: cfg.iconBg }]}>
              <Ionicons name={cfg.icon} size={18} color="#fff" />
            </View>
            <View style={{ flex: 1 }}>
              <Text testID="att-detail-status" style={[styles.statusVal, { color: cfg.labelColor }]}>
                {session.label}
              </Text>
              {recordedAt ? (
                <Text testID="att-detail-recorded" style={[styles.recordedAt, { color: cfg.labelColor }]}>Recorded at {recordedAt}</Text>
              ) : null}
            </View>
            {session.isLive && (
              <View style={styles.liveChip}>
                <View style={styles.liveDot} />
                <Text style={styles.liveText}>Live Now</Text>
              </View>
            )}
          </View>

          {/* FR-314 */}
          {flaggable && (
            <View style={styles.flagCard}>
              <Text style={styles.flagHint}>Camera missed you?</Text>
              <TouchableOpacity
                testID="att-flag-button"
                style={[styles.flagBtn, busy && styles.flagBtnDisabled]}
                disabled={busy}
                onPress={onFlag}
              >
                <Ionicons name="hand-left-outline" size={16} color="#fff" />
                <Text style={styles.flagBtnText}>
                  {busy ? 'Sending…' : "Tell My Lecturer I'm Here"}
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* Session info */}
        <Text style={styles.sectionTitle}>Session Info</Text>
        <View style={styles.card}>
          <InfoRow iconBg={C.blueLt} icon="time-outline" iconColor={C.primary}
            label="Class time" value={session.time ?? '—'} />

          <InfoRow iconBg={C.gray100} icon="location-outline" iconColor={C.gray500}
            label="Venue" value={session.venue} />

          <InfoRow iconBg={C.gray100} icon="person-outline" iconColor={C.gray500}
            label="Lecturer" value={session.lecturer} borderless={!session.overridden && !view} />

          {session.overridden || view ? <LecturerUpdate view={view} overridden={session.overridden} /> : null}
        </View>

        {cfg.info && (
          <View style={[styles.infoBanner, { backgroundColor: cfg.rowBg, borderColor: cfg.rowBorder }]}>
            <Ionicons name="information-circle-outline" size={15} color={cfg.labelColor} style={{ marginTop: 1 }} />
            <Text style={[styles.infoBannerText, { color: cfg.labelColor }]}>{cfg.info}</Text>
          </View>
        )}

        <View style={{ height: 28 }} />
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  notFound: {
    padding: 40,
    alignItems: 'center',
  },
  notFoundText: {
    fontSize: 14,
    color: C.textSub,
    textAlign: 'center',
  },
  hero: {
    backgroundColor: C.card,
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  heroMeta: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
  heroMetaText: { flex: 1, fontSize: 16, fontWeight: '600', color: C.text },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 14,
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
  },
  statusIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordedAt: { fontSize: 12, marginTop: 2 },
  statusVal: {
    fontSize: 16,
    fontWeight: '700',
    marginTop: 1,
  },
  liveChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: C.redLt,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: C.red,
  },
  liveText: {
    fontSize: 11,
    fontWeight: '700',
    color: C.redDk,
  },
  flagCard: {
    marginTop: 12,
    gap: 10,
  },
  flagHint: {
    fontSize: 13,
    color: C.textSub,
  },
  flagBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: C.primary,
    borderRadius: 10,
    paddingVertical: 12,
  },
  flagBtnDisabled: {
    opacity: 0.5,
  },
  flagBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#fff',
  },
  // under the row's text, past its icon
  steps: { paddingLeft: 64, paddingRight: 16, paddingBottom: 12 },
  step: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 7 },
  stepDot: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 14, color: C.text },
  stepNote: { fontSize: 13, color: C.textSub, marginTop: 2 },
  stepTime: { fontSize: 12, color: C.textSub },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: C.textHint,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 8,
  },
  card: {
    backgroundColor: C.card,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: C.border,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  infoIcon: {
    width: 36,
    height: 36,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoLbl: {
    fontSize: 11,
    color: C.textSub,
    marginBottom: 1,
  },
  infoVal: {
    fontSize: 14,
    fontWeight: '600',
    color: C.text,
  },
  infoBanner: {
    flexDirection: 'row',
    gap: 8,
    margin: 16,
    marginBottom: 0,
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
  },
  infoBannerText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
  },
})
