// One course's quizzes for the lecturer (Module 6): the published, scheduled
// and closed quizzes of the course tapped on the Quiz page: graded quizzes or live games, each with All /
// Open / Closed / Scheduled pills, in time order; All has a heading over each state.
// Drafts are not here; they are only under the Quiz page's "Draft" button. A graded quiz opens its live
// results, a game quiz its host page. Data: GET /lecturer/quizzes?course_id=.
import { Fragment, useCallback, useRef, useState } from 'react'
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, RefreshControl } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import { LoadError, Loading } from '../components/InteractionParts'
import { QuizRow } from '../components/QuizKit'
import * as api from '../services/api'
import { filterQuizzes, firstType, ofType, phaseBadge, quizPhase, sortQuizzes, QUIZ_FILTERS, QUIZ_TYPES } from '../services/quiz'
import { C } from '../interactionTheme'

export default function CourseQuizzes({ navigation, route }) {
  const { courseId, code, name } = route.params
  const [quizzes, setQuizzes] = useState(null)
  const [error, setError] = useState(null)
  const [picked, setPicked] = useState(null)      // graded | game, once chosen by hand
  const [filter, setFilter] = useState('all')
  const [refreshing, setRefreshing] = useState(false)
  const seq = useRef(0)

  const load = useCallback(async () => {
    const mine = ++seq.current
    try {
      const page = await api.getQuizzes(courseId)
      if (mine === seq.current) { setQuizzes(page.quizzes.filter(q => q.status !== 'draft')); setError(null) }
    } catch (e) {
      if (mine === seq.current) setError(e.message ?? 'Could not load the quizzes')
    }
  }, [courseId])
  useFocusEffect(useCallback(() => { load() }, [load]))

  const open = (q) => q.type === 'game'
    ? navigation.navigate('QuizHost', { quizId: q.id, title: q.title })
    : navigation.navigate('QuizResults', { quizId: q.id, title: q.title })

  const type = picked ?? firstType(quizzes)
  const mine = ofType(quizzes, type)
  const noun = type === 'game' ? 'live games' : 'graded quizzes'
  const shown = sortQuizzes(filterQuizzes(mine, filter))
  return (
    <View style={styles.flex}>
      <Topbar title={code} sub={name} onBack={() => navigation.goBack()} />
      <ScrollView style={styles.flex} contentContainerStyle={styles.pad}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={C.primary} colors={[C.primary]}
          onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false) }} />}>
        {/* graded quiz or live game first, then where it stands */}
        <View style={styles.types} accessibilityRole="tablist">
          {QUIZ_TYPES.map(t => {
            const on = t.key === type
            return (
              <TouchableOpacity key={t.key} style={[styles.type, on && styles.typeOn]} onPress={() => { setPicked(t.key); setFilter('all') }}
                testID={`quiz-type-${t.key}`} accessibilityRole="tab" accessibilityState={{ selected: on }}>
                <Ionicons name={t.key === 'game' ? 'game-controller-outline' : 'document-text-outline'} size={16}
                  color={on ? C.primary : C.textSub} />
                <Text style={[styles.typeText, on && styles.typeTextOn]}>{t.label} ({ofType(quizzes, t.key).length})</Text>
              </TouchableOpacity>
            )
          })}
        </View>
        <View style={styles.filterRow}>
          {QUIZ_FILTERS.map(f => {
            const on = filter === f
            const n = filterQuizzes(mine, f).length
            return (
              <TouchableOpacity key={f} onPress={() => setFilter(f)} style={styles.pillTouch}
                testID={`quiz-filter-${f}`} accessibilityRole="tab" accessibilityState={{ selected: on }}>
                <View style={[styles.pill, on && styles.pillOn]}>
                  <Text style={[styles.pillText, on && styles.pillTextOn]}>{f.charAt(0).toUpperCase() + f.slice(1)} ({n})</Text>
                </View>
              </TouchableOpacity>
            )
          })}
        </View>
        {error && quizzes == null ? <LoadError message={error} onRetry={load} testID="quiz-list-error" />
          : quizzes == null ? <Loading text="Loading quizzes…" />
            : shown.length ? shown.map((q, i) => {
              const phase = quizPhase(q)
              const first = filter === 'all' && (i === 0 || quizPhase(shown[i - 1]) !== phase)
              return (
                <Fragment key={q.id}>
                  {first ? <Text style={[styles.group, i > 0 && styles.groupNext]} testID={`quiz-group-${phase}`}>{phaseBadge(phase).label}</Text> : null}
                  <QuizRow quiz={q} onPress={() => open(q)} />
                </Fragment>
              )
            }) : (
              <View style={styles.empty} testID="quiz-empty">
                <Ionicons name="help-circle-outline" size={32} color={C.gray300} />
                <Text style={styles.emptyText}>
                  {mine.length ? `No ${filter} ${noun}.` : `No published ${noun} yet.`}
                </Text>
              </View>
            )}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  pad: { padding: 16, paddingBottom: 32 },
  types: {
    flexDirection: 'row', backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 12,
    overflow: 'hidden', marginBottom: 8,
  },
  type: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 48, paddingHorizontal: 4,
    borderBottomWidth: 2, borderBottomColor: 'transparent',
  },
  typeOn: { borderBottomColor: C.primary },
  typeText: { fontSize: 13, fontWeight: '700', color: C.textSub, flexShrink: 1 },
  typeTextOn: { color: C.primary },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 },
  pillTouch: { minHeight: 48, justifyContent: 'center' },
  pill: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 14, backgroundColor: C.gray100, borderWidth: 1, borderColor: C.border },
  pillOn: { backgroundColor: C.primary, borderColor: C.primary },
  pillText: { fontSize: 12, fontWeight: '700', color: C.textSub },
  pillTextOn: { color: '#fff' },
  group: { fontSize: 13, fontWeight: '800', color: C.textSub, marginBottom: 6 },
  groupNext: { marginTop: 10 },
  empty: { alignItems: 'center', gap: 8, padding: 24 },
  emptyText: { fontSize: 13, color: C.textSub, textAlign: 'center' },
})
