// The lecturer's Quiz tab (Module 6). The top bar
// holds "Create quiz" and "Draft (N)". Every course taught is a card with its code chip, students, class
// time and how many published quizzes it has; tapping it opens CourseQuizzes (that course's published,
// scheduled and closed quizzes). Drafts show only under "Draft", each with its own Publish button and
// opening in CreateQuiz.
// Data: GET /lecturer/assistant/courses + /classes (api.getQuizCourses), GET /lecturer/quizzes.
import { useCallback, useEffect, useRef, useState } from 'react'
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, RefreshControl } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import Badge from '../components/Badge'
import { IxSheet, LoadError, Loading, Muted } from '../components/InteractionParts'
import { QuizSection } from '../components/QuizKit'
import { useLecturer } from '../context/LecturerContext'
import * as api from '../services/api'
import { quizPhase } from '../services/quiz'
import { C } from '../theme'

const TINTS = ['blue', 'green', 'purple', 'yellow', 'orange']
export default function QuizList({ navigation }) {
  const { showToast } = useLecturer()
  const [courses, setCourses] = useState(null)
  const [quizzes, setQuizzes] = useState(null)
  const [error, setError] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [draftsOpen, setDraftsOpen] = useState(false)
  const [publishing, setPublishing] = useState(null)
  const seq = useRef(0)

  const load = useCallback(async () => {
    const mine = ++seq.current
    try {
      const [list, page] = await Promise.all([api.getQuizCourses(), api.getQuizzes(null)])
      if (mine !== seq.current) return
      setCourses(list)
      setQuizzes(page.quizzes)
      setError(null)
    } catch (e) {
      if (mine === seq.current) setError(e.message ?? 'Could not load the quizzes')
    }
  }, [])
  // Re-read whenever the tab comes back into view (a quiz may have changed in CreateQuiz)
  useFocusEffect(useCallback(() => { load() }, [load]))
  useEffect(() => () => { seq.current += 1 }, [])

  const onRefresh = async () => { setRefreshing(true); await load(); setRefreshing(false) }

  const codeOf = (q) => courses?.find(c => c.id === q.course_id)?.code ?? q.course_code
  const drafts = (quizzes ?? []).filter(q => q.status === 'draft')

  const open = (q) => {
    if (q.status === 'draft') navigation.navigate('CreateQuiz', { quizId: q.id })
    else if (q.type === 'game') navigation.navigate('QuizHost', { quizId: q.id, title: q.title })
    else navigation.navigate('QuizResults', { quizId: q.id, title: q.title })
  }

  const publishDraft = async (q) => {
    setPublishing(q.id)
    try {
      await api.publishQuiz(q.id)
      showToast(`Published to ${codeOf(q)}. Students were notified.`, 'success')
      await load()
    } catch (e) {
      showToast(e.message ?? 'Could not publish the draft', 'error')
    } finally { setPublishing(null) }
  }

  const right = (
    <View style={styles.headerRight}>
      <TouchableOpacity style={styles.topTouch} onPress={() => navigation.navigate('CreateQuiz', {})} testID="quiz-new"
        accessibilityRole="button">
        <View style={styles.topBtn}>
          <Ionicons name="add" size={16} color="#fff" />
          <Text style={styles.topBtnText}>Create quiz</Text>
        </View>
      </TouchableOpacity>
      <TouchableOpacity style={styles.topTouch} onPress={() => setDraftsOpen(true)} testID="quiz-drafts" accessibilityRole="button">
        <View style={[styles.topBtn, { backgroundColor: C.orange }]}>
          <Ionicons name="document-text" size={16} color="#fff" />
          <Text style={styles.topBtnText}>Draft{drafts.length ? ` (${drafts.length})` : ''}</Text>
        </View>
      </TouchableOpacity>
    </View>
  )

  let body
  if (error && quizzes == null) body = <LoadError message={error} onRetry={load} testID="quiz-list-error" />
  else if (courses == null || quizzes == null) body = <Loading text="Loading quizzes…" />
  else if (!courses.length) {
    body = (
      <View style={styles.empty} testID="quiz-no-courses">
        <Ionicons name="school" size={32} color={C.textHint} />
        <Text style={styles.emptyText}>You don't teach a course yet.</Text>
      </View>
    )
  } else {
    body = courses.map((course, i) => {
      const published = quizzes.filter(q => q.course_id === course.id && q.status !== 'draft')
      const openCount = published.filter(q => quizPhase(q) === 'open').length
      return (
        <QuizSection key={course.id} tint={TINTS[i % TINTS.length]} badge={course.code}
          right={
            <View style={styles.cardRight}>
              {course.enrolled != null ? (
                <Badge variant={course.classType === 'TUTORIAL' ? 'green' : 'blue'} dot>{course.enrolled} students</Badge>
              ) : null}
              <Ionicons name="chevron-forward" size={16} color={C.textHint} />
            </View>
          }>
          <TouchableOpacity activeOpacity={0.7} style={styles.courseTap} testID={`quiz-course-${course.code}`}
            onPress={() => navigation.navigate('CourseQuizzes', { courseId: course.id, code: course.code, name: course.name })}
            accessibilityRole="button">
            <Text style={styles.courseName}>{course.name}</Text>
            {course.day_of_week ? (
              <Text style={styles.courseMeta}>
                {course.day_of_week} {course.start_time}–{course.end_time}{course.room ? ` · ${course.room}` : ''}
              </Text>
            ) : null}
            <Text style={styles.courseHint}>
              {published.length} quiz{published.length === 1 ? '' : 'zes'}{openCount ? ` · ${openCount} open` : ''} · tap to view quizzes
            </Text>
          </TouchableOpacity>
        </QuizSection>
      )
    })
  }

  return (
    <View style={styles.flex}>
      <Topbar title="Quiz" sub="Create, publish and grade quizzes for your courses" right={right} />
      <ScrollView style={styles.flex} contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} />}>
        {error && quizzes != null ? <LoadError message={error} onRetry={load} testID="quiz-list-error" /> : null}
        {body}
      </ScrollView>

      <IxSheet visible={draftsOpen} title="Draft quizzes" onClose={() => setDraftsOpen(false)} testID="quiz-drafts-sheet">
        {drafts.length ? drafts.map(q => (
          <View key={q.id} style={styles.draftRow} testID="quiz-draft-row">
            <TouchableOpacity style={styles.flex1} onPress={() => { setDraftsOpen(false); open(q) }}>
              <Text style={styles.draftTitle}>{q.title || 'Untitled quiz'}</Text>
              <Text style={styles.draftMeta}>
                {q.question_count} question{q.question_count === 1 ? '' : 's'} · {q.approved_count} approved · {codeOf(q)}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.publishBtn, (!q.approved_count || publishing) && styles.dim]}
              disabled={!q.approved_count || !!publishing} onPress={() => publishDraft(q)} testID="quiz-draft-publish">
              <Ionicons name="send-outline" size={14} color="#fff" />
              <Text style={styles.publishText}>{publishing === q.id ? '…' : 'Publish'}</Text>
            </TouchableOpacity>
          </View>
        )) : (
          <Muted testID="quiz-drafts-empty">No draft quizzes. In Create quiz, “Save as draft” keeps a quiz here until you publish it.</Muted>
        )}
      </IxSheet>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  flex1: { flex: 1, minWidth: 0 },
  list: { padding: 16, paddingBottom: 32 },
  dim: { opacity: 0.5 },
  empty: { alignItems: 'center', justifyContent: 'center', padding: 24, gap: 10 },
  emptyText: { fontSize: 14, color: C.textSub },
  headerRight: { flexDirection: 'row', gap: 8 },
  topTouch: { minHeight: 48, justifyContent: 'center' },
  topBtn: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: C.primary, borderRadius: 8,
    paddingHorizontal: 10, paddingVertical: 8, gap: 4,
  },
  topBtnText: { fontSize: 13, fontWeight: '700', color: '#fff' },
  cardRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  courseTap: { paddingVertical: 4, minHeight: 48, justifyContent: 'center' },
  courseName: { fontSize: 14, fontWeight: '800', color: C.text },
  courseMeta: { fontSize: 11, color: C.textHint, marginTop: 2 },
  courseHint: { fontSize: 11, color: C.primary, fontWeight: '600', marginTop: 4 },
  draftRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.gray50, borderRadius: 10, padding: 12,
    marginBottom: 8, borderWidth: 1, borderColor: C.border,
  },
  draftTitle: { fontSize: 14, fontWeight: '700', color: C.text },
  draftMeta: { fontSize: 11, color: C.textHint, marginTop: 2 },
  publishBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: C.green, borderRadius: 8,
    paddingHorizontal: 12, minHeight: 48,
  },
  publishText: { fontSize: 12, fontWeight: '700', color: '#fff' },
})
