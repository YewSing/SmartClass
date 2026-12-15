import { useState, useEffect, useCallback } from 'react'
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import Badge from '../components/Badge'
import { Card, Muted, Btn } from '../components/InteractionParts'
import { LineChart, HBars, TONE_COLOR } from '../components/AnalyticsCharts'
import * as api from '../services/api'
import {
  rangeParams, rangeLabel, shortDate, pct, ratePct, trendBadge, ruleLabel, toneFor, QUIZ_PASS, newestFirst,
  runningAttendance, studentQuizSeries, studentParticipationSeries, studentKpis, studentTopics,
} from '../services/analytics'
import { statusLabel } from '../services/attendance'
import { C } from '../theme'

// One student's analytics in a course (FR-704, plan-shino.md S66): the main figures and the at-risk rules met
// now, then attendance, graded quizzes, live games and participation as sections that fold. A closed section
// still shows its main figure. Figures below the minimums say "Not enough data" (FR-706). Confusion presses
// are never shown per student (FR-515).

const STATUS_VARIANT = { present: 'green', late: 'orange', excused: 'gray', absent: 'red' }
const STATUSES = ['present', 'late', 'excused', 'absent']
const TONE_TEXT = { good: C.greenDk, near: C.orangeDk, bad: C.redDk, none: C.text }

function TrendBadge({ trend, testID }) {
  const b = trendBadge(trend)
  if (!b) return null
  return (
    <View style={s.trend}>
      <Ionicons name={b.icon} size={14} color={b.variant === 'red' ? C.redDk : b.variant === 'green' ? C.greenDk : C.primary} />
      <Badge variant={b.variant} testID={testID}>{b.label}</Badge>
    </View>
  )
}

function Kpi({ k }) {
  return (
    <View style={[s.kpi, { borderTopColor: TONE_COLOR[k.tone] }]}>
      <Text style={[s.kpiValue, { color: TONE_TEXT[k.tone] }]} testID={`analytics-student-${k.key}`}>{k.value}</Text>
      <Text style={s.kpiLabel}>{k.label}</Text>
      {!k.enough ? <Text style={s.kpiNote}>Not enough data</Text> : null}
    </View>
  )
}

// A section whose title row opens and closes it; `figure` and `badge` stay visible when closed
function Section({ icon, title, figure, badge, startOpen = false, testID, children }) {
  const [open, setOpen] = useState(startOpen)
  return (
    <Card style={s.section} testID={testID}>
      <TouchableOpacity style={s.sectionHead} onPress={() => setOpen(v => !v)} testID={`${testID}-toggle`}
        accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${title}, ${figure}`}>
        <View style={s.sectionIcon}><Ionicons name={icon} size={18} color={C.primary} /></View>
        <View style={s.flex1}>
          <Text style={s.sectionTitle}>{title}</Text>
          <Text style={s.sectionFigure}>{figure}</Text>
        </View>
        {badge}
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={C.textSub} />
      </TouchableOpacity>
      {open ? <View style={s.sectionBody}>{children}</View> : null}
    </Card>
  )
}

// The newest rows of a list that is oldest first, with "Show all" for the rest
function Rows({ list, noun, testID, render }) {
  const [all, setAll] = useState(false)
  const { items, more } = newestFirst(list, undefined, all)
  return (
    <View>
      {items.map(render)}
      {more ? <Btn kind="link" label={all ? 'Show the newest 5' : `Show all ${list.length} ${noun}`}
        onPress={() => setAll(v => !v)} testID={`${testID}-all`} /> : null}
    </View>
  )
}

function Row({ title, sub, right, testID }) {
  return (
    <View style={s.row} testID={testID}>
      <View style={s.flex1}>
        <Text style={s.rowTitle} numberOfLines={2}>{title}</Text>
        {sub ? <Text style={s.rowSub}>{sub}</Text> : null}
      </View>
      {right}
    </View>
  )
}

function Topics({ topics, testID }) {
  const { judged, waiting } = studentTopics(topics)
  if (!judged.length && !waiting) return null
  return (
    <View>
      <Text style={s.subhead}>Topics, weakest first</Text>
      {judged.length ? <HBars bars={judged} name="Topics, weakest first" itemTestID={testID} /> : null}
      {waiting ? <Muted>{`${waiting} topic${waiting === 1 ? '' : 's'} without enough answers yet.`}</Muted> : null}
    </View>
  )
}

function Figures({ items }) {
  return (
    <View style={s.figures}>
      {items.map(([label, value]) => (
        <View key={label} style={s.figure}>
          <Text style={s.figureValue}>{value}</Text>
          <Text style={s.figureLabel}>{label}</Text>
        </View>
      ))}
    </View>
  )
}

export default function AnalyticsStudent({ navigation, route }) {
  // range: the Analytics tab's time range ({ kind, from?, to? }), kept for the drill-down
  const { occId, studentId, name, code, range, minAttendance = null } = route.params ?? {}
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
        ) : !view ? <Card><ActivityIndicator color={C.primary} /></Card> : <Student view={view} minAttendance={minAttendance} />}
      </ScrollView>
    </View>
  )
}

function Student({ view, minAttendance }) {
  const ind = view.indicators
  const { attendance: att, participation: part, graded, games } = ind
  const attSeries = runningAttendance(view.attendance_by_session, minAttendance)
  const quizzes = studentQuizSeries(graded.scores)
  const partSeries = studentParticipationSeries(part.by_session)
  return (
    <>
      <View style={s.kpis}>{studentKpis(ind, minAttendance).map(k => <Kpi key={k.key} k={k} />)}</View>

      {view.at_risk.length ? (
        <View style={s.risk} testID="analytics-student-risk-card">
          <Text style={s.riskTitle}>{`At risk: ${view.at_risk.length} rule${view.at_risk.length === 1 ? '' : 's'} met`}</Text>
          {view.at_risk.map(h => (
            <View key={h.rule} style={s.hit} testID="analytics-student-risk">
              <Ionicons name="alert-circle" size={18} color={C.red} />
              <View style={s.flex1}>
                <Text style={s.hitRule}>{ruleLabel(h.rule)}</Text>
                <Text style={s.hitDetail}>{h.detail}</Text>
              </View>
            </View>
          ))}
        </View>
      ) : (
        <View style={s.ok} testID="analytics-student-risk-card">
          <Ionicons name="checkmark-circle" size={18} color={C.green} />
          <Text style={s.okText} testID="analytics-student-no-risk">No at-risk rule holds for this student.</Text>
        </View>
      )}

      <Section icon="calendar-outline" title="Attendance" startOpen testID="analytics-student-att"
        figure={`${att.present + att.late} of ${att.counted_sessions} classes attended`}
        badge={att.consecutive_absences > 1 ? <Badge variant="red" testID="analytics-student-consecutive">{`${att.consecutive_absences} missed in a row`}</Badge> : null}>
        <View style={s.chips}>
          {STATUSES.map(k => <Badge key={k} variant={STATUS_VARIANT[k]} dot>{`${statusLabel(k)} ${att[k]}`}</Badge>)}
        </View>
        {attSeries.points.length > 1 ? (
          <>
            <Text style={s.subhead}>Attendance rate after each class</Text>
            <LineChart series={attSeries} name="Attendance rate" testID="analytics-student-att-chart" />
          </>
        ) : null}
        <Figures items={[['Absences', String(att.absences)], ['Last attended', shortDate(att.last_attended)]]} />
        <Text style={s.subhead}>Classes</Text>
        {view.attendance_by_session.length ? (
          <Rows list={view.attendance_by_session} noun="classes" testID="analytics-student-sessions" render={m => (
            <Row key={m.session_id} testID="analytics-student-session" title={shortDate(m.date)}
              right={<Badge variant={STATUS_VARIANT[m.status] ?? 'gray'}>{statusLabel(m.status)}</Badge>} />
          )} />
        ) : <Muted>No finished classes in this period.</Muted>}
      </Section>

      <Section icon="document-text-outline" title="Graded quizzes" startOpen testID="analytics-student-quizzes"
        figure={graded.quizzes ? `${graded.quizzes} taken · latest ${pct(graded.latest)}` : 'None taken'}
        badge={<TrendBadge trend={graded.trend} testID="analytics-student-trend" />}>
        {quizzes.points.length > 1 ? (
          <LineChart series={quizzes} name="Quiz score" testID="analytics-student-quiz-chart" />
        ) : <Muted>{graded.scores.length ? 'A line shows here after a second marked quiz.' : 'No graded quizzes taken.'}</Muted>}
        {graded.scores.length ? (
          <Rows list={graded.scores} noun="quizzes" testID="analytics-student-scores" render={q => (
            <Row key={q.quiz_id} testID="analytics-student-quiz" title={q.quiz_title} sub={shortDate(q.date)}
              right={q.complete
                ? <Text style={[s.score, { color: TONE_TEXT[toneFor(q.percent, QUIZ_PASS)] }]}>{pct(q.percent)}</Text>
                : <Badge variant="yellow">Being marked</Badge>} />
          )} />
        ) : null}
        <Topics topics={ind.topics_graded} testID="analytics-student-topic" />
      </Section>

      <Section icon="game-controller-outline" title="Live games" testID="analytics-student-games"
        figure={`${games.games_played} of ${games.games_held} played · ${ratePct(games.correct_rate)} right`}>
        <Topics topics={ind.topics_game} testID="analytics-student-game-topic" />
        {!ind.topics_game?.length ? <Muted>No game answers in this period.</Muted> : null}
      </Section>

      <Section icon="chatbubbles-outline" title="Participation" testID="analytics-student-part"
        figure={`${part.participation} action${part.participation === 1 ? '' : 's'} in ${part.sessions} class${part.sessions === 1 ? '' : 'es'}`}>
        {partSeries.points.length > 1 ? (
          <>
            <Text style={s.subhead}>Poll answers, questions and reactions per class</Text>
            <LineChart series={partSeries} name="Actions" showTones={false} testID="analytics-student-part-chart" />
          </>
        ) : null}
        <Figures items={[['Poll answers', String(part.polls_answered)], ['Questions', String(part.questions)],
          ['Reactions', String(part.reactions)], ['Quick answers', String(part.quick_answers)], ['Upvotes', String(part.upvotes)]]} />
        <Muted>Anonymous questions are counted only for the class, never per student.</Muted>
      </Section>
    </>
  )
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  flex1: { flex: 1 },
  content: { padding: 16, paddingBottom: 32 },
  range: { fontSize: 12, color: C.textSub, marginBottom: 8 },
  errorCard: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.redLt, borderColor: C.redLt },
  errorText: { fontSize: 13, color: C.redDk },
  kpis: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  kpi: {
    flex: 1, backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderTopWidth: 3, borderRadius: 12,
    paddingHorizontal: 10, paddingVertical: 12,
  },
  kpiValue: { fontSize: 22, fontWeight: '700' },
  kpiLabel: { fontSize: 12, color: C.textSub, marginTop: 2 },
  kpiNote: { fontSize: 11, color: C.textSub, marginTop: 2 },
  risk: { backgroundColor: C.redLt, borderLeftWidth: 4, borderLeftColor: C.red, borderRadius: 12, padding: 14, marginBottom: 10, gap: 8 },
  riskTitle: { fontSize: 14, fontWeight: '700', color: C.redDk },
  hit: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  hitRule: { fontSize: 13, fontWeight: '600', color: C.text },
  hitDetail: { fontSize: 13, color: C.text, lineHeight: 19 },
  ok: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.greenLt, borderRadius: 12, padding: 12, marginBottom: 10 },
  okText: { flex: 1, fontSize: 13, color: C.greenDk },
  section: { paddingVertical: 4 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56 },
  sectionIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: C.blueLt, alignItems: 'center', justifyContent: 'center' },
  sectionTitle: { fontSize: 15, fontWeight: '600', color: C.text },
  sectionFigure: { fontSize: 12, color: C.textSub, marginTop: 1 },
  sectionBody: { borderTopWidth: 1, borderTopColor: C.border, paddingTop: 12, paddingBottom: 8 },
  trend: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  subhead: { fontSize: 13, fontWeight: '600', color: C.text, marginTop: 14, marginBottom: 4 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingVertical: 6,
    borderBottomWidth: 1, borderBottomColor: C.gray100,
  },
  rowTitle: { fontSize: 14, color: C.text },
  rowSub: { fontSize: 12, color: C.textSub, marginTop: 1 },
  score: { fontSize: 15, fontWeight: '700' },
  figures: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 10 },
  figure: { flexGrow: 1, flexBasis: 90, backgroundColor: C.gray50, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  figureValue: { fontSize: 16, fontWeight: '600', color: C.text },
  figureLabel: { fontSize: 12, color: C.textSub, marginTop: 1 },
})
