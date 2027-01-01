// "From your quizzes" (FR-821 to FR-823): the topics the student got wrong most in released quizzes, the
// course sections to read again, related videos, and why each answer was wrong. Opened from the Assistant.
import { useCallback, useEffect, useState } from 'react'
import { View, Text, ScrollView, StyleSheet, ActivityIndicator, RefreshControl } from 'react-native'
import Topbar from '../components/Topbar'
import { CitationChips, RelatedVideos } from '../components/AssistantParts'
import WhyWrong from '../components/WhyWrong'
import { LoadError } from '../components/InteractionParts'
import { useStudent } from '../context/StudentContext'
import { getRelatedVideos, getWeakTopics } from '../services/api'
import { openCitation } from '../services/openSource'
import { C } from '../theme'

function MissedQuestion({ question, courseId, onOpen, first }) {
  return (
    <View style={[styles.question, first && styles.questionFirst]}>
      <Text style={styles.questionText}>{question.question_text}</Text>
      <View style={styles.why}>
        <WhyWrong courseId={courseId} quizId={question.quiz_id} questionId={question.question_id} onOpen={onOpen}
          label={question.quiz_title} showAnswers />
      </View>
    </View>
  )
}

function TopicCard({ topic, courseId, onOpen }) {
  const { showToast } = useStudent()
  const [videos, setVideos] = useState(null)

  const findVideos = async () => {
    setVideos({ loading: true })
    try {
      setVideos({ data: await getRelatedVideos(courseId, topic.topic) })
    } catch (e) {
      setVideos(null)
      showToast(e.message, 'error')
    }
  }

  return (
    <View style={styles.card} testID="quiz-help-topic">
      <View style={styles.head}>
        <Text style={styles.topic}>{topic.topic}</Text>
        <Text style={styles.badge}>{topic.missed} of {topic.answered} wrong</Text>
      </View>
      {topic.sections.length ? (
        <>
          <Text style={styles.label}>Read again</Text>
          <CitationChips citations={topic.sections} onOpen={onOpen} />
        </>
      ) : null}
      <RelatedVideos state={videos} onFind={findVideos} />
      <View style={styles.missed}>
        <Text style={styles.label}>Questions you missed</Text>
        {topic.questions.map((q, i) => (
          <MissedQuestion first={i === 0} key={`${q.quiz_id}-${q.question_id}`} question={q} courseId={courseId} onOpen={onOpen} />
        ))}
      </View>
    </View>
  )
}

export default function QuizHelp({ navigation, route }) {
  const { courseId, courseCode } = route.params
  const { showToast } = useStudent()
  const [topics, setTopics] = useState(null)
  const [error, setError] = useState(null)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async () => {
    try {
      setTopics(await getWeakTopics(courseId))
      setError(null)
    } catch (e) { setError(e.message || "Couldn't load your topics.") }
  }, [courseId])

  useEffect(() => { load() }, [load])
  const onRefresh = async () => { setRefreshing(true); await load(); setRefreshing(false) }
  const open = (citation) => openCitation(citation, navigation).catch(e => showToast(e.message, 'error'))

  return (
    <View style={styles.screen}>
      <Topbar title="From your quizzes" sub={courseCode} onBack={() => navigation.goBack()} />
      <ScrollView
        contentContainerStyle={styles.body}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} />}
      >
        {error ? <LoadError title="Couldn't load your topics" message={error} onRetry={load} testID="quiz-help-error" /> : null}
        {!topics && !error ? <ActivityIndicator style={styles.spinner} color={C.primary} /> : null}
        {topics?.length ? (
          <Text style={styles.intro}>The topics you got wrong most in quizzes.</Text>
        ) : null}
        {topics && !topics.length && !error ? (
          <Text style={styles.intro} testID="quiz-help-empty">Nothing to go over right now.</Text>
        ) : null}
        {(topics ?? []).map(t => <TopicCard key={t.topic} topic={t} courseId={courseId} onOpen={open} />)}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  body: { padding: 16, paddingBottom: 40, gap: 12 },
  spinner: { marginTop: 48 },
  intro: { fontSize: 13, color: C.textSub, lineHeight: 19 },
  card: { backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 12, padding: 14 },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  topic: { flex: 1, fontSize: 15, fontWeight: '600', color: C.text, lineHeight: 21 },
  badge: {
    fontSize: 12, fontWeight: '600', color: C.redDk, backgroundColor: C.redLt, borderRadius: 8, overflow: 'hidden',
    paddingHorizontal: 8, paddingVertical: 3,
  },
  label: { fontSize: 12, fontWeight: '600', color: C.textSub, marginTop: 10, marginBottom: -4 },
  missed: { borderTopWidth: 1, borderTopColor: C.border, marginTop: 12 },
  question: { marginTop: 16, paddingTop: 16, borderTopWidth: 1, borderTopColor: C.border },
  questionFirst: { marginTop: 14, paddingTop: 0, borderTopWidth: 0 },
  why: { marginTop: 8 },
  questionText: { fontSize: 14, color: C.text, lineHeight: 20 },
})
