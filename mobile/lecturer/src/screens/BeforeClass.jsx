import { useCallback, useEffect, useState } from 'react'
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, ActivityIndicator, RefreshControl } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import MarkdownText from '../components/MarkdownText'
import Topbar from '../components/Topbar'
import { useLecturer } from '../context/LecturerContext'
import { getBeforeClass, getMostMissed } from '../services/api'
import { openAtLabel, openLecturerSource } from '../services/openSource'
import { C } from '../theme'

function SourceChips({ sources, testID, roomy }) {
  const { showToast } = useLecturer()
  if (!sources?.length) return null
  return (
    <View style={[styles.chips, roomy && styles.chipsRoomy]}>
      {sources.map(c => (
        <TouchableOpacity
          key={c.n}
          style={[styles.chip, roomy && styles.chipRoomy]}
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

function CardHead({ icon, title, sub }) {
  return (
    <View style={styles.cardHead}>
      <View style={styles.cardHeadRow}>
        <Ionicons name={icon} size={16} color={C.primary} />
        <Text style={styles.cardTitle}>{title}</Text>
      </View>
      {sub ? <Text style={styles.cardSub}>{sub}</Text> : null}
    </View>
  )
}

// What the class got wrong most in quizzes (FR-824)
function MostMissed({ missed }) {
  const { topics, questions } = missed
  return (
    <View style={[styles.card, styles.missedCard]} testID="most-missed">
      <CardHead icon="alert-circle-outline" title="Most missed in quizzes" sub="What at least 20% of the students who answered, and never fewer than 3, got wrong." />
      {!topics.length && !questions.length ? (
        <Text style={styles.muted} testID="most-missed-empty">None yet.</Text>
      ) : null}
      {topics.map((t, i) => (
        <View key={t.topic} style={i > 0 && styles.divided} testID="most-missed-topic">
          <View style={styles.topicRow}>
            <Text style={styles.topicName}>{t.topic}</Text>
            <Text style={styles.topicCount}>{t.students_missed} of {t.students_answered} students wrong</Text>
          </View>
          {t.sections?.length ? <Text style={[styles.label, styles.sectionsLabel]}>Where it is in your slides</Text> : null}
          <SourceChips sources={t.sections} testID="most-missed-section" roomy />
        </View>
      ))}
      {questions.length ? (
        <Text style={[styles.label, topics.length > 0 && styles.divided]}>Questions they got wrong</Text>
      ) : null}
      {questions.map((q, i) => (
        <View key={`${q.quiz_id}-${q.question_number}`} style={[styles.question, i > 0 && styles.divided]} testID="most-missed-question">
          <Text style={styles.questionText}>{q.question_text}</Text>
          {q.correct_answer ? (
            <View style={styles.right}>
              <Ionicons name="checkmark-circle-outline" size={16} color={C.greenDk} />
              <Text style={styles.rightText}>{q.correct_answer}</Text>
            </View>
          ) : null}
          <Text style={styles.count}>{q.quiz_title}, Q{q.question_number}, {q.wrong} of {q.answered} wrong</Text>
        </View>
      ))}
    </View>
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
              <CardHead icon="chatbubbles-outline" title="What students asked" sub={`Topics that at least ${summary.min_students} students asked about.`} />
              <MarkdownText>{summary.content}</MarkdownText>
              <SourceChips sources={summary.citations} testID="before-class-citation" />
            </View>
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
  cardHead: { marginBottom: 12 },
  cardHeadRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cardSub: { fontSize: 12, lineHeight: 17, color: C.textSub, marginTop: 2 },
  cardTitle: { fontSize: 14, fontWeight: '700', color: C.text },
  muted: { fontSize: 13, color: C.textSub, lineHeight: 19 },
  divided: { marginTop: 18, paddingTop: 18, borderTopWidth: 1, borderTopColor: C.border },
  topicRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  topicName: { flex: 1, fontSize: 15, fontWeight: '600', color: C.text },
  topicCount: {
    fontSize: 12, fontWeight: '600', color: C.redDk, backgroundColor: C.redLt,
    borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden',
  },
  count: { fontSize: 12, color: C.textSub },
  label: { fontSize: 12, fontWeight: '600', color: C.textSub },
  sectionsLabel: { marginTop: 14 },
  question: { marginTop: 12, gap: 8 },
  questionText: { fontSize: 14, color: C.text, lineHeight: 20 },
  right: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.greenLt,
    borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10,
  },
  rightText: { flex: 1, fontSize: 13, lineHeight: 18, color: C.greenDk },
  empty: { alignItems: 'center', marginTop: 24, gap: 10, paddingHorizontal: 24 },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: C.text },
  emptyText: { fontSize: 13, color: C.textSub, textAlign: 'center', lineHeight: 19 },
  chips: { marginTop: 12, gap: 6 },
  chipsRoomy: { marginTop: 6, gap: 8 },
  chipRoomy: { paddingVertical: 9 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: C.blueLt, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6,
  },
  chipNum: { fontSize: 12, fontWeight: '700', color: C.primary },
  chipText: { flex: 1, fontSize: 12, color: C.blueDk },
})
