import { useState, useEffect, useCallback } from 'react'
import { View, Text, StyleSheet, ScrollView, ActivityIndicator } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import Badge from '../components/Badge'
import { Card, Heading, Muted, Btn, Stat } from '../components/InteractionParts'
import * as api from '../services/api'
import { rangeParams, rangeLabel, shortDate, pct, ratePct, num, trendLabel, hitText } from '../services/analytics'
import { statusLabel } from '../services/attendance'
import { C } from '../theme'

// One student's analytics in a course (FR-704, plan-shino.md S66): the at-risk rules met now, attendance,
// participation, graded quizzes, games and topic mastery. Figures below the minimums say "Not enough data"
// (FR-706). Confusion presses are never shown per student (FR-515).

const STATUS_TONE = { present: C.green, late: C.orange, excused: C.gray400, absent: C.red }

function NoData({ show }) {
  return show ? <Badge variant="gray">Not enough data</Badge> : null
}

function Line({ label, value, testID }) {
  return (
    <View style={s.line}>
      <Text style={s.lineLabel}>{label}</Text>
      <Text style={s.lineValue} testID={testID}>{value}</Text>
    </View>
  )
}

function Topics({ title, topics, testID }) {
  if (!topics?.length) return null
  return (
    <View style={s.topics}>
      <Text style={s.subhead}>{title}</Text>
      {topics.map(t => (
        <View key={t.topic ?? '-'} style={s.topic} testID={testID}>
          <Text style={[s.flex1, s.topicName]}>{t.topic ?? 'No topic'}</Text>
          <Text style={s.lineLabel}>{`${t.correct_count}/${t.answered_count} right`}</Text>
          {t.enough_data ? <Text style={s.lineValue}>{ratePct(t.correct_rate)}</Text> : <NoData show />}
        </View>
      ))}
    </View>
  )
}

export default function AnalyticsStudent({ navigation, route }) {
  // range: the Analytics tab's time range ({ kind, from?, to? }), kept for the drill-down
  const { occId, studentId, name, code, range } = route.params ?? {}
  const rangeKey = JSON.stringify(rangeParams(range))
  const [view, setView] = useState(null)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      setView(await api.getStudentAnalytics(occId, studentId, JSON.parse(rangeKey)))
    } catch (e) { setError(e.message) }
  }, [occId, studentId, rangeKey])
  useEffect(() => { load() }, [load])

  const ind = view?.indicators
  const att = ind?.attendance
  const part = ind?.participation
  const graded = ind?.graded
  const games = ind?.games

  return (
    <View style={s.screen}>
      <Topbar title={ind?.name ?? name ?? 'Student'} sub={[ind?.matric_no, code].filter(Boolean).join(' · ')}
        onBack={() => navigation.goBack()} />
      <ScrollView style={s.flex1} contentContainerStyle={s.content}>
        <Text style={s.range} testID="analytics-student-range">{rangeLabel(range)}</Text>
        {error ? (
          <Card style={s.errorCard} testID="analytics-student-error">
            <Ionicons name="cloud-offline-outline" size={18} color={C.redDk} />
            <Text style={[s.flex1, s.errorText]}>{error}</Text>
            <Btn label="Retry" onPress={load} />
          </Card>
        ) : !view ? <Card><ActivityIndicator color={C.primary} /></Card> : (
          <>
            <Card testID="analytics-student-risk-card">
              <Heading>At risk</Heading>
              {view.at_risk.length ? view.at_risk.map(h => (
                <View key={h.rule} style={s.hit} testID="analytics-student-risk">
                  <Ionicons name="alert-circle" size={16} color={C.red} />
                  <Text style={[s.flex1, s.hitText]}>{hitText(h)}</Text>
                </View>
              )) : <Muted testID="analytics-student-no-risk">No at-risk rule holds for this student.</Muted>}
            </Card>

            <Card>
              <Heading right={<NoData show={!att.enough_data} />}>Attendance</Heading>
              <View style={s.stats}>
                <Stat label="Attendance" value={pct(att.rate)} testID="analytics-student-rate" />
                <Stat label="Absences" value={String(att.absences)} />
                <Stat label="In a row now" value={String(att.consecutive_absences)} testID="analytics-student-consecutive" />
              </View>
              <Line label="Present · late · excused · absent" value={`${att.present} · ${att.late} · ${att.excused} · ${att.absent}`} />
              <Line label="Last attended" value={shortDate(att.last_attended)} />
              {view.attendance_by_session.length ? (
                <View style={s.marks}>
                  {view.attendance_by_session.map(m => (
                    <View key={m.session_id} style={s.mark} testID="analytics-student-session"
                      accessibilityLabel={`${shortDate(m.date)}: ${statusLabel(m.status)}`}>
                      <View style={[s.dot, { backgroundColor: STATUS_TONE[m.status] ?? C.gray300 }]} />
                      <Text style={s.markDate}>{shortDate(m.date)}</Text>
                      <Text style={s.markStatus}>{statusLabel(m.status)}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </Card>

            <Card>
              <Heading right={<NoData show={!part.enough_data} />}>Participation</Heading>
              <View style={s.stats}>
                <Stat label="Per class" value={num(part.per_session, 2)} testID="analytics-student-participation" />
                <Stat label="Poll answers" value={String(part.polls_answered)} />
                <Stat label="Questions" value={String(part.questions)} />
                <Stat label="Reactions" value={String(part.reactions)} />
              </View>
              <Line label="Quick answers · upvotes" value={`${part.quick_answers} · ${part.upvotes}`} />
              <Muted>Anonymous questions are counted only for the class, never per student.</Muted>
            </Card>

            <Card>
              <Heading right={<NoData show={!graded.enough_data} />}>Graded quizzes</Heading>
              <View style={s.stats}>
                <Stat label="Average" value={pct(graded.average)} testID="analytics-student-graded" />
                <Stat label="Latest" value={pct(graded.latest)} />
                <Stat label="Trend" value={trendLabel(graded.trend)} />
              </View>
              {graded.scores.length ? graded.scores.map(q => (
                <View key={q.quiz_id} style={s.topic} testID="analytics-student-quiz">
                  <Text style={[s.flex1, s.topicName]}>{q.quiz_title}</Text>
                  <Text style={s.lineLabel}>{shortDate(q.date)}</Text>
                  <Text style={s.lineValue}>{q.complete ? pct(q.percent) : 'Being marked'}</Text>
                </View>
              )) : <Muted>No graded quizzes taken.</Muted>}
              <Topics title="Topics (graded)" topics={ind.topics_graded} testID="analytics-student-topic" />
            </Card>

            <Card>
              <Heading right={<NoData show={!games.enough_data} />}>Live games</Heading>
              <Line label="Played" value={`${games.games_played} of ${games.games_held}`} />
              <Line label="Right answers" value={ratePct(games.correct_rate)} />
              <Topics title="Topics (games)" topics={ind.topics_game} testID="analytics-student-game-topic" />
            </Card>
          </>
        )}
      </ScrollView>
    </View>
  )
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  flex1: { flex: 1 },
  content: { padding: 16, paddingBottom: 32 },
  range: { fontSize: 12, color: C.textSub, marginBottom: 8 },
  errorCard: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.redLt, borderColor: C.redLt },
  errorText: { fontSize: 13, color: C.redDk },
  hit: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingVertical: 4 },
  hitText: { fontSize: 13, color: C.text, lineHeight: 19 },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, paddingVertical: 4 },
  lineLabel: { fontSize: 12, color: C.textSub, flexShrink: 1 },
  lineValue: { fontSize: 13, fontWeight: '600', color: C.text },
  marks: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  mark: {
    alignItems: 'center', gap: 2, borderWidth: 1, borderColor: C.border, borderRadius: 8,
    paddingHorizontal: 8, paddingVertical: 6, minWidth: 64,
  },
  dot: { width: 10, height: 10, borderRadius: 5 },
  markDate: { fontSize: 11, color: C.text },
  markStatus: { fontSize: 10, color: C.textSub },
  subhead: { fontSize: 12, fontWeight: '600', color: C.textSub, marginTop: 10, marginBottom: 2 },
  topics: { marginTop: 4 },
  topic: {
    flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 7,
    borderTopWidth: 1, borderTopColor: C.gray100,
  },
  topicName: { fontSize: 13, color: C.text },
})
