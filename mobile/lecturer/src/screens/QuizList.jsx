// The lecturer's Quiz tab (Module 6, plan-shino.md S50): pick a course, see its quizzes (drafts,
// published, closed), and start a new one from a prompt (QuizCompose). A quiz opens in QuizEditor.
// Data: GET /lecturer/assistant/courses (the courses taught), GET /lecturer/quizzes?course_id=.
import { useCallback, useEffect, useRef, useState } from 'react'
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, RefreshControl } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import Badge from '../components/Badge'
import { Btn, LoadError, Loading, Muted } from '../components/InteractionParts'
import * as api from '../services/api'
import { quizRow } from '../services/quiz'
import { C } from '../theme'

export default function QuizList({ navigation, route }) {
  const [courses, setCourses] = useState(null)
  const [courseId, setCourseId] = useState(route.params?.courseId ?? null)
  const [quizzes, setQuizzes] = useState(null)
  const [error, setError] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const seq = useRef(0)

  const load = useCallback(async () => {
    const mine = ++seq.current
    try {
      const list = courses ?? await api.getAssistantCourses()
      if (mine !== seq.current) return
      setCourses(list)
      const id = courseId ?? list[0]?.id ?? null
      if (id !== courseId) setCourseId(id)
      if (id == null) { setQuizzes([]); setError(null); return }
      const page = await api.getQuizzes(id)
      if (mine !== seq.current) return
      setQuizzes(page.quizzes)
      setError(null)
    } catch (e) {
      if (mine === seq.current) setError(e.message ?? 'Could not load the quizzes')
    }
  }, [courses, courseId])

  // Re-read whenever the tab comes back into view (a quiz may have been changed in the editor)
  useFocusEffect(useCallback(() => { load() }, [load]))
  useEffect(() => () => { seq.current += 1 }, [])

  const pick = (id) => {
    if (id === courseId) return
    setQuizzes(null)
    setCourseId(id)
  }

  const onRefresh = async () => {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  const course = courses?.find(c => c.id === courseId)

  let body
  if (error && quizzes == null) body = <LoadError message={error} onRetry={load} testID="quiz-list-error" />
  else if (courses == null || quizzes == null) body = <Loading text="Loading quizzes…" />
  else if (!courses.length) body = <Muted testID="quiz-no-courses">You don't teach a course yet.</Muted>
  else {
    body = (
      <View>
        <View style={styles.newRow}>
          <Btn kind="primary" icon="sparkles-outline" label="New quiz with AI" testID="quiz-new"
            onPress={() => navigation.navigate('QuizCompose', { courseId, courseCode: course?.code })} />
        </View>
        {quizzes.length ? (
          <Text style={styles.count} testID="quiz-count">{quizzes.length} quiz{quizzes.length === 1 ? '' : 'zes'}</Text>
        ) : (
          <View style={styles.empty} testID="quiz-empty">
            <Ionicons name="help-circle-outline" size={32} color={C.gray300} />
            <Text style={styles.emptyText}>No quizzes in {course?.code} yet. Describe one and the AI drafts it from your materials.</Text>
          </View>
        )}
        {quizzes.map(q => {
          const r = quizRow(q)
          return (
            <TouchableOpacity key={q.id} style={styles.row} testID="quiz-row"
              onPress={() => navigation.navigate('QuizEditor', { quizId: q.id })}>
              <View style={[styles.icon, { backgroundColor: q.type === 'game' ? C.orangeLt : C.blueLt }]}>
                <Ionicons name={q.type === 'game' ? 'game-controller-outline' : 'document-text-outline'} size={18}
                  color={q.type === 'game' ? C.orangeDk : C.blueDk} />
              </View>
              <View style={styles.info}>
                <Text style={styles.title} numberOfLines={1}>{r.title}</Text>
                <Text style={styles.sub}>{r.type} · {r.sub}</Text>
              </View>
              <Badge variant={r.status.variant}>{r.status.label}</Badge>
              <Ionicons name="chevron-forward" size={14} color={C.gray300} />
            </TouchableOpacity>
          )
        })}
      </View>
    )
  }

  return (
    <View style={styles.flex}>
      <Topbar title="Quizzes" sub="AI drafts from your course materials" />
      <ScrollView style={styles.flex} contentContainerStyle={styles.pad}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} />}>
        {courses?.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.courses}
            style={styles.coursesScroll}>
            {courses.map(c => (
              <TouchableOpacity key={c.id} onPress={() => pick(c.id)} testID={`quiz-course-${c.code}`}
                style={[styles.course, c.id === courseId && styles.courseOn]} accessibilityRole="tab"
                accessibilityState={{ selected: c.id === courseId }}>
                <Text style={[styles.courseText, c.id === courseId && styles.courseTextOn]}>{c.code}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        ) : null}
        {course ? <Text style={styles.courseName}>{course.code} · {course.name}</Text> : null}
        {error && quizzes != null ? <LoadError message={error} onRetry={load} testID="quiz-list-error" /> : null}
        {body}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  pad: { padding: 16, paddingBottom: 32 },
  coursesScroll: { flexGrow: 0, marginBottom: 8 },
  courses: { flexDirection: 'row', gap: 8 },
  course: {
    borderWidth: 1, borderColor: C.border, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 6,
    backgroundColor: C.card,
  },
  courseOn: { backgroundColor: C.blueLt, borderColor: C.primary },
  courseText: { fontSize: 13, fontWeight: '500', color: C.textSub },
  courseTextOn: { color: C.primary },
  courseName: { fontSize: 13, color: C.textSub, marginBottom: 12 },
  newRow: { flexDirection: 'row', marginBottom: 12 },
  count: { fontSize: 12, color: C.textSub, marginBottom: 8 },
  empty: { alignItems: 'center', gap: 8, padding: 24 },
  emptyText: { fontSize: 14, color: C.textSub, textAlign: 'center' },
  row: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, marginBottom: 8, borderRadius: 12,
    padding: 12, borderWidth: 1, borderColor: C.border, gap: 12,
  },
  icon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  info: { flex: 1, gap: 2 },
  title: { fontSize: 14, fontWeight: '600', color: C.text },
  sub: { fontSize: 12, color: C.textSub },
})
