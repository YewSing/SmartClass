// All of the student's quizzes: open and upcoming first, then submitted and missed ones
// (plan-shino.md S51; FR-607). The order is the server's.
import { useState } from 'react'
import { View, Text, ScrollView, StyleSheet, RefreshControl, ActivityIndicator } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import { LoadError } from '../components/InteractionParts'
import { QuizCard, useQuizCards, openQuizCard } from '../components/QuizParts'
import { dashStyles } from '../components/DashboardParts'
import { C } from '../theme'

export default function Quizzes({ navigation }) {
  const { cards, error, load } = useQuizCards()
  const [refreshing, setRefreshing] = useState(false)
  const onRefresh = async () => { setRefreshing(true); await load(); setRefreshing(false) }

  return (
    <View style={styles.flex}>
      <Topbar title="Quizzes" onBack={() => navigation.goBack()} />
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
          <View style={dashStyles.card} testID="quizzes-list">
            {cards.map((c, i) => (
              <QuizCard key={c.id} card={c} first={i === 0} onPress={() => openQuizCard(navigation, c)} />
            ))}
          </View>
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
})
