// "From your quizzes" (FR-821 to FR-823): the topics the student got wrong most in released quizzes, the
// course sections to read again, related videos, and why each answer was wrong. Opened from the Assistant.
import { useCallback, useEffect, useState } from 'react'
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, ActivityIndicator, RefreshControl } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import MarkdownText from '../components/MarkdownText'
import { CitationChips, GeneralTag, RelatedVideos } from '../components/AssistantParts'
import { LoadError } from '../components/InteractionParts'
import { useStudent } from '../context/StudentContext'
import { explainQuizAnswer, getRelatedVideos, getWeakTopics } from '../services/api'
import { openCitation } from '../services/openSource'
import { C } from '../theme'

function MissedQuestion({ question, courseId, onOpen }) {
  const { showToast } = useStudent()
  const [loading, setLoading] = useState(false)
  const [help, setHelp] = useState(null)

  const explain = async () => {
    setLoading(true)
    try {
      setHelp(await explainQuizAnswer(courseId, question.quiz_id, question.question_id))
    } catch (e) { showToast(e.message, 'error') } finally { setLoading(false) }
  }

  return (
    <View style={styles.question}>
      <Text style={styles.questionText}>{question.question_text}</Text>
      <Text style={styles.sub}>{question.quiz_title}</Text>
      {help ? (
        <View style={styles.help} testID="quiz-help-explanation">
          <View style={styles.helpHead}>
            <Ionicons name="sparkles-outline" size={15} color={C.primary} />
            <Text style={styles.helpTitle}>Why was I wrong?</Text>
          </View>
          <Text style={styles.answer}><Text style={styles.answerLabel}>Your answer: </Text>{help.your_answer || 'No answer'}</Text>
          {help.correct_answer ? (
            <Text style={styles.answer}><Text style={styles.answerLabel}>Correct answer: </Text>{help.correct_answer}</Text>
          ) : null}
          {help.source_type === 'general' ? <GeneralTag /> : null}
          <MarkdownText>{help.content}</MarkdownText>
          <CitationChips citations={help.citations} onOpen={onOpen} />
        </View>
      ) : (
        <TouchableOpacity style={styles.whyBtn} onPress={explain} disabled={loading} accessibilityRole="button" testID="quiz-help-why">
          {loading
            ? <ActivityIndicator size="small" color={C.primary} />
            : <Ionicons name="help-circle-outline" size={17} color={C.primary} />}
          <Text style={styles.whyText}>{loading ? 'Working on it…' : 'Why was I wrong?'}</Text>
        </TouchableOpacity>
      )}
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
        {topic.questions.map(q => (
          <MissedQuestion key={`${q.quiz_id}-${q.question_id}`} question={q} courseId={courseId} onOpen={onOpen} />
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
          <Text style={styles.intro}>Topics you got wrong most, from quizzes your lecturer has released.</Text>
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
  question: { marginTop: 10 },
  questionText: { fontSize: 14, color: C.text, lineHeight: 20 },
  sub: { fontSize: 12, color: C.textSub, marginTop: 2 },
  whyBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 48, marginTop: 8,
    borderRadius: 10, borderWidth: 1, borderColor: C.primary,
  },
  whyText: { fontSize: 14, fontWeight: '600', color: C.primary },
  help: { marginTop: 8, padding: 12, gap: 8, borderRadius: 10, borderWidth: 1, borderColor: C.primary },
  helpHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  helpTitle: { fontSize: 14, fontWeight: '700', color: C.primary },
  answer: { fontSize: 13, color: C.text, lineHeight: 19 },
  answerLabel: { fontWeight: '600', color: C.textSub },
})
