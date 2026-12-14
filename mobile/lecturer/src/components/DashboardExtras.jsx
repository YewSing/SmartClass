// The lecturer Home's quiz and at-risk cards (FR-202, plan-shino.md S80), from `GET /lecturer/dashboard`'s
// `quizzes` and `at_risk_alerts`.
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Badge from './Badge'
import { SectionTitle, EmptyRow, dashStyles } from './DashboardParts'
import { runningQuizRow, recentQuizRow, riskSummary } from '../services/dashboard'
import { C } from '../theme'

function Row({ title, sub, right, onPress, first, testID }) {
  return (
    <TouchableOpacity style={[dashStyles.row, !first && dashStyles.rowBorder]} onPress={onPress} testID={testID}
      accessibilityRole="button">
      <View style={dashStyles.rowMain}>
        <Text style={dashStyles.rowTitle} numberOfLines={1}>{title}</Text>
        {sub ? <Text style={dashStyles.rowSub}>{sub}</Text> : null}
      </View>
      {right}
      <Ionicons name="chevron-forward" size={16} color={C.gray300} />
    </TouchableOpacity>
  )
}

export function QuizzesCard({ quizzes, onHost, onResults, onAll }) {
  if (!quizzes) return null
  const running = quizzes.running.map(q => runningQuizRow(q))
  const recent = quizzes.recent.map(q => recentQuizRow(q))
  return (
    <View testID="dash-quizzes">
      <SectionTitle right={(
        <TouchableOpacity onPress={onAll} testID="dash-quizzes-all" accessibilityRole="button"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Text style={s.link}>All quizzes</Text>
        </TouchableOpacity>
      )}>Quizzes</SectionTitle>
      <View style={dashStyles.card}>
        {!running.length && !recent.length ? <EmptyRow text="No quiz running or closed in the last two weeks." testID="dash-quizzes-empty" /> : null}
        {running.map((q, i) => (
          <Row key={`r${q.id}`} first={i === 0} title={q.title} sub={q.sub} testID="dash-quiz-running"
            onPress={() => (q.live ? onHost(q) : onResults(q))}
            right={<Badge variant={q.live ? 'green' : 'blue'} dot={q.live}>{q.badge}</Badge>} />
        ))}
        {recent.map((q, i) => (
          <Row key={`d${q.id}`} first={!running.length && i === 0} title={q.title} sub={q.sub} testID="dash-quiz-recent"
            onPress={() => onResults(q)} right={<Text style={[s.figure, { color: q.color }]}>{q.figure}</Text>} />
        ))}
      </View>
    </View>
  )
}

export function AtRiskCard({ risk, onOpen }) {
  if (!risk || !risk.students) return null
  const v = riskSummary(risk)
  return (
    <View testID="dash-risk">
      <SectionTitle right={<Text style={s.count}>{v.headline}</Text>}>Students at risk</SectionTitle>
      <View style={dashStyles.card}>
        {v.courses.map((c, i) => (
          <Row key={c.id} first={i === 0} title={c.title} sub={c.sub} onPress={() => onOpen(c.id)} testID="dash-risk-course"
            right={<Badge variant="red">{c.badge}</Badge>} />
        ))}
      </View>
    </View>
  )
}

const s = StyleSheet.create({
  link: { fontSize: 13, fontWeight: '500', color: C.primary },
  count: { fontSize: 12, fontWeight: '500', color: C.redDk },
  figure: { fontSize: 14, fontWeight: '600' },
})
