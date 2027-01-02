// One course's quizzes for the student: every quiz of the course tapped on the
// Quizzes page, in time order under Open, Upcoming and Done: graded quizzes or live games,
// each with All / Open / Upcoming / Done pills. Data: GET /student/me/quizzes (the course's cards).
import { useState } from 'react'
import { View, Text, ScrollView, StyleSheet, RefreshControl, ActivityIndicator, TouchableOpacity } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import { LoadError } from '../components/InteractionParts'
import { QuizCard, useQuizCards, openQuizCard } from '../components/QuizParts'
import { EmptyRow, dashStyles } from '../components/DashboardParts'
import { cardGroups, courseFilter, firstType, ofType, COURSE_FILTERS, QUIZ_TYPES } from '../services/quiz'
import { C } from '../theme'

export default function CourseQuizzes({ navigation, route }) {
  const { courseId, code, name } = route.params
  const { cards, error, load } = useQuizCards()
  const [picked, setPicked] = useState(null)      // graded | game, once chosen by hand
  const [filter, setFilter] = useState('all')
  const [refreshing, setRefreshing] = useState(false)
  const inCourse = (cards ?? []).filter(c => c.course_id === courseId)
  const type = picked ?? firstType(inCourse)
  const mine = ofType(inCourse, type)
  const groups = cardGroups(courseFilter(mine, filter))

  return (
    <View style={styles.flex}>
      <Topbar title={code} sub={name} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={styles.body}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={C.primary} colors={[C.primary]}
          onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false) }} />}>
        {error ? <LoadError title="Couldn't load your quizzes" message={error} onRetry={load} testID="course-quizzes-error" /> : null}
        {cards == null && !error ? <ActivityIndicator style={styles.spinner} color={C.primary} /> : null}
        {cards != null ? (
          <>
            {/* graded quiz or live game first, then where it stands */}
            <View style={styles.types} accessibilityRole="tablist">
              {QUIZ_TYPES.map(t => {
                const on = t.key === type
                return (
                  <TouchableOpacity key={t.key} style={[styles.type, on && styles.typeOn]} onPress={() => { setPicked(t.key); setFilter('all') }}
                    testID={`course-quizzes-type-${t.key}`} accessibilityRole="tab" accessibilityState={{ selected: on }}>
                    <Ionicons name={t.key === 'game' ? 'game-controller-outline' : 'document-text-outline'} size={16}
                      color={on ? C.primary : C.textSub} />
                    <Text style={[styles.typeText, on && styles.typeTextOn]}>{t.label} ({ofType(inCourse, t.key).length})</Text>
                  </TouchableOpacity>
                )
              })}
            </View>
            <View style={styles.pills}>
              {COURSE_FILTERS.map(f => {
                const on = f.key === filter
                return (
                  <TouchableOpacity key={f.key} onPress={() => setFilter(f.key)} style={styles.pillTouch}
                    testID={`course-quizzes-${f.key}`} accessibilityRole="tab" accessibilityState={{ selected: on }}>
                    <View style={[styles.pill, on && styles.pillOn]}>
                      <Text style={[styles.pillText, on && styles.pillTextOn]}>{f.label} ({courseFilter(mine, f.key).length})</Text>
                    </View>
                  </TouchableOpacity>
                )
              })}
            </View>
            <View testID="course-quizzes-list">
              {groups.map((g, i) => (
                <View key={g.key}>
                  {filter === 'all' ? <Text style={[styles.group, i > 0 && styles.groupNext]}>{g.label}</Text> : null}
                  {g.cards.map(c => (
                    <QuizCard key={c.id} card={c} boxed hideCourse onPress={() => openQuizCard(navigation, c)} />
                  ))}
                </View>
              ))}
              {groups.length ? null : (
                <View style={dashStyles.card}>
                  <EmptyRow text={type === 'game' ? 'No live games here.' : 'No graded quizzes here.'} />
                </View>
              )}
            </View>
          </>
        ) : null}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  body: { padding: 16, paddingBottom: 32 },
  spinner: { marginTop: 48 },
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
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 },
  pillTouch: { minHeight: 48, justifyContent: 'center' },
  pill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 18, backgroundColor: C.gray100, borderWidth: 1, borderColor: C.border },
  pillOn: { backgroundColor: C.primary, borderColor: C.primary },
  pillText: { fontSize: 12, fontWeight: '700', color: C.textSub },
  pillTextOn: { color: '#fff' },
  group: { fontSize: 13, fontWeight: '800', color: C.textSub, marginBottom: 6 },
  groupNext: { marginTop: 10 },
})
