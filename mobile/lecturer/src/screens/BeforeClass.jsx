import { useCallback, useEffect, useState } from 'react'
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, ActivityIndicator, RefreshControl } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import MarkdownText from '../components/MarkdownText'
import Topbar from '../components/Topbar'
import { useLecturer } from '../context/LecturerContext'
import { getBeforeClass, getMostMissed } from '../services/api'
import { openAtLabel, openLecturerSource } from '../services/openSource'
import { C } from '../theme'

function SourceChips({ sources, testID }) {
  const { showToast } = useLecturer()
  if (!sources?.length) return null
  return (
    <View style={styles.chips}>
      {sources.map(c => (
        <TouchableOpacity
          key={c.n}
          style={styles.chip}
          testID={testID}
          onPress={() => openLecturerSource(c).catch(e => showToast(e.message, 'error'))}
        >
          <Text style={styles.chipNum}>[{c.n}]</Text>
          <Text style={styles.chipText} numberOfLines={1}>{c.title} · {openAtLabel(c)}</Text>
          <Ionicons name="open-outline" size={13} color={C.primary} />
        </TouchableOpacity>
      ))}
    </View>
  )
}

function CardHead({ icon, title }) {
  return (
    <View style={styles.cardHead}>
      <Ionicons name={icon} size={16} color={C.primary} />
      <Text style={styles.cardTitle}>{title}</Text>
    </View>
  )
}

// What the class got wrong most in quizzes (FR-824)
function MostMissed({ missed }) {
  const { topics, questions } = missed
  return (
    <>
      <View style={[styles.card, styles.missedCard]} testID="most-missed">
        <CardHead icon="alert-circle-outline" title="Most missed in quizzes" />
        {!topics.length && !questions.length ? (
          <Text style={styles.muted} testID="most-missed-empty">No topic or question was missed by 2 or more students yet.</Text>
        ) : null}
        {topics.map(t => (
          <View key={t.topic} style={styles.topic} testID="most-missed-topic">
            <View style={styles.topicRow}>
              <Text style={styles.topicName}>{t.topic}</Text>
              <Text style={styles.count}>{t.students_missed} of {t.students_answered} students</Text>
            </View>
            <View style={styles.bar}>
              <View style={[styles.barFill, { width: `${(t.students_missed / t.students_answered) * 100}%` }]} />
            </View>
            <SourceChips sources={t.sections} testID="most-missed-section" />
          </View>
        ))}
        {questions.length ? <Text style={styles.label}>Questions</Text> : null}
        {questions.map(q => (
          <View key={`${q.quiz_id}-${q.question_number}`} style={styles.question} testID="most-missed-question">
            <Text style={styles.questionText}>{q.question_text}</Text>
            <Text style={styles.count}>{q.quiz_title}, Q{q.question_number} · {q.wrong} of {q.answered} wrong</Text>
            {q.correct_answer ? (
              <View style={styles.right}>
                <Ionicons name="checkmark-circle-outline" size={14} color={C.greenDk} />
                <Text style={styles.rightText}>{q.correct_answer}</Text>
              </View>
            ) : null}
          </View>
        ))}
      </View>
      <Text style={styles.hint}>Counts only, with no names. Shows what at least 2 students missed.</Text>
    </>
  )
}

export default function BeforeClass({ route, navigation }) {
  const { courseId, courseCode } = route.params
  const { showToast } = useLecturer()
  const [summary, setSummary] = useState(null)
  const [missed, setMissed] = useState(null)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async () => {
    // Two separate reads: the summary needs the AI provider, the quiz counts don't
    await Promise.all([
      getBeforeClass(courseId).then(setSummary).catch(e => { setSummary(s => s ?? { failed: true }); showToast(e.message, 'error') }),
      getMostMissed(courseId).then(setMissed).catch(e => showToast(e.message, 'error')),
    ])
  }, [courseId, showToast])

  useEffect(() => { load() }, [load])

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }, [load])

  return (
    <View style={styles.screen}>
      <Topbar title="Before next class" sub={courseCode} onBack={() => navigation.goBack()} />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} />}
      >
        {!summary ? (
          <ActivityIndicator style={{ marginTop: 40 }} color={C.primary} />
        ) : summary.failed ? (
          <View style={styles.card}>
            <CardHead icon="chatbubbles-outline" title="What students asked" />
            <Text style={styles.muted}>Couldn't load this summary. Pull down to try again.</Text>
          </View>
        ) : summary.not_enough_data ? (
          <View style={styles.empty}>
            <Ionicons name="hourglass-outline" size={36} color={C.textHint} />
            <Text style={styles.emptyTitle}>Not enough questions yet</Text>
            <Text style={styles.emptyText}>{summary.content}</Text>
          </View>
        ) : (
          <>
            <View style={styles.card}>
              <CardHead icon="chatbubbles-outline" title="What students asked" />
              <MarkdownText>{summary.content}</MarkdownText>
              <SourceChips sources={summary.citations} testID="before-class-citation" />
            </View>
            <Text style={styles.hint}>Built from what students ask — only topics asked by at least 3 students, with no names.</Text>
          </>
        )}
        {missed ? <MostMissed missed={missed} /> : null}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  content: { padding: 16, paddingBottom: 32 },
  card: { backgroundColor: C.card, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: C.border },
  missedCard: { marginTop: 16 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
  cardTitle: { fontSize: 14, fontWeight: '700', color: C.text },
  muted: { fontSize: 13, color: C.textSub, lineHeight: 19 },
  topic: { marginTop: 6, marginBottom: 10 },
  topicRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  topicName: { flex: 1, fontSize: 14, fontWeight: '600', color: C.text },
  count: { fontSize: 12, color: C.textSub },
  bar: { height: 6, borderRadius: 3, backgroundColor: C.gray100, marginTop: 7, overflow: 'hidden' },
  barFill: { height: 6, borderRadius: 3, backgroundColor: C.orange },
  label: { fontSize: 12, fontWeight: '600', color: C.textSub, marginTop: 6 },
  question: { marginTop: 8, gap: 2 },
  questionText: { fontSize: 14, color: C.text, lineHeight: 20 },
  right: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  rightText: { flex: 1, fontSize: 13, color: C.greenDk },
  empty: { alignItems: 'center', marginTop: 24, gap: 10, paddingHorizontal: 24 },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: C.text },
  emptyText: { fontSize: 13, color: C.textSub, textAlign: 'center', lineHeight: 19 },
  chips: { marginTop: 12, gap: 6 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: C.blueLt, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6,
  },
  chipNum: { fontSize: 12, fontWeight: '700', color: C.primary },
  chipText: { flex: 1, fontSize: 12, color: C.blueDk },
  hint: { fontSize: 12, color: C.textHint, textAlign: 'center', marginTop: 12, lineHeight: 17 },
})
