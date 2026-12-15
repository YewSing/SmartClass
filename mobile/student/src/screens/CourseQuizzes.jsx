// One course's quizzes for the student: every quiz of the course tapped on the
// Quizzes page (open, upcoming, submitted and closed, in the server's order), with All / Open / Upcoming /
// Done pills. Data: GET /student/me/quizzes (the course's cards).
import { useState } from 'react'
import { View, Text, ScrollView, StyleSheet, RefreshControl, ActivityIndicator, TouchableOpacity } from 'react-native'
import Topbar from '../components/Topbar'
import { LoadError } from '../components/InteractionParts'
import { QuizCard, useQuizCards, openQuizCard } from '../components/QuizParts'
import { dashStyles } from '../components/DashboardParts'
import { courseFilter, COURSE_FILTERS } from '../services/quiz'
import { C } from '../theme'

export default function CourseQuizzes({ navigation, route }) {
  const { courseId, code, name } = route.params
  const { cards, error, load } = useQuizCards()
  const [filter, setFilter] = useState('all')
  const [refreshing, setRefreshing] = useState(false)
  const mine = (cards ?? []).filter(c => c.course_id === courseId)
  const shown = courseFilter(mine, filter)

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
            <View style={dashStyles.card} testID="course-quizzes-list">
              {shown.length ? shown.map((c, i) => (
                <QuizCard key={c.id} card={c} first={i === 0} onPress={() => openQuizCard(navigation, c)} />
              )) : <Text style={styles.none}>No quizzes here.</Text>}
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
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 },
  pillTouch: { minHeight: 48, justifyContent: 'center' },
  pill: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 14, backgroundColor: C.gray100, borderWidth: 1, borderColor: C.border },
  pillOn: { backgroundColor: C.primary, borderColor: C.primary },
  pillText: { fontSize: 12, fontWeight: '700', color: C.textSub },
  pillTextOn: { color: '#fff' },
  none: { fontSize: 13, color: C.textSub, paddingVertical: 6 },
})
