// The student's quizzes (plan-shino.md S51; FR-607; layout Shino's request 2026-12-10): "Open now" at the
// top, the one closing soonest first; then one card per course with all of that course's quizzes (open,
// upcoming, submitted and closed, in the server's order). It is the Quiz tab's first page (no back button
// there) and also opens from Home's "All quizzes".
import { useState } from 'react'
import { View, Text, ScrollView, StyleSheet, RefreshControl, ActivityIndicator } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import { LoadError } from '../components/InteractionParts'
import { QuizCard, useQuizCards, openQuizCard } from '../components/QuizParts'
import { dashStyles } from '../components/DashboardParts'
import { byCourse, openNow } from '../services/quiz'
import { C } from '../theme'

const TINTS = [
  [C.blueLt, C.primary], [C.greenLt, C.greenDk], [C.purpleLt, C.purple], [C.orangeLt, C.orangeDk], [C.yellowLt, C.yellowDk],
]

export default function Quizzes({ navigation }) {
  const { cards, error, load } = useQuizCards()
  const [refreshing, setRefreshing] = useState(false)
  const onRefresh = async () => { setRefreshing(true); await load(); setRefreshing(false) }
  const open = openNow(cards)
  const courses = byCourse(cards)

  return (
    <View style={styles.flex}>
      <Topbar title="Quizzes" onBack={navigation.canGoBack() ? () => navigation.goBack() : undefined} />
      <ScrollView
        contentContainerStyle={styles.body}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} />}
      >
        {error ? <LoadError title="Couldn't load your quizzes" message={error} onRetry={load} testID="quizzes-error" /> : null}
        {cards == null && !error ? <ActivityIndicator style={styles.spinner} color={C.primary} /> : null}
        {cards != null && cards.length === 0 ? (
          <View style={styles.empty} testID="quizzes-empty">
            <Ionicons name="document-text-outline" size={36} color={C.gray400} />
            <Text style={styles.emptyTitle}>No quizzes yet</Text>
            <Text style={styles.emptyText}>Quizzes your lecturers publish show up here.</Text>
          </View>
        ) : null}

        {cards?.length ? (
          <>
            <View style={styles.headRow}>
              <View style={[styles.chip, { backgroundColor: C.greenLt }]}>
                <Text style={[styles.chipText, { color: C.greenDk }]}>Open now</Text>
              </View>
              <Text style={styles.headHint}>closing soonest first</Text>
            </View>
            <View style={dashStyles.card} testID="quizzes-open">
              {open.length ? open.map((c, i) => (
                <QuizCard key={c.id} card={c} first={i === 0} onPress={() => openQuizCard(navigation, c)} />
              )) : <Text style={styles.none} testID="quizzes-open-empty">Nothing open right now.</Text>}
            </View>

            <View testID="quizzes-list">
              {courses.map((g, i) => {
                const [bg, fg] = TINTS[i % TINTS.length]
                return (
                  <View key={g.id} style={dashStyles.card} testID={`quizzes-course-${g.code}`}>
                    <View style={styles.courseHead}>
                      <View style={[styles.chip, { backgroundColor: bg }]}>
                        <Text style={[styles.chipText, { color: fg }]}>{g.code}</Text>
                      </View>
                      <Text style={styles.courseName} numberOfLines={1}>{g.name}</Text>
                      <Text style={styles.count}>{g.cards.length} quiz{g.cards.length === 1 ? '' : 'zes'}</Text>
                    </View>
                    {g.cards.map((c, j) => (
                      <QuizCard key={c.id} card={c} first={j === 0} onPress={() => openQuizCard(navigation, c)} />
                    ))}
                  </View>
                )
              })}
            </View>
          </>
        ) : null}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  body: { padding: 16, paddingBottom: 32, flexGrow: 1 },
  spinner: { marginTop: 48 },
  empty: { alignItems: 'center', paddingTop: 64, paddingHorizontal: 32, gap: 8 },
  emptyTitle: { fontSize: 15, fontWeight: '600', color: C.text },
  emptyText: { fontSize: 13, color: C.textSub, textAlign: 'center', lineHeight: 19 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  headHint: { fontSize: 12, color: C.textHint },
  chip: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 },
  chipText: { fontSize: 12, fontWeight: '800' },
  none: { fontSize: 13, color: C.textSub, paddingVertical: 6 },
  courseHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  courseName: { flex: 1, fontSize: 14, fontWeight: '700', color: C.text },
  count: { fontSize: 12, color: C.textHint },
})
