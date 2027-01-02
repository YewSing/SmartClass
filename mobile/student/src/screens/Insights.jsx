// The student's own learning insights, one course at a time (FR-705, FR-706).
// Course chips and a time range (whole semester, week, month or custom) at the top; then attendance, engagement in class, graded quizzes, class games and topic
// mastery (graded and game kept apart). Everything comes from GET /student/me/insights, which only
// ever returns the signed-in student's own data. A figure below its minimum reads "Not enough data yet".
import { useCallback, useEffect, useRef, useState } from 'react'
import { View, Text, ScrollView, StyleSheet, RefreshControl, ActivityIndicator, TouchableOpacity } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import Badge from '../components/Badge'
import CourseTitle from '../components/CourseTitle'
import { LoadError } from '../components/InteractionParts'
import { RangeBar } from '../components/PickerParts'
import { dashStyles } from '../components/DashboardParts'
import { getInsightCourses, getMyInsights } from '../services/api'
import { insightsView, pickCourse, newestFirst, FOLD } from '../services/insights'
import LineChart from '../components/LineChart'
import { makeRange, rangeLabel, rangeParams } from '../services/range'
import { C } from '../theme'

const TONE = {
  green: C.green, orange: C.orange, red: C.red, yellow: C.yellow, blue: C.primary, gray: C.gray400,
}

function Section({ icon, title, right, children, testID }) {
  return (
    <View style={[dashStyles.card, s.section]} testID={testID}>
      <View style={s.head}>
        <View style={s.headIcon}><Ionicons name={icon} size={16} color={C.primary} /></View>
        <Text style={s.headTitle}>{title}</Text>
        {right}
      </View>
      {children}
    </View>
  )
}

function Figure({ value, note, enough, tone = 'gray', testID }) {
  return (
    <View style={s.figureRow}>
      <Text style={[s.figure, !enough && s.figureNone, enough && { color: TONE[tone] ?? C.text }]} testID={testID}>
        {value}
      </Text>
      {note ? <Text style={s.figureNote}>{note}</Text> : null}
    </View>
  )
}

function Counts({ items }) {
  return (
    <View style={s.counts}>
      {items.map(c => (
        <View key={c.key} style={s.count}>
          <Text style={[s.countValue, c.tone && { color: TONE[c.tone] }]}>{c.value}</Text>
          <Text style={s.countLabel}>{c.label}</Text>
        </View>
      ))}
    </View>
  )
}

// The newest few of a long list, with "Show all" for the rest
function Folded({ list, n, render, testID, noun }) {
  const [all, setAll] = useState(false)
  const { items, more } = newestFirst(list, n, all)
  return (
    <View testID={testID}>
      {items.map(render)}
      {more ? (
        <TouchableOpacity onPress={() => setAll(v => !v)} style={s.foldBtn} testID={`${testID}-all`}
          accessibilityRole="button">
          <Text style={s.foldText}>{all ? 'Show fewer' : `Show all ${list.length} ${noun}`}</Text>
          <Ionicons name={all ? 'chevron-up' : 'chevron-down'} size={14} color={C.primary} />
        </TouchableOpacity>
      ) : null}
    </View>
  )
}

function TopicRows({ rows }) {
  return (
    <>
      {rows.map(r => (
        <View key={r.key} style={s.topic}>
          <View style={s.topicTop}>
            <Text style={s.topicName} numberOfLines={1}>{r.topic}</Text>
            <Text style={[s.topicFigure, { color: r.enough ? TONE[r.tone] : C.textHint }]}>{r.figure}</Text>
          </View>
          <View style={s.track}>
            {r.enough ? <View style={[s.fill, { width: `${Math.max(2, r.percent)}%`, backgroundColor: TONE[r.tone] }]} /> : null}
          </View>
          <Text style={s.topicNote}>{r.note}</Text>
        </View>
      ))}
    </>
  )
}

// One list for up to three topics; otherwise the weakest and the strongest three, each under a coloured label
function Mastery({ groups, empty, testID }) {
  const { all, weak, strong } = groups
  if (!all.length && !weak.length) return <Text style={s.none} testID={`${testID}-empty`}>{empty}</Text>
  return (
    <View testID={testID}>
      {all.length ? <TopicRows rows={all} /> : (
        <>
          <View style={s.groupHead}><Badge variant="red">Needs practice</Badge></View>
          <TopicRows rows={weak} />
          <View style={[s.groupHead, s.subGap]}><Badge variant="green">Strong</Badge></View>
          <TopicRows rows={strong} />
        </>
      )}
    </View>
  )
}

// The few things worth doing next, each with its own colour
function NextSteps({ steps, onPractise }) {
  if (!steps.length) return null
  return (
    <Section icon="flag-outline" title="What to do next" testID="insights-next">
      {steps.map(x => (
        <View key={x.key} style={s.step} testID={`insights-next-${x.key}`}>
          <Ionicons name={x.icon} size={18} color={TONE[x.tone]} />
          <Text style={s.stepText}>{x.text}</Text>
          {x.practise ? (
            <TouchableOpacity style={s.stepBtn} onPress={onPractise} testID="insights-practise" accessibilityRole="button">
              <Text style={s.stepBtnText}>Practise</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ))}
    </Section>
  )
}

// Graded quizzes and class games kept apart, one at a time
function MasterySection({ mastery }) {
  const [kind, setKind] = useState('graded')
  const tabs = [{ key: 'graded', label: 'Graded quizzes' }, { key: 'game', label: 'Class games' }]
  return (
    <>
      <View style={s.tabs} accessibilityRole="tablist">
        {tabs.map(t => (
          <TouchableOpacity key={t.key} style={[s.tab, kind === t.key && s.tabOn]} onPress={() => setKind(t.key)}
            testID={`insights-mastery-tab-${t.key}`} accessibilityRole="tab" accessibilityState={{ selected: kind === t.key }}>
            <Text style={[s.tabText, kind === t.key && s.tabTextOn]}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {kind === 'graded'
        ? <Mastery groups={mastery.graded} empty="No graded quiz topics yet." testID="insights-mastery-graded" />
        : <Mastery groups={mastery.game} empty="No game topics yet." testID="insights-mastery-game" />}
    </>
  )
}

export default function Insights({ route, navigation }) {
  const [courses, setCourses] = useState(null)
  const [courseId, setCourseId] = useState(route?.params?.courseId ?? null)
  const [range, setRange] = useState(() => makeRange('semester'))
  const rangeKey = `${range.from ?? ''}:${range.to ?? ''}`
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const latest = useRef(0)

  const loadCourses = useCallback(async () => {
    try {
      const list = await getInsightCourses()
      setCourses(list)
      setError(null)
      return list
    } catch (e) {
      setError(e?.message ?? 'Something went wrong.')
      return null
    }
  }, [])

  const loadInsights = useCallback(async (id, r) => {
    if (id == null) return
    const ticket = ++latest.current
    try {
      const ins = await getMyInsights(id, rangeParams(r))
      if (ticket !== latest.current) return          // a newer course or range was picked meanwhile
      setData({ ...ins, rangeKey: `${r?.from ?? ''}:${r?.to ?? ''}` })
      setError(null)
    } catch (e) {
      if (ticket !== latest.current) return
      setError(e?.message ?? 'Something went wrong.')
    }
  }, [])

  const course = pickCourse(courses, courseId)

  useEffect(() => { loadCourses() }, [loadCourses])
  useEffect(() => {
    if (course?.id == null) return
    setData(prev => (prev?.course_id === course.id && prev?.rangeKey === rangeKey ? prev : null))
    setError(null)
    loadInsights(course.id, range)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rangeKey stands for range
  }, [course?.id, rangeKey, loadInsights])

  // Back on the tab: read the figures again (a class or quiz result may have come in)
  const first = useRef(true)
  useFocusEffect(useCallback(() => {
    if (first.current) { first.current = false; return }
    if (course?.id != null) loadInsights(course.id, range)
  }, [course?.id, range, loadInsights]))

  const onRefresh = async () => {
    setRefreshing(true)
    const list = await loadCourses()
    const c = pickCourse(list, courseId)
    if (c) await loadInsights(c.id, range)
    setRefreshing(false)
  }
  const retry = () => (courses == null ? loadCourses() : loadInsights(course?.id, range))

  const v = data && course && data.course_id === course.id && data.rangeKey === rangeKey ? insightsView(data, range.kind === 'semester') : null

  return (
    <View style={s.flex}>
      <Topbar title="Insights" />
      <ScrollView
        contentContainerStyle={s.body}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} />}
        testID="insights-scroll"
      >
        {courses?.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips} testID="insights-courses">
            {courses.map(c => {
              const on = c.id === course?.id
              return (
                <TouchableOpacity key={c.id} style={s.chipTouch} onPress={() => setCourseId(c.id)}
                  testID={`insights-course-${c.code}`} accessibilityRole="button"
                  accessibilityState={{ selected: on }} accessibilityLabel={`${c.code} insights`}>
                  <View style={[s.chip, on && s.chipOn]}><Text style={[s.chipText, on && s.chipTextOn]}>{c.code}</Text></View>
                </TouchableOpacity>
              )
            })}
          </ScrollView>
        ) : null}

        {courses?.length ? (
          <View style={s.range}>
            <View style={s.rangeRow}>
              <RangeBar range={range} onChange={setRange} testID="insights-range" />
            </View>
            {range.kind !== 'semester' ? <Text style={s.rangeNote}>Showing {rangeLabel(range)}</Text> : null}
          </View>
        ) : null}

        {error ? <LoadError title="Couldn't load your insights" message={error} onRetry={retry} testID="insights-error" /> : null}

        {courses != null && courses.length === 0 ? (
          <View style={s.empty} testID="insights-empty">
            <Ionicons name="stats-chart-outline" size={36} color={C.gray400} />
            <Text style={s.emptyTitle}>No courses yet</Text>
          </View>
        ) : null}

        {!error && (courses == null || (course && !v)) ? <ActivityIndicator style={s.spinner} color={C.primary} /> : null}

        {v ? (
          <View testID={`insights-${v.course.code}`}>
            <CourseTitle code={v.course.code} name={v.course.name} style={s.courseName} nameTestID="insights-course-name" />

            <NextSteps steps={v.steps} onPractise={() => navigation.navigate('Assistant', {
              screen: 'QuizHelp', params: { courseId: v.course.id, courseCode: v.course.code }, initial: false,
            })} />

            <Section icon="calendar-outline" title="Attendance" testID="insights-attendance">
              <Figure value={v.attendance.figure} note={v.attendance.note} enough={v.attendance.enough}
                tone={v.attendance.tone} testID="insights-attendance-figure" />
              <Counts items={v.attendance.counts} />
              {v.attendance.streak ? (
                <Badge variant="red" dot style={s.streak}>{v.attendance.streak}</Badge>
              ) : null}
              <LineChart series={v.attendance.series} name="Attendance over time" testID="insights-attendance-chart" />
              {v.attendance.sessions.length ? (
                <View style={s.sessions}>
                  <Folded list={v.attendance.sessions} n={FOLD.sessions} noun="classes" testID="insights-attendance-sessions"
                    render={x => (
                      <View key={x.id} style={s.session}>
                        <Text style={s.sessionDate}>{x.date}</Text>
                        <Badge variant={x.tone}>{x.label}</Badge>
                      </View>
                    )} />
                </View>
              ) : null}
            </Section>

            <Section icon="chatbubbles-outline" title="Engagement in class" testID="insights-engagement">
              <Figure value={v.engagement.figure} note={v.engagement.note} enough={v.engagement.enough}
                tone="blue" testID="insights-engagement-figure" />
              <Counts items={v.engagement.counts} />
              <LineChart series={v.engagement.series} name="Actions in each class" testID="insights-engagement-chart" />
            </Section>

            <Section icon="document-text-outline" title="Graded quizzes" testID="insights-graded"
              right={v.graded.trend ? (
                <Badge variant={v.graded.trend.tone}>{v.graded.trend.label}</Badge>
              ) : null}>
              <Figure value={v.graded.figure} note={v.graded.note} enough={v.graded.enough}
                tone={v.graded.tone} testID="insights-graded-figure" />
              {v.graded.counts ? <Counts items={v.graded.counts} /> : null}
              <LineChart series={v.graded.series} name="Quiz scores over time" testID="insights-graded-chart" />
              <Folded list={v.graded.scores} n={FOLD.scores} noun="quizzes" testID="insights-graded-scores"
                render={q => (
                  <View key={q.id} style={s.score}>
                    <View style={s.scoreMain}>
                      <Text style={s.scoreTitle} numberOfLines={1}>{q.title}</Text>
                      <Text style={s.scoreDate}>{q.date}</Text>
                    </View>
                    <Text style={[s.scoreValue, { color: TONE[q.tone] }]}>{q.score}</Text>
                  </View>
                )} />
            </Section>

            <Section icon="game-controller-outline" title="Class games" testID="insights-games">
              <Figure value={v.games.figure} note={v.games.note} enough={v.games.enough} tone="blue"
                testID="insights-games-figure" />
              {v.games.correct ? <Text style={s.line}>{v.games.correct}</Text> : null}
            </Section>

            <Section icon="school-outline" title="Topic mastery" testID="insights-mastery">
              <MasterySection mastery={v.mastery} />
            </Section>
          </View>
        ) : null}
      </ScrollView>
    </View>
  )
}

const s = StyleSheet.create({
  step: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 },
  stepText: { flex: 1, fontSize: 14, fontWeight: '600', color: C.text },
  stepBtn: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 10, backgroundColor: C.primary },
  stepBtnText: { fontSize: 13, fontWeight: '700', color: '#fff' },
  range: { marginBottom: 25, gap: 4 },
  rangeRow: { flexDirection: 'row' },
  groupHead: { flexDirection: 'row', marginBottom: 6 },
  foldBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 48 },
  foldText: { fontSize: 13, fontWeight: '600', color: C.primary },
  tabs: { flexDirection: 'row', backgroundColor: C.gray100, borderRadius: 8, padding: 3, marginBottom: 10 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 48, borderRadius: 6 },
  tabOn: { backgroundColor: C.card },
  tabText: { fontSize: 13, fontWeight: '500', color: C.textSub },
  tabTextOn: { color: C.text, fontWeight: '600' },
  rangeNote: { fontSize: 12, color: C.textSub },
  flex: { flex: 1, backgroundColor: C.bg },
  body: { padding: 16, paddingBottom: 32, flexGrow: 1 },
  spinner: { marginTop: 48 },
  chips: { gap: 15, paddingBottom: 15 },
  chipTouch: { minHeight: 48, justifyContent: 'center' },
  chip: {
    borderRadius: 16, borderWidth: 1, borderColor: C.border, backgroundColor: C.card,
    paddingHorizontal: 14, paddingVertical: 7,
  },
  chipOn: { backgroundColor: C.blueLt, borderColor: C.primary },
  chipText: { fontSize: 13, fontWeight: '600', color: C.textSub },
  chipTextOn: { color: C.primary },
  courseName: { marginBottom: 15},
  empty: { alignItems: 'center', paddingTop: 64, paddingHorizontal: 32, gap: 8 },
  emptyTitle: { fontSize: 15, fontWeight: '600', color: C.text },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  headIcon: { width: 28, height: 28, borderRadius: 8, backgroundColor: C.blueLt, alignItems: 'center', justifyContent: 'center' },
  section: { paddingVertical: 16, marginBottom: 50 },
  headTitle: { flex: 1, fontSize: 14, fontWeight: '700', color: C.text },
  figureRow: { marginBottom: 10 },
  figure: { fontSize: 26, fontWeight: '700', color: C.text },
  figureNone: { fontSize: 15, fontWeight: '600', color: C.textHint },
  figureNote: { fontSize: 12, color: C.textSub, marginTop: 2 },
  counts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  count: {
    minWidth: 70, flexGrow: 1, backgroundColor: C.gray50, borderRadius: 10, borderWidth: 1, borderColor: C.gray100,
    paddingVertical: 8, paddingHorizontal: 10,
  },
  countValue: { fontSize: 16, fontWeight: '700', color: C.text },
  countLabel: { fontSize: 11, color: C.textSub, marginTop: 2 },
  streak: { alignSelf: 'flex-start', marginTop: 10 },
  sessions: { marginTop: 12, borderTopWidth: 1, borderTopColor: C.gray100, paddingTop: 8 },
  session: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 4 },
  sessionDate: { fontSize: 13, color: C.text },
  line: { fontSize: 13, color: C.text },
  score: {
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7,
    borderTopWidth: 1, borderTopColor: C.gray100,
  },
  scoreMain: { flex: 1, minWidth: 0 },
  scoreTitle: { fontSize: 13, fontWeight: '600', color: C.text },
  scoreDate: { fontSize: 11, color: C.textHint, marginTop: 1 },
  scoreValue: { fontSize: 14, fontWeight: '700' },
  sub: { fontSize: 12, fontWeight: '700', color: C.textSub, marginBottom: 6 },
  subGap: { marginTop: 12 },
  none: { fontSize: 13, color: C.textSub, paddingVertical: 4 },
  topic: { marginBottom: 10 },
  topicTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  topicName: { flex: 1, fontSize: 13, fontWeight: '600', color: C.text },
  topicFigure: { fontSize: 13, fontWeight: '700' },
  track: { height: 6, borderRadius: 3, backgroundColor: C.gray100, marginTop: 5, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
  topicNote: { fontSize: 11, color: C.textHint, marginTop: 3 },
})
